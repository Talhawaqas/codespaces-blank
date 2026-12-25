// "aws-chunked" uploads (AWS CLI version 2, current SDKs): Amazon's published example, the checksums, and damaged or tampered uploads.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { verifySigV4Request } from "../src/lib/s3-compat/sigv4.js";
import { CHECKSUMS, openChunked } from "../src/lib/s3-compat/chunked.js";

const headersOf = (o) => ({ get: (n) => o[n.toLowerCase()] ?? null });
const cat = (...p) => Buffer.concat(p.map((x) => Buffer.from(x)));

// docs.aws.amazon.com/AmazonS3/latest/API/sigv4-streaming.html, "Example: PUT Object"
const EXAMPLE = {
  method: "PUT", url: new URL("https://s3.amazonaws.com/examplebucket/chunkObject.txt"), secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", now: Date.parse("2013-05-24T00:00:00Z"),
  headers: headersOf({ host: "s3.amazonaws.com", "x-amz-date": "20130524T000000Z", "x-amz-storage-class": "REDUCED_REDUNDANCY", "x-amz-content-sha256": "STREAMING-AWS4-HMAC-SHA256-PAYLOAD", "content-encoding": "aws-chunked", "x-amz-decoded-content-length": "66560", "content-length": "66824",
    authorization: "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=content-encoding;content-length;host;x-amz-content-sha256;x-amz-date;x-amz-decoded-content-length;x-amz-storage-class,Signature=4f232c4386841ef735655705268965c44a0e4690baa4adea153f7db9fa80a0a9" }),
};
const pieces = (first = "a".repeat(65536)) => cat(`10000;chunk-signature=ad80c730a21e5b8d04586a2213dd63b9a0e99e0e2307b0ade35a65485a288648\r\n`, first, `\r\n400;chunk-signature=0055627c9e194cb4542bae2aa5492e3c1575bbb81b612b7d234b86a503ef5497\r\n`, "a".repeat(1024), `\r\n0;chunk-signature=b6c6ea8a5354eaf15b3cb7646744f4275b71ea724fed81ceb9323e279d449df9\r\n\r\n`);

test("signed pieces: Amazon's published example is accepted and unwrapped", () => {
  assert.equal(pieces().length, 66824); const r = verifySigV4Request({ ...EXAMPLE, bodyBuffer: pieces() });
  assert.equal(r.ok, true, r.reason); assert.equal(r.body.toString(), "a".repeat(66560));
});
test("signed pieces: one changed byte, a missing piece or a wrong key is refused", () => {
  assert.equal(verifySigV4Request({ ...EXAMPLE, bodyBuffer: pieces("b" + "a".repeat(65535)) }).reason, "SignatureDoesNotMatch");
  assert.equal(verifySigV4Request({ ...EXAMPLE, bodyBuffer: pieces().subarray(0, 65536 + 90) }).ok, false);
  assert.equal(verifySigV4Request({ ...EXAMPLE, bodyBuffer: pieces(), secretAccessKey: "x" }).ok, false);
});
test("checksums: the standard check values", () => {
  const b = Buffer.from("123456789"); const hex = (n) => CHECKSUMS[`x-amz-checksum-${n}`](b).toString("hex");
  assert.equal(hex("crc32"), "cbf43926"); assert.equal(hex("crc32c"), "e3069283"); assert.equal(hex("crc64nvme"), "ae8b14860a799888");
  assert.equal(CHECKSUMS["x-amz-checksum-crc64nvme"](Buffer.from("hello body")).toString("base64"), "B6QOX+1jOOo=", "what the AWS CLI 2.44 sent for this text");
});
test("unsigned pieces: unwrapped, and refused when damaged, cut short, too long or without the promised checksum", () => {
  const kind = "STREAMING-UNSIGNED-PAYLOAD-TRAILER"; const h = (len = "10") => headersOf({ "x-amz-trailer": "x-amz-checksum-crc64nvme", "x-amz-decoded-content-length": len });
  const open = (raw, headers = h()) => openChunked({ raw: Buffer.from(raw), headers, contentSha256: kind }); const good = "A\r\nhello body\r\n0\r\nx-amz-checksum-crc64nvme:B6QOX+1jOOo=\r\n\r\n";
  assert.equal(open(good).body.toString(), "hello body");
  assert.equal(open("4\r\nhell\r\n6\r\no body\r\n0\r\nx-amz-checksum-crc64nvme:B6QOX+1jOOo=\r\n\r\n").body.toString(), "hello body");
  for (const [raw, headers] of [[good.replace("hello", "hallo")], [good, h("11")], ["A\r\nhello body\r\n0\r\n\r\n"], [good.slice(0, 9)], ["FFFFFFFF\r\nhi"], ["zz\r\n"], [""], ["A\r\nhello bodyXX0\r\n\r\n"]]) assert.ok(open(raw, headers).reason, JSON.stringify(raw));
  assert.equal(openChunked({ raw: Buffer.from("0\r\n\r\n"), headers: headersOf({}), contentSha256: kind }).body.length, 0, "an empty file");
  assert.ok(openChunked({ raw: pieces(), headers: headersOf({}), contentSha256: "STREAMING-AWS4-HMAC-SHA256-PAYLOAD" }).reason, "signed pieces need a signed request");
});
test("signed pieces with a signed checksum: accepted, and refused when the checksum's signature is wrong", () => {
  const key = Buffer.from("k"); const sign = (t) => createHmac("sha256", key).update(t).digest("hex"); const sha = (t) => createHash("sha256").update(t).digest("hex"); const scope = "20130524T000000Z\n20130524/us-east-1/s3/aws4_request"; const seed = "0".repeat(64);
  const s1 = sign(["AWS4-HMAC-SHA256-PAYLOAD", scope, seed, sha(""), sha("hello body")].join("\n")); const s0 = sign(["AWS4-HMAC-SHA256-PAYLOAD", scope, s1, sha(""), sha("")].join("\n")); const line = "x-amz-checksum-crc64nvme:B6QOX+1jOOo="; const st = sign(["AWS4-HMAC-SHA256-TRAILER", scope, s0, sha(`${line}\n`)].join("\n"));
  const raw = (t) => Buffer.from(`a;chunk-signature=${s1}\r\nhello body\r\n0;chunk-signature=${s0}\r\n${line}\r\nx-amz-trailer-signature:${t}\r\n\r\n`); const o = { headers: headersOf({ "x-amz-decoded-content-length": "10" }), contentSha256: "STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER", sign, seed, scope };
  assert.equal(openChunked({ ...o, raw: raw(st) }).body?.toString(), "hello body"); assert.equal(openChunked({ ...o, raw: raw("1".repeat(64)) }).reason, "SignatureDoesNotMatch");
});
test("a signed 'Content-Length: 0' or 'Accept-Encoding: identity' that the hosting platform changed on the way still matches, and nothing else does", () => {
  const secret = "s"; const H = (v) => createHmac("sha256", v[0]).update(v[1]).digest(); const sha = (v) => createHash("sha256").update(v).digest("hex");
  const go = (signedLength, body, sent, encoding) => {
    const names = `${encoding ? "accept-encoding;" : ""}content-length;host;x-amz-content-sha256;x-amz-date`; const date = "20261225T164508Z"; const scope = "20261225/inaya/s3/aws4_request";
    const canonical = ["DELETE", "/api/s3/b/four.bin", "", `${encoding ? `accept-encoding:${encoding[0]}\n` : ""}content-length:${signedLength}\nhost:h\nx-amz-content-sha256:UNSIGNED-PAYLOAD\nx-amz-date:${date}\n`, names, "UNSIGNED-PAYLOAD"].join("\n");
    const key = ["20261225", "inaya", "s3", "aws4_request"].reduce((k, v) => H([k, v]), "AWS4" + secret);
    const signature = createHmac("sha256", key).update(["AWS4-HMAC-SHA256", date, scope, sha(canonical)].join("\n")).digest("hex");
    const h = { host: "h", "x-amz-date": date, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", authorization: `AWS4-HMAC-SHA256 Credential=AK/${scope}, SignedHeaders=${names}, Signature=${signature}`, ...(sent == null ? {} : { "content-length": sent }), ...(encoding?.[1] ? { "accept-encoding": encoding[1] } : {}) };
    return verifySigV4Request({ method: "DELETE", url: new URL("https://h/api/s3/b/four.bin"), headers: headersOf(h), bodyBuffer: Buffer.from(body), secretAccessKey: secret, now: Date.parse("2026-12-25T16:45:08Z") }).ok;
  };
  assert.equal(go("0", "", null), true); assert.equal(go("0", "", "0"), true); assert.equal(go("0", "x", null), false); assert.equal(go("5", "", null), false); assert.equal(go("0", "", "5"), false);
  // "Accept-Encoding: identity" (Terraform, AWS SDK for Go), rewritten or dropped on the way; nothing else is let through
  assert.equal(go("0", "", null, ["identity", "gzip, br"]), true); assert.equal(go("0", "", null, ["identity", null]), true); assert.equal(go("0", "", null, ["gzip", "gzip"]), true); assert.equal(go("0", "", null, ["deflate", "gzip"]), false);
});

test("XML answers carry the XML header exactly once (twice is invalid, and the AWS tools report error 500)", async () => {
  const { xmlResponse } = await import("../src/lib/s3-compat/xml.js");
  for (const body of ["<A/>", '<?xml version="1.0" encoding="UTF-8"?><A/>']) {
    const out = await xmlResponse(body).text();
    assert.equal(out.match(/<\?xml/g).length, 1); assert.ok(out.endsWith("<A/>"));
  }
});

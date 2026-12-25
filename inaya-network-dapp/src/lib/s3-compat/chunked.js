// src/lib/s3-compat/chunked.js -- "aws-chunked" uploads: the AWS CLI version 2 and current AWS SDKs wrap the file in numbered pieces and put its
// checksum after the last one. x-amz-content-sha256 then holds one of the names below instead of the hash of the body.
//   STREAMING-UNSIGNED-PAYLOAD-TRAILER          pieces, checksum at the end
//   STREAMING-AWS4-HMAC-SHA256-PAYLOAD          every piece signed
//   STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER  every piece and the checksum signed
// Without this the wrapping itself was compared with the header, and every such upload was refused.
import { createHash, timingSafeEqual } from "node:crypto";
import { crc32 } from "node:zlib";
const UNSIGNED = "STREAMING-UNSIGNED-PAYLOAD-TRAILER"; const SIGNED = "STREAMING-AWS4-HMAC-SHA256-PAYLOAD"; const SIGNED_TRAILER = `${SIGNED}-TRAILER`;
export const isChunked = (contentSha256) => [UNSIGNED, SIGNED, SIGNED_TRAILER].includes(contentSha256);
const sha256Hex = (v) => createHash("sha256").update(v).digest("hex"); const EMPTY = sha256Hex("");

/* ---- checksums (base64 of the big-endian value) ---- */
let c32; function crc32c(buf) {
  if (!c32) { c32 = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1; c32[i] = c; } }
  let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ c32[(c ^ buf[i]) & 255]; return (c ^ 0xffffffff) >>> 0;
}
let hi64, lo64; function crc64nvme(buf) { // two 32-bit halves: BigInt would take seconds for a few megabytes
  if (!hi64) {
    hi64 = new Uint32Array(256); lo64 = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let h = 0, l = i; for (let k = 0; k < 8; k++) { const odd = l & 1; l = (l >>> 1) | ((h & 1) << 31); h >>>= 1; if (odd) { h ^= 0x9a6c9329; l ^= 0xac4bc9b5; } } hi64[i] = h; lo64[i] = l; }
  }
  let h = -1, l = -1; for (let i = 0; i < buf.length; i++) { const t = (l ^ buf[i]) & 255; l = ((l >>> 8) | (h << 24)) ^ lo64[t]; h = (h >>> 8) ^ hi64[t]; }
  const out = Buffer.alloc(8); out.writeUInt32BE(~h >>> 0, 0); out.writeUInt32BE(~l >>> 0, 4); return out;
}
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
export const CHECKSUMS = {
  "x-amz-checksum-crc32": (b) => u32(crc32(b)), "x-amz-checksum-crc32c": (b) => u32(crc32c(b)), "x-amz-checksum-crc64nvme": crc64nvme,
  "x-amz-checksum-sha1": (b) => createHash("sha1").update(b).digest(), "x-amz-checksum-sha256": (b) => createHash("sha256").update(b).digest(),
};

const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
/** Unwraps an upload. `sign(text)` gives the hex signature with this request's key, `seed` is the request's own signature and `scope` the two lines
 *  "date\ncredential scope"; without `sign` (links and Google sign-in) only the unsigned kind is taken. Returns { body } or { reason }. */
export function openChunked({ raw, headers, contentSha256, sign, seed, scope }) {
  const signed = contentSha256 !== UNSIGNED; if (signed && !sign) return { reason: "This kind of upload needs a signed request." };
  const bad = { reason: "The upload is damaged or incomplete. Please send it again." }; const parts = []; let at = 0; let last = seed;
  const line = () => { const end = raw.indexOf("\r\n", at); if (end < 0 || end - at > 4096) return null; const t = raw.toString("latin1", at, end); at = end + 2; return t; };
  for (;;) {
    const head = line(); const m = head === null ? null : /^([0-9a-fA-F]{1,8})(?:;chunk-signature=([0-9a-f]{64}))?$/.exec(head); if (!m || (signed && !m[2])) return bad;
    const size = parseInt(m[1], 16); if (at + size > raw.length) return bad; const data = raw.subarray(at, at + size); at += size;
    if (signed) { const expected = sign(["AWS4-HMAC-SHA256-PAYLOAD", scope, last, EMPTY, sha256Hex(data)].join("\n")); if (!same(expected, m[2])) return { reason: "SignatureDoesNotMatch" }; last = expected; }
    if (!size) break; if (line() !== "") return bad; parts.push(data);
  }
  const trailer = []; let trailerSignature = "";
  while (at < raw.length) { const t = line(); if (t === null) return bad; if (!t) continue; const i = t.indexOf(":"); if (i < 1) return bad; const [name, value] = [t.slice(0, i).trim().toLowerCase(), t.slice(i + 1).trim()]; if (name === "x-amz-trailer-signature") trailerSignature = value; else trailer.push([name, value]); }
  if (contentSha256 === SIGNED_TRAILER && !same(sign(["AWS4-HMAC-SHA256-TRAILER", scope, last, sha256Hex(trailer.map(([n, v]) => `${n}:${v}\n`).join(""))].join("\n")), trailerSignature)) return { reason: "SignatureDoesNotMatch" };
  const body = Buffer.concat(parts); const length = headers.get("x-amz-decoded-content-length"); if (length !== null && length !== undefined && Number(length) !== body.length) return bad;
  const promised = String(headers.get("x-amz-trailer") || "").toLowerCase().split(",").map((n) => n.trim()).filter(Boolean); if (promised.some((n) => !trailer.some(([t]) => t === n))) return bad;
  for (const [n, v] of trailer) if (CHECKSUMS[n] && !same(CHECKSUMS[n](body).toString("base64"), v)) return { reason: "The checksum does not match the file that arrived. Please send it again." };
  return { body };
}

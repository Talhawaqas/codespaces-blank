// test/inaya-code-storage.test.mjs -- the founder's storage check against a small stand-in for Filebase that checks the
// signature of every link itself, so "a bigger file is refused" is really tested.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, createHmac } from "node:crypto";
import { checkStorage, keepStorageReady, savedChecks } from "../src/lib/code/private/storageCheck.js";
import { ipfsStoreConfig, storeConfig } from "../src/lib/code/private/store.js";

const SECRET = "secret"; const h = (k, s) => createHmac("sha256", k).update(s).digest(); const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
function linkOk(req, u) {
  const q = u.searchParams; if (!q.get("X-Amz-Signature")) return false; const names = q.get("X-Amz-SignedHeaders"); const [, day, region] = q.get("X-Amz-Credential").split("/");
  const query = [...q].filter(([k]) => k !== "X-Amz-Signature").map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join("&"); const canon = [req.method, u.pathname, query, ...names.split(";").map((n) => `${n}:${req.headers[n] ?? ""}`), "", names, "UNSIGNED-PAYLOAD"].join("\n");
  const key = [day, region, "s3", "aws4_request"].reduce(h, `AWS4${SECRET}`); return h(key, `AWS4-HMAC-SHA256\n${q.get("X-Amz-Date")}\n${day}/${region}/s3/aws4_request\n${createHash("sha256").update(canon).digest("hex")}`).toString("hex") === q.get("X-Amz-Signature");
}
async function fake({ made = true, taken = false, cid = false, open = false, keep = false, sizes = true } = {}) {
  const files = new Map(); let cors = ""; const srv = createServer((req, res) => { const parts = []; req.on("data", (d) => parts.push(d)); req.on("end", () => {
    const body = Buffer.concat(parts); const u = new URL(req.url, "http://x"); const key = decodeURIComponent(u.pathname.split("/").slice(2).join("/")); const end = (s, b = "", hd = {}) => { res.writeHead(s, hd); res.end(b); };
    if (!key && !u.search && req.method === "HEAD") return end(taken ? 403 : made ? 200 : 404); if (!key && !u.search && req.method === "PUT") { made = true; return end(200); } if (!key && !u.search && req.method === "DELETE") { made = false; return end(204); } if (!made) return end(404);
    if (req.method === "OPTIONS") return end(200, "", cors.includes(req.headers.origin) && cors.includes(req.headers["access-control-request-method"]) ? { "access-control-allow-origin": req.headers.origin } : {});
    if (u.searchParams.has("cors")) { cors = body.toString(); return end(200); }
    if (u.searchParams.has("delete")) { if (!keep) for (const m of body.toString().matchAll(/<Key>([^<]+)/g)) files.delete(m[1]); return end(200, "<DeleteResult/>"); }
    if (u.searchParams.has("list-type")) return end(200, `<ListBucketResult>${[...files].map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>`).join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`);
    if (!req.headers.authorization && !(open && req.method === "GET") && !(linkOk(req, u) || (!sizes && req.method === "PUT"))) return end(403);
    if (req.method === "PUT") { files.set(key, body); return end(200); } if (!files.has(key)) return end(404); return end(200, req.method === "HEAD" ? "" : files.get(key), cid ? { "x-amz-meta-cid": "Qm1" } : {});
  }); }); await new Promise((r) => srv.listen(0, r)); return { url: `http://127.0.0.1:${srv.address().port}`, files, made: () => made, close: () => { srv.closeAllConnections(); srv.close(); } };
}
const run = async (o, kind = "business") => { const f = await fake(o); try { const r = await checkStorage(kind, { env: { INAYA_CODE_S3_BUCKET: "b", INAYA_CODE_S3_ENDPOINT: f.url, INAYA_CODE_IPFS_ENDPOINT: f.url, INAYA_CODE_IPFS_CREATE_ENDPOINT: f.url, INAYA_CODE_IPFS_BUCKET: "i", FILEBASE_ACCESS_KEY: "k", FILEBASE_SECRET_KEY: SECRET } }); return { ...r, bad: r.steps.filter((s) => !s.ok).map((s) => s.name), left: f.files.size, made: f.made() }; } finally { f.close(); } };

test("a good private space and a good IPFS space pass every step and are left empty", async () => { for (const [o, k] of [[{}, "business"], [{ cid: true }, "dapp"]]) { const r = await run(o, k); assert.deepEqual([r.bad, r.ok, r.left, r.steps.length], [[], true, 0, 9]); } });
test("a missing space is made, someone else's name is not used", async () => { for (const [o, k] of [[{ made: false }, "business"], [{ made: false, cid: true }, "dapp"]]) { const r = await run(o, k); assert.equal(r.ok, true); assert.equal(r.steps[0].note, "Made just now."); } const r = await run({ taken: true }); assert.deepEqual([r.ok, r.steps.length], [false, 1]); assert.match(r.steps[0].note, /someone else/); });
test("a space made as the wrong kind is removed again; one that was already there is left alone", async () => { const r = await run({ made: false }, "dapp"); assert.deepEqual([r.ok, r.made, r.steps.at(-1).name, r.steps.at(-1).ok], [false, false, "The wrong space was removed again", true]); assert.equal((await run({}, "dapp")).made, true); });
test("by itself: tests until right, then weekly, tells the founder only when something changes", async () => {
  const docs = new Map(); const meta = { findOne: async ({ _id }) => (docs.has(_id) ? { ...docs.get(_id) } : null), updateOne: async (q, u, o) => { const d = docs.get(q._id); if (!d && !o?.upsert) return { matchedCount: 0 }; if (d && q.at && q.at !== d.at) return { matchedCount: 0 }; docs.set(q._id, { ...(d || { _id: q._id }), ...u.$set }); return { matchedCount: 1 }; } };
  const env = { FILEBASE_ACCESS_KEY: "k", FILEBASE_SECRET_KEY: "s", INAYA_CODE_S3_BUCKET: "b" }; let ok = false; let checks = 0; const told = []; const t0 = Date.parse("2027-01-01T00:00:00Z"); const at = (min) => keepStorageReady({ env, meta, now: new Date(t0 + min * 60_000), tell: async (r) => told.push(r.ok), check: async (kind) => { checks++; return { kind, ok, steps: [{ name: "x", ok }] }; } });
  assert.deepEqual(await at(0), { business: "not ready" }); await at(2); assert.equal(checks, 1); await at(5); assert.equal(checks, 2); await at(10); assert.equal(checks, 2, "waits longer each time"); ok = true; await at(16); assert.equal(checks, 3); await at(600); assert.equal(checks, 3); await at(16 + 7 * 1440); assert.equal(checks, 4); assert.deepEqual(told, [false, true]);
  assert.deepEqual((await savedChecks(meta)).map((r) => [r.kind, r.ok]), [["business", true]]); env.INAYA_CODE_S3_BUCKET = "other"; await at(17 + 7 * 1440); assert.equal(checks, 5, "a new name is tested at once");
});
test("each problem is noticed", async () => {
  assert.deepEqual((await run({ cid: true })).bad, ["It is a private space, not IPFS"]); assert.deepEqual((await run({}, "dapp")).bad, ["It is an IPFS space"]); assert.deepEqual((await run({ open: true })).bad, ["Nobody can read it without a link from us"]);
  assert.deepEqual((await run({ keep: true })).bad, ["Deleting leaves nothing behind"]); assert.deepEqual((await run({ sizes: false })).bad, ["A bigger file than announced is refused"]);
});
test("no name saved: says so; the two versions never share a space by accident", async () => {
  assert.equal((await checkStorage("business", { env: { FILEBASE_ACCESS_KEY: "k", FILEBASE_SECRET_KEY: "s", FILEBASE_BUCKET: "documents" } })).ok, false); assert.equal(storeConfig({ FILEBASE_ACCESS_KEY: "k", FILEBASE_SECRET_KEY: "s", FILEBASE_BUCKET: "documents" }), null);
  assert.equal(ipfsStoreConfig({ FILEBASE_ACCESS_KEY: "k", FILEBASE_SECRET_KEY: "s", INAYA_CODE_S3_BUCKET: "b" }), null);
});

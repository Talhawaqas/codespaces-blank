// Supabase second copy of the daily backup: upload, 14-day pruning, read-back and decrypt, failure isolation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";

process.env.DB_BACKUP_ENCRYPTION_KEY = randomBytes(32).toString("base64"); // throwaway test key
const { copyToSupabase, listSupabaseBackups, readBackup, encryptBackup, verifyRestore, SUPABASE_BUCKET } = await import("../src/lib/dbBackup.js");

function fakeSupabase({ failUpload = false } = {}) {
  const files = new Map(); let bucket = null;
  const api = {
    async upload(path, buf) { if (failUpload) return { error: { message: "quota" } }; if (files.has(path)) return { error: { message: "exists" } }; files.set(path, Buffer.from(buf)); return { data: { path } }; },
    async list(prefix) {
      if (!prefix) return { data: [...new Set([...files.keys()].map((k) => k.split("/")[0]))].map((name) => ({ name })) };
      return { data: [...files.keys()].filter((k) => k.startsWith(prefix + "/")).map((k) => ({ name: k.slice(prefix.length + 1) })) };
    },
    async remove(paths) { for (const p of paths) files.delete(p); return { data: paths }; },
    async download(path) { const b = files.get(path); return b ? { data: new Blob([b]) } : { error: { message: "not found" } }; },
  };
  return { files, get bucket() { return bucket; }, storage: {
    async getBucket(n) { return bucket === n ? { data: { name: n } } : { error: { message: "not found" } }; },
    async createBucket(n, opts) { assert.equal(opts.public, false); bucket = n; return { data: { name: n } }; },
    from(n) { assert.equal(n, SUPABASE_BUCKET); return api; },
  } };
}

test("uploads to a private bucket, prunes copies older than 14 days, reads back exactly", async () => {
  const sb = fakeSupabase();
  sb.files.set("2026-11-20/old.bin", Buffer.from("x"));
  sb.files.set("2026-12-10/recent.bin", Buffer.from("y"));
  const plain = gzipSync(Buffer.from('{"c":"orgs","d":{"_id":"a"}}', "utf8"));
  const r = await copyToSupabase({ day: "2026-12-17", fileName: "inaya-db-1.bin", buf: encryptBackup(plain), now: Date.parse("2026-12-17T02:30:00Z"), client: sb });
  assert.equal(r.ok, true);
  assert.equal(r.path, "supabase:2026-12-17/inaya-db-1.bin");
  assert.equal(r.pruned, 1);
  assert.equal(sb.bucket, SUPABASE_BUCKET);
  assert.ok(!sb.files.has("2026-11-20/old.bin") && sb.files.has("2026-12-10/recent.bin"));
  assert.deepEqual(await listSupabaseBackups({ client: sb }), ["supabase:2026-12-17/inaya-db-1.bin", "supabase:2026-12-10/recent.bin"]);
  assert.equal(await readBackup(r.path, { supabaseClient: sb }), '{"c":"orgs","d":{"_id":"a"}}');
});

test("a failed or missing Supabase never throws (main backup continues)", async () => {
  const bad = await copyToSupabase({ day: "2026-12-17", fileName: "f.bin", buf: Buffer.from("z"), client: fakeSupabase({ failUpload: true }) });
  assert.equal(bad.ok, false); assert.match(bad.error, /quota/);
  const none = await copyToSupabase({ day: "2026-12-17", fileName: "f.bin", buf: Buffer.from("z"), client: null });
  assert.equal(none.ok, false); assert.equal(none.skipped, true);
});

test("restore check: the Supabase copy reads back and every record rebuilds; a changed or short copy fails", async () => {
  const sb = fakeSupabase();
  const lines = [
    JSON.stringify({ c: "orgs", d: { _id: { $oid: "6b234acb7c323db19b552e33" }, name: "A", createdAt: { $date: { $numberLong: "1797474934698" } } } }),
    JSON.stringify({ c: "orgs", d: { _id: { $oid: "6b234acb7c323db19b552e34" }, name: "B" } }),
    JSON.stringify({ c: "invoices", d: { _id: { $oid: "6b234acb7c323db19b552e35" }, amount: { $numberDouble: "80.5" } } }),
  ].join("\n");
  const r = await copyToSupabase({ day: "2026-12-17", fileName: "full.bin", buf: encryptBackup(gzipSync(Buffer.from(lines))), now: Date.parse("2026-12-17T02:30:00Z"), client: sb });
  const ok = await verifyRestore(r.path, { orgs: 2, invoices: 1, empty_one: 0 }, { supabaseClient: sb });
  assert.deepEqual([ok.ok, ok.documents, ok.collections], [true, 3, 3]);
  const short = await verifyRestore(r.path, { orgs: 3, invoices: 1 }, { supabaseClient: sb });
  assert.equal(short.ok, false); assert.match(short.mismatches[0], /orgs: saved 3, read back 2/);
  const buf = sb.files.get("2026-12-17/full.bin"); buf[buf.length - 1] ^= 1; // one changed byte
  const bad = await verifyRestore(r.path, { orgs: 2, invoices: 1 }, { supabaseClient: sb });
  assert.equal(bad.ok, false); assert.ok(bad.error);
});

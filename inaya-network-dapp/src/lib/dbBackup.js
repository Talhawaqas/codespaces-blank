// src/lib/dbBackup.js
//
// Daily database backup (founder request, 16 Nov 2026, after every `orgs` record was found deleted on
// 15 Nov with no backup to restore from). Once a day /api/cron/db-backup writes a snapshot of every
// collection to Vercel Blob (the store is private: reading needs the Blob token):
//   - one gzip of NDJSON lines {"c": "<collection>", "d": <document as canonical Extended JSON>}, so
//     ObjectIds, dates and binary data restore exactly;
//   - encrypted with AES-256-GCM using DB_BACKUP_ENCRYPTION_KEY (32 bytes, base64), on top of the private
//     store. Without the key a backup cannot be read: keep a copy of the key outside Vercel;
//   - 14 daily backups are kept; older ones are deleted.
// Skipped: the AI search index (rag_chunks, rag_embedding_cache), which is rebuilt from source files.
// Restore with scripts/db-restore.mjs (insert-only: never overwrites existing records).
// Second copy (founder decision 16 Dec 2026: Supabase is the backup database until Atlas goes paid): the same
// encrypted file is also uploaded to the private Supabase Storage bucket "inaya-db-backups", kept 14 days.
// A failed Supabase copy never fails the main backup; it is recorded in the run summary and logged.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { put, list, del, get } from "@vercel/blob";
import { BSON } from "mongodb";
import { connectToDatabase } from "./mongodb.js";

const { EJSON } = BSON;
export const BACKUP_PREFIX = "db-backups/";
const KEEP_DAYS = 14;
const SKIP = /^(system\.|rag_chunks$|rag_embedding_cache$)/;
const MAGIC = Buffer.from("INAYADB1");
export const SUPABASE_BUCKET = "inaya-db-backups";
export const SUPABASE_PREFIX = "supabase:";

async function defaultSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL; const k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !k) return null;
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, k, { auth: { persistSession: false } });
}

/** Uploads one encrypted backup to Supabase Storage and deletes copies older than KEEP_DAYS. */
export async function copyToSupabase({ day, fileName, buf, now = Date.now(), client = undefined }) {
  const sb = client === undefined ? await defaultSupabase() : client;
  if (!sb) return { ok: false, skipped: true, error: "Supabase is not configured." };
  try {
    const st = sb.storage;
    const b = await st.getBucket(SUPABASE_BUCKET);
    if (b.error || !b.data) {
      const c = await st.createBucket(SUPABASE_BUCKET, { public: false });
      if (c.error && !/exist/i.test(c.error.message || "")) throw new Error(`bucket: ${c.error.message}`);
    }
    const path = `${day}/${fileName}`;
    const up = await st.from(SUPABASE_BUCKET).upload(path, buf, { contentType: "application/octet-stream", upsert: false });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    const cutoffDay = new Date(now - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
    const top = await st.from(SUPABASE_BUCKET).list("", { limit: 1000 });
    let pruned = 0;
    for (const f of top.data || []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.name) || f.name >= cutoffDay) continue;
      const inner = await st.from(SUPABASE_BUCKET).list(f.name, { limit: 1000 });
      const paths = (inner.data || []).map((x) => `${f.name}/${x.name}`);
      if (paths.length) { const r = await st.from(SUPABASE_BUCKET).remove(paths); if (!r.error) pruned += paths.length; }
    }
    return { ok: true, path: `${SUPABASE_PREFIX}${path}`, pruned };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/** Lists the Supabase copies, newest day first: ["supabase:YYYY-MM-DD/file.bin", ...]. */
export async function listSupabaseBackups({ client = undefined } = {}) {
  const sb = client === undefined ? await defaultSupabase() : client;
  if (!sb) return [];
  const st = sb.storage.from(SUPABASE_BUCKET);
  const top = await st.list("", { limit: 1000 });
  const out = [];
  for (const f of (top.data || []).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.name)).sort((a, b) => b.name.localeCompare(a.name))) {
    const inner = await st.list(f.name, { limit: 1000 });
    for (const x of inner.data || []) out.push(`${SUPABASE_PREFIX}${f.name}/${x.name}`);
  }
  return out;
}

function key() {
  const raw = Buffer.from(String(process.env.DB_BACKUP_ENCRYPTION_KEY || "").trim(), "base64");
  if (raw.length !== 32) throw new Error("DB_BACKUP_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
  return raw;
}

/** Layout: "INAYADB1" | 12-byte IV | 16-byte auth tag | ciphertext (gzip of NDJSON). */
export function encryptBackup(plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function decryptBackup(buf) {
  if (!buf.subarray(0, 8).equals(MAGIC)) throw new Error("Not an Inaya database backup.");
  const decipher = createDecipheriv("aes-256-gcm", key(), buf.subarray(8, 20));
  decipher.setAuthTag(buf.subarray(20, 36));
  return gunzipSync(Buffer.concat([decipher.update(buf.subarray(36)), decipher.final()]));
}

/** Takes one snapshot, uploads it, prunes old ones. Returns a summary. */
export async function runDbBackup({ supabaseClient = undefined } = {}) {
  key(); // fail fast before reading anything
  const { db } = await connectToDatabase();
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !SKIP.test(n)).sort();
  const lines = [];
  const counts = {};
  for (const name of names) {
    let n = 0;
    for await (const doc of db.collection(name).find({})) {
      lines.push(JSON.stringify({ c: name, d: EJSON.serialize(doc, { relaxed: false }) }));
      n++;
    }
    counts[name] = n;
  }
  const takenAt = new Date().toISOString();
  const plain = gzipSync(Buffer.from(lines.join("\n"), "utf8"));
  const day = takenAt.slice(0, 10);
  const fileName = `inaya-db-${takenAt.replace(/[:.]/g, "-")}.bin`;
  const encrypted = encryptBackup(plain);
  const blob = await put(`${BACKUP_PREFIX}${day}/${fileName}`, encrypted, {
    access: "private", addRandomSuffix: true, contentType: "application/octet-stream",
  });
  const sbCopy = await copyToSupabase({ day, fileName, buf: encrypted, client: supabaseClient });
  if (!sbCopy.ok) console.warn(`[db-backup] Supabase copy not made: ${sbCopy.error}`);
  // Restore check: read the Supabase copy back, decrypt it and rebuild every record, then compare with what was saved.
  const restoreCheck = sbCopy.ok ? await verifyRestore(sbCopy.path, counts, { supabaseClient }) : null;
  if (restoreCheck) console[restoreCheck.ok ? "log" : "warn"](`[db-backup] restore check ${restoreCheck.ok ? "passed" : "FAILED"}: ${restoreCheck.collections} collections, ${restoreCheck.documents} documents read back${restoreCheck.ok ? ", all match" : `; ${restoreCheck.error || restoreCheck.mismatches.slice(0, 5).join("; ")}`}`);
  const documents = Object.values(counts).reduce((a, b) => a + b, 0);
  const summary = { restoreCheck: restoreCheck && { ok: restoreCheck.ok, documents: restoreCheck.documents, collections: restoreCheck.collections }, takenAt, url: blob.url, pathname: blob.pathname, bytes: plain.length, collections: names.length, documents, orgs: counts.orgs ?? 0, orgMembers: counts.org_members ?? 0, supabase: sbCopy.ok ? { ok: true, path: sbCopy.path } : { ok: false, error: sbCopy.error } };
  await db.collection("_meta").updateOne(
    { _id: "dbBackups" },
    { $push: { runs: { $each: [summary], $slice: -30 } }, $set: { lastSuccessAt: takenAt } },
    { upsert: true }
  );

  // Retention: delete backups older than KEEP_DAYS.
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  const old = [];
  let cursor;
  do {
    const r = await list({ prefix: BACKUP_PREFIX, cursor, limit: 1000 });
    for (const b of r.blobs) if (new Date(b.uploadedAt).getTime() < cutoff) old.push(b.url);
    cursor = r.cursor;
  } while (cursor);
  if (old.length) await del(old);
  return { ...summary, pruned: old.length };
}

/** Restore check (read-only): downloads a backup, decrypts it (the AES-GCM tag proves it is unaltered), rebuilds every
 *  record exactly as a restore would insert it, and compares the counts per collection with `expected`. Never throws. */
export async function verifyRestore(pathnameOrUrl, expected, { supabaseClient = undefined } = {}) {
  try {
    const text = await readBackup(pathnameOrUrl, { supabaseClient });
    const got = {}; let documents = 0;
    for (const line of text.split("\n")) {
      if (!line) continue;
      const { c, d } = JSON.parse(line);
      const doc = EJSON.deserialize(d, { relaxed: false });
      if (!c || !doc || typeof doc !== "object") throw new Error(`unreadable record in line ${documents + 1}`);
      got[c] = (got[c] || 0) + 1; documents++;
    }
    const names = new Set([...Object.keys(expected), ...Object.keys(got)]);
    const mismatches = [...names].filter((n) => (expected[n] || 0) !== (got[n] || 0)).map((n) => `${n}: saved ${expected[n] || 0}, read back ${got[n] || 0}`);
    return { ok: mismatches.length === 0, collections: names.size, documents, mismatches };
  } catch (err) {
    return { ok: false, collections: 0, documents: 0, mismatches: [], error: err.message };
  }
}

/** Downloads a backup (pathname or URL) from the private Blob store and returns the decrypted NDJSON text. */
export async function readBackup(pathnameOrUrl, { supabaseClient = undefined } = {}) {
  if (String(pathnameOrUrl).startsWith(SUPABASE_PREFIX)) {
    const sb = supabaseClient === undefined ? await defaultSupabase() : supabaseClient;
    if (!sb) throw new Error("Supabase is not configured.");
    const r = await sb.storage.from(SUPABASE_BUCKET).download(String(pathnameOrUrl).slice(SUPABASE_PREFIX.length));
    if (r.error || !r.data) throw new Error("Backup not found in Supabase.");
    return decryptBackup(Buffer.from(await r.data.arrayBuffer())).toString("utf8");
  }
  const result = await get(pathnameOrUrl, { access: "private", token: process.env.BLOB_READ_WRITE_TOKEN });
  if (!result) throw new Error("Backup not found in storage.");
  return decryptBackup(Buffer.from(await new Response(result.stream).arrayBuffer())).toString("utf8");
}

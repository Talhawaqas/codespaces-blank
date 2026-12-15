// src/lib/adminCleanup.js
//
// Founder tools (13 Dec 2026) for two problems found in the live check:
//
// 1. Filebase space. The free Filebase plan holds 500 objects ("pins"). When it is full every upload in the app fails
//    (Help screenshots and videos, Workspace files, S3-style uploads). This lists what is in the bucket and sorts each
//    object by whether anything in Inaya still uses it. Only objects nothing uses can be deleted, and only after the
//    founder ticks them and types the exact number. Objects whose names this tool cannot check are always kept.
//
// 2. Test companies. The app had no way to delete a company. A company can be deleted here only if its owner uses an
//    internal or reserved test domain (the same rule the free-plan report uses), it is not Inaya's support desk, and
//    the founder types the company's exact name. Its files then show up in (1) as "no longer used".
//
// Each action leaves a record in billing_requests (kind "admin_cleanup", no orgId field, so no company query sees it).

import { S3Client, ListObjectsV2Command, DeleteObjectsCommand, ListBucketsCommand } from "@aws-sdk/client-s3";
import { connectToDatabase } from "./mongodb.js";
import { toObjectId } from "./orgs.js";
import { realStorageAllowed } from "./pinningProviders/testGuard.js";

// Filebase moved to a paid plan on 15 Dec 2026, so there is no 500-file cap any more. A cap is shown only if one is
// set again in FILEBASE_FILE_LIMIT (e.g. after a downgrade).
export const fileLimit = () => { const n = Number(process.env.FILEBASE_FILE_LIMIT); return Number.isFinite(n) && n > 0 ? n : null; };
const INTERNAL_DOMAINS = ["inayanetwork.com"];
const TEST_DOMAIN_RE = /\.(test|example|invalid|localhost)$|^example\.(com|org|net)$/i;
const MAX_DELETE = 1000;
const RECENT_MS = 24 * 60 * 60 * 1000;

// ----------------------------------------------------------------------------------------------- Filebase objects

let backendForTests = null;
export function setCleanupBackendForTests(b) { backendForTests = b; }

function client() {
  if (backendForTests) return backendForTests;
  if (!realStorageAllowed()) throw Object.assign(new Error("Storage is off during test runs."), { status: 503 });
  const { FILEBASE_ACCESS_KEY: accessKeyId, FILEBASE_SECRET_KEY: secretAccessKey, FILEBASE_BUCKET: bucket } = process.env;
  if (!accessKeyId || !secretAccessKey || !bucket) throw Object.assign(new Error("Filebase is not configured on this server."), { status: 503 });
  const s3 = new S3Client({ endpoint: "https://s3.filebase.io", region: "auto", forcePathStyle: true, credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  return {
    async list() {
      const out = []; let ContinuationToken;
      do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken }));
        for (const o of page.Contents || []) out.push({ key: o.Key, size: Number(o.Size) || 0, lastModified: o.LastModified ? new Date(o.LastModified).toISOString() : null });
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken);
      return out;
    },
    async buckets() {
      const r = await s3.send(new ListBucketsCommand({}));
      const out = [];
      for (const b of r.Buckets || []) {
        let count = 0; let ContinuationToken;
        try {
          do { const page = await s3.send(new ListObjectsV2Command({ Bucket: b.Name, ContinuationToken })); count += (page.Contents || []).length; ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined; } while (ContinuationToken);
          out.push({ name: b.Name, files: count, current: b.Name === bucket });
        } catch { out.push({ name: b.Name, files: null, current: b.Name === bucket }); }
      }
      return out;
    },
    async remove(keys) {
      let deleted = 0; const failed = [];
      for (let i = 0; i < keys.length; i += 500) {
        const batch = keys.slice(i, i + 500);
        const r = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }));
        const errs = (r.Errors || []).map((e) => e.Key);
        failed.push(...errs); deleted += batch.length - errs.length;
      }
      return { deleted, failed };
    },
  };
}

/** Pure. What an object name tells us: which record could use it. Names come from the app's own write paths. */
export function parseObjectKey(key) {
  const k = String(key || "");
  let m = k.match(/^ws\/([^/]+)\/([0-9a-f]{24})\//);
  if (m) return { kind: "piece", orgId: m[1], prefix: `ws/${m[1]}/${m[2]}/` };
  m = k.match(/^s3-compat:([0-9a-f]{24}):.*:([0-9a-f]{24}):(alpha|beta)$/);
  if (m) return { kind: "workspace", orgId: m[1], documentId: m[2] };
  m = k.match(/^([0-9a-f]{64})_[^/]+$/i);
  if (m) return { kind: "backup", fileHash: m[1].toLowerCase() };
  m = k.match(/^s3-compat-wallet:(0x[0-9a-fA-F]{40}):/);
  if (m) return { kind: "wallet", owner: m[1].toLowerCase() };
  return { kind: "other" };
}

/** Pure. A plain-words group for every object name, so "Not checked" files can be understood at a glance. */
export function groupOf(key) {
  const k = String(key || ""); const p = parseObjectKey(k);
  if (p.kind === "piece") return "Large-file pieces (Workspace)";
  if (p.kind === "workspace") return "Workspace files (S3-style)";
  if (p.kind === "wallet") return "Wallet vault files";
  if (k.startsWith("resilience_")) return "Storage self-check copies";
  if (k.startsWith("inaya-sign-")) return "Signing certificates";
  if (k.startsWith("inaya_backup_replica_")) return "Backup copies (unnamed)";
  if (p.kind === "backup") return /_recovered_\d+$/.test(k) ? "Backup copies (recovered)" : "Backup copies of uploads";
  if (/_\d{13}_[0-9a-f]{8}$/.test(k)) return "Uploads (Workspace and dApp)";
  return "Other";
}

export const STATUS = {
  unused: "No longer used (the file was deleted, or the upload never finished)",
  in_use: "In use: kept",
  recent: "Added in the last 24 hours: kept (an upload may still be finishing)",
  unchecked: "Not checked: kept",
};

/** Pure. Decides one object's status from what referenced it. refs: { live: number, deleted: number, found: boolean }. */
export function decideStatus(parsed, refs, lastModified = null, now = Date.now()) {
  if (parsed.kind === "other") return "unchecked";
  if (refs.live > 0) return "in_use";
  if (!lastModified || now - new Date(lastModified).getTime() < RECENT_MS) return "recent";
  return "unused"; // only deleted records, or no record at all (a pin written before a failed database write)
}

async function referencesFor(objects) {
  const { db } = await connectToDatabase();
  const keys = objects.map((o) => o.key);
  const prefixes = [...new Set(objects.map((o) => o.parsed.prefix).filter(Boolean))];
  const proj = { projection: { cidAlpha: 1, cidBeta: 1, "storage.prefix": 1, deletedAt: 1, storagePurgedAt: 1, legalHold: 1, retentionUntil: 1 } };
  const [orgDocs, walletDocs] = await Promise.all([
    db.collection("org_documents").find({ $or: [{ cidAlpha: { $in: keys } }, { cidBeta: { $in: keys } }, ...(prefixes.length ? [{ "storage.prefix": { $in: prefixes } }] : [])] }, proj).toArray(),
    db.collection("metadata_files").find({ $or: [{ cidAlpha: { $in: keys } }, { cidBeta: { $in: keys } }, ...(prefixes.length ? [{ "storage.prefix": { $in: prefixes } }] : [])] }, proj).toArray(),
  ]);
  const hashes = [...new Set(objects.map((o) => o.parsed.fileHash).filter(Boolean))];
  const hashDocs = hashes.length ? [
    ...(await db.collection("org_documents").find({ fileHash: { $in: hashes } }, { projection: { fileHash: 1, deletedAt: 1, storagePurgedAt: 1, legalHold: 1, retentionUntil: 1 } }).toArray()),
    ...(await db.collection("metadata_files").find({ fileHash: { $in: hashes } }, { projection: { fileHash: 1, deletedAt: 1, storagePurgedAt: 1 } }).toArray()).map((d) => ({ ...d, __wallet: true })),
  ] : [];
  const map = new Map();
  // A deleted record frees its file only when nothing can bring it back: a deleted Workspace file without a legal hold
  // or an unexpired retention date. Deleted wallet files stay in the vault's trash and can be restored, so they keep it.
  const now = new Date().toISOString();
  const gone = (d, wallet) => !!d.storagePurgedAt || (!wallet && !!d.deletedAt && d.legalHold !== true && !(d.retentionUntil && String(d.retentionUntil) > now));
  const add = (ref, d, wallet) => { if (!ref) return; const r = map.get(ref) || { live: 0, deleted: 0 }; if (gone(d, wallet)) r.deleted++; else r.live++; map.set(ref, r); };
  for (const d of orgDocs) { add(d.cidAlpha, d, false); add(d.cidBeta, d, false); add(d.storage?.prefix, d, false); }
  for (const d of walletDocs) { add(d.cidAlpha, d, true); add(d.cidBeta, d, true); add(d.storage?.prefix, d, true); }
  for (const d of hashDocs) add(`hash:${String(d.fileHash).toLowerCase()}`, d, d.__wallet === true);
  return (o) => map.get(o.parsed.fileHash ? `hash:${o.parsed.fileHash}` : o.parsed.prefix || o.key) || { live: 0, deleted: 0 };
}

/** Lists the bucket with a status per object. Pieces of one large file are grouped under their upload. */
export async function storageReport() {
  const objects = (await client().list()).map((o) => ({ ...o, parsed: parseObjectKey(o.key) }));
  const refOf = await referencesFor(objects);
  const rows = objects.map((o) => {
    const refs = refOf(o);
    return { key: o.key, group: groupOf(o.key), size: o.size, lastModified: o.lastModified, kind: o.parsed.kind, orgId: o.parsed.orgId || null, status: decideStatus(o.parsed, refs, o.lastModified), deletedRecords: refs.deleted };
  });
  const count = (s) => rows.filter((r) => r.status === s).length;
  const groups = {}; for (const r of rows) { const g = (groups[r.group] ||= { group: r.group, files: 0, bytes: 0, statuses: {} }); g.files++; g.bytes += r.size; g.statuses[r.status] = (g.statuses[r.status] || 0) + 1; if (r.status === "unchecked") { g.examples ||= []; if (g.examples.length < 3) g.examples.push(r.key.slice(0, 80)); } }
  let buckets = null; try { buckets = client().buckets ? await client().buckets() : null; } catch { buckets = null; }
  return {
    generatedAt: new Date().toISOString(), limit: fileLimit(), total: rows.length, totalBytes: rows.reduce((t, r) => t + (Number(r.size) || 0), 0),
    summary: { unused: count("unused"), in_use: count("in_use"), recent: count("recent"), unchecked: count("unchecked") },
    unusedBytes: rows.filter((r) => r.status === "unused").reduce((a, r) => a + r.size, 0),
    statusLabels: STATUS, groups: Object.values(groups).sort((a, b) => b.files - a.files), buckets,
    accountFiles: buckets?.every((b) => b.files !== null) ? buckets.reduce((a, b) => a + b.files, 0) : null, rows,
  };
}

/** Deletes objects the founder ticked. Re-checks every key now: anything that is not "no longer used" is skipped. */
export async function deleteUnusedObjects({ keys, confirmCount, actor }) {
  const wanted = [...new Set((Array.isArray(keys) ? keys : []).map(String))];
  if (!wanted.length) return { error: "Tick at least one file.", status: 400 };
  if (wanted.length > MAX_DELETE) return { error: `At most ${MAX_DELETE} files at a time.`, status: 400 };
  if (Number(confirmCount) !== wanted.length) return { error: `Type the exact number of files to delete (${wanted.length}).`, status: 400 };
  const report = await storageReport();
  const byKey = new Map(report.rows.map((r) => [r.key, r]));
  const allowed = wanted.filter((k) => byKey.get(k)?.status === "unused");
  const skipped = wanted.filter((k) => !allowed.includes(k));
  const r = allowed.length ? await client().remove(allowed) : { deleted: 0, failed: [] };
  const { db } = await connectToDatabase();
  await db.collection("billing_requests").insertOne({ kind: "admin_cleanup", action: "filebase_delete_unused", at: new Date().toISOString(), by: actor, requested: wanted.length, deleted: r.deleted, failed: r.failed.length, skipped: skipped.length, beforeTotal: report.total });
  return { ok: true, deleted: r.deleted, failed: r.failed.length, skipped: skipped.length, skippedReason: skipped.length ? "Something started using these files, or they are no longer in the bucket." : null };
}

// ----------------------------------------------------------------------------------------------- Test companies

const domainOf = (email) => String(email || "").toLowerCase().split("@")[1] || "";
/** Pure. Only internal / reserved test domains, never Inaya's support desk. */
export function deletableCompany(org, supportOrgId = process.env.INAYA_SUPPORT_ORG_ID) {
  if (!org?._id) return { ok: false, reason: "Company not found." };
  if (supportOrgId && String(org._id) === String(supportOrgId)) return { ok: false, reason: "This is Inaya's support desk. It can never be deleted here." };
  const dom = domainOf(org.ownerEmail);
  if (!(INTERNAL_DOMAINS.includes(dom) || TEST_DOMAIN_RE.test(dom))) return { ok: false, reason: "Only internal or test companies (owner on inayanetwork.com or a reserved test domain) can be deleted here." };
  return { ok: true };
}

const SKIP = /^system\./;
async function companyCollections(db, oid) {
  const filter = { $or: [{ orgId: oid }, { orgId: String(oid) }] };
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !SKIP.test(n) && n !== "orgs").sort();
  const counts = [];
  for (let i = 0; i < names.length; i += 16) {
    const part = await Promise.all(names.slice(i, i + 16).map(async (name) => ({ name, count: await db.collection(name).countDocuments(filter).catch(() => 0) })));
    counts.push(...part.filter((c) => c.count));
  }
  return { filter, counts };
}

/** Internal and test companies, with what deleting each would remove. Read-only. */
export async function testCompanies() {
  const { db } = await connectToDatabase();
  const orgs = await db.collection("orgs").find({}, { projection: { name: 1, ownerEmail: 1, createdAt: 1 } }).toArray();
  return orgs.filter((o) => deletableCompany(o).ok).map((o) => ({ orgId: String(o._id), name: o.name || "(no name)", ownerEmail: o.ownerEmail, createdAt: o.createdAt || null }));
}

export async function companyDeletePreview(orgId) {
  if (!/^[a-f0-9]{24}$/i.test(String(orgId || ""))) return { error: "orgId is required.", status: 400 };
  const { db } = await connectToDatabase();
  const org = await db.collection("orgs").findOne({ _id: toObjectId(orgId) });
  const gate = deletableCompany(org);
  if (!gate.ok) return { error: gate.reason, status: org ? 403 : 404 };
  const { counts } = await companyCollections(db, org._id);
  return { orgId: String(org._id), name: org.name || "", ownerEmail: org.ownerEmail, records: counts.reduce((a, c) => a + c.count, 0), collections: counts };
}

/** Deletes several test companies at once. The founder must type the exact number. Each is re-checked first. */
export async function deleteTestCompanies({ orgIds, confirmCount, actor }) {
  const ids = [...new Set((Array.isArray(orgIds) ? orgIds : []).map(String))].filter((x) => /^[a-f0-9]{24}$/i.test(x));
  if (!ids.length) return { error: "Tick at least one company.", status: 400 };
  if (ids.length > 200) return { error: "At most 200 companies at a time.", status: 400 };
  if (Number(confirmCount) !== ids.length) return { error: `Type the exact number of companies to delete (${ids.length}).`, status: 400 };
  const { db } = await connectToDatabase();
  const orgs = await db.collection("orgs").find({ _id: { $in: ids.map((x) => toObjectId(x)) } }, { projection: { name: 1, ownerEmail: 1 } }).toArray();
  const ok = orgs.filter((o) => deletableCompany(o).ok);
  const skipped = ids.length - ok.length;
  if (!ok.length) return { ok: true, deleted: 0, records: 0, skipped };
  const oids = ok.map((o) => o._id);
  const filter = { $or: [{ orgId: { $in: oids } }, { orgId: { $in: oids.map(String) } }] };
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !SKIP.test(n) && n !== "orgs");
  let records = 0; const touched = [];
  for (let i = 0; i < names.length; i += 16) {
    const part = await Promise.all(names.slice(i, i + 16).map(async (name) => ({ name, n: (await db.collection(name).deleteMany(filter).catch(() => ({ deletedCount: 0 }))).deletedCount || 0 })));
    for (const p of part) if (p.n) { records += p.n; touched.push(p.name); }
  }
  await db.collection("orgs").deleteMany({ _id: { $in: oids } });
  await db.collection("billing_requests").insertOne({ kind: "admin_cleanup", action: "test_companies_deleted", at: new Date().toISOString(), by: actor, deletedOrgIds: oids.map(String), count: oids.length, records, collections: touched, skipped });
  return { ok: true, deleted: oids.length, records, skipped, note: "Their stored files now show as no longer used under Filebase space." };
}

/** Deletes a test company and every record that carries its id. The founder must type the exact company name. */
export async function deleteTestCompany({ orgId, confirmName, actor }) {
  const preview = await companyDeletePreview(orgId);
  if (preview.error) return preview;
  if (String(confirmName || "").trim() !== String(preview.name).trim() || !preview.name) return { error: "Type the company's exact name to confirm.", status: 400 };
  const { db } = await connectToDatabase();
  const oid = toObjectId(orgId);
  const { filter, counts } = await companyCollections(db, oid);
  let removed = 0;
  for (const { name } of counts) removed += (await db.collection(name).deleteMany(filter)).deletedCount || 0;
  await db.collection("orgs").deleteOne({ _id: oid });
  await db.collection("billing_requests").insertOne({ kind: "admin_cleanup", action: "test_company_deleted", at: new Date().toISOString(), by: actor, deletedOrgId: String(oid), name: preview.name, ownerDomain: domainOf(preview.ownerEmail), records: removed, collections: counts.map((c) => c.name) });
  return { ok: true, records: removed, collections: counts.length, note: "Its stored files now show as no longer used under Filebase space." };
}

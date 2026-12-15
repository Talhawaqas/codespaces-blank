// scripts/restore-drill.mjs -- Launch Readiness SOW 5.1: backup + restore drill. TEST COPY ONLY.
//
// Runs the real daily backup code (src/lib/dbBackup.js: snapshot, gzip, AES-256-GCM) against a test database with the
// Blob store replaced by a local folder, then:
//   1. "loses" one synthetic company (deletes its records),
//   2. restores it insert-only from the backup (same logic as scripts/db-restore.mjs),
//   3. restores the WHOLE backup into an empty database to time a full recovery,
// and checks that every restored record is byte-identical to the original. Prints a JSON report.
//
//   MONGODB_URI=mongodb://127.0.0.1:27999/?replicaSet=testset \
//   node --experimental-test-module-mocks scripts/restore-drill.mjs
//
// Refuses to run unless MONGODB_URI points at localhost / 127.0.0.1. Never point it at production.

import { mock } from "node:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";

const uri = String(process.env.MONGODB_URI || "");
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) { console.error("Refusing: MONGODB_URI must be a local test database."); process.exit(2); }
process.env.DB_BACKUP_ENCRYPTION_KEY ||= randomBytes(32).toString("base64"); // throwaway, this run only

// Local stand-in for the private Vercel Blob store.
const dir = mkdtempSync(path.join(tmpdir(), "inaya-drill-")); const store = new Map();
mock.module("@vercel/blob", { namedExports: {
  put: async (name, body) => { const f = path.join(dir, name.replace(/\//g, "_")); writeFileSync(f, body); store.set(name, f); return { url: `local://${name}`, pathname: name }; },
  list: async () => ({ blobs: [], cursor: undefined }),
  del: async () => {},
  get: async (name) => { const f = store.get(String(name).replace(/^local:\/\//, "")); return f ? { stream: new Response(readFileSync(f)).body } : null; },
} });

const { MongoClient, BSON, ObjectId } = await import("mongodb");
const { EJSON } = BSON;
const { runDbBackup, readBackup } = await import("../src/lib/dbBackup.js");
const { commitImport } = await import("../src/lib/businessImport.js");
const { getOrgCollections } = await import("../src/lib/orgs.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;

const ms = (t) => Math.round(performance.now() - t);
const hash = (docs) => createHash("sha256").update(docs.map((d) => EJSON.stringify(d, { relaxed: false })).sort().join("\n")).digest("hex");
const report = { startedAt: new Date().toISOString(), steps: [] };
const client = await MongoClient.connect(uri); const db = client.db("inaya_network_corporate");
const RUN = randomBytes(3).toString("hex");

try {
  // 0. A synthetic company with real-looking data, made through the app's own import code.
  const c = await getOrgCollections();
  const oid = (await c.orgs.insertOne({ name: `Restore Drill ${RUN}`, ownerEmail: `drill-${RUN}@example.test`, createdAt: new Date().toISOString() })).insertedId; const orgId = String(oid);
  const owner = { role: "owner", email: `drill-${RUN}@example.test` };
  await c.orgMembers.insertOne({ orgId: oid, email: owner.email, role: "owner", status: "active" });
  const dep = (await c.departments.insertOne({ orgId: oid, name: "Main", createdAt: new Date().toISOString() })).insertedId;
  const imp = (type, headers, rows) => commitImport({ orgId, membership: owner, actorEmail: owner.email, type, table: { headers, rows }, departmentId: String(dep), fileName: `${type}.csv` });
  await imp("product", ["SKU", "Name", "Price"], Array.from({ length: 200 }, (_, i) => [`D-${i}`, `Drill item ${i}`, String(10 + i)]));
  await imp("customer", ["Name", "Email"], Array.from({ length: 100 }, (_, i) => [`Customer ${i}`, `c${i}-${RUN}@example.test`]));
  await imp("opening_balance", ["Account", "Debit", "Credit"], [["1000", "25000", ""], ["3000", "", "25000"]]);
  const scope = { products: { orgId: oid }, crm_contacts: { orgId: oid }, journal_entries: { orgId: oid }, departments: { orgId: oid }, org_members: { orgId: oid }, orgs: { _id: oid } };
  const before = {}; for (const [n, q] of Object.entries(scope)) before[n] = await db.collection(n).find(q).toArray();
  const beforeHash = hash(Object.values(before).flat());
  report.company = Object.fromEntries(Object.entries(before).map(([n, d]) => [n, d.length]));

  // 1. Backup (the real code).
  let t = performance.now(); const b = await runDbBackup();
  report.steps.push({ step: "backup", ms: ms(t), collections: b.collections, documents: b.documents, compressedBytes: b.bytes });

  // 2. Lose the company.
  t = performance.now(); for (const [n, q] of Object.entries(scope)) await db.collection(n).deleteMany(q);
  report.steps.push({ step: "simulated loss (company deleted)", ms: ms(t), remaining: (await db.collection("products").countDocuments({ orgId: oid })) });

  // 3. Read + decrypt the backup.
  t = performance.now(); const lines = (await readBackup(b.pathname)).split("\n").filter(Boolean);
  report.steps.push({ step: "read + decrypt backup", ms: ms(t), lines: lines.length });

  // 4. Insert-only restore of the lost collections (same logic as scripts/db-restore.mjs).
  t = performance.now(); const byCol = new Map();
  for (const line of lines) { const { c: name, d } = JSON.parse(line); if (!scope[name]) continue; (byCol.get(name) || byCol.set(name, []).get(name)).push(EJSON.deserialize(d, { relaxed: false })); }
  let added = 0;
  for (const [name, docs] of byCol) {
    const existing = new Set((await db.collection(name).find({ _id: { $in: docs.map((d) => d._id) } }, { projection: { _id: 1 } }).toArray()).map((d) => EJSON.stringify(d._id)));
    const missing = docs.filter((d) => !existing.has(EJSON.stringify(d._id)));
    if (missing.length) { await db.collection(name).insertMany(missing, { ordered: false }); added += missing.length; }
  }
  const after = {}; for (const [n, q] of Object.entries(scope)) after[n] = await db.collection(n).find(q).toArray();
  const afterHash = hash(Object.values(after).flat());
  report.steps.push({ step: "restore lost company (insert-only)", ms: ms(t), added, identical: afterHash === beforeHash, counts: Object.fromEntries(Object.entries(after).map(([n, d]) => [n, d.length])) });

  // 5. Run the restore again: insert-only means nothing changes.
  t = performance.now(); let again = 0;
  for (const [name, docs] of byCol) { const ex = await db.collection(name).countDocuments({ _id: { $in: docs.map((d) => d._id) } }); again += docs.length - ex; }
  report.steps.push({ step: "second restore run", ms: ms(t), wouldAdd: again });

  // 6. Full recovery into an empty database (worst case: everything lost).
  const drillDb = client.db(`inaya_restore_drill_${RUN}`);
  t = performance.now(); const all = new Map();
  for (const line of lines) { const { c: name, d } = JSON.parse(line); (all.get(name) || all.set(name, []).get(name)).push(EJSON.deserialize(d, { relaxed: false })); }
  for (const [name, docs] of all) if (docs.length) await drillDb.collection(name).insertMany(docs, { ordered: false });
  const fullMs = ms(t);
  let mismatched = 0; for (const [name, docs] of all) if ((await drillDb.collection(name).countDocuments({})) !== docs.length) mismatched++;
  report.steps.push({ step: "full restore into empty database", ms: fullMs, collections: all.size, documents: lines.length, collectionsWithWrongCount: mismatched });
  await drillDb.dropDatabase();

  // Clean up the drill company.
  for (const [n, q] of Object.entries(scope)) await db.collection(n).deleteMany(q);
  await db.collection("migration_runs").deleteMany({ orgId: oid }).catch(() => {});
  report.passed = afterHash === beforeHash && again === 0 && mismatched === 0;
} finally {
  report.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(report, null, 1));
  rmSync(dir, { recursive: true, force: true });
  await client.close(); await (await clientPromise).close().catch(() => {});
  process.exit(report.passed ? 0 : 1);
}

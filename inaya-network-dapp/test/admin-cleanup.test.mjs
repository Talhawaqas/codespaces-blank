// 13 Dec 2026: founder cleanup tools. Filebase files are deleted only when nothing uses them and the founder types
// the exact count; test companies are deleted only on an internal/test domain, never the support desk, with the
// exact name typed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { parseObjectKey, decideStatus, deletableCompany, setCleanupBackendForTests, storageReport, deleteUnusedObjects, companyDeletePreview, deleteTestCompany, testCompanies } from "../src/lib/adminCleanup.js";

const old = new Date(Date.now() - 3 * 86400000).toISOString();
const orgId = new ObjectId(); const realOrg = new ObjectId(); const deskOrg = new ObjectId();
after(async () => { const db = (await connectToDatabase()).db; await db.collection("orgs").deleteMany({ _id: { $in: [orgId, realOrg, deskOrg] } }); await db.collection("org_documents").deleteMany({ orgId: { $in: [orgId, realOrg] } }); await db.collection("billing_requests").deleteMany({ kind: "admin_cleanup" }); await (await mongoClientPromise).close(); });

test("object names and statuses", () => {
  const docId = new ObjectId(); const up = "a".repeat(24);
  assert.deepEqual(parseObjectKey(`s3-compat:${orgId}:folder/a:b.png:${docId}:alpha`), { kind: "workspace", orgId: String(orgId), documentId: String(docId) });
  assert.deepEqual(parseObjectKey(`ws/${orgId}/${up}/a/0`), { kind: "piece", orgId: String(orgId), prefix: `ws/${orgId}/${up}/` });
  assert.equal(parseObjectKey("s3-compat-wallet:0x2222222222222222222222222222222222222222:probe.txt:x:alpha").kind, "wallet");
  assert.equal(parseObjectKey("abc123_shard1").kind, "other");
  const p = { kind: "workspace" };
  assert.equal(decideStatus({ kind: "other" }, { live: 0 }, old), "unchecked", "unknown names are never deletable");
  assert.equal(decideStatus(p, { live: 1, deleted: 0 }, old), "in_use");
  assert.equal(decideStatus(p, { live: 0, deleted: 1 }, old), "unused");
  assert.equal(decideStatus(p, { live: 0, deleted: 0 }, new Date().toISOString()), "recent", "a new pin may still be uploading");
});

test("only files nothing uses are deleted, and only with the exact count", async () => {
  const db = (await connectToDatabase()).db;
  const live = new ObjectId(); const gone = new ObjectId(); const up = "b".repeat(24);
  const kLive = `s3-compat:${realOrg}:x.png:${live}:alpha`, kGone = `s3-compat:${realOrg}:y.png:${gone}:alpha`, kOrphan = `s3-compat:${realOrg}:z.png:${new ObjectId()}:beta`;
  const kPiece = `ws/${realOrg}/${up}/a/0`, kOther = "inaya-sign-123.json", kNew = `s3-compat:${realOrg}:n.png:${new ObjectId()}:alpha`;
  await db.collection("org_documents").insertMany([
    { _id: live, fileHash: `h-${live}`, orgId: realOrg, cidAlpha: kLive, cidBeta: "x", pinProvider: "filebase" },
    { _id: gone, fileHash: `h-${gone}`, orgId: realOrg, cidAlpha: kGone, cidBeta: "y", pinProvider: "filebase", deletedAt: old },
    { fileHash: `h-${up}-${realOrg}`, orgId: realOrg, storage: { prefix: `ws/${realOrg}/${up}/` } },
  ]);
  let objects = [kLive, kGone, kOrphan, kPiece, kOther].map((key) => ({ key, size: 10, lastModified: old })).concat([{ key: kNew, size: 1, lastModified: new Date().toISOString() }]);
  const removed = [];
  setCleanupBackendForTests({ list: async () => objects, remove: async (keys) => { removed.push(...keys); objects = objects.filter((o) => !keys.includes(o.key)); return { deleted: keys.length, failed: [] }; } });
  const rep = await storageReport();
  const st = Object.fromEntries(rep.rows.map((r) => [r.key, r.status]));
  assert.deepEqual(st, { [kLive]: "in_use", [kGone]: "unused", [kOrphan]: "unused", [kPiece]: "in_use", [kOther]: "unchecked", [kNew]: "recent" });
  assert.equal(rep.total, 6); assert.equal(rep.summary.unused, 2);

  assert.equal((await deleteUnusedObjects({ keys: [kGone, kOrphan], confirmCount: 1, actor: "t" })).status, 400, "the count must match");
  const r = await deleteUnusedObjects({ keys: [kGone, kOrphan, kLive, kOther, kNew], confirmCount: 5, actor: "t" });
  assert.equal(r.deleted, 2); assert.equal(r.skipped, 3);
  assert.deepEqual(removed.sort(), [kGone, kOrphan].sort(), "in-use, unchecked and new files are never deleted");
  assert.ok(await db.collection("billing_requests").findOne({ kind: "admin_cleanup", action: "filebase_delete_unused", deleted: 2 }));
  setCleanupBackendForTests(null);
});

test("test companies: domain gate, support desk refused, exact name, every record removed", async () => {
  const db = (await connectToDatabase()).db;
  await db.collection("orgs").insertMany([
    { _id: orgId, name: "Inaya internal test", ownerEmail: "contact@inayanetwork.com" },
    { _id: realOrg, name: "Real Shop", ownerEmail: "owner@realshop.pk" },
    { _id: deskOrg, name: "Inaya Support", ownerEmail: "contact@inayanetwork.com" },
  ]);
  process.env.INAYA_SUPPORT_ORG_ID = String(deskOrg);
  assert.equal(deletableCompany({ _id: realOrg, ownerEmail: "owner@realshop.pk" }).ok, false);
  assert.equal(deletableCompany({ _id: deskOrg, ownerEmail: "contact@inayanetwork.com" }).ok, false);
  assert.equal(deletableCompany({ _id: orgId, ownerEmail: "a@demo.test" }).ok, true);
  const ids = (await testCompanies()).map((c) => c.orgId);
  assert.ok(ids.includes(String(orgId))); assert.ok(!ids.includes(String(realOrg))); assert.ok(!ids.includes(String(deskOrg)));
  assert.equal((await companyDeletePreview(String(realOrg))).status, 403, "a real customer can never be deleted");
  assert.equal((await deleteTestCompany({ orgId: String(deskOrg), confirmName: "Inaya Support", actor: "t" })).status, 403);

  await db.collection("org_documents").insertOne({ orgId, fileHash: `h-${orgId}`, filename: "t.png" });
  await db.collection("org_memberships").insertOne({ orgId, email: "contact@inayanetwork.com", role: "owner" });
  await db.collection("support_tickets").insertOne({ orgId: String(orgId), subject: "t" });
  const pre = await companyDeletePreview(String(orgId));
  assert.equal(pre.records, 3);
  assert.equal((await deleteTestCompany({ orgId: String(orgId), confirmName: "inaya internal test", actor: "t" })).status, 400, "name must match exactly");
  const r = await deleteTestCompany({ orgId: String(orgId), confirmName: "Inaya internal test", actor: "t" });
  assert.ok(r.ok); assert.equal(r.records, 3);
  assert.equal(await db.collection("orgs").countDocuments({ _id: orgId }), 0);
  for (const c of ["org_documents", "org_memberships"]) assert.equal(await db.collection(c).countDocuments({ orgId }), 0);
  assert.equal(await db.collection("support_tickets").countDocuments({ orgId: String(orgId) }), 0);
  assert.equal(await db.collection("orgs").countDocuments({ _id: { $in: [realOrg, deskOrg] } }), 2, "other companies untouched");
  const rec = await db.collection("billing_requests").findOne({ kind: "admin_cleanup", action: "test_company_deleted" });
  assert.equal(rec.deletedOrgId, String(orgId)); assert.equal(rec.orgId, undefined, "the record carries no orgId");
});

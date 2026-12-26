// test/erx-scan-many.test.mjs -- many companies in one background pass: side by side, each once, quiet ones only hourly, one failure never stops the rest.
// Run: node --env-file=.env.local --import ./test/_next-loader.mjs --test --test-force-exit test/erx-scan-many.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import { logOrgActivity } from "../src/lib/org-activity-log.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { ccol } from "../src/lib/commerce/store.js";
import { K, mutateSettings, ensureErxIndexes } from "../src/lib/erx/store.js";
import { scanAll } from "../src/lib/erx/scan.js";

let c, x; const ids = []; let parked = [];
before(async () => {
  await ensureOrgIndexes(); await ensureErxIndexes(); c = await getOrgCollections(); x = await ccol(); const now = new Date().toISOString();
  parked = (await x.find({ kind: K.settings, active: true }).project({ _id: 1 }).toArray()).map((r) => r._id); await x.updateMany({ _id: { $in: parked } }, { $set: { active: false } });
  for (let i = 0; i < 14; i++) { const id = (await c.orgs.insertOne({ name: `Many ${i}`, ownerEmail: "o@many.test", plan: "enterprise", vertical: "general", features: { FEATURE_ERX: true, FEATURE_COMMERCE: true }, addOns: { erx: true }, commercePricingVersion: 2, createdAt: now })).insertedId; ids.push(id); await mutateSettings(String(id), "o@many.test", (s) => ({ ...s, workflows: { "inventory.shortage": { mode: "APPROVE", config: {} } } })); }
});
after(async () => { await x.updateMany({ _id: { $in: parked } }, { $set: { active: true } }); for (const n of ["calendar_records", "org_activity", "job_runs", "audit_chain_entries", "audit_chain_heads"]) await c.db.collection(n).deleteMany({ orgId: { $in: ids } }); await c.orgs.deleteMany({ _id: { $in: ids } }); await (await mongoClientPromise).close(); });
const row = (id) => x.findOne({ orgId: id, kind: K.settings });

test("every company is looked at once per pass; the second pass skips the quiet ones", async () => {
  const a = await scanAll(); assert.equal(a.companies, 14); assert.equal(a.scanned, 14); assert.equal(a.failed, 0);
  assert.equal(await c.db.collection("job_runs").countDocuments({ name: "action-scan", orgId: { $in: ids } }), 14);
  const b = await scanAll(); assert.equal(b.quiet, 14); assert.equal(b.scanned, 0);
});
test("work by a person, a changed setting or an hour passing brings a company back; the scan's own notes don't", async () => {
  await logOrgActivity({ orgId: ids[0], recordType: "PRODUCT", recordId: ids[0], actorEmail: "o@many.test", action: "UPDATED", previousState: null, newState: null, metadata: {} });
  await logOrgActivity({ orgId: ids[1], recordType: "BUSINESS_ACTION", recordId: ids[1], actorEmail: "inaya-actions", action: "ACTION_PROPOSED", previousState: null, newState: null, metadata: {} });
  await mutateSettings(String(ids[2]), "o@many.test", (s) => ({ ...s, workflows: { ...s.workflows, "procurement.shortfall": { mode: "APPROVE", config: {} } } }));
  await x.updateOne({ orgId: ids[3], kind: K.settings }, { $set: { lastFullAt: new Date(Date.now() - 56 * 60000).toISOString() } });
  const before = await row(ids[1]); const r = await scanAll(); assert.equal(r.scanned, 3); assert.equal(r.quiet, 11); assert.equal((await row(ids[1])).lastFullAt, before.lastFullAt);
});
test("out of time: the rest goes first next time", async () => {
  await x.updateMany({ orgId: { $in: ids }, kind: K.settings }, { $unset: { lastFullAt: "" } }); let t = Date.now(); const slow = () => (t += 1000);
  const a = await scanAll({ budgetMs: 9000, now: slow, width: 2 }); assert.equal(a.continues, true); assert.ok(a.scanned > 0 && a.scanned < 14, `scanned ${a.scanned}`); const b = await scanAll({ width: 3 }); assert.equal(b.scanned + a.scanned >= 14, true); for (const id of ids) assert.ok((await row(id)).lastFullAt);
});

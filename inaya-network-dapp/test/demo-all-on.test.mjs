// test/demo-all-on.test.mjs -- "Turn everything on" works on a demo copy only, and records no license or payment.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { FEATURES, isFeatureEnabled } from "../src/lib/featureFlags.js";
import { enableAllOnDemo, listDemos } from "../src/lib/demoCompany.js";
import { codeLevel, aiPaid } from "../src/lib/code/private/levels.js";
import { freeAccessEnded } from "../src/lib/licensing/gate.js";

const { db } = await connectToDatabase(); const orgs = db.collection("orgs"); const tag = `allon-${process.pid}`; const ids = [];
after(async () => { await orgs.deleteMany({ _id: { $in: ids } }); await db.collection("billing_requests").deleteMany({ kind: "admin_demo", by: tag }); await (await mongoClientPromise).close(); });
const add = async (doc) => { const id = (await orgs.insertOne({ plan: null, features: {}, createdAt: new Date().toISOString(), ...doc })).insertedId; ids.push(id); return id; };

test("every switch is on for the chosen demo copy, and only that one", async () => {
  const mine = await add({ name: tag, isDemo: true, demoPresenter: "p@example.test", ownerEmail: `${tag}-a@inaya-demo.test`, features: { FEATURE_COMMERCE: true } });
  const other = await add({ name: tag, isDemo: true, demoPresenter: "q@example.test", ownerEmail: `${tag}-b@inaya-demo.test` });
  const r = await enableAllOnDemo({ orgId: String(mine), actor: tag }); assert.equal(r.ok, true, r.error);
  for (const f of FEATURES) assert.equal(await isFeatureEnabled(f, String(mine)), true, f);
  const org = await orgs.findOne({ _id: mine }); assert.equal(codeLevel(org), "devops"); assert.equal(aiPaid(org), true);
  assert.equal(await freeAccessEnded(String(mine)), false);
  assert.equal(await db.collection("org_subscriptions").countDocuments({ orgId: mine }), 0, "no license, so no money in the reports");
  assert.deepEqual((await orgs.findOne({ _id: other })).features, {});
  const list = await listDemos(); assert.equal(list.find((c) => c.orgId === String(mine)).allOn, true); assert.equal(list.find((c) => c.orgId === String(other)).allOn, false);
});

test("a real company is refused, even one with a demo mark or a demo address", async () => {
  for (const doc of [{ ownerEmail: "owner@realshop.test" }, { ownerEmail: "owner@realshop.test", isDemo: true, demoPresenter: "x@example.test" }, { ownerEmail: `${tag}-c@inaya-demo.test` }]) {
    const id = await add({ name: tag, ...doc }); assert.equal((await enableAllOnDemo({ orgId: String(id), actor: tag })).status, 404);
    const o = await orgs.findOne({ _id: id }); assert.equal(o.plan, null); assert.deepEqual(o.features, {});
  }
  assert.equal((await enableAllOnDemo({ orgId: "bad" })).status, 400);
});

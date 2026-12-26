// test/elite-package.test.mjs -- founder decision 26 Dec 2026: Elite, for 50 users or more ($1,299 for 50, $9 for each extra user).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../src/lib/orgs.js";
import { PLANS, PACKAGES, getOrgPlan, planChangeError, splitPackage, packageName } from "../src/lib/orgPlans.js";
import { ADD_ONS, addOnCatalogue, canBeFree, cleanAddOns } from "../src/lib/addOns.js";
import { INTL_PRICES, eliteSetupFee, toIntlPlan } from "../src/lib/regionalPricing.js";
import { toPkPlan } from "../src/lib/pkPricing.js";
import { requestUsdPlan, requestPkPlan, activatePkRequest } from "../src/lib/billingRequests.js";
import { invoiceLines } from "../src/lib/invoicing.js";
import { planAllows } from "../src/lib/planGates.js";
import { packagePrices } from "../src/lib/freePlanCampaign.js";

const RUN = randomBytes(4).toString("hex"); const made = []; let c; const owner = { role: "owner", status: "active" }; const contact = { name: "Owner", phone: "+1 212 555 0100" };
async function mk() { const _id = new ObjectId(); made.push(_id); await c.orgs.insertOne({ _id, name: `Elite ${RUN}`, ownerEmail: `o-${_id}@elite-${RUN}.test`, plan: null, createdAt: new Date().toISOString() }); return String(_id); }
const orgOf = (id) => c.orgs.findOne({ _id: new ObjectId(id) }); const pending = (id) => c.db.collection("billing_requests").findOne({ orgId: new ObjectId(id), status: "pending" });
const ask = (orgId, planId, more = {}) => requestUsdPlan({ orgId, planId, actorEmail: `o@elite-${RUN}.test`, membership: owner, contact, ...more });
const pay = async (orgId, ref) => activatePkRequest({ requestId: String((await pending(orgId))._id), months: 1, paymentReference: `ELITE-${RUN}-${ref}`, adminLabel: "test" });
before(async () => { c = await getOrgCollections(); });
after(async () => { const ids = { $in: made }; await c.orgs.deleteMany({ _id: ids }); for (const n of ["billing_requests", "org_subscriptions"]) await c.db.collection(n).deleteMany({ orgId: ids }); });

test("Elite is exactly Enterprise plus the Elite part, in every currency, by the month and by the year", () => {
  const e = ADD_ONS.elite; assert.equal(PACKAGES.elite.priceMonthly, PLANS.enterprise.priceMonthly + e.usd); assert.equal(PACKAGES.elite.priceYearly, PLANS.enterprise.priceYearly + e.usd * 10);
  for (const cur of ["EUR", "GBP"]) { const p = INTL_PRICES[cur].plans; assert.equal(p.elite.monthly, p.enterprise.monthly + e[cur.toLowerCase()]); assert.equal(p.elite.yearly, p.enterprise.yearly + e[cur.toLowerCase()] * 10); }
});

test("the prices shown are the approved ones", () => {
  assert.deepEqual(PACKAGES.elite.tiers.map((t) => [t.users, t.monthly]), [[50, 1299], [100, 1749], [250, 3099]]);
  assert.deepEqual(toIntlPlan(PACKAGES.elite, "GBP").tiers.map((t) => t.monthly), [1129, 1529, 2729]); assert.equal(toIntlPlan(PACKAGES.elite, "EUR").priceMonthly, 1299);
  assert.deepEqual([50, 100, 101, 250].map((u) => eliteSetupFee("USD", u, 2999)), [2999, 2999, 4999, 4999]); assert.equal(eliteSetupFee("GBP", 200, 2599), 4349);
  assert.equal(toPkPlan(PACKAGES.elite), null); const e = toPkPlan(PACKAGES.enterprise); assert.equal(e.maxExtraUsers, 100); assert.equal(toPkPlan({ id: "business", features: [] }).maxExtraUsers, PLANS.business.maxExtraUsers); assert.ok(e.features.includes("Add up to 100 Extra Users")); assert.ok(!e.features.some((f) => /Elite/.test(f)));
});

test("Elite is only bought as the package, never ticked, given free or slipped in", () => {
  assert.ok(!addOnCatalogue().some((a) => a.id === "elite")); assert.equal(canBeFree("elite"), false); assert.equal(addOnCatalogue().find((a) => a.id === "eliteStorageTB").only, "elite");
  assert.deepEqual(splitPackage("enterprise", { elite: true }), { planId: "enterprise", addOns: {} }); assert.deepEqual(splitPackage("elite", null), { planId: "enterprise", addOns: { elite: true } });
  assert.equal(packageName("enterprise", { elite: true }), "Elite"); assert.equal(packageName("business", { elite: true }), "Business"); assert.match(cleanAddOns({ eliteStorageTB: 2 }, "enterprise").error, /Elite/); assert.ok(cleanAddOns({ elite: true }, "business").error);
  assert.ok(!packagePrices("PK").some((p) => p.id === "elite"));
});

test("the user limit is what was bought, and above 250 we agree it first", () => {
  const p = getOrgPlan({ plan: "enterprise", addOns: { elite: true, eliteStorageTB: 5 }, extraUsers: 50 }); assert.equal(p.maxUsers, 100); assert.equal(p.id, "enterprise"); assert.equal(p.packageId, "elite"); assert.equal(p.name, "Elite"); assert.equal(p.maxStorageGB, 15000);
  assert.equal(getOrgPlan({ plan: "enterprise", extraUsers: 200 }).maxUsers, 45); assert.equal(getOrgPlan({ plan: "enterprise", addOns: { elite: true } }).maxUsers, 50);
  assert.match(planChangeError({ planId: "elite", extraUsers: 201 }), /250 in total\)\. For more, write to/); assert.equal(planChangeError({ planId: "elite", extraUsers: 200 }), null);
  assert.equal(planChangeError({ currentPlanId: "enterprise", active: true, planId: "elite" }), null); assert.match(planChangeError({ currentPlanId: "elite", active: true, planId: "enterprise" }), /smaller package/);
});

test("ask, pay, use: a new company with 180 users", async () => {
  const id = await mk(); const r = await ask(id, "elite", { extraUsers: 130 }); assert.equal(r.error, undefined, r.error); assert.equal(r.request.amount, 2469); assert.equal(r.request.setupFee, 4999);
  assert.match(invoiceLines(await pending(id), 1).lines[0].description, /^Elite package with 130 extra users/); assert.equal((await pay(id, "a")).activated, true);
  const o = await orgOf(id); assert.equal(o.plan, "enterprise"); assert.equal(getOrgPlan(o).maxUsers, 180); assert.equal(planAllows(o, "powerBi"), true);
  const lic = await c.db.collection("org_subscriptions").findOne({ orgId: o._id }); assert.equal(lic.planSnapshot.name, "Elite"); assert.equal(lic.planSnapshot.maxUsers, 50); assert.equal(lic.amount, 2469);
  const more = await ask(id, "elite", { extraUsers: 150 }); assert.equal(more.request.amount, 1299 + 1350); assert.equal(more.request.setupFee, 0); assert.equal((await ask(id, "elite", { extraUsers: 201 })).status, 409);
});

test("from Enterprise up to Elite, with no second setup fee; extra storage; pounds by the year", async () => {
  const id = await mk(); await ask(id, "enterprise", { extraUsers: 20 }); await pay(id, "b"); const r = await ask(id, "elite", { extraUsers: 50, addOns: { eliteStorageTB: 2 } }); assert.equal(r.error, undefined, r.error); assert.equal(r.request.amount, 1749 + 60); assert.equal(r.request.setupFee, 0);
  assert.equal((await pay(id, "c")).activated, true); const o = await orgOf(id); assert.equal(getOrgPlan(o).maxUsers, 100); assert.equal(getOrgPlan(o).maxStorageGB, 12000);
  const g = await ask(await mk(), "elite", { currency: "GBP", interval: "year", extraUsers: 50 }); assert.equal(g.request.amount, 11290 + 4000); assert.equal(g.request.setupFee, 2599);
});

test("Pakistan has no Elite; Enterprise takes up to 100 extra users there, and 20 elsewhere", async () => {
  const id = await mk(); const pk = (planId, addOns = {}) => requestPkPlan({ orgId: id, planId, addOns, actorEmail: `o@elite-${RUN}.test`, membership: owner, contact });
  const r = await pk("elite"); assert.equal(r.status, 400); assert.match(r.error, /not offered in Pakistan/); assert.equal(await pending(id), null);
  assert.equal((await pk("enterprise", { elite: true })).request.amountPkr, 60000); assert.equal((await pending(id)).addOns.elite, undefined);
  const more = (extraUsers) => requestPkPlan({ orgId: id, planId: "enterprise", extraUsers, actorEmail: `o@elite-${RUN}.test`, membership: owner, contact });
  assert.equal((await more(101)).status, 409); assert.equal((await more(100)).request.amountPkr, 60000 + 100 * 2500);
  assert.equal((await pay(id, "pk100")).activated, true); assert.equal(getOrgPlan(await orgOf(id)).maxUsers, 125); assert.equal(getOrgPlan(await orgOf(id)).maxExtraUsers, 100);
  assert.equal(getOrgPlan({ plan: "enterprise", extraUsers: 100 }).maxUsers, 45); assert.equal(getOrgPlan({ plan: "business", extraUsers: 100, billingRegion: "PK" }).maxUsers, 25);
});

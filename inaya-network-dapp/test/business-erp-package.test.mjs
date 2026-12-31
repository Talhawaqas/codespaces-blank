// test/business-erp-package.test.mjs -- founder decision 25 Dec 2026: the Business ERP package (Business plus the five big ERP screens),
// $3 extra users, and one industry edition below Business.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../src/lib/orgs.js";
import { PLANS, PACKAGES, PACKAGE_ORDER, EXTRA_USER_MONTHLY_USD, getOrgPlan, planChangeError, splitPackage, packageName } from "../src/lib/orgPlans.js";
import { ADD_ONS, cleanAddOns, describeAddOns, addOnCatalogue } from "../src/lib/addOns.js";
import { INTL_PRICES, toIntlPlan } from "../src/lib/regionalPricing.js";
import { PK_PACKAGES, toPkPlan } from "../src/lib/pkPricing.js";
import { requestUsdPlan, requestPkPlan, activatePkRequest } from "../src/lib/billingRequests.js";
import { invoiceLines } from "../src/lib/invoicing.js";
import { planAllows } from "../src/lib/planGates.js";
import { editionRefusal, updateOrgProfile } from "../src/lib/industry-config.js";
import { packagesFor, faqsFor, COUNTRY_PAGES } from "../src/lib/countryPages.js";

const RUN = randomBytes(4).toString("hex"); const made = []; let c; const owner = { role: "owner", status: "active" };
const contact = { name: "Owner", phone: "+1 212 555 0100" };
async function mk(extra = {}) { const _id = new ObjectId(); made.push(_id); await c.orgs.insertOne({ _id, name: `ERP pack ${RUN}`, ownerEmail: `o-${_id}@erp-${RUN}.test`, plan: null, createdAt: new Date().toISOString(), ...extra }); return String(_id); }
const orgOf = (id) => c.orgs.findOne({ _id: new ObjectId(id) }); const pending = (id) => c.db.collection("billing_requests").findOne({ orgId: new ObjectId(id), status: "pending" });
const ask = (orgId, planId, more = {}) => requestUsdPlan({ orgId, planId, actorEmail: `o@erp-${RUN}.test`, membership: owner, contact, ...more });
const pay = async (orgId, ref) => activatePkRequest({ requestId: String((await pending(orgId))._id), months: 1, paymentReference: `ERP-${RUN}-${ref}`, adminLabel: "test" });
before(async () => { c = await getOrgCollections(); });
after(async () => { const ids = { $in: made }; await c.orgs.deleteMany({ _id: ids }); for (const n of ["billing_requests", "org_subscriptions"]) await c.db.collection(n).deleteMany({ orgId: ids }); });

test("the package price is exactly Business plus the ERP part, in every currency, by the month and by the year", () => {
  const e = ADD_ONS.erp; assert.equal(PACKAGES.business_erp.priceMonthly, PLANS.business.priceMonthly + e.usd); assert.equal(PACKAGES.business_erp.priceYearly, PLANS.business.priceYearly + e.usd * 10);
  for (const cur of ["EUR", "GBP"]) { const p = INTL_PRICES[cur].plans; assert.equal(p.business_erp.monthly, p.business.monthly + e[cur.toLowerCase()]); assert.equal(p.business_erp.yearly, p.business_erp.monthly * 10); }
  assert.equal(PK_PACKAGES.business_erp.monthly, PK_PACKAGES.business.monthly + e.pkr); assert.equal(PK_PACKAGES.business_erp.yearly, PK_PACKAGES.business_erp.monthly * 10);
  assert.deepEqual([299, 299, 255, 45000], [PACKAGES.business_erp.priceMonthly, toIntlPlan(PACKAGES.business_erp, "EUR").priceMonthly, toIntlPlan(PACKAGES.business_erp, "GBP").priceMonthly, toPkPlan(PACKAGES.business_erp).priceMonthly]);
  assert.equal(EXTRA_USER_MONTHLY_USD, 3); assert.equal(INTL_PRICES.EUR.extraUserMonthly, 3); assert.equal(INTL_PRICES.GBP.extraUserMonthly, 2.5); assert.equal(PLANS.professional.maxStorageGB, 500);
  assert.deepEqual(PACKAGE_ORDER.map((k) => PACKAGES[k].name), ["Starter", "Professional", "Business", "Business ERP", "Enterprise", "Elite"]);
});

test("the ERP part is only bought as the package: it can't be ticked, listed or slipped in", () => {
  assert.ok(!addOnCatalogue().some((a) => a.id === "erp")); assert.equal(describeAddOns({ erp: true, powerBi: true }), ADD_ONS.powerBi.name);
  assert.deepEqual(splitPackage("business", { erp: true, powerBi: true }), { planId: "business", addOns: { powerBi: true } }); assert.deepEqual(splitPackage("business_erp", null), { planId: "business", addOns: { erp: true } });
  assert.match(cleanAddOns({ erp: true }, "professional").error, /Business package/); assert.equal(packageName("business", { erp: true }), "Business ERP"); assert.equal(packageName("enterprise", { erp: true }), "Enterprise");
  assert.equal(getOrgPlan({ plan: "business", addOns: { erp: true }, extraUsers: 2 }).maxUsers, 12); assert.equal(getOrgPlan({ plan: "business", addOns: { erp: true } }).id, "business");
});

test("moving between the packages: up any time, down only by writing to us", () => {
  const on = (currentPlanId, planId) => planChangeError({ currentPlanId, active: true, planId });
  assert.equal(on("business", "business_erp"), null); assert.equal(on("business_erp", "enterprise"), null); assert.equal(on("professional", "business_erp"), null);
  assert.match(on("business_erp", "business"), /on Business ERP\. To move to a smaller package/); assert.match(on("business_erp", "business_erp"), /already has the Business ERP package/);
});

test("ask, pay, use: Business first, then Business ERP, then Enterprise", async () => {
  const id = await mk(); let r = await ask(id, "business", { extraUsers: 2, addOns: { erp: true } }); assert.equal(r.error, undefined, r.error); assert.equal(r.request.amount, 199 + 6, "the ERP part isn't added to a Business request, nor given away");
  assert.equal((await pay(id, "a")).activated, true); let o = await orgOf(id); assert.equal(planAllows(o, "erpOps"), false); assert.equal(planAllows(o, "erpMore"), true);
  r = await ask(id, "business_erp", { addOns: { powerBi: true } }); assert.equal(r.error, undefined, r.error); assert.equal(r.request.amount, 299 + 79); assert.equal(r.request.setupFee, 0);
  const p = await pending(id); assert.equal(p.planId, "business"); assert.match(invoiceLines(p, 1).lines[0].description, /^Business ERP package/);
  assert.equal((await pay(id, "b")).activated, true); o = await orgOf(id); assert.equal(planAllows(o, "erpOps"), true); assert.equal(planAllows(o, "powerBi"), true); assert.equal(getOrgPlan(o).name, "Business ERP");
  const lic = await c.db.collection("org_subscriptions").findOne({ orgId: o._id }); assert.equal(lic.planSnapshot.name, "Business ERP"); assert.equal(lic.amount, 378);
  const back = await ask(id, "business"); assert.equal(back.status, 409); assert.match(back.error, /smaller package/);
  r = await ask(id, "enterprise"); assert.equal(r.request.amount, 799); assert.equal((await pay(id, "c")).activated, true); o = await orgOf(id); assert.equal(o.addOns.erp, undefined); assert.equal(planAllows(o, "erpOps"), true); assert.equal(getOrgPlan(o).name, "Enterprise");
});

test("yearly, pounds and rupees; the Pakistani pilot offer is 30% off the whole first year", async () => {
  assert.equal((await ask(await mk(), "business_erp", { interval: "year", currency: "GBP", extraUsers: 1 })).request.amount, 2550 + 25);
  const pk = (id, more) => requestPkPlan({ orgId: id, planId: "business_erp", actorEmail: `o@erp-${RUN}.test`, membership: owner, contact, ...more });
  assert.equal((await pk(await mk(), { interval: "year" })).request.amountPkr, 450000);
  assert.equal((await pk(await mk(), { pilot: true, extraUsers: 1 })).request.amountPkr, 47500, "monthly is never discounted");
  assert.equal(toPkPlan(PACKAGES.business_erp).pilotYearly, 315000);
  const id = await mk(); const r = await pk(id, { pilot: true, interval: "year", extraUsers: 1 }); assert.equal(r.request.amountPkr, r.request.pilot ? 315000 + 17500 : 475000);
});

test("Professional has one industry edition of its choice, with 30 days to change its mind", async () => {
  const now = Date.now(); const old = new Date(now - 31 * 86400000).toISOString(); const ed = (at) => ({ value: "legal", at });
  assert.equal(editionRefusal({ plan: "professional" }, "healthcare", now), null); assert.equal(editionRefusal({ plan: "professional", edition: ed(new Date(now - 86400000).toISOString()) }, "healthcare", now), null);
  assert.match(editionRefusal({ plan: "professional", edition: ed(old) }, "healthcare", now), /chose Legal OS/); assert.equal(editionRefusal({ plan: "professional", edition: ed(old) }, "legal", now), null);
  for (const x of [{ plan: "business" }, { plan: "enterprise" }, {}, { plan: "professional", planGrandfatheredAt: "2026-11-26" }]) assert.equal(editionRefusal({ ...x, edition: ed(old) }, "healthcare", now), null);
  const id = await mk({ plan: "professional" }); const set = (vertical) => updateOrgProfile({ orgId: id, updates: { vertical }, actorEmail: "o@x.test", membership: owner });
  assert.equal((await set("legal")).org.edition.value, "legal"); assert.equal((await set("education")).org.vertical, "education"); await c.orgs.updateOne({ _id: new ObjectId(id) }, { $set: { "edition.at": old } });
  assert.equal((await set("healthcare")).status, 403); assert.equal((await set("general")).org.vertical, "general"); assert.equal((await set("healthcare")).status, 403, "going through general doesn't reset the choice"); assert.equal((await set("education")).org.vertical, "education");
  await c.orgs.updateOne({ _id: new ObjectId(id) }, { $set: { plan: "business" } }); assert.equal((await set("healthcare")).org.vertical, "healthcare");
});

test("the country pages show every package and count users right", () => {
  for (const cp of Object.values(COUNTRY_PAGES)) { const p = packagesFor(cp.region); assert.equal(p.length, cp.region === "PK" ? 5 : 6); assert.ok(p.every((x) => x.bestFor && x.monthly > 0), cp.slug); const f = faqsFor(cp).map((x) => x.a).join(" "); assert.match(f, /Business and Business ERP 10, and Enterprise 25/); assert.doesNotMatch(f, /undefined|NaN/); }
});

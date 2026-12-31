// test/pk-pilot-offer.test.mjs -- founder decision 31 Dec 2026: the pilot discount in Pakistan is for yearly payment only,
// for the first 5 customers: 30% off the first year and free setup. Monthly, the second year and later customers pay the standard price.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../src/lib/orgs.js";
import { requestPkPlan, activatePkRequest, pkPilotOpen } from "../src/lib/billingRequests.js";
import { getLicense, previewRenewal } from "../src/lib/licensing/service.js";
import { invoiceLines } from "../src/lib/invoicing.js";

const RUN = randomBytes(4).toString("hex"); const made = []; const leads = []; let c, col, parked;
const owner = { role: "owner", status: "active" }; const contact = { name: "Owner", phone: "+92 300 0000000" };
async function mk() { const _id = new ObjectId(); made.push(_id); await c.orgs.insertOne({ _id, name: `Pilot ${RUN}`, ownerEmail: `o-${_id}@pk-${RUN}.test`, plan: null, createdAt: new Date().toISOString() }); return String(_id); }
const ask = (orgId, more = {}) => requestPkPlan({ orgId, planId: "business", interval: "year", pilot: true, actorEmail: `o@pk-${RUN}.test`, membership: owner, contact, ...more });
const pendingOf = (id) => col.findOne({ orgId: new ObjectId(id), status: "pending" });
const pay = async (id, months = 12) => activatePkRequest({ requestId: String((await pendingOf(id))._id), months, paymentReference: `PK-${RUN}-${id}-${months}`, adminLabel: "test" });

before(async () => {
  c = await getOrgCollections(); col = c.db.collection("billing_requests");
  // Other tests' pilot rows in this local database would use up places: set them aside for this run.
  parked = (await col.find({ pilot: true }, { projection: { _id: 1 } }).toArray()).map((r) => r._id);
  await col.updateMany({ _id: { $in: parked } }, { $set: { pilot: false } });
});
after(async () => {
  const ids = { $in: made }; await c.orgs.deleteMany({ _id: ids });
  for (const n of ["billing_requests", "org_subscriptions"]) await c.db.collection(n).deleteMany({ orgId: ids });
  await c.db.collection("sales_leads").deleteMany({ _id: { $in: leads } });
  await col.updateMany({ _id: { $in: parked } }, { $set: { pilot: true } });
});

test("monthly pays the standard price and the standard setup fee", async () => {
  const r = (await ask(await mk(), { interval: "month" })).request;
  assert.deepEqual([r.amountPkr, r.setupFeePkr, r.pilot, r.renewalAmountPkr], [30000, 25000, false, null]);
});

test("yearly: 30% off package and extra users, free setup, add-ons at full price, and the standard price from year 2", async () => {
  const id = await mk(); const r = (await ask(id, { extraUsers: 2, addOns: { powerBi: true } })).request;
  assert.equal(r.amountPkr, 210000 + 35000 + 100000); assert.equal(r.renewalAmountPkr, 300000 + 50000 + 100000); assert.equal(r.setupFeePkr, 0); assert.equal(r.pilot, true);
  const inv = invoiceLines(await pendingOf(id), 12); assert.equal(inv.total, 345000); assert.match(inv.lines[0].description, /30% off the first year/);
  const two = await pay(id, 24); assert.equal(two.status, 400); assert.match(two.error, /first year only/);
  assert.equal((await pay(id)).activated, true);
  const lic = await getLicense(id); assert.equal(lic.amount, 345000);
  assert.equal(previewRenewal(lic).expectedAmount, 450000, "the second year is asked at the standard price");
  const again = (await ask(id, { planId: "enterprise" })).request; assert.equal(again.pilot, false); assert.equal(again.amountPkr, 600000);
});

test("only 5 places: paid and invoiced companies hold one, an open request does not", async () => {
  for (let i = 0; i < 3; i++) { const id = await mk(); await ask(id); assert.equal((await pay(id)).activated, true); }
  const waiting = await mk(); assert.equal((await ask(waiting)).request.pilot, true);
  assert.equal(await pkPilotOpen(), true, "4 paid; a request alone holds nothing");
  const invoiced = await mk(); await ask(invoiced); await col.updateOne({ orgId: new ObjectId(invoiced), status: "pending" }, { $set: { invoices: [{ number: "TEST", issuedAt: new Date().toISOString() }] } });
  assert.equal(await pkPilotOpen(), false);
  const late = (await ask(await mk())).request; assert.deepEqual([late.pilot, late.pilotFull, late.amountPkr, late.setupFeePkr], [false, true, 300000, 25000]);
  assert.equal((await ask(invoiced)).request.pilot, true, "the invoiced company keeps its place when it sends the form again");
});

test("free setup promised in our first emails is still honoured", async () => {
  const _id = new ObjectId(); leads.push(_id); await c.db.collection("sales_leads").insertOne({ _id, email: `info@promised-${RUN}.test`, setupFeeWaived: true });
  const r = (await ask(await mk(), { interval: "month", actorEmail: `boss@promised-${RUN}.test` })).request; assert.equal(r.setupFeePkr, 0); assert.equal(r.amountPkr, 30000);
});

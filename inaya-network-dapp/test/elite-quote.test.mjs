// test/elite-quote.test.mjs -- Admin switches on Elite at an agreed price, and above 250 users. Never in Pakistan.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { getOrgCollections } from "../src/lib/orgs.js";
import { getOrgPlan } from "../src/lib/orgPlans.js";
import { findQuoteCompany, createEliteQuote } from "../src/lib/eliteQuote.js";
import { requestUsdPlan, activatePkRequest, listBillingRequests } from "../src/lib/billingRequests.js";
import { invoiceLines, renderInvoicePdf } from "../src/lib/invoicing.js";
import { POST } from "../src/app/api/admin/billing-requests/route.js";

const RUN = randomBytes(4).toString("hex"); const made = []; let c; const owner = { role: "owner", status: "active" };
async function mk(extra = {}) { const _id = new ObjectId(); made.push(_id); await c.orgs.insertOne({ _id, name: `Quote ${RUN}`, ownerEmail: `o-${_id}@quote-${RUN}.test`, plan: null, createdAt: new Date().toISOString(), ...extra }); return String(_id); }
const orgOf = (id) => c.orgs.findOne({ _id: new ObjectId(id) }); const reqs = () => c.db.collection("billing_requests"); const pending = (id) => reqs().findOne({ orgId: new ObjectId(id), status: "pending" });
const pay = async (id, ref, months = 1) => activatePkRequest({ requestId: String((await pending(id))._id), months, paymentReference: `Q-${RUN}-${ref}`, adminLabel: "test" });
const pk = { users: 120, currency: "EUR", interval: "month", amount: 1900, setupFee: 1000 };
before(async () => { c = await getOrgCollections(); });
after(async () => { const ids = { $in: made }; await c.orgs.deleteMany({ _id: ids }); await c.orgMembers.deleteMany({ orgId: ids }); for (const n of ["billing_requests", "org_subscriptions"]) await c.db.collection(n).deleteMany({ orgId: ids }); });

test("quote, invoice, payment, 120 users open", async () => {
  const id = await mk(); const r = await createEliteQuote({ orgId: id, ...pk, storageTB: 5 }); assert.equal(r.error, undefined, r.error);
  let o = await orgOf(id); assert.equal(o.plan, null, "nothing opens before the payment"); assert.equal(o.billingRegion, "EU");
  const p = await pending(id); const inv = invoiceLines(p, 2); assert.equal(inv.currency, "EUR"); assert.equal(inv.total, 4800); assert.match(inv.lines[0].description, /^Elite package with 70 extra users/); assert.equal(inv.lines[1].amount, 1000);
  const pdf = await renderInvoicePdf({ number: "T-1", issuedAt: p.requestedAt, dueAt: p.requestedAt, r: p, channels: { issuer: {}, bank: {}, nayapay: {}, bankUsd: {}, bankEur: {}, bankGbp: {}, payoneer: {} }, months: 1 }); assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  const row = (await listBillingRequests({ limit: 500 })).find((x) => x.orgId === id); assert.equal(row.quoted, true); assert.equal(row.amount, 1900);
  assert.equal((await pay(id, "a", 2)).activated, true); o = await orgOf(id); const plan = getOrgPlan(o); assert.equal(plan.name, "Elite"); assert.equal(plan.maxUsers, 120); assert.equal(plan.maxStorageGB, 15000);
  const lic = await c.db.collection("org_subscriptions").findOne({ orgId: o._id }); assert.equal(lic.currency, "EUR"); assert.equal(lic.amount, 1900); assert.equal(lic.planSnapshot.name, "Elite");
  const more = await createEliteQuote({ orgId: id, ...pk, users: 200, amount: 2700, setupFee: 0 }); assert.equal(more.error, undefined, more.error); assert.equal((await pay(id, "b")).activated, true); assert.equal(getOrgPlan(await orgOf(id)).maxUsers, 200);
  const usd = await createEliteQuote({ orgId: id, ...pk, currency: "USD" }); assert.equal(usd.status, 409); assert.match(usd.error, /already pays in EUR/);
});

test("above 250 users: only after our test, and the whole number opens", async () => {
  const id = await mk(); const big = { orgId: id, users: 500, currency: "USD", interval: "year", amount: 53490, setupFee: 8000 };
  assert.match((await createEliteQuote(big)).error, /test the system at that size first/); assert.match((await createEliteQuote({ ...big, tested: "yes" })).error, /test/); assert.equal(await pending(id), null);
  assert.equal((await createEliteQuote({ ...big, tested: true })).quoted, true); assert.equal(invoiceLines(await pending(id), 12).total, 61490);
  assert.equal((await pay(id, "c", 12)).activated, true); assert.equal(getOrgPlan(await orgOf(id)).maxUsers, 500);
  const own = await requestUsdPlan({ orgId: id, planId: "elite", extraUsers: 600, actorEmail: "o@x.test", membership: owner }); assert.equal(own.status, 409, "a customer's own request keeps the 250 limit");
});

test("wrong numbers are refused with a clear answer, and nothing is saved", async () => {
  const id = await mk(); const q = (x) => createEliteQuote({ orgId: id, ...pk, ...x });
  for (const x of [{ users: 49 }, { users: 1001, tested: true }, { users: 60.5 }, { amount: 0 }, { amount: -5 }, { amount: "abc" }, { amount: 1000.555 }, { amount: Infinity }, { setupFee: -1 }, { currency: "INR" }, { currency: "PKR" }, { interval: "week" }, { storageTB: 41 }, { orgId: "x" }, { orgId: { $ne: null } }]) { const r = await q(x); assert.ok(r.error, JSON.stringify(x)); assert.equal(r.status, 400, JSON.stringify(x)); }
  assert.equal((await q({ orgId: String(new ObjectId()) })).status, 404);
  await c.orgMembers.insertMany(Array.from({ length: 60 }, (_, i) => ({ orgId: new ObjectId(id), email: `m${i}@quote-${RUN}.test`, role: "member", status: "active" }))); assert.match((await q({ users: 55 })).error, /already has 60 active users/); assert.equal(await pending(id), null);
});

test("a quote replaces the waiting request and its old invoice; a customer's own later request is no longer marked as a quote", async () => {
  const id = await mk(); await requestUsdPlan({ orgId: id, planId: "business", currency: "EUR", actorEmail: "o@x.test", membership: owner }); await reqs().updateOne({ orgId: new ObjectId(id) }, { $set: { invoices: [{ number: "OLD" }], paymentLink: "https://x.test" } });
  assert.equal((await createEliteQuote({ orgId: id, ...pk })).quoted, true); let p = await pending(id); assert.equal(p.invoices, undefined); assert.equal(p.paymentLink, undefined); assert.equal(await reqs().countDocuments({ orgId: new ObjectId(id) }), 1);
  await requestUsdPlan({ orgId: id, planId: "business", currency: "EUR", actorEmail: "o@x.test", membership: owner }); p = await pending(id); assert.equal(p.quoted, false); assert.equal(p.amount, 199);
});

test("finding the company, and only for a signed-in admin", async () => {
  const id = await mk(); const email = (await orgOf(id)).ownerEmail; assert.equal((await findQuoteCompany(email.toUpperCase())).companies[0].id, id); assert.equal((await findQuoteCompany(id)).companies[0].ownerEmail, email);
  assert.equal((await findQuoteCompany("nobody@quote.test")).status, 404); assert.equal((await findQuoteCompany({ $ne: "" })).status, 404);
  for (const body of [{ action: "eliteQuote", orgId: id, ...pk }, { action: "findCompany", search: email }]) { const r = await POST(new NextRequest("http://localhost/api/admin/billing-requests", { method: "POST", body: JSON.stringify(body) })); assert.equal(r.status, 401); }
  assert.equal(await pending(id), null);
});

test("a company in Pakistan can't get an Elite quote", async () => {
  const id = await mk({ billingRegion: "PK" }); const r = await createEliteQuote({ orgId: id, ...pk, currency: "USD" }); assert.equal(r.status, 409); assert.match(r.error, /not offered in Pakistan/); assert.equal(await pending(id), null);
});

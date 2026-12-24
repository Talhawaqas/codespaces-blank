// test/activation-journey.test.mjs
//
// Free-plan transition SOW, Phase D: the journey from "Request activation" to an active, paid package.
// Request (PKR / USD / EUR) -> admin records the payment and activates -> license active with a confirmed payment ->
// confirmation email to the requester -> the company counts as paid and leaves the transition campaign.
// Also: two activations of the same request at once, and one payment reference used for two companies.
// Email is captured by stubbing fetch to the mail provider (nothing leaves this machine). Test database only.

import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8);
const orgIds = [];
const owner = { role: "owner" };
const mails = [];
let realFetch;

async function db() { return (await connectToDatabase()).db; }
async function mkOrg(extra = {}) {
  const d = await db(); const _id = new ObjectId(); orgIds.push(_id);
  await d.collection("orgs").insertOne({ _id, name: `Journey ${RUN} ${orgIds.length}`, ownerEmail: `owner${orgIds.length}-${RUN}@fixture-shop.co`, requiresPlanSelection: true, createdAt: new Date("2026-06-01").toISOString(), ...extra });
  return String(_id);
}
const pendingOf = async (orgId) => (await db()).collection("billing_requests").findOne({ orgId: new ObjectId(orgId), kind: { $exists: false }, status: "pending" });

before(() => {
  process.env.RESEND_API_KEY = "re_test_placeholder";
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://api.resend.com/")) { mails.push(JSON.parse(init.body)); return new Response(JSON.stringify({ id: `m-${mails.length}` }), { status: 200 }); }
    return realFetch(url, init);
  };
});

after(async () => {
  globalThis.fetch = realFetch; delete process.env.RESEND_API_KEY;
  const d = await db();
  for (const c of ["orgs"]) await d.collection(c).deleteMany({ _id: { $in: orgIds } });
  for (const c of ["billing_requests", "org_subscriptions", "org_activity"]) await d.collection(c).deleteMany({ orgId: { $in: orgIds } });
});

test("PKR: request -> activate with a reference -> license paid, confirmation email accurate, company counts as paid", async () => {
  const { requestPkPlan, activatePkRequest } = await import("../src/lib/billingRequests.js");
  const { buildTransitionReport } = await import("../src/lib/freePlanTransition.js");
  const orgId = await mkOrg({ billingRegion: "PK" });
  const requester = `pay-${RUN}@journey.test`;
  const r = await requestPkPlan({ orgId, planId: "starter", actorEmail: requester, membership: owner, contact: { name: "Owner", phone: "+92 300 1234567" }, paymentMethod: "nayapay" });
  assert.equal(r.request?.status, "pending", JSON.stringify(r));
  assert.equal(r.request.amountPkr, 8000);

  let rep = await buildTransitionReport({ orgIds: [new ObjectId(orgId)] });
  assert.equal(rep.rows[0].category, "review", "a pending activation request needs a person, not a reminder");
  assert.deepEqual({ plan: rep.rows[0].packageRequested.planId, cur: rep.rows[0].packageRequested.currency, m: rep.rows[0].packageRequested.paymentMethod }, { plan: "starter", cur: "PKR", m: "nayapay" });
  assert.equal(rep.rows[0].pendingAdminAction, "activate_or_decline_request");
  assert.equal(rep.totals.funnel.packageSelections, 1); assert.equal(rep.totals.funnel.convertedSinceStart, 0, "a request is not a conversion");

  const reqDoc = await pendingOf(orgId);
  mails.length = 0;
  const act = await activatePkRequest({ requestId: String(reqDoc._id), months: 1, paymentReference: `NP-${RUN}-1`, adminLabel: "test" });
  assert.equal(act.activated, true, JSON.stringify(act));

  const d = await db();
  const sub = await d.collection("org_subscriptions").findOne({ orgId: new ObjectId(orgId) });
  assert.equal(sub.licenseStatus, "active"); assert.ok(sub.lastPaymentAt, "a confirmed payment is recorded");
  const pays = await d.collection("billing_requests").find({ kind: "license_payment", orgId: new ObjectId(orgId) }).toArray();
  assert.equal(pays.length, 1); assert.equal(pays[0].paymentStatus, "confirmed"); assert.equal(pays[0].amount, 8000); assert.equal(pays[0].currency, "PKR"); assert.equal(pays[0].method, "nayapay");

  const confirm = mails.find((m) => m.subject === "Your Inaya package is active");
  assert.ok(confirm, "confirmation email sent");
  assert.deepEqual([].concat(confirm.to), [requester]);
  assert.match(confirm.text, /Starter package is now active/);
  assert.ok(confirm.text.includes(`paid until ${act.paidUntil.slice(0, 10)}`), "the date in the email is the license's paid-until date");
  assert.equal(new Date(sub.paymentDueAt).toISOString().slice(0, 10), act.paidUntil.slice(0, 10));

  rep = await buildTransitionReport({ orgIds: [new ObjectId(orgId)] });
  assert.equal(rep.rows[0].category, "paid", "verified payment + activation = paid conversion");
  assert.ok(rep.rows[0].paidAt); assert.equal(rep.totals.funnel.convertedSinceStart, 1); assert.equal(rep.totals.funnel.stillUnpaid, 0); assert.equal(rep.totals.funnel.conversionRate, 100);
  assert.equal(rep.rows[0].pendingAdminAction, null);
});

test("two activations of one request at the same moment: one wins, one payment, no double extension", async () => {
  const { requestUsdPlan, activatePkRequest } = await import("../src/lib/billingRequests.js");
  const orgId = await mkOrg();
  await requestUsdPlan({ orgId, planId: "starter", actorEmail: `usd-${RUN}@journey.test`, membership: owner, contact: { name: "U", phone: "+1 555 0100" } });
  const reqDoc = await pendingOf(orgId);
  const [a, b] = await Promise.all([
    activatePkRequest({ requestId: String(reqDoc._id), months: 1, paymentReference: `BT-${RUN}-2`, adminLabel: "a" }),
    activatePkRequest({ requestId: String(reqDoc._id), months: 1, paymentReference: `BT-${RUN}-2b`, adminLabel: "b" }),
  ]);
  const wins = [a, b].filter((x) => x.activated);
  assert.equal(wins.length, 1, JSON.stringify([a, b]));
  assert.equal([a, b].find((x) => !x.activated).status, 409);
  const d = await db();
  const confirmed = await d.collection("billing_requests").countDocuments({ kind: "license_payment", orgId: new ObjectId(orgId), paymentStatus: "confirmed" });
  assert.equal(confirmed, 1);
  const sub = await d.collection("org_subscriptions").findOne({ orgId: new ObjectId(orgId) });
  assert.equal(sub.currency, "USD");
});

test("one payment reference cannot activate a second company; nothing is half-written; a corrected reference works", async () => {
  const { requestUsdPlan, activatePkRequest } = await import("../src/lib/billingRequests.js");
  const first = await mkOrg(); const second = await mkOrg();
  for (const o of [first, second]) await requestUsdPlan({ orgId: o, planId: "starter", actorEmail: `ref-${RUN}@journey.test`, membership: owner });
  const ref = `BT-${RUN}-dup`;
  assert.equal((await activatePkRequest({ requestId: String((await pendingOf(first))._id), months: 1, paymentReference: ref, adminLabel: "t" })).activated, true);

  const req2 = await pendingOf(second);
  const dup = await activatePkRequest({ requestId: String(req2._id), months: 1, paymentReference: ` ${ref} `, adminLabel: "t" });
  assert.equal(dup.status, 409); assert.equal(dup.code, "DUPLICATE_REFERENCE"); assert.match(dup.error, /another company/);
  const d = await db();
  assert.equal((await d.collection("billing_requests").findOne({ _id: req2._id })).status, "pending", "request stays pending");
  assert.equal(await d.collection("org_subscriptions").countDocuments({ orgId: new ObjectId(second) }), 0, "no license created");
  assert.equal(await d.collection("billing_requests").countDocuments({ kind: "license_payment", orgId: new ObjectId(second) }), 0, "no stray payment");

  const ok = await activatePkRequest({ requestId: String(req2._id), months: 1, paymentReference: `BT-${RUN}-dup2`, adminLabel: "t" });
  assert.equal(ok.activated, true, JSON.stringify(ok));
});

test("EUR and GBP requests activate in their own currency (sandbox only: these routes are not live-verified)", async () => {
  const { requestUsdPlan, activatePkRequest } = await import("../src/lib/billingRequests.js");
  for (const [currency, region] of [["EUR", "EU"], ["GBP", "GB"]]) {
    const orgId = await mkOrg();
    const r = await requestUsdPlan({ orgId, planId: "starter", currency, actorEmail: `${region}-${RUN}@journey.test`, membership: owner });
    assert.equal(r.request.currency, currency);
    const act = await activatePkRequest({ requestId: String((await pendingOf(orgId))._id), months: 1, paymentReference: `${region}-${RUN}`, adminLabel: "t" });
    assert.equal(act.activated, true, JSON.stringify(act));
    const sub = await (await db()).collection("org_subscriptions").findOne({ orgId: new ObjectId(orgId) });
    assert.equal(sub.currency, currency); assert.equal(sub.amount, r.request.amount);
  }
});

test("reasons for not paying are recorded from a fixed list, audited, counted, and in the CSV", async () => {
  const F = await import("../src/lib/freePlanTransition.js");
  const orgId = await mkOrg();
  assert.equal((await F.recordNonConversion({ orgId, reason: "free stuff please", actor: "t" })).status, 400);
  assert.equal((await F.recordNonConversion({ orgId, reason: "price", note: "=cmd", actor: "t" })).ok, true);
  const rep = await F.buildTransitionReport({ orgIds: [new ObjectId(orgId)] });
  assert.deepEqual(rep.totals.funnel.nonConversionReasons, { price: 1 });
  const csv = F.reportCsv(rep);
  assert.match(csv, /price: =cmd/); assert.doesNotMatch(csv, /,=cmd/, "formula-safe");
  assert.equal(await (await db()).collection("org_activity").countDocuments({ orgId: new ObjectId(orgId), action: "TRANSITION_NON_CONVERSION_RECORDED" }), 1);
});

test("the same request pressed twice stays one request and emails once; a changed or later request emails again (USD and PKR)", async () => {
  const { requestUsdPlan, requestPkPlan } = await import("../src/lib/billingRequests.js");
  for (const [fn, extra] of [[requestUsdPlan, {}], [requestPkPlan, { billingRegion: "PK" }]]) {
    const orgId = await mkOrg(extra); const args = { orgId, planId: "professional", actorEmail: `twice-${RUN}@journey.test`, membership: owner, contact: { name: "Owner", phone: "+1 555 0100" }, paymentMethod: "bank_transfer" };
    mails.length = 0; assert.ok((await fn(args)).request); const once = mails.length; assert.ok(once >= 1);
    assert.ok((await fn(args)).request); assert.equal(mails.length, once, "nothing sent twice");
    const col = (await db()).collection("billing_requests"); assert.equal(await col.countDocuments({ orgId: new ObjectId(orgId), status: "pending" }), 1);
    assert.ok((await fn({ ...args, interval: "year" })).request); assert.equal(mails.length, once * 2, "a changed request is news");
    await col.updateOne({ orgId: new ObjectId(orgId), status: "pending" }, { $set: { requestedAt: new Date(Date.now() - 3600000).toISOString() } });
    assert.ok((await fn({ ...args, interval: "year" })).request); assert.equal(mails.length, once * 3, "asking again later is a reminder we want to see");
  }
});

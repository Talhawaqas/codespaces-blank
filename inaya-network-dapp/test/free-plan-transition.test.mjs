// test/free-plan-transition.test.mjs -- Free-plan transition SOW, Phase A/B: dynamic eligibility, exclusions, review
// cases, duplicates, segments. Uses only companies this run creates (orgIds scope); nothing is sent.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const { getOrgCollections, ensureOrgIndexes } = await import("../src/lib/orgs.js");
const L = await import("../src/lib/licensing/service.js");
const { billingDateOf } = await import("../src/lib/licensing/dates.js");
const F = await import("../src/lib/freePlanTransition.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;

const RUN = randomBytes(3).toString("hex");
const made = [];
let c;
async function company(name, fields = {}, { members = 1, actions = 0, actionsOld = 0 } = {}) {
  const orgId = (await c.orgs.insertOne({ name: `${name} ${RUN}`, ownerEmail: `owner-${name.toLowerCase()}-${RUN}@fixture-shop.co`, createdAt: new Date(Date.now() - 20 * 864e5).toISOString(), requiresPlanSelection: true, ...fields })).insertedId;
  made.push(orgId);
  for (let i = 0; i < members; i++) await c.orgMembers.insertOne({ orgId, email: `m${i}-${RUN}@fixture-shop.co`, role: i ? "member" : "owner", status: "active" });
  const ev = (days) => ({ eventId: randomUUID(), orgId, recordType: "TEST", action: "TEST", timestamp: new Date(Date.now() - days * 864e5).toISOString() });
  if (actions) await c.orgActivity.insertMany(Array.from({ length: actions }, () => ev(2)));
  if (actionsOld) await c.orgActivity.insertMany(Array.from({ length: actionsOld }, () => ev(60)));
  return orgId;
}
const report = (extra = {}) => F.buildTransitionReport({ orgIds: made, ...extra });
const row = (r, id) => r.rows.find((x) => x.orgId === String(id));

let ids = {};
before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections();
  ids.free = await company("Free", {}, { actions: 12 });
  ids.occasional = await company("Occasional", { noPlanConfirmedAt: new Date().toISOString() }, { actionsOld: 3 });
  ids.dormant = await company("Dormant", { requiresPlanSelection: false });
  ids.big = await company("Big", {}, { members: 6 });
  ids.paid = await company("Paid");
  await L.assignLicense({ orgId: String(ids.paid), planId: "starter", billingCycle: "monthly", currency: "USD", amount: 7.99, startDate: billingDateOf(new Date()), firstPayment: { status: "awaiting" }, actor: "test" });
  const pay = await L.recordPayment({ orgId: String(ids.paid), amount: 7.99, currency: "USD", method: "bank_transfer", reference: `ref-${RUN}`, periods: 1, actor: "test" });
  await L.confirmPayment({ orgId: String(ids.paid), paymentId: pay.paymentId, actor: "test" });
  ids.awaiting = await company("Awaiting");
  await L.assignLicense({ orgId: String(ids.awaiting), planId: "professional", billingCycle: "monthly", currency: "USD", amount: 39, startDate: billingDateOf(new Date()), firstPayment: { status: "awaiting" }, actor: "test" });
  ids.pendingReq = await company("PendingReq");
  await c.db.collection("billing_requests").insertOne({ orgId: ids.pendingReq, status: "pending", planId: "starter", createdAt: new Date().toISOString() });
  ids.trial = await company("Trial", { plan: "professional" });
  await c.db.collection("org_subscriptions").insertOne({ orgId: ids.trial, status: "trialing", plan: "professional" });
  ids.card = await company("Card", { plan: "starter" });
  await c.db.collection("org_subscriptions").insertOne({ orgId: ids.card, status: "active", plan: "starter" });
  ids.internal = await company("Internal", { ownerEmail: `founder-${RUN}@inayanetwork.com` });
  ids.testdom = await company("TestDomain", { ownerEmail: `qa-${RUN}@shop.test` });
  ids.noemail = await company("NoEmail", { ownerEmail: "" });
  ids.dupA = await company("DupA", { ownerEmail: `shared-${RUN}@fixture-shop.co` });
  ids.dupB = await company("DupB", { ownerEmail: `shared-${RUN}@fixture-shop.co` });
  ids.exempt = await company("Exempt");
  assert.deepEqual(await F.setTransitionExempt({ orgId: String(ids.exempt), exempt: true, reason: "founder's friend, agreed free until March", actor: "test" }), { ok: true });
});
after(async () => {
  for (const oid of made) {
    await c.orgs.deleteMany({ _id: oid }); await c.orgMembers.deleteMany({ orgId: oid }); await c.orgActivity.deleteMany({ orgId: oid });
    await c.db.collection("org_subscriptions").deleteMany({ orgId: oid }); await c.db.collection("billing_requests").deleteMany({ orgId: oid });
  }
  await (await clientPromise).close().catch(() => {});
});

test("free, no-package and trial companies are eligible; paid card and paid license are excluded", async () => {
  const r = await report();
  for (const k of ["free", "occasional", "dormant", "big", "trial", "dupA", "dupB"]) assert.equal(row(r, ids[k]).category, "eligible", k);
  assert.equal(row(r, ids.paid).category, "paid");
  assert.equal(row(r, ids.card).category, "paid");
  assert.ok(row(r, ids.trial).reasons.includes("card_trial"));
  assert.ok(row(r, ids.occasional).reasons.includes("continued_without_package"));
  assert.ok(row(r, ids.dormant).reasons.includes("legacy_no_package"));
});

test("internal, test-domain and admin-exempt companies are excluded", async () => {
  const r = await report();
  assert.equal(row(r, ids.internal).category, "internal");
  assert.equal(row(r, ids.testdom).category, "internal");
  assert.equal(row(r, ids.exempt).category, "exempt");
});

test("payment in progress, unreconciled request and missing email go to a person, never to the campaign", async () => {
  const r = await report();
  assert.equal(row(r, ids.awaiting).category, "review"); assert.ok(row(r, ids.awaiting).reasons.includes("license_awaiting_first_payment"));
  assert.equal(row(r, ids.pendingReq).category, "review"); assert.ok(row(r, ids.pendingReq).reasons.includes("activation_request_pending"));
  assert.equal(row(r, ids.noemail).category, "review"); assert.ok(row(r, ids.noemail).reasons.includes("missing_contact_email"));
  for (const k of ["awaiting", "pendingReq", "noemail"]) assert.equal(row(r, ids[k]).segment, "needs_review");
});

test("two companies sharing one contact email are flagged", async () => {
  const r = await report();
  assert.ok(row(r, ids.dupA).reasons.includes("shared_contact_email"));
  assert.ok(row(r, ids.dupB).reasons.includes("shared_contact_email"));
  assert.ok(r.totals.sharedContactEmail >= 2);
});

test("segments follow the stated rules and say why", async () => {
  const r = await report();
  assert.equal(row(r, ids.free).segment, "active"); assert.match(row(r, ids.free).segmentReason, /12 actions in 30 days/);
  assert.equal(row(r, ids.occasional).segment, "occasional");
  assert.equal(row(r, ids.dormant).segment, "not_activated");
  assert.equal(row(r, ids.big).segment, "high_touch");
  assert.equal(row(r, ids.paid).segment, null, "paid companies are not segmented");
  assert.ok(row(r, ids.free).lastActivityAt);
});

test("the population is live: a company added now appears, and one that pays drops out", async () => {
  const before1 = (await report()).totals.eligible;
  const late = await company("Late");
  const r = await report({ since: new Date(Date.now() - 864e5).toISOString().slice(0, 10) });
  assert.equal(r.totals.eligible, before1 + 1);
  await c.orgs.updateOne({ _id: late }, { $set: { createdAt: new Date().toISOString() } });
  assert.equal(row(await report({ since: new Date(Date.now() - 864e5).toISOString().slice(0, 10) }), late).newSinceLastReview, true);
  await c.db.collection("org_subscriptions").insertOne({ orgId: late, status: "active", plan: "starter" });
  assert.equal(row(await report(), late).category, "paid");
});

test("clearing an exemption makes the company eligible again; a reason is required to set one", async () => {
  assert.equal((await F.setTransitionExempt({ orgId: String(ids.exempt), exempt: true, reason: " ", actor: "t" })).status, 400);
  await F.setTransitionExempt({ orgId: String(ids.exempt), exempt: false, actor: "t" });
  assert.equal(row(await report(), ids.exempt).category, "eligible");
});

test("CSV export is formula-safe and timestamped", async () => {
  await c.orgs.updateOne({ _id: ids.free }, { $set: { name: "=HYPERLINK(\"x\")" } });
  const csv = F.reportCsv(await report());
  assert.match(csv, /^# generated \d{4}-/);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
});

test("Inaya's own company (sales/ops home and support desk) is internal even with a Gmail owner", async () => {
  const { classifyCompany, inayaOwnCompanyIds } = await import("../src/lib/freePlanTransition.js");
  const home = inayaOwnCompanyIds()[0];
  assert.deepEqual(classifyCompany({ org: { _id: home, ownerEmail: "founder@gmail.com", plan: null } }), { category: "internal", reasons: ["inaya_own_company"] });
  assert.equal(classifyCompany({ org: { _id: "0123456789abcdef01234567", ownerEmail: "founder@gmail.com", plan: null } }).category, "eligible");
});

test("an extension keeps a company exempt only until its end date (end of that day, Pakistan time)", async () => {
  const T = await import("../src/lib/freePlanTransition.js");
  const base = { _id: "000000000000000000000abc", ownerEmail: "owner@customer-shop.com", plan: null, requiresPlanSelection: true };
  const until = "2027-01-14T18:59:59.999Z"; // 14 Jan 2027 23:59:59.999 PKT
  const org = { ...base, transitionExempt: { at: "2026-12-16T00:00:00Z", by: "admin", reason: "arranging payment", until } };
  assert.deepEqual(T.classifyCompany({ org }, new Date("2027-01-10T00:00:00Z")), { category: "exempt", reasons: ["admin_extension"] });
  const after = T.classifyCompany({ org }, new Date("2027-01-14T19:00:00Z"));
  assert.equal(after.category, "eligible"); assert.ok(after.reasons.includes("extension_ended"));
  assert.equal(T.classifyCompany({ org: { ...base, transitionExempt: { at: "x", reason: "r" } } }).category, "exempt", "no date = permanent");
  assert.equal(T.extensionEnd("2027-01-14", new Date("2026-12-16T00:00:00Z")), until);
  assert.equal(T.extensionEnd("2026-01-01", new Date("2026-12-16T00:00:00Z")), null, "past date refused");
  assert.equal(T.extensionEnd("14/01/2027"), null);
});

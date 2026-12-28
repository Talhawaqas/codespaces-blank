// test/free-plan-campaign.test.mjs -- Free-plan transition SOW Phase C/G: campaign controls. A fake sender records
// messages; no real email is sent. Only companies this run creates are in scope (orgIds).
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const { getOrgCollections, ensureOrgIndexes } = await import("../src/lib/orgs.js");
const C = await import("../src/lib/freePlanCampaign.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;
const RUN = randomBytes(3).toString("hex");
const POLICY = "TEST POLICY SENTENCE.";
const made = []; let c; const sent = [];
const sender = async (m) => { sent.push(m); return { sent: true }; };
async function company(name, fields = {}) {
  const id = (await c.orgs.insertOne({ name: `${name} ${RUN}`, ownerEmail: `o-${name.toLowerCase()}-${RUN}@fixture-shop.co`, createdAt: new Date().toISOString(), requiresPlanSelection: true, ...fields })).insertedId;
  made.push(id); return id;
}
const opts = (x = {}) => ({ stage: "s1", orgIds: made, actor: "test", policy: POLICY, gapMs: 0, sender, ...x });
let A, B, P, D1;
before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections();
  await c.db.collection("billing_requests").deleteOne({ _id: `${C.CAMPAIGN_ID}:control` });
  A = await company("A", { billingRegion: "PK" }); B = await company("B", { billingRegion: "GB" });
  D1 = await company("D1", { ownerEmail: `shared-${RUN}@fixture-shop.co` }); await company("D2", { ownerEmail: `shared-${RUN}@fixture-shop.co` });
  P = await company("Paid"); await c.db.collection("org_subscriptions").insertOne({ orgId: P, status: "active" });
});
after(async () => {
  for (const id of made) { await c.orgs.deleteMany({ _id: id }); await c.db.collection("org_subscriptions").deleteMany({ orgId: id }); }
  await c.db.collection("billing_requests").deleteMany({ $or: [{ _id: `${C.CAMPAIGN_ID}:control` }, { kind: "transition_campaign_event", actor: "test" }] });
  await (await clientPromise).close().catch(() => {});
});

test("starts paused; nothing can be approved or sent without the after-31-December policy", async () => {
  assert.match(C.AFTER_FREE_ACCESS, /29 December 2026/, "founder decision (28 Dec 2026): restrict from 29 Dec");
  assert.equal((await C.approveStage({ ...opts(), policy: null, expectedCount: 1 })).status, 409);
  assert.equal((await C.sendBatch(opts())).status, 409, "paused / not approved");
  assert.equal(sent.length, 0);
  const preview = C.renderNotice({ stage: "s1", segment: "active", companyName: "X", billingRegion: null, policy: null });
  assert.ok(preview.policyMissing); assert.match(preview.text, /FOUNDER TO CONFIRM/);
});

test("dry run: paid excluded, one message per shared address, counts by segment", async () => {
  const d = await C.dryRun({ stage: "s1", orgIds: made });
  const ids = d.recipients.map((r) => r.orgId);
  assert.ok(!ids.includes(String(P)));
  assert.equal(d.excluded.sameEmail, 1);
  assert.equal(d.count, 3);
  assert.ok(d.previews.active.subject && d.previews.high_touch.text);
});

test("approval needs the exact current count; a wrong count is refused", async () => {
  assert.equal((await C.approveStage({ ...opts(), expectedCount: 99 })).status, 409);
  assert.equal((await C.approveStage({ ...opts(), expectedCount: 3 })).ok, true);
  assert.equal((await C.sendBatch(opts({ stage: "s2" }))).status, 409, "approval covers one stage only");
});

test("a company that pays after approval is skipped; each company gets the stage once", async () => {
  await c.db.collection("org_subscriptions").insertOne({ orgId: B, status: "active" });
  const r = await C.sendBatch(opts());
  assert.equal(r.sent, 2); assert.ok(!sent.some((m) => m.to.includes("-b-")), "B paid in between");
  const again = await C.sendBatch(opts());
  assert.equal(again.sent, 0, "a second run sends nothing");
  assert.equal(sent.length, 2);
});

test("emails carry the policy, the company's own currency and the real Billing link", async () => {
  const toA = sent.find((m) => m.to.includes("-a-"));
  assert.match(toA.text, /TEST POLICY SENTENCE/); assert.match(toA.text, /PKR 8,000/); assert.match(toA.text, /NayaPay/);
  assert.match(toA.text, /\/business\?view=billing/); assert.match(toA.text, /Download company data/);
  assert.doesNotMatch(toA.text, /deleted/i, "no deletion threat");
  const gb = C.renderNotice({ stage: "s1", segment: "occasional", companyName: "Y", billingRegion: "GB", policy: POLICY });
  assert.match(gb.text, /£6\.99/); assert.match(gb.text, /GBP/);
  const us = C.renderNotice({ stage: "s4", segment: "occasional", companyName: "Y", billingRegion: null, policy: POLICY });
  assert.match(us.subject, /ends today/);
});

test("pause stops sending at once; a failed send is released for retry and logged", async () => {
  const E = await company("E"); await C.approveStage({ ...opts({ stage: "s2" }), expectedCount: (await C.dryRun({ stage: "s2", orgIds: made })).count });
  await C.setPaused({ paused: true, actor: "test" });
  assert.equal((await C.sendBatch(opts({ stage: "s2" }))).status, 409);
  await C.setPaused({ paused: false, actor: "test" });
  const failing = async () => ({ sent: false, reason: "provider_error" });
  const r = await C.sendBatch(opts({ stage: "s2", sender: failing }));
  assert.ok(r.failed >= 1 && r.sent === 0);
  const e = await c.orgs.findOne({ _id: E });
  assert.equal(e.freePlanTransition.notices?.s2, undefined, "claim released");
  assert.equal(e.freePlanTransition.lastFailure.reason, "provider_error");
});

test("a suppressed company is never emailed", async () => {
  const S = await company("S"); await C.suppressCompany({ orgId: String(S), reason: "bounced", actor: "test" });
  const d = await C.dryRun({ stage: "s3", orgIds: made });
  assert.ok(!d.recipients.some((r) => r.orgId === String(S))); assert.ok(d.excluded.suppressed >= 1);
});

test("an expired approval cannot send", async () => {
  const d = await C.dryRun({ stage: "s3", orgIds: made });
  const past = new Date(Date.now() - 2 * C.APPROVAL_TTL_MS);
  await C.approveStage({ ...opts({ stage: "s3" }), expectedCount: d.count, now: past });
  assert.match((await C.sendBatch(opts({ stage: "s3" }))).error, /expired/);
});

test("provider events: delivered recorded, soft bounce keeps sending, hard bounce or complaint suppresses", async () => {
  const sentAt = new Date().toISOString();
  const X = await company("X", { freePlanTransition: { notices: { s1: { sentAt, providerId: `pid-x-${RUN}` } } } });
  const Y = await company("Y", { freePlanTransition: { notices: { s1: { sentAt, providerId: `pid-y-${RUN}` } } } });
  assert.equal((await C.handleTransitionEmailEvent({ type: "email.bounced", data: { email_id: `nope-${RUN}` } })).ignored, true);
  await C.handleTransitionEmailEvent({ type: "email.delivered", data: { email_id: `pid-x-${RUN}` } });
  await C.handleTransitionEmailEvent({ type: "email.bounced", data: { email_id: `pid-x-${RUN}`, bounce: { type: "Transient" } } });
  let x = await c.orgs.findOne({ _id: X });
  assert.ok(x.freePlanTransition.notices.s1.deliveredAt); assert.equal(x.freePlanTransition.notices.suppressed, undefined);
  await C.handleTransitionEmailEvent({ type: "email.bounced", data: { email_id: `pid-x-${RUN}`, bounce: { type: "Permanent" } } });
  await C.handleTransitionEmailEvent({ type: "email.complained", data: { email_id: `pid-y-${RUN}` } });
  x = await c.orgs.findOne({ _id: X }); const y = await c.orgs.findOne({ _id: Y });
  assert.equal(x.freePlanTransition.notices.suppressed.reason, "bounced"); assert.equal(y.freePlanTransition.notices.suppressed.reason, "complained");
  const d = await C.dryRun({ stage: "s2", orgIds: made });
  assert.ok(!d.recipients.some((r) => [String(X), String(Y)].includes(r.orgId)));
});

// test/sales-portal.test.mjs -- Inaya Sales Partner Portal (SOW 30 Nov 2026) on the TEST database: partner/manager
// identity, onboarding + activation, lead duplicate privacy, 90-day protection, partner isolation, pipeline price lock,
// commission for all four plan/billing combinations, idempotency, refund reversal, partial refund, termination rules,
// approval + payout permissions.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8); const HOME = new ObjectId(); process.env.SALES_HOME_ORG_ID = String(HOME);
const S = await import("../src/lib/salesPortal/core.js"); const C = await import("../src/lib/salesPortal/commission.js");
const { hashToken } = await import("../src/lib/orgs.js");
const db = async () => (await connectToDatabase()).db;
const customers = [];
const owner = `owner-${RUN}@sp.test`, fin = `fin-${RUN}@sp.test`, a = `rep-a-${RUN}@sp.test`, b = `rep-b-${RUN}@sp.test`;
async function sessionReq(email) { const tok = randomUUID(); await (await db()).collection("sessions").insertOne({ tokenHash: hashToken(tok), email, expiresAt: new Date(Date.now() + 3600e3).toISOString() }); return { headers: new Headers({ authorization: `Bearer ${tok}` }), cookies: { get: () => undefined } }; }
async function member(email, extra) { await (await db()).collection("org_members").insertOne({ orgId: HOME, email, status: "active", ...extra }); }

after(async () => {
  const d = await db();
  await d.collection("calendar_records").deleteMany({ orgId: HOME });
  await d.collection("org_members").deleteMany({ orgId: HOME });
  await d.collection("sessions").deleteMany({ email: { $regex: RUN } });
  await d.collection("org_activity").deleteMany({ orgId: HOME });
  await d.collection("billing_requests").deleteMany({ orgId: { $in: customers } });
  await d.collection("org_subscriptions").deleteMany({ orgId: { $in: customers } });
  await d.collection("orgs").deleteMany({ _id: { $in: customers } });
  await (await mongoClientPromise).close();
});

let mgr, finCtx, pa, pb, leadA, oppId;
test("identity: managers by company role, partners by partner record; strangers refused", async () => {
  const sessions = (await import("../src/lib/orgs.js")); const { sessions: sc } = await sessions.getOrgCollections(); assert.ok(sc, "sessions collection");
  await member(owner, { role: "owner" }); await member(fin, { role: "member", financeRole: "controller" });
  mgr = await S.managerFromRequest(await sessionReq(owner)); assert.deepEqual(mgr.roles.sort(), ["finance", "manager", "prep"]);
  finCtx = await S.managerFromRequest(await sessionReq(fin)); assert.deepEqual(finCtx.roles.sort(), ["finance", "prep"]);
  await assert.rejects(S.managerFromRequest(await sessionReq(`x-${RUN}@sp.test`)), /management/);
  await assert.rejects(S.invitePartner(finCtx, { name: "X", email: a }), /sales management/);
  await S.invitePartner(mgr, { name: "Rep A", email: a }); await S.invitePartner(mgr, { name: "Rep B", email: b });
  pa = await S.partnerFromRequest(await sessionReq(a)); pb = await S.partnerFromRequest(await sessionReq(b));
  assert.equal(pa.status, "invited"); assert.equal(await S.isSignInPartner(a), true);
  await assert.rejects(S.partnerFromRequest(await sessionReq(owner)), /not an Inaya sales partner/);
});

test("onboarding gates activation; partners can't do management steps; inactive partner can't register leads", async () => {
  await assert.rejects(S.registerLead(pa, { company: "Acme", country: "US", website: "acme.test" }), /activated/);
  await assert.rejects(S.setPartnerStatus(mgr, String(pa._id), { action: "activate" }), /not complete/);
  await assert.rejects(S.setChecklistItem(null, pa, "agreement_signed", true), /management/);
  const mat = await S.saveMaterial(mgr, { title: "Commission plan", category: "Policy", required: true, ackKey: "commission_ack" });
  const mat2 = await S.saveMaterial(mgr, { title: "Conduct", category: "Policy", required: true, ackKey: "conduct_ack" });
  const mat3 = await S.saveMaterial(mgr, { title: "Lead policy", category: "Policy", required: true, ackKey: "lead_policy_ack" });
  for (const p of [pa, pb]) {
    await S.updateProfile(p, { name: p.name, country: "United States", timeZone: "America/Chicago" });
    for (const m of [mat, mat2, mat3]) await S.acknowledge(p, m.id);
    for (const k of ["product_training", "pricing_training", "demo_training"]) await S.setChecklistItem(null, await (await S.col()).findOne({ _id: p._id }), k, true);
    for (const k of ["agreement_issued", "channels"]) await S.setChecklistItem(mgr, String(p._id), k, true);
    await S.recordAgreement(mgr, String(p._id), { reference: "esign-1" });
    await S.setPartnerStatus(mgr, String(p._id), { action: "activate" });
  }
  pa = await S.partnerFromRequest(await sessionReq(a)); pb = await S.partnerFromRequest(await sessionReq(b));
  assert.equal(pa.status, "active"); assert.ok(pa.agreement.reference);
  const v2 = await S.saveMaterial(mgr, { id: mat.id, title: "Commission plan", category: "Policy", required: true, ackKey: "commission_ack" });
  assert.equal(v2.version, 2); assert.equal((await S.listMaterials()).filter((x) => x.title === "Commission plan").length, 1, "only the current version is listed");
});

test("leads: duplicate privacy, approval, protection + extension, isolation, ownership history", async () => {
  // Pakistan is outside the partners' territory (founder decision 30 Nov 2026)
  await assert.rejects(S.registerLead(pa, { company: "Karachi Traders", country: "Pakistan", website: "karachitraders.test" }), /outside your territory/);
  await assert.rejects(S.registerLead(pa, { company: "Lahore Mart", country: "UAE", website: "https://www.lahoremart.com.pk/shop" }), /outside your territory/);
  await assert.rejects(S.registerLead(pa, { company: "PK Foods", country: "UK", contactEmail: "ops@pkfoods.pk" }), /outside your territory/);
  const r = await S.registerLead(pa, { company: "Acme Retail LLC", country: "United States", website: "https://www.acme-retail.test/shop", contactEmail: "ceo@acme-retail.test" });
  assert.equal(r.lead.status, "submitted"); leadA = r.lead.id;
  await assert.rejects(S.registerLead(pa, { company: "Acme Retail", country: "United States", website: "acme-retail.test" }), /already registered/);
  const dup = await S.registerLead(pb, { company: "ACME retail", country: "united states", contactEmail: "sales@acme-retail.test" });
  assert.equal(dup.lead.status, "duplicate_review"); assert.doesNotMatch(JSON.stringify(dup), /Rep A|rep-a|ceo@/, "no other partner's data leaks");
  assert.equal((await S.myLeads(pb)).some((l) => l.id === leadA), false, "B can't see A's lead");
  await assert.rejects(S.updateMyLead(pb, leadA, { notes: "x" }), /not found/);
  await assert.rejects(S.reviewLead(mgr, dup.lead.id, { decision: "approve" }), /Explain/);
  await S.reviewLead(mgr, dup.lead.id, { decision: "reject", note: "Rep A registered first" });
  const ap = await S.reviewLead(mgr, leadA, { decision: "approve" });
  const days = (Date.parse(ap.protectedUntil) - Date.parse(ap.approvedAt)) / 864e5; assert.ok(Math.abs(days - 90) < 0.01, "90 days from approval");
  const opp = await S.createOpp(pa, { leadId: leadA, package: "enterprise", billing: "monthly", currency: "USD" }); oppId = opp.id;
  assert.equal(opp.listPrice, 799, "price from the central price book");
  await assert.rejects(S.updateOpp(a, { partnerId: pa._id }, oppId, { listPrice: 1 }), /published price/);
  await S.updateOpp(a, { partnerId: pa._id }, oppId, { stage: "demo_done" });
  const after = (await S.myLeads(pa)).find((l) => l.id === leadA); assert.equal(after.extended, true, "demo inside 90 days extends protection");
  await assert.rejects(S.updateOpp(b, { partnerId: pb._id }, oppId, { stage: "won" }), /not found/, "B can't touch A's opportunity");
  await S.logActivity(pa, { type: "call", summary: "Discovery call", oppId });
  assert.equal((await S.myActivities(pb)).length, 0);
});

async function customer(plan, cycle, currency = "USD") {
  const d = await db(); const _id = new ObjectId(); customers.push(_id);
  await d.collection("orgs").insertOne({ _id, name: `Cust ${plan} ${cycle} ${RUN}` });
  await d.collection("org_subscriptions").insertOne({ orgId: _id, licenseId: `L-${RUN}-${plan}-${cycle}`, planId: plan, billingCycle: cycle, currency });
  return _id;
}
async function payment(orgId, amount, { periods = 1, at = new Date(), currency = "USD" } = {}) { const r = await (await db()).collection("billing_requests").insertOne({ kind: "license_payment", orgId, amount, currency, periods, paymentStatus: "confirmed", confirmedAt: at.toISOString(), createdAt: at.toISOString() }); return r.insertedId; }
async function wonOpp(p, plan, billing, orgId, company) {
  const r = await S.registerLead(p, { company, country: "US", website: `${company.replace(/\W/g, "").toLowerCase()}-${RUN}.test` }); await S.reviewLead(mgr, r.lead.id, { decision: "approve" });
  const o = await S.createOpp(p, { leadId: r.lead.id, package: plan, billing, currency: "USD" }); await S.updateOpp(p.email, { partnerId: p._id }, o.id, { stage: "won" });
  await S.linkCustomer(mgr, o.id, { customerOrgId: String(orgId) }); return o.id;
}

test("commission: four plan/billing combinations, 10-month cap, once-only annual, idempotent sync, no commission before payment", async () => {
  const eM = await customer("enterprise", "monthly"); await S.updateOpp(a, { partnerId: pa._id }, oppId, { stage: "won" }); await S.linkCustomer(mgr, oppId, { customerOrgId: String(eM) });
  assert.equal((await C.partnerStatement(pa._id)).entries.length, 0, "won + linked but unpaid: no commission");
  const eA = await customer("enterprise", "yearly"), bM = await customer("business", "monthly"), bA = await customer("business", "yearly"), st = await customer("starter", "monthly");
  await wonOpp(pa, "enterprise", "annual", eA, "Ent Annual"); await wonOpp(pa, "business", "monthly", bM, "Biz Monthly"); await wonOpp(pa, "business", "annual", bA, "Biz Annual");
  await payment(eM, 799 * 8, { periods: 8 }); await payment(eM, 799 * 3, { periods: 3 }); await payment(eA, 7990); await payment(eA, 7990);
  await payment(bM, 99); await payment(bA, 990);
  await C.syncCommissions(); await C.syncCommissions();
  const s = await C.partnerStatement(pa._id); const by = (c) => s.entries.filter((e) => e.customer?.includes(c) && e.type === "earned");
  const em = by(`enterprise monthly`); assert.equal(em.reduce((x, e) => x + e.months, 0), 10, "monthly capped at 10 paid months");
  assert.equal(em.reduce((x, e) => x + e.amount, 0).toFixed(2), (799 * 8 * 0.15 + 799 * 2 * 0.15).toFixed(2));
  assert.equal(by("enterprise yearly").length, 1); assert.equal(by("enterprise yearly")[0].amount, 1598, "20% of 7,990 once");
  assert.equal(by("business monthly")[0].amount, 9.9); assert.equal(by("business yearly")[0].amount, 148.5, "15% of 990");
  const el = await customer("enterprise", "elitecycle"); const d0 = await db();
  await d0.collection("org_subscriptions").updateOne({ orgId: el }, { $set: { billingCycle: "yearly", addOns: { elite: true } } });
  await wonOpp(pa, "enterprise", "annual", el, "Elite Annual"); await payment(el, 12990); await C.syncCommissions();
  const elite = (await C.partnerStatement(pa._id)).entries.filter((e) => e.customer?.includes("elitecycle") && e.type === "earned");
  assert.equal(elite.length, 1); assert.equal(elite[0].amount, 3247.5, "25% of 12,990 once: Elite has its own rate");
  const s2 = await C.partnerStatement(pa._id); s.entries.length = 0; s.entries.push(...s2.entries);
  const total = s.entries.length; await C.syncCommissions(); assert.equal((await C.partnerStatement(pa._id)).entries.length, total, "idempotent");
  assert.equal((await C.partnerStatement(pb._id)).entries.length, 0, "B sees none of A's commission");
});

test("refund reversal within 90 days, partial refund proportional; finance prepares, only the owner approves", async () => {
  const cust = await customer("business", "monthly"); await wonOpp(pa, "business", "monthly", cust, "Refund Co");
  const pid = await payment(cust, 99); await C.syncCommissions();
  await (await db()).collection("billing_requests").updateOne({ _id: pid }, { $set: { paymentStatus: "reversed", reversedAt: new Date(Date.now() + 10 * 864e5).toISOString() } });
  await C.syncCommissions(); await C.syncCommissions();
  const s = await C.partnerStatement(pa._id); const rev = s.entries.filter((e) => e.type === "reversal");
  assert.equal(rev.length, 1); assert.equal(rev[0].amount, -9.9);
  const big = s.entries.find((e) => e.customer.includes("enterprise yearly") && e.type === "earned");
  const adj = await C.partialRefund(finCtx, big.id, { refundAmount: 2397, reason: "30% refund" }); assert.equal(adj.amount, -479.4, "30% of 1,598 reversed");
  // Team Member Agreement clause 3 (9 Dec 2026): finance prepares, the OWNER approves; finance can no longer approve.
  await assert.rejects(C.approveEntries(finCtx, [big.id]), /owner/);
  await assert.rejects(C.prepareBatch({ ...mgr, roles: ["manager"] }, { payee: { kind: "partner", partnerId: String(pa._id) }, currency: "USD" }), /finance/);
  const batch = await C.prepareBatch(finCtx, { payee: { kind: "partner", partnerId: String(pa._id) }, currency: "USD" });
  assert.ok(batch.amount > 0); assert.equal(batch.status, "prepared");
  await assert.rejects(C.prepareBatch(finCtx, { payee: { kind: "partner", partnerId: String(pa._id) }, currency: "USD" }), /Nothing earned/, "lines already in a batch are not batched twice");
  await assert.rejects(C.recordBatchPaid(finCtx, batch.id, { reference: "WIRE-0" }), /hasn't approved/);
  await assert.rejects(C.decideBatch(finCtx, batch.id, { decision: "approve" }), /owner/);
  await C.decideBatch(mgr, batch.id, { decision: "approve" });
  await assert.rejects(C.recordBatchPaid(finCtx, batch.id, {}), /reference/);
  await C.recordBatchPaid(finCtx, batch.id, { reference: "WIRE-1" });
  const after1 = await C.partnerStatement(pa._id);
  assert.equal(after1.entries.filter((e) => e.status === "approved" || (e.status === "earned" && e.currency === "USD" && e.amount !== 0)).length, 0);
  assert.equal(after1.payouts.length, 1); assert.equal(after1.payouts[0].reference, "WIRE-1");
});

test("termination rules, suspension revokes sessions and access", async () => {
  const pol = S.DEFAULT_POLICY; const end = "2027-06-30T00:00:00.000Z"; const d = (n) => new Date(Date.parse(end) + n * 864e5).toISOString();
  assert.equal(C.terminationAllows({ termination: { type: "resigned", endDate: end } }, "monthly", d(29), pol).ok, true);
  assert.equal(C.terminationAllows({ termination: { type: "resigned", endDate: end } }, "monthly", d(31), pol).ok, false);
  assert.equal(C.terminationAllows({ termination: { type: "without_cause", endDate: end } }, "monthly", d(200), pol).ok, true);
  assert.equal(C.terminationAllows({ termination: { type: "without_cause", endDate: end } }, "annual", d(61), pol).ok, false);
  assert.equal(C.terminationAllows({ termination: { type: "for_cause", endDate: end } }, "monthly", d(1), pol).ok, false);
  const req = await sessionReq(b); await S.setPartnerStatus(mgr, String(pb._id), { action: "suspend", reason: "test" });
  await assert.rejects(S.partnerFromRequest(req), /sign in|not active/); assert.equal(await S.isSignInPartner(b), false);
  await assert.rejects(S.setPartnerStatus(mgr, String(pa._id), { action: "offboard", reason: "x" }), /how the engagement ended/);
  await assert.rejects(S.savePolicy({ ...mgr, isOwner: false }, { rates: {} }), /owner/);
});

test("a partner's own agreed commission rate replaces the policy rate; owner only", async () => {
  // One partner's own agreed rate replaces the policy rate (Jessica's 25% on Enterprise, founder 27 Dec 2026)
  const jr = await customer("enterprise", "agreedrate"); const dj = await db();
  await dj.collection("org_subscriptions").updateOne({ orgId: jr }, { $set: { billingCycle: "yearly" } });
  await wonOpp(pb, "enterprise", "annual", jr, "Agreed Rate Co");
  await assert.rejects(() => S.setPartnerRates({ email: fin, roles: ["manager"], isOwner: false }, String(pb._id), { rates: { enterprise: { annual: 0.25 } }, reason: "no" }), /owner/i, "only the owner may agree a rate");
  await assert.rejects(() => S.setPartnerRates(mgr, String(pb._id), { rates: { enterprise: { annual: 0.25 } } }), /reason/i, "a reason is required");
  await S.setPartnerRates(mgr, String(pb._id), { rates: { enterprise: { annual: 0.25 } }, reason: "Quoted 25% before the rate changed.", effectiveFrom: "2020-01-01" });
  await payment(jr, 7990); await C.syncCommissions();
  const ag = (await C.partnerStatement(pb._id)).entries.filter((e) => e.customer?.includes("agreedrate") && e.type === "earned");
  assert.equal(ag.length, 1); assert.equal(ag[0].amount, 1997.5, "25% of 7,990: the partner's own agreed rate, not the 20% policy rate");
  const ownStill = (await C.partnerStatement(pa._id)).entries.filter((e) => e.customer?.includes("enterprise yearly") && e.type === "earned");
  assert.equal(ownStill[0].amount, 1598, "every other partner stays on 20%");
});

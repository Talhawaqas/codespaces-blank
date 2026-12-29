// test/affiliate-program.test.mjs -- Affiliate & Partner Program (SOW 16 Dec 2026) acceptance tests on the TEST database,
// synthetic data only: application + approval + terms, off-switch, referral link/code attribution, self-referral,
// existing customer and Account Manager conflicts, cross-device fallback, 15%/20% on annual plans, 10%/15% on 10 paid months, renewal zero,
// PKR included, duplicate confirmations, 30-day hold, minimum payout, refund reversal, isolation between affiliates and
// from the Account Manager portal, and the Ops Lead's 5% excluded from affiliate customers.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { PACKAGES } from "../src/lib/orgPlans.js";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8); const HOME = new ObjectId(); process.env.SALES_HOME_ORG_ID = String(HOME);
process.env.AFFILIATE_PROGRAM = "on";
const S = await import("../src/lib/salesPortal/core.js"); const C = await import("../src/lib/salesPortal/commission.js"); const A = await import("../src/lib/salesPortal/affiliate.js");
const { hashToken } = await import("../src/lib/orgs.js");
const db = async () => (await connectToDatabase()).db;
const customers = []; const DAY = 864e5;
const owner = `owner-${RUN}@aff.test`, affA = `aff-a-${RUN}@agency-${RUN}.test`, affB = `aff-b-${RUN}@gmail.com`, am = `am-${RUN}@aff.test`, ops = `ops-${RUN}@aff.test`;
async function sessionReq(email) { const tok = randomUUID(); await (await db()).collection("sessions").insertOne({ tokenHash: hashToken(tok), email, expiresAt: new Date(Date.now() + 3600e3).toISOString() }); return { headers: new Headers({ authorization: `Bearer ${tok}` }), cookies: { get: () => undefined } }; }

after(async () => {
  const d = await db();
  await d.collection("calendar_records").deleteMany({ orgId: HOME });
  await d.collection("org_members").deleteMany({ $or: [{ orgId: HOME }, { orgId: { $in: customers } }] });
  await d.collection("sessions").deleteMany({ email: { $regex: RUN } });
  await d.collection("org_activity").deleteMany({ orgId: HOME });
  await d.collection("billing_requests").deleteMany({ orgId: { $in: customers } });
  await d.collection("org_subscriptions").deleteMany({ orgId: { $in: customers } });
  await d.collection("orgs").deleteMany({ _id: { $in: customers } });
  await (await mongoClientPromise).close();
});

// A NEW company signing up (what /api/orgs/create does), then its license.
async function signup(name, ownerEmail, { cookieCode = null, typedCode = null, plan = "business", cycle = "yearly", currency = "USD" } = {}) {
  const d = await db(); const _id = new ObjectId(); customers.push(_id);
  await d.collection("orgs").insertOne({ _id, name, ownerEmail });
  await d.collection("org_members").insertOne({ orgId: _id, email: ownerEmail, role: "owner", status: "active" });
  const r = await A.attachAtSignup({ orgId: _id, orgName: name, ownerEmail, cookieCode, typedCode });
  await d.collection("org_subscriptions").insertOne({ orgId: _id, licenseId: `L-${RUN}-${_id}`, planId: plan, billingCycle: cycle, currency });
  return { orgId: _id, r };
}
async function pay(orgId, amount, { at = new Date(), currency = "USD", billingCycle } = {}) { const r = await (await db()).collection("billing_requests").insertOne({ kind: "license_payment", orgId, amount, currency, periods: 1, ...(billingCycle ? { billingCycle } : {}), paymentStatus: "confirmed", confirmedAt: at.toISOString(), createdAt: at.toISOString() }); return r.insertedId; }
const backdate = async (orgId, days) => (await db()).collection("calendar_records").updateOne({ orgId: HOME, kind: "sp_opp", "customer.orgId": orgId }, { $set: { referredAt: new Date(Date.now() - days * DAY).toISOString() } });
const entriesFor = async (orgId) => (await (await db()).collection("calendar_records").find({ orgId: HOME, kind: "sp_ledger", customerOrgId: orgId }).toArray());

let mgr, pa, pb, codeA, codeB;
test("application: validation, no enumeration, manual approval, terms gate, off-switch", async () => {
  await (await db()).collection("org_members").insertOne({ orgId: HOME, email: owner, role: "owner", status: "active" });
  mgr = await S.managerFromRequest(await sessionReq(owner));
  await assert.rejects(A.apply({ name: "X", email: "bad", country: "US", strategy: "s", agree18: true }), /valid email/);
  await assert.rejects(A.apply({ name: "X", email: affA, country: "US", strategy: "s" }), /at least 18/);
  await assert.rejects(A.apply({ kind: "company", name: "X", email: affA, country: "US", strategy: "s", agree18: true }), /company name/);
  const r1 = await A.apply({ kind: "company", name: "Agency A", businessName: "Agency A Ltd", email: affA, country: "United Kingdom", strategy: "Accounting clients", agree18: true });
  const r2 = await A.apply({ kind: "company", name: "Agency A", businessName: "Agency A Ltd", email: affA, country: "United Kingdom", strategy: "again", agree18: true });
  assert.equal(r1.message, r2.message, "same answer for a duplicate application");
  await A.apply({ name: "Indie B", email: affB, country: "Pakistan", strategy: "Network of shops", agree18: true });
  const list = await A.listAffiliates(mgr); assert.equal(list.length, 2); assert.ok(list.every((x) => x.status === "applied" && !x.code));
  // applied affiliates can't sign in or use the portal; they never appear in the Account Manager list
  assert.equal(await A.isSignInAffiliate(affA), false);
  await assert.rejects(S.partnerFromRequest(await sessionReq(affA), { type: "affiliate" }), /not been approved/);
  assert.equal((await S.listPartners(mgr)).length, 0);
  const idA = list.find((x) => x.email === affA).id, idB = list.find((x) => x.email === affB).id;
  await assert.rejects(A.reviewAffiliate(mgr, idA, { decision: "reject" }), /reason/);
  codeA = (await A.reviewAffiliate(mgr, idA, { decision: "approve" })).code; codeB = (await A.reviewAffiliate(mgr, idB, { decision: "approve" })).code;
  assert.match(codeA, /^[A-Z0-9]{6}$/); assert.notEqual(codeA, codeB);
  await assert.rejects(A.reviewAffiliate(mgr, idA, { decision: "approve" }), /can't be approved/);
  await assert.rejects(S.setPartnerStatus(mgr, idA, { action: "suspend", reason: "x" }), /Affiliates tab/);
  assert.equal(await A.isSignInAffiliate(affA), true);
  pa = await S.partnerFromRequest(await sessionReq(affA), { type: "affiliate" }); pb = await S.partnerFromRequest(await sessionReq(affB), { type: "affiliate" });
  // an affiliate is refused by the Account Manager portal, and the AM sign-in check
  await assert.rejects(S.partnerFromRequest(await sessionReq(affA)), /not an Inaya sales partner/); assert.equal(await S.isSignInPartner(affA), false);
  // approved but terms not accepted: no referrals, link inactive
  await assert.rejects(A.registerReferral(pa, { company: "Shop", country: "US", website: "shop.test" }), /Accept the Affiliate Terms/);
  assert.equal(await A.resolveCode(codeA), null);
  await assert.rejects(A.acceptTerms(pa, { version: "0.9", accept: true }), /current Affiliate Terms/);
  await A.acceptTerms(pa, { version: A.AFFILIATE_TERMS_VERSION, accept: true }); await A.acceptTerms(pb, { version: A.AFFILIATE_TERMS_VERSION, accept: true });
  pa = await S.partnerFromRequest(await sessionReq(affA), { type: "affiliate" }); pb = await S.partnerFromRequest(await sessionReq(affB), { type: "affiliate" });
  assert.equal(pa.status, "active"); assert.equal(pa.agreement.version, A.AFFILIATE_TERMS_VERSION); assert.ok(pa.agreement.acceptedAt);
  assert.ok(await A.resolveCode(codeA.toLowerCase()), "codes are case-insensitive");
  process.env.AFFILIATE_PROGRAM = "off";
  await assert.rejects(A.apply({ name: "Late", email: `late-${RUN}@x.test`, country: "US", strategy: "s", agree18: true }), /not open/);
  const off = await signup(`Off Co ${RUN}`, `off-${RUN}@offco.test`, { cookieCode: codeA }); assert.equal(off.r.reason, "program_off");
  process.env.AFFILIATE_PROGRAM = "on";
});

test("cookie parsing: 90-day expiry, malformed values ignored", () => {
  assert.equal(A.parseRefCookie(`ABC123.${Date.now()}`).code, "ABC123");
  assert.equal(A.parseRefCookie(`ABC123.${Date.now() - 91 * DAY}`), null);
  assert.equal(A.parseRefCookie(`ABC123.${Date.now() + DAY}`), null);
  assert.equal(A.parseRefCookie("x;drop"), null);
});

let cAnnual, cMonthly, cEnt, cElite, cPk;
test("attribution: link credits the affiliate; self-referral, existing customer, two codes and AM-protected leads go to review", async () => {
  cAnnual = (await signup(`Annual Co ${RUN}`, `boss-${RUN}@annualco.test`, { cookieCode: codeA })).orgId;
  const opp = await (await db()).collection("calendar_records").findOne({ orgId: HOME, kind: "sp_opp", "customer.orgId": cAnnual });
  assert.ok(opp?.affiliate); assert.equal(String(opp.partnerId), String(pa._id));
  cMonthly = (await signup(`Monthly Co ${RUN}`, `m-${RUN}@monthlyco.test`, { typedCode: codeA, cycle: "monthly" })).orgId;
  cEnt = (await signup(`Ent Co ${RUN}`, `e-${RUN}@entco.test`, { cookieCode: codeB, plan: "enterprise" })).orgId;
  cElite = (await signup(`Elite Co ${RUN}`, `el-${RUN}@eliteco.test`, { cookieCode: codeB, plan: "enterprise" })).orgId; // Elite is stored as enterprise plus the elite part
  cPk = (await signup(`Karachi Co ${RUN}`, `k-${RUN}@karachico.test`, { cookieCode: codeB, currency: "PKR" })).orgId;
  // self-referral: same company domain as the affiliate
  const self = await signup(`Self ${RUN}`, `other@agency-${RUN}.test`, { cookieCode: codeA }); assert.equal(self.r.reason, "self_referral");
  // existing customer: the owner already runs another company
  const ex = await signup(`Second ${RUN}`, `boss-${RUN}@annualco.test`, { cookieCode: codeB }); assert.equal(ex.r.reason, "existing_customer");
  // two different codes
  const two = await signup(`Two ${RUN}`, `t-${RUN}@twoco.test`, { cookieCode: codeA, typedCode: codeB }); assert.equal(two.r.reason, "two_codes");
  // an Account Manager's protected lead wins
  await S.invitePartner(mgr, { name: "AM", email: am }); const c = await S.col(); const amP = await c.findOne({ orgId: HOME, kind: "sp_partner", email: am });
  await c.insertOne({ orgId: HOME, kind: "sp_lead", partnerId: amP._id, company: "Protected", dupKeys: [`d:protectedco-${RUN}.test`], status: "approved", approvedAt: new Date().toISOString(), submittedAt: new Date().toISOString() });
  const prot = await signup(`Protected ${RUN}`, `p-${RUN}@protectedco-${RUN}.test`, { cookieCode: codeA }); assert.equal(prot.r.reason, "another_partner");
  for (const x of [self, ex, two, prot]) assert.equal((await c.countDocuments({ orgId: HOME, kind: "sp_opp", "customer.orgId": x.orgId })), 0, "no automatic credit");
  // inactive/unknown code: nothing at all
  const none = await signup(`None ${RUN}`, `n-${RUN}@noneco.test`, { cookieCode: "ZZZZZZ" }); assert.equal(none.r.reason, "no_referral");
  // review: reject one with a reason, approve another (credits it)
  const q = await A.reviewQueue(mgr); const tw = q.find((l) => l.dupReason === "two_codes"); assert.ok(tw);
  await assert.rejects(A.decideAttribution(mgr, tw.id, { decision: "approve" }), /reason/);
  await A.decideAttribution(mgr, tw.id, { decision: "approve", note: "Customer confirmed Agency A introduced them" });
  assert.equal(await c.countDocuments({ orgId: HOME, kind: "sp_opp", "customer.orgId": two.orgId }), 1);
  await assert.rejects(A.decideAttribution(mgr, tw.id, { decision: "approve", note: "again" }), /already attributed/);
  const sf = q.find((l) => l.dupReason === "self_referral"); await A.decideAttribution(mgr, sf.id, { decision: "reject", note: "Self-referral" });
});

test("manual referral: cross-device fallback credits a registered business that signs up without the link", async () => {
  await assert.rejects(A.registerReferral(pb, { company: "Own", country: "PK", contactEmail: affB }), /own business/);
  const r = await A.registerReferral(pb, { company: `Bakery ${RUN}`, country: "Pakistan", website: `bakery-${RUN}.test` }); // Pakistan allowed for affiliates
  assert.equal(r.referral.status, "submitted");
  await S.reviewLead(mgr, r.referral.id, { decision: "approve" });
  const s = await signup(`Bakery ${RUN}`, `owner@bakery-${RUN}.test`); assert.equal(s.r.attributed, true); assert.equal(s.r.source, "registered");
});

test("late claim: a code added at the package request goes to review, once, within 30 days, never if already attributed", async () => {
  const d = await db(); const c = await S.col();
  const s = await signup(`Phone Co ${RUN}`, `ph-${RUN}@phoneco.test`); assert.equal(s.r.reason, "no_referral");
  assert.equal((await A.claimAfterSignup({ orgId: s.orgId, code: "ZZZZZZ" })).claimed, false);
  const r = await A.claimAfterSignup({ orgId: s.orgId, code: codeA.toLowerCase() }); assert.equal(r.claimed, true, JSON.stringify(r)); assert.equal(r.reason, "added_after_signup");
  assert.equal(await c.countDocuments({ orgId: HOME, kind: "sp_opp", "customer.orgId": s.orgId }), 0, "not credited automatically");
  assert.equal((await A.claimAfterSignup({ orgId: s.orgId, code: codeB })).reason, "already_claimed");
  const q = await A.reviewQueue(mgr); const l = q.find((x) => x.customerOrg?.orgId === String(s.orgId)); assert.equal(l.dupReason, "added_after_signup");
  await A.decideAttribution(mgr, l.id, { decision: "approve", note: "Customer confirmed the affiliate's video" });
  assert.equal(await c.countDocuments({ orgId: HOME, kind: "sp_opp", "customer.orgId": s.orgId, partnerId: pa._id }), 1);
  assert.equal((await A.claimAfterSignup({ orgId: cAnnual, code: codeB })).reason, "already_attributed");
  const old = new ObjectId(); customers.push(old); await d.collection("orgs").insertOne({ _id: old, name: `Old ${RUN}`, createdAt: new Date(Date.now() - 40 * DAY).toISOString() });
  assert.equal((await A.claimAfterSignup({ orgId: old, code: codeA })).reason, "too_late");
});

test("commission: annual 15%/20%, monthly 10%, PKR included, once, idempotent, 30-day hold, minimum payout, refund reversal", async () => {
  const now = Date.now();
  await backdate(cAnnual, 60); await pay(cAnnual, 1990, { at: new Date(now - 40 * DAY) }); // past the hold
  // a payment made before the referral never earns
  const early = await signup(`Early ${RUN}`, `early-${RUN}@earlyco.test`, { cookieCode: codeA }); await pay(early.orgId, 1990, { at: new Date(now - 2 * DAY) });
  await pay(cMonthly, 199, { billingCycle: "monthly" });
  await pay(cEnt, 7990);
  await pay(cElite, PACKAGES.elite.priceYearly);
  const pk = await pay(cPk, 100000, { currency: "PKR" });
  await C.syncCommissions(); await C.syncCommissions(); // twice: still one entry per payment
  const [ea] = await entriesFor(cAnnual); assert.equal(ea.amount, 298.5); assert.equal(ea.rate, 0.15); assert.ok(ea.holdUntil);
  const [eEarly] = await entriesFor(early.orgId); assert.equal(eEarly.amount, 0); assert.match(eEarly.explanation, /before the referral/);
  const [em] = await entriesFor(cMonthly); assert.equal(em.amount, 19.9); assert.equal(em.rate, 0.1); assert.equal(em.months, 1); assert.ok(em.holdUntil);
  const [ee] = await entriesFor(cEnt); assert.equal(ee.amount, 1598); assert.equal(ee.rate, 0.2);
  const [el] = await entriesFor(cElite); assert.equal(el.amount, 2598); assert.equal(el.rate, 0.2);
  const [ep] = await entriesFor(cPk); assert.equal(ep.amount, 15000); assert.equal(ep.currency, "PKR");
  // renewal a year later: nothing
  await pay(cAnnual, 1990, { at: new Date(now - 5 * DAY) }); await C.syncCommissions();
  const ren = (await entriesFor(cAnnual)).find((e) => e.type === "not_eligible"); assert.match(ren.explanation, /renewals are not eligible/);
  // hold: Ent (just paid) can't be approved or batched; Annual (40 days ago) can
  const r1 = await C.approveEntries(mgr, [String(ee._id)]); assert.equal(r1.approved, 0);
  await assert.rejects(C.prepareBatch(mgr, { payee: { kind: "partner", partnerId: String(pb._id) }, currency: "USD" }), /Nothing earned/);
  const b = await C.prepareBatch(mgr, { payee: { kind: "partner", partnerId: String(pa._id) }, currency: "USD" }); assert.equal(b.amount, 298.5);
  // the affiliate's own dashboard: own records only, minimal prospect info
  const da = await A.dashboard(pa); const db_ = await A.dashboard(pb);
  assert.ok(da.commissions.every((x) => ["Annual Co", "Monthly Co", "Two ", "Early "].some((n) => x.customer.startsWith(n))));
  assert.ok(db_.commissions.some((x) => x.status === "pending_hold"));
  assert.ok(!JSON.stringify(da.referrals).includes("@"), "no prospect emails in the affiliate's view");
  assert.ok(!JSON.stringify(db_).includes("Annual Co"), "affiliate B never sees A's customers");
  assert.equal(da.affiliate.link.endsWith(`/r/${codeA}`), true);
  // refund within the window reverses
  await (await db()).collection("billing_requests").updateOne({ _id: pk }, { $set: { paymentStatus: "reversed", reversedAt: new Date(now + 3 * DAY).toISOString() } });
  await C.syncCommissions();
  const rev = (await entriesFor(cPk)).find((e) => e.type === "reversal"); assert.equal(rev.amount, -15000);
});

test("monthly plans: 10 paid months, Enterprise/Elite 15%, then yearly less the monthly already earned; refunds never count twice", async () => {
  const now = Date.now(); const mon = { billingCycle: "monthly" }; const sum = async (id) => Math.round((await entriesFor(id)).reduce((n, e) => n + e.amount, 0) * 100) / 100;
  const refund = async (id, days) => (await db()).collection("billing_requests").updateOne({ _id: id }, { $set: { paymentStatus: "reversed", reversedAt: new Date(now - days * DAY).toISOString() } });
  const co = async (n, o = {}) => { const s = await signup(`Two ${n} ${RUN}`, `${n}-${RUN}@${n}co.test`, { cookieCode: codeA, cycle: "monthly", ...o }); await backdate(s.orgId, 500); return s.orgId; };
  // 12 months paid in PKR: only the first 10 earn, 30,000 in total
  const cap = await co("cap", { currency: "PKR" }); for (let i = 0; i < 12; i++) await pay(cap, 30000, { ...mon, currency: "PKR", at: new Date(now - (400 - i * 30) * DAY) });
  // 12 months paid at once: 10 of them earn; EUR and GBP follow the same rule
  const bulk = await co("bulk", { currency: "EUR" }); const bp = await pay(bulk, 199 * 12, { ...mon, currency: "EUR" }); await (await db()).collection("billing_requests").updateOne({ _id: bp }, { $set: { periods: 12 } });
  const gb = await co("gb", { plan: "enterprise", currency: "GBP" }); await pay(gb, 699, { ...mon, currency: "GBP" });
  // 4 months, then yearly: 45,000 in total, never 57,000; monthly afterwards earns nothing
  const move = await co("move", { currency: "PKR" }); const m = []; for (let i = 0; i < 4; i++) m.push(await pay(move, 30000, { ...mon, currency: "PKR", at: new Date(now - (160 - i * 30) * DAY) }));
  await pay(move, 300000, { currency: "PKR", billingCycle: "yearly", at: new Date(now - 40 * DAY) }); await pay(move, 30000, { ...mon, currency: "PKR", at: new Date(now - 5 * DAY) });
  // one month refunded before moving: it gives back its month and is not taken off the yearly commission
  const early = await co("rbefore", { currency: "PKR" }); const e1 = await pay(early, 30000, { ...mon, currency: "PKR", at: new Date(now - 100 * DAY) }); await pay(early, 30000, { ...mon, currency: "PKR", at: new Date(now - 90 * DAY) }); await refund(e1, 95);
  await pay(early, 300000, { currency: "PKR", billingCycle: "yearly", at: new Date(now - 40 * DAY) });
  // a renewal of the yearly plan after the yearly commission was reduced to zero stays zero
  const down = await co("down", { plan: "enterprise" }); await pay(down, 7990, { ...mon, at: new Date(now - 90 * DAY) }); await (await db()).collection("org_subscriptions").updateOne({ orgId: down }, { $set: { planId: "enterprise" } });
  await C.syncCommissions(); await C.syncCommissions();
  assert.equal(await sum(cap), 30000); assert.equal((await entriesFor(cap)).filter((e) => e.type === "earned").length, 10); assert.match((await entriesFor(cap)).find((e) => e.type === "not_eligible").explanation, /used up/);
  const [b1] = await entriesFor(bulk); assert.equal(b1.amount, 199); assert.equal(b1.months, 10); assert.equal(b1.currency, "EUR");
  const [g1] = await entriesFor(gb); assert.equal(g1.amount, 104.85); assert.equal(g1.rate, 0.15);
  assert.equal(await sum(move), 45000); const y = (await entriesFor(move)).find((e) => e.billing === "annual"); assert.equal(y.amount, 33000); assert.equal(y.monthlyOffset, 12000); assert.match(y.explanation, /less PKR 12000/);
  assert.equal(await sum(early), 45000);
  await pay(down, 1000, { billingCycle: "yearly", at: new Date(now - 40 * DAY) }); await pay(down, 1000, { billingCycle: "yearly", at: new Date(now - 2 * DAY) }); await C.syncCommissions();
  assert.equal(await sum(down), 1198.5, "a small yearly payment never takes back or repeats commission");
  // the last month is refunded after the yearly payment: still 45,000
  await refund(m[3], 1); await C.syncCommissions(); await C.syncCommissions();
  assert.equal(await sum(move), 45000); assert.equal((await entriesFor(move)).filter((e) => e.type === "reversal").length, 1);
});

test("minimum payout in other currencies: under the equivalent of USD 50 carries forward", async () => {
  const f = await C.affiliateMinimum("PKR"); assert.ok(f > 5000 && f < 50000, `PKR ${f}`); assert.equal(await C.affiliateMinimum("USD"), 50);
  const s = await signup(`Euro ${RUN}`, `euro-${RUN}@euroco.test`, { cookieCode: codeB, cycle: "monthly", currency: "EUR" });
  await backdate(s.orgId, 60); await pay(s.orgId, 199, { billingCycle: "monthly", currency: "EUR", at: new Date(Date.now() - 40 * DAY) }); await C.syncCommissions();
  await assert.rejects(C.prepareBatch(mgr, { payee: { kind: "partner", partnerId: String(pb._id) }, currency: "EUR" }), /minimum payout of USD 50 \(about EUR/);
});

test("minimum payout: an affiliate USD balance under $50 carries forward", async () => {
  const s = await signup(`Tiny ${RUN}`, `tiny-${RUN}@tinyco.test`, { cookieCode: codeB });
  await backdate(s.orgId, 60); await pay(s.orgId, 100, { at: new Date(Date.now() - 40 * DAY) }); // 15% = 15 USD
  await C.syncCommissions();
  await assert.rejects(C.prepareBatch(mgr, { payee: { kind: "partner", partnerId: String(pb._id) }, currency: "USD" }), /minimum payout/);
});

test("Ops Lead 5% is not paid on affiliate customers, still paid on others", async () => {
  await S.savePolicy(mgr, { opsLead: { email: ops, rate: 0.05, startDate: new Date(Date.now() - 400 * DAY).toISOString().slice(0, 10) } });
  const d = await db(); const direct = new ObjectId(); customers.push(direct);
  await d.collection("orgs").insertOne({ _id: direct, name: `Direct ${RUN}` });
  await d.collection("org_subscriptions").insertOne({ orgId: direct, licenseId: `L-${RUN}-direct`, planId: "business", billingCycle: "yearly", currency: "USD" });
  await pay(direct, 1990); await C.syncCommissions();
  const opsEntries = await d.collection("calendar_records").find({ orgId: HOME, kind: "sp_ledger", earner: "ops" }).toArray();
  assert.ok(opsEntries.some((e) => String(e.customerOrgId) === String(direct)), "direct sale pays the Ops Lead");
  for (const o of [cAnnual, cEnt, cPk]) assert.ok(!opsEntries.some((e) => String(e.customerOrgId) === String(o)), "affiliate sale does not");
});

test("suspension: blocks new referrals and the link, keeps earned commission", async () => {
  const before = (await entriesFor(cEnt)).length;
  await A.reviewAffiliate(mgr, String(pb._id), { decision: "suspend", reason: "Misleading ads" });
  assert.equal(await A.resolveCode(codeB), null);
  await assert.rejects(S.partnerFromRequest(await sessionReq(affB), { type: "affiliate" }), /not active/);
  await C.syncCommissions(); assert.equal((await entriesFor(cEnt)).length, before);
  const s = await signup(`AfterSuspend ${RUN}`, `as-${RUN}@asco.test`, { cookieCode: codeB }); assert.equal(s.r.attributed, false);
  await A.reviewAffiliate(mgr, String(pb._id), { decision: "reinstate" }); assert.ok(await A.resolveCode(codeB));
});

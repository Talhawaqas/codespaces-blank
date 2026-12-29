// src/lib/salesPortal/affiliate.js -- Inaya Global Affiliate & Partner Program (SOW 16 Dec 2026), Phase 1.
//
// Affiliates are sales-partner records (kind sp_partner) with type "affiliate". They reuse the Account Manager
// portal's identity (magic-link session, no company membership), lead protection, review queue, commission ledger,
// payout batches and audit log. Nothing here adds a collection: every record lives in calendar_records (kind sp_*).
//
// Lifecycle: applied -> approved (code issued, may sign in) -> active (accepted the versioned terms) -> suspended /
// offboarded; or applied -> rejected. Only active affiliates collect referrals.
// Attribution: a referral link (/r/CODE, stored in a first-party cookie for 90 days) or a typed code at signup, or a
// business the affiliate registered by hand that later signs up with a matching email/domain. Every claim is checked on
// the server; anything doubtful (self-referral, an existing customer, another partner's protected lead, Inaya's own
// pipeline, two different codes) goes to the review queue and is never credited automatically.
// Commission: the ledger (commission.js) pays affiliates on money actually collected, after a 30-day hold: yearly plans once,
// on the first annual payment; monthly plans on the first 10 paid months (founder decision 30 Dec 2026, all currencies). A
// customer who moves from monthly to yearly earns the yearly commission less the monthly commission already earned.
import { getOrgCollections, normalizeEmail, isValidEmail } from "../orgs.js";
import { nowIso } from "../commerce/store.js";
import { col, K, scope, fail, need, oid, sid, t, audit, dupKeys, protection, currentPolicy, leadView, partnerView, FREE_MAIL, partnerById, DAY } from "./core.js";

import { AFFILIATE_TERMS_VERSION } from "./affiliateTerms.js";
export { AFFILIATE_TERMS_VERSION };
export const REF_COOKIE = "inaya_ref";
export const REF_DAYS = 90;
export const HOLD_DAYS = 30;
// Elite is stored as the enterprise plan plus its `elite` part, so it earns the enterprise rate (founder decision 27 Dec 2026).
// Business ERP is stored as the business plan plus a part, so it earns the business rate.
export const AFFILIATE_RATES = { business: 0.15, enterprise: 0.2 };
export const AFFILIATE_MONTHLY_RATES = { business: 0.1, enterprise: 0.15 };
export const AFFILIATE_MONTHS = 10;
export const MIN_PAYOUT = { USD: 50 }; // other currencies: the equivalent at the day's rate (commission.js prepareBatch)
/** Off-switch (rollback): when off, applications, new referrals and link clicks stop; existing records and money stay. */
export const affiliateOn = () => String(process.env.AFFILIATE_PROGRAM || "").toLowerCase() === "on";
const isAff = (p) => p?.type === "affiliate";
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://www.inayanetwork.com").replace(/\/$/, "");
export const normCode = (v) => { const s = String(v || "").trim().toUpperCase(); return /^[A-Z0-9]{4,12}$/.test(s) ? s : null; };
const emailDomain = (e) => String(e || "").split("@")[1] || "";

let indexed = false;
async function acol() {
  const c = await col();
  if (!indexed) { await c.createIndex({ orgId: 1, kind: 1, code: 1 }, { unique: true, name: "sp_affiliate_code", partialFilterExpression: { kind: K.partner, code: { $type: "string" } } }).catch((e) => console.error("affiliate index:", e.message)); indexed = true; }
  return c;
}

// ---------------------------------------------------------------- public application
const KINDS = ["individual", "company"];
export async function apply(input) {
  if (!affiliateOn()) fail(403, "Applications are not open yet.", "PROGRAM_OFF");
  const email = normalizeEmail(input.email || "");
  const a = { kind: KINDS.includes(input.kind) ? input.kind : "individual", name: t(input.name, 120), businessName: t(input.businessName, 160), country: t(input.country, 60), website: /^https?:\/\//i.test(String(input.website || "")) ? t(input.website, 200) : (t(input.website, 200) ? `https://${t(input.website, 200)}` : ""), experience: t(input.experience, 1500), markets: t(input.markets, 300), strategy: t(input.strategy, 1500) };
  if (!a.name || !email || !a.country) fail(400, "Name, email and country are required.", "REQUIRED");
  if (!isValidEmail(email)) fail(400, "Enter a valid email address.", "BAD_EMAIL");
  if (a.kind === "company" && !a.businessName) fail(400, "Enter the company name.", "REQUIRED");
  if (!a.strategy) fail(400, "Tell us how you plan to refer businesses.", "REQUIRED");
  if (input.agree18 !== true) fail(400, "Please confirm you are at least 18 and agree to be contacted about your application.", "CONSENT");
  const c = await acol();
  const existing = await c.findOne({ ...scope(), kind: K.partner, email });
  // The same answer whatever the existing record is, so the form can't be used to discover who is a partner.
  if (existing) return { ok: true, message: "Thank you. If this email can apply, we'll review the application and email you." };
  const doc = { ...scope(), kind: K.partner, type: "affiliate", email, name: a.name, country: a.country, status: "applied", application: { ...a, appliedAt: nowIso() }, createdAt: nowIso() };
  const r = await c.insertOne(doc); await audit(email, "AFFILIATE_APPLIED", r.insertedId, { country: a.country, kind: a.kind });
  try { const { sendAffiliateEmail } = await import("./mail.js"); await sendAffiliateEmail("received", { to: email, name: a.name }); } catch (e) { console.error("affiliate email:", e.message); }
  return { ok: true, message: "Thank you. If this email can apply, we'll review the application and email you." };
}

// ---------------------------------------------------------------- management
export const applicationView = (p) => ({ ...partnerView(p, true), type: "affiliate", code: p.code || null, application: p.application || null, review: p.review || null, clicks: p.clicks || 0 });
export async function listAffiliates(ctx) { need(ctx, "manager"); const c = await col(); return (await c.find({ ...scope(), kind: K.partner, type: "affiliate" }).sort({ createdAt: -1 }).limit(2000).toArray()).map(applicationView); }

async function newCode(c) {
  const { randomInt } = await import("node:crypto");
  for (let i = 0; i < 20; i++) { const code = Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join(""); if (!(await c.findOne({ ...scope(), kind: K.partner, code }))) return code; }
  fail(500, "Could not issue a referral code. Try again.", "CODE");
}

/** approve | reject (applications); suspend | reinstate | offboard (affiliates). Every decision needs a reason except approve. */
export async function reviewAffiliate(ctx, id, { decision, reason }) {
  need(ctx, "manager"); const p = await partnerById(id); if (!isAff(p)) fail(404, "Affiliate not found.", "NOT_FOUND");
  const c = await acol(); const why = t(reason, 500); const set = { updatedAt: nowIso(), updatedBy: ctx.email };
  if (decision === "approve") {
    if (p.status !== "applied") fail(409, `A ${p.status} application can't be approved.`, "BAD_STATE");
    Object.assign(set, { status: "approved", code: await newCode(c), review: { decision, by: ctx.email, at: nowIso(), reason: why || null } });
  } else if (decision === "reject") {
    if (p.status !== "applied") fail(409, `A ${p.status} application can't be rejected.`, "BAD_STATE");
    if (!why) fail(400, "Give a reason.", "REASON"); Object.assign(set, { status: "rejected", review: { decision, by: ctx.email, at: nowIso(), reason: why } });
  } else if (decision === "suspend") {
    if (!["approved", "active"].includes(p.status)) fail(409, `A ${p.status} affiliate can't be suspended.`, "BAD_STATE");
    if (!why) fail(400, "Give a reason.", "REASON"); Object.assign(set, { status: "suspended", suspendedAt: nowIso(), suspendReason: why, statusBeforeSuspend: p.status });
  } else if (decision === "reinstate") {
    if (p.status !== "suspended") fail(409, "Only a suspended affiliate can be reinstated.", "BAD_STATE");
    Object.assign(set, { status: p.statusBeforeSuspend || (p.agreement ? "active" : "approved"), reinstatedAt: nowIso(), reinstatedBy: ctx.email });
  } else if (decision === "offboard") {
    if (!why) fail(400, "Give a reason.", "REASON");
    if (["applied", "rejected", "offboarded"].includes(p.status)) fail(409, `A ${p.status} affiliate can't be offboarded.`, "BAD_STATE");
    Object.assign(set, { status: "offboarded", termination: { type: "without_cause", endDate: nowIso(), reason: why, recordedBy: ctx.email, recordedAt: nowIso() } });
  } else fail(400, "Unknown decision.", "BAD_ACTION");
  await c.updateOne({ _id: p._id }, { $set: set });
  if (["suspend", "offboard"].includes(decision)) { const { sessions } = await getOrgCollections(); await sessions.deleteMany({ email: p.email }); }
  await audit(ctx.email, `AFFILIATE_${decision.toUpperCase()}`, p._id, { reason: why || null });
  if (["approve", "reject"].includes(decision)) { try { const { sendAffiliateEmail } = await import("./mail.js"); await sendAffiliateEmail(decision === "approve" ? "approved" : "rejected", { to: p.email, name: p.name }); } catch (e) { console.error("affiliate email:", e.message); } }
  return applicationView({ ...p, ...set });
}

// ---------------------------------------------------------------- the affiliate
export async function isSignInAffiliate(email) {
  const c = await col(); const p = await c.findOne({ ...scope(), kind: K.partner, type: "affiliate", email: normalizeEmail(email) });
  return !!p && ["approved", "active"].includes(p.status);
}
export async function acceptTerms(p, { version, accept }) {
  if (!isAff(p)) fail(403, "Not an affiliate.", "NOT_AFFILIATE");
  if (accept !== true || version !== AFFILIATE_TERMS_VERSION) fail(400, "Please read and accept the current Affiliate Terms.", "TERMS");
  if (p.status === "active" && p.agreement?.version === AFFILIATE_TERMS_VERSION) return { ok: true };
  if (!["approved", "active"].includes(p.status)) fail(409, "Your affiliate account is not open.", "BAD_STATE");
  const c = await col(); const set = { status: "active", activatedAt: p.activatedAt || nowIso(), agreement: { version: AFFILIATE_TERMS_VERSION, acceptedAt: nowIso(), method: "click-through" } };
  await c.updateOne({ _id: p._id }, { $set: set }); await audit(p.email, "AFFILIATE_TERMS_ACCEPTED", p._id, { version: AFFILIATE_TERMS_VERSION }); return { ok: true };
}
/** Referrals as the affiliate sees them: company name and status only (SOW §6: minimal prospect information). */
const referralView = (l, policy) => { const pr = protection(l, policy); return { id: sid(l._id), company: l.company, country: l.country || null, source: l.source === "referral_link" ? "Link or code" : "Registered by you", status: l.status === "duplicate_review" ? "under_review" : l.status, submittedAt: l.submittedAt, protectedUntil: pr.protectedUntil, protectionActive: pr.active }; };
const commissionView = (e) => ({ id: sid(e._id), customer: e.customerName, package: e.package, billing: e.billing, eligibleAmount: e.eligibleAmount, rate: e.rate, amount: e.amount, currency: e.currency, type: e.type, status: e.status === "earned" && e.holdUntil && Date.parse(e.holdUntil) > Date.now() ? "pending_hold" : e.status === "earned" ? "eligible" : e.status, holdUntil: e.holdUntil || null, earnedAt: e.earnedAt, expectedPayDate: e.expectedPayDate || null, explanation: e.explanation || null });

export async function dashboard(p) {
  const { syncCommissions } = await import("./commission.js"); await syncCommissions().catch((e) => console.error("affiliate sync:", e.message));
  const c = await col(); const policy = await currentPolicy();
  const [leads, entries, payouts, materials, support] = await Promise.all([
    c.find({ ...scope(), kind: K.lead, partnerId: p._id }).sort({ submittedAt: -1 }).limit(1000).toArray(),
    c.find({ ...scope(), kind: K.ledger, partnerId: p._id }).sort({ earnedAt: -1 }).limit(1000).toArray(),
    c.find({ ...scope(), kind: K.payout, partnerId: p._id, status: "paid" }).sort({ paidAt: -1 }).limit(200).toArray(),
    (await import("./core.js")).listMaterials({ audience: "affiliate" }),
    (await import("./core.js")).mySupport(p),
  ]);
  const comms = entries.map(commissionView); const sum = (st) => { const o = {}; for (const e of comms.filter((x) => x.status === st)) o[e.currency] = Math.round(((o[e.currency] || 0) + e.amount) * 100) / 100; return o; };
  return {
    affiliate: { name: p.name, email: p.email, status: p.status, code: p.code || null, link: p.code ? `${site()}/r/${p.code}` : null, clicks: p.clicks || 0, agreement: p.agreement || null, country: p.country || null },
    termsVersion: AFFILIATE_TERMS_VERSION, needsTerms: p.agreement?.version !== AFFILIATE_TERMS_VERSION,
    rules: { rates: AFFILIATE_RATES, monthlyRates: AFFILIATE_MONTHLY_RATES, months: AFFILIATE_MONTHS, holdDays: HOLD_DAYS, protectionDays: policy.protectionDays || 90, refundWindowDays: policy.refundWindowDays || 90, minPayout: MIN_PAYOUT, cookieDays: REF_DAYS },
    referrals: leads.map((l) => referralView(l, policy)), commissions: comms,
    totals: { pendingHold: sum("pending_hold"), eligible: sum("eligible"), approved: sum("approved"), paid: sum("paid") },
    payouts: payouts.map((b) => ({ id: sid(b._id), amount: b.amount, currency: b.currency, paidAt: b.paidAt, reference: b.reference || null })),
    materials, support,
  };
}

/** Manual introduction: the affiliate registers a business they referred (reuses lead registration, protection and review). */
export async function registerReferral(p, input) {
  if (!affiliateOn()) fail(403, "The affiliate program is paused. Existing commission is not affected.", "PROGRAM_OFF");
  if (!isAff(p) || p.status !== "active") fail(403, "Accept the Affiliate Terms before registering referrals.", "NOT_ACTIVE");
  const em = normalizeEmail(input.contactEmail || ""); const dom = emailDomain(em);
  if (em && (em === p.email || (dom && !FREE_MAIL.has(dom) && dom === emailDomain(p.email)))) fail(400, "You can't refer your own business.", "SELF_REFERRAL");
  const { registerLead } = await import("./core.js");
  const r = await registerLead(p, { ...input, source: "affiliate_manual" });
  return { referral: { id: r.lead.id, company: r.lead.company, country: r.lead.country, source: "Registered by you", status: r.lead.status === "duplicate_review" ? "under_review" : r.lead.status, submittedAt: r.lead.submittedAt, protectedUntil: r.lead.protectedUntil, protectionActive: r.lead.active }, notice: r.notice };
}

// ---------------------------------------------------------------- link clicks + attribution at signup
export async function resolveCode(code) {
  const k = normCode(code); if (!k) return null;
  const c = await col(); const p = await c.findOne({ ...scope(), kind: K.partner, type: "affiliate", code: k });
  return p && p.status === "active" ? p : null;
}
export async function recordClick(code) { const p = await resolveCode(code); if (!p) return null; const c = await col(); await c.updateOne({ _id: p._id }, { $inc: { clicks: 1 }, $set: { lastClickAt: nowIso() } }); return p; }
/** Cookie value "CODE.issuedMs"; null if missing, malformed or older than REF_DAYS. */
export function parseRefCookie(v) { const m = /^([A-Z0-9]{4,12})\.(\d{10,14})$/.exec(String(v || "")); if (!m) return null; const at = Number(m[2]); if (!(at <= Date.now() && Date.now() - at <= REF_DAYS * DAY)) return null; return { code: m[1], at }; }

/**
 * Called once when a NEW company is created. Never throws (signup must not fail because of a referral).
 * Returns { attributed, review, reason } for logging/tests.
 */
export async function attachAtSignup({ orgId, orgName, ownerEmail, cookieCode, typedCode, lateClaim = false }) {
  try {
    if (!affiliateOn()) return { attributed: false, reason: "program_off" };
    const email = normalizeEmail(ownerEmail || ""); const c = await col(); const policy = await currentPolicy(); const { orgMembers, db } = await getOrgCollections();
    const keys = dupKeys({ company: orgName, email });
    const fromCookie = cookieCode ? await resolveCode(cookieCode) : null; const fromTyped = typedCode ? await resolveCode(typedCode) : null;
    let aff = fromCookie || fromTyped; let source = fromCookie ? "link" : fromTyped ? "code" : null; let reason = null;
    if (fromCookie && fromTyped && String(fromCookie._id) !== String(fromTyped._id)) reason = "two_codes";
    let ownLead = null;
    if (!aff && lateClaim) return { attributed: false, reason: "unknown_code" };
    if (!aff) {
      // Cross-device fallback: a business the affiliate registered by hand, matched on the owner's email or company domain.
      const cand = await c.find({ ...scope(), kind: K.lead, dupKeys: { $in: keys.filter((k) => !k.startsWith("n:")) }, status: "approved" }).toArray();
      for (const l of cand) { const p = await c.findOne({ ...scope(), kind: K.partner, _id: l.partnerId }); if (isAff(p) && p.status === "active" && protection(l, policy).active) { aff = p; ownLead = l; source = "registered"; break; } }
      if (!aff) return { attributed: false, reason: "no_referral" };
    }
    // Checks (any hit -> review queue, never automatic credit).
    const ad = emailDomain(aff.email);
    if (!reason && (email === aff.email || (ad && !FREE_MAIL.has(ad) && ad === emailDomain(email)))) reason = "self_referral";
    if (!reason && (await orgMembers.findOne({ email, orgId: { $ne: oid(String(orgId)) }, status: "active" }))) reason = "existing_customer";
    if (!reason && !ownLead) {
      const others = await c.find({ ...scope(), kind: K.lead, dupKeys: { $in: keys }, status: { $nin: ["rejected", "closed_lost", "expired"] }, partnerId: { $ne: aff._id } }).toArray();
      if (others.some((o) => o.status !== "approved" || protection(o, policy).active)) reason = "another_partner";
    }
    if (!reason) { const d = emailDomain(email); const inaya = await db.collection("sales_leads").findOne({ $or: [{ email }, ...(d && !FREE_MAIL.has(d) ? [{ email: { $regex: "@" + d.replace(/\./g, "\\.") + "$", $options: "i" } }] : [])] }); if (inaya) reason = "inaya_contact"; }
    // A code added after signup (e.g. the customer clicked the link on another device) is never credited automatically.
    if (!reason && lateClaim) reason = "added_after_signup";
    const org = { orgId: oid(String(orgId)), name: orgName };
    let lead = ownLead;
    if (!lead) {
      const doc = { ...scope(), kind: K.lead, partnerId: aff._id, company: t(orgName, 160), contactEmail: email, country: "", source: "referral_link", referral: { source, at: nowIso() }, dupKeys: keys, status: reason ? "duplicate_review" : "approved", dupReason: reason, submittedAt: nowIso(), approvedAt: reason ? null : nowIso(), customerOrg: org, ownerHistory: [{ partnerId: aff._id, at: nowIso(), by: "system:referral", reason: `referral ${source}` }] };
      const r = await c.insertOne(doc); lead = { ...doc, _id: r.insertedId };
    } else if (reason) await c.updateOne({ _id: lead._id }, { $set: { status: "duplicate_review", dupReason: reason, customerOrg: org } });
    else await c.updateOne({ _id: lead._id }, { $set: { customerOrg: org } });
    await audit("system:referral", reason ? "AFFILIATE_ATTRIBUTION_REVIEW" : "AFFILIATE_ATTRIBUTED", lead._id, { orgId: String(orgId), source, reason });
    if (reason) return { attributed: false, review: true, reason, leadId: String(lead._id) };
    await linkAffiliateCustomer(lead, aff, org, "system:referral");
    return { attributed: true, leadId: String(lead._id), source };
  } catch (e) { console.error("affiliate attach:", e.message); return { attributed: false, reason: "error" }; }
}

export const LATE_CLAIM_DAYS = 30;
/**
 * A company that signed up without the link (another device or browser) adds the affiliate's code later, when it
 * requests a package. Allowed within LATE_CLAIM_DAYS of signup, once, and only if the company isn't already attributed
 * to any partner. Always goes to the review queue. Never throws (the package request must not fail because of it).
 */
export async function claimAfterSignup({ orgId, code, now = Date.now() }) {
  try {
    if (!affiliateOn()) return { claimed: false, reason: "program_off" };
    const cc = normCode(code); if (!cc) return { claimed: false, reason: "bad_code" };
    const { orgs, orgMembers } = await getOrgCollections(); const id = oid(String(orgId));
    const org = await orgs.findOne({ _id: id }, { projection: { name: 1, createdAt: 1 } }); if (!org) return { claimed: false, reason: "no_org" };
    const created = (org.createdAt && Date.parse(org.createdAt)) || id.getTimestamp().getTime();
    if (now - created > LATE_CLAIM_DAYS * DAY) return { claimed: false, reason: "too_late" };
    const c = await col();
    if (await c.findOne({ ...scope(), kind: K.opp, "customer.orgId": id })) return { claimed: false, reason: "already_attributed" };
    if (await c.findOne({ ...scope(), kind: K.lead, "customerOrg.orgId": id, status: { $nin: ["rejected"] } })) return { claimed: false, reason: "already_claimed" };
    const owner = await orgMembers.findOne({ orgId: id, role: "owner" }, { projection: { email: 1 } });
    const r = await attachAtSignup({ orgId: id, orgName: org.name, ownerEmail: owner?.email || "", cookieCode: null, typedCode: cc, lateClaim: true });
    return { claimed: !!r.review, reason: r.reason || null };
  } catch (e) { console.error("affiliate late claim:", e.message); return { claimed: false, reason: "error" }; }
}

async function linkAffiliateCustomer(lead, aff, org, by) {
  const c = await col();
  if (await c.findOne({ ...scope(), kind: K.opp, "customer.orgId": org.orgId })) fail(409, "This customer is already attributed.", "ATTRIBUTED");
  const doc = { ...scope(), kind: K.opp, affiliate: true, partnerId: aff._id, leadId: lead._id, name: lead.company, stage: "won", wonAt: nowIso(), referredAt: lead.submittedAt, customer: { orgId: org.orgId, name: org.name, linkedAt: nowIso(), linkedBy: by }, stageHistory: [{ stage: "won", at: nowIso(), by }], createdAt: nowIso() };
  try { await c.insertOne(doc); } catch (e) { if (e.code === 11000) fail(409, "This customer is already attributed.", "ATTRIBUTED"); throw e; }
  await c.updateOne({ _id: lead._id }, { $set: { status: "converted", ...(lead.approvedAt ? {} : { approvedAt: nowIso() }) } });
}

/** Management decides a referral in the review queue: approve (credit the affiliate) or reject. */
export async function decideAttribution(ctx, leadId, { decision, note, customerOrgId }) {
  need(ctx, "manager"); const c = await col(); const why = t(note, 1000); if (!why) fail(400, "Record the reason for this decision.", "REASON");
  const l = await c.findOne({ ...scope(), kind: K.lead, _id: oid(leadId) }); if (!l) fail(404, "Referral not found.", "NOT_FOUND");
  const aff = await c.findOne({ ...scope(), kind: K.partner, _id: l.partnerId }); if (!isAff(aff)) fail(404, "Not an affiliate referral.", "NOT_FOUND");
  if (decision === "reject") { await c.updateOne({ _id: l._id }, { $set: { status: "rejected", reviewNote: why, reviewedBy: ctx.email, reviewedAt: nowIso() } }); await audit(ctx.email, "AFFILIATE_ATTRIBUTION_REJECTED", l._id, { note: why }); return { ok: true }; }
  if (decision !== "approve") fail(400, "Unknown decision.", "BAD_ACTION");
  let org = l.customerOrg;
  if (!org && customerOrgId) { const { orgs } = await getOrgCollections(); const o = await orgs.findOne({ _id: oid(customerOrgId) }, { projection: { name: 1 } }); if (!o) fail(404, "Customer company not found.", "NO_CUSTOMER"); org = { orgId: o._id, name: o.name }; }
  if (!org) { await c.updateOne({ _id: l._id }, { $set: { status: "approved", approvedAt: nowIso(), reviewNote: why, reviewedBy: ctx.email } }); await audit(ctx.email, "AFFILIATE_REFERRAL_APPROVED", l._id, { note: why }); return { ok: true, linked: false }; }
  await c.updateOne({ _id: l._id }, { $set: { reviewNote: why, reviewedBy: ctx.email, reviewedAt: nowIso(), customerOrg: org } });
  await linkAffiliateCustomer({ ...l, approvedAt: l.approvedAt || null }, aff, org, ctx.email);
  await audit(ctx.email, "AFFILIATE_ATTRIBUTION_APPROVED", l._id, { note: why, orgId: String(org.orgId) }); return { ok: true, linked: true };
}
export async function reviewQueue(ctx) {
  need(ctx, "manager"); const c = await col(); const policy = await currentPolicy();
  const affs = new Map((await c.find({ ...scope(), kind: K.partner, type: "affiliate" }, { projection: { name: 1, email: 1 } }).toArray()).map((p) => [String(p._id), p]));
  const leads = await c.find({ ...scope(), kind: K.lead, partnerId: { $in: [...affs.values()].map((p) => p._id) } }).sort({ submittedAt: -1 }).limit(1000).toArray();
  return leads.map((l) => ({ ...leadView(l, policy, true), affiliate: { name: affs.get(String(l.partnerId))?.name, email: affs.get(String(l.partnerId))?.email }, customerOrg: l.customerOrg ? { orgId: sid(l.customerOrg.orgId), name: l.customerOrg.name } : null, referral: l.referral || null }));
}

/** The commission rule for an affiliate payment (used by commission.js syncCommissions). Pure.
 *  monthsUsed / monthlyEarned: paid months and monthly commission (same currency) this customer already earned, net of refunds. */
export function affiliateDecision({ pkg, billing, pay, annualDone, referredAt, monthsUsed = 0, monthlyEarned = 0 }) {
  const no = (why, rate = 0) => ({ type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate, amount: 0, explanation: why });
  const rate = (billing === "annual" ? AFFILIATE_RATES : AFFILIATE_MONTHLY_RATES)[pkg];
  if (!rate) return no(`The ${pkg || "current"} package is not eligible in the affiliate program (Business, Business ERP, Enterprise and Elite only).`);
  if (referredAt && Date.parse(pay.confirmedAt) < Date.parse(referredAt)) return no("Payment was made before the referral.", rate);
  if (annualDone) return no("The yearly commission was already earned; later payments and renewals are not eligible.", rate);
  const r2 = (n) => Math.round(n * 100) / 100; const pct = `${Math.round(rate * 100)}%`;
  const holdUntil = new Date(Date.parse(pay.confirmedAt) + HOLD_DAYS * DAY).toISOString();
  if (billing !== "annual") {
    const periods = pay.periods || 1; const months = Math.max(0, Math.min(periods, AFFILIATE_MONTHS - monthsUsed));
    if (!months) return no(`The ${AFFILIATE_MONTHS} commissionable months for this customer are used up.`, rate);
    const eligible = r2(pay.amount * (months / periods));
    return { type: "earned", status: "earned", months, monthFrom: monthsUsed + 1, eligibleAmount: eligible, rate, amount: r2(eligible * rate), holdUntil, explanation: `${pct} of paid month${months > 1 ? "s" : ""} ${monthsUsed + 1}${months > 1 ? `-${monthsUsed + months}` : ""} of ${AFFILIATE_MONTHS} (${pay.currency} ${eligible}), payable after a ${HOLD_DAYS}-day hold.` };
  }
  const offset = Math.max(0, r2(monthlyEarned)); const amount = Math.max(0, r2(pay.amount * rate - offset));
  return { type: "earned", status: "earned", eligibleAmount: pay.amount, rate, amount, holdUntil, ...(offset ? { monthlyOffset: offset } : {}), explanation: `${pct} of the first annual payment (${pay.currency} ${pay.amount})${offset ? `, less ${pay.currency} ${offset} monthly commission already earned` : ""}, payable after a ${HOLD_DAYS}-day hold.` };
}

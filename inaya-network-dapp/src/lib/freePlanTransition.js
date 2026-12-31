// src/lib/freePlanTransition.js -- Free-plan transition (SOW, 11 Dec 2026): who is still on free access, why, and how
// active they are. Read-only: nothing here changes a company, a license or a payment.
//
// Sources of truth (read, never copied):
//   orgs                -- plan, requiresPlanSelection, noPlanConfirmedAt, planGrandfatheredAt, pilotModulesAt,
//                          billingRegion, ownerEmail, createdAt, transitionExempt (admin-set, see setTransitionExempt)
//   org_subscriptions   -- the License Manager license (licenseId, licenseStatus, deadlines, lastPaymentAt) or, for an
//                          older card checkout, the Stripe subscription status (active / trialing / past_due / ...)
//   billing_requests    -- activation requests (kind absent, status pending/active/declined) and the license ledger
//   org_members         -- people per company;  org_activity -- recorded business actions (the activity signal)
//
// The population is computed at the moment of the call. Nothing is cached and no company count or list is stored.
import { getOrgCollections } from "./orgs.js";
import { connectToDatabase } from "./mongodb.js";
import { effectiveState } from "./licensing/state.js";

export const FREE_ACCESS_ENDS = "2026-12-28"; // last free day: brought forward by the founder on 28 Dec 2026 (was 31 Dec)
export const ACTIVITY_WINDOW_DAYS = { recent: 30, any: 90 };
export const ACTIVE_MIN_ACTIONS_30D = 10;
export const HIGH_TOUCH = { members: 5, actions90d: 500, plans: ["business", "enterprise"] };

// Internal / test accounts: Inaya's own domain and reserved test domains (RFC 2606/6761). Anything else that looks
// internal is NOT guessed: the founder marks it exempt in the admin report (setTransitionExempt), which is audited.
const INTERNAL_DOMAINS = ["inayanetwork.com"];
/** Inaya's own company (sales/ops home company and the support desk company). */
export const inayaOwnCompanyIds = () => [...new Set([process.env.SALES_HOME_ORG_ID || "6a77f7e863e4b60eafb658b3", process.env.INAYA_SUPPORT_ORG_ID].filter(Boolean).map(String))];
const TEST_DOMAIN_RE = /\.(test|example|invalid|localhost)$|^example\.(com|org|net)$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const domainOf = (email) => String(email || "").toLowerCase().split("@")[1] || "";
const ms = (v) => (v ? new Date(v).getTime() : null);

/**
 * Pure. Classifies one company. Returns { category, reasons[] } where category is one of
 *   paid      -- a confirmed paid package is in force (license with a confirmed payment, or a paid card subscription)
 *   lapsed    -- had a paid license that is now suspended/cancelled/expired: License Manager rules apply, not this campaign
 *   internal  -- Inaya's own or a test-domain account
 *   exempt    -- marked exempt by an admin, or kept active by an admin override without a payment
 *   review    -- needs a person: payment in progress, unreconciled request, past-due card, missing/invalid contact
 *   eligible  -- free / trial / no package, subject to the 31 Dec 2026 end of free access
 */
export function classifyCompany({ org, sub = null, pendingRequests = 0 }, now = new Date()) {
  const reasons = [];
  const email = String(org?.ownerEmail || "").trim().toLowerCase();
  const dom = domainOf(email);
  if (INTERNAL_DOMAINS.includes(dom) || TEST_DOMAIN_RE.test(dom)) return { category: "internal", reasons: ["internal_or_test_domain"] };
  // Inaya's own company runs /ops, /sales and the support desk; restricting it would lock Inaya's staff out (16 Dec 2026).
  if (org?._id && inayaOwnCompanyIds().includes(String(org._id))) return { category: "internal", reasons: ["inaya_own_company"] };
  // Sales demo copies (src/lib/demoCompany.js) are Inaya's own presentation workspaces, never a customer (28 Dec 2026).
  if (org?.demoPresenter) return { category: "internal", reasons: ["demo_company"] };
  // An exemption is permanent, or an extension that ends on `until` (founder, 16 Dec 2026: extensions case by case,
  // no fixed limit). Once it ends the company is classified as if it had never been exempt.
  const ex = org?.transitionExempt;
  if (ex?.at && (!ex.until || now < new Date(ex.until))) return { category: "exempt", reasons: [ex.until ? "admin_extension" : "admin_exempt"] };
  if (ex?.until) reasons.push("extension_ended");

  if (sub?.licenseId) {
    const eff = effectiveState(sub, now);
    if (["active", "grace_period"].includes(eff.state) && sub.lastPaymentAt) return { category: "paid", reasons: [`license_${eff.state}`] };
    if (eff.state === "admin_override") return sub.lastPaymentAt ? { category: "paid", reasons: ["license_admin_override"] } : { category: "exempt", reasons: ["admin_override_without_payment"] };
    if (["suspended", "cancelled", "expired"].includes(eff.state) && sub.lastPaymentAt) return { category: "lapsed", reasons: [`license_${eff.state}`] };
    if (eff.state === "pending_activation") reasons.push("license_awaiting_first_payment");
  } else if (sub?.status) {
    if (sub.status === "active") return { category: "paid", reasons: ["card_subscription_active"] };
    if (sub.status === "past_due") reasons.push("card_subscription_past_due");
    if (sub.status === "trialing") reasons.push("card_trial");
  }
  if (pendingRequests > 0) reasons.push("activation_request_pending");
  if (!email) reasons.push("missing_contact_email");
  else if (!EMAIL_RE.test(email)) reasons.push("invalid_contact_email");

  const needsPerson = reasons.some((r) => ["license_awaiting_first_payment", "card_subscription_past_due", "activation_request_pending", "missing_contact_email", "invalid_contact_email"].includes(r));
  if (!org?.plan) reasons.push(org?.noPlanConfirmedAt ? "continued_without_package" : org?.requiresPlanSelection ? "package_not_chosen" : "legacy_no_package");
  else if (!reasons.includes("card_trial")) reasons.push("package_chosen_not_paid");
  return { category: needsPerson ? "review" : "eligible", reasons };
}

/**
 * Pure. The label Admin shows for a company without a package (wording approved by the founder, 31 Dec 2026). It follows
 * the same rule as the lock (freeAccessEnded in licensing/gate.js), so "locked" is only said when the company is locked.
 */
export function noPackageLabel({ org, sub = null, pendingRequests = 0 }, now = new Date()) {
  const { category, reasons } = classifyCompany({ org, sub, pendingRequests }, now);
  if (org?.demoPresenter || domainOf(org?.ownerEmail) === "inaya-demo.test") return "Demo company";
  if (["internal", "exempt"].includes(category)) return "Own or exempt company";
  const open = reasons.includes("activation_request_pending") || reasons.includes("card_trial");
  if (!["eligible", "review"].includes(category) || open) return "No Plan Selected";
  return org?.requiresPlanSelection ? "Signed up, not paid (locked)" : "Old company, not paid (locked)";
}

/**
 * Pure. Activity segment for a company that is eligible or in review. Thresholds are the exported constants above, so
 * the report states exactly why a company is in a segment. `actions30d` / `actions90d` count recorded business actions
 * (org_activity); sign-ins and page views are deliberately not counted.
 */
export function segmentOf({ category, members = 0, actions30d = 0, actions90d = 0, plan = null }) {
  if (category === "review") return { segment: "needs_review", reason: "see category reasons" };
  if (members >= HIGH_TOUCH.members) return { segment: "high_touch", reason: `${members} people (${HIGH_TOUCH.members}+)` };
  if (actions90d >= HIGH_TOUCH.actions90d) return { segment: "high_touch", reason: `${actions90d} actions in 90 days (${HIGH_TOUCH.actions90d}+)` };
  if (HIGH_TOUCH.plans.includes(plan)) return { segment: "high_touch", reason: `chose ${plan}` };
  if (actions30d >= ACTIVE_MIN_ACTIONS_30D) return { segment: "active", reason: `${actions30d} actions in 30 days (${ACTIVE_MIN_ACTIONS_30D}+)` };
  if (actions90d > 0) return { segment: "occasional", reason: `${actions90d} actions in 90 days` };
  return { segment: "not_activated", reason: "no recorded business actions in 90 days" };
}

/**
 * Builds the company-level report from the live database. `since` (ISO date, optional) flags companies created after
 * an earlier count. `orgIds` (optional) limits the scan, for tests only. Read-only.
 */
export const CAMPAIGN_START = "2026-12-13";
const firstNoticeAt = (r) => Object.values(r.notices || {}).map((n) => n?.sentAt).filter(Boolean).sort()[0] || null;
export function funnelOf(rows) {
  const noticed = rows.filter((r) => firstNoticeAt(r));
  const paidSince = (r) => r.category === "paid" && r.paidAt && ms(r.paidAt) >= ms(CAMPAIGN_START);
  return {
    noticed: noticed.length,
    convertedSinceStart: rows.filter(paidSince).length,
    packageSelections: rows.filter((r) => r.packageRequested).length,
    pendingActivations: rows.filter((r) => r.pendingAdminAction).length,
    // Denominator: companies that were subject to the transition at any point = still unpaid + converted since the start.
    conversionRate: (() => { const conv = rows.filter(paidSince).length, den = conv + rows.filter((r) => ["eligible", "review"].includes(r.category)).length; return den ? Math.round((conv / den) * 1000) / 10 : null; })(),
    conversionRateDenominator: "converted since 13 Dec + companies still eligible or in review",
    nonConversionReasons: rows.reduce((m, r) => { if (r.nonConversionReason?.reason) m[r.nonConversionReason.reason] = (m[r.nonConversionReason.reason] || 0) + 1; return m; }, {}),
    convertedAfterNotice: noticed.filter((r) => paidSince(r) && ms(r.paidAt) >= ms(firstNoticeAt(r))).length,
    stillUnpaid: rows.filter((r) => ["eligible", "review"].includes(r.category)).length,
  };
}

export async function buildTransitionReport({ now = new Date(), since = null, orgIds = null } = {}) {
  const { orgs, orgMembers, orgActivity } = await getOrgCollections();
  const { db } = await connectToDatabase();
  const q = orgIds ? { _id: { $in: orgIds } } : {};
  const all = await orgs.find(q, { projection: { name: 1, ownerEmail: 1, plan: 1, requiresPlanSelection: 1, noPlanConfirmedAt: 1, planGrandfatheredAt: 1, pilotModulesAt: 1, billingRegion: 1, createdAt: 1, transitionExempt: 1, freePlanTransition: 1 } }).toArray();
  const ids = all.map((o) => o._id);
  const [subs, pend, members, act30, act90] = await Promise.all([
    db.collection("org_subscriptions").find({ orgId: { $in: ids } }).toArray(),
    db.collection("billing_requests").aggregate([{ $match: { orgId: { $in: ids }, kind: { $exists: false }, status: { $in: ["pending", "activating"] } } }, { $sort: { requestedAt: -1 } }, { $group: { _id: "$orgId", n: { $sum: 1 }, planId: { $first: "$planId" }, currency: { $first: "$currency" }, paymentMethod: { $first: "$paymentMethod" }, requestedAt: { $first: "$requestedAt" }, status: { $first: "$status" } } }]).toArray(),
    orgMembers.aggregate([{ $match: { orgId: { $in: ids } } }, { $group: { _id: "$orgId", n: { $sum: 1 } } }]).toArray(),
    orgActivity.aggregate([{ $match: { orgId: { $in: ids }, timestamp: { $gte: new Date(now - ACTIVITY_WINDOW_DAYS.recent * 864e5).toISOString() } } }, { $group: { _id: "$orgId", n: { $sum: 1 } } }]).toArray(),
    orgActivity.aggregate([{ $match: { orgId: { $in: ids }, timestamp: { $gte: new Date(now - ACTIVITY_WINDOW_DAYS.any * 864e5).toISOString() } } }, { $group: { _id: "$orgId", n: { $sum: 1 }, last: { $max: "$timestamp" } } }]).toArray(),
  ]);
  const by = (rows) => new Map(rows.map((r) => [String(r._id ?? r.orgId), r]));
  const subM = new Map(subs.map((s) => [String(s.orgId), s])), pendM = by(pend), memM = by(members), a30 = by(act30), a90 = by(act90);
  const lastAll = await orgActivity.aggregate([{ $match: { orgId: { $in: ids } } }, { $group: { _id: "$orgId", last: { $max: "$timestamp" } } }]).toArray();
  const lastM = by(lastAll);

  const emailCount = new Map();
  for (const o of all) { const e = String(o.ownerEmail || "").trim().toLowerCase(); if (e) emailCount.set(e, (emailCount.get(e) || 0) + 1); }

  const rows = all.map((org) => {
    const id = String(org._id);
    const { category, reasons } = classifyCompany({ org, sub: subM.get(id) || null, pendingRequests: pendM.get(id)?.n || 0 }, now);
    const m = memM.get(id)?.n || 0, n30 = a30.get(id)?.n || 0, n90 = a90.get(id)?.n || 0;
    const email = String(org.ownerEmail || "").trim().toLowerCase();
    const dup = email && emailCount.get(email) > 1;
    const seg = ["eligible", "review"].includes(category) ? segmentOf({ category, members: m, actions30d: n30, actions90d: n90, plan: org.plan || null }) : null;
    return {
      orgId: id, name: org.name || "", contactEmail: email || null, exemptUntil: org.transitionExempt?.until || null, category, reasons: dup ? [...reasons, "shared_contact_email"] : reasons,
      segment: seg?.segment || null, segmentReason: seg?.reason || null, members: m, actions30d: n30, actions90d: n90,
      lastActivityAt: lastM.get(id)?.last || null, plan: org.plan || null, billingRegion: org.billingRegion || null,
      createdAt: org.createdAt || null, newSinceLastReview: !!(since && org.createdAt && ms(org.createdAt) > ms(since)),
      notices: org.freePlanTransition?.notices || {},
      paidAt: category === "paid" ? (subM.get(id)?.lastPaymentAt || null) : null,
      // What the company asked for and where it stands (SOW Phase F). A request is a selection, never a conversion.
      packageRequested: pendM.get(id) ? { planId: pendM.get(id).planId || null, currency: pendM.get(id).currency || "PKR", paymentMethod: pendM.get(id).paymentMethod || "bank_transfer", requestedAt: pendM.get(id).requestedAt || null, status: pendM.get(id).status } : null,
      licenseStatus: subM.get(id)?.licenseStatus || subM.get(id)?.status || null, licensePlan: subM.get(id)?.planId || null, licenseCurrency: subM.get(id)?.currency || null,
      pendingAdminAction: pendM.get(id) ? "activate_or_decline_request" : (subM.get(id)?.licenseStatus === "pending_activation" ? "confirm_first_payment" : null),
      nonConversionReason: org.freePlanTransition?.nonConversion || null,
    };
  });
  const count = (k, v) => rows.filter((r) => r[k] === v).length;
  return {
    generatedAt: new Date(now).toISOString(), freeAccessEnds: FREE_ACCESS_ENDS, since,
    rules: { internalDomains: INTERNAL_DOMAINS, activeMinActions30d: ACTIVE_MIN_ACTIONS_30D, highTouch: HIGH_TOUCH, windows: ACTIVITY_WINDOW_DAYS },
    totals: {
      companies: rows.length, eligible: count("category", "eligible"), review: count("category", "review"), paid: count("category", "paid"),
      lapsed: count("category", "lapsed"), internal: count("category", "internal"), exempt: count("category", "exempt"),
      newSinceLastReview: rows.filter((r) => r.newSinceLastReview && ["eligible", "review"].includes(r.category)).length,
      sharedContactEmail: rows.filter((r) => r.reasons.includes("shared_contact_email")).length,
      // Conversion (SOW Phase F): a company counts as converted only with a verified payment and an activated package
      // (category "paid", which needs a confirmed payment or an active card subscription) dated on or after the start.
      funnel: funnelOf(rows),
      bySegment: Object.fromEntries(["active", "occasional", "not_activated", "high_touch", "needs_review"].map((s) => [s, count("segment", s)])),
    },
    rows,
  };
}

/** CSV of the report (formula-injection safe: cells starting with = + - @ are prefixed with '). */
export function reportCsv(report) {
  const cols = ["orgId", "name", "contactEmail", "category", "reasons", "segment", "segmentReason", "members", "actions30d", "actions90d", "lastActivityAt", "plan", "billingRegion", "createdAt", "newSinceLastReview", "requestedPlan", "requestedCurrency", "paymentMethod", "licenseStatus", "paidAt", "pendingAdminAction", "lastNoticeStage", "lastNoticeAt", "suppressed", "nonConversionReason"];
  const flat = (r) => { const sent = Object.entries(r.notices || {}).filter(([k, n]) => /^s\d$/.test(k) && n?.sentAt).sort((a, b) => String(a[1].sentAt).localeCompare(String(b[1].sentAt))).pop();
    return { ...r, requestedPlan: r.packageRequested?.planId, requestedCurrency: r.packageRequested?.currency, paymentMethod: r.packageRequested?.paymentMethod, lastNoticeStage: sent?.[0], lastNoticeAt: sent?.[1].sentAt, suppressed: r.notices?.suppressed ? "yes" : "", nonConversionReason: r.nonConversionReason ? `${r.nonConversionReason.reason}${r.nonConversionReason.note ? `: ${r.nonConversionReason.note}` : ""}` : "" }; };
  const cell = (v) => { let s = Array.isArray(v) ? v.join(" ") : String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [`# generated ${report.generatedAt}`, cols.join(","), ...report.rows.map(flat).map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

/** Pure. The moment an extension ends: the end of the given day (YYYY-MM-DD), Pakistan time. null if not a valid future date. */
export function extensionEnd(day, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) return null;
  const end = new Date(`${day}T23:59:59.999+05:00`);
  return Number.isNaN(end.getTime()) || end <= now ? null : end.toISOString();
}

/**
 * Admin: mark (or clear) a company as exempt from the transition, with a reason. Audited.
 * `until` (YYYY-MM-DD, optional) makes it a time-limited extension: access stays open to the end of that day (PKT).
 */
export async function setTransitionExempt({ orgId, exempt, reason, until = null, actor }) {
  const { orgs } = await getOrgCollections();
  const { toObjectId } = await import("./orgs.js");
  const { logOrgActivity } = await import("./org-activity-log.js");
  const why = String(reason || "").trim().slice(0, 300);
  if (exempt && !why) return { error: "A reason is required.", status: 400 };
  const end = until ? extensionEnd(until) : null;
  if (until && !end) return { error: "The extension date must be a future date (YYYY-MM-DD).", status: 400 };
  const r = await orgs.updateOne({ _id: toObjectId(orgId) }, exempt ? { $set: { transitionExempt: { at: new Date().toISOString(), by: actor, reason: why, ...(end ? { until: end } : {}) } } } : { $unset: { transitionExempt: "" } });
  try { (await import("./licensing/gate.js")).invalidateFreeAccessCache(orgId); } catch { /* the 15 s cache expires on its own */ }
  if (!r.matchedCount) return { error: "Company not found.", status: 404 };
  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: orgId, actorEmail: actor, action: exempt ? "TRANSITION_EXEMPT_SET" : "TRANSITION_EXEMPT_CLEARED", previousState: null, newState: null, metadata: { reason: why || null, until: end } }).catch(() => {});
  return { ok: true };
}

/** Reasons a company gives for not paying (voluntary, recorded by support). Fixed list so the report can count them. */
export const NON_CONVERSION_REASONS = ["price", "not_using_yet", "missing_feature", "payment_method", "needs_more_time", "closed_business", "other"];
export async function recordNonConversion({ orgId, reason, note = "", actor }) {
  if (!NON_CONVERSION_REASONS.includes(reason)) return { error: `reason must be one of ${NON_CONVERSION_REASONS.join(", ")}.`, status: 400 };
  const { orgs } = await getOrgCollections();
  const { toObjectId } = await import("./orgs.js");
  const { logOrgActivity } = await import("./org-activity-log.js");
  const value = { reason, note: String(note || "").trim().slice(0, 300), at: new Date().toISOString(), by: actor };
  const r = await orgs.updateOne({ _id: toObjectId(orgId) }, { $set: { "freePlanTransition.nonConversion": value } });
  if (!r.matchedCount) return { error: "Company not found.", status: 404 };
  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: orgId, actorEmail: actor, action: "TRANSITION_NON_CONVERSION_RECORDED", previousState: null, newState: reason, metadata: { note: value.note || null } }).catch(() => {});
  return { ok: true };
}

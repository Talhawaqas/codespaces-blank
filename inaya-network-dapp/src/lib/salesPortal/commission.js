// src/lib/salesPortal/commission.js -- commission ledger (SOW Phase 6). Server-side only.
// Source of truth for money received: the License Manager's CONFIRMED license payments (billing_requests,
// kind "license_payment"). One ledger entry per payment (unique dedupeKey), so re-running the sync never duplicates.
// Entries are never overwritten once approved or paid; reversals and adjustments are separate linked entries.
// Rules come from the versioned policy (core.js currentPolicy), i.e. the signed agreement:
//   annual (yearly billing): rate once, on the first annual payment of that customer;
//   monthly: rate on each paid month, at most `monthlyMonths` months per customer (first collected month = month 1);
//   refund/reversal within `refundWindowDays` of the payment reverses its commission (partial refunds: proportional, by finance);
//   termination: without cause -> monthly continues, annual only if it clears within 60 days of the end date;
//   resigned -> payments confirmed up to 30 days after the end date; for cause -> payments up to the end date.
import { getOrgCollections } from "../orgs.js";
import { col, K, scope, currentPolicy, DEFAULT_POLICY, ratesFor, audit, fail, need, oid, sid, PACKAGES, DAY } from "./core.js";
import { nowIso } from "../commerce/store.js";
import { affiliateDecision, MIN_PAYOUT } from "./affiliate.js";

let indexed = false;
async function ledger() {
  const c = await col();
  if (!indexed) { await c.createIndex({ dedupeKey: 1 }, { unique: true, name: "sp_ledger_dedupe", partialFilterExpression: { kind: K.ledger, dedupeKey: { $type: "string" } } }).catch((e) => console.error("sp_ledger index:", e.message)); indexed = true; }
  return c;
}
const r2 = (n) => Math.round(n * 100) / 100;
const payDate = (iso) => { const d = new Date(iso); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 15)).toISOString().slice(0, 10); };
export const entryView = (e) => ({ id: sid(e._id), partnerId: sid(e.partnerId), earner: e.earner || "partner", earnerEmail: e.earnerEmail || null, batchId: sid(e.batchId), oppId: sid(e.oppId), customer: e.customerName, package: e.package, billing: e.billing, paymentId: e.paymentId || null, eligibleAmount: e.eligibleAmount, months: e.months || null, rate: e.rate, amount: e.amount, currency: e.currency, type: e.type, status: e.status, earnedAt: e.earnedAt, holdUntil: e.holdUntil || null, expectedPayDate: e.expectedPayDate, policyVersion: e.policyVersion, explanation: e.explanation, relatedId: sid(e.relatedId), approvedBy: e.approvedBy || null, payoutId: sid(e.payoutId) });

/** Eligibility of a payment date against the partner's termination record. */
export function terminationAllows(partner, billing, confirmedAt, policy) {
  const tm = partner.termination; if (!tm) return { ok: true };
  const end = Date.parse(tm.endDate); const at = Date.parse(confirmedAt);
  if (tm.type === "for_cause") return at <= end ? { ok: true } : { ok: false, why: "after the end date (terminated for cause)" };
  if (tm.type === "resigned") return at <= end + (policy.resignTailDays || 30) * DAY ? { ok: true } : { ok: false, why: `more than ${policy.resignTailDays || 30} days after resignation` };
  if (billing === "annual") return at <= end + (policy.annualTailDaysWithoutCause || 60) * DAY ? { ok: true } : { ok: false, why: "annual payment cleared more than 60 days after the end date" };
  return { ok: true };
}

/** Idempotent: creates earned entries for new confirmed payments and reversal entries for refunds within the window. */
export async function syncCommissions() {
  const c = await ledger(); const policy = await currentPolicy(); const { db } = await getOrgCollections();
  const payments = db.collection("billing_requests"), subs = db.collection("org_subscriptions");
  const opps = await c.find({ ...scope(), kind: K.opp, stage: "won", "customer.orgId": { $exists: true } }).toArray();
  let created = 0, reversed = 0, skipped = 0;
  for (const o of opps) {
    const partner = await c.findOne({ ...scope(), kind: K.partner, _id: o.partnerId }); if (!partner) continue;
    const lic = await subs.findOne({ orgId: o.customer.orgId }, { projection: { planId: 1, billingCycle: 1, currency: 1, addOns: 1 } }); if (!lic) continue;
    const pkg = lic.planId; const billing = lic.billingCycle === "yearly" ? "annual" : "monthly";
    const pays = await payments.find({ kind: "license_payment", orgId: o.customer.orgId, amount: { $gt: 0 }, paymentStatus: { $in: ["confirmed", "reversed"] }, confirmedAt: { $exists: true } }).sort({ confirmedAt: 1 }).toArray();
    for (const pay of pays) {
      const key = `pay:${pay._id}`;
      if (!(await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: key }))) {
        const base = { ...scope(), kind: K.ledger, dedupeKey: key, partnerId: o.partnerId, oppId: o._id, customerOrgId: o.customer.orgId, customerName: o.customer.name, package: pkg, billing, paymentId: String(pay._id), currency: pay.currency, earnedAt: pay.confirmedAt, policyVersion: policy.version, createdAt: nowIso() };
        let entry;
        if (partner.type === "affiliate") {
          // Affiliate program: first annual payment, or the first 10 paid months (affiliate.js); 30-day hold; termination as for partners.
          const ab = (pay.billingCycle || lic.billingCycle) === "yearly" ? "annual" : "monthly";
          const term = terminationAllows(partner, ab, pay.confirmedAt, policy);
          const prior = await c.find({ ...scope(), kind: K.ledger, oppId: o._id, type: { $in: ["earned", "reversal"] } }).toArray();
          const monthly = prior.filter((e) => e.billing === "monthly"); // reversals carry negative months and amounts
          entry = term.ok ? { ...base, billing: ab, ...affiliateDecision({ pkg, billing: ab, pay, annualDone: prior.some((e) => e.type === "earned" && e.billing === "annual"), referredAt: o.referredAt,
            monthsUsed: monthly.reduce((n, e) => n + (e.months || 0), 0), monthlyEarned: monthly.filter((e) => e.currency === pay.currency).reduce((n, e) => n + e.amount, 0) }) } : { ...base, billing: ab, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate: 0, amount: 0, explanation: `Not commissionable: payment ${term.why}.` };
        } else if (!PACKAGES.includes(pkg)) entry = { ...base, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate: 0, amount: 0, explanation: `The ${pkg} package is not commissionable under the agreement.` };
        else if (Date.parse(pay.confirmedAt) < Date.parse(o.wonAt || o.customer.linkedAt) - 365 * DAY) entry = { ...base, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate: 0, amount: 0, explanation: "Payment predates this sale." };
        else {
          const term = terminationAllows(partner, billing, pay.confirmedAt, policy);
          // Elite is the enterprise plan plus its `elite` part, with its own rate (founder, 27 Dec 2026). Saved policies without one use the default.
          const rates = ratesFor(partner, policy, pay.confirmedAt);
          const rate = (lic.addOns?.elite === true && pkg === "enterprise" ? rates.elite || DEFAULT_POLICY.rates.elite : rates[pkg])[billing];
          if (!term.ok) entry = { ...base, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate, amount: 0, explanation: `Not commissionable: payment ${term.why}.` };
          else if (billing === "annual") {
            const prior = await c.findOne({ ...scope(), kind: K.ledger, oppId: o._id, type: "earned", billing: "annual" });
            entry = prior ? { ...base, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate, amount: 0, explanation: "Annual commission is paid once; renewals are not commissionable." }
              : { ...base, type: "earned", status: "earned", eligibleAmount: pay.amount, rate, amount: r2(pay.amount * rate), explanation: `${Math.round(rate * 100)}% of the first annual payment (${pay.currency} ${pay.amount}).` };
          } else {
            const used = (await c.find({ ...scope(), kind: K.ledger, oppId: o._id, type: "earned", billing: "monthly" }).toArray()).reduce((s, e) => s + (e.months || 0), 0);
            const periods = pay.periods || 1; const months = Math.max(0, Math.min(periods, (policy.monthlyMonths || 10) - used));
            const eligible = r2(pay.amount * (months / periods));
            entry = months ? { ...base, type: "earned", status: "earned", months, monthFrom: used + 1, eligibleAmount: eligible, rate, amount: r2(eligible * rate), explanation: `${Math.round(rate * 100)}% of paid month${months > 1 ? "s" : ""} ${used + 1}${months > 1 ? `-${used + months}` : ""} of ${policy.monthlyMonths || 10} (${pay.currency} ${eligible}).` }
              : { ...base, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate, amount: 0, explanation: `The ${policy.monthlyMonths || 10} commissionable months are used up.` };
          }
        }
        entry.expectedPayDate = entry.amount ? payDate(entry.holdUntil || pay.confirmedAt) : null;
        try { const r = await c.insertOne(entry); entry._id = r.insertedId; if (entry.amount) created++; else skipped++; await audit("system:commission", "SALES_COMMISSION_ENTRY", r.insertedId, { paymentId: String(pay._id), amount: entry.amount, type: entry.type }); } catch (e) { if (e.code !== 11000) throw e; }
      }
      if (pay.paymentStatus === "reversed") {
        const rkey = `rev:${pay._id}`; if (await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: rkey })) continue;
        const orig = await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: key }); if (!orig || !orig.amount) continue;
        const within = Date.parse(pay.reversedAt) - Date.parse(pay.confirmedAt) <= (policy.refundWindowDays || 90) * DAY;
        if (!within) continue;
        const rev = { ...scope(), kind: K.ledger, dedupeKey: rkey, partnerId: orig.partnerId, oppId: orig.oppId, customerOrgId: orig.customerOrgId, customerName: orig.customerName, package: orig.package, billing: orig.billing, paymentId: orig.paymentId, currency: orig.currency, type: "reversal", status: "earned", eligibleAmount: -orig.eligibleAmount, months: orig.months ? -orig.months : null, rate: orig.rate, amount: -orig.amount, relatedId: orig._id, earnedAt: pay.reversedAt, expectedPayDate: payDate(pay.reversedAt), policyVersion: orig.policyVersion, explanation: `Payment refunded/reversed within ${policy.refundWindowDays || 90} days: reverses the commission on it.`, createdAt: nowIso() };
        // Affiliates: this month's commission was already taken off the yearly one, so taking it back again would count it twice.
        if (partner.type === "affiliate" && orig.billing === "monthly") {
          const yearly = await c.findOne({ ...scope(), kind: K.ledger, oppId: o._id, type: "earned", billing: "annual", monthlyOffset: { $gt: 0 }, currency: orig.currency, amount: { $gt: 0 }, earnedAt: { $gte: orig.earnedAt } });
          const yearlyPay = yearly && pays.find((p) => String(p._id) === yearly.paymentId);
          if (yearly && yearlyPay?.paymentStatus !== "reversed" && Date.parse(pay.reversedAt) > Date.parse(yearly.earnedAt)) Object.assign(rev, { amount: 0, status: "not_eligible", expectedPayDate: null, explanation: "Refunded month: its commission was already taken off the yearly commission, so nothing more is deducted." });
        }
        try { const r = await c.insertOne(rev); reversed++; await audit("system:commission", "SALES_COMMISSION_REVERSAL", r.insertedId, { original: String(orig._id) }); } catch (e) { if (e.code !== 11000) throw e; }
      }
    }
  }
  const ops = await syncOpsLead({ c, policy, payments, subs, db });
  return { created: created + ops.created, reversed: reversed + ops.reversed, skipped: skipped + ops.skipped };
}

// ---------------------------------------------------------------- Finance & Sales Operations Lead (Team Member Agreement clause 4)
// 5% (policy.opsLead.rate) on EVERY Business and Enterprise subscription the Company or its Account Managers sell from the start
// date: yearly plans once, monthly plans on each paid month for up to 10 months per customer. Only NEW customers (first confirmed
// payment on or after the start date); renewals are not commissionable (4.5). Refunds within the window reverse it (4.4).
// After an end date (8.4): nothing, unless ended without cause, when monthly continues on customers already sold.
export function opsLeadDecision({ ops, pkg, billing, pay, firstPaidAt, annualDone, monthsUsed }) {
  if (!PACKAGES.includes(pkg)) return null;
  const start = Date.parse(ops.startDate); const at = Date.parse(pay.confirmedAt); const first = Date.parse(firstPaidAt);
  if (!(first >= start) || !(at >= start)) return null;
  const rate = ops.rate; const pct = `${Math.round(rate * 1000) / 10}%`;
  const no = (why) => ({ type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate, amount: 0, explanation: why });
  if (ops.endDate) {
    const end = Date.parse(ops.endDate) + DAY - 1;
    if (first > end) return null;
    if (at > end && !(ops.endType === "without_cause" && billing === "monthly")) return no("After the end date: not commissionable (agreement clause 8.4).");
  }
  if (billing === "annual") return annualDone ? no("Yearly commission is paid once; renewals are not commissionable.") : { type: "earned", status: "earned", eligibleAmount: pay.amount, rate, amount: r2(pay.amount * rate), explanation: `${pct} of the yearly fee, paid once (${pay.currency} ${pay.amount}).` };
  const periods = pay.periods || 1; const months = Math.max(0, Math.min(periods, (ops.monthlyMonths || 10) - monthsUsed));
  if (!months) return no(`The ${ops.monthlyMonths || 10} commissionable months for this customer are used up.`);
  const eligible = r2(pay.amount * (months / periods));
  return { type: "earned", status: "earned", months, monthFrom: monthsUsed + 1, eligibleAmount: eligible, rate, amount: r2(eligible * rate), explanation: `${pct} of paid month${months > 1 ? "s" : ""} ${monthsUsed + 1}${months > 1 ? `-${monthsUsed + months}` : ""} of ${ops.monthlyMonths || 10} (${pay.currency} ${eligible}).` };
}

async function syncOpsLead({ c, policy, payments, subs, db }) {
  const ops = policy.opsLead; let created = 0, reversed = 0, skipped = 0;
  if (!ops?.email) return { created, reversed, skipped };
  const home = String(scope().orgId);
  const recent = await payments.find({ kind: "license_payment", amount: { $gt: 0 }, paymentStatus: { $in: ["confirmed", "reversed"] }, confirmedAt: { $gte: new Date(ops.startDate).toISOString() } }, { projection: { orgId: 1 } }).limit(20000).toArray();
  // Founder decision 16 Dec 2026: the Ops Lead's 5% does not apply to customers referred by affiliates.
  const affOrgs = new Set((await c.find({ ...scope(), kind: K.opp, affiliate: true, "customer.orgId": { $exists: true } }, { projection: { "customer.orgId": 1 } }).toArray()).map((o) => String(o.customer.orgId)));
  const orgIds = [...new Map(recent.filter((p) => String(p.orgId) !== home && !affOrgs.has(String(p.orgId))).map((p) => [String(p.orgId), p.orgId])).values()];
  const names = new Map((await db.collection("orgs").find({ _id: { $in: orgIds } }, { projection: { name: 1 } }).toArray()).map((o) => [String(o._id), o.name]));
  for (const orgId of orgIds) {
    const lic = await subs.findOne({ orgId }, { projection: { planId: 1, billingCycle: 1 } }); if (!lic || !PACKAGES.includes(lic.planId)) continue;
    const pays = await payments.find({ kind: "license_payment", orgId, amount: { $gt: 0 }, paymentStatus: { $in: ["confirmed", "reversed"] }, confirmedAt: { $exists: true } }).sort({ confirmedAt: 1 }).toArray();
    if (!pays.length) continue;
    const firstPaidAt = pays[0].confirmedAt; const customerName = names.get(String(orgId)) || "(unnamed company)";
    for (const pay of pays) {
      const key = `ops:pay:${pay._id}`;
      if (!(await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: key }))) {
        const prior = await c.find({ ...scope(), kind: K.ledger, earner: "ops", customerOrgId: orgId, type: "earned" }).toArray();
        const billing = (pay.billingCycle || lic.billingCycle) === "yearly" ? "annual" : "monthly";
        const d = opsLeadDecision({ ops, pkg: lic.planId, billing, pay, firstPaidAt, annualDone: prior.some((e) => e.billing === "annual"), monthsUsed: prior.filter((e) => e.billing === "monthly").reduce((n, e) => n + (e.months || 0), 0) });
        if (d) {
          const entry = { ...scope(), kind: K.ledger, dedupeKey: key, earner: "ops", earnerEmail: ops.email, partnerId: null, oppId: null, customerOrgId: orgId, customerName, package: lic.planId, billing, paymentId: String(pay._id), currency: pay.currency, earnedAt: pay.confirmedAt, policyVersion: policy.version, createdAt: nowIso(), ...d };
          entry.expectedPayDate = entry.amount ? payDate(pay.confirmedAt) : null;
          try { const r = await c.insertOne(entry); if (entry.amount) created++; else skipped++; await audit("system:commission", "OPS_COMMISSION_ENTRY", r.insertedId, { paymentId: String(pay._id), amount: entry.amount, type: entry.type }); } catch (e) { if (e.code !== 11000) throw e; }
        }
      }
      if (pay.paymentStatus === "reversed") {
        const rkey = `ops:rev:${pay._id}`; if (await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: rkey })) continue;
        const orig = await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: key }); if (!orig || !orig.amount) continue;
        if (Date.parse(pay.reversedAt) - Date.parse(pay.confirmedAt) > (policy.refundWindowDays || 90) * DAY) continue;
        const rev = { ...scope(), kind: K.ledger, dedupeKey: rkey, earner: "ops", earnerEmail: orig.earnerEmail, partnerId: null, oppId: null, customerOrgId: orig.customerOrgId, customerName: orig.customerName, package: orig.package, billing: orig.billing, paymentId: orig.paymentId, currency: orig.currency, type: "reversal", status: "earned", eligibleAmount: -orig.eligibleAmount, months: orig.months ? -orig.months : null, rate: orig.rate, amount: -orig.amount, relatedId: orig._id, earnedAt: pay.reversedAt, expectedPayDate: payDate(pay.reversedAt), policyVersion: orig.policyVersion, explanation: `Payment refunded within ${policy.refundWindowDays || 90} days: reverses the commission on it.`, createdAt: nowIso() };
        try { await c.insertOne(rev); reversed++; } catch (e) { if (e.code !== 11000) throw e; }
      }
    }
  }
  return { created, reversed, skipped };
}

/** Finance: proportional reversal for a partial refund within the window (policy "proportional"). */
export async function partialRefund(ctx, entryId, { refundAmount, reason }) {
  need(ctx, "prep"); const c = await ledger(); const policy = await currentPolicy();
  const orig = await c.findOne({ ...scope(), kind: K.ledger, _id: oid(entryId), type: "earned" }); if (!orig) fail(404, "Commission entry not found.", "NOT_FOUND");
  const amt = Number(refundAmount); if (!(amt > 0 && amt <= orig.eligibleAmount)) fail(400, "Refund amount must be between 0 and the eligible amount.", "AMOUNT");
  if (!String(reason || "").trim()) fail(400, "Give a reason.", "REASON");
  const share = amt / orig.eligibleAmount; const adj = { ...scope(), kind: K.ledger, earner: orig.earner || "partner", earnerEmail: orig.earnerEmail || null, partnerId: orig.partnerId, oppId: orig.oppId, customerOrgId: orig.customerOrgId, customerName: orig.customerName, package: orig.package, billing: orig.billing, paymentId: orig.paymentId, currency: orig.currency, type: "adjustment", status: "earned", eligibleAmount: -r2(amt), rate: orig.rate, amount: -r2(orig.amount * share), relatedId: orig._id, earnedAt: nowIso(), expectedPayDate: payDate(nowIso()), policyVersion: policy.version, explanation: `Partial refund of ${orig.currency} ${amt}: ${Math.round(share * 100)}% of the original commission reversed. ${String(reason).slice(0, 300)}`, createdBy: ctx.email, createdAt: nowIso() };
  const r = await c.insertOne(adj); await audit(ctx.email, "SALES_COMMISSION_ADJUSTMENT", r.insertedId, { original: String(orig._id), refund: amt }); return entryView({ ...adj, _id: r.insertedId });
}

/** A manual correction on one commission line (e.g. a pricing exception agreed with the owner): a separate signed "adjustment"
 *  line, linked to the original, with the reason. It goes into the next payout batch, which only the owner approves. Nobody can
 *  adjust their own commission. The original line is never changed. */
export async function manualAdjustment(ctx, entryId, { amount, reason }) {
  need(ctx, "prep"); const c = await ledger(); const policy = await currentPolicy();
  const orig = await c.findOne({ ...scope(), kind: K.ledger, _id: oid(entryId) }); if (!orig) fail(404, "Commission entry not found.", "NOT_FOUND");
  if (orig.earnerEmail && orig.earnerEmail === ctx.email) fail(403, "You can't adjust your own commission. Ask the owner.", "SELF");
  const amt = r2(Number(amount)); if (!Number.isFinite(amt) || amt === 0) fail(400, "Enter the adjustment: positive adds, negative takes away.", "AMOUNT");
  if (Math.abs(amt) > Math.max(Math.abs(orig.amount || 0) * 2, 1)) fail(400, "That is more than twice the original line. Check the amount, or ask the owner.", "TOO_LARGE");
  const why = String(reason || "").trim(); if (why.length < 5) fail(400, "Give the reason (it is shown to the owner and on the statement).", "REASON");
  const adj = { ...scope(), kind: K.ledger, earner: orig.earner || "partner", earnerEmail: orig.earnerEmail || null, partnerId: orig.partnerId, oppId: orig.oppId, customerOrgId: orig.customerOrgId, customerName: orig.customerName, package: orig.package, billing: orig.billing, paymentId: orig.paymentId, currency: orig.currency, type: "adjustment", status: "earned", eligibleAmount: 0, rate: orig.rate, amount: amt, relatedId: orig._id, earnedAt: nowIso(), expectedPayDate: payDate(nowIso()), policyVersion: policy.version, explanation: `Manual adjustment of ${orig.currency} ${amt}: ${why.slice(0, 300)}`, createdBy: ctx.email, createdAt: nowIso() };
  const r = await c.insertOne(adj); await audit(ctx.email, "SALES_COMMISSION_MANUAL_ADJUSTMENT", r.insertedId, { original: String(orig._id), amount: amt, reason: why.slice(0, 300) }); return entryView({ ...adj, _id: r.insertedId });
}

export async function partnerStatement(partnerId) {
  await syncCommissions(); const c = await ledger();
  const entries = (await c.find({ ...scope(), kind: K.ledger, partnerId: oid(partnerId) }).sort({ earnedAt: -1 }).toArray()).map(entryView);
  const payouts = (await c.find({ ...scope(), kind: K.payout, partnerId: oid(partnerId), status: { $in: [null, "paid"] } }).sort({ paidAt: -1 }).toArray()).map((p) => ({ id: sid(p._id), amount: p.amount, currency: p.currency, paidAt: p.paidAt, reference: p.reference, entries: (p.entryIds || []).length }));
  const sum = (f) => { const o = {}; for (const e of entries.filter(f)) o[e.currency] = r2((o[e.currency] || 0) + e.amount); return o; };
  return { entries, payouts, totals: { earned: sum((e) => e.status === "earned"), approved: sum((e) => e.status === "approved"), paid: sum((e) => e.status === "paid"), reversed: sum((e) => e.amount < 0) } };
}

export async function allEntries(ctx) { need(ctx, "prep"); await syncCommissions(); const c = await ledger(); return (await c.find({ ...scope(), kind: K.ledger }).sort({ earnedAt: -1 }).limit(2000).toArray()).map(entryView); }

// ---------------------------------------------------------------- approval and payouts (Team Member Agreement clause 3)
// Finance PREPARES (a payout batch per payee and currency), the OWNER APPROVES, the owner pays, then finance RECORDS the transfer
// reference. Nobody approves a batch or a line that pays themselves. Entry status: earned -> (batched) -> approved -> paid.
const payeeOf = (e) => (e.earner === "ops" ? { kind: "ops", email: e.earnerEmail } : { kind: "partner", partnerId: e.partnerId });
const payeeFilter = (payee) => (payee.kind === "ops" ? { earner: "ops", earnerEmail: payee.email } : { partnerId: oid(payee.partnerId), earner: { $ne: "ops" } });
export const batchView = (b) => ({ id: sid(b._id), payee: b.payee ? { kind: b.payee.kind, email: b.payee.email || null, partnerId: sid(b.payee.partnerId) } : { kind: "partner", partnerId: sid(b.partnerId) }, currency: b.currency, amount: b.amount, status: b.status || "paid", entries: (b.entryIds || []).length, preparedBy: b.preparedBy || b.recordedBy || null, preparedAt: b.preparedAt || b.createdAt, approvedBy: b.approvedBy || null, approvedAt: b.approvedAt || null, rejectedReason: b.rejectedReason || null, reference: b.reference || null, paidAt: b.status === "paid" || !b.status ? b.paidAt : null, recordedBy: b.recordedBy || null, note: b.note || null });

/** Owner only: approve individual lines (kept for single corrections; batches are the normal route). */
export async function approveEntries(ctx, ids) {
  need(ctx, "owner"); const c = await ledger();
  const r = await c.updateMany({ ...scope(), kind: K.ledger, _id: { $in: (ids || []).map(oid) }, status: "earned", batchId: null, earnerEmail: { $ne: ctx.email }, $or: [{ holdUntil: null }, { holdUntil: { $lte: nowIso() } }] }, { $set: { status: "approved", approvedBy: ctx.email, approvedAt: nowIso() } });
  await audit(ctx.email, "SALES_COMMISSION_APPROVED", null, { count: r.modifiedCount }); return { approved: r.modifiedCount };
}

/** The affiliate minimum payout in a currency: USD 50, or the equivalent at the day's rate (terms, section 5). */
export async function affiliateMinimum(cur) {
  if (MIN_PAYOUT[cur]) return MIN_PAYOUT[cur];
  const { convertAt } = await import("../fx-rates.js"); const r = await convertAt(MIN_PAYOUT.USD, "USD", cur);
  return r.convertedAmount || 0; // a currency without a rate: no minimum, finance decides
}
/** Finance prepares a batch: every earned, unbatched line for one payee in one currency (reversals included). */
export async function prepareBatch(ctx, { payee, currency, note }) {
  need(ctx, "prep"); await syncCommissions(); const c = await ledger();
  if (!payee || !["ops", "partner"].includes(payee.kind)) fail(400, "Choose who is being paid.", "PAYEE");
  if (payee.kind === "partner" && !payee.partnerId) fail(400, "Choose the partner.", "PAYEE");
  const policy = await currentPolicy(); const pe = payee.kind === "ops" ? { kind: "ops", email: policy.opsLead?.email } : { kind: "partner", partnerId: oid(payee.partnerId) };
  if (pe.kind === "ops" && !pe.email) fail(409, "The team member's commission is not set up.", "NO_OPS");
  const cur = String(currency || "").toUpperCase(); if (!/^[A-Z]{3}$/.test(cur)) fail(400, "Choose the currency.", "CURRENCY");
  const entries = await c.find({ ...scope(), kind: K.ledger, ...payeeFilter(pe), status: "earned", currency: cur, amount: { $ne: 0 }, batchId: null, $or: [{ holdUntil: null }, { holdUntil: { $lte: nowIso() } }] }).toArray();
  if (!entries.length) fail(409, "Nothing earned to pay in this currency.", "NOTHING_TO_PAY");
  const amount = r2(entries.reduce((n, e) => n + e.amount, 0)); if (amount <= 0) fail(409, "Reversals exceed commission; nothing to pay this time.", "NEGATIVE");
  const floor = pe.kind === "partner" ? await affiliateMinimum(cur) : 0;
  if (amount < floor) { const pp = await c.findOne({ ...scope(), kind: K.partner, _id: pe.partnerId }, { projection: { type: 1 } }); if (pp?.type === "affiliate") fail(409, `Below the affiliate minimum payout of USD ${MIN_PAYOUT.USD}${cur === "USD" ? "" : ` (about ${cur} ${floor})`}; the balance carries forward.`, "BELOW_MINIMUM"); }
  const doc = { ...scope(), kind: K.payout, payee: pe, partnerId: pe.partnerId || null, currency: cur, amount, status: "prepared", entryIds: entries.map((e) => e._id), preparedBy: ctx.email, preparedAt: nowIso(), note: String(note || "").slice(0, 500) || null, createdAt: nowIso() };
  const r = await c.insertOne(doc);
  const u = await c.updateMany({ _id: { $in: doc.entryIds }, status: "earned", batchId: null }, { $set: { batchId: r.insertedId } });
  if (u.modifiedCount !== entries.length) { await c.updateMany({ batchId: r.insertedId }, { $set: { batchId: null } }); await c.deleteOne({ _id: r.insertedId }); fail(409, "The ledger changed while preparing. Try again.", "RACE"); }
  await audit(ctx.email, "COMMISSION_BATCH_PREPARED", r.insertedId, { payee: pe.kind, amount, currency: cur, lines: entries.length });
  return batchView({ ...doc, _id: r.insertedId });
}

async function loadBatch(c, id) { const b = await c.findOne({ ...scope(), kind: K.payout, _id: oid(id) }); if (!b) fail(404, "Payout batch not found.", "NOT_FOUND"); return b; }
const isPayee = (b, email) => b.payee?.kind === "ops" && String(b.payee.email || "").toLowerCase() === String(email || "").toLowerCase();

/** Owner approves (or rejects) a prepared batch. Never one that pays the approver. */
export async function decideBatch(ctx, id, { decision, reason }) {
  need(ctx, "owner"); const c = await ledger(); const b = await loadBatch(c, id);
  if (b.status !== "prepared") fail(409, `This batch is ${b.status}.`, "BAD_STATE");
  if (isPayee(b, ctx.email)) fail(403, "You can't approve a payout to yourself.", "SELF_APPROVAL");
  if (decision === "approve") {
    await c.updateOne({ _id: b._id, status: "prepared" }, { $set: { status: "approved", approvedBy: ctx.email, approvedAt: nowIso() } });
    await c.updateMany({ _id: { $in: b.entryIds }, batchId: b._id }, { $set: { status: "approved", approvedBy: ctx.email, approvedAt: nowIso() } });
    await audit(ctx.email, "COMMISSION_BATCH_APPROVED", b._id, { amount: b.amount, currency: b.currency });
    return { approved: true };
  }
  if (decision === "reject") {
    if (!String(reason || "").trim()) fail(400, "Give a reason so the batch can be corrected.", "REASON");
    await c.updateOne({ _id: b._id, status: "prepared" }, { $set: { status: "rejected", rejectedBy: ctx.email, rejectedAt: nowIso(), rejectedReason: String(reason).slice(0, 500) } });
    await c.updateMany({ _id: { $in: b.entryIds }, batchId: b._id }, { $set: { batchId: null } });
    await audit(ctx.email, "COMMISSION_BATCH_REJECTED", b._id, { reason: String(reason).slice(0, 120) });
    return { rejected: true };
  }
  fail(400, "Choose approve or reject.", "DECISION");
}

/** After the owner has paid: finance records the transfer reference. Only an approved batch can be recorded as paid. */
export async function recordBatchPaid(ctx, id, { reference, paidAt }) {
  need(ctx, "prep"); const c = await ledger(); const b = await loadBatch(c, id);
  if (b.status !== "approved") fail(409, b.status === "prepared" ? "The owner hasn't approved this batch yet." : `This batch is ${b.status}.`, "NOT_APPROVED");
  if (!String(reference || "").trim()) fail(400, "Enter the transfer reference.", "REFERENCE");
  const at = paidAt ? new Date(paidAt).toISOString() : nowIso();
  await c.updateOne({ _id: b._id, status: "approved" }, { $set: { status: "paid", reference: String(reference).slice(0, 120), paidAt: at, recordedBy: ctx.email } });
  await c.updateMany({ _id: { $in: b.entryIds }, batchId: b._id }, { $set: { status: "paid", payoutId: b._id, paidAt: at } });
  await audit(ctx.email, "COMMISSION_BATCH_PAID", b._id, { amount: b.amount, currency: b.currency });
  return { paid: true };
}

export async function listBatches(ctx) { need(ctx, "prep"); const c = await ledger(); return (await c.find({ ...scope(), kind: K.payout }).sort({ createdAt: -1 }).limit(500).toArray()).map(batchView); }

/** The team member's own commission statement (read only). */
export async function opsStatement(email) {
  await syncCommissions(); const c = await ledger(); const e = String(email || "").toLowerCase();
  const entries = (await c.find({ ...scope(), kind: K.ledger, earner: "ops", earnerEmail: e }).sort({ earnedAt: -1 }).limit(2000).toArray()).map(entryView);
  const batches = (await c.find({ ...scope(), kind: K.payout, "payee.kind": "ops", "payee.email": e }).sort({ createdAt: -1 }).limit(200).toArray()).map(batchView);
  const sum = (f) => { const o = {}; for (const x of entries.filter(f)) o[x.currency] = r2((o[x.currency] || 0) + x.amount); return o; };
  return { entries, batches, totals: { earned: sum((x) => x.status === "earned"), approved: sum((x) => x.status === "approved"), paid: sum((x) => x.status === "paid") } };
}

/** Legacy one-step payout, now owner only (batches are the normal route). */
export async function recordPayout(ctx, { partnerId, currency, reference, paidAt }) {
  need(ctx, "owner"); const c = await ledger();
  if (!String(reference || "").trim()) fail(400, "Enter the bank transfer reference.", "REFERENCE");
  const entries = await c.find({ ...scope(), kind: K.ledger, partnerId: oid(partnerId), status: "approved", currency, batchId: null }).toArray();
  if (!entries.length) fail(409, "No approved commission to pay in this currency.", "NOTHING_TO_PAY");
  const amount = r2(entries.reduce((s, e) => s + e.amount, 0)); if (amount <= 0) fail(409, "Approved reversals exceed commission; nothing to pay this time.", "NEGATIVE");
  const doc = { ...scope(), kind: K.payout, payee: { kind: "partner", partnerId: oid(partnerId) }, partnerId: oid(partnerId), currency, amount, status: "paid", reference: String(reference).slice(0, 120), paidAt: paidAt ? new Date(paidAt).toISOString() : nowIso(), entryIds: entries.map((e) => e._id), recordedBy: ctx.email, createdAt: nowIso() };
  const r = await c.insertOne(doc);
  await c.updateMany({ _id: { $in: doc.entryIds }, status: "approved" }, { $set: { status: "paid", payoutId: r.insertedId, paidAt: doc.paidAt } });
  await audit(ctx.email, "SALES_COMMISSION_PAYOUT", r.insertedId, { partnerId: String(partnerId), amount, currency }); return { id: String(r.insertedId), amount, currency };
}

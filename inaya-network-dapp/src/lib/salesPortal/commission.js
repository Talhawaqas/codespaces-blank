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
import { col, K, scope, currentPolicy, audit, fail, need, oid, sid, PACKAGES, DAY } from "./core.js";
import { nowIso } from "../commerce/store.js";

let indexed = false;
async function ledger() {
  const c = await col();
  if (!indexed) { await c.createIndex({ dedupeKey: 1 }, { unique: true, name: "sp_ledger_dedupe", partialFilterExpression: { kind: K.ledger, dedupeKey: { $type: "string" } } }).catch((e) => console.error("sp_ledger index:", e.message)); indexed = true; }
  return c;
}
const r2 = (n) => Math.round(n * 100) / 100;
const payDate = (iso) => { const d = new Date(iso); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 15)).toISOString().slice(0, 10); };
export const entryView = (e) => ({ id: sid(e._id), partnerId: sid(e.partnerId), oppId: sid(e.oppId), customer: e.customerName, package: e.package, billing: e.billing, paymentId: e.paymentId || null, eligibleAmount: e.eligibleAmount, months: e.months || null, rate: e.rate, amount: e.amount, currency: e.currency, type: e.type, status: e.status, earnedAt: e.earnedAt, expectedPayDate: e.expectedPayDate, policyVersion: e.policyVersion, explanation: e.explanation, relatedId: sid(e.relatedId), approvedBy: e.approvedBy || null, payoutId: sid(e.payoutId) });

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
    const lic = await subs.findOne({ orgId: o.customer.orgId }, { projection: { planId: 1, billingCycle: 1, currency: 1 } }); if (!lic) continue;
    const pkg = lic.planId; const billing = lic.billingCycle === "yearly" ? "annual" : "monthly";
    const pays = await payments.find({ kind: "license_payment", orgId: o.customer.orgId, amount: { $gt: 0 }, paymentStatus: { $in: ["confirmed", "reversed"] }, confirmedAt: { $exists: true } }).sort({ confirmedAt: 1 }).toArray();
    for (const pay of pays) {
      const key = `pay:${pay._id}`;
      if (!(await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: key }))) {
        const base = { ...scope(), kind: K.ledger, dedupeKey: key, partnerId: o.partnerId, oppId: o._id, customerOrgId: o.customer.orgId, customerName: o.customer.name, package: pkg, billing, paymentId: String(pay._id), currency: pay.currency, earnedAt: pay.confirmedAt, policyVersion: policy.version, createdAt: nowIso() };
        let entry;
        if (!PACKAGES.includes(pkg)) entry = { ...base, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate: 0, amount: 0, explanation: `The ${pkg} package is not commissionable under the agreement.` };
        else if (Date.parse(pay.confirmedAt) < Date.parse(o.wonAt || o.customer.linkedAt) - 365 * DAY) entry = { ...base, type: "not_eligible", status: "not_eligible", eligibleAmount: pay.amount, rate: 0, amount: 0, explanation: "Payment predates this sale." };
        else {
          const term = terminationAllows(partner, billing, pay.confirmedAt, policy);
          const rate = policy.rates[pkg][billing];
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
        entry.expectedPayDate = entry.amount ? payDate(pay.confirmedAt) : null;
        try { const r = await c.insertOne(entry); entry._id = r.insertedId; if (entry.amount) created++; else skipped++; await audit("system:commission", "SALES_COMMISSION_ENTRY", r.insertedId, { paymentId: String(pay._id), amount: entry.amount, type: entry.type }); } catch (e) { if (e.code !== 11000) throw e; }
      }
      if (pay.paymentStatus === "reversed") {
        const rkey = `rev:${pay._id}`; if (await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: rkey })) continue;
        const orig = await c.findOne({ ...scope(), kind: K.ledger, dedupeKey: key }); if (!orig || !orig.amount) continue;
        const within = Date.parse(pay.reversedAt) - Date.parse(pay.confirmedAt) <= (policy.refundWindowDays || 90) * DAY;
        if (!within) continue;
        const rev = { ...scope(), kind: K.ledger, dedupeKey: rkey, partnerId: orig.partnerId, oppId: orig.oppId, customerOrgId: orig.customerOrgId, customerName: orig.customerName, package: orig.package, billing: orig.billing, paymentId: orig.paymentId, currency: orig.currency, type: "reversal", status: "earned", eligibleAmount: -orig.eligibleAmount, months: orig.months ? -orig.months : null, rate: orig.rate, amount: -orig.amount, relatedId: orig._id, earnedAt: pay.reversedAt, expectedPayDate: payDate(pay.reversedAt), policyVersion: orig.policyVersion, explanation: `Payment refunded/reversed within ${policy.refundWindowDays || 90} days: reverses the commission on it.`, createdAt: nowIso() };
        try { const r = await c.insertOne(rev); reversed++; await audit("system:commission", "SALES_COMMISSION_REVERSAL", r.insertedId, { original: String(orig._id) }); } catch (e) { if (e.code !== 11000) throw e; }
      }
    }
  }
  return { created, reversed, skipped };
}

/** Finance: proportional reversal for a partial refund within the window (policy "proportional"). */
export async function partialRefund(ctx, entryId, { refundAmount, reason }) {
  need(ctx, "finance"); const c = await ledger(); const policy = await currentPolicy();
  const orig = await c.findOne({ ...scope(), kind: K.ledger, _id: oid(entryId), type: "earned" }); if (!orig) fail(404, "Commission entry not found.", "NOT_FOUND");
  const amt = Number(refundAmount); if (!(amt > 0 && amt <= orig.eligibleAmount)) fail(400, "Refund amount must be between 0 and the eligible amount.", "AMOUNT");
  if (!String(reason || "").trim()) fail(400, "Give a reason.", "REASON");
  const share = amt / orig.eligibleAmount; const adj = { ...scope(), kind: K.ledger, partnerId: orig.partnerId, oppId: orig.oppId, customerOrgId: orig.customerOrgId, customerName: orig.customerName, package: orig.package, billing: orig.billing, paymentId: orig.paymentId, currency: orig.currency, type: "adjustment", status: "earned", eligibleAmount: -r2(amt), rate: orig.rate, amount: -r2(orig.amount * share), relatedId: orig._id, earnedAt: nowIso(), expectedPayDate: payDate(nowIso()), policyVersion: policy.version, explanation: `Partial refund of ${orig.currency} ${amt}: ${Math.round(share * 100)}% of the original commission reversed. ${String(reason).slice(0, 300)}`, createdBy: ctx.email, createdAt: nowIso() };
  const r = await c.insertOne(adj); await audit(ctx.email, "SALES_COMMISSION_ADJUSTMENT", r.insertedId, { original: String(orig._id), refund: amt }); return entryView({ ...adj, _id: r.insertedId });
}

export async function partnerStatement(partnerId) {
  await syncCommissions(); const c = await ledger();
  const entries = (await c.find({ ...scope(), kind: K.ledger, partnerId: oid(partnerId) }).sort({ earnedAt: -1 }).toArray()).map(entryView);
  const payouts = (await c.find({ ...scope(), kind: K.payout, partnerId: oid(partnerId) }).sort({ paidAt: -1 }).toArray()).map((p) => ({ id: sid(p._id), amount: p.amount, currency: p.currency, paidAt: p.paidAt, reference: p.reference, entries: (p.entryIds || []).length }));
  const sum = (f) => { const o = {}; for (const e of entries.filter(f)) o[e.currency] = r2((o[e.currency] || 0) + e.amount); return o; };
  return { entries, payouts, totals: { earned: sum((e) => e.status === "earned"), approved: sum((e) => e.status === "approved"), paid: sum((e) => e.status === "paid"), reversed: sum((e) => e.amount < 0) } };
}

export async function allEntries(ctx) { need(ctx, "finance"); await syncCommissions(); const c = await ledger(); return (await c.find({ ...scope(), kind: K.ledger }).sort({ earnedAt: -1 }).limit(2000).toArray()).map(entryView); }

/** Finance approves earned entries (positive and negative) so they can be paid. */
export async function approveEntries(ctx, ids) {
  need(ctx, "finance"); const c = await ledger();
  const r = await c.updateMany({ ...scope(), kind: K.ledger, _id: { $in: (ids || []).map(oid) }, status: "earned" }, { $set: { status: "approved", approvedBy: ctx.email, approvedAt: nowIso() } });
  await audit(ctx.email, "SALES_COMMISSION_APPROVED", null, { count: r.modifiedCount }); return { approved: r.modifiedCount };
}

/** Finance records a payout covering a partner's approved entries in one currency. */
export async function recordPayout(ctx, { partnerId, currency, reference, paidAt }) {
  need(ctx, "finance"); const c = await ledger();
  if (!String(reference || "").trim()) fail(400, "Enter the bank transfer reference.", "REFERENCE");
  const entries = await c.find({ ...scope(), kind: K.ledger, partnerId: oid(partnerId), status: "approved", currency }).toArray();
  if (!entries.length) fail(409, "No approved commission to pay in this currency.", "NOTHING_TO_PAY");
  const amount = r2(entries.reduce((s, e) => s + e.amount, 0)); if (amount <= 0) fail(409, "Approved reversals exceed commission; nothing to pay this time.", "NEGATIVE");
  const doc = { ...scope(), kind: K.payout, partnerId: oid(partnerId), currency, amount, reference: String(reference).slice(0, 120), paidAt: paidAt ? new Date(paidAt).toISOString() : nowIso(), entryIds: entries.map((e) => e._id), recordedBy: ctx.email, createdAt: nowIso() };
  const r = await c.insertOne(doc);
  await c.updateMany({ _id: { $in: doc.entryIds }, status: "approved" }, { $set: { status: "paid", payoutId: r.insertedId, paidAt: doc.paidAt } });
  await audit(ctx.email, "SALES_COMMISSION_PAYOUT", r.insertedId, { partnerId: String(partnerId), amount, currency }); return { id: String(r.insertedId), amount, currency };
}

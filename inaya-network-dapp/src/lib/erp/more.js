// src/lib/erp/more.js -- what the ERP feature guides ask for and Inaya didn't have yet (docs/erp-completion/GUIDES.md): subscriptions
// with monthly income and lost customers, leases, supplier checks and project risks. Nothing here posts to the books or blocks other
// work: subscriptions only make DRAFT invoices, which Finance checks and sends.
import { H, REPORTS, r2, today, addDays, addMonths, months, monthEnd, monthOf, daysBetween, find, list, patch, tell, usd, sid, fail, nowIso, audit } from "./kit.js";
import { draftInvoice, madeInvoice } from "./docs.js";

const EVERY = { MONTH: 1, QUARTER: 3, YEAR: 12 };
/** First day of period k. Always counted from the first day, so the 31st stays the 31st where the month has one. */
export const periodStart = (from, every, k) => addMonths(from, k * EVERY[every]);
const periodOf = (from, every, date) => { let k = 0; while (k < 2400 && periodStart(from, every, k + 1) <= date) k += 1; return k; };

// ------------------------------------------------------------------------------------------------ subscriptions
const over = (d, at) => (d.s?.endedOn && d.s.endedOn < at) || (d.v.endDate && d.v.endDate < at); const pausedAt = (d, at) => (d.s?.pauses || []).some((p) => p.from <= at && (!p.to || p.to > at));
/** What a subscription brings in per month on a day, in its own currency. Nothing before it starts, while it is paused, or after it ended. */
export function monthlyAt(d, at) { if (d.status === "DRAFT" || d.v.startDate > at || over(d, at) || pausedAt(d, at)) return 0; const p = (d.s?.prices || []).filter((x) => x.from <= at).at(-1) || (d.s?.prices || [])[0]; return (p ? p.price : d.v.price) / EVERY[d.v.every]; }
const nextOf = (d) => (d.status === "ACTIVE" && d.s?.anchor ? periodStart(d.s.anchor, d.v.every, d.s.k || 0) : null);
async function billOne(ctx, d) {
  const from = nextOf(d); const n = (d.s.bills || 0) + 1; if (!from || over(d, from)) return null; const to = addDays(periodStart(d.s.anchor, d.v.every, (d.s.k || 0) + 1), -1); const price = (d.s.prices || []).filter((x) => x.from <= from).at(-1)?.price ?? d.v.price;
  if (!(price > 0)) return { set: { "s.k": (d.s.k || 0) + 1, "s.bills": n } }; const r = await draftInvoice(ctx, { key: `recur:${d._id}:${n}`, departmentId: d.v.departmentId, contactId: d.v.contactId, currency: d.v.currency, lines: [{ description: `${d.v.name}, ${from} to ${d.v.endDate && d.v.endDate < to ? d.v.endDate : to}`, quantity: 1, unitPrice: price }], reference: d.no });
  return r.error ? r : { set: { "s.k": (d.s.k || 0) + 1, "s.bills": n }, invoice: r.invoice, note: r.invoice.invoiceNumber, give: { invoice: madeInvoice(r) } };
}
H.recur = {
  check: async (ctx, v) => (v.endDate && v.endDate <= v.startDate ? fail("The end date is before the start date.") : v.price < 0 ? fail("The price can't be below zero.") : {}),
  view: async (ctx, docs) => docs.map((d) => ({ nextInvoice: nextOf(d), priceNow: (d.s?.prices || []).filter((x) => x.from <= today()).at(-1)?.price ?? d.v.price })),
  a: {
    /** Periods that are already over were billed somewhere else: the first invoice is for the period of today. */
    activate: async (ctx, d) => ({ set: { "s.anchor": d.v.startDate, "s.k": periodOf(d.v.startDate, d.v.every, today()), "s.bills": 0, "s.prices": [{ from: d.v.startDate, price: d.v.price }], "s.pauses": [] } }),
    async bill(ctx, d) { const from = nextOf(d); if (!from || over(d, from)) return fail("There is no next period to invoice.", 409, "ALL_BILLED"); if (from > addDays(today(), 30)) return fail(`The next period starts on ${from}. Its invoice can be made from ${addDays(from, -30)}.`, 409, "TOO_EARLY"); return billOne(ctx, d); },
    async price(ctx, d, i) { if (i.price < 0) return fail("The price can't be below zero."); const last = (d.s?.prices || []).at(-1); if (i.from < (last?.from || d.v.startDate)) return fail(`The new price can start on ${last?.from || d.v.startDate} at the earliest.`); return { set: { "s.prices": [...(d.s.prices || []).filter((x) => x.from !== i.from), { from: i.from, price: i.price }], ...(i.from <= today() ? { "v.price": i.price } : {}) }, note: `${d.v.currency} ${i.price} from ${i.from}` }; },
    pause: async (ctx, d) => ({ set: { "s.pauses": [...(d.s?.pauses || []), { from: today(), to: null }] } }),
    async resume(ctx, d) { const ps = (d.s?.pauses || []).map((p) => (p.to ? p : { ...p, to: today() })); const next = periodStart(d.s.anchor, d.v.every, d.s.k || 0); return { set: { "s.pauses": ps, ...(next < today() ? { "s.anchor": today(), "s.k": 0 } : {}) } }; },
    async cancel(ctx, d, i) { if (i.lastDay < d.v.startDate) return fail("The last day is before the start."); if (d.v.endDate && i.lastDay > d.v.endDate) return fail(`It already ends on ${d.v.endDate}.`); const set = { "s.endedOn": i.lastDay, "s.why": i.why }; return i.lastDay > today() ? { status: d.status, set, note: `Last day ${i.lastDay}` } : { set, note: `Last day ${i.lastDay}` }; },
  },
};
const WHY = { PRICE: "Too expensive", UNUSED: "Not used", OTHER_SUPPLIER: "Went to somebody else", CLOSED: "Closed the business", PAYMENT: "Didn't pay", OTHER: "Other" };
/** Monthly income, new and lost customers for each of the last 12 months. All in US dollars, at today's rate, so a change is a real change. */
REPORTS.finance.subscriptions = async (ctx) => {
  const all = (await find(ctx, "recur", { status: { $ne: "DRAFT" } }, { limit: 20000 })); const rate = {}; for (const cur of new Set(all.map((d) => d.v.currency))) { const u = await usd(1000, cur, today()); if (u.error) return u; rate[cur] = u.usd / 1000; }
  const at = (day) => { const by = new Map(); let mrr = 0; for (const d of all) { const m = monthlyAt(d, day) * rate[d.v.currency]; if (m > 0) { by.set(d.v.contactId, (by.get(d.v.contactId) || 0) + m); mrr += m; } } return { by, mrr }; };
  const t = today(); const list12 = months(addMonths(`${monthOf(t)}-01`, -11), t); let prev = at(addDays(`${list12[0]}-01`, -1)); const rows = [];
  for (const m of list12) { const day = monthEnd(m) > t ? t : monthEnd(m); const now = at(day); let lost = 0; let lostMoney = 0; for (const [c, x] of prev.by) { const y = now.by.get(c) || 0; if (!y) lost += 1; if (y < x - 0.005) lostMoney += x - y; } let fresh = 0; for (const c of now.by.keys()) if (!prev.by.has(c)) fresh += 1; rows.push({ month: m, customers: now.by.size, newCustomers: fresh, lostCustomers: lost, perMonth: r2(now.mrr), lostPct: prev.by.size ? r2((lost / prev.by.size) * 100) : null, lostIncomePct: prev.mrr ? r2((lostMoney / prev.mrr) * 100) : null }); prev = now; }
  const cur = rows.at(-1); const why = {}; for (const d of all) if (d.s?.why && d.s.endedOn >= addDays(t, -365)) why[WHY[d.s.why] || d.s.why] = (why[WHY[d.s.why] || d.s.why] || 0) + 1;
  return { perMonth: cur.perMonth, perYear: r2(cur.perMonth * 12), customers: cur.customers, perCustomer: cur.customers ? r2(cur.perMonth / cur.customers) : null, currency: "USD", rows, whyTheyLeft: Object.entries(why).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count) };
};

// ------------------------------------------------------------------------------------------------ leases
/** Payments that are still to come: on the first day of each period, up to the last day. */
export function leasePayments(v, from = today()) { const out = []; for (let k = 0; k < 1200; k += 1) { const d = periodStart(v.startDate, v.every, k); if (d > v.endDate) break; if (d >= from) out.push(d); } return out; }
export const presentValue = (v, from = today()) => r2(leasePayments(v, from).reduce((a, d) => a + v.payment / (1 + (v.rate || 0) / 100) ** (daysBetween(from, d) / 365), 0));
const decideBy = (v) => addDays(v.endDate, -(v.noticeDays || 0));
H.lease = {
  check: async (ctx, v) => (v.endDate <= v.startDate ? fail("The end date is before the start date.") : !(v.payment > 0) ? fail("Enter a payment above zero.") : v.noticeDays < 0 || v.noticeDays > 1000 ? fail("The notice time isn't valid.") : v.rate < 0 || v.rate > 100 ? fail("The interest rate must be between 0 and 100.") : {}),
  view: async (ctx, docs) => docs.map((d) => { const p = leasePayments(d.v); return { decideBy: decideBy(d.v), paymentsLeft: p.length, leftToPay: r2(p.length * d.v.payment), valueToday: d.v.rate ? presentValue(d.v) : null }; }),
  a: {
    async change(ctx, d, i) { if (!(i.payment > 0)) return fail("Enter a payment above zero."); return { set: { "v.payment": i.payment }, push: { "s.changes": { at: today(), from: d.v.payment, to: i.payment, reason: i.reason } }, note: `${d.v.payment} to ${i.payment}: ${i.reason}` }; },
    async renew(ctx, d, i) { if (i.endDate <= d.v.endDate) return fail(`The new end must be after ${d.v.endDate}.`); if (i.payment != null && !(i.payment > 0)) return fail("Enter a payment above zero."); return { set: { "v.endDate": i.endDate, ...(i.payment != null ? { "v.payment": i.payment } : {}) }, note: `Until ${i.endDate}` }; },
    async end(ctx, d, i) { if (i.date < d.v.startDate || i.date > d.v.endDate) return fail(`Choose a day between ${d.v.startDate} and ${d.v.endDate}.`); return { set: { "s.endedOn": i.date }, note: `${i.date}: ${i.reason}` }; },
  },
};
REPORTS.finance.leases = async (ctx) => {
  const on = await find(ctx, "lease", { status: "ACTIVE" }); const sum = {}; for (const d of on) { const k = `${d.v.side}|${d.v.currency}`; const x = (sum[k] ||= { side: d.v.side === "PAY" ? "You pay" : "You receive", currency: d.v.currency, leases: 0, perYear: 0, stillToCome: 0 }); x.leases += 1; x.perYear = r2(x.perYear + d.v.payment * (12 / EVERY[d.v.every])); x.stillToCome = r2(x.stillToCome + leasePayments(d.v).length * d.v.payment); }
  return { active: on.length, totals: Object.values(sum), decideSoon: on.filter((d) => decideBy(d.v) <= addDays(today(), 90)).sort((a, b) => (decideBy(a.v) < decideBy(b.v) ? -1 : 1)).map((d) => ({ name: d.v.name, with: d.v.party, decideBy: decideBy(d.v), ends: d.v.endDate, payment: d.v.payment, currency: d.v.currency })), note: "For your accountant: rules such as IFRS 16 and ASC 842 can ask you to show leases in the books. Nothing here is posted by itself." };
};

// ------------------------------------------------------------------------------------------------ supplier checks
const MARKS = ["quality", "delivery", "money", "safety"]; const scoreOf = (v) => { const x = MARKS.map((k) => Number(v[k]) || 0).filter(Boolean); return x.length ? r2(x.reduce((a, b) => a + b, 0) / x.length) : null; };
const missing = (v, at = today()) => (v.papers || []).filter((p) => !p.have || (p.validUntil && p.validUntil < at)).map((p) => p.name);
H.supcheck = {
  view: async (ctx, docs) => docs.map((d) => ({ score: scoreOf(d.v), missing: missing(d.v).join(", ") || null })),
  a: {
    async approve(ctx, d, i) { const m = missing(d.v); if (m.length) return fail(`Missing or out of date: ${m.join(", ")}.`, 409, "PAPERS"); if (scoreOf(d.v) === null) return fail("Give at least one mark first."); if (i.until <= today()) return fail("Choose a day in the future."); return { set: { "s.until": i.until, "s.approvedBy": ctx.actorEmail, "s.approvedOn": today() }, note: `Until ${i.until}` }; },
    refuse: async (ctx, d, i) => ({ set: { "s.until": null }, note: i.reason }), again: async () => ({ set: { "s.until": null } }),
  },
};
REPORTS.sourcing.supplierChecks = async (ctx) => {
  const { getOrgCollections, oid, canAccessDepartment } = await import("./kit.js"); const c = await getOrgCollections(); const sup = (await c.suppliers.find({ orgId: oid(ctx.orgId), deletedAt: null, status: "ACTIVE" }, { projection: { name: 1, departmentId: 1 } }).limit(5000).toArray()).filter((s) => !s.departmentId || canAccessDepartment(ctx.membership, s.departmentId)); const by = new Map((await find(ctx, "supcheck", {}, { limit: 10000 })).map((d) => [d.v.supplierId, d]));
  const rows = sup.map((s) => { const d = by.get(sid(s._id)); return { supplier: s.name, state: !d ? "Not checked" : { DRAFT: "Being checked", APPROVED: "Approved", REFUSED: "Refused", EXPIRED: "Check again" }[d.status], score: d ? scoreOf(d.v) : null, until: d?.s?.until || null, missing: d ? missing(d.v).join(", ") || null : null }; }); const n = (x) => rows.filter((r) => r.state === x).length;
  const rank = ["Refused", "Check again", "Not checked", "Being checked", "Approved"]; return { suppliers: rows.length, approved: n("Approved"), notChecked: n("Not checked"), checkAgain: n("Check again"), rows: rows.sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state) || a.supplier.localeCompare(b.supplier)).slice(0, 500) };
};

// ------------------------------------------------------------------------------------------------ project risks
const levelOf = (v) => { const n = Number(v.chance) * Number(v.impact); return n >= 15 ? "HIGH" : n >= 6 ? "MEDIUM" : "LOW"; };
H.prisk = { view: async (ctx, docs) => docs.map((d) => ({ points: Number(d.v.chance) * Number(d.v.impact), level: levelOf(d.v) })) };
REPORTS.projects.risks = async (ctx) => {
  const got = await list(ctx, "prisk", { status: "OPEN", limit: 200 }); if (got.error) return got; const rows = got.items.map((x) => ({ project: got.names[x.projectId] || "", risk: x.title, level: x.level, riskPoints: x.points, owner: x.ownerEmail, reviewOn: x.reviewOn, cost: x.cost || null, currency: x.cost ? x.currency : null })).sort((a, b) => b.riskPoints - a.riskPoints); const n = (l) => rows.filter((r) => r.level === l).length;
  return { open: got.total, high: n("HIGH"), medium: n("MEDIUM"), low: n("LOW"), rows };
};

// ------------------------------------------------------------------------------------------------ every day
export async function dailyMore(ctx) {
  const t = today(); let made = 0; let told = 0; const say = async (o) => { await tell(ctx, { severity: "warning", ...o }); told += 1; }; const move = async (type, d, status, what, more = {}) => { const up = await patch(ctx, type, d._id, { $set: { status, updatedAt: nowIso(), ...more }, $inc: { rev: 1 }, $push: { log: { at: nowIso(), by: "system", what } } }, { status: d.status, rev: d.rev }); if (up) await audit(ctx, type, d._id, `ERP_${status}`, d.status, status); return up; };
  for (let d of await find(ctx, "recur", { status: { $in: ["ACTIVE", "PAUSED"] } }, { limit: 20000 })) {
    for (let i = 0; i < 3 && d?.status === "ACTIVE"; i += 1) { const from = nextOf(d); if (!from || from > t || over(d, from)) break; const r = await billOne(ctx, d); if (!r) break; if (r.error) { await say({ email: d.createdBy, title: `No invoice for ${d.v.name}`, body: r.error, view: "finPlan", id: d._id, key: `erp:recurerr:${d._id}:${from}` }); break; }
      const up = await patch(ctx, "recur", d._id, { $set: { ...r.set, updatedAt: nowIso() }, $inc: { rev: 1 }, $push: { log: { at: nowIso(), by: "system", what: "Draft invoice made", ...(r.note ? { note: r.note } : {}) } } }, { rev: d.rev, status: "ACTIVE" }); if (!up) break; d = { ...up, type: "recur" }; if (r.invoice) { made += 1; await say({ email: d.createdBy, severity: "info", title: `Invoice ready to send: ${d.v.name}`, body: "Check it in Finance and send it.", view: "finance", key: `erp:recur:${d._id}:${from}` }); } }
    if (d && over(d, t)) await move("recur", d, "CANCELLED", "Ended", { "s.endedOn": d.s?.endedOn || d.v.endDate });
  }
  for (const d of await find(ctx, "lease", { status: "ACTIVE" })) { if (d.v.endDate < t) { if (await move("lease", d, "ENDED", "Ended", { "s.endedOn": d.v.endDate })) await say({ email: d.v.ownerEmail || d.createdBy, title: `Lease ended: ${d.v.name}`, body: "Make sure it was returned or renewed.", view: "finPlan", id: d._id, key: `erp:leaseend:${d._id}:${d.v.endDate}` }); } else if (decideBy(d.v) <= addDays(t, 14)) await say({ email: d.v.ownerEmail || d.createdBy, title: `Decide by ${decideBy(d.v)}: ${d.v.name}`, body: `The lease ends on ${d.v.endDate}. Renew it or give notice.`, view: "finPlan", id: d._id, key: `erp:leasesoon:${d._id}:${d.v.endDate}` }); }
  for (const d of await find(ctx, "supcheck", { status: "APPROVED" }, { limit: 10000 })) { const bad = missing(d.v); if ((d.s?.until || "9") < t || bad.length) { if (await move("supcheck", d, "EXPIRED", bad.length ? `Out of date: ${bad.join(", ")}` : "Check again")) await say({ email: d.createdBy, title: "A supplier has to be checked again", body: bad.length ? `Out of date: ${bad.join(", ")}` : "The approval has ended.", view: "sourcing", id: d._id, key: `erp:supcheck:${d._id}:${t}` }); } else { const soon = [d.s.until, ...(d.v.papers || []).map((p) => p.validUntil)].filter(Boolean).sort()[0]; if (soon <= addDays(t, 30)) await say({ email: d.createdBy, title: `A supplier's papers end on ${soon}`, body: "Ask for new ones.", view: "sourcing", id: d._id, key: `erp:supsoon:${d._id}:${soon}` }); } }
  for (const d of await find(ctx, "prisk", { status: "OPEN", "v.reviewOn": { $lte: t, $ne: null } })) await say({ email: d.v.ownerEmail, title: `Look at this risk again: ${d.v.title}`, body: "Is it still open, and does the plan still work?", view: "projectControl", id: d._id, key: `erp:prisk:${d._id}:${d.v.reviewOn}` });
  return { made, told };
}

// src/lib/code/private/plans.js -- paid storage for Inaya Code, the same for companies (Business OS) and dApp spaces.
//
// How a sale works: a manager picks a plan -> we give an invoice number and the open-amount Payoneer link saved in
// Admin > Billing -> they pay, typing that number -> the founder presses "Payment received" -> the storage opens.
// Nothing is charged automatically. When a paid period ends, everything stays readable; only new uploads stop.
// Yearly maintenance (founder, 24 Dec 2026) is part of an order when no paid maintenance year covers its first day.
// Moving to a plan with a higher fee inside that year costs only the difference.
//   orgs.code.plan   = { id, limitBytes, paidUntil, order, feeUntil, feePaid, reminded? }
//   orgs.code.orders = [{ number, plan, interval, months, currency, amount, fee, status: waiting|paid|cancelled, at, by, ... }]
const GB = 1024 ** 3;
export const STORAGE_PLANS = [
  { id: "100gb", name: "100 GB", bytes: 100 * GB, USD: 9, PKR: 2500, fee: 12 },
  { id: "500gb", name: "500 GB", bytes: 500 * GB, USD: 29, PKR: 7500, fee: 12 },
  { id: "1tb", name: "1 TB", bytes: 1024 * GB, USD: 59, PKR: 15000, fee: 12 },
  { id: "5tb", name: "5 TB", bytes: 5120 * GB, USD: 279, PKR: 75000, fee: 24 },
  { id: "10tb", name: "10 TB", bytes: 10240 * GB, USD: 549, PKR: 150000, fee: 48 },
];
export const GRACE_DAYS = 7; const CARD_MIN_USD = 20; // Payoneer refuses card payments under 20 dollars (seen 7 Dec 2026)
const DAY = 86400_000;
/** A year costs 10 months. A small monthly plan is paid a few months at once so the card minimum is reached. */
export function priceOf(plan, interval, currency = "USD") {
  const each = plan[currency]; if (interval === "year") return { months: 12, amount: each * 10 };
  const months = currency === "USD" ? Math.max(1, Math.ceil(CARD_MIN_USD / each)) : 1; return { months, amount: each * months };
}
/** The day an order's period starts: the same plan paid again continues from its end date, another plan starts today. */
const startOf = (paid, planId, now) => (paid?.id === planId && paid.paidUntil > now.toISOString() ? new Date(paid.paidUntil) : now);
const feeCovers = (paid, start) => !!paid?.feeUntil && paid.feeUntil > start.toISOString();
/** What the customer pays: the storage plus the maintenance that is due. amount is the total. */
export function quote(plan, interval, paid, now = new Date()) {
  const { months, amount: storage } = priceOf(plan, interval); const fee = feeCovers(paid, startOf(paid, plan.id, now)) ? Math.max(0, plan.fee - (paid.feePaid || 0)) : plan.fee;
  return { months, storage, fee, amount: storage + fee };
}
const addMonths = (date, n) => { const d = new Date(date); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d; };
export const planLimit = (plan, now) => (plan && +new Date(plan.paidUntil) + GRACE_DAYS * DAY > +now ? plan.limitBytes : 0);
const shown = (o) => ({ number: o.number, plan: o.plan, interval: o.interval, months: o.months, currency: o.currency, amount: o.amount, fee: o.fee || 0, status: o.status, at: o.at, payLink: o.payLink || "" });
/** What the storage screen needs. Orders and prices only for people who can buy. */
export function planView(c) {
  const p = c.paid.plan; const out = { plan: p ? { id: p.id, name: STORAGE_PLANS.find((x) => x.id === p.id)?.name, paidUntil: p.paidUntil, active: !!planLimit(p, c.d.now()) } : null };
  if (c.manager && c.d.sales) Object.assign(out, { order: c.paid.orders.filter((o) => o.status === "waiting").map(shown).at(-1) || null, prices: STORAGE_PLANS.map((x) => ({ id: x.id, name: x.name, month: quote(x, "month", p, c.d.now()), year: quote(x, "year", p, c.d.now()) })) });
  return out;
}
export const planActions = {
  async "plan.order"(c) {
    c.needManager(); if (!c.d.sales) c.no(503, "Paid storage is not on sale yet.", "NOT_ON_SALE");
    const plan = STORAGE_PLANS.find((x) => x.id === c.body.plan) || c.no(400, "Choose a storage size."); const interval = ["month", "year"].includes(c.body.interval) ? c.body.interval : c.no(400, "Choose monthly or yearly.");
    if ((c.vault.usedBytes || 0) > plan.bytes) c.no(409, "You already use more than this plan holds. Choose a bigger one.");
    if (c.paid.orders.filter((o) => o.at > new Date(+c.d.now() - DAY).toISOString()).length >= 5) c.no(429, "That's a lot of orders in one day. Write to contact@inayanetwork.com and we'll help.");
    const { number, payLink } = await c.d.sales.open(); const order = { number, plan: plan.id, interval, currency: "USD", ...quote(plan, interval, c.paid.plan, c.d.now()), status: "waiting", at: c.now, by: c.email, payLink };
    const kept = c.paid.orders.map((o) => (o.status === "waiting" ? { ...o, status: "cancelled", closedAt: c.now } : o)).slice(-49); // one open order at a time
    await c.change({ $set: { "code.orders": [...kept, order] } }); await c.log("code.plan.ordered", { number, plan: plan.id, interval });
    await c.d.sales.tell?.({ order, planName: plan.name, name: c.company, email: c.email }); return { order: shown(order) };
  },
  async "plan.cancel"(c) {
    c.needManager(); if (!c.paid.orders.some((o) => o.number === c.body.number && o.status === "waiting")) c.no(404, "This order is already closed.");
    await c.change({ $set: { "code.orders": c.paid.orders.map((o) => (o.number === c.body.number ? { ...o, status: "cancelled", closedAt: c.now } : o)) } }); return { cancelled: true };
  },
};

/* ---- the founder's side (Admin > Billing). `books` = [{ kind, orgs }], one per place orders can live. ---- */
export async function listOrders(books) {
  const out = [];
  for (const b of books) for (const o of await b.orgs.find({ "code.orders.0": { $exists: true } }, { projection: { name: 1, "code.orders": 1, "code.plan": 1 } }).limit(500).toArray()) for (const x of o.code.orders) out.push({ ...shown(x), by: x.by, paidAt: x.paidAt || null, reference: x.reference || "", kind: b.kind, buyer: o.name || "", planName: STORAGE_PLANS.find((p) => p.id === x.plan)?.name || x.plan, paidUntil: o.code.plan?.paidUntil || null });
  return out.sort((a, b) => (a.status === "waiting") === (b.status === "waiting") ? b.at.localeCompare(a.at) : a.status === "waiting" ? -1 : 1).slice(0, 200);
}
/** "Payment received": opens the storage. The same plan paid again continues from its end date; another plan starts today. */
export async function closeOrder(books, { number, paid, reference = "" }, now = new Date()) {
  for (const b of books) {
    const o = await b.orgs.findOne({ "code.orders": { $elemMatch: { number, status: "waiting" } } }, { projection: { name: 1, "code.orders": 1, "code.plan": 1, "code.vault.rev": 1 } }); if (!o) continue;
    const x = o.code.orders.find((y) => y.number === number); const plan = STORAGE_PLANS.find((p) => p.id === x.plan); const at = now.toISOString(); const old = o.code.plan; const start = startOf(old, x.plan, now); const until = addMonths(start, x.months); const covered = feeCovers(old, start);
    const orders = o.code.orders.map((y) => (y.number === number ? { ...y, status: paid ? "paid" : "cancelled", ...(paid ? { paidAt: at, reference: String(reference).slice(0, 80) } : { closedAt: at }) } : y));
    const r = await b.orgs.updateOne({ _id: o._id, "code.vault.rev": o.code.vault.rev, "code.orders": { $elemMatch: { number, status: "waiting" } } }, { $set: { "code.orders": orders, ...(paid ? { "code.plan": { id: plan.id, limitBytes: plan.bytes, paidUntil: until.toISOString(), order: number, ...(covered ? { feeUntil: old.feeUntil, feePaid: (old.feePaid || 0) + (x.fee || 0) } : { feeUntil: addMonths(start, 12).toISOString(), feePaid: x.fee || 0 }) } } : {}) }, $inc: { "code.vault.rev": 1 } });
    if (!r.matchedCount) return { error: "Someone changed this at the same time. Try again.", status: 409 };
    return { ok: true, number, by: x.by, planName: plan.name, paidUntil: paid ? until.toISOString() : null };
  }
  return { error: "Order not found, or already closed.", status: 404 };
}
/** Plans that end within a week and whose owner hasn't been told. Marks them, so each period is reminded once. */
export async function dueReminders(books, now = new Date()) {
  const out = [];
  for (const b of books) for (const o of await b.orgs.find({ "code.plan.paidUntil": { $gt: now.toISOString(), $lt: new Date(+now + 7 * DAY).toISOString() }, "code.plan.reminded": { $ne: true } }, { projection: { name: 1, "code.plan": 1, "code.orders": 1 } }).limit(200).toArray()) {
    const r = await b.orgs.updateOne({ _id: o._id, "code.plan.paidUntil": o.code.plan.paidUntil, "code.plan.reminded": { $ne: true } }, { $set: { "code.plan.reminded": true } });
    if (r.matchedCount) out.push({ kind: b.kind, name: o.name, to: o.code.orders?.find((x) => x.number === o.code.plan.order)?.by || "", planName: STORAGE_PLANS.find((p) => p.id === o.code.plan.id)?.name, paidUntil: o.code.plan.paidUntil });
  }
  return out;
}

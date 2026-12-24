// src/lib/invoiceBalance.js
//
// What a customer still owes on an invoice: its total, less the approved payments linked to it and less any deposit taken
// on the sales order it came from. One place for every screen that shows a balance (finance reports, home, ageing,
// customer portal), so they agree with each other and with the ledger. Only money in the invoice's own currency counts.

import { getOrgCollections, toObjectId } from "./orgs.js";

const cents = (n) => Math.round((Number(n) || 0) * 100);
const id = (v) => String(v);
export const isOpenInvoice = (i) => i.status === "SENT" || i.status === "OVERDUE";

/** Map of invoice id -> amount received so far, in the invoice's currency. */
export async function receivedByInvoice(orgId, list) {
  const out = new Map(); const open = (list || []).filter(isOpenInvoice); if (!open.length) return out;
  const { payments, salesOrders } = await getOrgCollections(); const org = toObjectId(orgId); const cur = new Map(open.map((i) => [id(i._id), i.currency || "USD"])); const ids = open.map((i) => i._id);
  const [pays, orders] = await Promise.all([
    payments.find({ orgId: org, relatedInvoiceId: { $in: ids }, direction: "INCOMING", status: "APPROVED", deletedAt: null }, { projection: { relatedInvoiceId: 1, amount: 1, currency: 1 } }).toArray(),
    salesOrders.find({ orgId: org, invoiceId: { $in: ids }, "payments.0": { $exists: true } }, { projection: { invoiceId: 1, currency: 1, payments: 1 } }).toArray(),
  ]);
  const add = (k, c, minor) => { if (cur.get(k) === (c || "USD")) out.set(k, (out.get(k) || 0) + minor); };
  for (const p of pays) add(id(p.relatedInvoiceId), p.currency, cents(p.amount));
  for (const o of orders) add(id(o.invoiceId), o.currency, o.payments.reduce((n, p) => n + (p.kind === "REFUND" ? -p.amountMinor : p.amountMinor), 0));
  for (const [k, v] of out) out.set(k, Math.max(0, v) / 100);
  return out;
}

/** Amount still owed on one invoice. Paid, cancelled and draft invoices owe nothing; an overpayment never goes below zero. */
export function balanceOf(invoice, received = 0) {
  return isOpenInvoice(invoice) ? Math.max(0, cents(invoice.total) - cents(received)) / 100 : 0;
}

/** { PKR: 1200.5, USD: 40 } -- amounts in different currencies are never added together. */
export function sumByCurrency(rows, amount) {
  const m = {}; for (const r of rows) { const c = r.currency || "USD"; m[c] = (m[c] || 0) + cents(amount(r)); }
  return Object.fromEntries(Object.entries(m).map(([c, v]) => [c, v / 100]));
}

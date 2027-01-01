// src/lib/invoiceFigures.js
//
// The money lines of an invoice for paper: subtotal, discount, tax, shipping, fees, total, already paid and still to pay. The saved total
// is always the truth. The lines between are worked out with the same calculation used when the invoice was saved, and are only shown
// when they add up to that saved total; otherwise the difference is shown as one line instead of a guess.

import { calculateDocument } from "./documentAutomation/calculations.js";
import { receivedByInvoice, balanceOf } from "./invoiceBalance.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Pure. */
export function invoiceFigures(inv, defaultTaxPercent = 0) {
  const t = inv.documentTerms || {}; const total = Number(inv.total) || 0;
  for (const tax of [...new Set([t.taxPercent ?? inv.taxPercent ?? defaultTaxPercent ?? 0, 0])]) {
    try {
      const c = calculateDocument({ currency: inv.currency || "USD", lineItems: inv.lineItems, invoiceDiscountPercent: t.discountPercent || 0, invoiceDiscountAmount: t.discountAmount || 0, taxPercent: tax, shippingAmount: t.shippingAmount ?? inv.shippingAmount ?? 0, feeAmount: t.feeAmount || 0 });
      if (Math.abs(c.grandTotal - total) < 0.005) return { lines: c.lineItems.map((l) => ({ ...l, taxRate: l.taxRate ?? tax })), subtotal: c.subtotal, discount: c.invoiceDiscount, tax: c.totalTax, taxRate: c.lineTaxTotal ? null : tax, shipping: c.shipping, fees: c.fees, other: 0, total };
    } catch { /* lines that can't be worked out again: shown as saved, below */ }
  }
  const lines = (inv.lineItems || []).map((l) => ({ description: l.description, sku: l.sku || null, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), lineDiscount: 0, lineNet: r2(l.quantity * l.unitPrice), taxRate: null }));
  const subtotal = Number(inv.subtotal ?? total); const tax = r2(inv.taxTotal);
  return { lines, subtotal, discount: 0, tax, taxRate: null, shipping: 0, fees: 0, other: r2(total - subtotal - tax), total };
}

/** What was paid and what is still to pay. A draft owes its whole total once it is sent; a cancelled invoice has neither. */
export async function invoicePaid(orgId, inv) {
  if (inv.status === "CANCELLED") return { paid: 0, due: null };
  if (inv.status === "DRAFT") return { paid: 0, due: Number(inv.total) || 0 };
  const due = balanceOf(inv, (await receivedByInvoice(orgId, [inv])).get(String(inv._id)) || 0);
  return { paid: r2(inv.total - due), due };
}

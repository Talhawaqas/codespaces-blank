// app/api/orgs/procurement/orders/[orderId]/print/route.js
//
// GET /api/orgs/procurement/orders/:orderId/print?orgId=
// A print-styled page for one purchase order, like the invoice's own print page: the browser's Print dialog prints it or
// saves it as a PDF. Same access rule as opening the order. The supplier's internal notes are never printed.

import { getOrgCollections, ensureOrgIndexes, requireMembership, canAccessDepartment, toObjectId } from "../../../../../../../lib/orgs.js";
import { computePoTotals } from "../../../../../../../lib/purchase-order-totals.js";
import { documentBrand } from "../../../../../../../lib/branding/branding.js";
import { badInput } from "../../../../../../../lib/badInput.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n, cur) => `${esc(cur)} ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d) => { const t = new Date(d); return d && !Number.isNaN(t.getTime()) ? t.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : ""; };
const text = (msg, status) => new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

export async function GET(req, { params }) {
  try {
    const { orderId } = await params;
    const orgId = new URL(req.url).searchParams.get("orgId");
    if (!orgId) return text("orgId is required.", 400);
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return text(auth.error, auth.status);

    const { purchaseOrders, suppliers, orgs, departments } = await getOrgCollections();
    const org_ = toObjectId(orgId);
    const po = await purchaseOrders.findOne({ _id: toObjectId(orderId), orgId: org_, deletedAt: null });
    if (!po) return text("Purchase order not found.", 404);
    if (!canAccessDepartment(auth.membership, po.departmentId)) return text("You don't have permission to do that.", 403);

    const [org, supplier, department, brand] = await Promise.all([
      orgs.findOne({ _id: org_ }, { projection: { name: 1 } }),
      suppliers.findOne({ _id: po.supplierId, orgId: org_ }),
      departments.findOne({ _id: po.departmentId, orgId: org_ }, { projection: { name: 1 } }),
      documentBrand(orgId).catch(() => ({})),
    ]);
    const cur = po.currency || "USD";
    const t = computePoTotals(po);
    const accent = /^#[0-9a-fA-F]{6}$/.test(brand?.accent || "") ? brand.accent : "#0f172a";
    const number = `PO-${String(po._id).slice(-8).toUpperCase()}`;
    const rows = (po.items || []).map((i) => `<tr><td>${esc(i.description)}${i.sku ? `<div class="muted">${esc(i.sku)}</div>` : ""}</td><td class="num">${esc(i.quantity)}</td><td class="num">${i.unitPrice == null ? "—" : money(i.unitPrice, cur)}</td><td class="num">${i.unitPrice == null ? "—" : money((Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), cur)}</td></tr>`).join("");

    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Purchase order ${number}</title>
<style>
  body { font-family: -apple-system, Arial, sans-serif; color: #0f172a; background: #fff; margin: 0 auto; padding: 32px; max-width: 800px; }
  .toolbar { display: flex; justify-content: flex-end; margin-bottom: 24px; }
  .toolbar button { font: inherit; font-weight: 700; font-size: 14px; padding: 12px 18px; border-radius: 8px; border: none; background: #0f766e; color: #fff; cursor: pointer; }
  header, .parties { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 24px; }
  header { border-bottom: 2px solid ${accent}; padding-bottom: 16px; }
  h1 { font-size: 22px; margin: 0 0 4px; color: ${accent}; }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #475569; margin: 0 0 6px; }
  p { margin: 0 0 4px; font-size: 13px; } .muted { color: #475569; font-size: 12px; } .right { text-align: right; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #e2e8f0; font-size: 13px; overflow-wrap: anywhere; }
  th { font-size: 11px; text-transform: uppercase; color: #475569; } .num { text-align: right; } tr { break-inside: avoid; }
  .totals { margin-left: auto; width: 280px; max-width: 100%; break-inside: avoid; }
  .totals div { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; }
  .totals .grand { font-weight: 700; font-size: 16px; border-top: 2px solid ${accent}; margin-top: 6px; padding-top: 8px; }
  @media print { .toolbar { display: none; } body { padding: 0; max-width: none; } }
</style></head>
<body>
  <div class="toolbar"><button onclick="window.print()">Print / Save as PDF</button></div>
  <header>
    <div>${brand?.logoDataUrl ? `<img src="${esc(brand.logoDataUrl)}" alt="" style="max-height:56px;max-width:200px;object-fit:contain;margin-bottom:6px;display:block">` : ""}<h1>${esc(org?.name || "")}</h1><p class="muted">Purchase order</p></div>
    <div class="right"><p class="muted">Order number</p><p><strong>${number}</strong></p></div>
  </header>
  <div class="parties">
    <div><h2>Supplier</h2><p><strong>${esc(supplier?.name || "—")}</strong></p>${supplier?.contactEmail || supplier?.email ? `<p class="muted">${esc(supplier.contactEmail || supplier.email)}</p>` : ""}${supplier?.phone ? `<p class="muted">${esc(supplier.phone)}</p>` : ""}</div>
    <div class="right">${department?.name ? `<p class="muted">Department: ${esc(department.name)}</p>` : ""}<p class="muted">Date: ${day(po.createdAt)}</p>${po.expectedDeliveryDate ? `<p class="muted">Expected delivery: ${day(po.expectedDeliveryDate)}</p>` : ""}<p class="muted">Status: ${esc(String(po.status || "").replace(/_/g, " "))}</p></div>
  </div>
  <table><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="totals">
    <div><span>Subtotal</span><span>${money(t.subtotal, cur)}</span></div>
    ${t.taxAmount ? `<div><span>Tax (${t.taxRate}%)</span><span>${money(t.taxAmount, cur)}</span></div>` : ""}
    ${t.shippingCost ? `<div><span>Shipping</span><span>${money(t.shippingCost, cur)}</span></div>` : ""}
    <div class="grand"><span>Total</span><span>${money(t.total, cur)}</span></div>
  </div>
</body></html>`;
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/procurement/orders/[orderId]/print GET failed:", err);
    return text("Could not open the print page.", 500);
  }
}

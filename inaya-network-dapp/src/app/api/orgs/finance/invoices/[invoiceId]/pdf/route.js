// app/api/orgs/finance/invoices/[invoiceId]/pdf/route.js
//
// GET /api/orgs/finance/invoices/:invoiceId/pdf?orgId= — Business
// Workspace Remaining Features SOW, "PDF Invoice Generation + Printing."
//
// Returns a full, print-styled HTML document (not JSON) rather than a
// generated binary PDF -- no PDF library exists anywhere in this app
// (confirmed before writing this), and the browser's own Print dialog
// already gives both "print to a real printer" and "save as PDF" from the
// exact same page, with zero new dependency. The saved total is
// the truth; the lines between (discount, tax, shipping) come from
// invoiceFigures.js and are only shown when they add up to that total.
// Who sends the invoice, how to pay and the terms come from Document
// settings (billing profile).

import { getOrgCollections, ensureOrgIndexes, requireMembership, canAccessDepartment, canAccessFinance, toObjectId } from "../../../../../../../lib/orgs.js";
import { isSupportedCurrency } from "../../../../../../../lib/currency.js";
import { convertAt } from "../../../../../../../lib/fx-rates.js";
import { badInput } from "../../../../../../../lib/badInput.js";
import { documentBrand } from "../../../../../../../lib/branding/branding.js";
import { getDocumentSettings, addressLines, addressesDiffer } from "../../../../../../../lib/documentAutomation/settings.js";
import { invoiceFigures, invoicePaid } from "../../../../../../../lib/invoiceFigures.js";

const STATUS = { DRAFT: "Draft", SENT: "Sent", OVERDUE: "Overdue", PAID: "Paid", CANCELLED: "Cancelled" };
const showDay = (d) => { const t = new Date(d); return d && !Number.isNaN(t.getTime()) ? t.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—"; };

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtMoney(amount, currency) {
  return `${currency} ${Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export async function GET(req, { params }) {
  params = await params; // Next.js 15: params is a Promise (SQA 17 Nov 2026)
  try {
    const { invoiceId } = params;
    const { searchParams } = new URL(req.url);
    const orgId = searchParams.get("orgId");
    const displayCurrency = searchParams.get("displayCurrency");
    if (!orgId) return new Response("orgId is required.", { status: 400 });

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return new Response(auth.error, { status: auth.status });
    if (!canAccessFinance(auth.membership)) return new Response("You don't have finance access.", { status: 403 });

    const { invoices, orgs, crmContacts, departments } = await getOrgCollections();
    const orgObjectId = toObjectId(orgId);
    const invoice = await invoices.findOne({ _id: toObjectId(invoiceId), orgId: orgObjectId, deletedAt: null });
    if (!invoice) return new Response("Invoice not found.", { status: 404 });
    if (!canAccessDepartment(auth.membership, invoice.departmentId)) return new Response("You don't have access to this department.", { status: 403 });

    const [org, contact, department] = await Promise.all([
      orgs.findOne({ _id: orgObjectId }),
      crmContacts.findOne({ _id: invoice.contactId, orgId: orgObjectId }),
      departments.findOne({ _id: invoice.departmentId, orgId: orgObjectId }),
    ]);

    let conversionRow = "";
    if (displayCurrency && isSupportedCurrency(displayCurrency) && displayCurrency !== invoice.currency) {
      const result = await convertAt(invoice.total, invoice.currency, displayCurrency);
      conversionRow = result.error
        ? `<p class="muted">Converted total unavailable: ${escapeHtml(result.error)}</p>`
        : `<p class="muted">≈ ${fmtMoney(result.convertedAmount, displayCurrency)} at ${result.rate.toFixed(4)} (${result.source?.startsWith("live:") ? `daily market rate as of ${result.ratesAsOf}` : `reference rate as of ${result.ratesAsOf}, not a live rate`})</p>`;
    }

    // Logo and colour: Document settings first, otherwise the company's published Customization Studio kit.
    const [kit, bp] = await Promise.all([documentBrand(orgId).catch(() => ({})), getDocumentSettings(orgId).then((x) => x.billingProfile || {}).catch(() => ({}))]);
    const own = bp.logo?.dataBase64 && /^image\/(png|jpeg|webp)$/.test(bp.logo.contentType || "") ? `data:${bp.logo.contentType};base64,${bp.logo.dataBase64}` : null;
    const brand = { logoDataUrl: own || kit?.logoDataUrl, accent: /^#[0-9a-fA-F]{6}$/.test(bp.brandColor || "") ? bp.brandColor : kit?.accent };

    const cur = invoice.currency; const ex = invoice.documentTerms || {}; const fig = invoiceFigures(invoice, bp.defaultTaxPercent); const { paid, due } = await invoicePaid(orgId, invoice);
    const rows = fig.lines.map((l) => `
      <tr>
        <td>${escapeHtml(l.description)}${l.sku ? `<div class="muted">${escapeHtml(l.sku)}</div>` : ""}${l.lineDiscount ? `<div class="muted">Discount ${fmtMoney(l.lineDiscount, cur)}</div>` : ""}</td>
        <td class="num">${escapeHtml(l.quantity)}</td>
        <td class="num">${fmtMoney(l.unitPrice, cur)}</td>
        <td class="num">${fmtMoney(l.lineNet, cur)}</td>
      </tr>`).join("");
    const line = (v, label = "") => (v ? `<p class="muted">${label ? `${escapeHtml(label)}: ` : ""}${escapeHtml(v)}</p>` : "");
    const block = (title, v) => (v ? `<section><h2>${title}</h2><p class="pre">${escapeHtml(v)}</p></section>` : "");
    const sum = (label, v) => `<div><span>${label}</span><span>${v}</span></div>`;
    const seller = bp.legalName || org?.name || ""; const buyer = contact?.name || "Unknown contact"; const ship = ex.shippingAddress || contact?.shippingAddress;
    const shipLines = ship && addressesDiffer(contact?.billingAddress, ship) ? addressLines(ship) : [];
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Invoice ${escapeHtml(invoice.invoiceNumber)}</title>
<style>
  body { font-family: -apple-system, Arial, sans-serif; color: #0f172a; background: #fff; margin: 0 auto; padding: 32px; max-width: 800px; }
  .toolbar { display: flex; justify-content: flex-end; margin-bottom: 24px; }
  .toolbar button { font: inherit; font-weight: 700; font-size: 14px; padding: 12px 18px; border-radius: 8px; border: none; background: #0f766e; color: #fff; cursor: pointer; }
  header, .parties { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; margin-bottom: 24px; }
  header { border-bottom: 2px solid ${brand.accent || "#0f172a"}; padding-bottom: 16px; }
  header > div, .parties > div { min-width: 0; overflow-wrap: anywhere; }
  h1 { font-size: 22px; margin: 0 0 4px; color: ${brand.accent || "#0f172a"}; }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; margin: 0 0 6px; }
  p { margin: 0 0 4px; font-size: 13px; } .muted { color: #475569; font-size: 12px; } .right { text-align: right; } .pre { white-space: pre-line; overflow-wrap: anywhere; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #e2e8f0; font-size: 13px; overflow-wrap: anywhere; }
  th { font-size: 11px; text-transform: uppercase; color: #475569; } .num { text-align: right; } tr { break-inside: avoid; }
  .totals { margin-left: auto; width: 300px; max-width: 100%; break-inside: avoid; }
  .totals div { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; font-size: 13px; }
  .totals .grand { font-weight: 700; font-size: 16px; border-top: 2px solid ${brand.accent || "#0f172a"}; margin-top: 6px; padding-top: 8px; }
  section { margin-top: 20px; break-inside: avoid; }
  footer { margin-top: 28px; border-top: 1px solid #e2e8f0; padding-top: 10px; }
  .status { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #e2e8f0; margin-top: 4px; }
  @media print { .toolbar { display: none; } body { padding: 0; max-width: none; } }
</style></head>
<body>
  <div class="toolbar"><button onclick="window.print()">Print / Save as PDF</button></div>
  <header>
    <div>${brand.logoDataUrl ? `<img src="${escapeHtml(brand.logoDataUrl)}" alt="" style="max-height:56px;max-width:200px;object-fit:contain;margin-bottom:6px;display:block">` : ""}<h1>${escapeHtml(seller)}</h1>
      ${(bp.address ? addressLines(bp.address) : []).map((l) => line(l)).join("")}${line(bp.taxId, bp.taxLabel || "Tax ID")}${line(bp.email, "Email")}${line(bp.phone, "Phone")}${line(bp.website)}</div>
    <div class="right"><p class="muted">Invoice number</p><p><strong>${escapeHtml(invoice.invoiceNumber)}</strong></p>
      <p class="muted">Date: ${showDay(invoice.issueDate)}</p><p class="muted">Due: ${showDay(invoice.dueDate)}</p>
      ${line(invoice.poNumber, "Your order number")}${line(invoice.reference, "Reference")}${line(department?.name, "Department")}<span class="status">${STATUS[invoice.status] || escapeHtml(invoice.status)}</span></div>
  </header>
  <div class="parties">
    <div><h2>Bill to</h2><p><strong>${escapeHtml(buyer)}</strong></p>${contact?.company && contact.company !== buyer ? line(contact.company) : ""}${addressLines(contact?.billingAddress).map((l) => line(l)).join("")}${line(contact?.taxId, "Tax ID")}${line(contact?.email, "Email")}${line(contact?.phone, "Phone")}</div>
    ${shipLines.length ? `<div class="right"><h2>Deliver to</h2>${shipLines.map((l) => line(l)).join("")}</div>` : ""}
  </div>
  <table>
    <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    ${sum("Subtotal", fmtMoney(fig.subtotal, cur))}
    ${fig.discount ? sum("Discount", `-${fmtMoney(fig.discount, cur)}`) : ""}
    ${fig.tax ? sum(fig.taxRate ? `Tax (${fig.taxRate}%)` : "Tax", fmtMoney(fig.tax, cur)) : ""}
    ${fig.shipping ? sum("Shipping", fmtMoney(fig.shipping, cur)) : ""}
    ${fig.fees ? sum("Fees", fmtMoney(fig.fees, cur)) : ""}
    ${fig.other ? sum("Other charges", fmtMoney(fig.other, cur)) : ""}
    <div class="grand"><span>Total</span><span>${fmtMoney(fig.total, cur)}</span></div>
    ${paid ? sum("Already paid", fmtMoney(paid, cur)) : ""}
    ${paid && due !== null ? `<div class="grand"><span>Still to pay</span><span>${fmtMoney(due, cur)}</span></div>` : ""}
  </div>
  ${conversionRow}
  ${block("Payment terms", invoice.paymentTerms || contact?.paymentTerms || bp.defaultPaymentTerms)}
  ${due ? block("How to pay", bp.paymentDetails) : ""}
  ${block("Notes", invoice.notes)}
  ${block("Terms", ex.terms || invoice.terms || bp.defaultTerms)}
  ${bp.footerNote ? `<footer class="muted">${escapeHtml(bp.footerNote)}</footer>` : ""}
</body></html>`;

    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/finance/invoices/[invoiceId]/pdf GET failed:", err);
    return new Response("Could not generate the invoice.", { status: 500 });
  }
}

// src/lib/invoicing.js
//
// Invoice portal for package requests (founder request, 16 Nov 2026). On /admin/billing the founder
// saves the payment channels once (bank account, NayaPay), then for each request presses
// "Email invoice": an invoice number is assigned, a PDF is generated with the amount and the payment
// details for the method the customer chose, and it is emailed to the customer (replies go to
// contact@). Settings and the invoice counter live in the existing _meta collection (no new
// collections: the database is near its collection limit); invoices are recorded on the request.

import PDFDocument from "pdfkit";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { PLANS, packageName } from "./orgPlans.js";
import { INAYA_LOGO_PNG } from "./invoiceLogo.js";
import { sendEmail } from "./email.js";
import { ACTIVATION_INBOX, PAYMENT_METHODS } from "./billingRequests.js";

const CHANNELS_ID = "billingPaymentChannels";
const COUNTER_ID = "invoiceCounter";
const DUE_DAYS = 7;

// bankUsd / bankEur / bankGbp: the receiving accounts (e.g. Payoneer) invoices in that currency show; empty = the main bank.
const INTL_BANK = ["bankName", "accountTitle", "accountNumber", "iban", "swift", "routingNumber", "sortCode", "bankAddress"];
const FIELDS = {
  bank: ["bankName", "accountTitle", "accountNumber", "iban", "swift", "branch"],
  bankUsd: INTL_BANK, bankEur: INTL_BANK, bankGbp: INTL_BANK,
  nayapay: ["accountName", "nayapayId", "iban"],
  payoneer: ["link", "linkEur", "linkGbp"], // open-amount ("My payer") Payoneer links: USD (also PKR invoices), EUR, GBP
  issuer: ["name", "address", "email", "phone"],
};

async function meta() {
  const { db } = await getOrgCollections();
  return db.collection("_meta");
}

/** The saved payment details (empty strings when not set yet). */
export async function getPaymentChannels() {
  const doc = (await (await meta()).findOne({ _id: CHANNELS_ID })) || {};
  const out = {};
  for (const [group, keys] of Object.entries(FIELDS)) out[group] = Object.fromEntries(keys.map((k) => [k, doc[group]?.[k] || ""]));
  if (!out.issuer.name) out.issuer.name = "Inaya Network";
  if (!out.issuer.email) out.issuer.email = ACTIVATION_INBOX;
  out.note = doc.note || "";
  out.updatedAt = doc.updatedAt || null;
  return out;
}

export async function savePaymentChannels(input = {}) {
  const clean = (v, max = 120) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
  const set = { updatedAt: new Date().toISOString(), note: String(input.note ?? "").trim().slice(0, 500) };
  for (const [group, keys] of Object.entries(FIELDS)) set[group] = Object.fromEntries(keys.map((k) => [k, clean(input[group]?.[k], group === "issuer" && k === "address" ? 300 : 120)]));
  const links = Object.fromEntries(FIELDS.payoneer.map((k) => [k, cleanPayLink(input.payoneer?.[k])]));
  if (Object.values(links).includes(null)) return { error: "Payment links must be Payoneer links (https://…payoneer.com/…)." };
  set.payoneer = links;
  await (await meta()).updateOne({ _id: CHANNELS_ID }, { $set: set }, { upsert: true });
  return getPaymentChannels();
}

/** The three "Buy now" links for the package cards (USD, EUR, GBP); "" where none is saved. */
export async function publicBuyLinks() {
  const { payoneer } = await getPaymentChannels();
  return { USD: payoneer.link || "", EUR: payoneer.linkEur || "", GBP: payoneer.linkGbp || "" };
}

/** A Payoneer payment link (https on payoneer.com only, since it is printed on invoices); "" when empty, null when invalid. */
export function cleanPayLink(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  let u; try { u = new URL(s); } catch { return null; }
  return u.protocol === "https:" && /(^|\.)payoneer\.com$/i.test(u.hostname) && s.length <= 500 ? u.toString() : null;
}

// The Payoneer account invoices and the billing page show: the currency's own receiving account if saved, else the
// Payoneer account (owner, 7 Dec 2026: Payoneer replaces the local bank for every customer). Null when none is saved.
/** The card-payment link for an invoice currency: the EUR / GBP link, else the USD one. */
// Payoneer payment links are single-use (owner, 8 Dec 2026), so each invoice carries its own link, pasted on
// /admin/billing for that request (request.paymentLink). No shared link is shown anywhere.
export const payLinkFor = (r) => r?.paymentLink || "";

export function payoneerAccount(channels, currency) {
  const ok = (b) => b && b.bankName && (b.accountNumber || b.iban);
  const own = channels[{ USD: "bankUsd", EUR: "bankEur", GBP: "bankGbp" }[currency]] || null;
  return ok(own) ? own : ok(channels.bankUsd) ? channels.bankUsd : null;
}

function channelReady(channels, method) {
  if (method === "nayapay") return !!(channels.nayapay.accountName && (channels.nayapay.nayapayId || channels.nayapay.iban));
  return !!(channels.bank.bankName && channels.bank.accountTitle && (channels.bank.accountNumber || channels.bank.iban));
}

export async function nextInvoiceNumber() {
  const year = new Date().getUTCFullYear();
  const r = await (await meta()).findOneAndUpdate({ _id: COUNTER_ID }, { $inc: { [`y${year}`]: 1 } }, { upsert: true, returnDocument: "after" });
  const n = (r?.value ?? r)?.[`y${year}`] || 1;
  return `INV-${year}-${String(n).padStart(4, "0")}`;
}

// The PDF font (built-in Helvetica) is Latin-only, so EUR / GBP are written as codes: "EUR 1,990.00".
const money = (currency, n) => (currency === "PKR" ? `PKR ${Math.round(n).toLocaleString("en-US")}` : `${currency === "EUR" || currency === "GBP" ? `${currency} ` : "$"}${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const ascii = (s) => String(s ?? "").replace(/[^\x20-\x7E]/g, "?"); // built-in Helvetica is Latin only

/** Line items and total for a request paid for `months` months (or one year for yearly requests). */
export function invoiceLines(r, months = 1) {
  const plan = PLANS[r.planId];
  const currency = r.currency || "PKR";
  const per = currency === "PKR" ? r.amountPkr : (r.amount ?? r.amountUsd);
  const periods = r.interval === "year" ? 1 : Math.max(1, Math.min(24, Number(months) || 1));
  const label = `${plan ? packageName(r.planId, r.addOns) : r.planId} package${r.extraUsers ? ` with ${r.extraUsers} extra users` : ""}${r.pilot ? " (pilot offer, 30% off the first year)" : ""}`;
  const lines = [{ description: `${label}, ${r.interval === "year" ? "1 year" : `${periods} month${periods > 1 ? "s" : ""}`}`, quantity: periods, unit: per, amount: per * periods }];
  if (r.setupFeePkr && currency === "PKR") lines.push({ description: "One-time setup", quantity: 1, unit: r.setupFeePkr, amount: r.setupFeePkr });
  const setupIntl = currency === "USD" ? r.setupFeeUsd : ["EUR", "GBP"].includes(currency) ? r.setupFee : 0;
  if (setupIntl) lines.push({ description: r.planId === "enterprise" ? "One-time setup: data migration and configuration" : "One-time setup: data import, configuration and training", quantity: 1, unit: setupIntl, amount: setupIntl });
  return { currency, lines, total: lines.reduce((a, l) => a + l.amount, 0), periods };
}

/** Payoneer's card minimum per payment (seen on the payment page, 7 Dec 2026): below it the card link is left off. */
export const CARD_MIN = { USD: 20, EUR: 20, GBP: 20, PKR: Infinity };
/** Fewest months (up to 24) whose invoice reaches the card minimum, e.g. 3 for monthly Starter at 7.99 (owner decision 8 Dec
 *  2026: small monthly packages are billed a few months at once so they can be paid by card). null: card isn't possible. */
export function cardMinMonths(r) {
  const currency = r.currency || "PKR"; const min = CARD_MIN[currency] ?? Infinity;
  if (!Number.isFinite(min) || r.paymentMethod === "nayapay") return null;
  if (r.interval === "year") return invoiceLines(r, 1).total >= min ? 1 : null;
  for (let m = 1; m <= 24; m++) if (invoiceLines(r, m).total >= min) return m;
  return null;
}
const cardLinkFor = (r, currency, total) => (total >= (CARD_MIN[currency] ?? Infinity) ? payLinkFor(r) : "");
const niceDate = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Renders the invoice PDF and resolves to a Buffer. Brand layout (8 Dec 2026): dark header band with the logo, gold accents. */
export function renderInvoicePdf({ number, issuedAt, dueAt, r, channels, months }) {
  const { currency, lines, total } = invoiceLines(r, months);
  const method = r.paymentMethod === "nayapay" ? "nayapay" : "bank_transfer";
  const intlBank = payoneerAccount(channels, currency);
  const cardLink = method === "nayapay" ? "" : cardLinkFor(r, currency, total);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const ink = "#14161c", gold = "#c9a24a", goldDark = "#9a7a2e", grey = "#6b6459", rule = "#e6dcc6", cream = "#f7f4ec", W = 595.28, L = 48, R = W - 48, CW = R - L;
    const label = (t, x, y, w, align = "left") => doc.fillColor(goldDark).font("Helvetica-Bold").fontSize(7.5).text(t.toUpperCase(), x, y, { width: w, align, characterSpacing: 1.2 });

    // Header band
    doc.rect(0, 0, W, 118).fill(ink);
    doc.rect(0, 118, W, 3).fill(gold);
    try { doc.image(INAYA_LOGO_PNG, L, 28, { width: 62, height: 62 }); } catch { /* logo is optional */ }
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(15).text(ascii((channels.issuer.name || "Inaya Network").toUpperCase()), L + 78, 38, { characterSpacing: 2.2 });
    doc.fillColor(gold).font("Helvetica-Bold").fontSize(7.5).text("INAYA BUSINESS OS", L + 78, 60, { characterSpacing: 2 });
    doc.fillColor("#d9d2c2").font("Helvetica").fontSize(8.5).text(ascii([channels.issuer.email, channels.issuer.phone, "www.inayanetwork.com"].filter(Boolean).join("   |   ")), L + 78, 76, { width: 300 });
    if (channels.issuer.address) doc.text(ascii(channels.issuer.address), L + 78, 89, { width: 300 });
    doc.fillColor(gold).font("Helvetica-Bold").fontSize(26).text("INVOICE", 330, 34, { width: R - 330, align: "right", characterSpacing: 3 });
    doc.fillColor("#ffffff").font("Helvetica").fontSize(10).text(ascii(number), 330, 70, { width: R - 330, align: "right" });

    // Bill to | dates | amount due
    let y = 146;
    label("Bill to", L, y, 200);
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(12).text(ascii(r.orgName && r.orgName !== "(Company name not set)" ? r.orgName : r.contact?.name || r.requestedByEmail || ""), L, y + 14, { width: 200 });
    doc.font("Helvetica").fontSize(9).fillColor(grey);
    for (const t of [r.contact?.name, r.requestedByEmail, r.contact?.phone].filter(Boolean)) doc.text(ascii(t), { width: 200 });
    label("Issue date", 262, y, 110); doc.fillColor(ink).font("Helvetica").fontSize(10).text(niceDate(issuedAt), 262, y + 14);
    label("Due date", 262, y + 38, 110); doc.fillColor(ink).font("Helvetica-Bold").fontSize(10).text(niceDate(dueAt), 262, y + 52);
    doc.roundedRect(392, y - 6, R - 392, 74, 4).fill(cream);
    doc.rect(392, y - 6, 3, 74).fill(gold);
    label("Amount due", 406, y + 4, R - 416);
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(19).text(money(currency, total), 406, y + 20, { width: R - 416 });
    doc.fillColor(grey).font("Helvetica").fontSize(8).text(`Due ${niceDate(dueAt)}`, 406, y + 46, { width: R - 416 });

    // Line items
    y = 250;
    label("Description", L, y, 260); label("Qty", 330, y, 40, "right"); label("Unit price", 378, y, 80, "right"); label("Amount", 462, y, R - 462, "right");
    doc.moveTo(L, y + 14).lineTo(R, y + 14).lineWidth(1.2).strokeColor(gold).stroke();
    y += 24;
    for (const l of lines) {
      doc.fillColor(ink).font("Helvetica").fontSize(10).text(ascii(l.description), L, y, { width: 270 });
      const h = Math.max(16, doc.heightOfString(ascii(l.description), { width: 270 }));
      doc.text(String(l.quantity), 330, y, { width: 40, align: "right" }).text(money(currency, l.unit), 378, y, { width: 80, align: "right" }).text(money(currency, l.amount), 462, y, { width: R - 462, align: "right" });
      y += h + 8;
      doc.moveTo(L, y - 4).lineTo(R, y - 4).lineWidth(0.6).strokeColor(rule).stroke();
    }
    y += 6;
    doc.fillColor(grey).font("Helvetica").fontSize(9.5).text("Subtotal", 362, y, { width: 96 }).fillColor(ink).text(money(currency, total), 462, y, { width: R - 462, align: "right" });
    y += 18;
    doc.roundedRect(352, y, R - 352, 30, 3).fill(ink);
    doc.fillColor(gold).font("Helvetica-Bold").fontSize(8).text("TOTAL DUE", 364, y + 11, { characterSpacing: 1.2 });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(13).text(money(currency, total), 430, y + 8, { width: R - 442, align: "right" });
    y += 54;

    // How to pay
    label("How to pay", L, y, CW); y += 14;
    const rows = method === "nayapay"
      ? [["Account name", channels.nayapay.accountName], ["NayaPay ID / number", channels.nayapay.nayapayId], ["IBAN", channels.nayapay.iban]]
      : intlBank ? [["Bank", intlBank.bankName], ["Account holder", intlBank.accountTitle], ["Account number", intlBank.accountNumber], ["IBAN", intlBank.iban], ["SWIFT / BIC", intlBank.swift], ["Routing (ABA)", intlBank.routingNumber], ["Sort code", intlBank.sortCode], ["Bank address", intlBank.bankAddress]]
      : [["Bank", channels.bank.bankName], ["Account title", channels.bank.accountTitle], ["Account number", channels.bank.accountNumber], ["IBAN", channels.bank.iban], ["SWIFT / BIC", channels.bank.swift], ["Branch", channels.bank.branch]];
    const shown = [...rows.filter(([, v]) => v), ["Payment reference", number]];
    const bankW = cardLink ? 300 : CW; const boxH = 30 + shown.length * 15;
    doc.roundedRect(L, y, bankW, boxH, 4).fill(cream); doc.rect(L, y, 3, boxH).fill(gold);
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(10).text(method === "nayapay" ? "NayaPay" : intlBank ? "Bank transfer (Payoneer)" : "Bank transfer", L + 14, y + 10);
    let ry = y + 27;
    for (const [k, v] of shown) { doc.fillColor(grey).font("Helvetica").fontSize(8.5).text(k, L + 14, ry, { width: 100 }); doc.fillColor(ink).font(k === "Payment reference" ? "Helvetica-Bold" : "Helvetica").fontSize(8.5).text(ascii(v), L + 118, ry, { width: bankW - 130 }); ry += 15; }
    if (cardLink) {
      const cx = L + bankW + 14, cw = R - cx;
      doc.roundedRect(cx, y, cw, boxH, 4).lineWidth(1).strokeColor(rule).stroke();
      doc.fillColor(ink).font("Helvetica-Bold").fontSize(10).text("Pay online by card", cx + 14, y + 10, { width: cw - 28 });
      doc.fillColor(grey).font("Helvetica").fontSize(8.5).text("Visa, Mastercard, American Express. Secure Payoneer page; enter the amount due and this invoice number.", cx + 14, y + 27, { width: cw - 28 });
      const by = y + boxH - 40;
      doc.roundedRect(cx + 14, by, cw - 28, 26, 13).fill(gold);
      doc.fillColor(ink).font("Helvetica-Bold").fontSize(9.5).text("PAY NOW BY CARD", cx + 14, by + 8.5, { width: cw - 28, align: "center", characterSpacing: 1, link: cardLink });
      doc.link(cx + 14, by, cw - 28, 26, cardLink);
    }
    y += boxH + 16;
    // Payoneer receiving-account rules (owner's account guidelines, 8 Dec 2026): business bank accounts only; the USD
    // account takes US transfers (ACH / Fedwire) only, so payers outside the US use card or the EUR / GBP account.
    const minM = !cardLink && method !== "nayapay" && Number.isFinite(CARD_MIN[currency] ?? Infinity) ? cardMinMonths(r) : null;
    const cardNote = minM && minM > 1 ? ` Card payment needs an invoice of ${CARD_MIN[currency]} ${currency} or more: ask us for ${minM} months together to pay by card.` : "";
    const rulesNote = method === "nayapay" || !intlBank ? cardNote : (currency === "USD"
      ? " Bank transfers must come from a US business bank account (ACH or Fedwire). From outside the US, please pay by card."
      : " Bank transfers must come from a business bank account; payments from personal accounts are returned.") + cardNote;
    doc.fillColor(grey).font("Helvetica").fontSize(8.5).text(ascii(`Please use ${number} as the payment reference and pay by ${niceDate(dueAt)}. Your package is activated as soon as the payment arrives.${rulesNote}${channels.note ? ` ${channels.note}` : ""}`), L, y, { width: CW });

    // Footer
    doc.moveTo(L, 780).lineTo(R, 780).lineWidth(0.8).strokeColor(gold).stroke();
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(8.5).text("Thank you for choosing Inaya Business OS.", L, 790, { width: CW / 2 });
    doc.fillColor(grey).font("Helvetica").fontSize(8).text(ascii(`Questions: ${channels.issuer.email || ACTIVATION_INBOX}   |   www.inayanetwork.com`), L + CW / 2, 790, { width: CW / 2, align: "right" });
    doc.end();
  });
}

async function loadRequest(requestId) {
  const { db } = await getOrgCollections();
  const r = await db.collection("billing_requests").findOne({ _id: toObjectId(requestId) });
  return { col: db.collection("billing_requests"), r };
}

/** A sample invoice (no customer request needed) to check the saved payment details: Professional, one month. */
export async function previewSample({ currency = "USD" }) {
  const cur = ["PKR", "USD", "EUR", "GBP"].includes(currency) ? currency : "USD";
  const { INTL_PRICES } = await import("./regionalPricing.js");
  const { PK_PACKAGES } = await import("./pkPricing.js");
  const r = cur === "PKR" ? { amountPkr: PK_PACKAGES.professional.monthly }
    : cur === "USD" ? { amountUsd: PLANS.professional.priceMonthly, setupFeeUsd: PLANS.professional.setupFeeUsd || 0 }
    : { amount: INTL_PRICES[cur].plans.professional.monthly, setupFee: INTL_PRICES[cur].plans.professional.setupFee };
  const channels = await getPaymentChannels();
  const now = new Date();
  const pdf = await renderInvoicePdf({ number: "SAMPLE", issuedAt: now.toISOString(), dueAt: new Date(now.getTime() + DUE_DAYS * 86400000).toISOString(), r: { ...r, planId: "professional", interval: "month", currency: cur, paymentMethod: "bank_transfer", orgName: "Sample customer" }, channels, months: 1 });
  return { pdf };
}

/** A draft PDF (number "DRAFT") for checking before sending. */
export async function previewInvoice({ requestId, months, paymentLink }) {
  const { r } = await loadRequest(requestId);
  if (!r) return { error: "Request not found.", status: 404 };
  const pl = cleanPayLink(paymentLink); if (pl) r.paymentLink = pl;
  const channels = await getPaymentChannels();
  const now = new Date();
  const pdf = await renderInvoicePdf({ number: "DRAFT", issuedAt: now.toISOString(), dueAt: new Date(now.getTime() + DUE_DAYS * 86400000).toISOString(), r, channels, months });
  return { pdf };
}

/** Assigns a number, renders the PDF and emails it to the customer; records it on the request. */
export async function emailInvoice({ requestId, months, paymentLink }) {
  const { col, r } = await loadRequest(requestId);
  if (!r) return { error: "Request not found.", status: 404 };
  if (paymentLink !== undefined) {
    const pl = cleanPayLink(paymentLink);
    if (pl === null) return { error: "The card payment link must be a Payoneer link (https://…payoneer.com/…).", status: 400 };
    r.paymentLink = pl; await col.updateOne({ _id: r._id }, { $set: { paymentLink: pl } });
  }
  if (r.status !== "pending") return { error: `This request is ${r.status}; invoices are for pending requests.`, status: 409 };
  if (!r.requestedByEmail) return { error: "The request has no email address.", status: 400 };
  const method = r.paymentMethod === "nayapay" ? "nayapay" : "bank_transfer";
  const channels = await getPaymentChannels();
  if (!(method === "bank_transfer" && payoneerAccount(channels, r.currency)) && !channelReady(channels, method)) return { error: `Add your ${PAYMENT_METHODS[method]} details under "Payment details" first.`, status: 400 };
  const cur = r.currency || "PKR";
  if (["EUR", "GBP"].includes(cur) && !payoneerAccount(channels, cur) && !payLinkFor(r)) return { error: `Add your Payoneer account or payment link under "Payment details" first.`, status: 400 };

  const number = await nextInvoiceNumber();
  const now = new Date();
  const issuedAt = now.toISOString();
  const dueAt = new Date(now.getTime() + DUE_DAYS * 86400000).toISOString();
  const { currency, total, periods } = invoiceLines(r, months);
  const pdf = await renderInvoicePdf({ number, issuedAt, dueAt, r, channels, months });
  const plan = PLANS[r.planId];

  const sent = await sendEmail({
    to: r.requestedByEmail,
    replyTo: channels.issuer.email || ACTIVATION_INBOX,
    subject: `Invoice ${number} for your Inaya ${plan ? packageName(r.planId, r.addOns) : ""} package`,
    text: [
      `Hello${r.contact?.name ? ` ${r.contact.name}` : ""},`,
      "",
      `Please find attached invoice ${number} for your Inaya Business OS ${plan ? packageName(r.planId, r.addOns) : r.planId} package: ${money(currency, total)}, due by ${dueAt.slice(0, 10)}.`,
      "",
      `Payment method: ${method === "nayapay" ? "NayaPay" : payoneerAccount(channels, currency) ? "Payoneer" : PAYMENT_METHODS[method]}. The payment details are on the invoice. Please use ${number} as the payment reference.`,
      ...(cardLinkFor(r, currency, total) && method !== "nayapay" ? ["", `Or pay online by card: ${cardLinkFor(r, currency, total)}`] : []),
      "",
      "Your package is activated as soon as the payment arrives, and we will email you when it is active.",
      "",
      "Questions? Simply reply to this email.",
      "",
      `${channels.issuer.name || "Inaya Network"}`,
      `${channels.issuer.email || ACTIVATION_INBOX}`,
    ].join("\n"),
    attachments: [{ filename: `${number}.pdf`, content: pdf.toString("base64"), contentType: "application/pdf" }],
  });
  if (sent && sent.sent === false) return { error: "Email is not configured on the server, so the invoice was not sent.", status: 500 };

  const invoice = { number, issuedAt, dueAt, currency, total, months: periods, method, emailedTo: r.requestedByEmail };
  await col.updateOne({ _id: r._id }, { $push: { invoices: invoice }, $set: { lastInvoiceNumber: number, lastInvoicedAt: issuedAt } });
  return { invoice };
}

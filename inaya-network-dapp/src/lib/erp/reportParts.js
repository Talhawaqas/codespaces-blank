// src/lib/erp/reportParts.js -- what a report needs besides its rows: columns that are worked out (what a customer still owes, how late,
// what stock is worth), totals and subtotals, and the same report as a PDF, an Excel file or a CSV file.
import { r2, today, daysBetween, getOrgCollections, oid } from "./kit.js";
import { readDataset } from "../analytics/datasets.js";
import { receivedByInvoice, balanceOf, isOpenInvoice } from "../invoiceBalance.js";
import { toXlsxWorkbook } from "../bookkeeper/exportFormats.js";
import { csvSafe } from "../csv.js";

// ------------------------------------------------------------------------------------------------ columns that are worked out
export const AGES = ["Not due yet", "1 to 30 days late", "31 to 60 days late", "61 to 90 days late", "More than 90 days late"];
export const ageOf = (days) => (days <= 0 ? AGES[0] : days <= 30 ? AGES[1] : days <= 60 ? AGES[2] : days <= 90 ? AGES[3] : AGES[4]);
const products = async (ctx) => { const out = new Map(); let cursor = null; do { const r = await readDataset({ orgId: ctx.orgId, membership: ctx.membership, name: "products", query: { cursor, limit: 5000 } }); for (const p of r.rows) out.set(p.id, p); cursor = r.next; } while (cursor); return out; };
export const EXTRA = {
  invoices: { fields: [{ name: "owed", type: "money", label: "Still owed" }, { name: "daysLate", type: "integer", label: "Days late" }, { name: "age", type: "text", label: "How late" }],
    async fill(ctx, rows) { const got = await receivedByInvoice(ctx.orgId, rows.map((r) => ({ _id: oid(r.id), status: r.status, currency: r.currency }))); const t = today(); for (const r of rows) { const open = isOpenInvoice(r); r.owed = balanceOf(r, got.get(r.id) || 0); const due = open && r.owed > 0; r.daysLate = due && r.dueDate ? Math.max(0, daysBetween(r.dueDate, t)) : null; r.age = due ? ageOf(r.daysLate || 0) : null; } } },
  stock_balances: { fields: [{ name: "stockValue", type: "money", label: "Worth (at average cost)" }, { name: "reorderAt", type: "number", label: "Reorder level" }, { name: "short", type: "boolean", label: "At or below the reorder level" }],
    async fill(ctx, rows) { const P = await products(ctx); for (const r of rows) { const p = P.get(r.productId); r.stockValue = p && typeof p.averageCost === "number" ? r2(r.quantity * p.averageCost) : null; r.reorderAt = p?.reorderAt ?? null; r.short = r.reorderAt === null ? null : r.quantity <= r.reorderAt; } } },
  purchase_order_lines: { fields: [{ name: "openQuantity", type: "number", label: "Still to come" }, { name: "openValue", type: "money", label: "Value still to come" }, { name: "lateDelivery", type: "boolean", label: "Delivery is late" }],
    async fill(ctx, rows) { const t = today(); for (const r of rows) { const on = ["ORDERED", "PARTIALLY_RECEIVED"].includes(r.status); r.openQuantity = on ? Math.max(0, r2(r.quantityOrdered - r.quantityReceived)) : 0; r.openValue = r2(r.openQuantity * (r.unitPrice || 0)); r.lateDelivery = on && r.expectedDate ? String(r.expectedDate).slice(0, 10) < t : false; } } },
};

// ------------------------------------------------------------------------------------------------ totals
/** Prices, balances after a movement and percentages are never added up; money only when it is all in one currency. */
const NEVER = /price|averageCost|unitCost|balanceAfter|reorderAt|daysLate|minutes|pct|percent|rate/i;
export function totalsOf(columns, rows, { fns = {}, oneCurrency = true } = {}) {
  const out = {}; for (const c of columns) { if (!["money", "number", "integer"].includes(c.type)) continue; const fn = fns[c.key]; if (fn ? !["sum", "count"].includes(fn) : NEVER.test(c.key) || !(c.type === "money" || /quantity|hours|days$/i.test(c.key))) continue; if (c.type === "money" && !oneCurrency) continue; const v = rows.map((r) => r[c.key]).filter((x) => typeof x === "number"); if (v.length) out[c.key] = r2(v.reduce((a, b) => a + b, 0)); } return out;
}
/** Rows with a subtotal under each value of the first group. `_sub` marks the extra rows: they are for reading, never for adding up. */
export function withSubtotals(r) {
  if (!r.subtotals) return r.rows; const k = "g0"; const out = []; let i = 0; while (i < r.rows.length) { const v = r.rows[i][k]; const part = []; while (i < r.rows.length && r.rows[i][k] === v) part.push(r.rows[i++]); out.push(...part); if (part.length > 1) out.push({ [k]: v, ...totalsOf(r.columns, part, { fns: r.fns, oneCurrency: r.oneCurrency }), _sub: true }); } return out;
}

// ------------------------------------------------------------------------------------------------ files
export const FORMATS = { PDF: ["pdf", "application/pdf"], XLSX: ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], CSV: ["csv", "text/csv; charset=utf-8"] };
export const PDF_ROWS = 3000; // about 80 pages; the whole report is in the Excel file
const cell = (v) => { const s = csvSafe(typeof v === "boolean" ? (v ? "Yes" : "No") : v ?? ""); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, "\"\"")}"` : s; };
export const reportCsv = (r) => `\ufeff${[r.columns.map((c) => cell(c.label)), ...r.rows.map((x) => r.columns.map((c) => cell(x[c.key])))].map((l) => l.join(",")).join("\r\n")}\r\n`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (v) => { const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(String(v ?? "")); return m ? `${m[3] ? `${Number(m[3])} ` : ""}${MONTHS[Number(m[2]) - 1]} ${m[1]}` : v; };
const show = (c, v) => { if (v === null || v === undefined || v === "") return ""; if (typeof v === "boolean") return v ? "Yes" : "No"; if (typeof v === "number") return v.toLocaleString("en-US", c.type === "money" ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 }); return /^\d{4}-\d{2}(-\d{2})?(T|$)/.test(String(v)) ? day(v) : String(v); };
export const periodText = (p) => (p?.from ? `${day(p.from)} to ${day(p.to)}` : "Everything so far");

async function pdf(ctx, r, name) {
  const { renderDocumentPdf } = await import("../documentAutomation/renderer.js"); const { getDocumentSettings, getBillingLogo } = await import("../documentAutomation/settings.js"); const { documentBrand } = await import("../branding/branding.js");
  const c = await getOrgCollections(); const [org, set, logo, brand] = await Promise.all([c.orgs.findOne({ _id: oid(ctx.orgId) }, { projection: { name: 1 } }), getDocumentSettings(ctx.orgId).catch(() => null), getBillingLogo(ctx.orgId).catch(() => null), documentBrand(ctx.orgId)]);
  const num = (x) => ["money", "number", "integer"].includes(x.type); const all = withSubtotals(r); const cut = all.length > PDF_ROWS; const rows = all.slice(0, PDF_ROWS).map((x, n) => ({ ...Object.fromEntries(r.columns.map((k) => [k.key, show(k, x[k.key])])), ...(x._sub ? { __bold: true, [r.columns[0].key]: `Total ${show(r.columns[0], x[r.columns[0].key]) || "without a name"}` } : {}), n }));
  if (Object.keys(r.totals || {}).length && rows.length) { const first = r.columns.find((k) => !(k.key in r.totals)); rows.push({ ...Object.fromEntries(r.columns.map((k) => [k.key, k.key in r.totals ? show(k, r.totals[k.key]) : ""])), ...(first ? { [first.key]: "Total" } : {}), __bold: true }); }
  // A column gets the room its longest value needs, so numbers stay on one line.
  const width = (k) => Math.min(34, Math.max(9, Math.min(16, k.label.length), ...rows.slice(0, 300).map((x) => String(x[k.key] ?? "").length)));
  const wide = r.columns.length > 5 || r.columns.reduce((a, k) => a + width(k), 0) > 95;
  const spec = { page: { size: set?.pageSize || "A4", orientation: wide ? "landscape" : "portrait", margins: { left: 40, right: 40, top: 40, bottom: 40 } }, blocks: [{ type: "header", titleLabel: name, showOrgAddress: false, showTaxId: false, fields: [{ labelKey: "Period", value: "{{doc.period}}" }, { labelKey: "Made on", value: "{{doc.made}}" }, { labelKey: "Made by", value: "{{doc.by}}" }] }, { type: "table", source: "rows", repeatHeader: true, emptyText: "No data for this choice.", columns: r.columns.map((k) => ({ key: k.key, labelKey: k.label, width: width(k), align: num(k) ? "end" : "start" })) }, { type: "text", text: "{{doc.notes}}", muted: true }] };
  const notes = [...(r.notes || []), ...(cut ? [`This file shows the first ${PDF_ROWS.toLocaleString("en-US")} lines. The Excel file has all of them.`] : []), ...(r.more ? ["There are more rows than this report shows. Choose a shorter period or a higher number of rows."] : [])].join("\n");
  const view = { org: { name: brand.displayName || org?.name || "" }, doc: { number: name, period: periodText(r.period), made: `${day(today())}`, by: ctx.actorEmail || "Inaya", notes, generatedAtFixed: Date.parse(`${today()}T00:00:00Z`) }, rows, flags: {} };
  const accent = set?.brandColor || brand.accent; return (await renderDocumentPdf({ spec, view, assets: { logo: logo || brand.logo }, overrides: accent ? { accentColor: accent } : {} })).buffer;
}
function xlsx(ctx, r, name) {
  const labels = []; for (const c of r.columns) { let l = c.label; for (let i = 2; labels.includes(l); i += 1) l = `${c.label} ${i}`; labels.push(l); }
  const rows = r.rows.map((x) => Object.fromEntries(r.columns.map((c, i) => [labels[i], typeof x[c.key] === "boolean" ? (x[c.key] ? "Yes" : "No") : x[c.key]]))); if (Object.keys(r.totals || {}).length && rows.length) { const at = r.columns.findIndex((k) => !(k.key in r.totals)); rows.push(Object.fromEntries(r.columns.map((c, i) => [labels[i], c.key in r.totals ? r.totals[c.key] : i === at ? "Total" : ""]))); }
  return toXlsxWorkbook({ sheets: [{ name: name.slice(0, 31), columns: labels, rows }], about: { Report: name, Period: periodText(r.period), "Made on": today(), "Made by": ctx.actorEmail || "Inaya", Rows: r.rows.length, ...(r.notes?.length ? { Notes: r.notes.join(" ") } : {}) } });
}
/** One report, three kinds of file, all from the same rows. */
export async function reportFile(ctx, r, name, format) {
  const [ext, type] = FORMATS[format]; const title = String(name || "Report").replace(/[{}]/g, "").slice(0, 80); const file = format === "PDF" ? await pdf(ctx, r, title) : format === "XLSX" ? xlsx(ctx, r, title) : Buffer.from(reportCsv(r));
  return { file, type, name: `${title.replace(/[^\w -]+/g, "").trim().slice(0, 60) || "report"}-${today()}.${ext}`, rows: r.rows.length };
}

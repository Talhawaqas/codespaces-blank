// src/lib/opsPortal/records.js -- the finance record-keeping layer of /ops (Finance & Sales Operations Lead's requests, 19 Dec 2026).
//   1. reference numbers   EXP-YYYY-NNNNN on every expense, RCP-YYYY-NNNNN on every uploaded document (never reused)
//   2. two-way links       a document knows its expense (postedExpenseId), an expense knows its documents
//                          (bookkeeperDocumentId + supportingDocumentIds); originals can be opened/downloaded
//   3. separate statuses   approval (the existing workflow), payment (recorded payment or a matched bank line), reconciliation
//   4. reconciliation      one record per bank/payment account and month: opening, money in/out, expected and statement closing, difference
//   5. checklist           drafts, pending approvals, approved-but-unpaid, missing statements, reconciliation differences, non-financial files
//   6. exports             expenses, reconciliation and supporting-document registers as CSV
//   7. non-financial flag  documents the Bookkeeper could not read as a receipt or invoice
//   +  read-only billing   licenses, payments received, refunds, customer invoices and vendors (no changes possible here)
// No new collections: counters and reconciliation records live in the commerce store (ccol) under kind "ops_seq" / "ops_recon".
import { getOrgCollections, toObjectId } from "../orgs.js";
import { ccol, nowIso } from "../commerce/store.js";
import { homeOrgId } from "../salesPortal/core.js";
import { canAccessDepartment } from "../orgGates.js";
import { fail, audit } from "./core.js";
import { csvSafe } from "../csv.js";

const K = { seq: "ops_seq", recon: "ops_recon" };
const org = () => toObjectId(homeOrgId());
const ok24 = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const day = (v) => (v instanceof Date ? v.toISOString() : String(v || "")).slice(0, 10);
const month = (v) => day(v).slice(0, 7);
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
async function bk() { const { getBookkeeperCollections } = await import("../bookkeeper/db.js"); return getBookkeeperCollections(); }

// ---------------------------------------------------------------- 1. reference numbers
export const formatRef = (prefix, year, n) => `${prefix}-${year}-${String(n).padStart(5, "0")}`;
export async function nextRef(prefix, year) {
  const c = await ccol(); const key = `${prefix}-${year}`;
  const r = await c.findOneAndUpdate({ orgId: org(), kind: K.seq, key }, { $inc: { n: 1 }, $setOnInsert: { createdAt: nowIso() } }, { upsert: true, returnDocument: "after" });
  const doc = r?.value !== undefined && r?.ok !== undefined ? r.value : r; // driver 5 returns { value }, driver 6 the document
  return formatRef(prefix, year, doc.n);
}
const yearOf = (v) => { const y = day(v).slice(0, 4); return /^\d{4}$/.test(y) ? y : String(new Date().getUTCFullYear()); };

/** Gives every expense and document of Inaya's company a reference number, oldest first. Safe to run repeatedly. */
export async function ensureRefs() {
  const { expenses } = await getOrgCollections(); const c = await bk(); const o = org(); let n = 0;
  for (const e of await expenses.find({ orgId: o, opsRef: { $exists: false } }).sort({ createdAt: 1 }).limit(500).project({ expenseDate: 1, createdAt: 1 }).toArray()) {
    const ref = await nextRef("EXP", yearOf(e.expenseDate || e.createdAt));
    if ((await expenses.updateOne({ _id: e._id, opsRef: { $exists: false } }, { $set: { opsRef: ref } })).modifiedCount) n++;
  }
  for (const d of await c.bkDocuments.find({ orgId: o, opsRef: { $exists: false } }).sort({ createdAt: 1 }).limit(500).project({ createdAt: 1 }).toArray()) {
    const ref = await nextRef("RCP", yearOf(d.createdAt));
    if ((await c.bkDocuments.updateOne({ _id: d._id, opsRef: { $exists: false } }, { $set: { opsRef: ref } })).modifiedCount) n++;
  }
  return n;
}

// ---------------------------------------------------------------- 7. non-financial documents
/** True when the Bookkeeper could not read the file as a receipt or an invoice: unknown type, or neither an amount nor a vendor. */
export function notFinancial(d) {
  if (["UNKNOWN", "OTHER"].includes(d.documentType)) return true;
  const hasTotal = d.fields?.total?.value !== undefined && d.fields?.total?.value !== null && d.fields?.total?.value !== "";
  return ["EXTRACTED", "NEEDS_REVIEW", "FAILED"].includes(d.status) && !hasTotal && !d.fields?.vendor?.value;
}

// ---------------------------------------------------------------- 2 + 3. links and statuses
/** For a list of expense records: their documents, payment status and reconciliation status. */
export async function expenseLinks(exps) {
  const out = new Map(); if (!exps.length) return out;
  const c = await bk(); const o = org();
  const ids = exps.map((e) => e._id); const idStr = ids.map(String);
  const docIds = exps.flatMap((e) => [e.bookkeeperDocumentId, ...(e.supportingDocumentIds || [])]).filter(Boolean).map((x) => toObjectId(x));
  const docs = await c.bkDocuments.find({ orgId: o, $or: [{ postedExpenseId: { $in: [...ids, ...idStr] } }, { _id: { $in: docIds } }] }).project({ opsRef: 1, filename: 1, contentType: 1, postedExpenseId: 1, documentType: 1, fields: 1, status: 1 }).toArray();
  const docsOf = new Map();
  for (const e of exps) {
    const mine = new Set([e.bookkeeperDocumentId, ...(e.supportingDocumentIds || [])].filter(Boolean).map(String));
    docsOf.set(String(e._id), docs.filter((d) => mine.has(String(d._id)) || String(d.postedExpenseId || "") === String(e._id)));
  }
  const matches = await c.bkMatches.find({ orgId: o, status: { $in: ["CONFIRMED", "AUTO_MATCHED"] }, $or: [{ targetKind: "EXPENSE", targetId: { $in: [...idStr, ...ids] } }, { targetKind: "BK_DOCUMENT", targetId: { $in: docs.flatMap((d) => [d._id, String(d._id)]) } }] }).project({ transactionId: 1, targetKind: 1, targetId: 1 }).toArray();
  const txIds = [...new Set(matches.map((m) => String(m.transactionId)))].filter(ok24).map(toObjectId);
  const txns = new Map((txIds.length ? await c.bkTransactions.find({ _id: { $in: txIds } }).project({ status: 1, date: 1, sourceId: 1, amount: 1, currency: 1 }).toArray() : []).map((t) => [String(t._id), t]));
  const recons = await (await ccol()).find({ orgId: o, kind: K.recon }).project({ sourceId: 1, period: 1, difference: 1, closing: 1 }).toArray();
  const balanced = new Set(recons.filter((r) => r.closing !== null && r.closing !== undefined && Math.abs(Number(r.difference) || 0) < 0.005).map((r) => `${r.sourceId}|${r.period}`));
  for (const e of exps) {
    const ds = docsOf.get(String(e._id)) || []; const dset = new Set(ds.map((d) => String(d._id)));
    const m = matches.find((x) => (x.targetKind === "EXPENSE" && String(x.targetId) === String(e._id)) || (x.targetKind === "BK_DOCUMENT" && dset.has(String(x.targetId))));
    const t = m ? txns.get(String(m.transactionId)) : (e.bankTransactionId ? txns.get(String(e.bankTransactionId)) : null);
    const paid = e.payment?.paidAt ? { via: "recorded", at: e.payment.paidAt, account: e.payment.account || null, reference: e.payment.reference || null } : t ? { via: "bank", at: day(t.date), account: null, reference: null } : null;
    const payment = paid ? "PAID" : e.status === "APPROVED" ? "UNPAID" : ["REJECTED", "CANCELLED"].includes(e.status) ? "NONE" : "NOT_DUE";
    const recon = !t ? "NOT_MATCHED" : (t.status === "RECONCILED" || balanced.has(`${t.sourceId}|${month(t.date)}`)) ? "RECONCILED" : "MATCHED";
    out.set(String(e._id), { documents: ds.map((d) => ({ id: String(d._id), ref: d.opsRef || null, filename: d.filename, notFinancial: notFinancial(d) })), payment, paid, recon });
  }
  return out;
}

async function homeExpense(id) {
  if (!ok24(id)) fail(400, "Unknown expense.", "BAD_ID");
  const { expenses } = await getOrgCollections(); const e = await expenses.findOne({ _id: toObjectId(id), orgId: org(), deletedAt: null });
  if (!e) fail(404, "Expense not found.", "NOT_FOUND"); return e;
}
const canSee = (ctx, deptId) => ctx.role === "owner" || canAccessDepartment(ctx.membership, deptId);

/** Link a receipt already uploaded (documentId) to an existing expense. Both sides keep the link; it is never removed. */
export async function linkDocument(ctx, expenseId, documentId) {
  const e = await homeExpense(expenseId); if (!canSee(ctx, e.departmentId)) fail(403, "You don't have access to this expense's department.", "DEPT");
  if (["REJECTED", "CANCELLED"].includes(e.status)) fail(409, "This expense is closed. Record a corrected copy and attach the document to that.", "CLOSED");
  if (!ok24(documentId)) fail(400, "Unknown document.", "BAD_ID");
  const c = await bk(); const d = await c.bkDocuments.findOne({ _id: toObjectId(documentId), orgId: org() });
  if (!d) fail(404, "Document not found.", "NOT_FOUND"); if (!canSee(ctx, d.departmentId)) fail(403, "You don't have access to this document.", "DEPT");
  if (d.postedExpenseId && String(d.postedExpenseId) !== String(e._id)) fail(409, "This document already belongs to another expense.", "LINKED");
  const { expenses } = await getOrgCollections(); const now = nowIso();
  await expenses.updateOne({ _id: e._id }, { $addToSet: { supportingDocumentIds: d._id }, $set: { updatedAt: now } });
  await c.bkDocuments.updateOne({ _id: d._id }, { $set: { postedExpenseId: e._id, linkedAt: now, linkedBy: ctx.email, status: d.status === "DUPLICATE" ? d.status : "PROCESSED", updatedAt: now } });
  await c.bkReviewItems.updateMany({ orgId: org(), recordKind: "DOCUMENT", recordId: d._id, status: "OPEN" }, { $set: { status: "RESOLVED", resolution: `attached to expense ${e.opsRef || e._id}`, resolvedBy: ctx.email, resolvedAt: now } });
  await audit(ctx.email, "OPS_DOCUMENT_LINKED", { expenseId: String(e._id), expenseRef: e.opsRef || null, documentId: String(d._id), documentRef: d.opsRef || null });
  return { linked: true };
}

/** Upload a new supporting document straight onto an existing expense. */
export async function attachUpload(ctx, expenseId, file) {
  const e = await homeExpense(expenseId); if (!canSee(ctx, e.departmentId)) fail(403, "You don't have access to this expense's department.", "DEPT");
  const W = await import("./work.js"); const r = await W.uploadReceipt(ctx, file);
  const docId = r.document?.id || r.document?.documentId || (r.document?._id ? String(r.document._id) : null);
  if (!docId) fail(500, "The file was uploaded but could not be attached. Attach it from Receipts.", "NO_DOC");
  if (r.duplicate) { const c = await bk(); const d = await c.bkDocuments.findOne({ _id: toObjectId(docId) }, { projection: { postedExpenseId: 1 } }); if (d?.postedExpenseId && String(d.postedExpenseId) !== String(e._id)) return { linked: false, duplicate: true }; }
  await ensureRefs(); await linkDocument(ctx, expenseId, docId); return { linked: true, duplicate: !!r.duplicate };
}

/** The original file of a document, for preview or download. Logged. */
export async function documentFile(ctx, id) {
  if (!ok24(id)) fail(400, "Unknown document.", "BAD_ID");
  const c = await bk(); const d = await c.bkDocuments.findOne({ _id: toObjectId(id), orgId: org() }, { projection: { departmentId: 1, opsRef: 1 } });
  if (!d) fail(404, "Document not found.", "NOT_FOUND"); if (!canSee(ctx, d.departmentId)) fail(403, "You don't have access to this document.", "DEPT");
  const { downloadDocument } = await import("../bookkeeper/documents.js");
  const f = await downloadDocument({ orgId: String(org()), documentId: id }); if (!f) fail(404, "The original file is not available.", "NO_FILE");
  await audit(ctx.email, "OPS_DOCUMENT_OPENED", { documentId: id, ref: d.opsRef || null });
  return f;
}

/** Record that an APPROVED expense was paid (date, the account it left from, the transfer reference). */
export async function recordPayment(ctx, expenseId, { paidAt, account, reference }) {
  const e = await homeExpense(expenseId); if (!canSee(ctx, e.departmentId)) fail(403, "You don't have access to this expense's department.", "DEPT");
  if (e.status !== "APPROVED") fail(409, "Only an approved expense can be recorded as paid.", "NOT_APPROVED");
  if (e.payment?.paidAt) fail(409, "This expense is already recorded as paid.", "ALREADY_PAID");
  const at = day(paidAt || nowIso()); if (!/^\d{4}-\d{2}-\d{2}$/.test(at)) fail(400, "Enter the payment date.", "DATE");
  if (!String(account || "").trim()) fail(400, "Say which account it was paid from.", "ACCOUNT");
  const payment = { paidAt: at, account: String(account).trim().slice(0, 80), reference: String(reference || "").trim().slice(0, 120) || null, recordedBy: ctx.email, recordedAt: nowIso() };
  const { expenses } = await getOrgCollections();
  const r = await expenses.updateOne({ _id: e._id, status: "APPROVED", "payment.paidAt": { $exists: false } }, { $set: { payment, updatedAt: nowIso() } });
  if (!r.modifiedCount) fail(409, "This expense changed. Refresh and try again.", "CHANGED");
  await audit(ctx.email, "OPS_EXPENSE_PAID", { expenseId: String(e._id), ref: e.opsRef || null, ...payment });
  return { paid: true };
}

// ---------------------------------------------------------------- 4. reconciliation per account and month
const txMonth = (t) => month(t.date);
export function computeRecon({ opening, closing, txns }) {
  const moneyIn = r2(txns.filter((t) => t.direction === "CREDIT").reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0));
  const moneyOut = r2(txns.filter((t) => t.direction === "DEBIT").reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0));
  const hasOpening = opening !== null && opening !== undefined && opening !== "";
  const expected = hasOpening ? r2(Number(opening) + moneyIn - moneyOut) : null;
  const hasClosing = closing !== null && closing !== undefined && closing !== "";
  const difference = hasClosing && expected !== null ? r2(Number(closing) - expected) : null;
  return { moneyIn, moneyOut, expected, difference };
}

/** One row per bank/payment account for the month. Opening defaults to last month's statement closing. */
export async function reconciliation(ctx, period) {
  if (!PERIOD_RE.test(String(period))) fail(400, "Choose a month.", "PERIOD");
  const c = await bk(); const o = org(); const store = await ccol();
  const srcs = (await c.bkSources.find({ orgId: o, status: "ACTIVE", type: "BANK_ACCOUNT" }).toArray()).filter((s) => canSee(ctx, s.departmentId));
  const prevP = (() => { const [y, m] = period.split("-").map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; })();
  const saved = await store.find({ orgId: o, kind: K.recon, period: { $in: [period, prevP] }, sourceId: { $in: srcs.map((s) => String(s._id)) } }).toArray();
  const rows = [];
  for (const s of srcs) {
    const all = await c.bkTransactions.find({ orgId: o, sourceId: s._id }).project({ date: 1, amount: 1, direction: 1, status: 1, balance: 1 }).sort({ date: 1 }).limit(5000).toArray();
    const txns = all.filter((t) => txMonth(t) === period);
    const rec = saved.find((x) => x.sourceId === String(s._id) && x.period === period);
    const prev = saved.find((x) => x.sourceId === String(s._id) && x.period === prevP);
    const opening = rec?.opening ?? prev?.closing ?? null;
    const lastBal = [...txns].reverse().find((t) => Number.isFinite(t.balance))?.balance ?? null;
    const closing = rec?.closing ?? null;
    const calc = computeRecon({ opening, closing, txns });
    const unmatched = txns.filter((t) => ["UNMATCHED", "EXCEPTION", "HUMAN_REVIEW", "SUGGESTED"].includes(t.status)).length;
    const status = !txns.length ? "NO_STATEMENT" : closing === null || opening === null ? "NOT_RECONCILED" : Math.abs(calc.difference) >= 0.005 ? "DIFFERENCE" : unmatched ? "LINES_OPEN" : "RECONCILED";
    rows.push({ sourceId: String(s._id), account: s.name, currency: s.currency || null, period, opening, openingFrom: rec?.opening !== undefined && rec?.opening !== null ? "entered" : prev?.closing !== undefined && prev?.closing !== null ? "last month" : null, closing, statementBalance: lastBal, lines: txns.length, unmatched, ...calc, status, note: rec?.note || null, savedBy: rec?.savedBy || null, savedAt: rec?.savedAt || null });
  }
  return rows;
}

export async function saveReconciliation(ctx, { sourceId, period, opening, closing, note }) {
  if (!PERIOD_RE.test(String(period))) fail(400, "Choose a month.", "PERIOD");
  if (!ok24(sourceId)) fail(400, "Choose the account.", "SOURCE");
  const c = await bk(); const s = await c.bkSources.findOne({ _id: toObjectId(sourceId), orgId: org(), type: "BANK_ACCOUNT" });
  if (!s) fail(404, "Account not found.", "NOT_FOUND"); if (!canSee(ctx, s.departmentId)) fail(403, "You don't have access to this account.", "DEPT");
  const num = (v, what) => { if (v === "" || v === null || v === undefined) return null; const n = Number(v); if (!Number.isFinite(n)) fail(400, `Enter the ${what} as a number.`, "AMOUNT"); return r2(n); };
  const o = num(opening, "opening balance"), cl = num(closing, "closing balance");
  const txns = (await c.bkTransactions.find({ orgId: org(), sourceId: s._id }).project({ date: 1, amount: 1, direction: 1 }).limit(5000).toArray()).filter((t) => txMonth(t) === period);
  const calc = computeRecon({ opening: o, closing: cl, txns });
  const store = await ccol(); const key = { orgId: org(), kind: K.recon, sourceId: String(s._id), period };
  const before = await store.findOne(key);
  const doc = { opening: o, closing: cl, ...calc, note: String(note || "").trim().slice(0, 500) || null, savedBy: ctx.email, savedAt: nowIso() };
  await store.updateOne(key, { $set: { ...key, account: s.name, currency: s.currency || null, ...doc }, ...(before ? { $push: { history: { opening: before.opening, closing: before.closing, difference: before.difference, note: before.note, savedBy: before.savedBy, savedAt: before.savedAt } } } : {}) }, { upsert: true });
  await audit(ctx.email, "OPS_RECONCILIATION_SAVED", { sourceId: String(s._id), account: s.name, period, ...doc });
  return { saved: true, ...calc };
}

// ---------------------------------------------------------------- 5. extra month-end checks
export function opsChecklist({ period, expenses, recon, documents }) {
  const inP = expenses.filter((e) => month(e.expenseDate) === period);
  const item = (key, label, count, blocking = true) => ({ key, label, count, status: count ? (blocking ? "BLOCKING" : "WARNING") : "OK" });
  return [
    item("drafts", `Expenses in ${period} still in draft`, inP.filter((e) => e.status === "DRAFT").length),
    item("pending", `Expenses in ${period} waiting for the owner's approval`, inP.filter((e) => e.status === "PENDING_APPROVAL").length),
    item("unpaid", `Approved expenses in ${period} not yet recorded as paid`, inP.filter((e) => e.status === "APPROVED" && e.payment === "UNPAID").length, false),
    item("no_receipt", `Expenses in ${period} without a supporting document`, inP.filter((e) => !e.receipt && !["CANCELLED", "REJECTED"].includes(e.status)).length, false),
    item("statements", `Accounts with no statement imported for ${period}`, recon.filter((r) => r.status === "NO_STATEMENT").length),
    item("recon", `Accounts not reconciled for ${period} (opening/closing balance missing)`, recon.filter((r) => r.status === "NOT_RECONCILED").length),
    item("differences", `Accounts with a reconciliation difference in ${period}`, recon.filter((r) => r.status === "DIFFERENCE").length),
    item("not_financial", "Uploaded files that are not receipts or invoices (check and remove from the queue)", documents.filter((d) => d.notFinancial && !d.linked).length, false),
  ];
}

// ---------------------------------------------------------------- 6. registers and CSV
/** The full expense register (all, or one month) with references, documents and the three statuses. */
export async function expenseRegister(ctx, period = null) {
  await ensureRefs();
  const { expenses, departments } = await getOrgCollections(); const o = org();
  let exps = await expenses.find({ orgId: o, deletedAt: null }).sort({ expenseDate: -1 }).limit(3000).toArray();
  if (ctx.role !== "owner") exps = exps.filter((e) => canAccessDepartment(ctx.membership, e.departmentId));
  if (period) exps = exps.filter((e) => month(e.expenseDate) === period);
  const L = await expenseLinks(exps);
  const depts = new Map((await departments.find({ orgId: o }).project({ name: 1 }).toArray()).map((d) => [String(d._id), d.name]));
  return exps.map((e) => { const l = L.get(String(e._id)) || {}; return { id: String(e._id), ref: e.opsRef || null, date: day(e.expenseDate), vendor: e.vendor, category: e.category, amount: e.amount, currency: e.currency, department: depts.get(String(e.departmentId)) || "", description: e.description || "", approval: e.status, decidedBy: e.decidedBy || null, decidedAt: e.decidedAt || null, note: e.decisionNote || null, payment: l.payment, paid: l.paid || null, recon: l.recon, documents: l.documents || [], recordedBy: e.createdByEmail || null, source: e.source || null }; });
}

export async function documentRegister(ctx, period = null) {
  await ensureRefs();
  const c = await bk(); const o = org();
  let docs = await c.bkDocuments.find({ orgId: o }).sort({ createdAt: -1 }).limit(3000).toArray();
  if (ctx.role !== "owner") docs = docs.filter((d) => canAccessDepartment(ctx.membership, d.departmentId));
  if (period) docs = docs.filter((d) => month(d.createdAt) === period);
  const { expenses } = await getOrgCollections();
  const expIds = [...new Set(docs.map((d) => String(d.postedExpenseId || "")).filter(ok24))].map(toObjectId);
  const refs = new Map((expIds.length ? await expenses.find({ _id: { $in: expIds } }).project({ opsRef: 1 }).toArray() : []).map((e) => [String(e._id), e.opsRef || String(e._id)]));
  return docs.map((d) => ({ id: String(d._id), ref: d.opsRef || null, uploaded: day(d.createdAt), filename: d.filename, type: d.documentType || "", vendor: d.fields?.vendor?.value || "", amount: d.fields?.total?.value ?? "", currency: d.fields?.currency?.value || "", date: d.fields?.invoiceDate?.value ? day(d.fields.invoiceDate.value) : "", status: d.status, duplicateOf: d.duplicateOf ? String(d.duplicateOf) : null, notFinancial: notFinancial(d), linked: !!d.postedExpenseId, expenseRef: d.postedExpenseId ? refs.get(String(d.postedExpenseId)) || null : null }));
}

const STATUS_TEXT = { DRAFT: "Draft", PENDING_APPROVAL: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled", PAID: "Paid", UNPAID: "Not paid yet", NOT_DUE: "Not due (not approved)", NONE: "None", MATCHED: "Matched to bank line", RECONCILED: "Reconciled", NOT_MATCHED: "Not matched to bank", NO_STATEMENT: "No statement imported", NOT_RECONCILED: "Balances not entered", DIFFERENCE: "Difference", LINES_OPEN: "Balanced; lines still to match" };
export const statusText = (s) => STATUS_TEXT[s] || s || "";
export function toCsv(head, rows, footer) {
  const q = (v) => `"${csvSafe(v).replace(/"/g, '""')}"`;
  return "\ufeff" + [head.map(q).join(","), ...rows.map((r) => r.map(q).join(",")), ...(footer ? ["", q(footer)] : [])].join("\r\n");
}

export async function exportCsv(ctx, type, period = null) {
  if (period && !PERIOD_RE.test(period)) fail(400, "Choose a month.", "PERIOD");
  const foot = `Confidential. Exported by ${ctx.email} on ${nowIso().slice(0, 10)} from Inaya Business OS.`;
  let csv;
  if (type === "expenses") {
    const rows = await expenseRegister(ctx, period);
    csv = toCsv(["Reference", "Date", "Vendor", "Category", "Department", "Amount", "Currency", "Description", "Approval status", "Decided by", "Decision note", "Payment status", "Paid on", "Paid from", "Payment reference", "Reconciliation status", "Supporting documents", "Recorded by"],
      rows.map((e) => [e.ref, e.date, e.vendor, e.category, e.department, Number(e.amount).toFixed(2), e.currency, e.description, statusText(e.approval), e.decidedBy || "", e.note || "", statusText(e.payment), e.paid?.at || "", e.paid?.account || (e.paid?.via === "bank" ? "bank line" : ""), e.paid?.reference || "", statusText(e.recon), e.documents.map((d) => d.ref || d.filename).join("; "), e.recordedBy || ""]), foot);
  } else if (type === "documents") {
    const rows = await documentRegister(ctx, period);
    csv = toCsv(["Reference", "Uploaded", "File", "Type", "Vendor", "Amount", "Currency", "Document date", "Status", "Financial document", "Linked expense"],
      rows.map((d) => [d.ref, d.uploaded, d.filename, d.type, d.vendor, d.amount, d.currency, d.date, d.status, d.notFinancial ? "NO: check this file" : "yes", d.expenseRef || ""]), foot);
  } else if (type === "reconciliation") {
    if (!period) fail(400, "Choose a month.", "PERIOD");
    const rows = await reconciliation(ctx, period);
    csv = toCsv(["Account", "Currency", "Month", "Opening balance", "Money in", "Money out", "Expected closing", "Statement closing", "Difference", "Statement lines", "Lines not matched", "Status", "Note", "Saved by", "Saved at"],
      rows.map((r) => [r.account, r.currency || "", r.period, r.opening ?? "", r.moneyIn.toFixed(2), r.moneyOut.toFixed(2), r.expected ?? "", r.closing ?? "", r.difference ?? "", r.lines, r.unmatched, statusText(r.status), r.note || "", r.savedBy || "", r.savedAt || ""]), foot);
  } else fail(400, "Choose what to export.", "TYPE");
  await audit(ctx.email, "OPS_EXPORT_DOWNLOADED", { type, period: period || "all" });
  return { csv, filename: `inaya-${type}-${period || "all"}.csv` };
}

// ---------------------------------------------------------------- read-only billing (customers, payments, refunds, invoices, vendors)
export async function billingView(ctx) {
  const { listLicenses, licenseSummary } = await import("../licensing/admin.js");
  const { licenseCollections } = await import("../licensing/service.js");
  const { ledger } = await licenseCollections();
  const { db, orgs, suppliers } = await getOrgCollections();
  const lic = await listLicenses({}, { page: 1, pageSize: 200 }); const summary = await licenseSummary({});
  const pays = await ledger.find({ kind: "license_payment" }).sort({ createdAt: -1 }).limit(500).toArray();
  const names = new Map((await orgs.find({ _id: { $in: [...new Set(pays.map((p) => String(p.orgId)))].filter(ok24).map(toObjectId) } }).project({ name: 1 }).toArray()).map((o) => [String(o._id), o.name]));
  const payView = (p) => ({ id: String(p._id), company: names.get(String(p.orgId)) || "(unnamed)", licenseId: p.licenseId || null, amount: p.amount, currency: p.currency, method: p.method || null, reference: p.reference || null, status: p.paymentStatus, receivedAt: p.receivedAt || null, confirmedAt: p.confirmedAt || null, createdAt: p.createdAt, reason: p.reason || null });
  const reqs = await db.collection("billing_requests").find({ kind: { $exists: false }, "invoices.0": { $exists: true } }).sort({ lastInvoicedAt: -1 }).limit(300).project({ orgName: 1, planId: 1, interval: 1, status: 1, invoices: 1 }).toArray();
  const invoices = reqs.flatMap((r) => (r.invoices || []).map((i) => ({ number: i.number, company: r.orgName || "", plan: r.planId, interval: r.interval, issuedAt: i.issuedAt, dueAt: i.dueAt, currency: i.currency, total: i.total, months: i.months, method: i.method, requestStatus: r.status }))).sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
  const vendors = (await suppliers.find({ orgId: org(), deletedAt: null }).sort({ name: 1 }).limit(500).project({ name: 1, contactEmail: 1, phone: 1, currency: 1, paymentTerms: 1, createdAt: 1 }).toArray()).map((s) => ({ id: String(s._id), name: s.name, email: s.contactEmail || null, phone: s.phone || null, currency: s.currency || null, terms: s.paymentTerms || null }));
  await audit(ctx.email, "OPS_BILLING_VIEWED", {});
  return { summary, licenses: lic.rows, payments: pays.filter((p) => p.paymentStatus !== "reversal").map(payView), refunds: pays.filter((p) => p.paymentStatus === "reversal").map(payView), invoices, vendors, readOnly: true };
}

export async function billingWorkbook(ctx) {
  const { buildLicenseWorkbook } = await import("../licensing/admin.js");
  const w = await buildLicenseWorkbook({}); await audit(ctx.email, "OPS_BILLING_WORKBOOK_DOWNLOADED", w.counts || {}); return w;
}

// src/lib/opsPortal/work.js -- the preparer's day-to-day actions in /ops, delegated to the AI Bookkeeper with the caller's OWN
// membership (handleBookkeeper re-checks every permission), so this file can never widen what the caller may do.
//   receipts:   upload -> the Bookkeeper reads it -> the preparer checks vendor/amount/date -> posted as a DRAFT expense
//   statements: upload a CSV/OFX export -> imported (duplicate-safe) -> matched automatically
//   bank lines: confirm a suggested match, or turn an unexplained debit into a DRAFT expense and match it
import { getOrgCollections, toObjectId } from "../orgs.js";
import { nowIso } from "../commerce/store.js";
import { handleBookkeeper } from "../bookkeeper/api.js";
import { homeOrgId } from "../salesPortal/core.js";
import { fail, audit, moveOpenSourceWork } from "./core.js";
import { canAccessDepartment } from "../orgGates.js";
import { canonical, tidy } from "./names.js";

// The spelling already on file for a vendor/category, so a typo in case or spacing never starts a "new" one.
async function onFile(field, value, oid) {
  const v = tidy(value); if (!v) return v;
  try { const { expenses } = await getOrgCollections(); return canonical(v, await expenses.distinct(field, { orgId: oid, deletedAt: null })); } catch { return v; }
}

const org = () => homeOrgId();
async function bk(ctx, method, path, { body = {}, query = {} } = {}) {
  const r = await handleBookkeeper({ method, path, query, body, orgId: org(), membership: ctx.membership, email: ctx.email });
  if (r?.error) fail(r.status || 400, r.error, r.reasonCode || "BOOKKEEPER");
  return r;
}
async function db() { const { getBookkeeperCollections } = await import("../bookkeeper/db.js"); return getBookkeeperCollections(); }
const ok24 = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));

/** Receipts not yet turned into expenses, newest first, with the open review item (if any). */
export async function listReceipts(ctx = null) {
  const R = await import("./records.js"); await R.ensureRefs().catch((e) => console.error("ops refs:", e.message));
  const c = await db(); const oid = toObjectId(org());
  let docs = await c.bkDocuments.find({ orgId: oid, postedExpenseId: { $exists: false }, status: { $in: ["RECEIVED", "EXTRACTED", "NEEDS_REVIEW", "DUPLICATE", "FAILED"] } }).sort({ createdAt: -1 }).limit(100).toArray();
  // Only receipts the caller can act on: their account sits in one of the caller's departments (the owner sees all).
  if (ctx && ctx.role !== "owner") {
    const srcDept = new Map((await c.bkSources.find({ orgId: oid, _id: { $in: [...new Set(docs.map((d) => String(d.sourceId)))].filter(ok24).map(toObjectId) } }).project({ departmentId: 1 }).toArray()).map((s) => [String(s._id), s.departmentId]));
    docs = docs.filter((d) => { const dep = srcDept.get(String(d.sourceId)) || d.departmentId; return dep && canAccessDepartment(ctx.membership, dep); });
  }
  const items = docs.length ? await c.bkReviewItems.find({ orgId: oid, recordKind: "DOCUMENT", recordId: { $in: docs.map((d) => d._id) }, status: "OPEN" }).project({ recordId: 1, type: 1, reason: 1 }).toArray() : [];
  const byDoc = new Map(items.map((i) => [String(i.recordId), i]));
  return docs.map((d) => ({ id: String(d._id), ref: d.opsRef || null, notFinancial: R.notFinancial(d), filename: d.filename, status: d.status, type: d.documentType, createdAt: d.createdAt, vendor: d.fields?.vendor?.value || "", total: d.fields?.total?.value ?? "", currency: d.fields?.currency?.value || "", date: d.fields?.invoiceDate?.value || "", confidence: d.extractionConfidence ?? null, missing: d.missing || [], reviewItemId: byDoc.get(String(d._id)) ? String(byDoc.get(String(d._id))._id) : null, reason: byDoc.get(String(d._id))?.reason || null }));
}

export async function uploadReceipt(ctx, { filename, contentType, contentBase64, sourceId }) {
  if (typeof contentBase64 !== "string" || !contentBase64) fail(400, "Choose a file.", "FILE");
  const c = await db(); const oid = toObjectId(org());
  const src = ok24(sourceId) ? await c.bkSources.findOne({ _id: toObjectId(sourceId), orgId: oid, status: "ACTIVE" }) : await c.bkSources.findOne({ orgId: oid, status: "ACTIVE", type: "UPLOAD" });
  if (!src) fail(409, "No receipts account is set up yet. Ask the owner to finish setup.", "NO_SOURCE");
  const r = await bk(ctx, "POST", ["documents"], { body: { sourceId: String(src._id), filename: String(filename || "receipt").slice(0, 120), contentType, contentBase64 } });
  return { document: r.document || r, duplicate: !!r.duplicate };
}

/** Save the checked fields and post the receipt as a DRAFT expense. */
export async function postReceipt(ctx, id, { vendor, total, currency, date, category }) {
  if (!ok24(id)) fail(400, "Unknown receipt.", "BAD_ID");
  const c = await db(); const oid = toObjectId(org());
  vendor = await onFile("vendor", vendor, oid); category = await onFile("category", category, oid);
  let doc = await c.bkDocuments.findOne({ _id: toObjectId(id), orgId: oid }); if (!doc) fail(404, "Receipt not found.", "NOT_FOUND");
  // A receipt left behind in its account's old department moves with the account first (only if the caller works in that department).
  const src = doc.sourceId ? await c.bkSources.findOne({ _id: doc.sourceId, orgId: oid }) : null;
  if (src && String(src.departmentId) !== String(doc.departmentId) && canAccessDepartment(ctx.membership, src.departmentId)) {
    const moved = await moveOpenSourceWork(c, oid, src._id, src.departmentId);
    await audit(ctx.email, "OPS_ACCOUNT_WORK_MOVED", { sourceId: String(src._id), ...moved });
    doc = await c.bkDocuments.findOne({ _id: doc._id });
  }
  const patch = {};
  if (vendor && vendor !== doc.fields?.vendor?.value) patch.vendor = vendor;
  if (total !== undefined && total !== "" && Number(total) !== doc.fields?.total?.value) patch.total = String(total);
  if (currency && currency !== doc.fields?.currency?.value) patch.currency = currency;
  if (date && date !== doc.fields?.invoiceDate?.value) patch.invoiceDate = date;
  if (!["SUPPLIER_INVOICE", "RECEIPT"].includes(doc.documentType)) patch.documentType = "RECEIPT";
  const item = await c.bkReviewItems.findOne({ orgId: oid, recordKind: "DOCUMENT", recordId: doc._id, status: "OPEN" });
  if (Object.keys(patch).length || doc.status === "NEEDS_REVIEW") {
    if (!item) fail(409, "This receipt can't be corrected here. Upload it again.", "NO_REVIEW_ITEM");
    await bk(ctx, "POST", ["review", String(item._id), "edit"], { body: { fields: patch } });
  }
  const r = await bk(ctx, "POST", ["documents", id, "post"]);
  if (r.expenseId && category) { const { expenses } = await getOrgCollections(); await expenses.updateOne({ _id: toObjectId(r.expenseId), orgId: oid, status: "DRAFT" }, { $set: { category: String(category).slice(0, 60), updatedAt: nowIso() } }); }
  return { expenseId: r.expenseId, status: "DRAFT" };
}

export async function importStatement(ctx, { sourceId, text, format }) {
  if (!ok24(sourceId)) fail(400, "Choose the account this statement is for.", "SOURCE");
  if (typeof text !== "string" || text.length < 10) fail(400, "Choose the statement file (CSV or OFX).", "FILE");
  const r = await bk(ctx, "POST", ["sources", sourceId, "import"], { body: { text, format: format || null } });
  await audit(ctx.email, "OPS_STATEMENT_IMPORTED", { sourceId, imported: r.imported || 0, duplicates: r.duplicates || 0 });
  return { imported: r.imported || 0, duplicates: r.duplicates || 0, invalid: r.invalidCount || 0, matched: r.reconciliation?.autoMatched ?? null, toReview: r.reconciliation?.humanReview ?? null };
}

/** Bank lines still open, each with its best suggestion. */
export async function listBankLines() {
  const c = await db(); const oid = toObjectId(org());
  const txns = await c.bkTransactions.find({ orgId: oid, status: { $in: ["UNMATCHED", "EXCEPTION", "HUMAN_REVIEW", "SUGGESTED"] } }).sort({ date: -1 }).limit(60).toArray();
  const ms = txns.length ? await c.bkMatches.find({ orgId: oid, transactionId: { $in: txns.map((t) => t._id) }, status: { $in: ["SUGGESTED", "AUTO_MATCHED"] } }).sort({ confidence: -1 }).toArray() : [];
  const best = new Map(); for (const m of ms) if (!best.has(String(m.transactionId))) best.set(String(m.transactionId), m);
  const srcs = new Map((await c.bkSources.find({ orgId: oid }).project({ name: 1 }).toArray()).map((s) => [String(s._id), s.name]));
  return txns.map((t) => { const m = best.get(String(t._id)); return { id: String(t._id), account: srcs.get(String(t.sourceId)) || "", date: t.date, description: t.description, counterparty: t.counterparty || null, amount: t.amount, currency: t.currency, direction: t.direction, status: t.status, suggestion: m ? { kind: m.targetKind, number: m.targetNumber || null, party: m.targetParty || null, confidence: m.confidence, explanation: m.explanation || null } : null }; });
}

/** If a bank line still sits in its account's old department, move the account's open work over first (caller must work there). */
async function followAccount(ctx, c, oid, rec) {
  const src = rec?.sourceId ? await c.bkSources.findOne({ _id: rec.sourceId, orgId: oid }) : null;
  if (!src || String(src.departmentId) === String(rec.departmentId) || !canAccessDepartment(ctx.membership, src.departmentId)) return;
  const moved = await moveOpenSourceWork(c, oid, src._id, src.departmentId);
  await audit(ctx.email, "OPS_ACCOUNT_WORK_MOVED", { sourceId: String(src._id), ...moved });
}

export async function confirmLine(ctx, id) { if (!ok24(id)) fail(400, "Unknown line.", "BAD_ID"); { const c = await db(); const oid = toObjectId(org()); await followAccount(ctx, c, oid, await c.bkTransactions.findOne({ _id: toObjectId(id), orgId: oid })); } const r = await bk(ctx, "POST", ["transactions", id, "confirm"], { body: { post: true } }); return { confirmed: !!r.confirmed }; }

/** An unexplained debit: record it as a DRAFT expense (the receipt can follow), then match the line to it. */
export async function expenseFromLine(ctx, id, { vendor, category, departmentId }) {
  if (!ok24(id)) fail(400, "Unknown line.", "BAD_ID");
  const c = await db(); const oid = toObjectId(org());
  const t = await c.bkTransactions.findOne({ _id: toObjectId(id), orgId: oid }); if (!t) fail(404, "Line not found.", "NOT_FOUND");
  if (t.direction !== "DEBIT") fail(409, "Only money going out can become an expense.", "NOT_DEBIT");
  vendor = await onFile("vendor", vendor || t.counterparty || t.description, oid); category = await onFile("category", category, oid);
  await followAccount(ctx, c, oid, t); t.departmentId = (await c.bkTransactions.findOne({ _id: t._id }))?.departmentId || t.departmentId;
  const { expenses, departments } = await getOrgCollections();
  const dept = ok24(departmentId) ? await departments.findOne({ _id: toObjectId(departmentId), orgId: oid }) : await departments.findOne({ _id: t.departmentId, orgId: oid });
  if (!dept) fail(400, "Choose a department.", "DEPT");
  const now = nowIso();
  const r = await expenses.insertOne({ orgId: oid, departmentId: dept._id, vendor: String(vendor || t.counterparty || t.description || "Bank payment").slice(0, 120), category: String(category || t.category || "Uncategorized").slice(0, 60), amount: Math.abs(t.amount), currency: t.currency, expenseDate: t.date, description: `From bank line: ${String(t.description || "").slice(0, 160)}`, status: "DRAFT", createdByEmail: ctx.email, createdAt: now, updatedAt: now, deletedAt: null, source: "ops-bank-line", bankTransactionId: t._id });
  await audit(ctx.email, "OPS_EXPENSE_FROM_BANK_LINE", { transactionId: id, expenseId: String(r.insertedId) });
  let matched = false;
  try { await bk(ctx, "POST", ["transactions", id, "process"]); const again = await c.bkTransactions.findOne({ _id: t._id }); if (["SUGGESTED", "HUMAN_REVIEW", "AUTO_MATCHED"].includes(again?.status)) { const m = await c.bkMatches.findOne({ orgId: oid, transactionId: t._id, targetKind: "EXPENSE", targetId: String(r.insertedId) }); if (m) { await bk(ctx, "POST", ["transactions", id, "confirm"], { body: { post: true } }); matched = true; } } } catch (e) { console.error("ops expense-from-line match:", e.message); }
  return { expenseId: String(r.insertedId), matched };
}

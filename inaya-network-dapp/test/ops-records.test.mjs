// test/ops-records.test.mjs -- /ops record keeping (Finance & Sales Ops Lead's requests, 19 Dec 2026) on the TEST database:
// reference numbers, expense<->document links, separate approval/payment/reconciliation statuses, account reconciliation,
// the extra month-end checks, CSV registers, the non-financial flag, manual commission adjustments and read-only billing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8); const HOME = new ObjectId(); process.env.SALES_HOME_ORG_ID = String(HOME);
const R = await import("../src/lib/opsPortal/records.js"); const C = await import("../src/lib/salesPortal/commission.js");
const { getBookkeeperCollections } = await import("../src/lib/bookkeeper/db.js");
const db = async () => (await connectToDatabase()).db;
const FIN = new ObjectId(), DEV = new ObjectId(); const now = new Date().toISOString();
const owner = { email: `owner-${RUN}@ops.test`, role: "owner", isOwner: true, membership: { role: "owner" } };
const prep = { email: `lead-${RUN}@ops.test`, role: "preparer", isOwner: false, membership: { role: "member", financeRole: "staff", financePreparer: true, departmentIds: [FIN] } };
const f = (v) => ({ value: v, confidence: 0.95, source: "ai" });

after(async () => {
  const d = await db(); const c = await getBookkeeperCollections();
  for (const k of ["bkDocuments", "bkSources", "bkTransactions", "bkMatches", "bkReviewItems"]) await c[k].deleteMany({ orgId: HOME });
  for (const k of ["expenses", "calendar_records", "org_activity", "suppliers"]) await d.collection(k).deleteMany({ orgId: HOME });
  await (await mongoClientPromise).close();
});

async function expense(over = {}) { const d = await db(); return (await d.collection("expenses").insertOne({ orgId: HOME, departmentId: FIN, vendor: "Hostinger", category: "Software & hosting", amount: 1200, currency: "PKR", expenseDate: "2026-12-14", status: "DRAFT", createdByEmail: prep.email, createdAt: now, updatedAt: now, deletedAt: null, ...over })).insertedId; }
async function doc(over = {}) { const c = await getBookkeeperCollections(); return (await c.bkDocuments.insertOne({ orgId: HOME, departmentId: FIN, channel: "UPLOAD", filename: `r-${randomUUID().slice(0, 6)}.pdf`, contentType: "application/pdf", fingerprint: randomUUID(), documentType: "RECEIPT", status: "EXTRACTED", fields: { vendor: f("Hostinger"), total: f(1200), currency: f("PKR") }, createdAt: now, ...over })).insertedId; }

test("pure: reconciliation maths and the non-financial flag", () => {
  const t = [{ direction: "CREDIT", amount: 500 }, { direction: "DEBIT", amount: 120.5 }, { direction: "DEBIT", amount: 79.5 }];
  assert.deepEqual(R.computeRecon({ opening: 1000, closing: 1300, txns: t }), { moneyIn: 500, moneyOut: 200, expected: 1300, difference: 0 });
  assert.equal(R.computeRecon({ opening: 1000, closing: 1290, txns: t }).difference, -10);
  assert.equal(R.computeRecon({ opening: null, closing: 1300, txns: t }).expected, null, "no opening: nothing to compare");
  assert.equal(R.notFinancial({ documentType: "UNKNOWN", status: "EXTRACTED" }), true);
  assert.equal(R.notFinancial({ documentType: "RECEIPT", status: "NEEDS_REVIEW", fields: {} }), true, "nothing readable");
  assert.equal(R.notFinancial({ documentType: "RECEIPT", status: "EXTRACTED", fields: { total: f(10) } }), false);
  assert.equal(R.formatRef("EXP", "2026", 7), "EXP-2026-00007");
});

test("reference numbers: every expense and document, unique, never reassigned", async () => {
  const e1 = await expense(), e2 = await expense({ expenseDate: "2027-01-02" }); const d1 = await doc();
  await R.ensureRefs(); await R.ensureRefs();
  const d = await db(); const c = await getBookkeeperCollections();
  const a = await d.collection("expenses").findOne({ _id: e1 }), b = await d.collection("expenses").findOne({ _id: e2 });
  assert.match(a.opsRef, /^EXP-2026-\d{5}$/); assert.match(b.opsRef, /^EXP-2027-\d{5}$/, "numbered by the expense's year");
  assert.match((await c.bkDocuments.findOne({ _id: d1 })).opsRef, new RegExp(`^RCP-${new Date().getUTCFullYear()}-\\d{5}$`));
  const e3 = await expense(); await R.ensureRefs(); const c3 = await d.collection("expenses").findOne({ _id: e3 });
  assert.notEqual(c3.opsRef, a.opsRef); assert.ok(c3.opsRef > a.opsRef, "numbers only go up");
  assert.equal((await d.collection("expenses").findOne({ _id: e1 })).opsRef, a.opsRef, "an existing number never changes");
});

test("links: a document attached to an existing expense is linked both ways; another department's stays refused", async () => {
  const e = await expense(); const dc = await doc(); const c = await getBookkeeperCollections();
  await c.bkReviewItems.insertOne({ orgId: HOME, departmentId: FIN, recordKind: "DOCUMENT", recordId: dc, status: "OPEN", type: "LOW_CONFIDENCE_EXTRACTION", createdAt: now });
  await R.ensureRefs(); await R.linkDocument(prep, String(e), String(dc));
  const exp = await (await db()).collection("expenses").findOne({ _id: e }); const d = await c.bkDocuments.findOne({ _id: dc });
  assert.equal(String(exp.supportingDocumentIds[0]), String(dc)); assert.equal(String(d.postedExpenseId), String(e)); assert.equal(d.status, "PROCESSED");
  assert.equal(await c.bkReviewItems.countDocuments({ recordId: dc, status: "OPEN" }), 0, "its open question is resolved");
  const links = await R.expenseLinks([exp]); assert.equal(links.get(String(e)).documents[0].ref, d.opsRef);
  const e2 = await expense(); await assert.rejects(R.linkDocument(prep, String(e2), String(dc)), /another expense/);
  const devExp = await expense({ departmentId: DEV }); await assert.rejects(R.linkDocument(prep, String(devExp), String(await doc())), /access/);
  await assert.rejects(R.linkDocument(prep, String(await expense({ status: "REJECTED" })), String(await doc())), /closed/);
});

test("statuses: approval, payment and reconciliation are separate", async () => {
  const draft = await expense(); const appr = await expense({ status: "APPROVED" });
  await assert.rejects(R.recordPayment(prep, String(draft), { paidAt: "2026-12-15", account: "NayaPay" }), /approved/);
  await assert.rejects(R.recordPayment(prep, String(appr), { paidAt: "2026-12-15" }), /account/);
  const d = await db(); let L = await R.expenseLinks(await d.collection("expenses").find({ _id: { $in: [draft, appr] } }).toArray());
  assert.equal(L.get(String(draft)).payment, "NOT_DUE"); assert.equal(L.get(String(appr)).payment, "UNPAID"); assert.equal(L.get(String(appr)).recon, "NOT_MATCHED");
  await R.recordPayment(prep, String(appr), { paidAt: "2026-12-15", account: "NayaPay", reference: "NP-1" });
  await assert.rejects(R.recordPayment(prep, String(appr), { paidAt: "2026-12-15", account: "NayaPay" }), /already/);
  // The payment then shows up on the bank statement and is matched: matched first, reconciled once the month balances.
  const c = await getBookkeeperCollections();
  const src = (await c.bkSources.insertOne({ orgId: HOME, type: "BANK_ACCOUNT", name: `NayaPay ${RUN}`, currency: "PKR", departmentId: FIN, status: "ACTIVE", createdAt: now })).insertedId;
  const tx = (await c.bkTransactions.insertOne({ orgId: HOME, departmentId: FIN, sourceId: src, date: "2026-12-15", amount: 1200, direction: "DEBIT", currency: "PKR", status: "CONFIRMED", fingerprint: randomUUID(), createdAt: now })).insertedId;
  await c.bkTransactions.insertOne({ orgId: HOME, departmentId: FIN, sourceId: src, date: "2026-12-20", amount: 5000, direction: "CREDIT", currency: "PKR", status: "UNMATCHED", balance: 13800, fingerprint: randomUUID(), createdAt: now });
  await c.bkMatches.insertOne({ orgId: HOME, transactionId: tx, targetKind: "EXPENSE", targetId: String(appr), status: "CONFIRMED", createdAt: now });
  L = await R.expenseLinks(await d.collection("expenses").find({ _id: { $in: [appr] } }).toArray());
  assert.equal(L.get(String(appr)).payment, "PAID"); assert.equal(L.get(String(appr)).paid.reference, "NP-1"); assert.equal(L.get(String(appr)).recon, "MATCHED");
  // Reconciliation for December: opening 10,000, statement closing 13,800 -> balanced.
  let rows = await R.reconciliation(prep, "2026-12"); let row = rows.find((x) => x.sourceId === String(src));
  assert.equal(row.status, "NOT_RECONCILED"); assert.equal(row.statementBalance, 13800); assert.equal(row.lines, 2);
  const s1 = await R.saveReconciliation(prep, { sourceId: String(src), period: "2026-12", opening: 10000, closing: 13700 });
  assert.equal(s1.difference, -100, "a difference is shown, not hidden");
  rows = await R.reconciliation(prep, "2026-12"); assert.equal(rows.find((x) => x.sourceId === String(src)).status, "DIFFERENCE");
  await R.saveReconciliation(prep, { sourceId: String(src), period: "2026-12", opening: 10000, closing: 13800, note: "typo in closing" });
  row = (await R.reconciliation(prep, "2026-12")).find((x) => x.sourceId === String(src));
  assert.equal(row.difference, 0); assert.equal(row.status, "LINES_OPEN", "balanced, one line still to match");
  const store = await d.collection("calendar_records").findOne({ orgId: HOME, kind: "ops_recon", sourceId: String(src) }); assert.equal(store.history.length, 1, "the earlier save is kept");
  L = await R.expenseLinks(await d.collection("expenses").find({ _id: { $in: [appr] } }).toArray()); assert.equal(L.get(String(appr)).recon, "RECONCILED");
  const jan = (await R.reconciliation(prep, "2027-01")).find((x) => x.sourceId === String(src));
  assert.equal(jan.opening, 13800, "January opens with December's closing"); assert.equal(jan.status, "NO_STATEMENT");
  await assert.rejects(R.saveReconciliation(prep, { sourceId: String(src), period: "2026-12", opening: "abc" }), /number/);
  const devSrc = (await c.bkSources.insertOne({ orgId: HOME, type: "BANK_ACCOUNT", name: `Dev ${RUN}`, departmentId: DEV, status: "ACTIVE", createdAt: now })).insertedId;
  await assert.rejects(R.saveReconciliation(prep, { sourceId: String(devSrc), period: "2026-12", opening: 1 }), /access/);
  assert.ok(!(await R.reconciliation(prep, "2026-12")).some((x) => x.sourceId === String(devSrc)), "accounts outside his departments are not listed");
  // Month-end checks.
  const views = (await R.expenseRegister(prep, "2026-12")).map((e) => ({ ...e, status: e.approval, expenseDate: e.date, receipt: e.documents.length > 0 }));
  const checks = R.opsChecklist({ period: "2026-12", expenses: views, recon: rows, documents: [{ notFinancial: true }] });
  assert.ok(checks.find((k) => k.key === "drafts").count >= 1); assert.equal(checks.find((k) => k.key === "not_financial").count, 1);
  assert.equal(checks.find((k) => k.key === "drafts").status, "BLOCKING");
});

test("registers: CSV exports with references and statuses, period check, logged", async () => {
  const x = await R.exportCsv(prep, "expenses", "2026-12");
  assert.match(x.csv, /"Reference",.*"Approval status".*"Payment status".*"Reconciliation status"/); assert.match(x.csv, /EXP-2026-\d{5}/); assert.match(x.csv, /NP-1/);
  assert.match(x.csv, /Confidential\. Exported by/);
  assert.match((await R.exportCsv(prep, "documents")).csv, /RCP-\d{4}-\d{5}/);
  assert.match((await R.exportCsv(prep, "reconciliation", "2026-12")).csv, /typo in closing/);
  await assert.rejects(R.exportCsv(prep, "reconciliation"), /month/); await assert.rejects(R.exportCsv(prep, "everything"), /export/);
  assert.ok((await R.expenseRegister(prep)).every((e) => e.department !== "Development"), "only his departments");
  assert.ok(await (await db()).collection("org_activity").countDocuments({ orgId: HOME, action: "OPS_EXPORT_DOWNLOADED" }) >= 3);
});

test("manual commission adjustment: separate linked line with a reason; never on your own commission", async () => {
  const c = await (await db()).collection("calendar_records");
  const orig = (await c.insertOne({ orgId: HOME, kind: "sp_ledger", earner: "partner", partnerId: new ObjectId(), customerName: "Acme", currency: "USD", type: "earned", status: "earned", eligibleAmount: 990, amount: 99, earnedAt: now })).insertedId;
  const mine = (await c.insertOne({ orgId: HOME, kind: "sp_ledger", earner: "ops", earnerEmail: prep.email, customerName: "Acme", currency: "USD", type: "earned", status: "earned", eligibleAmount: 990, amount: 49.5, earnedAt: now })).insertedId;
  const sctx = { email: prep.email, roles: ["prep", "manager"], isOwner: false };
  await assert.rejects(C.manualAdjustment(sctx, String(orig), { amount: 0, reason: "nothing" }), /adjustment/);
  await assert.rejects(C.manualAdjustment(sctx, String(orig), { amount: 10, reason: "x" }), /reason/);
  await assert.rejects(C.manualAdjustment(sctx, String(orig), { amount: 1000, reason: "too much here" }), /twice/);
  await assert.rejects(C.manualAdjustment(sctx, String(mine), { amount: 5, reason: "my own line" }), /own/);
  const a = await C.manualAdjustment(sctx, String(orig), { amount: -9.9, reason: "Agreed 10% discount on the first year" });
  assert.equal(a.type, "adjustment"); assert.equal(a.amount, -9.9); assert.equal(a.relatedId, String(orig)); assert.equal(a.status, "earned");
  assert.equal((await c.findOne({ _id: orig })).amount, 99, "the original line is unchanged");
  await assert.rejects(C.manualAdjustment({ email: "x@y", roles: [], isOwner: false }, String(orig), { amount: 1, reason: "not allowed" }), /./);
});

test("read-only billing view: subscriptions, payments, refunds, invoices and vendors", async () => {
  const d = await db(); await d.collection("suppliers").insertOne({ orgId: HOME, name: `Hostinger ${RUN}`, contactEmail: "billing@vendor.test", deletedAt: null, createdAt: now });
  const b = await R.billingView(prep);
  assert.equal(b.readOnly, true); for (const k of ["licenses", "payments", "refunds", "invoices", "vendors"]) assert.ok(Array.isArray(b[k]), k);
  assert.ok(b.vendors.some((v) => v.name === `Hostinger ${RUN}`));
  assert.ok(b.refunds.every((p) => p.status === "reversal")); assert.ok(b.payments.every((p) => p.status !== "reversal"));
});

test("assistant: answers from the guide and the caller's counts, no customer data, never acts", async () => {
  const AI = await import("../src/lib/workflows/ai.js"); const AS = await import("../src/lib/opsPortal/assistant.js");
  let seen = null; AI.__setAiProvider(async (x) => { seen = x; return { text: "1. Go to Receipts.\n2. Upload the file.", functionCalls: [] }; });
  try {
    const r = await AS.ask(prep, { question: "How do I add a receipt?", history: [{ role: "user", text: "hi" }, { role: "assistant", text: "Hello" }] });
    assert.match(r.answer, /Receipts/);
    assert.match(seen.system, /GUIDE:/); assert.match(seen.system, /Month being closed/); assert.doesNotMatch(seen.system, /Hostinger|billing@vendor/, "no record details reach the model");
    assert.equal(seen.contents.at(-1).parts[0].text, "How do I add a receipt?"); assert.equal(seen.contents[1].role, "model");
    await assert.rejects(AS.ask(prep, { question: " " }), /question/);
  } finally { AI.__setAiProvider(null); }
});

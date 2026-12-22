// test/erx-finance.test.mjs -- bank reconciliation through ERX (ERX SOW 6 "Finance reconciliation", 8 "End-to-end finance").
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup, makeOrg, cleanup, c, bc } from "./_bookkeeper-fixtures.mjs";
import { flushEvidence } from "../src/lib/bookkeeper/record.js";
import { importStatement } from "../src/lib/bookkeeper/bank.js";
import { getSource } from "../src/lib/bookkeeper/sources.js";
import { reconcile, confirmMatch, reverseMatch } from "../src/lib/bookkeeper/reconcile.js";
import { act } from "../src/lib/bookkeeper/review.js";
import { __setAiProvider } from "../src/lib/workflows/ai.js";
import { ccol } from "../src/lib/commerce/store.js";
import { K, mutateSettings, ensureErxIndexes } from "../src/lib/erx/store.js";
import * as E from "../src/lib/erx/engine.js";
import * as I from "../src/lib/erx/inbox.js";

let x; const made = [];
const DAY = 86400000; const key = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
before(async () => { await setup(); await ensureErxIndexes(); x = await ccol(); __setAiProvider(async () => { throw Object.assign(new Error("model offline"), { retryable: true }); }); });
after(async () => { __setAiProvider(null); await x.deleteMany({ orgId: { $in: made } }); await flushEvidence(); await cleanup(); });

async function company(label, { days = 0 } = {}) {
  const O = await makeOrg(label); made.push(O.orgId); await c.orgs.updateOne({ _id: O.orgId }, { $set: { "features.FEATURE_ERX": true } }); await c.invoices.deleteMany({ orgId: O.orgId });
  await mutateSettings(O.oid, O.owner, (s) => ({ ...s, workflows: { "bookkeeper.match": { mode: "APPROVE" }, "finance.unmatched": { mode: "APPROVE", config: { waitDays: days } }, "finance.overdue": { mode: "APPROVE" } } }));
  const invoice = async (no, total, extra = {}) => (await c.invoices.insertOne({ orgId: O.orgId, departmentId: O.finance, contactId: O.contact, invoiceNumber: no, issueDate: key(20), dueDate: key(-10), lineItems: [{ description: "Goods", quantity: 1, unitPrice: total }], total, currency: "USD", status: "SENT", createdByEmail: O.manager, createdAt: new Date().toISOString(), deletedAt: null, ...extra })).insertedId;
  const bank = async (rows) => { const r = await importStatement({ orgId: O.orgId, source: await getSource({ orgId: O.orgId, sourceId: O.bankId }), text: `Date,Description,Debit,Credit,Reference\n${rows.map((r) => `${r.date || key(1)},${r.desc},${r.debit ?? ""},${r.credit ?? ""},${r.ref ?? ""}`).join("\n")}`, actor: O.staff }); await reconcile({ orgId: O.orgId, scope: { sourceId: O.bankId }, useAi: false }); return r; };
  const props = (wf, st) => x.find({ orgId: O.orgId, kind: K.proposal, workflow: wf, ...(st ? { xStatus: st } : {}) }).sort({ createdAt: 1 }).toArray(); const scan = () => E.scanCompany({ orgId: O.oid });
  const mgr = { ...(await O.membership(O.manager)), financePreparer: false }; const approve = (p, m = mgr, o = {}) => E.approve({ orgId: O.oid, membership: m, email: m.email, proposalId: String(p._id), version: p.version, ...o }); const pays = () => c.payments.find({ orgId: O.orgId }).toArray();
  return { O, invoice, bank, props, scan, approve, pays, mgr, txn: (re) => bc.bkTransactions.findOne({ orgId: O.orgId, description: re }) };
}

test("exact match: one proposal, one payment after approval, a replay gives the same one, re-importing the file adds nothing", { timeout: 90000 }, async () => {
  const s = await company("exact"); const inv = await s.invoice("INV-3001", 345.6); const rows = [{ desc: "ACME CUSTOMER INC INV-3001", credit: "345.60" }]; assert.equal((await s.bank(rows)).imported, 1);
  const r = await s.scan(); assert.deepEqual(r.errors, []); const [p] = await s.props("bookkeeper.match"); assert.equal(p.xStatus, "OPEN"); assert.match(p.title, /USD 345\.60 received is for invoice INV-3001/); assert.ok(p.evidence.some((e) => /invoice number INV-3001/.test(e.detail))); assert.equal((await s.pays()).length, 0, "nothing is posted before a person confirms");
  // roles: sales can't see it, finance staff see it but can't confirm, another company gets nothing
  assert.equal(await E.getProposal({ orgId: s.O.oid, membership: await s.O.membership(s.O.salesUser), proposalId: String(p._id) }), null); const staff = await s.O.membership(s.O.staff); assert.ok(await E.getProposal({ orgId: s.O.oid, membership: staff, proposalId: String(p._id) })); assert.equal((await s.approve(p, staff)).status, 403);
  const all = await Promise.all([s.approve(p), s.approve(p), s.approve(p)]); const ok = all.filter((a) => !a.error); assert.ok(ok.length >= 1, JSON.stringify(all.map((a) => a.error))); assert.equal((await s.pays()).length, 1, "three clicks, one payment");
  const [pay] = await s.pays(); assert.equal(pay.amount, 345.6); assert.equal(String(pay.relatedInvoiceId), String(inv)); assert.equal(pay.origin?.actionNumber, p.number, JSON.stringify(pay.origin)); const again = await s.approve(p); assert.equal(again.action?.receipt?.id || again.proposal?.receipt?.id || again.receipt?.id, String(pay._id));
  assert.equal((await c.invoices.findOne({ _id: inv })).status, "SENT", "marking it paid stays its own approval"); assert.equal(await c.aiActionRequests.countDocuments({ orgId: s.O.orgId }), 1);
  // same statement again
  const twice = await s.bank(rows); assert.equal(twice.imported, 0); await s.scan(); assert.equal((await s.props("bookkeeper.match")).length, 1); assert.equal((await s.pays()).length, 1);
  await E.trackCompany({ orgId: s.O.oid }); let [q] = await s.props("bookkeeper.match"); assert.equal(q.outcome.state, "RECORDED"); assert.equal(q.xStatus, "TRACKING"); await c.invoices.updateOne({ _id: inv }, { $set: { status: "PAID" } }); await E.trackCompany({ orgId: s.O.oid }); [q] = await s.props("bookkeeper.match"); assert.equal(q.outcome.label, "Recorded, invoice paid"); assert.equal(q.xStatus, "CLOSED");
  const seen = await I.findByReceipt({ orgId: s.O.oid, membership: s.mgr, q: q.receipt.number }); assert.equal(seen.items[0].number, q.number, "support can start from the payment number");
});

test("two plausible invoices stay an exception until a person chooses; the choice becomes the action", { timeout: 90000 }, async () => {
  const s = await company("tie"); const a = await s.invoice("INV-4001", 500); await s.invoice("INV-4002", 500, { dueDate: key(-40) }); await s.bank([{ desc: "ACME CUSTOMER INC TRANSFER", credit: "500.00" }]); await s.scan();
  let [p] = await s.props("bookkeeper.match"); assert.equal(p.xStatus, "REVIEW", p.summary); assert.equal(p.command, null); assert.match(p.summary, /INV-4001.*INV-4002|INV-4002.*INV-4001/); assert.ok((await s.approve(p)).error); assert.equal((await s.pays()).length, 0);
  const t = await s.txn(/TRANSFER/); const item = await bc.bkReviewItems.findOne({ orgId: s.O.orgId, recordId: t._id }); const ch = await act({ orgId: s.O.orgId, itemId: String(item._id), action: "rematch", body: { targetKind: "INVOICE", targetId: String(a), amount: 500 }, membership: s.mgr, actorEmail: s.mgr.email }); assert.ok(!ch.error, JSON.stringify(ch));
  assert.equal((await s.txn(/TRANSFER/)).status, "CONFIRMED"); await s.scan(); assert.equal((await s.props("bookkeeper.match", "WITHDRAWN")).length, 1, "decided on the bank line itself: the action withdraws"); const paid = await s.pays(); assert.equal(paid.length, 1); assert.equal(String(paid[0].relatedInvoiceId), String(a));
});

test("partial payment, paid invoice and changed match are refused or shown as exceptions", { timeout: 90000 }, async () => {
  const s = await company("weak"); await s.invoice("INV-5001", 900); await s.bank([{ desc: "ACME CUSTOMER INC INV-5001 PART", credit: "400.00" }]); await s.scan(); const [p] = await s.props("bookkeeper.match"); assert.equal(p.xStatus, "REVIEW"); assert.match(p.summary, /less than|below|Underpaid/i);
  const inv = await s.invoice("INV-5002", 120); await s.bank([{ desc: "ACME CUSTOMER INC INV-5002", credit: "120.00" }]); await s.scan(); const q = (await s.props("bookkeeper.match", "OPEN"))[0]; await c.invoices.updateOne({ _id: inv }, { $set: { status: "PAID" } }); const r = await s.approve(q); assert.ok(r.error, "the invoice was paid in the meantime"); assert.equal((await s.pays()).length, 0);
});

test("lost answer: the payment exists, recovery finds it by its operation id instead of paying twice", { timeout: 90000 }, async () => {
  const s = await company("lost"); await s.invoice("INV-6001", 75); await s.bank([{ desc: "ACME CUSTOMER INC INV-6001", credit: "75.00" }]); await s.scan(); const [p] = await s.props("bookkeeper.match"); await s.approve(p, s.mgr, { fault: "after_command" }).catch(() => null);
  assert.equal((await s.pays()).length, 1); await E.recoverCompany({ orgId: s.O.oid, now: new Date(Date.now() + 600000) }); const [q] = await s.props("bookkeeper.match"); assert.ok(["TRACKING", "CLOSED"].includes(q.xStatus), q.xStatus); assert.equal((await s.pays()).length, 1); assert.equal(q.receipt.id, String((await s.pays())[0]._id));
  // crash before anything was written: the transaction left nothing behind, and a retry does it once
  await s.invoice("INV-6002", 80); await s.bank([{ desc: "ACME CUSTOMER INC INV-6002", credit: "80.00" }]); await s.scan(); const p2 = (await s.props("bookkeeper.match", "OPEN"))[0]; await s.approve(p2, s.mgr, { fault: "before_command" }).catch(() => null); assert.equal((await s.pays()).length, 1); await E.recoverCompany({ orgId: s.O.oid, now: new Date(Date.now() + 600000) }); assert.equal((await s.pays()).length, 2);
});

test("the bookkeeper's own confirm button: two people at once still record one payment, and the action withdraws", { timeout: 90000 }, async () => {
  const s = await company("race"); await s.invoice("INV-7001", 60); await s.bank([{ desc: "ACME CUSTOMER INC INV-7001", credit: "60.00" }]); await s.scan(); const t = await s.txn(/INV-7001/); const go = () => confirmMatch({ orgId: s.O.orgId, transactionId: String(t._id), membership: s.mgr, actorEmail: s.mgr.email });
  await Promise.all([go(), go(), go(), go()]); assert.equal((await s.pays()).length, 1); await s.scan(); assert.equal((await s.props("bookkeeper.match", "WITHDRAWN")).length, 1);
  // taken back in the bookkeeper: an action's outcome says so
  await s.invoice("INV-7002", 61); await s.bank([{ desc: "ACME CUSTOMER INC INV-7002", credit: "61.00" }]); await s.scan(); const p = (await s.props("bookkeeper.match", "OPEN"))[0]; assert.ok(!(await s.approve(p)).error); await reverseMatch({ orgId: s.O.orgId, transactionId: p.command.args.transactionId, actorEmail: s.mgr.email, reason: "wrong" }); await E.trackCompany({ orgId: s.O.oid }); assert.equal((await x.findOne({ _id: p._id })).outcome.state, "REVERSED");
});

test("supplier bill paid from the bank: one draft expense and one payment, however often it is confirmed", { timeout: 90000 }, async () => {
  const s = await company("bill"); const doc = (await bc.bkDocuments.insertOne({ orgId: s.O.orgId, departmentId: s.O.finance, filename: "abc.txt", documentType: "SUPPLIER_INVOICE", status: "EXTRACTED", fields: { vendor: { value: "ABC Ltd" }, total: { value: 210 }, currency: { value: "USD" }, invoiceNumber: { value: "ABC-77" }, invoiceDate: { value: key(5) } }, createdAt: new Date().toISOString() })).insertedId;
  await s.bank([{ desc: "ABC LTD ABC-77", debit: "210.00" }]); await s.scan(); const [p] = await s.props("bookkeeper.match", "OPEN"); assert.ok(p, "the bill matches"); const rs = await Promise.all([s.approve(p), s.approve(p)]); assert.ok(rs.some((r) => !r.error), JSON.stringify(rs.map((r) => r.error)));
  assert.equal((await s.pays()).length, 1); const ex = await c.expenses.find({ orgId: s.O.orgId, bookkeeperDocumentId: doc }).toArray(); assert.equal(ex.length, 1); assert.equal(ex[0].status, "DRAFT", "the expense keeps its own approval"); assert.equal(String((await s.pays())[0].relatedExpenseId), String(ex[0]._id));
});

test("unexplained receipt: one private case, closed when the line is matched; overdue invoice: one reminder, closed when paid", { timeout: 90000 }, async () => {
  const s = await company("case"); await s.bank([{ desc: "UNKNOWN SENDER 991", credit: "77.00" }]); const late = await s.invoice("INV-8001", 300, { dueDate: key(20) }); await s.scan(); await s.scan(); const cases = await s.props("finance.unmatched"); assert.equal(cases.length, 1); const r = await s.approve(cases[0]); assert.ok(!r.error, r.error); await s.approve(cases[0]); let tasks = await c.tasks.find({ orgId: s.O.orgId }).toArray(); assert.equal(tasks.length, 1); assert.equal(tasks[0].visibility, "PRIVATE"); assert.doesNotMatch(tasks[0].title, /UNKNOWN SENDER/, "bank text isn't copied into the task title");
  const [o] = await s.props("finance.overdue"); assert.match(o.title, /INV-8001 is past its due date/); assert.match(o.evidence[1].detail, /20 days ago/); assert.equal(o.command.type, "invoice.remind"); assert.ok(!(await s.approve(o)).error); assert.equal((await c.invoices.findOne({ _id: late })).reminders.length, 1); assert.equal(await c.tasks.countDocuments({ orgId: s.O.orgId }), 1, "a reminder, no extra task");
  await c.invoices.updateOne({ _id: late }, { $set: { status: "PAID" } }); await bc.bkTransactions.updateOne({ orgId: s.O.orgId, description: /UNKNOWN/ }, { $set: { status: "CONFIRMED" } }); await E.trackCompany({ orgId: s.O.oid }); for (const wf of ["finance.unmatched", "finance.overdue"]) { const [d] = await s.props(wf); assert.equal(d.outcome.state, "ACHIEVED", wf); assert.equal(d.xStatus, "CLOSED"); }
  await s.scan(); assert.equal((await c.tasks.countDocuments({ orgId: s.O.orgId })), 1);
});

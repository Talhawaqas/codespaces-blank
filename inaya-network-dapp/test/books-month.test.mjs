// test/books-month.test.mjs -- faults found by playing a whole month for a 25-person company (25 Dec 2026): tax inside
// invoices, part payments, foreign-currency payroll, staff loans and unpaid leave in the books and balances.
// Run: node --env-file=.env.local --import ./test/_next-loader.mjs --test --test-force-exit test/books-month.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import { syncLedger, trialBalance, listEntries } from "../src/lib/ledger.js";
import { receivedByInvoice, balanceOf, sumByCurrency } from "../src/lib/invoiceBalance.js";
import { getLeaveBalance } from "../src/lib/leave-workflow.js";
import { invoicesForContact } from "../src/lib/support/customers.js";
import * as P from "../src/lib/payroll/store.js";
import mongoClientPromise from "../src/lib/mongodb.js";

let c; const orgIds = []; const now = "2026-09-01T00:00:00.000Z";
before(async () => { await ensureOrgIndexes(); c = await getOrgCollections(); });
after(async () => {
  const f = { orgId: { $in: orgIds } };
  await Promise.all([c.invoices, c.payments, c.salesOrders, c.employees, c.leaveRequests, c.ledgerAccounts, c.journalEntries, c.orgActivity, c.auditChainEntries, c.auditChainHeads, c.db.collection("calendar_records")].map((x) => x.deleteMany(f)));
  await c.orgs.deleteMany({ _id: { $in: orgIds } }); await (await mongoClientPromise).close();
});
const org = async () => { const r = await c.orgs.insertOne({ name: "books-month", createdAt: now }); orgIds.push(r.insertedId); return r.insertedId; };
const inv = async (o, x) => (await c.invoices.insertOne({ orgId: o, departmentId: o, invoiceNumber: `I-${Math.random().toString(36).slice(2, 7)}`, currency: "USD", issueDate: "2026-09-02", createdAt: now, updatedAt: now, deletedAt: null, ...x })).insertedId;
const pay = async (o, invoice, amount, x = {}) => (await c.payments.insertOne({ orgId: o, departmentId: o, direction: "INCOMING", amount, currency: "USD", status: "APPROVED", relatedInvoiceId: invoice, paymentDate: "2026-09-05", createdAt: now, updatedAt: now, deletedAt: null, ...x })).insertedId;
const books = async (o) => { const s = await syncLedger(String(o)); assert.deepEqual(s.errors, []); const t = await trialBalance(String(o)); assert.equal(t.balanced, true); return Object.fromEntries(t.rows.map((r) => [r.code, Math.round((r.debit - r.credit) * 100) / 100]).filter(([, v]) => v)); };
const zero = (v) => assert.equal(v || 0, 0);
const L = [{ description: "Work", quantity: 1, unitPrice: 100 }];

test("tax in an invoice is owed to the tax office, never income", async () => {
  const o = await org();
  await inv(o, { total: 118, subtotal: 100, taxTotal: 18, status: "SENT", lineItems: L });
  await inv(o, { total: 118, subtotal: 100, status: "SENT", lineItems: L, documentTerms: { taxPercent: 18 } }); // saved before taxTotal existed
  await inv(o, { total: 150, subtotal: 150, status: "SENT", lineItems: L, documentTerms: { taxPercent: 18 } }); // lines don't explain the total: no guess
  await inv(o, { total: 70, status: "SENT" });
  assert.deepEqual(await books(o), { 1100: 456, 2100: -36, 4000: -420 });
});

test("a cancelled invoice reverses exactly what was posted, tax included", async () => {
  const o = await org(); const i = await inv(o, { total: 32863, taxTotal: 5013, status: "SENT", currency: "PKR" });
  const b = await books(o); assert.equal(b[1100], 118); assert.equal(b[4000], -100); assert.equal(b[2100], -18);
  await c.invoices.updateOne({ _id: i }, { $set: { status: "CANCELLED" } });
  assert.deepEqual(await books(o), {});
});

test("part payments reach the books and the balance as they come in, and are never counted twice", async () => {
  const o = await org(); const contactId = o; const i = await inv(o, { total: 118, taxTotal: 18, status: "SENT", contactId });
  await pay(o, i, 50); await pay(o, i, 20, { status: "RECORDED" }); await pay(o, i, 5000, { currency: "PKR" });
  let b = await books(o); assert.equal(b[1000], 50); assert.equal(b[1100], 68);
  const row = await c.invoices.findOne({ _id: i }); const got = (await receivedByInvoice(o, [row])).get(String(i)); assert.equal(got, 50); assert.equal(balanceOf(row, got), 68);
  assert.equal((await invoicesForContact(o, contactId))[0].outstanding, 68, "the customer sees what is really left");
  await pay(o, i, 40); await c.invoices.updateOne({ _id: i }, { $set: { status: "PAID" } });
  b = await books(o); assert.equal(b[1000], 118); zero(b[1100]);
  await pay(o, i, 28); b = await books(o); assert.equal(b[1000], 118, "recorded after the invoice was marked paid"); zero(b[1100]);
  const j = await inv(o, { total: 10, status: "SENT" }); await pay(o, j, 25); b = await books(o); zero(b[1100]); assert.equal(b[1000], 128);
  await books(o); assert.equal((await listEntries(String(o))).length, 6);
});

test("deposits, part payments and the final settlement add up to the invoice", async () => {
  const o = await org(); const i = await inv(o, { total: 200, status: "SENT" });
  await c.salesOrders.insertOne({ orgId: o, orderNumber: "SO-1", currency: "USD", invoiceId: i, payments: [{ no: "P1", kind: "DEPOSIT", amountMinor: 6000, at: now }] });
  await pay(o, i, 90); const row = await c.invoices.findOne({ _id: i }); assert.equal(balanceOf(row, (await receivedByInvoice(o, [row])).get(String(i))), 50);
  let b = await books(o); assert.equal(b[1000], 150); assert.equal(b[2200], -60); assert.equal(b[1100], 110);
  await c.invoices.updateOne({ _id: i }, { $set: { status: "PAID" } }); b = await books(o);
  assert.equal(b[1000], 200); zero(b[2200]); zero(b[1100]); assert.equal(b[4000], -200);
});

test("amounts in different currencies are never added together", () => {
  assert.deepEqual(sumByCurrency([{ currency: "PKR", v: 0.1 }, { currency: "PKR", v: 0.2 }, { v: 5 }], (r) => r.v), { PKR: 0.3, USD: 5 });
  assert.equal(balanceOf({ status: "PAID", total: 10 }), 0); assert.equal(balanceOf({ status: "OVERDUE", total: 10 }, 12), 0);
});

test("unpaid leave comes off the salary, not off the paid allowance", async () => {
  const o = await org(); const e = (await c.employees.insertOne({ orgId: o, annualLeaveAllocationDays: 14 })).insertedId; const y = new Date().getFullYear();
  for (const leaveType of ["ANNUAL", "UNPAID", "Leave without pay"]) await c.leaveRequests.insertOne({ orgId: o, employeeId: e, leaveType, startDate: `${y}-03-02`, endDate: `${y}-03-03`, status: "APPROVED" });
  assert.deepEqual(await getLeaveBalance(String(o), String(e)), { allocationDays: 14, usedDays: 2, remainingDays: 12 });
});

test("rupee payroll and staff loans are converted for the dollar books", async () => {
  const o = await org(); const owner = { role: "owner", email: "o@x.test", departmentIds: [] }; const hr = { role: "member", hrRole: "manager", email: "h@x.test", departmentIds: [] }; const a = { orgId: String(o) };
  const e = (await c.employees.insertOne({ orgId: o, fullName: "Test Person", joiningDate: "2025-01-01", employmentStatus: "ACTIVE", deletedAt: null })).insertedId;
  await P.saveSettings({ ...a, membership: hr, actorEmail: hr.email, input: { country: "PK", currency: "PKR" } }); await P.confirmPreset({ ...a, membership: hr, actorEmail: hr.email });
  const loan = await P.createLoan({ ...a, membership: hr, actorEmail: hr.email, employeeId: String(e), input: { principal: 27850, installment: 27850 } }); assert.ok(loan.loanId);
  await P.createLoan({ ...a, membership: hr, actorEmail: hr.email, employeeId: String(e), input: { principal: 5570, installment: 5570, alreadyPaid: true } });
  const b = await books(o); assert.equal(b[1300], 100, "only the loan paid out now"); assert.equal(b[1000], -100);
  const [entry] = await listEntries(String(o)); assert.equal(entry.lines[0].originalAmount, 27850); assert.equal(entry.lines[0].originalCurrency, "PKR"); assert.ok(owner);
});

test("no endpoint reads a request body without guarding against an empty (JSON null) one", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs"); const bad = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = `${d}/${f}`; if (statSync(p).isDirectory()) walk(p); else if (f.endsWith(".js")) for (const l of readFileSync(p, "utf8").split("\n")) if (/await (req|request)\.json\(\)/.test(l) && !/\?\? \{\}|\|\| \{\}/.test(l) && !l.trim().startsWith("//")) bad.push(`${p}: ${l.trim().slice(0, 80)}`); } };
  walk("src/app/api"); assert.deepEqual(bad, []);
});

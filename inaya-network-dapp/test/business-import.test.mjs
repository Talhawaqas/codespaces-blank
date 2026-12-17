// test/business-import.test.mjs -- Launch Readiness Phase 1 (migration): CSV/Excel import of products, customers, suppliers,
// opening stock, employees and opening balances. Synthetic company; nothing is e-mailed.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

delete process.env.RESEND_API_KEY;
const { getOrgCollections } = await import("../src/lib/orgs.js");
const I = await import("../src/lib/businessImport.js");
const { trialBalance, syncLedger } = await import("../src/lib/ledger.js");
const { totalStockForProduct } = await import("../src/lib/inventory.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;

const RUN = randomBytes(3).toString("hex");
let orgId, oid, dept, owner, member;
const actorEmail = `owner-${RUN}@example.com`;
before(async () => {
  const c = await getOrgCollections();
  oid = (await c.orgs.insertOne({ name: `Import Co ${RUN}`, createdAt: new Date().toISOString() })).insertedId; orgId = String(oid);
  dept = String((await c.departments.insertOne({ orgId: oid, name: "Main", createdAt: new Date().toISOString() })).insertedId);
  await c.warehouses.insertOne({ orgId: oid, departmentId: oid, name: "Main warehouse", createdAt: new Date().toISOString() });
  await c.warehouses.insertOne({ orgId: oid, departmentId: oid, name: "Branch 2", createdAt: new Date().toISOString() });
  owner = { orgId: oid, email: actorEmail, role: "owner" }; member = { orgId: oid, email: `m-${RUN}@example.com`, role: "member" };
});
after(async () => {
  const c = await getOrgCollections();
  for (const k of ["invoices", "expenses", "products", "crmContacts", "suppliers", "employees", "warehouses", "stockLevels", "stockMovements", "journalEntries", "departments", "migrationRuns"]) await c[k]?.deleteMany({ orgId: oid }).catch(() => {});
  await c.db.collection("ledger_accounts").deleteMany({ orgId: oid }).catch(() => {});
  await c.orgs.deleteMany({ _id: oid });
  await (await clientPromise).close().catch(() => {});
});
const csv = (s) => { const r = I.parseCsv(s); return { headers: r[0], rows: r.slice(1) }; };

test("CSV parser: quotes, commas in quotes, CRLF, BOM, blank lines", () => {
  assert.deepEqual(I.parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n3,4'), [["a", "b"], ["x, y", 'say "hi"'], ["3", "4"]]);
  for (const t of Object.keys(I.IMPORT_TYPES)) { const p = I.parseCsv(I.templateCsv(t)); assert.equal(p[0].length, Object.keys(I.IMPORT_TYPES[t].fields).length, t); }
});

test("only owner/admin; preview writes nothing and reports row errors and duplicates", async () => {
  const table = csv(`Item Code,Product Name,Price\nSKU-${RUN}-1,Tea,2.5\nSKU-${RUN}-2,,3\nSKU-${RUN}-1,Tea again,2\nSKU-${RUN}-3,Coffee,abc`);
  assert.equal((await I.previewImport({ orgId, membership: member, type: "product", table, departmentId: dept })).status, 403);
  const p = await I.previewImport({ orgId, membership: owner, type: "product", table, departmentId: dept });
  assert.ok(!p.error, JSON.stringify(p));
  assert.deepEqual(p.mapping, { sku: 0, name: 1, unitPrice: 2 });
  assert.equal(p.summary.ready, 1); assert.equal(p.summary.errors, 2); assert.equal(p.summary.duplicates, 1);
  assert.match(p.rows[1].errors[0], /Name/); assert.match(p.rows[2].duplicate, /row 2/);
  assert.equal(await (await getOrgCollections()).products.countDocuments({ orgId: oid }), 0, "preview wrote nothing");
});

test("products commit: valid rows saved, bad rows reported, same file twice imports once, existing never overwritten", async () => {
  const table = csv(`SKU,Name,Sale price\nSKU-${RUN}-1,Tea,2.5\nSKU-${RUN}-2,Sugar,1\nSKU-${RUN}-9,,1`);
  const r = await I.commitImport({ orgId, membership: owner, actorEmail, type: "product", table, departmentId: dept, fileName: "products.csv" });
  assert.ok(!r.error, JSON.stringify(r));
  assert.equal(r.run.status, "COMPLETED"); assert.equal(r.run.counts.created, 2); assert.equal(r.run.counts.rowErrors, 1);
  const again = await I.commitImport({ orgId, membership: owner, actorEmail, type: "product", table, departmentId: dept });
  assert.equal(again.alreadyImported, true); assert.equal(again.run.id, r.run.id);
  const changed = csv(`SKU,Name,Sale price\nSKU-${RUN}-1,Tea RENAMED,99\nSKU-${RUN}-3,Milk,2`);
  const r2 = await I.commitImport({ orgId, membership: owner, actorEmail, type: "product", table: changed, departmentId: dept });
  assert.equal(r2.run.counts.created, 1); assert.equal(r2.run.counts.skippedDuplicates, 1);
  const tea = await (await getOrgCollections()).products.findOne({ orgId: oid, sku: `SKU-${RUN}-1` });
  assert.equal(tea.name, "Tea"); assert.equal(tea.unitPrice, 2.5);
});

test("opening stock: totals match the file; one bad row saves nothing; warehouse must be clear", async () => {
  const bad = csv(`SKU,Quantity,Warehouse\nSKU-${RUN}-1,10,Main warehouse\nNOPE-${RUN},5,Main warehouse`);
  const b = await I.commitImport({ orgId, membership: owner, actorEmail, type: "stock", table: bad });
  assert.equal(b.status, 422); assert.match(b.error, /all rows or none/);
  const p = await (await getOrgCollections()).products.findOne({ orgId: oid, sku: `SKU-${RUN}-1` });
  assert.equal(await totalStockForProduct(orgId, p._id), 0);
  const noWh = await I.previewImport({ orgId, membership: owner, type: "stock", table: csv(`SKU,Quantity\nSKU-${RUN}-1,3`) });
  assert.match(noWh.rows[0].errors.join(" "), /which warehouse/);
  const good = csv(`SKU,Quantity,Warehouse\nSKU-${RUN}-1,10,Main warehouse\nSKU-${RUN}-1,4,Branch 2\nSKU-${RUN}-2,7.5,main WAREHOUSE`);
  const g = await I.commitImport({ orgId, membership: owner, actorEmail, type: "stock", table: good });
  assert.ok(!g.error, JSON.stringify(g));
  assert.deepEqual(g.run.reconciliation, { quantityInFile: 21.5, quantityImported: 21.5 });
  assert.equal(await totalStockForProduct(orgId, p._id), 14);
});

test("opening balances: must balance; posted once as one entry; trial balance reconciles", async () => {
  const unbalanced = csv(`Account code,Debit,Credit\n1000,5000,\n3000,,4000`);
  const u = await I.commitImport({ orgId, membership: owner, actorEmail, type: "opening_balance", table: unbalanced });
  assert.equal(u.status, 422); assert.match(u.error, /don't balance/);
  const both = await I.previewImport({ orgId, membership: owner, type: "opening_balance", table: csv(`Account code,Debit,Credit\n1000,5,5\n9999,1,`) });
  assert.match(both.rows[0].errors[0], /either Debit or Credit/); assert.match(both.rows[1].errors[0], /Unknown account/);
  const ok = csv(`Account code,Debit,Credit,Note\n1000,5000,,Cash\n1100,1200.50,,Receivables\n2000,,700.50,Payables\n3000,,5500,Equity`);
  const r = await I.commitImport({ orgId, membership: owner, actorEmail, type: "opening_balance", table: ok });
  assert.ok(!r.error, JSON.stringify(r)); assert.equal(r.run.reconciliation.posted, true);
  const again = await I.commitImport({ orgId, membership: owner, actorEmail, type: "opening_balance", table: ok });
  assert.equal(again.alreadyImported, true);
  assert.equal(await (await getOrgCollections()).journalEntries.countDocuments({ orgId: oid, "source.type": "import" }), 1);
  const tb = await trialBalance(orgId);
  const rows = tb.rows || tb.accounts || tb;
  const tot = JSON.stringify(tb);
  assert.ok(/6200\.5/.test(tot), "trial balance carries the imported totals: " + tot.slice(0, 300));
});

test("opening balances from another system: accounts matched by name, missing ones created from their type", async () => {
  const noType = await I.previewImport({ orgId, membership: owner, type: "opening_balance", table: csv(`Account,Debit,Credit\nShop fit-out,400,`) });
  assert.match(noType.rows[0].errors[0], /Add an "Account type" column/);
  const t = csv(`Account,Account Type,Debit,Credit\nCash,Bank,100,\nShop fit-out,Fixed Asset,400,\nBank loan,Long Term Liability,,300\nOwner's Equity,Equity,,200\nShop fit-out,Fixed Asset,50,\nTax expense,Expense,,50`);
  const pv = await I.previewImport({ orgId, membership: owner, type: "opening_balance", table: t });
  assert.equal(pv.summary.errors, 0, JSON.stringify(pv.rows.map((r) => r.errors)));
  assert.equal(pv.rows[0].record.accountCode, "1000", "Cash matched by name");
  assert.equal(pv.rows[1].record.accountCode, pv.rows[4].record.accountCode, "same new account used twice in one file");
  const r = await I.commitImport({ orgId, membership: owner, actorEmail, type: "opening_balance", table: t });
  assert.ok(!r.error, JSON.stringify(r)); assert.equal(r.run.reconciliation.posted, true);
  const accs = await (await getOrgCollections()).ledgerAccounts.find({ orgId: oid, name: { $in: ["Shop fit-out", "Bank loan", "Tax expense"] } }).toArray();
  assert.deepEqual(accs.map((a) => `${a.name}:${a.type}`).sort(), ["Bank loan:LIABILITY", "Shop fit-out:ASSET", "Tax expense:EXPENSE"]);
  assert.equal(I.accountTypeOf("Sales Tax Payable"), "LIABILITY"); assert.equal(I.accountTypeOf("Other Income"), "REVENUE"); assert.equal(I.accountTypeOf("nonsense"), null);
});

test("customers, suppliers, employees: emails checked, duplicates by email or name skipped", async () => {
  const cu = await I.commitImport({ orgId, membership: owner, actorEmail, type: "customer", departmentId: dept, table: csv(`Name,Email\nAcme ${RUN},a-${RUN}@example.com\nBad,not-an-email\nAcme again,A-${RUN}@EXAMPLE.com`) });
  assert.equal(cu.run.counts.created, 1); assert.equal(cu.run.counts.rowErrors, 1); assert.equal(cu.run.counts.skippedDuplicates, 1);
  const su = await I.commitImport({ orgId, membership: owner, actorEmail, type: "supplier", departmentId: dept, table: csv(`Supplier,Email\nBeans ${RUN},\nBeans ${RUN},`) });
  assert.equal(su.run.counts.created, 1); assert.equal(su.run.counts.skippedDuplicates, 1);
  const em = await I.commitImport({ orgId, membership: owner, actorEmail, type: "employee", departmentId: dept, table: csv(`Full name,Job title,Joining date\nSam ${RUN},Cashier,2027-01-02\nKim ${RUN},Cook,someday`) });
  assert.equal(em.run.counts.created, 1); assert.equal(em.run.counts.rowErrors, 1);
  const e = await (await getOrgCollections()).employees.findOne({ orgId: oid, fullName: `Sam ${RUN}` });
  assert.equal(e.employmentStatus, "ONBOARDING");
  const missingDept = await I.previewImport({ orgId, membership: owner, type: "customer", table: csv(`Name\nX`) });
  assert.match(missingDept.error, /department/);
  const h = await I.listImports({ orgId, membership: owner });
  assert.ok(h.imports.length >= 6); assert.ok(h.imports.every((x) => x.status));
});

test("open invoices, open bills and sales history: linked to their customer/supplier, never posted to the books twice", async () => {
  const c = await getOrgCollections();
  await I.commitImport({ orgId, membership: owner, actorEmail, type: "customer", table: csv(`Name,Email\nBilal Traders ${RUN},bilal-${RUN}@example.com`), departmentId: dept });
  await I.commitImport({ orgId, membership: owner, actorEmail, type: "supplier", table: csv(`Name,Email\nKarachi Supplies ${RUN},ks-${RUN}@example.com`), departmentId: dept });
  const inv = csv(`Customer,Invoice number,Invoice date,Due date,Amount due\nBilal Traders ${RUN},OLD-${RUN}-1,2026-11-01,2026-11-30,250\nNobody ${RUN},OLD-${RUN}-2,2026-11-01,,10\nBilal Traders ${RUN},OLD-${RUN}-1,2026-11-01,,250`);
  const pv = await I.previewImport({ orgId, membership: owner, type: "open_invoice", table: inv, departmentId: dept });
  assert.match(pv.rows[1].errors[0], /No customer called/); assert.match(pv.rows[2].duplicate, /Same as row 2/);
  const ok = csv(`Customer,Invoice number,Invoice date,Due date,Amount due\nbilal-${RUN}@example.com,OLD-${RUN}-1,2026-11-01,2026-11-30,250\nBilal Traders ${RUN},OLD-${RUN}-3,2026-12-01,2099-01-31,75.5`);
  const r = await I.commitImport({ orgId, membership: owner, actorEmail, type: "open_invoice", table: ok, departmentId: dept });
  assert.ok(!r.error, JSON.stringify(r)); assert.equal(r.run.counts.created, 2);
  const invs = await c.invoices.find({ orgId: oid, opening: true }).sort({ invoiceNumber: 1 }).toArray();
  assert.deepEqual(invs.map((x) => [x.status, x.total, !!x.contactId]), [["OVERDUE", 250, true], ["SENT", 75.5, true]]);
  const b = await I.commitImport({ orgId, membership: owner, actorEmail, type: "open_bill", table: csv(`Vendor,Bill number,Bill date,Amount due\nKarachi Supplies ${RUN},B-${RUN},2026-11-20,120`), departmentId: dept });
  assert.ok(!b.error, JSON.stringify(b)); assert.equal(b.run.counts.created, 1);
  const again = await I.previewImport({ orgId, membership: owner, type: "open_bill", table: csv(`Vendor,Bill number,Amount due\nKarachi Supplies ${RUN},B-${RUN},120`), departmentId: dept });
  assert.match(again.rows[0].duplicate, /already exists/);
  const h = await I.commitImport({ orgId, membership: owner, actorEmail, type: "sales_history", table: csv(`Date,Total,Receipt\n2026-10-02,48.5,R-${RUN}-1\n2026-10-03,12,R-${RUN}-2`), departmentId: dept });
  assert.ok(!h.error, JSON.stringify(h)); assert.equal(h.run.counts.created, 2);
  assert.equal(await c.invoices.countDocuments({ orgId: oid, historical: true, status: "PAID" }), 2);
  const before = await c.journalEntries.countDocuments({ orgId: oid });
  await syncLedger(orgId);
  const posted = await c.journalEntries.find({ orgId: oid, "source.type": { $in: ["INVOICE", "EXPENSE"] } }).toArray();
  assert.equal(posted.length, 0, "opening invoices, opening bills and history are not posted again: " + JSON.stringify(posted.map((e) => e.memo)));
  assert.ok((await c.journalEntries.countDocuments({ orgId: oid })) >= before);
});

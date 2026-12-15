// src/lib/businessImport.js
//
// Launch Readiness SOW, Phase 1 (migration): a new customer brings their existing data into Business OS from a CSV or
// Excel sheet. Six kinds: products, customers, suppliers, opening stock, employees, opening balances.
//
// How it stays safe:
//  - preview() never writes. It maps columns, checks every row, and reports row-level errors, duplicates (inside the file
//    and against what the company already has) and totals (stock quantity, debits/credits) before anything is saved.
//  - commit() writes through the same rules the app's own screens use (unique SKU/barcode, inventory unit/catalogue
//    validation, the stock movement engine, the balanced-journal check). Existing records are NEVER overwritten: a row that
//    matches an existing record is skipped and reported.
//  - Opening stock is one MongoDB transaction (all rows or none) using OPENING movements with per-row idempotency keys.
//    Opening balances are ONE journal entry that must balance, posted idempotently. Master data (products, customers,
//    suppliers, employees) is written row by row; if a run stops part-way the same file can be committed again and the
//    rows already saved are skipped as duplicates (documented compensating approach, no silent overwrite).
//  - The same file committed twice returns the first run (file hash), so a double click cannot import twice.
//  - Owner/admin only. Runs are kept in the existing migration_runs collection (kind "business_import") as import history.

import { createHash } from "node:crypto";
import { getOrgCollections, toObjectId, normalizeEmail, isValidEmail } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { logOrgActivity } from "./org-activity-log.js";
import { validateUnitFields } from "./inventory-units.js";
import { validateCatalogueFields } from "./commerce/catalogue.js";
import { recordStockMovement, withStockTransaction } from "./inventory.js";
import { listAccounts, postEntry, ensureChartOfAccounts } from "./ledger.js";
import { ensureOnboardingChecklist } from "./hr-structure.js";

export const MAX_ROWS = 5000;

// field: [label, required, header synonyms]
export const IMPORT_TYPES = {
  product: { label: "Products", needsDepartment: true, fields: {
    sku: ["SKU", true, ["sku", "item code", "code", "product code"]], name: ["Name", true, ["name", "product", "product name", "item", "item name"]],
    description: ["Description", false, ["description", "details"]], unitPrice: ["Sale price", false, ["unit price", "price", "sale price", "selling price"]],
    reorderThreshold: ["Reorder level", false, ["reorder", "reorder level", "reorder threshold", "min stock"]], barcode: ["Barcode", false, ["barcode", "ean", "upc"]],
  } },
  customer: { label: "Customers", needsDepartment: true, fields: {
    name: ["Name", true, ["name", "customer", "customer name"]], email: ["Email", false, ["email", "e-mail"]], phone: ["Phone", false, ["phone", "mobile", "telephone"]],
    company: ["Company", false, ["company", "business"]], taxId: ["Tax ID", false, ["tax id", "ntn", "vat", "tax number"]], paymentTerms: ["Payment terms", false, ["payment terms", "terms"]], notes: ["Notes", false, ["notes"]],
  } },
  supplier: { label: "Suppliers", needsDepartment: true, fields: {
    name: ["Name", true, ["name", "supplier", "supplier name", "vendor"]], contactEmail: ["Email", false, ["email", "contact email"]], phone: ["Phone", false, ["phone", "mobile"]], notes: ["Notes", false, ["notes"]],
  } },
  stock: { label: "Opening stock", needsDepartment: false, fields: {
    sku: ["SKU", true, ["sku", "item code", "code", "product code"]], quantity: ["Quantity", true, ["quantity", "qty", "on hand", "stock"]],
    warehouse: ["Warehouse", false, ["warehouse", "location", "store", "branch"]], lotNumber: ["Batch / lot", false, ["lot", "batch", "lot number"]], expiryDate: ["Expiry date", false, ["expiry", "expiry date", "best before"]],
  } },
  employee: { label: "Employees", needsDepartment: true, fields: {
    fullName: ["Full name", true, ["name", "full name", "employee", "employee name"]], jobTitle: ["Job title", false, ["job title", "title", "position", "role"]],
    contactEmail: ["Email", false, ["email", "contact email"]], contactPhone: ["Phone", false, ["phone", "mobile"]], joiningDate: ["Joining date", false, ["joining date", "start date", "date joined"]],
  } },
  opening_balance: { label: "Opening balances", needsDepartment: false, fields: {
    accountCode: ["Account code", true, ["account code", "code", "account"]], debit: ["Debit", false, ["debit", "dr"]], credit: ["Credit", false, ["credit", "cr"]], memo: ["Note", false, ["memo", "note", "description"]],
  } },
};

const fail = (error, status = 400) => ({ error, status });
const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/[_\s]+/g, " ");
const str = (v, n = 500) => { const s = String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim(); return s ? s.slice(0, n) : null; };
const num = (v) => { if (v === null || v === undefined || String(v).trim() === "") return null; const n = Number(String(v).replace(/,/g, "").trim()); return Number.isFinite(n) ? n : NaN; };

/** CSV text -> array of rows (array of strings). Handles quotes, escaped quotes, CRLF and a UTF-8 BOM. */
export function parseCsv(text) {
  const s = String(text || "").replace(/^﻿/, ""); const rows = []; let row = []; let cell = ""; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}

/** A template CSV for a type: header row + one example row. */
export function templateCsv(type) {
  const t = IMPORT_TYPES[type]; if (!t) return null;
  const examples = { product: ["SKU-001", "Example product", "", "9.99", "5", ""], customer: ["Example Customer", "customer@example.com", "+1 555 0100", "Example Co", "", "Net 30", ""],
    supplier: ["Example Supplier", "orders@example.com", "+1 555 0101", ""], stock: ["SKU-001", "25", "Main warehouse", "", ""], employee: ["Example Person", "Cashier", "person@example.com", "", "2027-01-01"],
    opening_balance: ["1000", "5000", "", "Cash at bank"] };
  const esc = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [Object.values(t.fields).map((f) => f[0]), examples[type]].map((r) => r.map(esc).join(",")).join("\n") + "\n";
}

/** Suggests column -> field mapping from the header row. Returns { field: columnIndex }. */
export function autoMap(type, headers) {
  const t = IMPORT_TYPES[type]; const out = {}; const used = new Set();
  for (const [field, [label, , syn]] of Object.entries(t.fields)) {
    const names = [norm(label), norm(field), ...syn.map(norm)];
    const i = headers.findIndex((h, idx) => !used.has(idx) && names.includes(norm(h)));
    if (i >= 0) { out[field] = i; used.add(i); }
  }
  return out;
}

function cleanTable({ headers, rows }) {
  if (!Array.isArray(headers) || !Array.isArray(rows)) return fail("Send the file's header row and data rows.");
  if (rows.length === 0) return fail("The file has no data rows.");
  if (rows.length > MAX_ROWS) return fail(`At most ${MAX_ROWS} rows per import. Split the file.`);
  return { headers: headers.map((h) => String(h ?? "").slice(0, 100)), rows: rows.map((r) => (Array.isArray(r) ? r.map((c) => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).slice(0, 2000))) : [])) };
}

function mapRows(type, table, mapping) {
  const t = IMPORT_TYPES[type]; const map = mapping && Object.keys(mapping).length ? mapping : autoMap(type, table.headers);
  for (const [field, [label, required]] of Object.entries(t.fields)) if (required && !Number.isInteger(map[field])) return fail(`Choose which column holds "${label}".`);
  return { map, records: table.rows.map((r, i) => ({ row: i + 2, v: Object.fromEntries(Object.keys(t.fields).map((f) => [f, Number.isInteger(map[f]) ? r[map[f]] ?? "" : ""])) })) };
}

const hashOf = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

// --------------------------------------------------------------------------- row checks (no writes)
async function checkRows({ orgId, type, records, departmentId }) {
  const c = await getOrgCollections(); const oid = toObjectId(orgId);
  const out = []; const seen = new Map(); const totals = {};
  const dupKey = (r) => ({ product: r.sku && `sku:${norm(r.sku)}`, customer: (r.email && `email:${norm(r.email)}`) || (r.name && `name:${norm(r.name)}`), supplier: (r.contactEmail && `email:${norm(r.contactEmail)}`) || (r.name && `name:${norm(r.name)}`),
    employee: (r.contactEmail && `email:${norm(r.contactEmail)}`) || (r.fullName && `name:${norm(r.fullName)}`), stock: r.sku && `sku:${norm(r.sku)}|${norm(r.warehouse)}|${norm(r.lotNumber)}`, opening_balance: null }[type]);
  const accounts = type === "opening_balance" ? new Set((await listAccounts(orgId)).map((a) => a.code)) : null;
  const warehouses = type === "stock" ? await c.warehouses.find({ orgId: oid }).toArray() : [];
  if (type === "opening_balance") { totals.debit = 0; totals.credit = 0; }
  if (type === "stock") totals.quantity = 0;
  for (const { row, v } of records) {
    const errors = []; const r = {};
    if (type === "product") {
      r.sku = str(v.sku, 64); r.name = str(v.name, 200); r.description = str(v.description, 2000); r.barcode = str(v.barcode, 64);
      r.unitPrice = num(v.unitPrice); r.reorderThreshold = num(v.reorderThreshold);
      if (!r.sku) errors.push("SKU is empty."); if (!r.name) errors.push("Name is empty.");
      if (Number.isNaN(r.unitPrice) || (r.unitPrice !== null && r.unitPrice < 0)) errors.push("Sale price must be a number, 0 or more.");
      if (Number.isNaN(r.reorderThreshold) || (r.reorderThreshold !== null && r.reorderThreshold < 0)) errors.push("Reorder level must be a number, 0 or more.");
      if (r.barcode) { const u = validateUnitFields({ barcode: r.barcode }); if (u.error) errors.push(u.error); }
    } else if (type === "customer" || type === "supplier") {
      r.name = str(v.name, 200); const em = type === "customer" ? "email" : "contactEmail"; r[em] = v[em] ? normalizeEmail(v[em]) : null; r.phone = str(v.phone, 40); r.notes = str(v.notes, 2000);
      if (type === "customer") { r.company = str(v.company, 200); r.taxId = str(v.taxId, 64); r.paymentTerms = str(v.paymentTerms, 200); }
      if (!r.name) errors.push("Name is empty."); if (r[em] && !isValidEmail(r[em])) errors.push("Email is not valid.");
    } else if (type === "employee") {
      r.fullName = str(v.fullName, 200); r.jobTitle = str(v.jobTitle, 200); r.contactEmail = v.contactEmail ? normalizeEmail(v.contactEmail) : null; r.contactPhone = str(v.contactPhone, 40); r.joiningDate = str(v.joiningDate, 40);
      if (!r.fullName) errors.push("Full name is empty."); if (r.contactEmail && !isValidEmail(r.contactEmail)) errors.push("Email is not valid.");
      if (r.joiningDate && Number.isNaN(Date.parse(r.joiningDate))) errors.push("Joining date is not a date (use YYYY-MM-DD).");
    } else if (type === "stock") {
      r.sku = str(v.sku, 64); r.quantity = num(v.quantity); r.warehouse = str(v.warehouse, 200); r.lotNumber = str(v.lotNumber, 64); r.expiryDate = str(v.expiryDate, 40);
      if (!r.sku) errors.push("SKU is empty.");
      if (r.quantity === null || Number.isNaN(r.quantity) || r.quantity <= 0) errors.push("Quantity must be more than 0.");
      if (r.expiryDate && Number.isNaN(Date.parse(r.expiryDate))) errors.push("Expiry date is not a date (use YYYY-MM-DD).");
      if (r.sku) { const p = await c.products.findOne({ orgId: oid, sku: r.sku, deletedAt: null }, { projection: { _id: 1, trackLots: 1 } }); if (!p) errors.push(`No product with SKU "${r.sku}". Import products first.`); else { r.productId = p._id; if (p.trackLots && !r.lotNumber) errors.push("This product tracks batches: give a batch / lot."); } }
      const wh = r.warehouse ? warehouses.find((w) => norm(w.name) === norm(r.warehouse)) : warehouses.length === 1 ? warehouses[0] : null;
      if (!wh) errors.push(r.warehouse ? `No warehouse called "${r.warehouse}".` : warehouses.length ? "Say which warehouse (the company has more than one)." : "Create a warehouse first."); else r.warehouseId = wh._id;
      if (!errors.length) totals.quantity += r.quantity;
    } else if (type === "opening_balance") {
      r.accountCode = str(v.accountCode, 20); r.debit = num(v.debit) ?? 0; r.credit = num(v.credit) ?? 0; r.memo = str(v.memo, 200);
      if (!r.accountCode || !accounts.has(r.accountCode)) errors.push(`Unknown account "${r.accountCode || ""}". Use a code from your chart of accounts.`);
      if (Number.isNaN(r.debit) || Number.isNaN(r.credit) || r.debit < 0 || r.credit < 0) errors.push("Debit and credit must be numbers, 0 or more.");
      else if ((r.debit > 0) === (r.credit > 0)) errors.push("Fill either Debit or Credit, not both and not neither.");
      if (!errors.length) { totals.debit += Math.round(r.debit * 100); totals.credit += Math.round(r.credit * 100); }
    }
    // duplicates: inside the file, then against existing records
    let duplicate = null; const k = errors.length ? null : dupKey(r);
    if (k) { if (seen.has(k)) duplicate = `Same as row ${seen.get(k)} in this file.`; else seen.set(k, row); }
    if (!errors.length && !duplicate) {
      if (type === "product") {
        if (await c.products.findOne({ orgId: oid, sku: r.sku })) duplicate = `SKU "${r.sku}" already exists; it will not be changed.`;
        else if (r.barcode && (await c.products.findOne({ orgId: oid, barcode: r.barcode }))) duplicate = `Barcode "${r.barcode}" already used; it will not be changed.`;
      } else if (type === "customer") {
        const q = r.email ? { email: r.email } : { name: r.name }; if (await c.crmContacts.findOne({ orgId: oid, deletedAt: null, ...q })) duplicate = "This customer already exists; it will not be changed.";
      } else if (type === "supplier") {
        const q = r.contactEmail ? { contactEmail: r.contactEmail } : { name: r.name }; if (await c.suppliers.findOne({ orgId: oid, deletedAt: null, ...q })) duplicate = "This supplier already exists; it will not be changed.";
      } else if (type === "employee") {
        const q = r.contactEmail ? { contactEmail: r.contactEmail } : { fullName: r.fullName }; if (await c.employees.findOne({ orgId: oid, deletedAt: null, ...q })) duplicate = "This employee already exists; it will not be changed.";
      }
    }
    out.push({ row, record: r, errors, duplicate });
  }
  if (type === "opening_balance") { totals.balanced = totals.debit === totals.credit; totals.debit /= 100; totals.credit /= 100; }
  if (IMPORT_TYPES[type].needsDepartment) {
    if (!departmentId) return fail("Choose a department for these records.");
    if (!(await c.departments.findOne({ _id: toObjectId(departmentId), orgId: oid }))) return fail("Department not found.", 404);
  }
  return { rows: out, totals };
}

function summarize(rows, totals, type) {
  const valid = rows.filter((x) => !x.errors.length && !x.duplicate).length;
  const s = { rows: rows.length, ready: valid, errors: rows.filter((x) => x.errors.length).length, duplicates: rows.filter((x) => x.duplicate).length, totals };
  if (type === "opening_balance" && !totals.balanced) s.blocking = `Opening balances don't balance: debits ${totals.debit.toFixed(2)} vs credits ${totals.credit.toFixed(2)}.`;
  if (type === "opening_balance" && s.errors) s.blocking = "Fix every row first: opening balances are saved as one entry, all rows or none.";
  if (type === "stock" && s.errors) s.blocking = "Fix every row first: opening stock is saved all rows or none.";
  return s;
}

const viewRow = (x) => ({ row: x.row, errors: x.errors, duplicate: x.duplicate, record: Object.fromEntries(Object.entries(x.record).filter(([k]) => !/Id$/.test(k))) });

// --------------------------------------------------------------------------- public API
export async function previewImport({ orgId, membership, type, table, mapping, departmentId }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can import data.", 403);
  if (!IMPORT_TYPES[type]) return fail(`Unknown import type. Use one of: ${Object.keys(IMPORT_TYPES).join(", ")}.`);
  const t = cleanTable(table || {}); if (t.error) return t;
  const m = mapRows(type, t, mapping); if (m.error) return { ...m, suggestedMapping: autoMap(type, t.headers) };
  if (type === "opening_balance") await ensureChartOfAccounts(orgId);
  const chk = await checkRows({ orgId, type, records: m.records, departmentId }); if (chk.error) return chk;
  return { mapping: m.map, summary: summarize(chk.rows, chk.totals, type), rows: chk.rows.map(viewRow) };
}

export async function commitImport({ orgId, membership, actorEmail, type, table, mapping, departmentId, fileName = null }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can import data.", 403);
  if (!IMPORT_TYPES[type]) return fail("Unknown import type.");
  const t = cleanTable(table || {}); if (t.error) return t;
  const m = mapRows(type, t, mapping); if (m.error) return m;
  const c = await getOrgCollections(); const oid = toObjectId(orgId);
  const fileHash = hashOf({ type, headers: t.headers, rows: t.rows, map: m.map, departmentId: departmentId || null });
  const prior = await c.migrationRuns.findOne({ orgId: oid, kind: "business_import", fileHash, status: { $in: ["COMPLETED", "RUNNING"] } });
  if (prior) return { run: runView(prior), alreadyImported: true };
  if (type === "opening_balance") await ensureChartOfAccounts(orgId);
  const chk = await checkRows({ orgId, type, records: m.records, departmentId }); if (chk.error) return chk;
  const summary = summarize(chk.rows, chk.totals, type);
  if (summary.blocking) return { ...fail(summary.blocking, 422), summary, rows: chk.rows.map(viewRow) };
  const now = new Date().toISOString();
  const runId = (await c.migrationRuns.insertOne({ orgId: oid, kind: "business_import", recordType: type, fileName: str(fileName, 200), fileHash, departmentId: departmentId ? toObjectId(departmentId) : null,
    status: "RUNNING", recordsTotal: chk.rows.length, createdByEmail: actorEmail, createdAt: now, updatedAt: now })).insertedId;
  const results = []; const ready = chk.rows.filter((x) => !x.errors.length && !x.duplicate);
  let status = "COMPLETED"; let runError = null;
  try {
    if (type === "stock") {
      await withStockTransaction(async (session) => {
        for (const x of ready) {
          const r = await recordStockMovement({ orgId, productId: x.record.productId, warehouseId: x.record.warehouseId, delta: x.record.quantity, type: "OPENING", note: `Opening stock import (row ${x.row})`, actorEmail,
            lotNumber: x.record.lotNumber || undefined, expiryDate: x.record.expiryDate || undefined, session, idempotencyKey: `import:${runId}:${x.row}` });
          if (r?.error) throw Object.assign(new Error(`Row ${x.row}: ${r.error}`), { rowError: true });
        }
      });
      for (const x of ready) results.push({ row: x.row, result: "created" });
    } else if (type === "opening_balance") {
      const lines = ready.map((x) => ({ accountCode: x.record.accountCode, debit: x.record.debit || 0, credit: x.record.credit || 0, ...(x.record.memo ? { memo: x.record.memo } : {}) }));
      const p = await postEntry({ orgId, date: now, memo: `Opening balances (import${fileName ? `: ${str(fileName, 80)}` : ""})`, lines, source: { type: "import", id: String(runId), event: "opening_balances" }, actorEmail });
      if (p.error) throw new Error(p.error);
      for (const x of ready) results.push({ row: x.row, result: "created" });
    } else {
      for (const x of ready) {
        try { results.push({ row: x.row, result: "created", id: String(await insertMaster({ c, oid, type, r: x.record, departmentId, actorEmail, now, runId })) }); }
        catch (e) { results.push({ row: x.row, result: e?.code === 11000 ? "skipped_duplicate" : "failed", error: e?.code === 11000 ? "Already exists (saved at the same time)." : "Could not be saved." }); if (e?.code !== 11000) status = "PARTIAL"; }
      }
    }
  } catch (e) { status = "FAILED"; runError = e.rowError ? e.message : (e.message || "Import failed."); results.length = 0; }
  const counts = { created: results.filter((r) => r.result === "created").length, skippedDuplicates: summary.duplicates + results.filter((r) => r.result === "skipped_duplicate").length, rowErrors: summary.errors, failed: results.filter((r) => r.result === "failed").length };
  const reconciliation = type === "stock" ? { quantityInFile: chk.totals.quantity, quantityImported: status === "COMPLETED" ? chk.totals.quantity : 0 } : type === "opening_balance" ? { debit: chk.totals.debit, credit: chk.totals.credit, posted: status === "COMPLETED" } : null;
  const done = await c.migrationRuns.findOneAndUpdate({ _id: runId }, { $set: { status, counts, reconciliation, error: runError,
    rowReport: [...chk.rows.filter((x) => x.errors.length || x.duplicate).map((x) => ({ row: x.row, errors: x.errors, duplicate: x.duplicate })), ...results.filter((r) => r.result !== "created")].slice(0, 2000),
    completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } }, { returnDocument: "after" });
  await logOrgActivity({ orgId, recordType: "DATA_IMPORT", recordId: runId, actorEmail, action: `IMPORT_${status}`, previousState: null, newState: status, metadata: { type, ...counts } }).catch(() => {});
  return { run: runView(done), ...(status === "FAILED" ? { error: `Nothing was saved. ${runError}`, status: 422 } : {}) };
}

async function insertMaster({ c, oid, type, r, departmentId, actorEmail, now, runId }) {
  const base = { orgId: oid, departmentId: toObjectId(departmentId), createdByEmail: actorEmail, createdAt: now, updatedAt: now, deletedAt: null, importRunId: runId };
  if (type === "product") {
    const units = validateUnitFields(r.barcode ? { barcode: r.barcode } : {}); const cat = validateCatalogueFields({});
    const unitDoc = Object.fromEntries(Object.entries(units.fields || {}).filter(([, v]) => v !== null));
    return (await c.products.insertOne({ ...base, sku: r.sku, name: r.name, description: r.description, unitPrice: r.unitPrice ?? null, reorderThreshold: r.reorderThreshold ?? 0, ...unitDoc, ...(cat.fields || {}), trackLots: false, status: "ACTIVE" })).insertedId;
  }
  if (type === "customer") return (await c.crmContacts.insertOne({ ...base, type: "CUSTOMER", name: r.name, email: r.email, phone: r.phone, company: r.company, notes: r.notes, taxId: r.taxId, paymentTerms: r.paymentTerms, billingAddress: {}, shippingAddress: {} })).insertedId;
  if (type === "supplier") return (await c.suppliers.insertOne({ ...base, name: r.name, contactEmail: r.contactEmail, phone: r.phone, notes: r.notes, status: "ACTIVE" })).insertedId;
  if (type === "employee") {
    const id = (await c.employees.insertOne({ ...base, memberEmail: null, fullName: r.fullName, jobTitle: r.jobTitle, employmentStatus: "ONBOARDING", joiningDate: r.joiningDate ? new Date(r.joiningDate).toISOString() : now, contactEmail: r.contactEmail, contactPhone: r.contactPhone, annualLeaveAllocationDays: 20 })).insertedId;
    try { await ensureOnboardingChecklist({ orgId: String(oid), employee: { _id: id, orgId: oid, employmentStatus: "ONBOARDING" }, actorEmail }); } catch { /* created on first view, as in the HR route */ }
    return id;
  }
  throw new Error("unknown type");
}

const runView = (r) => r && ({ id: String(r._id), type: r.recordType, label: IMPORT_TYPES[r.recordType]?.label || r.recordType, fileName: r.fileName || null, status: r.status, recordsTotal: r.recordsTotal, counts: r.counts || null,
  reconciliation: r.reconciliation || null, error: r.error || null, rowReport: r.rowReport || [], createdByEmail: r.createdByEmail, createdAt: r.createdAt, completedAt: r.completedAt || null });

export async function listImports({ orgId, membership }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can see imports.", 403);
  const { migrationRuns } = await getOrgCollections();
  return { imports: (await migrationRuns.find({ orgId: toObjectId(orgId), kind: "business_import" }).sort({ createdAt: -1 }).limit(100).toArray()).map(runView) };
}

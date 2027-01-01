// src/lib/switchover.js -- "Switch to Inaya": move a company's data from its old system in one go (founder request 15 Dec 2026).
//
// The owner (or an Inaya success manager the owner has allowed in) drops every export file from the old system at once:
// Shopify, WooCommerce, QuickBooks, Xero, Zoho, Square, Loyverse, Odoo or any CSV/Excel with a header row. A connected
// Shopify/WooCommerce store can also be read directly. This module:
//   1. recognises each file (which system, which kind of records) and converts it to Inaya's import columns,
//   2. sets up what the records need (a department, a warehouse) and builds one plan in the right order
//      (suppliers, customers, products, opening stock, employees, opening balances),
//   3. checks everything without saving (the same row checks as Settings > Import data),
//   4. on one approval, runs every step through the existing import engine (businessImport.js): insert-only, existing
//      records are never changed, opening stock and opening balances are all rows or none, and the same file is never
//      imported twice.
// Plans and results are stored in the existing migration_runs collection (kind "switchover"); no new collection.
// Assisted mode: the owner turns on "Let Inaya set this up for me" (7 days, can be withdrawn); only then can an Inaya
// admin session plan and run a switch for that company. Every action is in the company's activity log.

import { OWN_DEPARTMENTS } from "./systemDepartments.js";
import { createHash } from "node:crypto";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { logOrgActivity } from "./org-activity-log.js";
import { IMPORT_TYPES, MAX_ROWS, previewImport, commitImport } from "./businessImport.js";
import { STEP_ORDER, buildTables, sanitizeConverted } from "./switchoverFormats.js";
export { STEP_ORDER, EXPORT_HELP, convertFile, recognizeFile, buildTables } from "./switchoverFormats.js";
export const MAX_FILES = 30;
export const MAX_TOTAL_ROWS = 30000;
export const GRANT_DAYS = 7;
const fail = (error, status = 400) => ({ error, status });
const nowIso = () => new Date().toISOString();
const clean = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);

const chunks = (rows) => { const out = []; for (let i = 0; i < rows.length; i += MAX_ROWS) out.push(rows.slice(i, i + MAX_ROWS)); return out; };
const hashOf = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

// ------------------------------------------------------------------------------------------------ set-up and access
async function ensureBasics({ orgId, departmentId, needsWarehouse, actorEmail, dryRun }) {
  const c = await getOrgCollections(); const oid = toObjectId(orgId); const created = [];
  let dept = null;
  if (departmentId) dept = await c.departments.findOne({ _id: toObjectId(departmentId), orgId: oid });
  else { const all = await c.departments.find({ orgId: oid, ...OWN_DEPARTMENTS }).limit(2).toArray(); if (all.length === 1) dept = all[0]; else if (all.length > 1) return fail("Choose which department the records go into."); }
  if (departmentId && !dept) return fail("Department not found.", 404);
  if (!dept) {
    if (dryRun) { created.push("a department called Main"); }
    else { const id = (await c.departments.insertOne({ orgId: oid, name: "Main", createdAt: nowIso(), createdByEmail: actorEmail })).insertedId; dept = { _id: id, name: "Main" }; created.push("a department called Main"); }
  }
  let warehouse = null;
  if (needsWarehouse) {
    const all = await c.warehouses.find({ orgId: oid, kind: { $ne: "quarantine" } }).limit(2).toArray();
    if (all.length === 0) {
      if (dryRun) created.push("a warehouse called Main warehouse");
      else { const id = (await c.warehouses.insertOne({ orgId: oid, departmentId: dept._id, name: "Main warehouse", location: null, createdByEmail: actorEmail, createdAt: nowIso() })).insertedId; warehouse = { _id: id, name: "Main warehouse" }; created.push("a warehouse called Main warehouse"); }
    } else if (all.length === 1) warehouse = all[0];
  }
  return { departmentId: dept?._id ? String(dept._id) : null, departmentName: dept?.name || "Main", warehouseName: warehouse?.name || (needsWarehouse ? "Main warehouse" : null), multipleWarehouses: needsWarehouse && !warehouse && !created.length, created };
}

/** Owner/admin of the company, or an Inaya admin session the owner has allowed in. Returns { membership, actorEmail }. */
const norm = (v) => String(v ?? "").trim().toLowerCase();
/** SKUs in this switch's product file that already belong to a product in Inaya (compared case-insensitively). */
async function existingProductSkus(orgId, tables) {
  if (!tables.product || !tables.stock) return [];
  const skus = [...new Set(tables.product.rows.map((r) => String(r[0] ?? "").trim()).filter(Boolean))]; if (!skus.length) return [];
  const { products } = await getOrgCollections();
  const found = await products.find({ orgId: toObjectId(orgId), deletedAt: null }, { projection: { sku: 1 } }).toArray();
  const have = new Set(found.map((p) => norm(p.sku)));
  return skus.map(norm).filter((k) => have.has(k));
}

export async function switchAccess({ orgId, membership, actorEmail, assisted = false }) {
  if (!assisted) { if (!canManageOrg(membership)) return fail("Only the owner or an admin can move data into Inaya.", 403); return { membership, actorEmail }; }
  const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { switchoverGrant: 1 } });
  const g = org?.switchoverGrant;
  if (!g || g.revokedAt || new Date(g.expiresAt).getTime() < Date.now()) return fail("The company has not allowed Inaya to set up its data (or the permission has ended). Ask the owner to turn on \"Let Inaya set this up for me\" in Settings > Switch to Inaya.", 403);
  return { membership: { role: "admin", email: actorEmail }, actorEmail };
}

export async function setAssistGrant({ orgId, membership, actorEmail, allow }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can allow this.", 403);
  const { orgs } = await getOrgCollections();
  const grant = allow ? { grantedBy: actorEmail, grantedAt: nowIso(), expiresAt: new Date(Date.now() + GRANT_DAYS * 864e5).toISOString(), revokedAt: null } : null;
  await orgs.updateOne({ _id: toObjectId(orgId) }, allow ? { $set: { switchoverGrant: grant } } : { $set: { "switchoverGrant.revokedAt": nowIso(), "switchoverGrant.revokedBy": actorEmail } });
  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: orgId, actorEmail, action: allow ? "SWITCHOVER_ASSIST_ALLOWED" : "SWITCHOVER_ASSIST_WITHDRAWN", previousState: null, newState: null, metadata: allow ? { expiresAt: grant.expiresAt } : {} }).catch(() => {});
  return { ok: true, grant: allow ? grant : null };
}

export async function getAssistGrant({ orgId }) {
  const { orgs } = await getOrgCollections(); const g = (await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { switchoverGrant: 1 } }))?.switchoverGrant;
  const active = !!(g && !g.revokedAt && new Date(g.expiresAt).getTime() > Date.now());
  return { active, expiresAt: active ? g.expiresAt : null, grantedBy: active ? g.grantedBy : null };
}

// ------------------------------------------------------------------------------------------------ plan and run
/**
 * Reads the files, sets nothing up (dry run), checks every row, and saves the plan.
 * files: [{ name, headers, rows }] as read in the browser. extraTables: { type: table } from a connected store.
 */
export async function planSwitch({ orgId, membership, actorEmail, converted: sent = [], departmentId = null, source = null, assisted = false, extraConverted = [] }) {
  const acc = await switchAccess({ orgId, membership, actorEmail, assisted }); if (acc.error) return acc;
  if ((!Array.isArray(sent) || !sent.length) && !extraConverted.length) return fail("Add the files you exported from your old system.");
  if (Array.isArray(sent) && sent.length > MAX_FILES) return fail(`At most ${MAX_FILES} files at a time.`);
  const converted = [...sanitizeConverted(sent), ...extraConverted];
  const totalRows = converted.reduce((n, f) => n + Object.values(f.records || {}).reduce((m, r) => m + r.length, 0), 0);
  if (totalRows > MAX_TOTAL_ROWS) return fail(`At most ${MAX_TOTAL_ROWS.toLocaleString("en-US")} records in one switch. Split it into two.`);
  const tables = buildTables(converted);
  if (!Object.keys(tables).length) return { ...fail("None of the files could be read as products, customers, suppliers, stock, employees or opening balances.", 422), files: converted.map(fileView) };
  const basics = await ensureBasics({ orgId, departmentId, needsWarehouse: !!tables.stock, actorEmail, dryRun: true }); if (basics.error) return basics;
  if (basics.multipleWarehouses && tables.stock?.rows.some((r) => !r[2])) return fail("Your company has more than one warehouse. Add a Warehouse column to the stock file, or import stock from Settings > Import data.");
  // Preview each step. Steps that depend on earlier ones (stock needs the products, accounts need the chart) are
  // checked as far as possible now and fully at run time.
  const steps = [];
  for (const type of STEP_ORDER) {
    const t = tables[type]; if (!t) continue;
    const step = { type, label: IMPORT_TYPES[type].label, rows: t.rows.length, sources: t.sources, parts: chunks(t.rows).length };
    if ((type === "stock" && tables.product) || (type === "stock" && basics.created.length) || !basics.departmentId) {
      step.check = "at_run"; step.note = type === "stock" ? "Checked when the products are in." : "Checked once the department is created.";
    } else {
      const pv = await previewImport({ orgId, membership: acc.membership, type, table: { headers: t.headers, rows: t.rows.slice(0, MAX_ROWS) }, mapping: t.mapping, departmentId: basics.departmentId });
      if (pv.error) { step.check = "problem"; step.problem = pv.error; }
      else { step.check = "ok"; step.summary = pv.summary; step.sampleProblems = pv.rows.filter((r) => r.errors.length || r.duplicate).slice(0, 20); if (pv.summary.blocking) { step.check = "problem"; step.problem = pv.summary.blocking; } }
    }
    steps.push(step);
  }
  // A product that is already in Inaya is skipped, so its opening stock from the old system must be skipped too: adding
  // it would change stock the company already counts ("nothing already in Inaya is changed").
  const keepStockSkus = await existingProductSkus(orgId, tables);
  const stockStep = steps.find((x) => x.type === "stock");
  if (stockStep && keepStockSkus.length) { const n = tables.stock.rows.filter((r) => keepStockSkus.includes(norm(r[0]))).length; if (n) stockStep.note = `${stockStep.note ? `${stockStep.note} ` : ""}${n} ${n === 1 ? "row is" : "rows are"} left out: ${n === 1 ? "that product is" : "those products are"} already in Inaya, so ${n === 1 ? "its" : "their"} stock is not changed.`; }
  const { migrationRuns } = await getOrgCollections(); const now = nowIso();
  const doc = { orgId: toObjectId(orgId), kind: "switchover", status: "PLANNED", keepStockSkus, source: clean(source, 80) || null, assisted: !!assisted, departmentId: basics.departmentId, setup: basics.created,
    files: converted.map(fileView), tables, steps, planHash: hashOf(tables), createdByEmail: acc.actorEmail, createdAt: now, updatedAt: now };
  const id = (await migrationRuns.insertOne(doc)).insertedId;
  await logOrgActivity({ orgId, recordType: "DATA_IMPORT", recordId: id, actorEmail: acc.actorEmail, action: "SWITCHOVER_PLANNED", previousState: null, newState: "PLANNED", metadata: { assisted: !!assisted, steps: steps.map((s) => `${s.type}:${s.rows}`) } }).catch(() => {});
  return { plan: planView({ ...doc, _id: id }) };
}

/** Runs a saved plan: creates the department/warehouse if needed, then every step in order. Safe to run again. */
export async function runSwitch({ orgId, membership, actorEmail, planId, assisted = false }) {
  const acc = await switchAccess({ orgId, membership, actorEmail, assisted }); if (acc.error) return acc;
  const { migrationRuns } = await getOrgCollections();
  const plan = await migrationRuns.findOne({ _id: toObjectId(planId), orgId: toObjectId(orgId), kind: "switchover" });
  if (!plan) return fail("Plan not found.", 404);
  if (plan.status === "RUNNING" && Date.now() - new Date(plan.updatedAt).getTime() < 10 * 60 * 1000) return fail("This switch is already running.", 409);
  if (plan.status === "COMPLETED") return { plan: planView(plan), alreadyDone: true };
  await migrationRuns.updateOne({ _id: plan._id }, { $set: { status: "RUNNING", startedAt: nowIso(), updatedAt: nowIso(), runBy: acc.actorEmail } });
  const basics = await ensureBasics({ orgId, departmentId: plan.departmentId, needsWarehouse: !!plan.tables.stock, actorEmail: acc.actorEmail, dryRun: false });
  if (basics.error) { await migrationRuns.updateOne({ _id: plan._id }, { $set: { status: "FAILED", error: basics.error, updatedAt: nowIso() } }); return basics; }
  const results = []; let stopped = null;
  const keep = new Set(plan.keepStockSkus || []);
  for (const type of STEP_ORDER) {
    let t = plan.tables[type]; if (!t) continue;
    let keptOut = 0;
    if (type === "stock" && keep.size) { const rows = t.rows.filter((r) => !keep.has(norm(r[0]))); keptOut = t.rows.length - rows.length; t = { ...t, rows }; }
    if (type === "stock" && keptOut && !t.rows.length) { results.push({ type, label: IMPORT_TYPES[type].label, status: "COMPLETED", created: 0, duplicates: keptOut, rowErrors: 0, failed: 0, runIds: [], problems: [], note: "Those products were already in Inaya, so their stock was not changed." }); continue; }
    if (stopped && (type === "stock")) { results.push({ type, label: IMPORT_TYPES[type].label, status: "SKIPPED", note: "Products did not finish, so stock was not added." }); continue; }
    const parts = chunks(t.rows); const res = { type, label: IMPORT_TYPES[type].label, status: "COMPLETED", created: 0, duplicates: 0, rowErrors: 0, failed: 0, runIds: [], problems: [] };
    for (let i = 0; i < parts.length; i++) {
      const r = await commitImport({ orgId, membership: acc.membership, actorEmail: acc.actorEmail, type, table: { headers: t.headers, rows: parts[i] }, mapping: t.mapping, departmentId: basics.departmentId,
        fileName: `Switch to Inaya${plan.source ? ` from ${plan.source}` : ""}${parts.length > 1 ? ` (part ${i + 1} of ${parts.length})` : ""}` });
      if (r.run) {
        res.runIds.push(r.run.id); const k = r.run.counts || {};
        if (r.alreadyImported) { res.note = "Already imported earlier; nothing added twice."; res.duplicates += r.run.recordsTotal || 0; continue; }
        res.created += k.created || 0; res.duplicates += k.skippedDuplicates || 0; res.rowErrors += k.rowErrors || 0; res.failed += k.failed || 0;
        if (r.run.status !== "COMPLETED") res.status = r.run.status;
        res.problems.push(...(r.run.rowReport || []).slice(0, 20));
      }
      if (r.error) { res.status = "FAILED"; res.error = r.error; break; }
    }
    if (keptOut) { res.duplicates += keptOut; res.note = `${keptOut} ${keptOut === 1 ? "row was" : "rows were"} left out: already in Inaya, so the stock was not changed.`; }
    if (type === "product" && res.status === "FAILED") stopped = type;
    results.push(res);
  }
  const status = results.every((r) => r.status === "COMPLETED") ? "COMPLETED" : results.some((r) => r.created > 0) ? "PARTIAL" : "FAILED";
  const done = await migrationRuns.findOneAndUpdate({ _id: plan._id }, { $set: { status, results, setupDone: basics.created, completedAt: nowIso(), updatedAt: nowIso() } }, { returnDocument: "after" });
  await logOrgActivity({ orgId, recordType: "DATA_IMPORT", recordId: plan._id, actorEmail: acc.actorEmail, action: `SWITCHOVER_${status}`, previousState: "PLANNED", newState: status, metadata: { assisted: !!assisted, results: results.map((r) => `${r.type}:${r.created}`) } }).catch(() => {});
  return { plan: planView(done) };
}

export async function listSwitches({ orgId, membership, actorEmail, assisted = false }) {
  const acc = await switchAccess({ orgId, membership, actorEmail, assisted }); if (acc.error) return acc;
  const { migrationRuns, departments } = await getOrgCollections();
  // Departments, so the screen can ask where the records go when there is more than one.
  const depts = (await departments.find({ orgId: toObjectId(orgId), ...OWN_DEPARTMENTS }, { projection: { name: 1 } }).sort({ createdAt: 1 }).limit(200).toArray()).map((d) => ({ id: String(d._id), name: d.name || "(no name)" }));
  return { departments: depts, plans: (await migrationRuns.find({ orgId: toObjectId(orgId), kind: "switchover" }, { projection: { tables: 0 } }).sort({ createdAt: -1 }).limit(30).toArray()).map(planView) };
}

/** Connected Shopify / WooCommerce store: products not yet in Inaya become a converted "file" for the plan. */
export async function storeAsFile({ orgId, membership, channelId, fetchImpl = fetch }) {
  const { pullProducts } = await import("./online/channels.js");
  const r = await pullProducts({ orgId, membership, id: channelId, fetchImpl });
  if (r?.error) return r;
  const res = r?.result || r; const items = res?.unmatched || [];
  const product = []; const stock = [];
  for (const it of items) { if (!it.sku) continue; product.push({ sku: String(it.sku), name: String(it.title || it.sku), unitPrice: String(it.price ?? "") }); if (Number(it.stock) > 0) stock.push({ sku: String(it.sku), quantity: String(it.stock) }); }
  return { name: "Connected store", system: "Connected store", what: "products", profile: "store_api", records: { product, stock }, skippedNoSku: items.filter((i) => !i.sku).length };
}

const fileView = (f) => ({ name: f.name, system: f.system || null, what: f.what || null, unknown: !!f.unknown, message: f.message || null, counts: Object.fromEntries(Object.entries(f.records || {}).map(([k, v]) => [k, v.length])) });
const planView = (p) => p && ({ id: String(p._id), status: p.status, source: p.source, assisted: !!p.assisted, setup: p.setupDone || p.setup || [], files: p.files || [], steps: p.steps || [], results: p.results || null, error: p.error || null,
  createdByEmail: p.createdByEmail, runBy: p.runBy || null, createdAt: p.createdAt, completedAt: p.completedAt || null });


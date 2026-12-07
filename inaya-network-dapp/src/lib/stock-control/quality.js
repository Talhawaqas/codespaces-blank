// src/lib/stock-control/quality.js -- Quality-Controlled Inventory & ATP SOW (7 Dec 2026), sections 4.1-4.4, 4.10, 4.11, 5, 13.
//
// Inspection policies, goods-receipt / return / transfer inspections, decisions (full or partial accept / reject / hold /
// damaged / quarantine, reason codes, checklist, sample, evidence), second approval with separation of duties, holds placed
// after receipt (with the orders they put at risk), reversals by compensating movement, disposals (write-off / supplier
// return) from a hold, the expiry sweep, deduplicated alerts, reports and reconciliation.
//
// Stock never changes here directly: every quantity moves through inventory.js (changeStockStatus / recordStockMovement),
// which is the ledger. Records live in `calendar_records` (Atlas is at its collection limit):
//   q_settings    one per company: returnsRequireInspection, inspectTransfers, alert thresholds
//   q_policy      an inspection policy (scope ALL | CATEGORY | SUPPLIER | PRODUCT)
//   q_inspection  one inspection (QI-00001): source, quantities, decisions, approvals
//   q_override    a promise override (backorder above ATP) with its reason
//   q_alert       alert dedupe state
// Entitlement: FEATURE_QUALITY_ATP (per company, switched on by Inaya). Roles: org_members.qualityRole "inspector" | "manager";
// owners and admins are quality managers. Branch scope (workforce/scope.js) is enforced on every read and write.
import { getOrgCollections, toObjectId, canManageOrg } from "../orgs.js";
import { isFeatureEnabled } from "../featureFlags.js";
import { ccol, nextNumber, audit, oid, sid, fail, clean, nowIso } from "../commerce/store.js";
import { changeStockStatus, recordStockMovement, withStockTransaction, StockError, QUALITY_STATUSES, STATUS_TRANSITIONS, reconcileStockLevels } from "../inventory.js";
import { memberLocations, allowedLocation, denyLocation } from "../workforce/scope.js";
import { levelsBatch } from "./atp.js";

export const QUALITY_FEATURE = "FEATURE_QUALITY_ATP";
export const QKINDS = { settings: "q_settings", policy: "q_policy", inspection: "q_inspection", override: "q_override", alert: "q_alert" };
export const QUALITY_ROLES = ["inspector", "manager"];
export const REASON_CODES = ["OK", "DAMAGED_IN_TRANSIT", "WRONG_ITEM", "WRONG_QUANTITY", "OUT_OF_SPEC", "CONTAMINATED", "EXPIRED_OR_SHORT_DATED", "PACKAGING", "LABELLING", "MISSING_DOCUMENTS", "CUSTOMER_RETURN_UNUSED", "CUSTOMER_RETURN_FAULTY", "RECALL", "INVESTIGATION", "OTHER"];
const DECISION_FIELDS = { accept: "AVAILABLE", reject: "REJECTED", hold: "QUALITY_HOLD", damaged: "DAMAGED", quarantine: "QUARANTINED" };
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const boom = (m, status = 409, code) => Object.assign(new Error(m), { status, code, isQualityError: true });
const label = (s) => String(s || "").toLowerCase().replace(/_/g, " ");
export const DEFAULT_SETTINGS = { returnsRequireInspection: false, inspectTransfers: false, inspectionAlertHours: 48, highValueHoldThreshold: 1000, supplierRejectAlertPercent: 20, reservationAlertDays: 14 };

// ---------------------------------------------------------------- indexes (partial: they only cover quality documents)
let indexed = null;
export function ensureQualityIndexes() {
  indexed ||= (async () => {
    const c = await ccol(); const { stockMovements, stockLevels } = await getOrgCollections();
    await Promise.all([
      c.createIndex({ orgId: 1, kind: 1, status: 1, receivedAt: -1 }, { name: "q_inspection_queue", partialFilterExpression: { kind: "q_inspection" } }),
      c.createIndex({ orgId: 1, kind: 1, key: 1 }, { name: "q_alert_once", unique: true, partialFilterExpression: { kind: "q_alert" } }),
      stockMovements.createIndex({ orgId: 1, inspectionId: 1 }, { name: "mv_inspection", partialFilterExpression: { inspectionId: { $exists: true } } }),
      stockLevels.createIndex({ orgId: 1, held: 1 }, { name: "lvl_held", partialFilterExpression: { held: { $gt: 0 } } }),
    ]);
  })().catch((e) => { indexed = null; console.error("quality indexes:", e?.message); });
  return indexed;
}

// ---------------------------------------------------------------- roles, entitlement, scope
export const qualityRoleOf = (m) => (canManageOrg(m) ? "manager" : QUALITY_ROLES.includes(m?.qualityRole) ? m.qualityRole : null);
export const canInspect = (m) => !!qualityRoleOf(m);
export const canManageQuality = (m) => qualityRoleOf(m) === "manager";
export async function qualityEnabled(orgId) { return isFeatureEnabled(QUALITY_FEATURE, orgId); }
async function gate({ orgId, membership, need = "view", warehouseId = null }) {
  if (need !== "view" && !(await qualityEnabled(orgId))) return fail("Quality-controlled inventory is not switched on for this company. Inaya enables it on request.", 403, "QUALITY_NOT_ENABLED");
  if (need === "inspect" && !canInspect(membership)) return fail("This needs a quality inspector or quality manager.", 403, "QUALITY_ROLE");
  if (need === "manage" && !canManageQuality(membership)) return fail("Only a quality manager (or the owner/admin) can do that.", 403, "QUALITY_ROLE");
  if (warehouseId && !allowedLocation(membership, warehouseId)) return denyLocation();
  return null;
}

// ---------------------------------------------------------------- settings and policies
export async function getQualitySettings(orgId) {
  const c = await ccol(); const s = await c.findOne({ orgId: oid(orgId), kind: QKINDS.settings });
  return { ...DEFAULT_SETTINGS, ...(s ? Object.fromEntries(Object.keys(DEFAULT_SETTINGS).filter((k) => s[k] !== undefined).map((k) => [k, s[k]])) : {}) };
}
export async function updateQualitySettings({ orgId, membership, actorEmail, input = {} }) {
  const g = await gate({ orgId, membership, need: "manage" }); if (g) return g;
  const set = {};
  for (const k of ["returnsRequireInspection", "inspectTransfers"]) if (input[k] !== undefined) set[k] = input[k] === true;
  for (const [k, max] of [["inspectionAlertHours", 24 * 90], ["highValueHoldThreshold", 1e12], ["supplierRejectAlertPercent", 100], ["reservationAlertDays", 365]]) if (input[k] !== undefined) { const n = Number(input[k]); if (!(n >= 0 && n <= max)) return fail(`${k} must be between 0 and ${max}.`); set[k] = n; }
  if (!Object.keys(set).length) return fail("Nothing to change.");
  const c = await ccol(); const before = await getQualitySettings(orgId);
  await c.updateOne({ orgId: oid(orgId), kind: QKINDS.settings }, { $set: { ...set, updatedAt: nowIso(), updatedBy: actorEmail }, $setOnInsert: { orgId: oid(orgId), kind: QKINDS.settings, createdAt: nowIso() } }, { upsert: true });
  await audit({ orgId, actorEmail, recordType: "QUALITY_SETTINGS", recordId: orgId, action: "QUALITY_SETTINGS_UPDATED", metadata: { before, after: set } });
  return { settings: await getQualitySettings(orgId) };
}

const policyView = (p) => ({ id: sid(p._id), name: p.name, scope: p.scope, productId: sid(p.productId), supplierId: sid(p.supplierId), category: p.category || null, required: !!p.required, blocking: p.blocking !== false,
  mode: p.mode || "FULL", samplePercent: p.samplePercent ?? null, sampleSize: p.sampleSize ?? null, checklist: p.checklist || [], inspectorRole: p.inspectorRole || "inspector", approverRole: "manager",
  secondApproval: p.secondApproval || "NEVER", secondApprovalAboveValue: p.secondApprovalAboveValue ?? null, appliesTo: p.appliesTo || ["PURCHASE"], active: p.active !== false, updatedAt: p.updatedAt, updatedBy: p.updatedBy });
export async function listPolicies({ orgId }) { const c = await ccol(); return { policies: (await c.find({ orgId: oid(orgId), kind: QKINDS.policy, active: { $ne: false } }).sort({ scope: 1, createdAt: 1 }).limit(500).toArray()).map(policyView) }; }

/** Create or update a policy. scope ALL | CATEGORY (category) | SUPPLIER (supplierId) | PRODUCT (productId). */
export async function savePolicy({ orgId, membership, actorEmail, policyId = null, input = {} }) {
  const g = await gate({ orgId, membership, need: "manage" }); if (g) return g;
  const { products, suppliers } = await getOrgCollections(); const o = oid(orgId);
  const scope = String(input.scope || "ALL").toUpperCase(); if (!["ALL", "CATEGORY", "SUPPLIER", "PRODUCT"].includes(scope)) return fail("Scope is ALL, CATEGORY, SUPPLIER or PRODUCT.");
  const doc = { name: clean(input.name, 80) || `${scope} policy`, scope, productId: null, supplierId: null, category: null };
  if (scope === "PRODUCT") { const p = await products.findOne({ _id: oid(input.productId), orgId: o }); if (!p) return fail("Product not found.", 404); doc.productId = p._id; }
  if (scope === "SUPPLIER") { const sId = oid(input.supplierId); const s = sId && await suppliers.findOne({ _id: sId, orgId: o }); if (!s) return fail("Supplier not found.", 404); doc.supplierId = sId; }
  if (scope === "CATEGORY") { doc.category = clean(input.category, 80); if (!doc.category) return fail("Enter the category."); }
  doc.required = input.required !== false; doc.blocking = input.blocking !== false;
  doc.mode = input.mode === "SAMPLE" ? "SAMPLE" : "FULL";
  if (doc.mode === "SAMPLE") { const pct = input.samplePercent === undefined || input.samplePercent === null ? null : Number(input.samplePercent); const n = input.sampleSize === undefined || input.sampleSize === null ? null : Number(input.sampleSize);
    if (!((pct > 0 && pct <= 100) || (Number.isInteger(n) && n > 0))) return fail("A sampling policy needs a sample percent (1-100) or a sample size."); doc.samplePercent = pct; doc.sampleSize = n; }
  doc.checklist = (Array.isArray(input.checklist) ? input.checklist : []).map((x) => clean(x, 120)).filter(Boolean).slice(0, 30);
  doc.inspectorRole = input.inspectorRole === "manager" ? "manager" : "inspector";
  doc.secondApproval = ["NEVER", "ALWAYS", "ABOVE_VALUE"].includes(input.secondApproval) ? input.secondApproval : "NEVER";
  if (doc.secondApproval === "ABOVE_VALUE") { const v = Number(input.secondApprovalAboveValue); if (!(v >= 0)) return fail("Enter the stock value above which a second approval is needed."); doc.secondApprovalAboveValue = v; }
  doc.appliesTo = (Array.isArray(input.appliesTo) && input.appliesTo.length ? input.appliesTo : ["PURCHASE"]).filter((x) => ["PURCHASE", "RETURN", "TRANSFER"].includes(x));
  if (!doc.appliesTo.length) doc.appliesTo = ["PURCHASE"];
  const c = await ccol(); const now = nowIso();
  if (policyId) {
    const prev = await c.findOne({ _id: oid(policyId), orgId: o, kind: QKINDS.policy }); if (!prev) return fail("Policy not found.", 404);
    await c.updateOne({ _id: prev._id }, { $set: { ...doc, updatedAt: now, updatedBy: actorEmail } });
    await audit({ orgId, actorEmail, recordType: "QUALITY_POLICY", recordId: prev._id, action: "QUALITY_POLICY_UPDATED", metadata: { before: policyView(prev), after: { ...doc, productId: sid(doc.productId), supplierId: sid(doc.supplierId) } } });
    return { policy: policyView(await c.findOne({ _id: prev._id })) };
  }
  const r = await c.insertOne({ orgId: o, kind: QKINDS.policy, ...doc, active: true, createdAt: now, createdBy: actorEmail, updatedAt: now, updatedBy: actorEmail });
  await audit({ orgId, actorEmail, recordType: "QUALITY_POLICY", recordId: r.insertedId, action: "QUALITY_POLICY_CREATED", metadata: { scope, required: doc.required, blocking: doc.blocking } });
  return { policy: policyView(await c.findOne({ _id: r.insertedId })) };
}
export async function deactivatePolicy({ orgId, membership, actorEmail, policyId }) {
  const g = await gate({ orgId, membership, need: "manage" }); if (g) return g;
  const c = await ccol(); const r = await c.findOneAndUpdate({ _id: oid(policyId), orgId: oid(orgId), kind: QKINDS.policy, active: { $ne: false } }, { $set: { active: false, updatedAt: nowIso(), updatedBy: actorEmail } });
  if (!r) return fail("Policy not found.", 404);
  await audit({ orgId, actorEmail, recordType: "QUALITY_POLICY", recordId: r._id, action: "QUALITY_POLICY_DEACTIVATED" });
  return { ok: true };
}

/** The policy that applies to a product (most specific wins: product > supplier > category > all). Null = no inspection.
 *  Only when the feature is on for the company. */
export async function resolvePolicy({ orgId, productId, supplierId = null, source = "PURCHASE" }) {
  if (!(await qualityEnabled(orgId))) return null;
  const { products } = await getOrgCollections(); const c = await ccol(); const o = oid(orgId);
  const p = await products.findOne({ _id: oid(productId), orgId: o }, { projection: { category: 1 } });
  const all = await c.find({ orgId: o, kind: QKINDS.policy, active: { $ne: false } }).toArray();
  const fits = all.filter((x) => (x.appliesTo || ["PURCHASE"]).includes(source));
  const pick = fits.find((x) => x.scope === "PRODUCT" && sid(x.productId) === sid(productId))
    || (supplierId && fits.find((x) => x.scope === "SUPPLIER" && sid(x.supplierId) === sid(supplierId)))
    || (p?.category && fits.find((x) => x.scope === "CATEGORY" && String(x.category).toLowerCase() === String(p.category).toLowerCase()))
    || fits.find((x) => x.scope === "ALL") || null;
  return pick && pick.required ? pick : null;
}

// ---------------------------------------------------------------- inspections
export function inspectionView(x, names = {}) {
  const done = r6((x.accepted || 0) + (x.rejected || 0) + (x.held || 0) + (x.damaged || 0) + (x.quarantined || 0));
  return { id: sid(x._id), number: x.number, source: x.source, status: x.status, productId: sid(x.productId), product: names.products?.[sid(x.productId)] || x.productName || null, sku: x.sku || null,
    warehouseId: sid(x.warehouseId), warehouse: names.warehouses?.[sid(x.warehouseId)] || null, quantity: x.quantity, pending: x.pending, pendingApproval: x.pendingApproval || 0,
    accepted: x.accepted || 0, rejected: x.rejected || 0, held: x.held || 0, damaged: x.damaged || 0, quarantined: x.quarantined || 0, decided: done, holdStatus: x.holdStatus, blocking: x.blocking !== false,
    lots: x.lots || null, poId: sid(x.poId), poNumber: x.poNumber || null, supplierId: sid(x.supplierId), supplier: x.supplierName || null, receiptNo: x.receiptNo ?? null, returnRef: x.returnRef || null, transferId: sid(x.transferId),
    policy: x.policy || null, sampleRequired: x.sampleRequired ?? null, receivedBy: x.receivedBy, receivedAt: x.receivedAt, packingSlipDocumentId: x.packingSlipDocumentId || null,
    decisions: (x.decisions || []).map((d) => ({ ...d, movementIds: (d.movementIds || []).map(String) })), unitCost: x.unitCost ?? null, version: x.version || 0, updatedAt: x.updatedAt };
}

/** Opens an inspection for units just received INTO a hold (holdStatus INSPECTION / RETURN_INSPECTION), or -- for a
 *  non-blocking policy -- for units received as usable (holdStatus AVAILABLE: decisions then move usable stock to a hold). */
export async function openInspection({ orgId, source, productId, warehouseId, quantity, lots = null, holdStatus = "INSPECTION", policy = null, poId = null, poNumber = null, supplierId = null, receiptNo = null, returnRef = null, transferId = null, actorEmail, packingSlipDocumentId = null, unitCost = null, session = null }) {
  if (!session) await ensureQualityIndexes();
  const c = await ccol(); const { products, suppliers } = await getOrgCollections(); const o = oid(orgId);
  const p = await products.findOne({ _id: oid(productId), orgId: o }, { projection: { name: 1, sku: 1, avgCost: 1, costPrice: 1 }, session });
  const sup = supplierId ? await suppliers.findOne({ _id: oid(supplierId), orgId: o }, { projection: { name: 1 }, session }) : null;
  const sampleRequired = policy?.mode === "SAMPLE" ? Math.min(quantity, policy.sampleSize || Math.ceil(quantity * (policy.samplePercent || 0) / 100)) : null;
  const now = nowIso();
  const doc = { orgId: o, kind: QKINDS.inspection, number: `QI-${String(await nextNumber(orgId, "quality_inspection", session)).padStart(5, "0")}`, source, status: "OPEN", productId: oid(productId), productName: p?.name || null, sku: p?.sku || null,
    warehouseId: oid(warehouseId), quantity: r6(quantity), pending: r6(quantity), pendingApproval: 0, accepted: 0, rejected: 0, held: 0, damaged: 0, quarantined: 0, holdStatus, blocking: holdStatus !== "AVAILABLE", lots,
    poId: oid(poId), poNumber, supplierId: oid(supplierId), supplierName: sup?.name || null, receiptNo, returnRef, transferId: oid(transferId),
    policy: policy ? { id: sid(policy._id), name: policy.name, mode: policy.mode || "FULL", checklist: policy.checklist || [], secondApproval: policy.secondApproval || "NEVER", secondApprovalAboveValue: policy.secondApprovalAboveValue ?? null, inspectorRole: policy.inspectorRole || "inspector" } : null,
    sampleRequired, unitCost: Number.isFinite(unitCost) ? unitCost : Number.isFinite(p?.avgCost) ? p.avgCost : Number.isFinite(p?.costPrice) ? p.costPrice : null,
    receivedBy: actorEmail || "system", receivedAt: now, packingSlipDocumentId: packingSlipDocumentId || null, decisions: [], version: 0, createdAt: now, updatedAt: now };
  const r = await c.insertOne(doc, { session });
  await audit({ orgId, actorEmail, recordType: "QUALITY_INSPECTION", recordId: r.insertedId, action: "QUALITY_INSPECTION_OPENED", metadata: { number: doc.number, source, productId: sid(productId), warehouseId: sid(warehouseId), quantity, holdStatus, poId: sid(poId), receiptNo, returnRef } });
  return { ...doc, _id: r.insertedId };
}

export async function listInspections({ orgId, membership, status = null, warehouseId = null, productId = null, supplierId = null, page = 1 }) {
  await ensureQualityIndexes();
  const c = await ccol(); const o = oid(orgId); const allowed = memberLocations(membership);
  if (warehouseId && allowed && !allowed.includes(String(warehouseId))) return denyLocation();
  const q = { orgId: o, kind: QKINDS.inspection, ...(status ? { status: { $in: String(status).split(",") } } : {}), ...(warehouseId ? { warehouseId: oid(warehouseId) } : allowed ? { warehouseId: { $in: allowed.map(oid) } } : {}), ...(productId ? { productId: oid(productId) } : {}), ...(supplierId ? { supplierId: oid(supplierId) } : {}) };
  const per = 50; const pg = Math.max(1, Math.min(1000, Number(page) || 1));
  const [rows, total] = await Promise.all([c.find(q).sort({ receivedAt: -1 }).skip((pg - 1) * per).limit(per).toArray(), c.countDocuments(q)]);
  const names = await nameMaps(orgId);
  return { inspections: rows.map((x) => inspectionView(x, names)), page: pg, pages: Math.max(1, Math.ceil(total / per)), total };
}
export async function getInspection({ orgId, membership, inspectionId }) {
  const c = await ccol(); const x = await c.findOne({ _id: oid(inspectionId), orgId: oid(orgId), kind: QKINDS.inspection }); if (!x) return fail("Inspection not found.", 404);
  if (!allowedLocation(membership, x.warehouseId)) return denyLocation();
  return { inspection: inspectionView(x, await nameMaps(orgId)) };
}
async function nameMaps(orgId) {
  const { warehouses } = await getOrgCollections();
  return { warehouses: Object.fromEntries((await warehouses.find({ orgId: oid(orgId) }, { projection: { name: 1 } }).toArray()).map((w) => [sid(w._id), w.name])) };
}

function needsSecondApproval(x, acceptQty) {
  const p = x.policy; if (!p || !(acceptQty > 0)) return false;
  if (p.secondApproval === "ALWAYS") return true;
  if (p.secondApproval === "ABOVE_VALUE") return (Number(x.unitCost) || 0) * acceptQty >= (Number(p.secondApprovalAboveValue) || 0);
  return false;
}

/** Records an inspection decision (ATP SOW 4.2/4.4). input: { accept, reject, hold, damaged, quarantine } quantities (any
 *  subset; together at most what is still pending), reasonCode, notes, checklist [{ item, pass, note }], sampleSize,
 *  evidenceDocumentIds, lots? [{ lotNumber, quantity }] per field is not needed (batches are taken earliest-expiry-first from the
 *  inspection's hold), idempotencyKey. Every unit's disposition is explicit: a passed sample never releases the rest. Accepted
 *  units that need a second approval wait (PENDING_APPROVAL) in their hold until a different manager approves them. */
export async function decideInspection({ orgId, membership, actorEmail, inspectionId, input = {} }) {
  const c = await ccol(); const o = oid(orgId);
  const x0 = await c.findOne({ _id: oid(inspectionId), orgId: o, kind: QKINDS.inspection }); if (!x0) return fail("Inspection not found.", 404);
  const g = await gate({ orgId, membership, need: x0.policy?.inspectorRole === "manager" ? "manage" : "inspect", warehouseId: x0.warehouseId }); if (g) return g;
  const q = {}; let total = 0;
  for (const f of Object.keys(DECISION_FIELDS)) { if (input[f] === undefined || input[f] === null || input[f] === "") continue; const n = Number(input[f]); if (!(n >= 0) || !Number.isFinite(n)) return fail(`${f} must be a quantity of 0 or more.`); if (n > 0) { q[f] = r6(n); total = r6(total + n); } }
  if (!(total > 0)) return fail("Enter how many units you accept, reject, hold, mark damaged or quarantine.");
  const reasonCode = String(input.reasonCode || (q.reject || q.damaged || q.quarantine || q.hold ? "" : "OK")).toUpperCase();
  if (!REASON_CODES.includes(reasonCode)) return fail(`Choose a reason code (${REASON_CODES.join(", ")}).`);
  if ((q.reject || q.damaged || q.quarantine || q.hold) && reasonCode === "OK") return fail("A rejection, hold, damage or quarantine needs a defect / reason code.");
  const notes = clean(input.notes, 1000);
  if (reasonCode === "OTHER" && notes.length < 3) return fail("Describe the reason in the notes.");
  const checklist = x0.policy?.checklist?.length ? x0.policy.checklist.map((item) => { const a = (input.checklist || []).find((y) => y && y.item === item); return a ? { item, pass: a.pass === true, note: clean(a.note, 200) || null } : null; }) : (Array.isArray(input.checklist) ? input.checklist.slice(0, 30).map((a) => ({ item: clean(a?.item, 120), pass: a?.pass === true, note: clean(a?.note, 200) || null })).filter((a) => a.item) : []);
  if (checklist.some((a) => a === null)) return fail("Answer every checklist item of this inspection's policy.");
  const sampleSize = input.sampleSize === undefined || input.sampleSize === null || input.sampleSize === "" ? null : Number(input.sampleSize);
  if (sampleSize !== null && !(Number.isInteger(sampleSize) && sampleSize > 0 && sampleSize <= x0.quantity)) return fail("Sample size must be a whole number up to the received quantity.");
  if (x0.sampleRequired && q.accept > 0 && !(sampleSize >= x0.sampleRequired)) return fail(`This policy samples ${x0.sampleRequired} unit(s) before acceptance: record the sample size inspected.`);
  const evidence = (Array.isArray(input.evidenceDocumentIds) ? input.evidenceDocumentIds : []).slice(0, 20).map(oid).filter(Boolean);
  if (evidence.length) { const { orgDocuments } = await getOrgCollections(); if (await orgDocuments.countDocuments({ _id: { $in: evidence }, orgId: o }) !== evidence.length) return fail("An evidence document was not found.", 404); }
  const idem = clean(input.idempotencyKey, 120) || null;
  if (idem && (x0.decisions || []).some((d) => d.idempotencyKey === idem)) return { inspection: inspectionView(x0, await nameMaps(orgId)), duplicate: true };
  if (total > r6(x0.pending) + 1e-9) return fail(`Only ${x0.pending} unit(s) are still waiting for a decision on ${x0.number}.`, 409, "OVER_DECISION");
  const approvalNeeded = needsSecondApproval(x0, q.accept || 0);
  const decisionId = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  try {
    const res = await withStockTransaction(async (session) => {
      const x = await c.findOne({ _id: x0._id, version: x0.version || 0 }, { session }); if (!x) throw boom("This inspection changed while you were deciding. Reload and try again.");
      const movementIds = []; let atRisk = 0;
      for (const [f, n] of Object.entries(q)) {
        const to = DECISION_FIELDS[f];
        if (f === "accept" && approvalNeeded) continue;           // waits in its hold for the second approval
        if (to === x.holdStatus) continue;                        // e.g. non-blocking (AVAILABLE) inspection accepting usable stock
        const mv = await changeStockStatus({ orgId, productId: x.productId, warehouseId: x.warehouseId, quantity: n, fromStatus: x.holdStatus, toStatus: to, reason: `${x.number}: ${f}${reasonCode !== "OK" ? ` (${label(reasonCode)})` : ""}${notes ? ` - ${notes.slice(0, 120)}` : ""}`, actorEmail, inspectionId: x._id, idempotencyKey: `qi:${x._id}:${decisionId}:${f}`, session });
        if (mv.error) throw boom(mv.error, mv.status, mv.code);
        movementIds.push(mv.movement._id); atRisk = Math.max(atRisk, mv.atRisk || 0);
      }
      const inc = { pending: -total }; const fieldCount = { accept: "accepted", reject: "rejected", hold: "held", damaged: "damaged", quarantine: "quarantined" };
      for (const [f, n] of Object.entries(q)) { if (f === "accept" && approvalNeeded) inc.pendingApproval = n; else inc[fieldCount[f]] = n; }
      const decision = { id: decisionId, at: nowIso(), by: actorEmail, ...q, reasonCode, notes: notes || null, checklist, sampleSize, evidenceDocumentIds: evidence.map(String), idempotencyKey: idem, movementIds, status: approvalNeeded && q.accept ? "PENDING_APPROVAL" : "APPLIED" };
      const left = r6(x.pending - total); const pendAppr = r6((x.pendingApproval || 0) + (inc.pendingApproval || 0));
      const status = left > 0 ? "PARTIAL" : pendAppr > 0 ? "AWAITING_APPROVAL" : "COMPLETED";
      const u = await c.findOneAndUpdate({ _id: x._id, version: x.version || 0 }, { $inc: { ...inc, version: 1 }, $push: { decisions: decision }, $set: { status, updatedAt: nowIso(), ...(status === "COMPLETED" ? { completedAt: nowIso() } : {}) } }, { returnDocument: "after", session });
      if (!u) throw boom("This inspection changed while you were deciding. Reload and try again.");
      return { x: u, atRisk };
    });
    await audit({ orgId, actorEmail, recordType: "QUALITY_INSPECTION", recordId: x0._id, action: approvalNeeded && q.accept ? "QUALITY_DECISION_PENDING_APPROVAL" : "QUALITY_DECISION_APPLIED", previousState: x0.status, newState: res.x.status, metadata: { number: x0.number, ...q, reasonCode, sampleSize, decisionId, idempotencyKey: idem } });
    if (res.atRisk > 0) await flagAtRisk({ orgId, productId: x0.productId, warehouseId: x0.warehouseId, actorEmail, cause: x0.number });
    if (approvalNeeded && q.accept) await notifyQuality({ orgId, event: "quality.inspection", title: `${x0.number} needs a second approval`, body: `${q.accept} unit(s) accepted by ${actorEmail} wait for a quality manager's approval.`, sourceId: sid(x0._id), dedupeKey: `qa:${x0._id}:${decisionId}` });
    if ((q.reject || 0) > 0 && x0.supplierId) await supplierQualityAlert({ orgId, supplierId: x0.supplierId });
    return { inspection: inspectionView(res.x, await nameMaps(orgId)), approvalNeeded: !!(approvalNeeded && q.accept) };
  } catch (e) { if (e?.isQualityError || e instanceof StockError) return fail(e.message, e.status || 409, e.code); throw e; }
}

/** Second approval of accepted units (separation of duties: never by the person who recorded the decision). action approve | decline. */
export async function approveDecision({ orgId, membership, actorEmail, inspectionId, decisionId, action = "approve", reason = "" }) {
  const c = await ccol(); const x0 = await c.findOne({ _id: oid(inspectionId), orgId: oid(orgId), kind: QKINDS.inspection }); if (!x0) return fail("Inspection not found.", 404);
  const g = await gate({ orgId, membership, need: "manage", warehouseId: x0.warehouseId }); if (g) return g;
  const d = (x0.decisions || []).find((y) => y.id === decisionId); if (!d) return fail("Decision not found.", 404);
  if (d.status !== "PENDING_APPROVAL") return fail(`This decision is ${label(d.status)}.`, 409);
  if (String(d.by).toLowerCase() === String(actorEmail).toLowerCase()) return fail("You recorded this decision, so another quality manager must approve it.", 403, "SELF_APPROVAL");
  if (action === "decline" && clean(reason).length < 3) return fail("Give a reason for declining.");
  try {
    const res = await withStockTransaction(async (session) => {
      const x = await c.findOne({ _id: x0._id, version: x0.version || 0 }, { session }); if (!x) throw boom("This inspection changed. Reload and try again.");
      let movementId = null;
      if (action === "approve" && x.holdStatus !== "AVAILABLE") {
        const mv = await changeStockStatus({ orgId, productId: x.productId, warehouseId: x.warehouseId, quantity: d.accept, fromStatus: x.holdStatus, toStatus: "AVAILABLE", reason: `${x.number}: accepted, approved by ${actorEmail}`, actorEmail, inspectionId: x._id, idempotencyKey: `qi:${x._id}:${d.id}:approve`, approvalRef: `${x.number}/${d.id}`, session });
        if (mv.error) throw boom(mv.error, mv.status, mv.code); movementId = mv.movement._id;
      }
      const decisions = x.decisions.map((y) => y.id === d.id ? { ...y, status: action === "approve" ? "APPLIED" : "DECLINED", approvedBy: actorEmail, approvedAt: nowIso(), approvalReason: clean(reason, 300) || null, movementIds: [...(y.movementIds || []), ...(movementId ? [movementId] : [])] } : y);
      const inc = action === "approve" ? { pendingApproval: -d.accept, accepted: d.accept } : { pendingApproval: -d.accept, pending: d.accept };
      const after = { pending: r6(x.pending + (inc.pending || 0)), pendingApproval: r6(x.pendingApproval - d.accept) };
      const status = after.pending > 0 ? (x.decisions.length ? "PARTIAL" : "OPEN") : after.pendingApproval > 0 ? "AWAITING_APPROVAL" : "COMPLETED";
      const u = await c.findOneAndUpdate({ _id: x._id, version: x.version || 0 }, { $set: { decisions, status, updatedAt: nowIso(), ...(status === "COMPLETED" ? { completedAt: nowIso() } : {}) }, $inc: { ...inc, version: 1 } }, { returnDocument: "after", session });
      if (!u) throw boom("This inspection changed. Reload and try again.");
      return u;
    });
    await audit({ orgId, actorEmail, recordType: "QUALITY_INSPECTION", recordId: x0._id, action: action === "approve" ? "QUALITY_DECISION_APPROVED" : "QUALITY_DECISION_DECLINED", metadata: { number: x0.number, decisionId, quantity: d.accept, decidedBy: d.by, reason: clean(reason, 300) || null } });
    return { inspection: inspectionView(res, await nameMaps(orgId)) };
  } catch (e) { if (e?.isQualityError || e instanceof StockError) return fail(e.message, e.status || 409, e.code); throw e; }
}

// ---------------------------------------------------------------- holds after receipt, release, reversal, disposal
/** Moves stock at a location between statuses outside an inspection (ATP SOW 4.4 + Scenario C): place a hold on usable stock,
 *  release a hold, or reclassify (hold -> rejected / damaged ...). Quality manager, reason required, branch-scoped. */
export async function moveStatus({ orgId, membership, actorEmail, input = {} }) {
  const g = await gate({ orgId, membership, need: "manage", warehouseId: input.warehouseId }); if (g) return g;
  const { products, warehouses } = await getOrgCollections(); const o = oid(orgId);
  if (!await warehouses.findOne({ _id: oid(input.warehouseId), orgId: o })) return fail("Location not found.", 404);
  if (!await products.findOne({ _id: oid(input.productId), orgId: o })) return fail("Product not found.", 404);
  const from = input.fromStatus || "AVAILABLE"; const to = input.toStatus || "AVAILABLE";
  if (to === "EXPIRED") return fail("Stock becomes expired automatically from its batch expiry date.", 409, "BAD_TRANSITION");
  if (!(STATUS_TRANSITIONS[from] || []).includes(to)) return fail(`Stock can't move from ${label(from)} to ${label(to)}${["REJECTED", "EXPIRED"].includes(from) ? "; dispose of it with a supplier return or a write-off" : ""}.`, 409, "BAD_TRANSITION");
  const mv = await changeStockStatus({ orgId, productId: input.productId, warehouseId: input.warehouseId, quantity: Number(input.quantity), fromStatus: from, toStatus: to, lotNumber: input.lotNumber || null, reason: clean(input.reason, 300), actorEmail, idempotencyKey: clean(input.idempotencyKey, 120) || null });
  if (mv.error) return mv;
  await audit({ orgId, actorEmail, recordType: "STOCK_QUALITY", recordId: mv.movement._id, action: to === "AVAILABLE" ? "QUALITY_HOLD_RELEASED" : from === "AVAILABLE" ? "QUALITY_HOLD_PLACED" : "QUALITY_STATUS_CHANGED", previousState: from, newState: to, metadata: { productId: sid(input.productId), warehouseId: sid(input.warehouseId), quantity: Number(input.quantity), reason: clean(input.reason, 300), heldAfter: mv.level?.held || 0 } });
  let affected = [];
  if (mv.atRisk > 0) affected = await flagAtRisk({ orgId, productId: input.productId, warehouseId: input.warehouseId, actorEmail, cause: `${label(to)} hold` });
  return { movement: { id: sid(mv.movement._id), fromStatus: from, toStatus: to, quantity: mv.movement.quantity }, duplicate: !!mv.duplicate, atRisk: mv.atRisk || 0, affectedOrders: affected };
}

/** Reverses a status decision with a compensating STATUS_CHANGE (history is never rewritten; each movement once). */
export async function reverseStatusMovement({ orgId, membership, actorEmail, movementId, reason }) {
  const { stockMovements } = await getOrgCollections(); const o = oid(orgId);
  const mv = await stockMovements.findOne({ _id: oid(movementId), orgId: o, type: "STATUS_CHANGE" }); if (!mv) return fail("Status movement not found.", 404);
  const g = await gate({ orgId, membership, need: "manage", warehouseId: mv.warehouseId }); if (g) return g;
  if (clean(reason).length < 3) return fail("A reason is required to reverse a decision.");
  if (mv.reversesMovementId) return fail("This movement is itself a reversal; record a new decision instead.", 409);
  if (await stockMovements.findOne({ orgId: o, reversesMovementId: mv._id })) return fail("This decision was already reversed.", 409, "ALREADY_REVERSED");
  const c = await ccol();
  try {
    const out = await withStockTransaction(async (session) => {
      const r = await changeStockStatus({ orgId, productId: mv.productId, warehouseId: mv.warehouseId, quantity: mv.quantity, fromStatus: mv.toStatus, toStatus: mv.fromStatus, lots: mv.lots || null, reason: `Reversal: ${clean(reason, 250)}`, actorEmail, inspectionId: mv.inspectionId || null, idempotencyKey: `rev:${mv._id}`, reversesMovementId: mv._id, session });
      if (r.error) throw boom(r.error, r.status, r.code);
      if (mv.inspectionId) {
        // the inspection's counters follow the stock back: the reversed quantity is pending a decision again
        const field = { AVAILABLE: "accepted", REJECTED: "rejected", QUALITY_HOLD: "held", DAMAGED: "damaged", QUARANTINED: "quarantined" }[mv.toStatus];
        const x = await c.findOne({ _id: mv.inspectionId, orgId: o }, { session });
        if (x && field && mv.fromStatus === x.holdStatus) await c.updateOne({ _id: x._id }, { $inc: { [field]: -mv.quantity, pending: mv.quantity, version: 1 }, $set: { status: "PARTIAL", updatedAt: nowIso() }, $push: { decisions: { id: `rev${Date.now().toString(36)}`, at: nowIso(), by: actorEmail, reversal: true, reversesMovementId: String(mv._id), quantity: mv.quantity, from: mv.toStatus, to: mv.fromStatus, notes: clean(reason, 300), status: "APPLIED", movementIds: [r.movement._id] } } }, { session });
      }
      return r;
    });
    await audit({ orgId, actorEmail, recordType: "STOCK_QUALITY", recordId: out.movement._id, action: "QUALITY_DECISION_REVERSED", previousState: mv.toStatus, newState: mv.fromStatus, metadata: { reverses: sid(mv._id), quantity: mv.quantity, reason: clean(reason, 300) } });
    if (out.atRisk > 0) await flagAtRisk({ orgId, productId: mv.productId, warehouseId: mv.warehouseId, actorEmail, cause: "reversal" });
    return { movement: { id: sid(out.movement._id), fromStatus: mv.toStatus, toStatus: mv.fromStatus, quantity: mv.quantity, reverses: sid(mv._id) }, duplicate: !!out.duplicate };
  } catch (e) { if (e?.isQualityError || e instanceof StockError) return fail(e.message, e.status || 409, e.code); throw e; }
}

/** Disposes of held stock (manual, never automatic): a write-off with a reason, or a supplier return (through the existing
 *  supplier-return workflow, which takes the units FROM the hold when it is sent). */
export async function disposeHeld({ orgId, membership, actorEmail, input = {} }) {
  const g = await gate({ orgId, membership, need: "manage", warehouseId: input.warehouseId }); if (g) return g;
  const from = input.fromStatus; if (!["REJECTED", "DAMAGED", "EXPIRED", "QUARANTINED", "QUALITY_HOLD"].includes(from)) return fail("Choose the held stock to dispose of (rejected, damaged, expired, quarantined or on hold).");
  const reason = clean(input.reason, 300); if (reason.length < 3) return fail("A reason is required.");
  const qty = Number(input.quantity); if (!(qty > 0)) return fail("Quantity must be positive.");
  if (input.method === "SUPPLIER_RETURN") {
    const { createSupplierReturn } = await import("./purchasing.js");
    return createSupplierReturn({ orgId, membership, actorEmail, input: { supplierId: input.supplierId, warehouseId: input.warehouseId, poId: input.poId || undefined, reason, lines: [{ productId: input.productId, quantity: qty, lotNumber: input.lotNumber || undefined, fromStatus: from }] } });
  }
  if (input.method !== "WRITE_OFF") return fail("Method is WRITE_OFF or SUPPLIER_RETURN.");
  const r = await recordStockMovement({ orgId, productId: input.productId, warehouseId: input.warehouseId, delta: -qty, type: from === "EXPIRED" ? "EXPIRY_WRITE_OFF" : "WRITE_OFF", fromStatus: from, lotNumber: input.lotNumber || undefined, reason, note: `Write-off of ${label(from)} stock`, actorEmail, idempotencyKey: clean(input.idempotencyKey, 120) || null });
  if (r.error) return r;
  await audit({ orgId, actorEmail, recordType: "STOCK_QUALITY", recordId: r.movement._id, action: "QUALITY_STOCK_WRITTEN_OFF", previousState: from, newState: null, metadata: { productId: sid(input.productId), warehouseId: sid(input.warehouseId), quantity: qty, reason } });
  return { movement: { id: sid(r.movement._id), type: r.movement.type, quantity: qty, fromStatus: from }, duplicate: !!r.duplicate };
}

// ---------------------------------------------------------------- at-risk orders (Scenario C)
/** Orders and transfers holding reservations at a location where reserved now exceeds usable stock. Nothing is cancelled:
 *  the managers are told and the orders are listed for review. */
export async function ordersAtRisk({ orgId, productId = null, warehouseId = null, membership = null }) {
  const { salesOrders, stockLevels } = await getOrgCollections(); const o = oid(orgId); const allowed = memberLocations(membership);
  const lv = await stockLevels.find({ orgId: o, ...(productId ? { productId: oid(productId) } : {}), ...(warehouseId ? { warehouseId: oid(warehouseId) } : allowed ? { warehouseId: { $in: allowed.map(oid) } } : {}), reserved: { $gt: 0 } }).toArray();
  const risky = lv.filter((l) => (l.reserved || 0) > (l.quantity || 0) - (l.held || 0) + 1e-9);
  const out = [];
  for (const l of risky) {
    const short = r6((l.reserved || 0) - Math.max(0, (l.quantity || 0) - (l.held || 0)));
    const orders = await salesOrders.find({ orgId: o, warehouseId: l.warehouseId, status: { $in: ["CONFIRMED", "BACKORDERED"] }, "lines.productId": l.productId }, { projection: { orderNumber: 1, status: 1, stage: 1, lines: 1, channel: 1, deliveryDate: 1 } }).limit(100).toArray();
    out.push({ productId: sid(l.productId), warehouseId: sid(l.warehouseId), reserved: l.reserved, usable: r6((l.quantity || 0) - (l.held || 0)), shortBy: short,
      orders: orders.map((x) => ({ id: sid(x._id), orderNumber: x.orderNumber, status: x.status, stage: x.stage || null, channel: x.channel || "SALES", deliveryDate: x.deliveryDate || null, reservedQty: (x.lines || []).filter((y) => sid(y.productId) === sid(l.productId)).reduce((n, y) => n + (y.reservedQty || 0), 0) })) });
  }
  return { atRisk: out };
}
async function flagAtRisk({ orgId, productId, warehouseId, actorEmail, cause }) {
  const r = await ordersAtRisk({ orgId, productId, warehouseId }); const row = r.atRisk[0]; if (!row) return [];
  await audit({ orgId, actorEmail, recordType: "STOCK_QUALITY", recordId: orgId, action: "QUALITY_RESERVATIONS_AT_RISK", metadata: { productId: sid(productId), warehouseId: sid(warehouseId), shortBy: row.shortBy, orders: row.orders.map((x) => x.orderNumber), cause } });
  await notifyQuality({ orgId, event: "quality.alerts", title: "Orders at risk after a quality hold", body: `${row.orders.length} order(s) hold ${row.reserved} unit(s) but only ${row.usable} are usable (${cause}). Review them in Stock control → Quality.`, sourceId: `${sid(productId)}:${sid(warehouseId)}`, dedupeKey: `risk:${sid(productId)}:${sid(warehouseId)}:${new Date().toISOString().slice(0, 13)}` });
  return row.orders;
}

// ---------------------------------------------------------------- expiry sweep and alerts (cron)
/** Alerts go to quality managers and the owner/admins; inspection-queue notices also reach inspectors. Each person's own
 *  notification preferences (in-app / email) apply, and dedupeKey stops repeats. */
async function notifyQuality({ orgId, event, title, body, sourceId, dedupeKey }) {
  try {
    const { notifyEvent } = await import("../notify/router.js"); const { orgMembers } = await getOrgCollections();
    const roles = event === "quality.inspection" ? ["inspector", "manager"] : ["manager"];
    const people = await orgMembers.find({ orgId: oid(orgId), status: "active", $or: [{ role: { $in: ["owner", "admin"] } }, { qualityRole: { $in: roles } }] }, { projection: { email: 1 } }).limit(200).toArray();
    for (const email of [...new Set(people.map((m) => String(m.email).toLowerCase()))])
      await notifyEvent({ orgId, event, targetEmail: email, title, body, link: "/business?view=inventory&section=quality", sourceId, dedupeKey, protectedContent: false }).catch((e) => console.error("quality notify:", e?.message));
  } catch (e) { console.error("quality notify failed (non-fatal):", e?.message); }
}
async function alertOnce(orgId, key, fn) {
  await ensureQualityIndexes();
  const c = await ccol(); const r = await c.updateOne({ orgId: oid(orgId), kind: QKINDS.alert, key }, { $setOnInsert: { orgId: oid(orgId), kind: QKINDS.alert, key, at: nowIso() } }, { upsert: true });
  if (r.upsertedCount) await fn();
  return !!r.upsertedCount;
}
async function supplierQualityAlert({ orgId, supplierId }) {
  const s = await getQualitySettings(orgId); const c = await ccol(); const since = new Date(Date.now() - 90 * 86400000).toISOString();
  const rows = await c.find({ orgId: oid(orgId), kind: QKINDS.inspection, supplierId: oid(supplierId), receivedAt: { $gte: since } }, { projection: { quantity: 1, rejected: 1, supplierName: 1 } }).toArray();
  const qty = rows.reduce((n, x) => n + x.quantity, 0), rej = rows.reduce((n, x) => n + (x.rejected || 0), 0);
  if (rows.length >= 3 && qty > 0 && (rej / qty) * 100 >= s.supplierRejectAlertPercent)
    await alertOnce(orgId, `supplier:${sid(supplierId)}:${new Date().toISOString().slice(0, 7)}`, () => notifyQuality({ orgId, event: "quality.alerts", title: "Repeated supplier quality failures", body: `${rows[0].supplierName || "A supplier"}: ${Math.round((rej / qty) * 100)}% of ${qty} unit(s) rejected in the last 90 days (${rows.length} inspections).`, sourceId: sid(supplierId), dedupeKey: `sup:${sid(supplierId)}:${new Date().toISOString().slice(0, 7)}` }));
}

/** Puts expired, unheld batch units on EXPIRED hold (system, one STATUS_CHANGE per batch) and raises the quality alerts.
 *  Runs from the 15-minute commerce cron for every company with the feature on. Idempotent per batch and day. */
export async function qualitySweep({ orgIds = null, now = new Date() } = {}) {
  const { orgs, stockLots, products } = await getOrgCollections();
  const ids = orgIds || (await orgs.find({ "features.FEATURE_QUALITY_ATP": true }, { projection: { _id: 1 } }).limit(5000).toArray()).map((x) => sid(x._id));
  const today = now.toISOString().slice(0, 10); const report = [];
  for (const orgId of ids) {
    if (!(await qualityEnabled(orgId))) continue;
    const o = oid(orgId); let expired = 0; const s = await getQualitySettings(orgId);
    for (const lot of await stockLots.find({ orgId: o, quantity: { $gt: 0 }, expiryDate: { $ne: null, $lt: today } }).limit(2000).toArray()) {
      const free = r6((lot.quantity || 0) - (lot.held || 0)); if (!(free > 0)) continue;
      const r = await changeStockStatus({ orgId, productId: lot.productId, warehouseId: lot.warehouseId, quantity: free, fromStatus: "AVAILABLE", toStatus: "EXPIRED", lots: [{ lotNumber: lot.lotNumber, quantity: free }], reason: `Batch ${lot.lotNumber} expired on ${lot.expiryDate}`, actorEmail: "system", idempotencyKey: `exp:${sid(lot._id)}:${today}:${free}` });
      if (r.error) { console.error("quality sweep: expire failed", r.error); continue; }
      expired += free;
      const p = await products.findOne({ _id: lot.productId }, { projection: { name: 1 } });
      await alertOnce(orgId, `expired:${sid(lot._id)}`, () => notifyQuality({ orgId, event: "quality.alerts", title: "Stock expired", body: `${free} unit(s) of ${p?.name || "a product"} (batch ${lot.lotNumber}) expired on ${lot.expiryDate} and can no longer be sold.`, sourceId: sid(lot._id), dedupeKey: `exp:${sid(lot._id)}` }));
      if (r.atRisk > 0) await flagAtRisk({ orgId, productId: lot.productId, warehouseId: lot.warehouseId, actorEmail: "system", cause: "expiry" });
    }
    // inspections waiting too long
    const c = await ccol(); const cutoff = new Date(now.getTime() - s.inspectionAlertHours * 3600000).toISOString();
    for (const x of await c.find({ orgId: o, kind: QKINDS.inspection, status: { $in: ["OPEN", "PARTIAL", "AWAITING_APPROVAL"] }, receivedAt: { $lt: cutoff } }, { projection: { number: 1, pending: 1, pendingApproval: 1 } }).limit(200).toArray())
      await alertOnce(orgId, `aging:${sid(x._id)}:${today}`, () => notifyQuality({ orgId, event: "quality.inspection", title: `${x.number} is waiting`, body: `${r6((x.pending || 0) + (x.pendingApproval || 0))} unit(s) have waited more than ${s.inspectionAlertHours} hours for an inspection decision.`, sourceId: sid(x._id), dedupeKey: `aging:${sid(x._id)}:${today}` }));
    // high-value stock on hold, ATP below reorder level, old reservations
    const { stockLevels, salesOrders } = await getOrgCollections();
    const held = await stockLevels.find({ orgId: o, held: { $gt: 0 } }, { projection: { productId: 1, warehouseId: 1, held: 1 } }).limit(2000).toArray();
    const costs = new Map((await products.find({ orgId: o, _id: { $in: held.map((h) => h.productId) } }, { projection: { avgCost: 1, costPrice: 1, name: 1 } }).toArray()).map((p) => [sid(p._id), p]));
    for (const h of held) { const p = costs.get(sid(h.productId)); const v = (p?.avgCost ?? p?.costPrice ?? 0) * h.held; if (s.highValueHoldThreshold > 0 && v >= s.highValueHoldThreshold) await alertOnce(orgId, `hv:${sid(h.productId)}:${sid(h.warehouseId)}:${today}`, () => notifyQuality({ orgId, event: "quality.alerts", title: "High-value stock on quality hold", body: `${h.held} unit(s) of ${p?.name || "a product"} worth about ${Math.round(v)} are on hold.`, sourceId: sid(h.productId), dedupeKey: `hv:${sid(h.productId)}:${sid(h.warehouseId)}:${today}` })); }
    const rp = await products.find({ orgId: o, deletedAt: null, reorderThreshold: { $gt: 0 } }, { projection: { name: 1, reorderThreshold: 1 } }).limit(2000).toArray();
    if (rp.length) { const lb = await levelsBatch({ orgId, productIds: rp.map((p) => p._id) }); const byP = new Map(); for (const l of lb.levels.values()) { const k = sid(l.productId); byP.set(k, (byP.get(k) || 0) + lb.get(l.productId, l.warehouseId).atp); }
      for (const p of rp) { const atp = byP.get(sid(p._id)) || 0; if (atp <= p.reorderThreshold) await alertOnce(orgId, `reorder:${sid(p._id)}:${today}`, () => notifyQuality({ orgId, event: "quality.alerts", title: "Available to promise is below the reorder level", body: `${p.name}: ${atp} available to promise (reorder level ${p.reorderThreshold}).`, sourceId: sid(p._id), dedupeKey: `reorder:${sid(p._id)}:${today}` })); } }
    if (s.reservationAlertDays > 0) {
      const old = new Date(now.getTime() - s.reservationAlertDays * 86400000).toISOString();
      for (const so of await salesOrders.find({ orgId: o, channel: { $ne: "POS" }, status: "CONFIRMED", confirmedAt: { $lt: old }, stage: { $in: ["RESERVED", "PICKING", "PACKED", null] } }, { projection: { orderNumber: 1 } }).limit(200).toArray())
        await alertOnce(orgId, `resage:${sid(so._id)}`, () => notifyQuality({ orgId, event: "quality.alerts", title: "Reserved stock is waiting on an old order", body: `${so.orderNumber} has held its stock for more than ${s.reservationAlertDays} days without dispatch. Dispatch or cancel it to free the stock.`, sourceId: sid(so._id), dedupeKey: `resage:${sid(so._id)}` }));
    }
    report.push({ orgId, expired });
  }
  return { orgs: report.length, report };
}

/** An order line that can't be promised (called from order confirmation): deduped per order. */
export async function alertCannotPromise({ orgId, order, shortfalls }) {
  await alertOnce(orgId, `promise:${sid(order._id)}`, () => notifyQuality({ orgId, event: "quality.alerts", title: "An order can't be promised", body: `${order.orderNumber}: ${shortfalls.slice(0, 3).join("; ")}`, sourceId: sid(order._id), dedupeKey: `promise:${sid(order._id)}` }));
}

/** Records a promise override (a backorder above ATP), ATP SOW 4.6: who, why, which lines. It never reserves restricted stock. */
export async function recordOverride({ orgId, actorEmail, order, reason, shortfalls }) {
  const c = await ccol(); const r = await c.insertOne({ orgId: oid(orgId), kind: QKINDS.override, salesOrderId: order._id, orderNumber: order.orderNumber, warehouseId: order.warehouseId, reason: clean(reason, 300), shortfalls: shortfalls.slice(0, 50), by: actorEmail, at: nowIso() });
  await audit({ orgId, actorEmail, recordType: "SALES_ORDER", recordId: order._id, action: "PROMISE_OVERRIDE_BACKORDER", metadata: { orderNumber: order.orderNumber, reason: clean(reason, 300), shortfalls: shortfalls.slice(0, 10), overrideId: sid(r.insertedId) } });
  return sid(r.insertedId);
}

// ---------------------------------------------------------------- reports (paginated, date-bounded, branch-scoped)
const REPORTS = ["summary", "inspections", "holds", "restricted", "suppliers", "blocked", "incoming", "branches", "history"];
export async function qualityReport({ orgId, membership, type = "summary", warehouseId = null, productId = null, supplierId = null, category = null, status = null, from = null, to = null, page = 1 }) {
  if (!REPORTS.includes(type)) return fail(`Report is one of ${REPORTS.join(", ")}.`);
  const allowed = memberLocations(membership);
  if (warehouseId && allowed && !allowed.includes(String(warehouseId))) return denyLocation();
  const { products, warehouses, stockMovements } = await getOrgCollections(); const o = oid(orgId); const c = await ccol();
  const per = 50; const pg = Math.max(1, Math.min(1000, Number(page) || 1));
  const toD = to ? String(to).slice(0, 10) : new Date().toISOString().slice(0, 10); const fromD = from ? String(from).slice(0, 10) : new Date(Date.parse(`${toD}T00:00:00Z`) - 90 * 86400000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromD) || !/^\d{4}-\d{2}-\d{2}$/.test(toD) || fromD > toD) return fail("Dates must be YYYY-MM-DD with from before to.");
  if ((Date.parse(toD) - Date.parse(fromD)) / 86400000 > 366) return fail("Choose a date range of at most one year.");
  const whs = (await warehouses.find({ orgId: o, ...(warehouseId ? { _id: oid(warehouseId) } : {}) }, { projection: { name: 1 } }).toArray()).filter((w) => !allowed || allowed.includes(sid(w._id)));
  const whIds = whs.map((w) => w._id); const whName = Object.fromEntries(whs.map((w) => [sid(w._id), w.name]));
  const pq = { orgId: o, deletedAt: null, ...(productId ? { _id: oid(productId) } : {}), ...(category ? { category } : {}) };
  const page_ = (rows) => ({ rows: rows.slice((pg - 1) * per, pg * per), page: pg, pages: Math.max(1, Math.ceil(rows.length / per)), total: rows.length });
  if (["summary", "restricted", "branches"].includes(type)) {
    const prods = await products.find(pq, { projection: { name: 1, sku: 1, avgCost: 1, costPrice: 1, category: 1, productType: 1 } }).limit(5000).toArray();
    const lb = await levelsBatch({ orgId, warehouseIds: whIds, productIds: prods.map((p) => p._id) });
    const pm = new Map(prods.map((p) => [sid(p._id), p]));
    const rows = [];
    for (const l of lb.levels.values()) { const p = pm.get(sid(l.productId)); if (!p) continue; const b = lb.get(l.productId, l.warehouseId); const cost = p.avgCost ?? p.costPrice ?? null;
      rows.push({ productId: sid(p._id), name: p.name, sku: p.sku || null, category: p.category || null, warehouseId: sid(l.warehouseId), warehouse: whName[sid(l.warehouseId)] || null, ...b, valueOnHand: cost === null ? null : r6(cost * b.onHand), valueRestricted: cost === null ? null : r6(cost * b.restricted), awaitingInspectionValue: cost === null ? null : r6(cost * (b.holds.INSPECTION + b.holds.RETURN_INSPECTION)) }); }
    if (type === "summary") return { type, ...page_(rows.filter((r) => !status || (status === "RESTRICTED" ? r.restricted > 0 : status === "AT_RISK" ? r.atRisk > 0 : (r.holds[status] || 0) > 0)).sort((a, z) => z.restricted - a.restricted || a.name.localeCompare(z.name))), note: "On hand includes restricted stock. Usable excludes it. ATP = usable − reserved. Figures are per location." };
    if (type === "restricted") return { type, ...page_(rows.filter((r) => r.holds.REJECTED + r.holds.DAMAGED + r.holds.QUARANTINED + r.holds.EXPIRED > 0).map((r) => ({ ...r, rejected: r.holds.REJECTED, damaged: r.holds.DAMAGED, quarantined: r.holds.QUARANTINED, expired: r.holds.EXPIRED }))) };
    const by = new Map(); for (const r of rows) { const t = by.get(r.warehouseId) || { warehouseId: r.warehouseId, warehouse: r.warehouse, onHand: 0, restricted: 0, usable: 0, reserved: 0, atp: 0, atRisk: 0, products: 0 }; for (const f of ["onHand", "restricted", "usable", "reserved", "atp", "atRisk"]) t[f] = r6(t[f] + r[f]); t.products++; by.set(r.warehouseId, t); }
    return { type, ...page_([...by.values()]), note: "Each branch's figures are its own; stock at one branch is not available at another until transferred." };
  }
  if (type === "inspections") {
    const q = { orgId: o, kind: QKINDS.inspection, warehouseId: { $in: whIds }, receivedAt: { $gte: `${fromD}T00:00:00.000Z`, $lte: `${toD}T23:59:59.999Z` }, ...(productId ? { productId: oid(productId) } : {}), ...(supplierId ? { supplierId: oid(supplierId) } : {}), ...(status ? { status } : {}) };
    const rows = await c.find(q).sort({ receivedAt: -1 }).limit(5000).toArray();
    const now = Date.now(); const open = rows.filter((x) => ["OPEN", "PARTIAL", "AWAITING_APPROVAL"].includes(x.status));
    return { type, ...page_(rows.map((x) => ({ ...inspectionView(x, { warehouses: whName }), ageHours: Math.round((now - Date.parse(x.receivedAt)) / 3600000) }))),
      workload: { open: open.length, unitsPending: r6(open.reduce((n, x) => n + x.pending, 0)), unitsAwaitingApproval: r6(open.reduce((n, x) => n + (x.pendingApproval || 0), 0)), valuePending: r6(open.reduce((n, x) => n + (Number(x.unitCost) || 0) * (x.pending + (x.pendingApproval || 0)), 0)) } };
  }
  if (type === "suppliers") {
    const rows = await c.aggregate([{ $match: { orgId: o, kind: QKINDS.inspection, supplierId: { $ne: null }, warehouseId: { $in: whIds }, receivedAt: { $gte: `${fromD}T00:00:00.000Z`, $lte: `${toD}T23:59:59.999Z` }, ...(supplierId ? { supplierId: oid(supplierId) } : {}) } },
      { $group: { _id: "$supplierId", supplier: { $first: "$supplierName" }, inspections: { $sum: 1 }, received: { $sum: "$quantity" }, accepted: { $sum: "$accepted" }, rejected: { $sum: "$rejected" }, damaged: { $sum: "$damaged" }, held: { $sum: "$held" } } }, { $sort: { rejected: -1 } }]).toArray();
    return { type, ...page_(rows.map((x) => ({ supplierId: sid(x._id), supplier: x.supplier, inspections: x.inspections, received: x.received, accepted: x.accepted, rejected: x.rejected, damaged: x.damaged, held: x.held, rejectRate: x.received ? Math.round(((x.rejected + x.damaged) / x.received) * 1000) / 10 : 0 }))), note: rows.length < 1 ? "No inspections from suppliers in this period." : "Trend over the chosen period; small samples are indicative only." };
  }
  if (type === "blocked") {
    const { salesOrders } = await getOrgCollections();
    const back = await salesOrders.find({ orgId: o, channel: { $ne: "POS" }, status: "BACKORDERED", warehouseId: { $in: whIds } }, { projection: { orderNumber: 1, lines: 1, warehouseId: 1, createdAt: 1 } }).limit(1000).toArray();
    const ov = new Map((await c.find({ orgId: o, kind: QKINDS.override, salesOrderId: { $in: back.map((b) => b._id) } }).toArray()).map((x) => [sid(x.salesOrderId), x]));
    const risk = (await ordersAtRisk({ orgId, membership, warehouseId })).atRisk;
    return { type, ...page_(back.map((b) => ({ kind: "BACKORDERED", orderId: sid(b._id), orderNumber: b.orderNumber, warehouse: whName[sid(b.warehouseId)] || null, short: (b.lines || []).map((l) => ({ name: l.description, missing: r6(l.quantity - (l.reservedQty || 0)) })).filter((x) => x.missing > 0), override: ov.get(sid(b._id)) ? { by: ov.get(sid(b._id)).by, reason: ov.get(sid(b._id)).reason } : null }))), atRisk: risk };
  }
  if (type === "incoming") {
    const { availability } = await import("./availability.js");
    const av = await availability({ orgId, warehouseId, membership, productIds: productId ? [productId] : null });
    if (av.error) return av;
    return { type, ...page_(av.rows.filter((r) => !r.kit && (r.incoming > 0 || r.inTransit > 0)).map((r) => ({ productId: r.productId, name: r.name, sku: r.sku, warehouse: r.warehouse, atp: r.atp, inTransit: r.inTransit, incoming: r.incoming, nextExpected: r.nextExpected, backordered: r.backordered, projected: r.projected }))), note: "Incoming and in-transit stock is expected supply, not stock on hand; it is never counted in ATP." };
  }
  // history: quality movements (explain when and why a quantity changed, who authorised it, which transaction caused it)
  const mq = { orgId: o, warehouseId: { $in: whIds }, createdAt: { $gte: `${fromD}T00:00:00.000Z`, $lte: `${toD}T23:59:59.999Z` }, $or: [{ type: "STATUS_CHANGE" }, { intoStatus: { $exists: true } }, { fromStatus: { $exists: true } }], ...(productId ? { productId: oid(productId) } : {}) };
  const total = await stockMovements.countDocuments(mq);
  const rows = await stockMovements.find(mq).sort({ createdAt: -1 }).skip((pg - 1) * per).limit(per).toArray();
  const reversed = new Set((await stockMovements.find({ orgId: o, reversesMovementId: { $in: rows.map((r) => r._id) } }, { projection: { reversesMovementId: 1 } }).toArray()).map((r) => sid(r.reversesMovementId)));
  return { type, rows: rows.map((m) => ({ id: sid(m._id), at: m.createdAt, by: m.actorEmail, type: m.type, productId: sid(m.productId), warehouse: whName[sid(m.warehouseId)] || null, quantity: m.type === "STATUS_CHANGE" ? m.quantity : Math.abs(m.delta), from: m.type === "STATUS_CHANGE" ? m.fromStatus : m.fromStatus || (m.delta < 0 ? "AVAILABLE" : "SUPPLIER/RETURN"), to: m.type === "STATUS_CHANGE" ? m.toStatus : m.intoStatus || (m.delta > 0 ? "AVAILABLE" : "OUT"), reason: m.reason || m.note || null, inspectionId: sid(m.inspectionId), reversesMovementId: sid(m.reversesMovementId), reversed: reversed.has(sid(m._id)), lots: m.lots || null, idempotencyKey: m.idempotencyKey || null, approvalRef: m.approvalRef || null })), page: pg, pages: Math.max(1, Math.ceil(total / per)), total };
}

/** Holds by age: replays each location's hold movements to find when each bucket last became non-empty. */
export async function holdsByAge({ orgId, membership, warehouseId = null }) {
  const { stockMovements, stockLevels, products, warehouses } = await getOrgCollections(); const o = oid(orgId); const allowed = memberLocations(membership);
  if (warehouseId && allowed && !allowed.includes(String(warehouseId))) return denyLocation();
  const wq = warehouseId ? { warehouseId: oid(warehouseId) } : allowed ? { warehouseId: { $in: allowed.map(oid) } } : {};
  const lv = await stockLevels.find({ orgId: o, held: { $gt: 0 }, ...wq }).limit(2000).toArray(); if (!lv.length) return { rows: [] };
  const mv = await stockMovements.find({ orgId: o, ...wq, productId: { $in: [...new Set(lv.map((l) => sid(l.productId)))].map(oid) }, $or: [{ type: "STATUS_CHANGE" }, { intoStatus: { $exists: true } }, { fromStatus: { $exists: true } }] }, { projection: { productId: 1, warehouseId: 1, type: 1, delta: 1, quantity: 1, fromStatus: 1, toStatus: 1, intoStatus: 1, createdAt: 1 } }).sort({ createdAt: 1 }).toArray();
  const since = new Map(); const bal = new Map();
  const add = (p, w, s, n, at) => { if (!s || s === "AVAILABLE") return; const k = `${p}:${w}:${s}`; const b = (bal.get(k) || 0) + n; if ((bal.get(k) || 0) <= 1e-9 && b > 1e-9) since.set(k, at); bal.set(k, b); };
  for (const m of mv) { if (m.type === "STATUS_CHANGE") { add(m.productId, m.warehouseId, m.fromStatus, -m.quantity, m.createdAt); add(m.productId, m.warehouseId, m.toStatus, m.quantity, m.createdAt); } else { add(m.productId, m.warehouseId, m.intoStatus, m.delta, m.createdAt); add(m.productId, m.warehouseId, m.fromStatus, m.delta, m.createdAt); } }
  const pn = new Map((await products.find({ orgId: o, _id: { $in: lv.map((l) => l.productId) } }, { projection: { name: 1, sku: 1 } }).toArray()).map((p) => [sid(p._id), p]));
  const wn = new Map((await warehouses.find({ orgId: o }, { projection: { name: 1 } }).toArray()).map((w) => [sid(w._id), w.name]));
  const rows = [];
  for (const l of lv) for (const s of QUALITY_STATUSES) { const q = l.holds?.[s] || 0; if (!(q > 0)) continue; const at = since.get(`${l.productId}:${l.warehouseId}:${s}`) || null;
    rows.push({ productId: sid(l.productId), name: pn.get(sid(l.productId))?.name || null, sku: pn.get(sid(l.productId))?.sku || null, warehouseId: sid(l.warehouseId), warehouse: wn.get(sid(l.warehouseId)) || null, status: s, quantity: q, since: at, ageDays: at ? Math.floor((Date.now() - Date.parse(at)) / 86400000) : null }); }
  return { rows: rows.sort((a, z) => (z.ageDays ?? -1) - (a.ageDays ?? -1)) };
}

/** Read-only reconciliation (ATP SOW 13): ledger vs balances, holds vs ledger, inspections received vs disposed, reservations
 *  vs orders, Inaya ATP vs the quantity last pushed to each connected channel. Repairs only through reconcileStockLevels(repair). */
export async function qualityReconcile({ orgId, membership }) {
  if (!canManageQuality(membership)) return fail("Only a quality manager (or the owner/admin) can run reconciliation.", 403, "QUALITY_ROLE");
  const base = await reconcileStockLevels({ orgId, repair: false });
  const c = await ccol(); const o = oid(orgId); const { stockMovements } = await getOrgCollections();
  const inspectionIssues = [];
  for (const x of await c.find({ orgId: o, kind: QKINDS.inspection }).limit(5000).toArray()) {
    const sum = r6(x.pending + (x.pendingApproval || 0) + (x.accepted || 0) + (x.rejected || 0) + (x.held || 0) + (x.damaged || 0) + (x.quarantined || 0));
    if (Math.abs(sum - x.quantity) > 1e-6) inspectionIssues.push({ inspection: x.number, received: x.quantity, accounted: sum });
    const out = await stockMovements.aggregate([{ $match: { orgId: o, inspectionId: x._id, type: "STATUS_CHANGE", fromStatus: x.holdStatus } }, { $group: { _id: null, n: { $sum: "$quantity" } } }]).toArray();
    const back = await stockMovements.aggregate([{ $match: { orgId: o, inspectionId: x._id, type: "STATUS_CHANGE", toStatus: x.holdStatus } }, { $group: { _id: null, n: { $sum: "$quantity" } } }]).toArray();
    const moved = r6((out[0]?.n || 0) - (back[0]?.n || 0));
    const expectMoved = r6(x.holdStatus === "AVAILABLE" ? (x.rejected || 0) + (x.held || 0) + (x.damaged || 0) + (x.quarantined || 0) : (x.accepted || 0) + (x.rejected || 0) + (x.held || 0) + (x.damaged || 0) + (x.quarantined || 0));
    if (Math.abs(moved - expectMoved) > 1e-6) inspectionIssues.push({ inspection: x.number, decidedOnRecord: expectMoved, movedInLedger: moved });
  }
  const channelIssues = [];
  try {
    for (const ch of await c.find({ orgId: o, kind: "o_channel", status: { $ne: "DISCONNECTED" } }).limit(50).toArray()) {
      const maps = await c.find({ orgId: o, kind: "o_channel_map", channelId: ch._id, lastPushedQty: { $exists: true } }).limit(2000).toArray(); if (!maps.length || !ch.warehouseId) continue;
      const lb = await levelsBatch({ orgId, warehouseIds: [ch.warehouseId], productIds: maps.map((m) => m.productId).filter(Boolean) });
      for (const m of maps) { if (!m.productId) continue; const want = Math.max(0, Math.floor(lb.get(m.productId, ch.warehouseId).atp - (ch.stockBuffer || 0))); if (want !== m.lastPushedQty) channelIssues.push({ channel: ch.name || ch.platform, productId: sid(m.productId), inaya: want, lastPushed: m.lastPushedQty, lastPushedAt: m.lastPushedAt || null }); }
    }
  } catch (e) { channelIssues.push({ error: "Channel comparison unavailable: " + (e?.message || "error") }); }
  return { ...base, inspectionIssues, channelIssues, readOnly: true, repairNote: "Differences are corrected only by approved compensating movements, or by rebuilding cached balances from the ledger (Stock reconciliation → Repair), which is audited." };
}

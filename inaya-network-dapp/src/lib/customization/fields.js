// src/lib/customization/fields.js
//
// Customization Studio SOW (Dec 2026), phase D: typed custom fields on customers, suppliers, products, employees and orders.
//
// Storage (no new collection):
//   org_branding.fields = { version, entities: { <entity>: [definition] }, updatedAt, updatedBy }
//   <record>.customFields = { <key>: value }   on the existing crm_contacts / suppliers / products / employees / sales_orders rows
// Definitions live OUTSIDE the versioned brand configuration on purpose: rolling back or resetting the look of the workspace
// must never hide or orphan business data.
//
// Safety rules (SOW §5):
//   - Keys are permanent. A field can be renamed or archived, never deleted, and its type can never change, so existing
//     values are never silently discarded or reinterpreted. Select options can be added or relabelled, never removed.
//   - Archived fields keep their values: they still export and still show (read-only) on the record.
//   - Values are data, never code: plain text, finite numbers, ISO dates, booleans, a known option, or a reference to a
//     record of the SAME company that exists (checked on the server).
//   - Field-level permission: visibility "managers" fields are invisible to, and cannot be written by, other members.
//   - These fields are extra information only: they never feed tax, ledger, stock or payroll calculations.

import { getOrgCollections, toObjectId } from "../orgs.js";
import { canManageOrg, canAccessDepartment, canManageHR } from "../orgGates.js";
import { logOrgActivity } from "../org-activity-log.js";
import { ObjectId } from "mongodb";

export class FieldsError extends Error { constructor(status, message, code = null) { super(message); this.status = status; this.code = code; } }
const fail = (status, message, code) => { throw new FieldsError(status, message, code); };
const nowIso = () => new Date().toISOString();
const plain = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const OID = /^[a-f0-9]{24}$/i;

/** entity -> the existing collection (key in getOrgCollections) its records live in. */
export const ENTITIES = {
  customer: { collection: "crmContacts", nameField: "name" },
  supplier: { collection: "suppliers", nameField: "name" },
  product: { collection: "products", nameField: "name" },
  employee: { collection: "employees", nameField: "fullName" },
  order: { collection: "salesOrders", nameField: "orderNumber" },
};
export const TYPES = ["text", "number", "date", "boolean", "select", "ref"];
export const REF_TARGETS = ["customer", "supplier", "product", "employee"];
export const LIMITS = { activePerEntity: 40, totalPerEntity: 60, options: 50, label: 40, help: 160, text: 500 };

// --------------------------------------------------------------------------------------------- definitions (pure)
const slug = (label) => plain(label, 40).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "field";

/**
 * Validates a whole list of definitions for one entity against the list currently saved. Returns the clean list.
 * Throws FieldsError(400) when a change would lose or reinterpret data.
 */
export function validateDefinitions(entity, input, previous = []) {
  if (!ENTITIES[entity]) fail(400, "Unknown record type.");
  if (!Array.isArray(input)) fail(400, "fields must be a list.");
  if (input.length > LIMITS.totalPerEntity) fail(400, `A record type can have up to ${LIMITS.totalPerEntity} fields, archived ones included.`);
  const prev = new Map(previous.map((f) => [f.key, f]));
  const out = []; const keys = new Set();
  input.forEach((raw, i) => {
    if (!raw || typeof raw !== "object") fail(400, "Each field must be an object.");
    const label = plain(raw.label, LIMITS.label);
    if (!label) fail(400, "Every field needs a name.");
    let key = raw.key ? String(raw.key) : null;
    if (key && !prev.has(key)) fail(400, `Unknown field "${plain(key, 40)}". New fields get their key from their name.`);
    if (!key) { const base = `f_${slug(label)}`; key = base; let n = 2; while (keys.has(key) || prev.has(key)) key = `${base}_${n++}`; }
    if (keys.has(key)) fail(400, `"${label}" is listed twice.`);
    keys.add(key);
    const old = prev.get(key);
    const type = old ? old.type : raw.type;
    if (!TYPES.includes(type)) fail(400, `"${label}": type must be one of ${TYPES.join(", ")}.`);
    if (old && raw.type && raw.type !== old.type) fail(400, `"${label}" already holds ${old.type} values; its type cannot change. Archive it and add a new field instead.`, "TYPE_LOCKED");
    const f = { key, label, type, required: raw.required === true, help: plain(raw.help, LIMITS.help) || null, visibility: raw.visibility === "managers" ? "managers" : "all", searchable: raw.searchable === true && ["text", "select", "number"].includes(type), archived: raw.archived === true, order: i, createdAt: old?.createdAt || nowIso() };
    if (type === "select") {
      const opts = Array.isArray(raw.options) ? raw.options : [];
      if (opts.length > LIMITS.options) fail(400, `"${label}" can have up to ${LIMITS.options} choices.`);
      const seen = new Set(); const labelsSeen = new Set(); const clean = [];
      for (const o of opts) {
        const ol = plain(typeof o === "string" ? o : o?.label, LIMITS.label); if (!ol || labelsSeen.has(ol.toLowerCase())) continue; labelsSeen.add(ol.toLowerCase());
        let value = typeof o === "object" && o?.value ? String(o.value) : null;
        const oldValues = new Set((old?.options || []).map((x) => x.value));
        if (value && !oldValues.has(value)) value = null;
        if (!value) { const b = slug(ol); value = b; let n = 2; while (seen.has(value) || oldValues.has(value)) value = `${b}_${n++}`; }
        if (seen.has(value)) continue; seen.add(value); clean.push({ value, label: ol });
      }
      for (const o of old?.options || []) if (!seen.has(o.value)) fail(400, `"${label}": the choice "${o.label}" is already used and cannot be removed. Rename it instead.`, "OPTION_LOCKED");
      if (!clean.length) fail(400, `"${label}" needs at least one choice.`);
      f.options = clean;
    }
    if (type === "ref") {
      const target = old ? old.refEntity : raw.refEntity;
      if (!REF_TARGETS.includes(target)) fail(400, `"${label}": choose what it links to (${REF_TARGETS.join(", ")}).`);
      f.refEntity = target;
    }
    if (raw.defaultValue != null && raw.defaultValue !== "" && type !== "ref") f.defaultValue = coerce(f, raw.defaultValue);
    out.push(f);
  });
  for (const k of prev.keys()) if (!keys.has(k)) fail(400, `"${prev.get(k).label}" may already hold values, so it cannot be deleted. Archive it instead.`, "FIELD_LOCKED");
  if (out.filter((f) => !f.archived).length > LIMITS.activePerEntity) fail(400, `A record type can have up to ${LIMITS.activePerEntity} active fields.`);
  return out;
}

/** One value -> its stored form, or FieldsError(400). `null` means "cleared". References are checked separately. */
export function coerce(def, v) {
  if (v === null || v === undefined || v === "") return null;
  switch (def.type) {
    case "text": { const s = plain(v, LIMITS.text); return s || null; }
    case "number": { const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, "")); if (!Number.isFinite(n) || Math.abs(n) > 1e15) fail(400, `${def.label} must be a number.`); return n; }
    case "date": { const s = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) fail(400, `${def.label} must be a date (YYYY-MM-DD).`); return s; }
    case "boolean": if (v === true || v === "true") return true; if (v === false || v === "false") return false; return fail(400, `${def.label} must be yes or no.`);
    case "select": { const s = String(v); if (!(def.options || []).some((o) => o.value === s)) fail(400, `${def.label}: choose one of the listed options.`); return s; }
    case "ref": { const s = String(v); if (!OID.test(s)) fail(400, `${def.label}: choose a record from the list.`); return s; }
    default: return fail(400, "Unknown field type.");
  }
}

/** Visible definitions for a member (managers-only fields are removed for everyone else). */
export const visibleDefs = (defs, isManager) => (defs || []).filter((f) => isManager || f.visibility !== "managers");

// --------------------------------------------------------------------------------------------- storage
async function cols() { const c = await getOrgCollections(); return { c, b: c.db.collection("org_branding") }; }
async function loadDefs(orgId) { const { b } = await cols(); return (await b.findOne({ orgId: toObjectId(orgId) }, { projection: { fields: 1 } }))?.fields || { version: 0, entities: {} }; }
const audit = (orgId, actorEmail, action, recordId, metadata) => logOrgActivity({ orgId: String(orgId), recordType: "CUSTOMIZATION", recordId: recordId || new ObjectId(), actorEmail, action, previousState: null, newState: null, metadata }).catch(() => {});
const managerFor = (entity, membership) => (entity === "employee" ? canManageHR(membership) : canManageOrg(membership));

/** Definitions for every entity (or one), as this member may see them. */
export async function getDefinitions({ orgId, membership, entity = null }) {
  if (!membership) fail(403, "Not a member of this company.");
  if (entity && !ENTITIES[entity]) fail(400, "Unknown record type.");
  const s = await loadDefs(orgId);
  const entities = {};
  for (const e of entity ? [entity] : Object.keys(ENTITIES)) entities[e] = visibleDefs(s.entities?.[e], managerFor(e, membership));
  return { version: s.version || 0, entities, types: TYPES, limits: LIMITS, canDefine: canManageOrg(membership) };
}

/** Owner/admin: replaces one entity's definitions. `version` guards against two people editing at once. */
export async function saveDefinitions({ orgId, membership, actorEmail, entity, fields, version }) {
  if (!canManageOrg(membership)) fail(403, "Only an owner or admin can change custom fields.");
  const s = await loadDefs(orgId);
  if ((Number(version) || 0) !== (s.version || 0)) fail(409, "Someone else changed the fields since you opened them. Reload to see their changes.", "CONFLICT");
  const clean = validateDefinitions(entity, fields, s.entities?.[entity] || []);
  const { b } = await cols(); const oid = toObjectId(orgId);
  const filter = s.version ? { orgId: oid, "fields.version": s.version } : { orgId: oid, $or: [{ fields: { $exists: false } }, { "fields.version": 0 }] };
  let r;
  try { r = await b.updateOne(filter, { $set: { [`fields.entities.${entity}`]: clean, "fields.version": (s.version || 0) + 1, "fields.updatedAt": nowIso(), "fields.updatedBy": actorEmail }, $setOnInsert: { orgId: oid } }, { upsert: !s.version }); }
  catch (e) { if (e?.code === 11000) fail(409, "Someone else changed the fields since you opened them. Reload to see their changes.", "CONFLICT"); throw e; }
  if (!r.matchedCount && !r.upsertedCount) fail(409, "Someone else changed the fields since you opened them. Reload to see their changes.", "CONFLICT");
  const before = new Map((s.entities?.[entity] || []).map((f) => [f.key, f]));
  await audit(orgId, actorEmail, "CUSTOMIZATION_FIELDS_SAVED", null, { entity, version: (s.version || 0) + 1, added: clean.filter((f) => !before.has(f.key)).map((f) => f.key), archived: clean.filter((f) => f.archived && !before.get(f.key)?.archived).map((f) => f.key) });
  return { version: (s.version || 0) + 1, fields: clean };
}

/** Loads one record of the company and checks this member may read (and, with write, change) it. */
async function recordFor({ orgId, membership, entity, recordId, write = false }) {
  if (!membership) fail(403, "Not a member of this company.");
  const meta = ENTITIES[entity]; if (!meta) fail(400, "Unknown record type.");
  if (!OID.test(String(recordId || ""))) fail(400, "recordId is required.");
  const { c } = await cols();
  const row = await c[meta.collection].findOne({ _id: toObjectId(recordId), orgId: toObjectId(orgId) }, { projection: { departmentId: 1, memberEmail: 1, customFields: 1, deletedAt: 1 } });
  if (!row) fail(404, "Record not found.");
  if (entity === "employee") {
    const own = row.memberEmail && membership.email && String(row.memberEmail).toLowerCase() === String(membership.email).toLowerCase();
    if (!canManageHR(membership) && (write || !own)) fail(403, "Only HR managers can see or change these fields.");
  } else if (row.departmentId && !canAccessDepartment(membership, row.departmentId)) fail(403, "You do not have access to this record.");
  if (write && row.deletedAt) fail(409, "This record was deleted.");
  return { row, coll: c[meta.collection], c };
}

/** A record's custom values, with the definitions this member may see. Archived fields with a value are included, read-only. */
export async function getValues({ orgId, membership, entity, recordId }) {
  const { row } = await recordFor({ orgId, membership, entity, recordId });
  const s = await loadDefs(orgId);
  const defs = visibleDefs(s.entities?.[entity], managerFor(entity, membership)).filter((f) => !f.archived || row.customFields?.[f.key] != null);
  const values = {}; for (const f of defs) if (row.customFields?.[f.key] != null) values[f.key] = row.customFields[f.key];
  return { fields: defs, values, labels: await refLabels(orgId, defs, values), version: s.version || 0 };
}

async function refLabels(orgId, defs, values) {
  const { c } = await cols(); const out = {};
  for (const f of defs) {
    if (f.type !== "ref" || !values[f.key]) continue;
    const meta = ENTITIES[f.refEntity];
    const r = await c[meta.collection].findOne({ _id: toObjectId(values[f.key]), orgId: toObjectId(orgId) }, { projection: { [meta.nameField]: 1 } });
    out[f.key] = r ? String(r[meta.nameField] || "") : null;
  }
  return out;
}

/**
 * Sets some of a record's custom values. Unknown, archived or (for non-managers) managers-only fields are refused;
 * required fields cannot be cleared; references must point at an existing record of the same company.
 * Values not named are left as they are.
 */
export async function setValues({ orgId, membership, actorEmail, entity, recordId, values }) {
  if (!values || typeof values !== "object" || Array.isArray(values)) fail(400, "values must be an object.");
  const { row, coll, c } = await recordFor({ orgId, membership, entity, recordId, write: true });
  const s = await loadDefs(orgId);
  const all = new Map((s.entities?.[entity] || []).map((f) => [f.key, f]));
  const isManager = managerFor(entity, membership);
  const set = {}; const unset = {}; const changed = [];
  for (const [k, v] of Object.entries(values)) {
    const def = all.get(k);
    if (!def || (!isManager && def.visibility === "managers")) fail(400, `Unknown field "${plain(k, 40)}".`);
    if (def.archived) fail(400, `${def.label} is archived and can no longer be changed.`);
    const clean = coerce(def, v);
    if (clean === null) {
      if (def.required) fail(400, `${def.label} is required.`);
      if (row.customFields?.[k] != null) { unset[`customFields.${k}`] = ""; changed.push(k); }
      continue;
    }
    if (def.type === "ref") {
      if (def.refEntity === entity && clean === String(row._id)) fail(400, `${def.label} cannot point at the record itself.`);
      const meta = ENTITIES[def.refEntity];
      const target = await c[meta.collection].findOne({ _id: toObjectId(clean), orgId: toObjectId(orgId) }, { projection: { _id: 1 } });
      if (!target) fail(400, `${def.label}: that record was not found in this company.`);
    }
    if (row.customFields?.[k] !== clean) { set[`customFields.${k}`] = clean; changed.push(k); }
  }
  for (const def of all.values()) if (def.required && !def.archived && row.customFields?.[def.key] == null && !(def.key in set) && (isManager || def.visibility !== "managers")) fail(400, `${def.label} is required.`);
  if (!changed.length) return { ok: true, changed: [] };
  const update = { $set: { ...set, updatedAt: new Date() } }; if (Object.keys(unset).length) update.$unset = unset;
  await coll.updateOne({ _id: row._id, orgId: toObjectId(orgId) }, update);
  await audit(orgId, actorEmail, "CUSTOMIZATION_FIELD_VALUES_SET", row._id, { entity, keys: changed }); // keys only: values can be personal data
  return { ok: true, changed };
}

/** Record ids (max 200) whose searchable custom fields match `q`. Respects department access the same way the lists do. */
export async function searchValues({ orgId, membership, entity, q }) {
  if (!membership) fail(403, "Not a member of this company.");
  const meta = ENTITIES[entity]; if (!meta) fail(400, "Unknown record type.");
  const term = plain(q, 80); if (term.length < 2) return { ids: [] };
  const s = await loadDefs(orgId);
  const defs = visibleDefs(s.entities?.[entity], managerFor(entity, membership)).filter((f) => f.searchable);
  if (!defs.length) return { ids: [] };
  const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const or = [];
  for (const f of defs) {
    if (f.type === "text") or.push({ [`customFields.${f.key}`]: rx });
    if (f.type === "select") { const hits = f.options.filter((o) => rx.test(o.label)).map((o) => o.value); if (hits.length) or.push({ [`customFields.${f.key}`]: { $in: hits } }); }
    if (f.type === "number" && Number.isFinite(Number(term))) or.push({ [`customFields.${f.key}`]: Number(term) });
  }
  if (!or.length) return { ids: [] };
  const filter = { orgId: toObjectId(orgId), deletedAt: { $in: [null, undefined] }, $or: or };
  if (entity === "employee" && !canManageHR(membership)) return { ids: [] };
  if (entity !== "employee" && !canManageOrg(membership)) filter.departmentId = { $in: (membership.departmentIds || []).map((d) => toObjectId(String(d))) };
  const { c } = await cols();
  const rows = await c[meta.collection].find(filter, { projection: { _id: 1 } }).limit(200).toArray();
  return { ids: rows.map((r) => String(r._id)) };
}

/** CSV-safe cell: quotes, and a leading ' on anything a spreadsheet would run as a formula (SOW §7). */
export function csvCell(v) {
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Owner/admin (HR manager for employees): every record's custom values for one entity, archived fields included, as CSV. */
export async function exportValues({ orgId, membership, entity }) {
  const meta = ENTITIES[entity]; if (!meta) fail(400, "Unknown record type.");
  if (!managerFor(entity, membership)) fail(403, "Only an owner or admin can export custom fields.");
  const s = await loadDefs(orgId); const defs = s.entities?.[entity] || [];
  const { c } = await cols();
  const rows = await c[meta.collection].find({ orgId: toObjectId(orgId), customFields: { $exists: true } }, { projection: { [meta.nameField]: 1, customFields: 1 } }).limit(50_000).toArray();
  const head = ["id", meta.nameField, ...defs.map((f) => `${f.label}${f.archived ? " (archived)" : ""}`)];
  const lines = [head.map(csvCell).join(",")];
  for (const r of rows) lines.push([String(r._id), r[meta.nameField] || "", ...defs.map((f) => { const v = r.customFields?.[f.key]; return f.type === "select" ? (f.options.find((o) => o.value === v)?.label ?? v) : v; })].map(csvCell).join(","));
  return { csv: lines.join("\r\n"), rows: rows.length };
}

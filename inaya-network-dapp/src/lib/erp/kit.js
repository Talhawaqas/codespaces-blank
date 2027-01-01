// src/lib/erp/kit.js -- ERP completion SOW, Phase 0: the shared engine behind every record in defs.js. One place checks who
// may do what, reads and checks values, keeps states honest and writes the audit log; the modules next to it only add what is
// special about a budget, a quote request or a trip.
//
// Storage: the existing `calendar_records` collection, kinds `x_<type>` (production is at its collection limit). Values a
// person typed live in `v`, what the server worked out in `s`, secrets encrypted in `sec`. Every query carries orgId + kind.
//
// Safety: a change of state is claimed first ({ status, lock }), so a double press or two people at once can never do the same
// thing twice; what reaches money or stock also carries its own operation id.
import { OWN_DEPARTMENTS } from "../systemDepartments.js";
import { createHash, randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections, canManageOrg, canAccessDepartment } from "../orgs.js";
import { canAccessFinance, canManageFinance, canPrepareFinance, canAccessHR, canManageHR, canAccessCompliance, canManageCompliance } from "../orgGates.js";
import { finishLater } from "../finishLater.js";
import { ccol, oid, sid, fail, nowIso, audit as baseAudit, nextNumber } from "../commerce/store.js";
import { memberLocations } from "../workforce/scope.js";
import { isSupportedCurrency } from "../currency.js";
import { TYPES, AREAS, isErpType } from "./defs.js";

export { ccol, oid, sid, fail, nowIso, getOrgCollections, ObjectId, canManageOrg, canAccessDepartment, canAccessFinance, canManageFinance };
export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const today = (now = new Date()) => now.toISOString().slice(0, 10);
export const kindOf = (type) => `x_${type}`;
export const addDays = (d, n) => new Date(Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const addMonths = (d, n) => { const [y, m, day] = String(d).slice(0, 10).split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return `${t.toISOString().slice(0, 8)}${String(Math.min(day, last)).padStart(2, "0")}`; };
export const daysBetween = (a, b) => Math.round((Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86400000);
export const monthOf = (d) => String(d).slice(0, 7);
export const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
export const months = (from, to) => { const out = []; let m = monthOf(from); const end = monthOf(to); while (m <= end && out.length < 1200) { out.push(m); m = monthOf(addMonths(`${m}-01`, 1)); } return out; };
export const opKey = (...parts) => createHash("sha256").update(parts.map(String).join("|")).digest("hex");
export const fixedId = (...parts) => new ObjectId(opKey(...parts).slice(0, 24));
export const newToken = () => randomBytes(24).toString("base64url");
export const hash = (t) => createHash("sha256").update(String(t)).digest("hex");

/** Hooks each module registers: H.<type> = { check(ctx, v, prev, doc), created(ctx, doc), view(ctx, docs), a: { action(ctx, doc, input) } }. */
export const H = {};
export const REPORTS = Object.fromEntries(Object.keys(AREAS).map((a) => [a, {}]));
export const DO = Object.fromEntries(Object.keys(AREAS).map((a) => [a, {}]));

// ---------------------------------------------------------------------------------------------------- who may do what
const inDept = (m) => canManageOrg(m) || (m?.departmentIds || []).length > 0 || (m?.managedDepartmentIds || []).length > 0;
const leads = (m) => canManageOrg(m) || (m?.managedDepartmentIds || []).length > 0;
const OPS = { view: inDept, edit: inDept, approve: leads };
const LEVELS = {
  finance: { view: canAccessFinance, edit: canPrepareFinance, approve: canManageFinance },
  people: { view: canAccessHR, edit: canAccessHR, approve: canManageHR },
  privacy: { view: canAccessCompliance, edit: canAccessCompliance, approve: canManageCompliance },
  reports: { view: (m) => !!m, edit: (m) => !!m, approve: leads },
  quality: { ...OPS, approve: (m) => leads(m) || m?.qualityRole === "manager" },
  sourcing: { view: (m) => inDept(m) || canAccessFinance(m), edit: inDept, approve: leads },
  logistics: OPS, make: OPS, projects: OPS, service: OPS, assets: OPS,
};
export function can(m, area, level = "view") { if (!m) return false; if (level === "self") return true; return !!LEVELS[area]?.[level]?.(m); }
export const levelsFor = (m, area) => ({ view: can(m, area, "view"), edit: can(m, area, "edit"), approve: can(m, area, "approve") });
export const need = (ctx, area, level = "view") => (can(ctx.membership, area, level) ? null : fail(level === "approve" ? "Only a manager can do this." : "Your role doesn't include this. Ask an owner or admin.", 403, "ROLE"));
const mail = (ctx) => String(ctx.actorEmail || "").toLowerCase();
const isMine = (ctx, d, doc) => (d.own === "createdBy" ? doc.createdBy === mail(ctx) : d.own && String(doc.v?.[d.own] || "").toLowerCase() === mail(ctx)) || (d.also && String(doc.v?.[d.also] || "").toLowerCase() === mail(ctx)) || (d.ownOrShared && doc.v?.shared === true);
/** Records of one department or branch stay with the people who work there. */
function inScope(ctx, doc) {
  const m = ctx.membership; if (canManageOrg(m) || ctx.system) return true;
  const area = TYPES[doc.type]?.area; const dep = doc.v?.departmentId;
  if (dep && !canAccessDepartment(m, dep) && !(m.managedDepartmentIds || []).some((x) => String(x) === String(dep)) && !(area === "people" && canAccessHR(m)) && !(area === "finance" && canAccessFinance(m)) && !(area === "sourcing" && canAccessFinance(m))) return false;
  const loc = memberLocations(m); const at = doc.v?.warehouseId || doc.v?.locationId; return !loc || !at || loc.includes(String(at));
}
function maySee(ctx, d, doc) { if (d.self && !d.ownOrShared && !d.own) return inDept(ctx.membership) && inScope(ctx, doc); if (isMine(ctx, d, doc)) return true; if (d.ownOrShared) return canManageOrg(ctx.membership); return can(ctx.membership, d.area, d.own && d.area === "projects" ? "approve" : "view") && inScope(ctx, doc); }

// ---------------------------------------------------------------------------------------------------- values
const NEG = new Set(["adjustment", "lat", "lng", "startLat", "startLng", "low", "high", "target", "limitLow", "limitHigh", "value", "error", "ownerShare"]);
const text = (x, max) => String(x).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (s) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s && s >= "1950-01-01" && s <= "2100-12-31";
const bad = (f, why) => fail(`${f.l}: ${why}`, 400, "BAD_VALUE");
function one(f, raw, refs) {
  if (raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length)) { if (f.d !== undefined && ["sel", "cur", "int", "num", "money", "pct"].includes(f.t)) return { value: f.d }; /* an emptied box goes back to its starting value */ if (f.req) return bad(f, "please fill this in."); return { value: f.t === "lines" || f.t === "refs" ? [] : f.t === "bool" ? false : null }; }
  switch (f.t) {
    case "text": case "tel": { if (typeof raw === "object") return bad(f, "that isn't text."); const s = text(raw, 300); return f.req && !s ? bad(f, "please fill this in.") : { value: s || null }; }
    case "long": { if (typeof raw === "object") return bad(f, "that isn't text."); return { value: text(raw, 20000) || null }; }
    case "secret": { if (typeof raw !== "string" || raw.length > 4000) return bad(f, "that is too long."); return { value: raw.trim() }; }
    case "int": case "num": case "money": case "pct": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw.replace(/,/g, "")) : NaN;
      if (!Number.isFinite(n) || Math.abs(n) > 1e12) return bad(f, "this must be a number."); if (n < 0 && !NEG.has(f.k)) return bad(f, "this can't be below zero.");
      if (f.t === "int" && !Number.isInteger(n)) return bad(f, "this must be a whole number."); if (f.t === "pct" && n > 1000) return bad(f, "that percentage is too high.");
      if (/lat$/i.test(f.k) && Math.abs(n) > 90) return bad(f, "a latitude is between -90 and 90."); if (/lng$/i.test(f.k) && Math.abs(n) > 180) return bad(f, "a longitude is between -180 and 180.");
      return { value: f.t === "money" ? r2(n) : n };
    }
    case "bool": return { value: raw === true || raw === "true" || raw === "on" || raw === 1 };
    case "date": return isDate(String(raw).slice(0, 10)) ? { value: String(raw).slice(0, 10) } : bad(f, "that date isn't valid.");
    case "month": return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(raw)) ? { value: String(raw) } : bad(f, "that month isn't valid.");
    case "datetime": { const t = Date.parse(String(raw)); return Number.isNaN(t) ? bad(f, "that time isn't valid.") : { value: new Date(t).toISOString() }; }
    case "email": { const s = text(raw, 254).toLowerCase(); return /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(s) ? { value: s } : bad(f, "that email address isn't valid."); }
    case "url": { try { const u = new URL(String(raw).trim()); if (!/^https?:$/.test(u.protocol)) throw 0; return { value: u.toString().slice(0, 1000) }; } catch { return bad(f, "that link isn't valid. It starts with https://"); } }
    case "cur": { const s = text(raw, 5).toUpperCase(); return isSupportedCurrency(s) ? { value: s } : bad(f, `"${s}" isn't a supported currency.`); }
    case "sel": return f.o.some(([v]) => v === raw) ? { value: raw } : bad(f, "choose one from the list.");
    case "ref": { const id = String(raw); if (id.length > 254) return bad(f, "that wasn't found."); refs.push([f, f.to, id]); return { value: f.to === "member" ? id.toLowerCase() : id }; }
    case "refs": { const ids = [...new Set((Array.isArray(raw) ? raw : String(raw).split(",")).map((x) => String(x).trim()).filter(Boolean))]; if (ids.length > 200) return bad(f, "that is too many."); if (f.req && !ids.length) return bad(f, "choose at least one."); for (const id of ids) refs.push([f, f.to, id]); return { value: f.to === "member" ? ids.map((x) => x.toLowerCase()) : ids }; }
    case "json": { if (typeof raw !== "object" || Array.isArray(raw)) return bad(f, "that isn't readable."); return JSON.stringify(raw).length > 20000 ? bad(f, "that is too large.") : { value: JSON.parse(JSON.stringify(raw)) }; }
    case "lines": {
      if (!Array.isArray(raw)) return bad(f, "that isn't a list."); if (raw.length > 500) return bad(f, "at most 500 lines."); const out = [];
      for (const [i, row] of raw.entries()) { if (!row || typeof row !== "object" || Array.isArray(row)) return bad(f, `line ${i + 1} isn't readable.`); const r = values(f.of, row, refs); if (r.error) return fail(`${f.l}, line ${i + 1}. ${r.error}`, 400, "BAD_VALUE"); out.push(r.v); }
      return { value: out };
    }
    default: return bad(f, "that can't be saved.");
  }
}
function values(fields, input, refs, prev = null) {
  const v = {}; for (const f of fields) { let raw = input[f.k]; if (raw === undefined && prev) { v[f.k] = prev[f.k] ?? null; continue; } if (raw === undefined && f.d !== undefined) raw = f.d; const r = one(f, raw, refs); if (r.error) return r; v[f.k] = r.value; } return { v };
}

// ---------------------------------------------------------------------------------------------------- links to other records
const REF = {
  __proto__: null,
  product: { col: "products", q: { deletedAt: null }, p: { name: 1, sku: 1 }, l: (d) => `${d.name}${d.sku ? ` (${d.sku})` : ""}`, s: ["name", "sku", "barcode"] },
  supplier: { col: "suppliers", q: { deletedAt: null }, p: { name: 1 }, l: (d) => d.name, s: ["name"] },
  contact: { col: "crmContacts", q: { deletedAt: null }, p: { name: 1, company: 1 }, l: (d) => (d.company && d.company !== d.name ? `${d.name} (${d.company})` : d.name), s: ["name", "company", "email"] },
  warehouse: { col: "warehouses", q: {}, p: { name: 1 }, l: (d) => d.name, s: ["name"] },
  department: { col: "departments", q: OWN_DEPARTMENTS, p: { name: 1 }, l: (d) => d.name, s: ["name"] },
  project: { col: "projects", q: { name: { $not: /^generated-documents-[0-9a-f]{24}$/ } }, p: { name: 1 }, l: (d) => d.name, s: ["name"] },
  task: { col: "tasks", q: { deletedAt: null }, p: { title: 1 }, l: (d) => d.title, s: ["title"] },
  employee: { col: "employees", q: { deletedAt: null }, p: { fullName: 1 }, l: (d) => d.fullName, s: ["fullName"], ok: (m) => canAccessHR(m) },
  invoice: { col: "invoices", q: { deletedAt: null }, p: { invoiceNumber: 1, total: 1, currency: 1 }, l: (d) => `${d.invoiceNumber} (${d.currency} ${d.total})`, s: ["invoiceNumber"], ok: (m) => canAccessFinance(m) },
  expense: { col: "expenses", q: { deletedAt: null }, p: { vendor: 1, amount: 1, currency: 1 }, l: (d) => `${d.vendor} (${d.currency} ${d.amount})`, s: ["vendor", "category"], ok: (m) => canAccessFinance(m) },
  salesOrder: { col: "salesOrders", q: { deletedAt: null, channel: { $ne: "POS" } }, p: { orderNumber: 1, status: 1 }, l: (d) => d.orderNumber, s: ["orderNumber"] },
  purchaseOrder: { col: "purchaseOrders", q: { deletedAt: null }, p: { poNumber: 1, status: 1, createdAt: 1 }, l: (d) => d.poNumber || `PO ${String(d._id).slice(-6).toUpperCase()}`, s: ["poNumber"] },
  bankSource: { col: "bk_sources", q: { type: "BANK_ACCOUNT", status: "ACTIVE" }, p: { name: 1, currency: 1 }, l: (d) => `${d.name}${d.currency ? ` (${d.currency})` : ""}`, s: ["name"], ok: (m) => canAccessFinance(m) },
  document: { col: "orgDocuments", q: {}, p: { filename: 1, name: 1, title: 1 }, l: (d) => d.title || d.filename || d.name || "Document", s: ["filename", "name", "title"] },
};
const DEPT_KINDS = new Set(["product", "warehouse", "department", "project", "task", "invoice", "expense", "salesOrder", "purchaseOrder", "document"]);
const seesDept = (m, d, kind) => { const dep = kind === "department" ? d._id : d.departmentId; return !dep || canAccessDepartment(m, dep) || (m.managedDepartmentIds || []).some((x) => String(x) === String(dep)) || (["invoice", "expense", "department"].includes(kind) && canAccessFinance(m)) || (kind === "department" && canAccessHR(m)); };
async function checkRefs(ctx, refs) {
  const org = oid(ctx.orgId); const c = await getOrgCollections();
  for (const kind of new Set(refs.map((r) => r[1]))) {
    const mine = refs.filter((r) => r[1] === kind); const ids = [...new Set(mine.map((r) => r[2]))]; let found;
    if (kind === "member") { const got = await c.orgMembers.find({ orgId: org, email: { $in: ids.map((x) => x.toLowerCase()) }, status: "active" }, { projection: { email: 1 } }).toArray(); found = new Set(got.map((x) => x.email)); const miss = mine.find((r) => !found.has(r[2].toLowerCase())); if (miss) return bad(miss[0], "that person isn't an active member of this company."); continue; }
    if (kind === "account") { const { listAccounts } = await import("../ledger.js"); found = new Map((await listAccounts(ctx.orgId)).map((a) => [a.code, a.type])); const miss = mine.find((r) => !["REVENUE", "EXPENSE"].includes(found.get(r[2]))); if (miss) return bad(miss[0], found.has(miss[2]) ? `account ${miss[2]} isn't for income or costs. Choose one that is.` : `account ${miss[2]} doesn't exist.`); continue; }
    if (ids.some((x) => !/^[0-9a-f]{24}$/i.test(x))) return bad(mine.find((r) => !/^[0-9a-f]{24}$/i.test(r[2]))[0], "that wasn't found.");
    if (isErpType(kind)) { const got = await (await ccol()).find({ orgId: org, kind: kindOf(kind), _id: { $in: ids.map(oid) } }, { projection: { v: 1 } }).toArray(); found = new Set(got.filter((d) => ctx.system || inScope(ctx, { type: kind, v: d.v })).map((d) => sid(d._id))); }
    else { const R = REF[kind]; const got = await (c[R.col] || c.db.collection(R.col)).find({ orgId: org, _id: { $in: ids.map(oid) }, ...R.q }, { projection: { departmentId: 1 } }).toArray(); found = new Set(got.filter((d) => ctx.system || !DEPT_KINDS.has(kind) || seesDept(ctx.membership, d, kind)).map((d) => sid(d._id))); }
    const miss = mine.find((r) => !found.has(r[2].toLowerCase())); if (miss) return bad(miss[0], "that wasn't found, or it isn't yours to use.");
  }
  return null;
}
/** Readable names for every link in these records: { "<id>": "Name" }. */
export async function namesOf(ctx, type, docs) {
  const want = {}; const walk = (fields, v) => { for (const f of fields) { const x = v?.[f.k]; if (!x) continue; if (f.t === "ref") (want[f.to] ||= new Set()).add(String(x)); else if (f.t === "refs") for (const y of x) (want[f.to] ||= new Set()).add(String(y)); else if (f.t === "lines") for (const row of x) walk(f.of, row); } };
  for (const d of docs) { walk(TYPES[type].f, d.v); if (d.s?.po) (want.purchaseOrder ||= new Set()).add(String(d.s.po)); for (const [k, x] of Object.entries(d.s?.refs || {})) if (x) (want[k] ||= new Set()).add(String(x)); }
  const out = {}; const c = await getOrgCollections(); const org = oid(ctx.orgId);
  await Promise.all(Object.entries(want).map(async ([kind, set]) => {
    if (kind === "member") return; if (kind === "account") { const a = await c.ledgerAccounts.find({ orgId: org, code: { $in: [...set] } }).toArray(); for (const x of a) out[x.code] = `${x.code} ${x.name}`; return; }
    const ids = [...set].map(oid).filter(Boolean);
    if (isErpType(kind)) { for (const d of await (await ccol()).find({ orgId: org, kind: kindOf(kind), _id: { $in: ids } }, { projection: { no: 1, v: 1 } }).toArray()) out[sid(d._id)] = titleOf(kind, d); return; }
    const R = REF[kind]; if (R) for (const d of await (c[R.col] || c.db.collection(R.col)).find({ orgId: org, _id: { $in: ids } }, { projection: R.p }).toArray()) out[sid(d._id)] = R.l(d);
  }));
  return out;
}
const titleOf = (kind, d) => { const f = TYPES[kind].f.find((x) => ["name", "title", "productName"].includes(x.k)); return (f && d.v?.[f.k]) || d.no; };
/** What a person can pick in a form: at most 50, by name, only from what they may see. */
export async function lookup(ctx, kind, q) {
  const m = ctx.membership; const org = oid(ctx.orgId); const c = await getOrgCollections(); const rx = q ? { $regex: String(q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } : null;
  if (kind === "member") { const list = await c.orgMembers.find({ orgId: org, status: "active", ...(rx ? { $or: [{ email: rx }, { name: rx }] } : {}) }, { projection: { email: 1, name: 1 } }).sort({ email: 1 }).limit(50).toArray(); return { items: list.map((x) => ({ id: x.email, name: x.name ? `${x.name} (${x.email})` : x.email })) }; }
  if (kind === "account") { if (!canAccessFinance(m)) return need(ctx, "finance"); const { listAccounts } = await import("../ledger.js"); const list = await listAccounts(ctx.orgId); return { items: list.filter((a) => ["REVENUE", "EXPENSE"].includes(a.type) && (!q || `${a.code} ${a.name}`.toLowerCase().includes(String(q).toLowerCase()))).slice(0, 100).map((a) => ({ id: a.code, name: `${a.code} ${a.name}` })) }; }
  if (isErpType(kind)) { const r = await list(ctx, kind, { q, limit: 50 }); return r.error ? r : { items: r.items.map((x) => ({ id: x.id, name: x.name || x.title || x.no })) }; }
  const R = REF[kind]; if (!R) return fail("Not found.", 404); if (R.ok && !R.ok(m)) return fail("Your role doesn't include this list.", 403, "ROLE");
  const got = await (c[R.col] || c.db.collection(R.col)).find({ orgId: org, ...R.q, ...(rx ? { $or: R.s.map((k) => ({ [k]: rx })) } : {}) }, { projection: { ...R.p, departmentId: 1 } }).sort({ _id: -1 }).limit(400).toArray();
  const loc = kind === "warehouse" ? memberLocations(m) : null;
  return { items: got.filter((d) => (!DEPT_KINDS.has(kind) || seesDept(m, d, kind)) && (!loc || loc.includes(sid(d._id)))).slice(0, 50).map((d) => ({ id: sid(d._id), name: R.l(d) })) };
}

// ---------------------------------------------------------------------------------------------------- records
const def = (type) => (isErpType(type) ? TYPES[type] : null);
export async function audit(ctx, type, id, action, from = null, to = null, metadata = {}) { await baseAudit({ orgId: ctx.orgId, actorEmail: ctx.actorEmail || "system", recordType: `ERP_${type.toUpperCase()}`, recordId: id, action, previousState: from, newState: to, metadata }); if (/^ERP_/.test(action) && action !== "ERP_EXPORTED") finishLater(import("../webhooks/registry.js").then((w) => w.emitWebhookEvent({ orgId: ctx.orgId, type: "erp.record", data: { area: TYPES[type]?.area, recordType: type, recordId: sid(id), number: metadata.number, action: action.slice(4).toLowerCase(), from, to } }))); }
export const raw = async (ctx, type, id) => { const o = oid(id); if (!o) return null; const d = await (await ccol()).findOne({ _id: o, orgId: oid(ctx.orgId), kind: kindOf(type) }); return d ? { ...d, type } : null; };
export const find = async (ctx, type, q = {}, { sort = { _id: -1 }, limit = 2000 } = {}) => (await (await ccol()).find({ orgId: oid(ctx.orgId), kind: kindOf(type), x: true, ...q }).sort(sort).limit(limit).toArray()).map((d) => ({ ...d, type }));
export const patch = async (ctx, type, id, up, q = {}) => (await ccol()).findOneAndUpdate({ _id: oid(id), orgId: oid(ctx.orgId), kind: kindOf(type), ...q }, up, { returnDocument: "after" });
function hideFrom(ctx, d, doc) { const out = {}; if (!d.hide || ctx.system || can(ctx.membership, d.area, "approve") || canAccessFinance(ctx.membership)) return doc.v; for (const [k, x] of Object.entries(doc.v)) if (!d.hide.includes(k)) out[k] = x; return out; }
function viewOf(ctx, d, doc) {
  const s = {}; for (const [k, x] of Object.entries(doc.s || {})) if (k[0] !== "_" && k !== "refs" && k !== "tokenHash") s[k] = x; /* names that start with _ never leave the server */ if (d.hideS && !can(ctx.membership, d.area, "approve") && !canAccessFinance(ctx.membership)) for (const k of d.hideS) delete s[k];
  const lv = levelsFor(ctx.membership, d.area); const mine = isMine(ctx, d, doc);
  const actions = Object.entries(d.a).filter(([, a]) => a.from.includes(doc.status) && (a.need === "self" ? d.own ? mine || lv.edit : true : lv[a.need])).map(([k]) => k);
  return { id: sid(doc._id), no: doc.no, status: doc.status, ...hideFrom(ctx, d, doc), ...s, ...(d.secret ? { saved: Object.fromEntries(d.secret.map((k) => [k, !!doc.sec?.[k]])) } : {}), log: (doc.log || []).slice(-40), createdBy: doc.createdBy, createdAt: doc.createdAt, updatedAt: doc.updatedAt, rev: doc.rev || 1, actions, canEdit: editable(ctx, d, doc) };
}
const editable = (ctx, d, doc) => !d.system && (!d.edit || d.edit.includes(doc.status)) && (d.own && isMine(ctx, d, doc) && d.self && d.need !== "edit" ? (d.own !== "createdBy" || doc.createdBy === mail(ctx)) : can(ctx.membership, d.area, d.own && d.area === "projects" ? "approve" : d.need || "edit"));
async function views(ctx, type, docs) { const d = TYPES[type]; const extra = H[type]?.view ? await H[type].view(ctx, docs) : null; const names = await namesOf(ctx, type, docs); return { items: docs.map((x, i) => ({ ...viewOf(ctx, d, x), ...(extra?.[i] || {}) })), names }; }

export async function list(ctx, type, { q, status, limit, skip, by, value } = {}) {
  const d = def(type); if (!d) return fail("Not found.", 404); const m = ctx.membership;
  if (!(d.self ? !!m : can(m, d.area, "view"))) return need(ctx, d.area);
  const query = {}; if (status) query.status = String(status); if (by && d.f.some((f) => f.k === by && ["ref", "sel", "text"].includes(f.t)) && value) query[`v.${by}`] = String(value);
  if (q) { const rx = { $regex: String(q).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" }; query.$or = [{ no: rx }, ...d.f.filter((f) => ["text", "email", "long"].includes(f.t)).slice(0, 8).map((f) => ({ [`v.${f.k}`]: rx }))]; }
  // Who may see a record is decided on a few small fields, so every record counts (not just the newest few thousand); only the page that is shown is read in full.
  const small = Object.fromEntries(["status", "createdBy", "v.departmentId", "v.warehouseId", "v.locationId", "v.shared", ...[d.own, d.also].filter((k) => k && k !== "createdBy").map((k) => `v.${k}`)].map((k) => [k, 1]));
  const all = (await (await ccol()).find({ orgId: oid(ctx.orgId), kind: kindOf(type), x: true, ...query }).project(small).sort({ _id: -1 }).limit(200000).toArray()).filter((x) => maySee(ctx, d, { ...x, type })); const from = Math.max(0, Number(skip) || 0); const n = Math.min(200, Math.max(1, Number(limit) || 100));
  const counts = {}; for (const x of all) counts[x.status] = (counts[x.status] || 0) + 1;
  const page = all.slice(from, from + n).map((x) => x._id); const full = new Map((page.length ? await find(ctx, type, { _id: { $in: page } }, { limit: n }) : []).map((x) => [String(x._id), x]));
  return { total: all.length, counts, ...(await views(ctx, type, page.map((i) => full.get(String(i))).filter(Boolean))) };
}
export async function get(ctx, type, id) { const d = def(type); if (!d) return fail("Not found.", 404); const doc = await raw(ctx, type, id); if (!doc || !maySee(ctx, d, doc)) return fail(`${d.label} not found.`, 404); const r = await views(ctx, type, [doc]); return { item: r.items[0], names: r.names }; }

/** Plain rows of one type for reports: the same rules as the lists, links as names. */
export async function rowsOf(ctx, type, { from = null, to = null, limit = 20000 } = {}) {
  const d = def(type); if (!d) return fail("Not found.", 404); if (!(d.self ? !!ctx.membership : can(ctx.membership, d.area, "view"))) return need(ctx, d.area);
  const docs = (await find(ctx, type, from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) } } : {}, { limit, sort: { _id: 1 } })).filter((x) => maySee(ctx, d, x)); const { items, names } = await views(ctx, type, docs); return { docs: items, names };
}

async function seal(d, v, prevSec = {}) { if (!d.secret) return { v, sec: undefined }; const { encryptIntegrationSecret } = await import("../integrationCrypto.js"); const sec = { ...prevSec }; const out = { ...v }; for (const k of d.secret) { if (out[k]) sec[k] = encryptIntegrationSecret(out[k]); delete out[k]; } return { v: out, sec }; }
export async function secretOf(doc, k) { if (!doc.sec?.[k]) return null; const { decryptIntegrationSecret } = await import("../integrationCrypto.js"); return decryptIntegrationSecret(doc.sec[k]); }

/** Creates a record. `opId` makes a repeat (a double press, a phone that sends again) return the first one. */
export async function create(ctx, type, input = {}, { opId = null, system = false, s = {}, status = null } = {}) {
  const d = def(type); if (!d) return fail("Not found.", 404); if (!input || typeof input !== "object" || Array.isArray(input)) return fail("The request was empty. Please try again.");
  if (d.system && !system) return fail("This record is made by the system.", 403); const m = ctx.membership;
  if (!system && !(d.self && d.need !== "edit" ? !!m && (d.area === "reports" || d.area === "people" || inDept(m)) : can(m, d.area, d.need || "edit"))) return need(ctx, d.area, d.need || "edit");
  const body = { ...input }; if (d.own && d.own !== "createdBy" && !system && !(d.ownPick && can(m, d.area, "edit")) && d.need !== "edit") body[d.own] = mail(ctx);
  const refs = []; const r = values(d.f, body, refs); if (r.error) return r; const re = await checkRefs(system ? { ...ctx, system: true } : ctx, refs); if (re) return re;
  if (d.own === "email" && !d.f.some((f) => f.k === "email")) r.v.email = system && body.email ? String(body.email).toLowerCase() : mail(ctx);
  const probe = { type, v: r.v }; if (!system && !inScope(ctx, probe)) return fail("That department or branch isn't yours to use.", 403, "SCOPE");
  let _id = new ObjectId(); if (opId) { if (!/^[A-Za-z0-9:_-]{8,100}$/.test(String(opId))) return fail("The request number isn't valid."); _id = fixedId(ctx.orgId, type, "op", mail(ctx), opId); }
  // A repeat is recognised before the checks: "this plate is already saved" would be the wrong answer to the same request sent again.
  const key = d.unique ? fixedId(ctx.orgId, type, d.unique, String(r.v[d.unique]).toUpperCase()) : _id; const old = d.unique || opId ? await raw(ctx, type, key) : null; if (old && opId && (!d.unique || (old.ops || []).includes(opId))) return { ...(await get(ctx, type, key)), duplicate: true };
  const extraS = { ...s }; const h = H[type]; if (h?.check) { const e = await h.check(ctx, r.v, null, { s: extraS }); if (e?.error) return e; }
  if (d.unique) { _id = key; if (old || await raw(ctx, type, key)) return fail(`${d.f.find((f) => f.k === d.unique).l}: there is already a record for this one. Open that one instead.`, 409, "EXISTS"); }
  const sealed = await seal(d, r.v); const now = nowIso();
  const doc = { _id, orgId: oid(ctx.orgId), kind: kindOf(type), x: true, no: `${d.pre}-${String(await nextNumber(ctx.orgId, `x_${d.pre}`)).padStart(5, "0")}`, status: status || d.start, v: sealed.v, s: extraS, ...(sealed.sec ? { sec: sealed.sec } : {}), log: [{ at: now, by: ctx.actorEmail || "system", what: "Created" }], ...(opId ? { ops: [opId] } : {}), rev: 1, createdBy: mail(ctx) || "system", createdAt: now, updatedAt: now };
  try { await (await ccol()).insertOne(doc); } catch (e) { if (e?.code !== 11000) throw e; return d.unique ? fail("There is already a record for this one.", 409, "EXISTS") : { ...(await get(ctx, type, _id)), duplicate: true }; }
  await audit(ctx, type, _id, "ERP_CREATED", null, doc.status, { number: doc.no });
  if (h?.created) { const e = await h.created(ctx, { ...doc, type }); if (e?.error) return { ...(await get(ctx, type, _id)), warning: e.error }; }
  return system ? { doc: { ...doc, type } } : get(ctx, type, _id);
}
export async function update(ctx, type, id, input = {}, { rev = null } = {}) {
  const d = def(type); if (!d) return fail("Not found.", 404); const doc = await raw(ctx, type, id); if (!doc || !maySee(ctx, d, doc)) return fail(`${d.label} not found.`, 404);
  if (!editable(ctx, d, doc)) return can(ctx.membership, d.area, d.need || "edit") || isMine(ctx, d, doc) ? fail(`This ${d.label.toLowerCase()} can't be changed any more.`, 409, "STATE") : need(ctx, d.area, d.need || "edit");
  if (rev && Number(rev) !== (doc.rev || 1)) return fail("Someone else changed this meanwhile. Open it again and repeat your change.", 409, "CHANGED");
  const body = { ...input }; if (d.unique) delete body[d.unique]; if (d.own && d.own !== "createdBy" && !can(ctx.membership, d.area, "edit")) delete body[d.own];
  const refs = []; const r = values(d.f, body, refs, doc.v); if (r.error) return r; const re = await checkRefs(ctx, refs); if (re) return re;
  for (const k of Object.keys(doc.v)) if (!(k in r.v)) r.v[k] = doc.v[k]; if (!inScope(ctx, { type, v: r.v })) return fail("That department or branch isn't yours to use.", 403, "SCOPE");
  const s = { ...(doc.s || {}) }; if (H[type]?.check) { const e = await H[type].check(ctx, r.v, doc, { s }); if (e?.error) return e; }
  const sealed = await seal(d, r.v, doc.sec); const now = nowIso();
  const up = await patch(ctx, type, id, { $set: { v: sealed.v, s, ...(sealed.sec ? { sec: sealed.sec } : {}), updatedAt: now }, $inc: { rev: 1 }, $push: { log: { $each: [{ at: now, by: ctx.actorEmail, what: "Changed" }], $slice: -200 } } }, { rev: doc.rev || 1, status: doc.status });
  if (!up) return fail("Someone else changed this meanwhile. Open it again and repeat your change.", 409, "CHANGED"); await audit(ctx, type, id, "ERP_CHANGED", doc.status, doc.status, { number: doc.no }); return get(ctx, type, id);
}
/** Only something nobody has used yet can be deleted: still in its first state, and nothing happened to it. */
export async function remove(ctx, type, id) {
  const d = def(type); if (!d) return fail("Not found.", 404); const doc = await raw(ctx, type, id); if (!doc || !maySee(ctx, d, doc)) return fail(`${d.label} not found.`, 404);
  if (!editable(ctx, d, doc)) return need(ctx, d.area, d.need || "edit") || fail("This can't be deleted any more.", 409, "STATE");
  if (doc.status !== d.start || (doc.log || []).some((x) => x.act)) return fail(`This ${d.label.toLowerCase()} has already been used, so it stays in the records.`, 409, "USED"); const e = H[type]?.remove ? await H[type].remove(ctx, doc) : null; if (e?.error) return e;
  const r = await (await ccol()).deleteOne({ _id: doc._id, orgId: doc.orgId, kind: doc.kind, rev: doc.rev || 1, status: doc.status }); if (!r.deletedCount) return fail("Someone else changed this meanwhile.", 409, "CHANGED");
  await audit(ctx, type, id, "ERP_DELETED", doc.status, null, { number: doc.no }); return { ok: true };
}
const LOCK_MS = 60000;
/** Runs one action. The record is claimed before the work and released after it, whatever happens. */
export async function act(ctx, type, id, action, input = {}, { system = false, opId = null } = {}) {
  const d = def(type); if (!d) return fail("Not found.", 404); const a = Object.hasOwn(d.a, action) ? d.a[action] : null; if (!a) return fail("Unknown action.", 400);
  const doc = await raw(ctx, type, id); if (!doc || (!system && !maySee(ctx, d, doc))) return fail(`${d.label} not found.`, 404);
  if (!system) { if (a.need === "self") { if (d.own && !isMine(ctx, d, doc) && !can(ctx.membership, d.area, "edit")) return need(ctx, d.area, "edit"); } else { const e = need(ctx, d.area, a.need); if (e) return e; } }
  if (opId && !/^[A-Za-z0-9:_-]{8,100}$/.test(String(opId))) return fail("The request number isn't valid."); if (opId && (doc.ops || []).includes(opId)) return system ? { ok: true, doc, duplicate: true } : { ...(await get(ctx, type, id)), duplicate: true };
  if (!a.from.includes(doc.status)) return fail(`This ${d.label.toLowerCase()} is ${doc.status.replace(/_/g, " ").toLowerCase()}, so "${a.label}" isn't possible now.`, 409, "STATE");
  const refs = []; const v = values(a.ask || [], input && typeof input === "object" ? input : {}, refs); if (v.error) return v; const re = await checkRefs(system ? { ...ctx, system: true } : ctx, refs); if (re) return re;
  const lock = randomBytes(8).toString("hex"); const stale = new Date(Date.now() - LOCK_MS).toISOString();
  const got = await patch(ctx, type, id, { $set: { lock, lockAt: nowIso() } }, { status: doc.status, ...(opId ? { ops: { $ne: opId } } : {}), $or: [{ lock: null }, { lockAt: { $lt: stale } }] }); if (!got) return fail("This is being changed right now. Try again in a moment.", 409, "BUSY");
  const free = () => patch(ctx, type, id, { $unset: { lock: "", lockAt: "" } }, { lock });
  try {
    const h = H[type]?.a?.[action]; const out = h ? await h(ctx, { ...got, type }, v.v, input) : {}; if (out?.error) { await free(); return out; }
    const now = nowIso(); const to = out?.status || a.to || doc.status; const note = out?.note || v.v.reason || v.v.note || null;
    await patch(ctx, type, id, { $set: { status: to, updatedAt: now, ...(out?.set || {}) }, $unset: { lock: "", lockAt: "", ...(out?.unset || {}) }, $inc: { rev: 1, ...(out?.inc || {}) }, $push: { log: { $each: [{ at: now, by: ctx.actorEmail || "system", what: a.label, act: action, ...(ctx.at && Date.parse(now) - Date.parse(ctx.at) > 60000 ? { doneAt: ctx.at } : {}), ...(note ? { note: String(note).slice(0, 500) } : {}) }], $slice: -200 }, ...(opId ? { ops: { $each: [opId], $slice: -60 } } : {}), ...(out?.push || {}) } }, { lock });
    await audit(ctx, type, id, `ERP_${action.toUpperCase()}`, doc.status, to, { number: doc.no, ...(out?.meta || {}) });
    if (out?.after) await out.after();
    if (system) return { ok: true, doc: await raw(ctx, type, id), ...(out?.give || {}) }; const back = await get(ctx, type, id); return { ...(back.error ? { ok: true } : back), ...(out?.give || {}) };
  } catch (e) { await free(); throw e; }
}
/** A message in the bell of one person, or of everyone who may see it. Never carries personal data of customers. */
/** "crm:orders" = the Orders section of that screen; with an id the screen opens that record. */
export const linkTo = (view, id = null) => { if (!view) return "/business"; const [v, part] = view.split(":"); return `/business?view=${v}${part ? `&section=${part}` : ""}${id ? `&record=${sid(id)}` : ""}`; };
export async function tell(ctx, { email, title, body, type = "erp_notice", id = null, view = null, key = null, severity = "info" }) {
  try { const { createNotification } = await import("../notifications.js"); await createNotification({ scope: "org", orgId: sid(ctx.orgId), targetEmail: email || null, category: "business", severity, type, title: String(title).slice(0, 140), body: String(body || "").slice(0, 300), sourceModule: "erp", sourceId: sid(id), actionUrl: linkTo(view, id), dedupeKey: `${sid(ctx.orgId)}:${key || newToken()}` }); } catch (e) { console.error("erp notice failed:", e?.message); }
}
/** Amounts in any currency as US dollars of that day: the books are kept in US dollars. */
export async function usd(amount, currency, date) { const cur = String(currency || "USD").toUpperCase(); if (cur === "USD") return { usd: r2(amount) }; const { convertAt } = await import("../fx-rates.js"); const c = await convertAt(Number(amount), cur, "USD", date ? String(date).slice(0, 10) : undefined); return c.error ? { error: c.error, status: 400 } : { usd: r2(c.convertedAmount), extra: { originalAmount: r2(amount), originalCurrency: cur, fxRate: c.rate, ratesAsOf: c.ratesAsOf, fxSource: c.source } }; }
/** A bell message for every record that needs attention is only sent once a day per record. */
export const dayKey = (what, id) => `erp:${what}:${id}:${today()}`;
export const everyone = (ctx) => ({ ...ctx, system: true });
let ready = null;
export async function ensureErpIndexes() { ready ||= (async () => { const c = await ccol(); await Promise.all([c.createIndex({ orgId: 1, kind: 1, status: 1 }, { name: "x_status", partialFilterExpression: { x: true } }), c.createIndex({ "s.tokenHash": 1 }, { name: "x_token", partialFilterExpression: { "s.tokenHash": { $type: "string" } } })]); })().catch((e) => { ready = null; throw e; }); return ready; }

/** One at a time for `key` (one machine, one number plate): waits its turn, gives back a function that ends the turn. A turn that is never
 *  ended (the server stopped) is over after `ms`. */
export async function turn(ctx, key, ms = 8000) {
  const c = await ccol(); const _id = fixedId(ctx.orgId, "turn", key); const mine = randomBytes(8).toString("hex"); const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    const now = Date.now(); try { const r = await c.updateOne({ _id, until: { $lt: now } }, { $set: { orgId: oid(ctx.orgId), kind: "x_turn", mine, until: now + ms } }, { upsert: true }); if (r.modifiedCount || r.upsertedCount) return () => c.updateOne({ _id, mine }, { $set: { until: 0 } }); } catch (e) { if (e?.code !== 11000) throw e; }
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 60));
  }
  return null;
}
/** Takes `n` of a shared limit (an agreed amount, open places) for `key`, on the record that owns it. Safe when two people press
 *  at the same second, and doing it twice for the same key counts once. Gives { ok, used }: what the others already took. */
export async function claim(ctx, type, id, key, n, limit) {
  for (let i = 0; i < 12; i += 1) {
    const d = await raw(ctx, type, id); if (!d) return { ok: false, used: 0 }; const used = Object.entries(d.s?._took || {}).reduce((a, [k, x]) => a + (k === key ? 0 : x), 0); if (used + n > limit) return { ok: false, used };
    if (await patch(ctx, type, id, { $set: { [`s._took.${key}`]: n }, $inc: { "s._tookNo": 1, rev: 1 } }, { "s._tookNo": d.s?._tookNo ?? null })) return { ok: true, used }; await new Promise((r) => setTimeout(r, 10 + Math.random() * 40));
  } return { ok: false, used: 0, busy: true };
}

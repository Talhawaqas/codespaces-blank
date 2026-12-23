// src/lib/erx/own.js -- rules a company makes itself: "when a record looks like this, do that".
//
// A rule is stored as data (kind x_own in calendar_records), never as code: one record type, up to four conditions on its listed
// fields, and one step from the typed list. It runs through the same engine as every built-in check, so approval, limits, the stop
// switch, one-time execution and the audit trail are the same. Editing a rule raises its version; an open action made by the old
// version is replaced before anyone can approve it.
import { getOrgCollections } from "../orgs.js";
import { canManageOrg } from "../orgGates.js";
import { zonedDateKey } from "../engagement/time.js";
import { ccol, K, oid, sid, fail, clean, nowIso, ensureErxIndexes, auditAction, getErxSettings, mutateSettings, memberByEmail } from "./store.js";
import { SOURCES, getSource, collectionOf, fieldsOf, at, recipient } from "./own-sources.js";
import { addDays } from "./shortage.js";
import { day, plural } from "./words.js";

export const MAX_RULES = 100; const MAX_CONDITIONS = 4; const RECENT = 5;
export const ownKey = (source) => `own.${source}`;
const n0 = (v) => Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 }); const nice = (v) => (/^[A-Z][A-Z0-9_]+$/.test(v) || /^[a-z]+(_[a-z]+)+$/.test(v) ? v[0].toUpperCase() + v.slice(1).toLowerCase().replace(/_/g, " ") : v === "true" ? "Yes" : v === "false" ? "No" : v);

// ---------------------------------------------------------------- conditions
const isDays = (v) => Number.isInteger(v) && v >= 0 && v <= 3650;
/** words(label, value): how a person reads it.  q(path, value, today): the same as a query.  Dates are kept as text or as a date, so both are asked. */
const both = (p, make) => ({ $or: [make((d) => d), make((d) => new Date(`${d}T00:00:00Z`))].map((r) => ({ [p]: r })) });
const empty = (p) => ({ $or: [{ [p]: null }, { [p]: "" }] }); const filled = (p) => ({ [p]: { $nin: [null, ""] } }); const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const same = (f, v) => (f.type === "choice" && ["true", "false"].includes(v) ? { $in: v === "true" ? [true, "true"] : [false, null, "false"] } : v);
export const OPS = {
  is: { types: ["choice", "text", "person"], label: "is", value: "text", words: (l, v) => `${l} is ${v}`, q: (f, v) => ({ [f.path]: same(f, f.type === "person" ? v.toLowerCase() : v) }) },
  is_not: { types: ["choice", "text", "person"], label: "is not", value: "text", words: (l, v) => `${l} is not ${v}`, q: (f, v) => ({ $nor: [{ [f.path]: same(f, f.type === "person" ? v.toLowerCase() : v) }] }) },
  contains: { types: ["text"], label: "contains", value: "text", words: (l, v) => `${l} contains "${v}"`, q: (f, v) => ({ [f.path]: { $regex: esc(v), $options: "i" } }) },
  more: { types: ["number"], label: "is more than", value: "number", words: (l, v) => `${l} is more than ${n0(v)}`, q: (f, v) => ({ [f.path]: { $gt: v } }) },
  less: { types: ["number"], label: "is less than", value: "number", words: (l, v) => `${l} is less than ${n0(v)}`, q: (f, v) => ({ [f.path]: { $lt: v } }) },
  older: { types: ["date"], label: "is more than ... days ago", value: "days", words: (l, v) => `${l} is more than ${plural(v, "day")} ago`, q: (f, v, t) => both(f.path, (d) => ({ $lt: d(addDays(t, -v)), ...(d("2000-01-01") instanceof Date ? {} : { $gt: "" }) })) },
  recent: { types: ["date"], label: "is in the last ... days", value: "days", words: (l, v) => (v === 0 ? `${l} is today` : `${l} is in the last ${plural(v, "day")}`), q: (f, v, t) => both(f.path, (d) => ({ $gte: d(addDays(t, -v)), $lt: d(addDays(t, 1)) })) },
  within: { types: ["date"], label: "is in the next ... days", value: "days", words: (l, v) => (v === 0 ? `${l} is today` : `${l} is in the next ${plural(v, "day")}`), q: (f, v, t) => both(f.path, (d) => ({ $gte: d(t), $lt: d(addDays(t, v + 1)) })) },
  passed: { types: ["date"], label: "has passed", value: null, words: (l) => `${l} has passed`, q: (f, _v, t) => both(f.path, (d) => ({ $lt: d(t), ...(d("2000-01-01") instanceof Date ? {} : { $gt: "" }) })) },
  empty: { types: ["text", "person", "choice", "number", "date"], label: "is empty", value: null, words: (l) => `${l} is empty`, q: (f) => empty(f.path) },
  filled: { types: ["text", "person", "choice", "number", "date"], label: "is filled in", value: null, words: (l) => `${l} is filled in`, q: (f) => filled(f.path) },
};
const labelOf = (f, v) => f.names?.[v] || nice(String(v));
export const sayCondition = (c, fields) => { const f = fields.find((x) => x.key === c.field); return f && OPS[c.op] ? OPS[c.op].words(f.label, f.type === "choice" || f.type === "person" ? labelOf(f, c.value) : c.value) : "A field that no longer exists"; };
const sayAll = (rule, fields) => rule.conditions.map((c) => sayCondition(c, fields)).join(" and ");

/** The rows a rule is about. null when one of its fields is gone: then it finds nothing instead of too much. */
export function queryOf({ orgId, src, rule, fields, today }) {
  const parts = []; for (const c of rule.conditions) { const f = fields.find((x) => x.key === c.field); const op = OPS[c.op]; if (!f || !op) return null; parts.push(op.q(f, c.value, today)); } if (!parts.length) return null;
  return { $and: [{ orgId: oid(orgId), ...src.q }, ...parts] };
}

// ---------------------------------------------------------------- reading a record
const dateOf = (v, now) => { const s = v instanceof Date ? v.toISOString() : String(v); return /^\d{4}-\d{2}-\d{2}/.test(s) ? day(s.slice(0, 10), now) : s; };
export function valueText(f, row, now = new Date()) { const v = at(row, f.path); if (v === null || v === undefined || v === "") return null; return clean(f.type === "date" ? dateOf(v, now) : f.type === "number" ? n0(v) : f.type === "choice" ? labelOf(f, String(v)) : v, 160); }
/** Names that live on another record: the product of a stock line, the employee of a leave request. */
export async function lookups({ orgId, src, rows }) {
  const out = new Map(); if (!src.lookup) return out; const c = await getOrgCollections();
  for (const [slot, [coll, path, name]] of Object.entries(src.lookup)) { const ids = [...new Set(rows.map((r) => sid(at(r, path))).filter(Boolean))]; const found = new Map((await c[coll].find({ _id: { $in: ids.map(oid) }, orgId: oid(orgId) }, { projection: { [name]: 1, departmentId: 1 } }).toArray()).map((x) => [sid(x._id), x])); for (const r of rows) { const hit = found.get(sid(at(r, path))); out.set(`${slot}:${sid(r._id)}`, hit?.[name] || null); if (src.deptVia === slot) out.set(`dept:${sid(r._id)}`, hit?.departmentId || null); } } // stock has no department of its own: its product does
  return out;
}
export function nameOf(src, row, names) {
  const main = names.get(`name:${sid(row._id)}`) || (src.title ? at(row, src.title) : null); const also = names.get(`also:${sid(row._id)}`); const base = main ? String(main) : `${src.ref || src.label} ${sid(row._id).slice(-6).toUpperCase()}`; return clean(also ? `${base}, ${also}` : base, 120);
}
/** {record}, {company}, {person} and every field of the record. */
export const placeholdersOf = (src, fields) => ["record", "company", ...(src.mail ? ["person"] : []), ...fields.map((f) => f.key)];
export const fill = (t, values) => String(t || "").replace(/\{([^{}\n]{1,40})\}/g, (all, k) => (Object.hasOwn(values, k) ? values[k] ?? "" : all));
const unknown = (t, allowed) => { for (const m of String(t || "").matchAll(/\{([^{}\n]*)\}/g)) if (!allowed.includes(m[1])) return m[1].slice(0, 30); return null; };
export function valuesFor({ src, fields, row, name, company, person, now }) { return { record: name, company, person: person || "there", ...Object.fromEntries(fields.map((f) => [f.key, valueText(f, row, now) || ""])) }; }

// ---------------------------------------------------------------- the rules of a company
export const STEPS = { task: "Open a task", notify: "Tell people in Inaya", email: "Write an email", whatif: "Run a What-If check", automation: "Start an automation" };
export async function ownRules(orgId, { source = null, onlyOn = false } = {}) { const c = await ccol(); return c.find({ orgId: oid(orgId), kind: K.own, ...(source ? { source } : {}), ...(onlyOn ? { on: true } : {}) }).sort({ _id: 1 }).limit(MAX_RULES).toArray(); }
export const loadRule = async (orgId, id) => (oid(id) ? (await ccol()).findOne({ _id: oid(id), orgId: oid(orgId), kind: K.own }) : null);

async function checkInput({ orgId, membership, email, input }) {
  const src = getSource(input?.source); if (!src) return fail("Choose what the rule is about."); const { getWorkflow, availableFor } = await import("./registry.js"); const wf = getWorkflow(ownKey(src.key)); const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: oid(orgId) });
  if (!wf || !availableFor(wf, org)) return fail("Your package doesn't include this module.", 403, "PLAN_UPGRADE_REQUIRED"); if (!src.audience(membership)) return fail("You don't have access to these records.", 403);
  const name = clean(input.name, 80); if (!name || name.length < 3) return fail("Give the rule a name of at least 3 letters."); const fields = await fieldsOf(orgId, src);
  const list = Array.isArray(input.conditions) ? input.conditions : []; if (!list.length) return fail("Add at least one condition. Without one, every record would match."); if (list.length > MAX_CONDITIONS) return fail(`Use at most ${MAX_CONDITIONS} conditions.`); const conditions = [];
  for (const c of list) {
    const f = fields.find((x) => x.key === c?.field); const op = Object.hasOwn(OPS, c?.op) ? OPS[c.op] : null; if (!f) return fail("One condition has no field."); if (!op || !op.types.includes(f.type)) return fail(`${f.label}: choose how to compare it.`); let value = null;
    if (op.value === "days") { value = Number(c.value); if (c.value === "" || c.value === null || !isDays(value)) return fail(`${f.label}: enter a whole number of days.`); }
    else if (op.value === "number") { value = Number(c.value); if (c.value === "" || c.value === null || !Number.isFinite(value) || Math.abs(value) > 1e12) return fail(`${f.label}: enter a number.`); }
    else if (op.value) { value = clean(c.value, 120); if (!value) return fail(`${f.label}: fill in the value.`); }
    conditions.push({ field: f.key, op: c.op, ...(op.value ? { value } : {}) });
  }
  const step = await checkStep({ orgId, membership, email, wf, src, fields, input: input.step || {} }); if (step.error) return step;
  const alone = input.alone === true; if (alone && step.type === "email") return fail("A person reads every email before it goes to a customer or supplier. This rule can't act by itself.", 400, "NOT_DELEGABLE");
  const perDay = Number(input.perDay ?? 20); if (alone && (!Number.isInteger(perDay) || perDay < 1 || perDay > 50)) return fail("Choose from 1 to 50 times a day.");
  return { src, wf, org, fields, rule: { name, source: src.key, conditions, step, alone, ...(alone ? { perDay } : {}), on: input.on !== false } };
}
const people = async (orgId, list, wf) => { const to = [...new Set((Array.isArray(list) ? list : []).map((e) => String(e).toLowerCase()))].slice(0, 21); if (to.length > 20) return fail("Choose at most 20 people."); for (const e of to) { const m = await memberByEmail(orgId, e); if (!m) return fail(`${e} isn't an active member of this company.`); if (wf && !wf.audience(m)) return fail(`${e} may not see these records, so they can't be told about them.`, 403); } return { to }; };
/** One step, checked. Shared with "What happens" of the built-in checks. */
export async function checkStep({ orgId, membership, email, wf, src = null, fields = [], input }) {
  const allowed = src ? placeholdersOf(src, fields) : []; const t = (v, max) => String(v ?? "").replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max); const badWord = (...a) => { for (const v of a) { const u = src && unknown(v, allowed); if (u !== null && u !== false && u !== undefined) return fail(`{${u}} isn't known here. Use ${allowed.slice(0, 8).map((p) => `{${p}}`).join(", ")}.`); } return null; };
  if (input.type === "task") { const title = t(input.title, 150); const text = t(input.text, 1000); const bad = badWord(title, text); if (bad) return bad; const due = Number(input.due ?? 1); if (!isDays(due) || due > 365) return fail("Enter in how many days the task is due."); const p = input.person ? await people(orgId, [input.person], wf) : { to: [] }; if (p.error) return p; return { type: "task", title, text, due, person: p.to[0] || null, priority: ["LOW", "MEDIUM", "HIGH", "URGENT"].includes(input.priority) ? input.priority : "MEDIUM" }; }
  if (input.type === "notify") { const text = t(input.text, 800); const bad = badWord(text); if (bad) return bad; const p = await people(orgId, input.to, wf); if (p.error) return p; const owner = input.owner === true; if (!p.to.length && !owner) return fail("Choose who gets the message."); return { type: "notify", text, to: p.to, owner }; }
  if (input.type === "email") { if (!src?.mail) return fail("These records have no outside address to write to."); const subject = t(input.subject, 150).replace(/\n/g, " "); const text = t(input.text, 3000); if (subject.length < 5) return fail("Write a subject of at least 5 letters."); if (text.length < 20) return fail("Write a message of at least 20 letters."); const bad = badWord(subject, text); return bad || { type: "email", subject, text }; }
  if (input.type === "whatif") { const { hasTwin } = await import("./twin.js"); return hasTwin(src ? src.key : wf.recordType) ? { type: "whatif" } : fail("There is no What-If question for these records."); }
  if (input.type === "automation") {
    if (src?.noAutomation) return fail("An automation can't start from another automation's run: they could keep each other going."); const { listWorkflows } = await import("../workflows/service.js"); const w = ((await listWorkflows({ orgId, membership, email })).workflows || []).find((x) => sid(x.workflowId) === String(input.automationId));
    if (!w) return fail("Choose one of your automations."); if (w.status !== "ACTIVE" || !(w.publishedVersion || w.published)) return fail("Publish that automation and switch it on first."); return { type: "automation", automationId: sid(w.workflowId), automationName: clean(w.name, 120) };
  }
  return fail("Choose what should happen.");
}

/** Saves a rule. "By itself" also sets the owner's daily limit for this kind of record, so it needs the right to set limits. */
export async function saveRule({ orgId, membership, email, input, id = null }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can make rules.", 403); await ensureErxIndexes(); const old = id ? await loadRule(orgId, id) : null; if (id && !old) return fail("Rule not found.", 404);
  const r = await checkInput({ orgId, membership, email, input: old ? { ...input, source: old.source } : input }); if (r.error) return r; const { rule, wf, org } = r; const c = await ccol(); const settings = await getErxSettings(orgId);
  const P = await import("./policies.js"); if (rule.alone && !P.canSetPolicies(membership, settings)) return fail("Only the company owner, or an admin the owner named, can let a rule act by itself.", 403, "POLICY_OWNER"); if (rule.alone) { const { mayActAlone, PLUS_ONLY } = await import("./levels.js"); if (!mayActAlone(org)) return fail(PLUS_ONLY, 403, "PLAN_UPGRADE_REQUIRED"); }
  if (!old && (await c.countDocuments({ orgId: oid(orgId), kind: K.own })) >= MAX_RULES) return fail(`A company can have ${MAX_RULES} rules of its own.`, 409); const at0 = nowIso(); let _id = old?._id;
  if (old) { const u = await c.updateOne({ _id: old._id, version: old.version }, { $set: { ...rule, version: old.version + 1, updatedAt: at0, updatedBy: email }, ...(rule.alone ? {} : { $unset: { perDay: "" } }) }); if (!u.modifiedCount) return fail("Someone changed this rule at the same moment. Reload.", 409); }
  else _id = (await c.insertOne({ orgId: oid(orgId), kind: K.own, ...rule, version: 1, createdAt: at0, createdBy: email, updatedAt: at0, updatedBy: email })).insertedId;
  const pol = await arrange({ orgId, membership, email, wf, P }); await auditAction({ orgId, recordId: _id, actorEmail: email, action: old ? "ACTION_OWN_RULE_CHANGED" : "ACTION_OWN_RULE_MADE", newState: rule.on ? "ON" : "OFF", metadata: { source: rule.source, step: rule.step.type, alone: rule.alone, version: (old?.version || 0) + 1 } });
  if (pol?.error) return { ...(await ownView({ orgId, membership, email })), note: `The rule is saved, but it can't act by itself yet: ${pol.error}` }; return ownView({ orgId, membership, email });
}
/** The switch of a record type follows its rules: on while one is on, and "by itself" while one of them may. */
async function arrange({ orgId, membership, email, wf, P }) {
  const rules = await ownRules(orgId, { source: wf.source, onlyOn: true }); const alone = rules.filter((r) => r.alone); const mode = !rules.length ? "OFF" : alone.length ? "POLICY" : "APPROVE"; let r = null;
  const cur = (await P.listPolicies({ orgId })).policies.find((p) => p.workflow === wf.key && p.status === "ACTIVE");
  if (alone.length && !P.canSetPolicies(membership, await getErxSettings(orgId))) { if (!cur) r = { error: "only the owner, or an admin the owner named, can allow that." }; } // someone else's change never widens or ends the owner's limit
  else if (alone.length) { const perDayCount = Math.min(50, alone.reduce((n, x) => n + (x.perDay || 20), 0)); r = await P.createPolicy({ orgId, membership, email, input: { workflow: wf.key, perDayCount, expiresAt: new Date(Date.now() + 365 * 86400000).toISOString() } }); }
  else { if (cur) await P.endPolicy({ orgId, membership, email, policyId: cur.id }); }
  await mutateSettings(orgId, email, (s) => { const w = s.workflows?.[wf.key] || {}; s.workflows = { ...s.workflows, [wf.key]: { paused: false, approver: "module", locations: [], config: {}, ...w, mode: r?.error ? "APPROVE" : mode } }; return s; }); return r;
}
export async function removeRule({ orgId, membership, email, id }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can remove rules.", 403); const old = await loadRule(orgId, id); if (!old) return fail("Rule not found.", 404); await (await ccol()).deleteOne({ _id: old._id, orgId: oid(orgId), kind: K.own });
  const { getWorkflow } = await import("./registry.js"); await arrange({ orgId, membership, email, wf: getWorkflow(ownKey(old.source)), P: await import("./policies.js") }); await auditAction({ orgId, recordId: old._id, actorEmail: email, action: "ACTION_OWN_RULE_REMOVED", previousState: old.on ? "ON" : "OFF", metadata: { source: old.source } }); return ownView({ orgId, membership, email });
}
/** "Try it": how many records match right now, with a few names. Nothing is saved, proposed or sent. */
export async function tryRule({ orgId, membership, email, input }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can make rules.", 403); const r = await checkInput({ orgId, membership, email, input: { ...input, name: input?.name || "Test", step: { type: "task", title: "Test" }, alone: false } }); if (r.error) return r; const { companyZone } = await import("./policies.js");
  const q = queryOf({ orgId, src: r.src, rule: r.rule, fields: r.fields, today: zonedDateKey(new Date(), await companyZone(orgId)) }); const c = await collectionOf(r.src); const [count, rows] = await Promise.all([c.countDocuments(q, { limit: 1000 }), c.find(q).sort({ _id: -1 }).limit(RECENT).toArray()]); const names = await lookups({ orgId, src: r.src, rows });
  return { count, more: count >= 1000, examples: rows.map((x) => nameOf(r.src, x, names)), words: sayAll(r.rule, r.fields) };
}

// ---------------------------------------------------------------- what the screen shows
export async function ownView({ orgId, membership, email }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can see this.", 403); const { getWorkflow, availableFor } = await import("./registry.js"); const { orgs, orgMembers } = await getOrgCollections(); const org = await orgs.findOne({ _id: oid(orgId) }); const settings = await getErxSettings(orgId); const { mayActAlone } = await import("./levels.js"); const { canSetPolicies } = await import("./policies.js");
  const open = SOURCES.filter((s) => { const wf = getWorkflow(ownKey(s.key)); return wf && availableFor(wf, org) && s.audience(membership); }); const rules = await ownRules(orgId); const c = await ccol(); const counts = new Map((await c.aggregate([{ $match: { orgId: oid(orgId), kind: K.proposal, "inputs.ownRule": { $exists: true }, xStatus: { $in: ["OPEN", "TRACKING", "CLOSED"] } } }, { $group: { _id: { r: "$inputs.ownRule", s: "$xStatus" }, n: { $sum: 1 } } }]).toArray()).map((x) => [`${x._id.r}:${x._id.s}`, x.n]));
  const { listWorkflows } = await import("../workflows/service.js"); const autos = ((await listWorkflows({ orgId, membership, email }).catch(() => ({}))).workflows || []).map((w) => ({ id: sid(w.workflowId), name: w.name, ready: w.status === "ACTIVE" && !!(w.publishedVersion || w.published) }));
  const { hasTwin } = await import("./twin.js"); const shown = new Map(); for (const s of open) shown.set(s.key, await fieldsOf(orgId, s));
  return { sources: open.map((s) => ({ key: s.key, module: s.module, label: s.label, many: s.many, canEmail: !!s.mail, canWhatIf: hasTwin(s.key), noAutomation: !!s.noAutomation, fields: shown.get(s.key).map(({ key, label, type, options, names, own }) => ({ key, label, type, own: !!own, ...(type === "choice" ? { options: (options || []).map((v) => ({ value: v, label: names?.[v] || nice(v) })) } : {}) })) })),
    ops: Object.entries(OPS).map(([key, o]) => ({ key, label: o.label, types: o.types, value: o.value })), steps: Object.entries(STEPS).map(([key, label]) => ({ key, label })), automations: autos, people: (await orgMembers.find({ orgId: oid(orgId), status: "active" }, { projection: { email: 1, name: 1 } }).sort({ email: 1 }).limit(500).toArray()).map((m) => ({ email: m.email, name: m.name || null })), mayActAlone: mayActAlone(org) && canSetPolicies(membership, settings), max: MAX_RULES,
    rules: rules.map((r) => { const s = getSource(r.source); const n = (st) => counts.get(`${sid(r._id)}:${st}`) || 0; return { id: sid(r._id), name: r.name, source: r.source, sourceLabel: s?.many || r.source, module: s?.module || null, conditions: r.conditions, words: shown.has(r.source) ? sayAll(r, shown.get(r.source)) : "", step: r.step, stepLabel: STEPS[r.step.type], alone: !!r.alone, perDay: r.perDay || null, on: !!r.on, version: r.version, updatedAt: r.updatedAt, updatedBy: r.updatedBy, waiting: n("OPEN"), done: n("TRACKING") + n("CLOSED") }; }) };
}
/** Values a choice field really has in this company, for the list on the screen. */
export async function choicesOf({ orgId, membership, source, field }) {
  const src = getSource(source); if (!src || !canManageOrg(membership) || !src.audience(membership)) return fail("Not found.", 404); const f = (await fieldsOf(orgId, src)).find((x) => x.key === field && x.type === "choice"); if (!f) return fail("Not found.", 404);
  const rows = await (await collectionOf(src)).aggregate([{ $match: { orgId: oid(orgId), ...src.q, [f.path]: { $type: "string" } } }, { $group: { _id: `$${f.path}`, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 40 }]).toArray(); const all = [...new Set([...(f.options || []), ...rows.map((r) => r._id).filter((v) => v && v.length <= 120)])]; return { options: all.map((v) => ({ value: v, label: labelOf(f, v) })) };
}

export { recipient };

// src/lib/erx/workflows/build.js -- one way to connect a module to ERX: "this record needs someone".
//
// Most modules don't need a new engine, they need ONE hand-over that can't be lost or doubled: the module's own record shows
// a problem, one internal task goes to the person responsible, and the case only counts as solved when the module's record
// is in order again (checked by running the same rule once more). A module describes its rule as data:
//
//   from(ctx)       { c: collection, q: query on this company's records } (or { rows: [...] } for a computed list)
//   prepare(rows)   optional: loads what every row needs in one go
//   each(row, ctx)  null when the record is in order, else { title, summary, facts, link, who?, task, ... }
//   scope           department (default) | company | branch | person: who may see it, on top of `audience`
//   fix         the work itself, when the module has a button for it: { op, id } from actions-more.js; mail: an email to write
//   confirmBy       "person": only a person can say it is done; "either": the record or a person
//
// Nothing here writes. The command is always the typed `task.open` unless `each` returns another one from actions.js.
import { canManageOrg, canAccessDepartment, isDepartmentManager } from "../../orgGates.js";
import { getOrgCollections } from "../../orgs.js";
import { allowedLocation } from "../../workforce/scope.js";
import { ccol } from "../../commerce/store.js";
import { responsible } from "../actions.js";
import { oid, sid, clean, memberByEmail } from "../store.js";
import { addDays } from "../shortage.js";
import { zonedDateKey, zonedParts } from "../../engagement/time.js";
import { day, plural } from "../words.js";

export const DAY = 86400000;
export { clean, day, plural, addDays, oid, sid, ccol, canManageOrg, canAccessDepartment };
export const anyone = () => true;
/** Someone who runs at least one department (or the company). Which department counts is checked per record. */
export const leads = (m) => canManageOrg(m) || (m?.managedDepartmentIds || []).length > 0;
export const isMe = (m, email) => !!email && String(m?.email || "").toLowerCase() === String(email).toLowerCase();
export const records = async (name) => { const c = await getOrgCollections(); return c[name] || c.db.collection(name); };
/** Whole days between a stored date (text or date) and now; negative when it is still ahead. */
export const daysSince = (at, now) => Math.floor((now.getTime() - new Date(at).getTime()) / DAY);
export const hoursSince = (at, now) => Math.floor((now.getTime() - new Date(at).getTime()) / 3600000);
export const before = (now, days) => new Date(now.getTime() - days * DAY).toISOString();
/** Today in the company's own time zone: an order due today isn't late because it is already tomorrow in London. */
export const todayOf = (ctx) => zonedDateKey(ctx.now, ctx.tz || "UTC");
/** The number or name a list shows for this record, so its line can be pointed out when somebody follows the link. */
const NAMES = ["orderNumber", "poNumber", "invoiceNumber", "ticketNumber", "number", "reference", "hostname", "fullName", "title", "name", "fileName", "filename", "label", "subject"];
export const nameOnScreen = (row) => { const k = NAMES.find((n) => typeof row[n] === "string" && row[n].trim().length >= 3); return k ? row[k].trim().slice(0, 80) : null; };
/** The calendar day of a stored value. A plain day ("2026-12-22", also stored as midnight) or a time written without a zone stays that day; a moment is the
 *  day it was in the company's time zone: 03:00 in London is still the evening before in New York. */
const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z)?$/; const MOMENT = /T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/;
export const dayKey = (v, tz) => { const s = v instanceof Date ? (Number.isNaN(v.getTime()) ? "" : v.toISOString()) : String(v || ""); return tz && MOMENT.test(s) && !PLAIN_DAY.test(s) && !Number.isNaN(Date.parse(s)) ? zonedDateKey(new Date(s), tz) : s.slice(0, 10); };
/** That day the way a person writes it: "Tue 22 Dec". */
export const on = (v, x) => day(dayKey(v, x.tz), x.now);
/** The same day inside a database query, for a stored moment such as "$createdAt". */
export const dayIn = (field, x) => ({ $dateToString: { date: { $dateFromString: { dateString: field } }, format: "%Y-%m-%d", timezone: x.tz || "UTC" } });
/** The same with the time: "Mon 21 Dec, 22:25", in the company's time zone. */
export const onAt = (v, x) => { const p = zonedParts(new Date(v), x.tz || "UTC"); return `${on(v instanceof Date ? v : new Date(v), x)}, ${String(p.hour % 24).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`; };
export const num = (key, label, dflt, min = 0, max = 365) => ({ key, label, type: "number", min, max, default: dflt });
export const setting = (ctx, wf, key) => (Number.isFinite(ctx.config?.[key]) ? ctx.config[key] : wf.config.find((f) => f.key === key).default);

const LIMIT = 200;
const inBranches = (m, p) => canManageOrg(m) || (p.warehouseIds || []).every((id) => allowedLocation(m, id));
const SEE = {
  department: (m, p) => (canManageOrg(m) || !p.departmentId || canAccessDepartment(m, p.departmentId)) && inBranches(m, p),
  company: () => true,
  branch: inBranches,
  person: (m, p) => (p.viewers || []).includes(String(m?.email || "").toLowerCase()),
};

/** A task lives in a department, so only someone who is in one (or runs the company) can open it. */
const reachable = (m, dept) => canManageOrg(m) || (dept && canAccessDepartment(m, dept)) || (m.departmentIds || []).length > 0;

/** Who does it, looked up once per scan for the same question: the person the record names when they still have access to it,
 *  else whoever may decide about it there. */
async function person(ctx, f, { doer, decider }) {
  const dept = sid(f.dept) || null; const branch = sid(f.branch) || null; const key = `${f.who || ""}|${dept || ""}|${branch || ""}|${JSON.stringify(f.inputs || {})}`; const memo = ctx.memo;
  if (!memo.has(key)) {
    const named = f.who ? await memberByEmail(ctx.orgId, f.who) : null; const ok = named && doer(named) && reachable(named, dept) && (!branch || allowedLocation(named, branch));
    memo.set(key, ok ? named.email : await responsible({ orgId: ctx.orgId, can: (m) => reachable(m, dept) && decider(m, { departmentId: dept, warehouseIds: branch ? [branch] : [], inputs: f.inputs }), warehouseId: branch }));
  }
  return memo.get(key);
}

/** Of the people chosen, those who may still see this record today: active, allowed in the module and in its department. */
export async function mayTell(ctx, { audience, dept }, list) {
  const out = []; for (const e of [...new Set(list.map((v) => String(v).toLowerCase()))]) { const k = `tell:${e}`; if (!ctx.memo.has(k)) ctx.memo.set(k, await memberByEmail(ctx.orgId, e)); const m = ctx.memo.get(k); if (m && audience(m) && (!dept || canManageOrg(m) || canAccessDepartment(m, dept))) out.push(e); } return out.slice(0, 20);
}
/** The other things an owner can choose for a check that normally opens a task ("What happens", stored per workflow as `then`).
 *  -> { command, preview, expected, alternatives } or null: then the task is opened, so nothing is lost when a choice doesn't fit. */
async function instead(ctx, { f, wf, spec, who, hush, row, label }) {
  const then = ctx.then; if (!then?.type || then.type === "task") return null; const link = f.link || { view: spec.module }; const place = { view: link.view, section: link.section || null, recordId: sid(link.id) || null }; const now = clean(f.now || f.title, 200);
  const said = (command, one, after, expected) => ({ command, preview: { before: [now, "Nothing has been done yet"], after, ...(command.type === "message.send" ? { message: { to: command.args.to, subject: command.args.subject, text: command.args.text, replyTo: command.args.replyTo } } : {}) }, expected, alternatives: [{ key: "do", chosen: true, label: one, detail: after[0] }, { key: "leave", label: "Leave it", detail: spec.leave || "It stays as it is" }] });
  if (then.type === "fix") { if (!f.fix) return null; const { FIXES, RETRIES } = await import("../actions-more.js"); const retry = Object.hasOwn(RETRIES, f.fix.op); const x = (retry ? RETRIES : FIXES)[f.fix.op]; if (!x) return null; return said({ type: retry ? "job.retry" : "record.fix", args: { op: f.fix.op, id: sid(f.fix.id || row._id), name: clean(f.fix.name || label, 200), ...place } }, x.label, [x.done, x.detail], `${x.label}. ${x.detail}`); }
  if (then.type === "email") {
    if (!f.mail) return null; const [{ recipient }, { writtenBy }] = await Promise.all([import("../own-sources.js"), import("../mail.js")]); const to = await recipient({ orgId: ctx.orgId, source: f.mail.source, recordId: sid(row._id) }); if (!to) return null; const me = await ctx.memo.get("me") || await writtenBy(ctx.orgId); ctx.memo.set("me", me);
    const text = f.mail.text({ name: to.name, company: me.company }); return said({ type: "message.send", args: { source: f.mail.source, to: to.email, subject: clean(f.mail.subject, 200), text, replyTo: me.replyTo, company: me.company, name: clean(label, 200), ...place, recordId: sid(row._id) } }, "Send the email", [`One email to ${to.email}`, "You read the exact words first"], "The email is sent once, exactly as you read it here.");
  }
  if (then.type === "notify") { const to = await mayTell(ctx, { audience: wf.audience, dept: sid(f.dept) || null }, [...(then.to || []), ...(then.owner && who ? [who] : [])]); if (!to.length) return null; return said({ type: "people.notify", args: { to, title: clean(f.title, 200), body: clean([then.text, hush ? null : f.summary].filter(Boolean).join(" "), 1000), urgent: ["URGENT", "HIGH"].includes(f.priority), ...place } }, "Tell people in Inaya", [`A message to ${to.length === 1 ? to[0] : `${to.length} people`}`, "They open the record from the message"], "The people you chose get one message in Inaya. The record itself isn't changed."); }
  if (then.type === "whatif") { const { twinOf, twinCommand } = await import("../twin.js"); const q = await twinOf(ctx.orgId, f.type || spec.recordType, sid(row._id)); return q ? said(twinCommand(q, place), "Run a What-If check", [q.ask, "The answer is saved in What-If Studio"], "Inaya looks at the linked records and tells you what would be hit. Nothing is changed.") : null; }
  if (then.type === "automation") { const input = { check: wf.key, module: spec.module, record: { type: f.type || spec.recordType || spec.module.toUpperCase(), id: sid(row._id), ...(hush ? {} : { name: label }) }, responsible: who, ...(hush ? {} : { title: clean(f.title, 200), summary: clean(f.summary, 600), facts: Object.fromEntries((f.facts || []).slice(0, 12).map(([k, v]) => [k, clean(v, 160)])) }) }; return said({ type: "automation.start", args: { workflowId: then.automationId, name: then.automationName, input } }, `Start "${then.automationName}"`, [`Your automation "${then.automationName}" runs once`, "It gets the details of this record"], "Your own automation is started once for this record. What it does is set in Automations."); }
  return null;
}

export function watch(spec) {
  const scope = spec.scope || "department"; const audience = spec.audience || canManageOrg; const approver = spec.approver || audience; const sees = spec.sees || SEE[scope];
  // a department manager decides about their own department's records only
  const decides = spec.decides || (approver === leads ? (m, p) => sees(m, p) && (canManageOrg(m) || (!!p.departmentId && isDepartmentManager(m, p.departmentId))) : sees); const decider = (m, p) => approver(m) && decides(m, p);
  const wf = {
    action: "task.open", recheckHours: 72, config: [], owner: "Module manager", ...spec, rule: spec.rule || `${spec.key.replace(/[._]/g, "-")}-v1`, modules: spec.modules || [spec.module], scope, audience, approver, canSee: sees, canApproveFinding: decides, sees: undefined, decides: undefined, from: undefined, each: undefined, prepare: undefined,
    async detect(ctx) {
      const get = (key) => setting(ctx, wf, key); const x = { ...ctx, get, today: todayOf(ctx), since: (days) => (ctx.caseKey ? "" : before(ctx.now, days)), memo: new Map() }; const limit = ctx.limit || LIMIT;
      const src = await spec.from(x); if (!src) return { findings: [], checked: 0 }; let rows; let nextCursor = null;
      if (src.rows) { rows = ctx.caseKey ? src.rows.filter((r) => String(r._id) === ctx.caseKey) : src.rows; if (!ctx.caseKey) nextCursor = src.next || null; }
      else {
        const id = (v) => (src.textId ? v : oid(v)); const at = ctx.caseKey ? id(ctx.caseKey) : ctx.cursor ? { $gt: id(ctx.cursor) } : null; const q = at ? { $and: [src.q, { _id: at }] } : src.q; if (ctx.caseKey && !at) return { findings: [], checked: 0 };
        rows = await src.c.find(q, src.project ? { projection: src.project } : {}).sort({ _id: 1 }).limit(ctx.caseKey ? 1 : limit).toArray(); if (!ctx.caseKey && rows.length === limit) nextCursor = String(rows.at(-1)._id);
      }
      if (!rows.length) return { findings: [], nextCursor, checked: 0 }; const extra = spec.prepare ? await spec.prepare(rows, x) : null; const findings = [];
      for (const row of rows) { const f = await spec.each(row, x, extra); if (f) { const done = await finish(x, row, f); if (done) findings.push(done); } }
      return { findings, nextCursor, checked: rows.length };
    },
    /** Why a case is over: a removed record isn't a success. */
    async resolution(ctx) {
      if (spec.resolution) { const r = await spec.resolution(ctx); if (r) return r; }
      const src = await spec.from({ ...ctx, get: (key) => setting(ctx, wf, key), today: todayOf(ctx), since: () => "", memo: new Map() }); if (!src?.c) return null;
      const row = await src.c.findOne({ _id: src.textId ? ctx.caseKey : oid(ctx.caseKey) }, { projection: { deletedAt: 1, status: 1 } });
      if (!row || row.deletedAt) return { state: "GONE", label: "Record removed", detail: "The record this was about was deleted.", achieved: null };
      if (/^cancell?ed$/i.test(String(row.status || "")) && !spec.cancelledIsFine) return { state: "SOURCE_CANCELLED", label: "Record cancelled", detail: "The record this was about was cancelled, so nothing more is needed.", achieved: null };
      return null;
    },
  };
  async function finish(ctx, row, f) {
    const branches = (f.branches || (f.branch ? [f.branch] : [])).map(sid); if (ctx.locations?.length && branches.length && !branches.some((id) => ctx.locations.includes(id))) return null; // the owner limited this workflow to certain branches
    const who = await person(ctx, f, { doer: spec.doer || audience, decider }); if (scope === "person" && (!f.who || who !== String(f.who).toLowerCase())) return null; // it is theirs alone: nobody else is asked
    const label = f.label || spec.label; const source = { type: f.type || spec.recordType || spec.module.toUpperCase(), id: String(row._id), label }; const hush = f.private ?? spec.sensitive ?? scope === "person"; const t = f.task || {}; const due = typeof t.due === "string" ? { dueDate: t.due < ctx.today ? ctx.today : t.due } : { dueInDays: t.due ?? 3 };
    const args = { title: clean(t.title || f.title, 200), description: clean(t.description || f.summary, 1500), assigneeEmail: who, departmentId: sid(f.dept) || null, ...due, priority: t.priority || (f.priority === "URGENT" ? "URGENT" : f.priority === "HIGH" ? "HIGH" : "MEDIUM"), private: !!hush };
    const link = hush || !f.link ? f.link : { ...f.link, find: f.link.find || nameOnScreen(row) }; const step = f.command ? null : await instead(ctx, { f, wf, spec, who, hush, row, label }); const facts = (f.facts || []).map(([lab, value, detail]) => ({ label: lab, value: clean(value, 160), detail: detail ? clean(detail, 400) : null, link, source: { type: source.type, id: source.id, at: f.at ? new Date(f.at).toISOString() : null } }));
    return { caseKey: String(row._id), departmentId: sid(f.dept) || null, warehouseIds: branches, viewers: scope === "person" ? [who] : null, eventAt: f.at ? new Date(f.at).toISOString() : null, priority: f.priority || "MEDIUM", source, title: clean(f.title, 200), summary: clean(f.summary, 600), inputs: f.inputs || {}, material: f.material || { title: f.title }, evidence: facts, cautions: f.cautions || [],
      command: (typeof f.command === "function" ? await f.command(who) : f.command) || step?.command || { type: "task.open", args },
      preview: f.preview || step?.preview || { before: [clean(f.now || f.title, 200), "Nobody has been asked to look at it"], after: [`One ${hush ? "private " : ""}task for ${who}`, spec.done] },
      expected: f.expected || step?.expected || `One task is opened. ${spec.nothing || "The record itself isn't changed."}`,
      alternatives: f.alternatives || step?.alternatives || [{ key: "task", chosen: true, label: "Open a task", detail: `For ${who}, due ${due.dueDate ? day(due.dueDate) : due.dueInDays ? `${plural(due.dueInDays, "day")} after approval` : "the same day"}` }, { key: "leave", label: "Leave it", detail: spec.leave || "It stays as it is" }] };
  }
  return wf;
}

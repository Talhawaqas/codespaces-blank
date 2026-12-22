// test/_erx-fixtures.mjs -- one acceptance run for every module workflow (ERX SOW 2 "each wave must prove ...", 8).
// Real MongoDB, real membership rules, the real engine. A case only says which record needs attention, who may decide and
// how the record gets back in order; the same checks then run for every module:
//   off            nothing is scanned, proposed or written
//   found once     exactly one action for the record that needs it, none for the one that is in order; no broken text
//   boundaries     another company, another department and people without the role can't see it or approve it
//   approved once  two people at the same moment give one task, for the right person, private where it must be
//   no repeat      checking again adds nothing
//   outcome        the action only counts as solved once the module's own record is in order; then nothing is found again
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { ccol } from "../src/lib/commerce/store.js";
import { K, mutateSettings, ensureErxIndexes } from "../src/lib/erx/store.js";
import { getWorkflow, HERE } from "../src/lib/erx/registry.js";
import * as E from "../src/lib/erx/engine.js";
import * as I from "../src/lib/erx/inbox.js";
import { zonedDateKey } from "../src/lib/engagement/time.js";

export const RUN = randomBytes(3).toString("hex"); const orgIds = []; export const id = () => new ObjectId();
export const ago = (days) => new Date(Date.now() - days * 86400000).toISOString(); export const ahead = (days) => ago(-days); export const onDay = (days) => ahead(days).slice(0, 10);
let c, x, db; const extra = new Set();
/** Collections a case writes to that aren't in the shared list, so the run cleans up after itself. */
export const uses = (...names) => names.forEach((n) => extra.add(n));

const zoneOf = () => process.env.ERX_TZ || "UTC"; /** Today where the company is. */ export const today = () => zonedDateKey(new Date(), zoneOf());
/** ERX_TZ runs every case for a company somewhere else, for example ERX_TZ=America/New_York. */
export async function company(label, { org = {}, people = {}, zone = process.env.ERX_TZ } = {}) {
  const now = new Date().toISOString(); const orgId = (await c.orgs.insertOne({ name: `Harbor ${label}`, createdAt: ago(400), ...org, features: { FEATURE_ERX: true, ...(org.features || {}) } })).insertedId; orgIds.push(orgId);
  if (zone) await x.updateOne({ orgId, kind: "c_settings" }, { $set: { "settings.timezone": zone }, $setOnInsert: { createdAt: now } }, { upsert: true });
  const dept = async (name) => (await c.departments.insertOne({ orgId, name, createdAt: ago(300), createdByEmail: "x" })).insertedId; const A = await dept("Operations"), B = await dept("Other");
  const team = {}; const add = async (name, f) => { const email = `erx-${RUN}-${label}-${name}@example.test`.toLowerCase(); await c.orgMembers.insertOne({ orgId, email, name, role: "member", status: "active", departmentIds: [], managedDepartmentIds: [], joinedAt: ago(200 - Object.keys(team).length), ...f }); team[name] = email; return email; };
  await add("owner", { role: "owner" }); await add("lead", { departmentIds: [A], managedDepartmentIds: [A] }); await add("worker", { departmentIds: [A] }); await add("outsider", { departmentIds: [B], managedDepartmentIds: [B] });
  const s = { orgId, oid: String(orgId), A, B, team, c, x, db, now, who: (n) => c.orgMembers.findOne({ orgId, email: team[n] }), set: {} }; for (const [n, f] of Object.entries(people)) { const v = typeof f === "function" ? f(s) : f; if (team[n]) { await c.orgMembers.updateOne({ orgId, email: team[n] }, { $set: v }); } else await add(n, { departmentIds: [A], ...v }); }
  s.put = async (name, doc) => { const col = c[name] || db.collection(name); extra.add(col.collectionName); const d = { orgId, createdAt: ago(60), updatedAt: ago(60), deletedAt: null, ...doc }; for (const k of Object.keys(d)) if (d[k] === undefined) delete d[k]; return (await col.insertOne(d)).insertedId; };
  s.edit = async (name, _id, set) => { const r = await (c[name] || db.collection(name)).updateOne({ _id }, { $set: set }); assert.equal(r.matchedCount, 1, `nothing to change in ${name}`); };
  s.warehouse = (name, departmentId = A) => s.put("warehouses", { departmentId, name }); s.contact = (name, f = {}) => s.put("crmContacts", { departmentId: A, type: "CUSTOMER", name, email: `${name.replace(/\W/g, "").toLowerCase()}@example.test`, createdByEmail: team.owner, ...f });
  return s;
}
export const proposals = (s, key, st) => x.find({ orgId: s.orgId, kind: K.proposal, workflow: key, ...(st ? { xStatus: st } : {}) }).sort({ createdAt: 1 }).toArray();
export const turnOn = (s, key, over = {}) => assert.ok(getWorkflow(key), `${key} isn't registered`) ?? mutateSettings(s.oid, s.team.owner, (v) => ({ ...v, workflows: { ...v.workflows, [key]: { mode: "APPROVE", ...over } } }));
const clean = (t, where) => { const v = typeof t === "string" ? t : JSON.stringify(t ?? ""); assert.doesNotMatch(v, /undefined|\bNaN\b|\[object |Invalid|unknown date|\bnull\b(?=[^,}\]])/, `${where}: ${v.slice(0, 300)}`); };

/** Everything a person reads on an action. Dates are written as "Tue 22 Dec", never as 2026-12-22. */
export const readable = (p) => [p.title, p.summary, ...(p.evidence || []).flatMap((e) => [e.label, e.value, e.detail]), ...(p.cautions || []).map((x) => x.text), ...(p.missing || []).map((x) => x.text), ...(p.alternatives || []).flatMap((o) => [o.label, o.detail]), ...(p.preview?.before || []), ...(p.preview?.after || []), ...(p.workings || []).flatMap((w) => [w.formula, w.value]), p.command?.args?.title, p.command?.args?.description].filter((t) => typeof t === "string");
export const noRawDates = (p) => { for (const t of readable(p)) assert.doesNotMatch(t, /\b20\d\d-\d\d-\d\d/, `a date nobody would write: ${t}`); };

export async function runCase(k) {
  const wf = getWorkflow(k.key); assert.ok(wf, `${k.key} isn't registered`); const s = await company(k.key.replace(/\W/g, "-") + (k.name ? `-${k.name}` : ""), { org: k.org, people: k.people }); const other = await company(`${k.key.replace(/\W/g, "-")}-o`, { org: k.org }); const by = k.by || "lead"; const n = k.count || 1; const want = k.outcome || "ACHIEVED";
  const seeded = await k.seed(s); const caseKey = String(seeded instanceof ObjectId || typeof seeded === "string" ? seeded : seeded.id); const scan = (z = s) => E.scanCompany({ orgId: z.oid });
  let r = await scan(); assert.equal((await proposals(s, k.key)).length, 0, "off means off");
  await turnOn(s, k.key, { config: k.config || {} }); await turnOn(other, k.key); if (k.other) await k.other(other); await scan(other); assert.equal((await proposals(other, k.key)).length, 0, "another company's records aren't its business");
  r = await scan(); assert.deepEqual(r.errors, []); let list = await proposals(s, k.key); assert.equal(list.length, n, `found ${list.map((p) => p.title).join(" | ") || "nothing"}`); let p = list.find((q) => q.caseKey === caseKey); assert.ok(p, `the action is about ${caseKey}, got ${list.map((q) => q.caseKey)}`); assert.equal(p.xStatus, "OPEN", p.missing?.map((m) => m.text).join());
  if (k.title) assert.match(p.title, k.title); for (const f of ["title", "summary", "expected", "evidence", "cautions", "alternatives", "preview", "source"]) clean(p[f], f); clean(p.command?.args?.title, "task title"); clean(p.command?.args?.description, "task text"); noRawDates(p); assert.ok(p.evidence.length > 0 && p.evidence.every((e) => e.link?.view), "evidence links to the module"); assert.equal(p.module, wf.module);
  // who sees it
  const get = async (who, z = s) => E.getProposal({ orgId: z.oid, membership: await z.who(who), proposalId: String(p._id) }); const nobody = k.blocked || ["outsider"];
  for (const who of nobody) { assert.equal(await get(who), null, `${who} must not see it`); const box = await I.inbox({ orgId: s.oid, membership: await s.who(who) }); assert.equal(box.items.length, 0); assert.equal(box.counts.waiting, 0, "not even in the numbers"); }
  assert.equal(await E.getProposal({ orgId: other.oid, membership: await other.who("owner"), proposalId: String(p._id) }), null, "another company"); assert.ok(await get(by), `${by} sees it`);
  const box = await I.inbox({ orgId: s.oid, membership: await s.who(by) }); assert.ok(box.items.some((a) => a.id === String(p._id))); const strip = await I.moduleActions({ orgId: s.oid, membership: await s.who(by), module: wf.module }); assert.ok(strip.on && strip.items.some((a) => a.id === String(p._id)), "the module's own screen shows it");
  const approve = async (who, q = p) => E.approve({ orgId: s.oid, membership: await s.who(who), email: s.team[who], proposalId: String(q._id), version: q.version }); const written = () => c.tasks.countDocuments({ orgId: s.orgId, "origin.source": "inaya-action" });
  for (const who of [...nobody, ...(k.cantApprove || [])]) { const a = await approve(who); assert.ok(a.error, `${who} must not approve`); } if (k.cantApprove) for (const who of k.cantApprove) assert.ok(await get(who), `${who} may look`); assert.equal(await written(), 0);
  if (k.before) await k.before(s, p);
  // two clicks at once: one record
  const both = await Promise.all([approve(by), approve(by)]); assert.ok(both.some((a) => !a.error), JSON.stringify(both.map((a) => a.error))); [p] = (await proposals(s, k.key)).filter((q) => String(q._id) === String(p._id)); assert.ok(["TRACKING", "CLOSED"].includes(p.xStatus), p.error?.message || p.xStatus); assert.ok(p.receipt?.id);
  let task = null; if (p.command.type === "task.open") { assert.equal(await written(), 1, "one task"); task = await c.tasks.findOne({ _id: new ObjectId(p.receipt.id) }); if (k.assignee) assert.equal(task.assigneeEmail, s.team[k.assignee], "goes to the responsible person"); assert.equal(task.visibility === "PRIVATE", !!k.private, "private where it must be"); assert.equal(task.origin.actionNumber, p.number); assert.ok(task.dueDate >= zonedDateKey(new Date(s.now), zoneOf()), "not due before today, where the company is"); }
  if (k.approved) await k.approved(s, p, task); await scan(); assert.equal((await proposals(s, k.key)).length, n, "checking again adds nothing"); if (task) assert.equal(await written(), 1);
  // the result comes back from the module
  if (k.taskOnly) { await E.trackCompany({ orgId: s.oid }); assert.equal((await proposals(s, k.key, "TRACKING")).length, 1, "a task alone doesn't solve it"); }
  if (k.finishTask) await c.tasks.updateOne({ _id: task._id }, { $set: { status: "DONE", updatedAt: new Date().toISOString() } }); if (k.fix) await k.fix(s, seeded, p); await E.trackCompany({ orgId: s.oid }); [p] = (await proposals(s, k.key)).filter((q) => String(q._id) === String(p._id)); assert.equal(p.outcome?.state, want, `${p.outcome?.label}: ${p.outcome?.detail}`); assert.equal(p.xStatus, k.stays ? "TRACKING" : "CLOSED"); if (want === "ACHIEVED") assert.equal(p.outcome.achieved, true);
  await scan(); assert.equal((await proposals(s, k.key)).length, n, "solved: nothing new"); return s;
}

export function suite(cases, { more = null } = {}) {
  before(async () => { await ensureOrgIndexes(); await ensureErxIndexes(); c = await getOrgCollections(); x = await ccol(); db = c.orgs.db ?? (await mongoClientPromise).db("inaya_network_corporate"); });
  after(async () => { for (const n of new Set([...extra, "orgs"])) await db.collection(n).deleteMany({ testRun: RUN }); // records a case wrote for someone else (a partner company, the help desk)
    const o = { orgId: { $in: orgIds } }; const text = { orgId: { $in: orgIds.map(String) } }; for (const n of ["orgMembers", "departments", "projects", "tasks", "orgActivity", "auditChainEntries", "auditChainHeads", "businessEvents"]) await c[n]?.deleteMany(o); for (const n of extra) { await db.collection(n).deleteMany(o); await db.collection(n).deleteMany(text); } await x.deleteMany(o); await db.collection("notifications").deleteMany(o); await c.orgs.deleteMany({ _id: { $in: orgIds } }); await (await mongoClientPromise).close(); });
  for (const k of cases) if (!k.only || HERE.has(k.only)) test(`${k.key}${k.name ? ` (${k.name})` : ""}: found once, right people only, one task, solved when the record is`, { timeout: 60000 }, () => runCase(k)); if (more) more();
}

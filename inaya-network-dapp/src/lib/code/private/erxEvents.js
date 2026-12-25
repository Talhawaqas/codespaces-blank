// src/lib/code/private/erxEvents.js -- what ERX may know about Inaya Code (DevOps SOW 8). Business OS only.
//
// Switch: INAYA_CODE_ERX=on (needs INAYA_CODE_RUNNERS=on) AND an owner or admin of the company said yes ("Tell ERX"). Without both nothing
// is written and every rule finds nothing. The whole contract, in rows of _meta:
//   codeErx:<orgId>                 { on, v, by, at }                      the company's yes. `v` goes up with every change
//   codeEvent:<orgId>:<type>:<id>   { e, mark }                            one event: { v, orgId, repoId, id, type, status, at, by }
//   codeGoal:<id>                   { said (signed), name (encrypted), map } a date the company plans: a milestone or a security review
// An event has random numbers, a kind, a state, a time and the member. Never source, names, branches, notes, logs or secrets.
// `mark` is a seal made with a server key over the exact event. An event counts only for the company in it, for 14 days, while `v` is
// the company's present yes, and it is only a hint: before anything is proposed or done, the rule looks at the job itself again.
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { accessOf, isManager, keysOf, saidByMe } from "./collab.js";
import { runnersOn } from "./runServer.js";
import { clean, hashOf, readIt } from "./statements.js";
import { sha256Hex } from "./core.js";

export const erxOn = () => runnersOn() && process.env.INAYA_CODE_ERX === "on" && !!process.env.INTEGRATION_ENCRYPTION_KEY;
export const EVENTS = { "build.failed": "failed", "deploy.failed": "failed", "release.waiting": "approval" }; // the rules need no more, so nothing else is kept
export const RULES = ["code.build_failed", "code.release_waiting", "code.milestone_overdue", "code.security_review"];
const DAY = 86400_000; export const FRESH_DAYS = 14; const MAX_GOALS = 100; const HEX32 = /^[0-9a-f]{32}$/;
const key = () => Buffer.from(hkdfSync("sha256", Buffer.from(process.env.INTEGRATION_ENCRYPTION_KEY), Buffer.alloc(0), Buffer.from("inaya-code-erx-event-v1"), 32));
const FIELDS = ["v", "orgId", "repoId", "id", "type", "status", "at", "by"];
export const markOf = (e) => createHmac("sha256", key()).update(JSON.stringify(FIELDS.map((k) => e[k]))).digest("hex");
const same = (a, b) => typeof a === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const yesOf = async (items, orgId) => { const s = erxOn() ? await items.findOne({ _id: `codeErx:${orgId}` }) : null; return s?.on ? s : null; };
/** Called by the builds server when something happened. The same event twice is one row. */
export async function receive(items, { orgId, repoId, id, type, at, by }, now = new Date()) {
  orgId = String(orgId); const yes = Object.hasOwn(EVENTS, type) && (await yesOf(items, orgId)); if (!yes) return false; const e = { v: yes.v, orgId, repoId, id, type, status: EVENTS[type], at, by };
  await items.deleteMany({ kind: "codeEvent", orgId, at: { $lt: new Date(+now - 2 * FRESH_DAYS * DAY).toISOString() } });
  try { await items.insertOne({ _id: `codeEvent:${orgId}:${type}:${id}`, kind: "codeEvent", orgId, at, e, mark: markOf(e) }); return true; } catch (x) { if (x?.code === 11000) return false; throw x; }
}
/** The events of one company that may be used now. Anything changed, copied from another company, old, from the future or from before the
 *  company's last yes is left out. */
export async function usable(items, orgId, types, now = new Date()) {
  orgId = String(orgId); const yes = await yesOf(items, orgId); if (!yes) return []; const from = new Date(+now - FRESH_DAYS * DAY).toISOString(); const to = new Date(+now + 5 * 60_000).toISOString();
  const l = await items.find({ kind: "codeEvent", orgId, at: { $gt: from } }).sort({ at: -1 }).limit(1000).toArray();
  return l.map((r) => ({ ...r.e, mark: r.mark, row: r._id })).filter((e) => types.includes(e.type) && e.orgId === orgId && e.v === yes.v && e.at > from && e.at < to && e.row === `codeEvent:${orgId}:${e.type}:${e.id}` && EVENTS[e.type] === e.status && same(e.mark, markOf(e))).map(({ mark, row, ...e }) => e);
}

/** The signed date plan behind a stored row, or null. `strict` also wants the signature of somebody who is a manager today. */
export async function provenGoal(row, vault, { strict = false } = {}) {
  const o = await readIt("goal", row?.said, { vaultId: vault?.vaultId, repoId: row?.repoId }); if (!o || o.goal !== row.id || o.state !== row.state || o.due !== row.due || o.kind !== row.type || o.map !== (row.map ? await sha256Hex(JSON.stringify(row.map)) : "")) return null;
  if (strict) { let k; try { k = keysOf({ vault, no: () => { throw new Error("no keys"); } }).get(o.by); } catch { return null; } if (!k?.manager || k.pub !== row.said.by) return null; } return o;
}

const on = (c) => (erxOn() && c.d.items && !c.space) || c.no(404, "ERX for Inaya Code is not switched on.", "OFF");
const CUR = /^[A-Z]{3}$/; const ID = /^[0-9a-f]{24}$/;
/** What a milestone turns into on an invoice draft. The person typed or chose every part of it; nothing comes from the project. */
function mapping(c, m) {
  if (m === null || m === undefined) return null; const { contactId, departmentId, currency, amount, text, days, ...rest } = Object(m);
  if (Object.keys(rest).length || !ID.test(contactId || "") || !ID.test(departmentId || "") || !CUR.test(currency || "") || typeof amount !== "number" || !(amount > 0) || amount > 1e9 || Math.round(amount * 100) !== Number((amount * 100).toFixed(4)) || typeof text !== "string" || text.trim().length < 3 || text.length > 200 || !Number.isInteger(days) || days < 0 || days > 180) c.no(400, "Choose the customer, the department, an amount and the words for the invoice.", "BAD_MAP"); return { contactId, departmentId, currency, amount, text: text.trim(), days };
}
export const erxActions = {
  async "erx.get"(c) { on(c); const s = await c.d.items.findOne({ _id: `codeErx:${c.orgId}` }); return { on: !!s?.on, at: s?.at || null }; },
  /** The company's yes or no. A no also removes the events. */
  async "erx.set"(c) {
    on(c); c.needManager(); const yes = !!c.body.on; if (yes) c.needLevel("devops"); const _id = `codeErx:${c.orgId}`; const was = await c.d.items.findOne({ _id });
    if (!!was?.on !== yes) { await c.d.items.updateOne({ _id }, { $set: { kind: "codeErx", orgId: String(c.orgId), on: yes, by: c.me, at: c.now }, $inc: { v: 1 } }, { upsert: true }); await c.log(yes ? "code.private.erx_on" : "code.private.erx_off"); }
    if (!yes) await c.d.items.deleteMany({ kind: "codeEvent", orgId: String(c.orgId) }); else await c.d.observe?.({ orgId: c.orgId, email: c.email, rules: RULES }); return { on: yes };
  },
  async "goal.list"(c) { on(c); const r = c.repo(); const l = await c.d.items.find({ kind: "codeGoal", repoId: r.id }).sort({ due: 1 }).limit(MAX_GOALS).toArray(); return { goals: l.map(({ id, said, name, map }) => ({ id, said, name, map: c.manager ? map || null : map ? {} : null })) }; },
  /** New, changed, reached or removed: always a sentence a manager signed on their own device, tied to the one before. */
  async "goal.set"(c) {
    on(c); c.needManager(); const r = c.repo(true); const keys = keysOf(c); const o = await saidByMe(c, "goal", c.body.said, r, keys); if (!keys.get(c.me).manager) c.no(403, "Your signing key isn't on the managers' list yet.", "KEY_NOT_CONFIRMED"); const _id = `codeGoal:${o.goal}`; const was = await c.d.items.findOne({ _id }); if (!was) c.needLevel("devops");
    if (was && was.repoId !== r.id) c.no(404, "This is no longer there.", "NOT_FOUND"); const map = mapping(c, c.body.map); if (o.map !== (map ? await sha256Hex(JSON.stringify(map)) : "") || (map && o.kind !== "milestone")) c.no(400, "The signature is not valid.", "BAD_SIGNATURE");
    if (o.v !== (was ? was.v + 1 : 1) || o.prev !== (was ? await hashOf(was.said) : "") || (!was && o.state !== "open")) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT"); if (was?.state === "done" && o.state === "done") c.no(409, "This was marked as done already.", "DONE");
    if (map && !(await c.d.mayInvoice?.({ orgId: c.orgId, member: c.member, map }))) c.no(403, "You can't make invoices for this customer and department.", "NO_FINANCE");
    if (o.state === "gone") { if (!was) c.no(404, "This is no longer there.", "NOT_FOUND"); await c.d.items.deleteOne({ _id, v: was.v }); await c.log("code.private.date_removed", { project: r.id, date: o.goal }); return { removed: true }; }
    const box = typeof c.body.name === "string" && c.body.name.length <= 2000 && /^\d{1,6}\.[\w-]{30,}$/.test(c.body.name) ? c.body.name : c.no(400, "The text is missing, too long or not encrypted."); const set = { said: clean(c.body.said), name: box, map, type: o.kind, due: o.due, state: o.state, v: o.v, at: c.now };
    if (was) { if (!(await c.d.items.updateOne({ _id, v: was.v }, { $set: set })).matchedCount) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT"); }
    else { if ((await c.d.items.countDocuments({ kind: "codeGoal", repoId: r.id })) >= MAX_GOALS) c.no(409, `A project can have ${MAX_GOALS} dates.`); await c.d.items.insertOne({ _id, kind: "codeGoal", orgId: String(c.orgId), repoId: r.id, id: o.goal, createdAt: c.now, ...set }); }
    await c.log(o.state === "done" ? "code.private.date_done" : "code.private.date_set", { project: r.id, date: o.goal, kind: o.kind, invoice: !!map }); return { v: o.v };
  },
};

/** For the ERX rules: the company's key record and which member may still open a project. null when this isn't switched on. */
export async function codeOf({ orgs, orgMembers, items, orgId, _id }) {
  if (!(await yesOf(items, String(orgId)))) return null; const vault = (await orgs.findOne({ _id }, { projection: { "code.vault": 1 } }))?.code?.vault; if (!vault) return null; const repos = new Map(vault.repos.filter((r) => !r.archived).map((r) => [r.id, r])); const people = new Map((await orgMembers.find({ orgId: _id, status: "active" }).limit(500).toArray()).filter((m) => !m.identityFrozenAt).map((m) => [String(m._id), m]));
  return { vault, repos, people, isManager, /** Their email, if they can still open this project. */ emailOf: (id, repoId) => { const m = people.get(String(id)); const r = repos.get(repoId); return m && r && accessOf(r, m) ? m.email : null; } };
}
export const isGoal = (v) => HEX32.test(String(v || ""));

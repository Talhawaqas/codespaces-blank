// src/lib/code/private/runServer.js -- builds and deployments, server side: a waiting list. It holds signed, encrypted jobs until a
// build machine of the customer fetches them. It can't start work, read a command, a log, a file or a secret. What it sees: random
// numbers, kinds, states, who and when.
//
// Switch: INAYA_CODE_RUNNERS=on (needs INAYA_CODE_REVIEWS=on). Turning it off stops everything at once: machines get no more work.
// No new collections. Rows in _meta:
//   codeRules:<repoId>    { rules (signed), sealed }                                   approved pipeline files and environments
//   codeRunner:<id>       { type, cert, keys, name, join, token, grant, paused, seenAt } one machine, for one project
//   codeSecret:<id>       { env, name, said (signed), boxes }                           a secret only the chosen machines can open
//   codeJob:<id>          { run, type, state, job (signed), sealed, needs, lock, approvals, result (signed), out, objects }
// States: waiting (for another task) -> queued -> assigned -> running -> succeeded | failed | cancelled | expired. A deployment starts
// in "approval". A build whose machine vanished is given out again, a deployment never: nobody knows how far it came.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { accessOf, isManager, keysOf, reviewsOn, saidByMe } from "./collab.js";
import { allows, clean, hashOf, readIt } from "./statements.js";
import { finishLater } from "../../finishLater.js";

export const runnersOn = () => reviewsOn() && process.env.INAYA_CODE_RUNNERS === "on";
const LEASE = 90_000; const HOUR = 3600_000; const DAY = 86400_000; const MAX_ACTIVE = 60; const MAX_MACHINES = 10; const MAX_SECRETS = 60; const KEEP_JOBS = 90 * DAY; const KEEP_FILES = 30 * DAY; const KEEP_DEPLOYS = 10;
const ACTIVE = ["waiting", "approval", "queued", "assigned", "running"]; const OPEN = ["assigned", "running"];
const HEX32 = /^[0-9a-f]{32}$/; const BOX = /^\d{1,6}\.[\w-]{30,}$/; const TOKEN = /^inr_([0-9a-f]{32})\.([\w-]{43})$/; const SEALED = /^(?:[\w-]{87}|[\w-]{1538})\.[\w-]{40,60000}$/;
const sha = (t) => createHash("sha256").update(String(t)).digest("hex"); const equal = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const on = (c) => (runnersOn() && c.d.items) || c.no(404, "Builds and deployments are not switched on.", "OFF");
const box = (c, v, max) => (typeof v === "string" && v.length <= max && BOX.test(v) ? v : c.no(400, "The text is missing, too long or not encrypted."));
const id32 = (c, v, what) => (HEX32.test(String(v || "")) ? String(v) : c.no(400, `Unknown ${what}.`));
const at = (c, ms) => new Date(+c.d.now() + ms).toISOString();

/** Join proof or machine token -> { orgId, runner, joining } or null. */
export async function machineAuth(raw, deps) {
  const m = TOKEN.exec(String(raw || "")); if (!m || !runnersOn() || !deps?.items) return null; const row = await deps.items.findOne({ _id: `codeRunner:${m[1]}`, kind: "codeRunner" }); if (!row) return null;
  if (!(await deps.orgs.findOne({ _id: row.orgId }, { projection: { _id: 1 } }))) return null; // companies and dApp spaces keep their machines in one collection: each side only knows its own
  const h = sha(m[2]);
  if (row.join && equal(row.join.hash, h) && row.join.until > deps.now().toISOString()) return { orgId: String(row.orgId), runner: row, joining: true }; return row.token && equal(row.token, h) ? { orgId: String(row.orgId), runner: row } : null;
}
export const JOIN_ACTIONS = new Set(["runner.open", "runner.join"]);
export const MACHINE_ACTIONS = new Set(["runner.me", "job.next", "job.beat", "job.done", "head", "branch.get", "obj.info", "obj.get", "obj.start", "obj.put", "obj.parts", "obj.finish"]);

const rulesRow = (c, r) => c.d.items.findOne({ _id: `codeRules:${r.id}` });
const rulesOf = async (c, r) => { const x = await rulesRow(c, r); return x ? { ...JSON.parse(x.rules.body), raw: x } : { v: 0, defs: [], envs: [], raw: null }; };
const machine = async (c, r, id) => (await c.d.items.findOne({ _id: `codeRunner:${id32(c, id, "machine")}`, repoId: r.id, kind: "codeRunner" })) || c.no(404, "This machine is no longer there.", "NOT_FOUND");
const machineView = ({ id, type, cert, keys, name, grant, paused, seenAt, createdAt, about, join }) => ({ id, type, cert, keys: keys || null, name, joined: !!keys, epoch: grant?.epoch ?? null, paused: !!paused, seenAt: seenAt || null, createdAt, about: about || null, ...(join ? { joinUntil: join.until } : {}) });
const proof = (m) => (m ? { id: m.id, cert: m.cert, keys: m.keys } : null);
const job = async (c, r, id) => (await c.d.items.findOne({ _id: `codeJob:${id32(c, id, "job")}`, repoId: r.id })) || c.no(404, "This is no longer there.", "NOT_FOUND");
const view = (x) => ({ id: x.id, run: x.run, type: x.type, state: x.state, check: x.check, trigger: x.trigger, by: x.by, commit: x.commit, env: x.env, target: x.target, needs: x.needs, job: x.job, sealed: x.sealed, approvals: x.approvals || [], need: x.need || 0, attempt: x.attempt, result: x.result || null, out: x.out || null, machine: x.lock?.runner || null, reason: x.reason || null, cancel: !!x.cancel, gone: !!x.gone, createdAt: x.createdAt, startedAt: x.startedAt || null, endedAt: x.endedAt || null });
const put = async (c, x, set, more = {}) => (await c.d.items.updateOne({ _id: x._id, rev: x.rev, ...more }, { $set: { ...set, updatedAt: c.now }, $inc: { rev: 1 } })).matchedCount > 0;
const tell = (c, x, what, to) => { const l = [...new Set(to || [x.by])].filter((m) => m && m !== c.me); if (l.length) finishLater(Promise.resolve(c.d.tell?.({ orgId: c.orgId, memberIds: l, what })).catch(() => {})); };
/** For ERX: what happened, in random numbers. The receiver decides whether it is switched on. */
const event = (c, x, type) => Promise.resolve(c.d.event?.({ orgId: c.orgId, repoId: x.repoId, id: x.id, type, at: c.now, by: x.by })).catch((e) => console.error("inaya-code event failed:", e?.message));
const bosses = (c) => JSON.parse(c.vault.trust.chain.at(-1).body).list.map(([id]) => id).filter((id) => id !== "recovery");

/** Brings the list up to date: vanished machines, jobs that are too old, tasks whose turn it is. No clock of its own is needed. */
async function settle(c, r) {
  let l = await c.d.items.find({ kind: "codeJob", repoId: r.id, state: { $in: ACTIVE } }).sort({ createdAt: 1 }).limit(200).toArray(); if (!l.length) return l; let moved = false;
  for (const x of l) {
    if (OPEN.includes(x.state) && x.lock.until < c.now) {
      if (x.cancel) moved = (await put(c, x, { state: "cancelled", endedAt: c.now, reason: "asked" })) || moved;
      else if (x.type === "build" && x.attempt <= x.retry && x.until > c.now) moved = (await put(c, x, { state: "queued", lock: null, reason: "lost" })) || moved;
      else if (await put(c, x, { state: "failed", endedAt: c.now, reason: "lost" })) { moved = true; tell(c, x, x.type === "build" ? "build_failed" : "deploy_failed"); await event(c, x, x.type === "build" ? "build.failed" : "deploy.failed"); }
    } else if (!OPEN.includes(x.state) && x.until < c.now) moved = (await put(c, x, { state: "expired", endedAt: c.now, reason: "late" })) || moved;
  }
  const waiting = l.filter((x) => x.state === "waiting"); if (waiting.length) {
    const ids = [...new Set(waiting.flatMap((x) => x.needs))]; const state = new Map((await c.d.items.find({ _id: { $in: ids.map((i) => `codeJob:${i}`) } }).limit(400).toArray()).map((x) => [x.id, x.state]));
    for (const x of waiting) { const s = x.needs.map((i) => state.get(i)); if (s.every((v) => v === "succeeded")) moved = (await put(c, x, { state: "queued" })) || moved; else if (s.some((v) => !v || ["failed", "cancelled", "expired"].includes(v))) moved = (await put(c, x, { state: "cancelled", endedAt: c.now, reason: "needs" })) || moved; }
  }
  if (moved && waiting.length) return settle(c, r); if (moved) l = await c.d.items.find({ kind: "codeJob", repoId: r.id, state: { $in: ACTIVE } }).sort({ createdAt: 1 }).limit(200).toArray(); return l;
}
/** The people whose yes counts for this deployment today. The machine counts again by itself. */
async function yeses(c, r, x, rules, keys) {
  const e = rules.envs.find((v) => v.env === x.env); if (!e) return { good: 0, need: 1 }; const j = JSON.parse(x.job.body); const live = new Map((await c.d.orgMembers.find({ orgId: c._id, status: "active" }).limit(500).toArray()).filter((m) => !m.identityFrozenAt).map((m) => [String(m._id), m])); const good = new Set();
  for (const s of x.approvals || []) { const a = await readIt("release", s, { vaultId: c.vault.vaultId, repoId: r.id }); const m = a && live.get(a.by); const k = a && keys.get(a.by); if (a?.ok && allows(a, j, c.now) && m && k?.pub === s.by && accessOf(r, m) === "write" && (e.who === "all" || (k.manager && isManager(m))) && (a.by !== x.by || e.self)) good.add(a.by); } return { good: good.size, need: e.need };
}
/** The signed results of required checks for one version, for whoever has to count them: this server before a merge, and every device. */
export async function checksFor(c, r, commit) {
  if (!runnersOn() || !c.d.items) return []; const l = await c.d.items.find({ kind: "codeJob", repoId: r.id, commit, type: "build", state: { $in: ["succeeded", "failed"] } }).sort({ createdAt: -1 }).limit(100).toArray(); const done = l.filter((x) => x.result); const ids = [...new Set(done.map((x) => JSON.parse(x.result.body).runner))];
  const m = new Map((await c.d.items.find({ _id: { $in: ids.map((i) => `codeRunner:${i}`) }, kind: "codeRunner" }).limit(50).toArray()).map((x) => [x.id, x])); return done.map((x) => ({ result: x.result, runner: proof(m.get(JSON.parse(x.result.body).runner)) })).filter((x) => x.runner);
}

export const runActions = {
  /* ---- for people ---- */
  async "pipe.get"(c) {
    on(c); const r = c.repo(); const rules = await rulesRow(c, r); const machines = await c.d.items.find({ kind: "codeRunner", repoId: r.id }).limit(MAX_MACHINES * 2).toArray(); const secrets = await c.d.items.find({ kind: "codeSecret", repoId: r.id }).limit(MAX_SECRETS).toArray();
    return { rules: rules ? { rules: rules.rules, sealed: rules.sealed } : null, runners: machines.map(machineView), secrets: secrets.map(({ id, name, said }) => ({ id, name, said })) };
  },
  async "rules.set"(c) {
    on(c); c.needManager(); const r = c.repo(true); const keys = keysOf(c); const o = await saidByMe(c, "rules", c.body.rules, r, keys); if (!keys.get(c.me).manager) c.no(403, "Your signing key isn't on the managers' list yet.", "KEY_NOT_CONFIRMED"); const was = await rulesRow(c, r); const v = was ? JSON.parse(was.rules.body).v : 0;
    if (o.v !== v + 1 || o.prev !== (was ? await hashOf(was.rules) : "")) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT"); if (o.envs.some((e) => !(r.guards || []).includes(e.branch))) c.no(400, "An environment needs a protected branch.", "NO_BRANCH"); const old = was ? JSON.parse(was.rules.body) : { defs: [], envs: [] }; if (o.defs.some((x) => !old.defs.includes(x)) || o.envs.some((x) => !old.envs.some((y) => y.env === x.env))) c.needLevel("devops"); const set = { rules: clean(c.body.rules), sealed: box(c, c.body.sealed, 20_000), v: o.v, at: c.now };
    if (was) { const u = await c.d.items.updateOne({ _id: was._id, v }, { $set: set }); if (!u.matchedCount) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT"); } else await c.d.items.insertOne({ _id: `codeRules:${r.id}`, kind: "codeRules", orgId: c._id, repoId: r.id, ...set });
    await c.log("code.private.build_rules", { project: r.id, v: o.v, files: o.defs.length, environments: o.envs.length }); return { v: o.v };
  },
  async "runner.create"(c) {
    on(c); c.needManager(); c.needLevel("devops"); const r = c.repo(true); const keys = keysOf(c); const o = await saidByMe(c, "runner", c.body.cert, r, keys); if (!keys.get(c.me).manager) c.no(403, "Your signing key isn't on the managers' list yet.", "KEY_NOT_CONFIRMED"); if (o.v !== 1 || o.prev || o.off || +new Date(o.until) - +c.d.now() > HOUR + 15 * 60_000 || Number(c.body.epoch) !== c.vault.epoch) c.no(400, "The signature is not valid.", "BAD_SIGNATURE");
    if (!/^[\w-]{43}$/.test(c.body.proof || "") || typeof c.body.bundle !== "string" || !/^[\w-]{100,60000}$/.test(c.body.bundle)) c.no(400, "The key details are not valid."); await c.d.items.deleteMany({ kind: "codeRunner", repoId: r.id, unused: true, joinUntil: { $lt: c.now } });
    if ((await c.d.items.countDocuments({ kind: "codeRunner", repoId: r.id })) >= MAX_MACHINES) c.no(409, `A project can have ${MAX_MACHINES} machines.`); if (await c.d.items.findOne({ _id: `codeRunner:${o.runner}` })) c.no(409, "Try again.", "CONFLICT");
    await c.d.items.insertOne({ _id: `codeRunner:${o.runner}`, kind: "codeRunner", orgId: c._id, repoId: r.id, id: o.runner, type: o.kind, cert: clean(c.body.cert), name: box(c, c.body.name, 2000), unused: true, joinUntil: o.until, join: { hash: sha(c.body.proof), bundle: c.body.bundle, until: o.until }, grant: { epoch: c.vault.epoch, box: null }, createdAt: c.now }); await c.log("code.private.machine_added", { project: r.id, machine: o.runner, kind: o.kind }); return { id: o.runner };
  },
  /** Ends a machine. Whatever it was doing is stopped, and its secrets are removed. */
  async "runner.off"(c) {
    on(c); c.needManager(); const r = c.repo(true); const m = await machine(c, r, c.body.id); const o = await saidByMe(c, "runner", c.body.cert, r, keysOf(c)); if (o.runner !== m.id || !o.off || o.prev !== (await hashOf(m.cert))) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT");
    await c.d.items.updateOne({ _id: m._id }, { $set: { kind: "codeRunnerOff", cert: clean(c.body.cert), offAt: c.now }, $unset: { token: "", join: "", grant: "" } }); for (const s of await c.d.items.find({ kind: "codeSecret", repoId: r.id }).limit(MAX_SECRETS).toArray()) if (s.boxes[m.id]) await c.d.items.updateOne({ _id: s._id }, { $unset: { [`boxes.${m.id}`]: "" } });
    for (const x of await c.d.items.find({ kind: "codeJob", repoId: r.id, state: { $in: ACTIVE } }).limit(200).toArray()) if (x.lock?.runner === m.id || x.target === m.id) await put(c, x, OPEN.includes(x.state) && x.type === "build" ? { lock: { runner: m.id, until: c.now } } : { state: OPEN.includes(x.state) ? "failed" : "cancelled", endedAt: c.now, reason: "machine" });
    await c.log("code.private.machine_removed", { project: r.id, machine: m.id }); return { removed: true };
  },
  async "runner.pause"(c) { on(c); c.needManager(); const r = c.repo(true); const m = await machine(c, r, c.body.id); const paused = !!c.body.paused; await c.d.items.updateOne({ _id: m._id }, { $set: { paused } }); await c.log(paused ? "code.private.machine_paused" : "code.private.machine_resumed", { project: r.id, machine: m.id }); return { paused }; },
  async "runner.grant"(c) { on(c); c.needManager(); const r = c.repo(true); const m = await machine(c, r, c.body.id); if (Number(c.body.epoch) !== c.vault.epoch || !SEALED.test(c.body.box || "") || !m.keys) c.no(409, "The company key was changed meanwhile. Reload and try again.", "CONFLICT"); await c.d.items.updateOne({ _id: m._id }, { $set: { grant: { epoch: c.vault.epoch, box: c.body.box } } }); await c.log("code.private.machine_key", { project: r.id, machine: m.id }); return { epoch: c.vault.epoch }; },
  async "secret.set"(c) {
    on(c); c.needManager(); c.needLevel("devops"); const r = c.repo(true); const keys = keysOf(c); const o = await saidByMe(c, "secret", c.body.said, r, keys); if (!keys.get(c.me).manager) c.no(403, "Your signing key isn't on the managers' list yet.", "KEY_NOT_CONFIRMED"); if (o.off || !(await rulesOf(c, r)).envs.some((e) => e.env === o.env)) c.no(400, "This environment is not in the rules.", "NO_ENV");
    const boxes = c.body.boxes || {}; if (!Object.keys(o.boxes).length || Object.keys(boxes).sort().join() !== Object.keys(o.boxes).sort().join()) c.no(400, "The key details are not valid."); for (const [id, b] of Object.entries(boxes)) { const m = await machine(c, r, id); if (m.type !== "deploy" || !SEALED.test(b) || sha(b) !== o.boxes[id]) c.no(400, "The key details are not valid."); }
    const old = await c.d.items.find({ kind: "codeSecret", repoId: r.id }).limit(MAX_SECRETS + 1).toArray(); const same = old.filter((s) => s.env === o.env && s.alias === o.name); if (old.length - same.length >= MAX_SECRETS) c.no(409, `A project can have ${MAX_SECRETS} secrets.`); if (old.some((s) => s.id === o.secret)) c.no(409, "Try again.", "CONFLICT");
    await c.d.items.insertOne({ _id: `codeSecret:${o.secret}`, kind: "codeSecret", orgId: c._id, repoId: r.id, id: o.secret, env: o.env, alias: o.name, name: box(c, c.body.name, 2000), said: clean(c.body.said), boxes, createdAt: c.now }); for (const s of same) await c.d.items.deleteOne({ _id: s._id }); await c.log("code.private.secret_set", { project: r.id, environment: o.env }); return { id: o.secret };
  },
  async "secret.remove"(c) { on(c); c.needManager(); const r = c.repo(true); const s = (await c.d.items.findOne({ _id: `codeSecret:${id32(c, c.body.id, "secret")}`, repoId: r.id })) || c.no(404, "This is no longer there.", "NOT_FOUND"); await c.d.items.deleteOne({ _id: s._id }); await c.log("code.private.secret_removed", { project: r.id, environment: s.env }); return { removed: true }; },

  async "job.create"(c) {
    on(c); c.needLevel("devops"); const r = c.repo(true); const keys = keysOf(c); const list = c.body.jobs; if (!Array.isArray(list) || !list.length || list.length > 20) c.no(400, "There is nothing to start."); const rules = await rulesOf(c, r); const active = await settle(c, r); if (active.length + list.length > MAX_ACTIVE) c.no(429, "Too much is waiting already. Wait until some of it is done, or cancel it.", "QUEUE_FULL"); const rows = []; const ids = new Set();
    for (const x of list) {
      const o = await saidByMe(c, "job", x?.job, r, keys); if (ids.has(o.job) || o.by !== c.me) c.no(400, "The signature is not valid.", "BAD_SIGNATURE"); ids.add(o.job); if (o.v !== rules.v || !rules.defs.includes(o.def)) c.no(409, "This pipeline file isn't approved, or the rules just changed.", "NOT_APPROVED"); if (+new Date(o.until) - +c.d.now() > (o.kind === "build" ? 25 : 73) * HOUR || o.until <= c.now) c.no(400, "The signature is not valid.", "BAD_SIGNATURE"); if (await c.d.items.findOne({ _id: `codeJob:${o.job}` })) c.no(409, "This was started already.", "CONFLICT");
      const row = { _id: `codeJob:${o.job}`, kind: "codeJob", orgId: c._id, repoId: r.id, id: o.job, run: o.run, type: o.kind, check: o.check, commit: o.commit, trigger: o.trigger, by: c.me, needs: o.needs, env: o.env, target: o.runner, until: o.until, job: clean(x.job), sealed: box(c, x.sealed, 20_000), rev: 1, attempt: 0, retry: Math.min(Math.max(Math.trunc(Number(c.body.retry?.[o.job])) || 0, 0), 2), lock: null, approvals: [], objects: [], createdAt: c.now, updatedAt: c.now };
      if (o.kind === "build") { if (o.needs.some((n) => !ids.has(n) || n === o.job)) c.no(400, "A task needs one that isn't there."); row.state = o.needs.length ? "waiting" : "queued"; }
      else {
        const e = rules.envs.find((v) => v.env === o.env) || c.no(400, "This environment is not in the rules.", "NO_ENV"); const m = await machine(c, r, o.runner); if (m.type !== "deploy" || !m.keys || !JSON.parse(m.cert.body).envs.includes(o.env)) c.no(400, "This machine can't be used for this environment.", "NO_MACHINE"); const b = await job(c, r, o.needs[0]); const res = b.result && JSON.parse(b.result.body); if (b.type !== "build" || b.state !== "succeeded" || b.commit !== o.commit || !res.artifact || res.artifact !== o.artifact) c.no(409, "Choose a build that finished and made files.", "NO_ARTIFACT"); if (b.gone) c.no(410, "The files of this build are no longer kept. Build this version again.", "FILES_GONE");
        if (active.some((a) => a.type === "deploy" && a.env === o.env)) c.no(409, "A deployment to this environment is already waiting or running.", "BUSY"); row.retry = 0; row.need = e.need; row.state = e.need ? "approval" : "queued";
      }
      rows.push(row);
    }
    const auto = rows[0].trigger !== "manual"; const before = auto ? await c.d.items.find({ kind: "codeJob", repoId: r.id, commit: rows[0].commit, state: { $in: [...ACTIVE, "succeeded"] } }).limit(100).toArray() : []; if (auto && rows.every((x) => before.some((b) => b.check === x.check && JSON.parse(b.job.body).def === JSON.parse(x.job.body).def))) return { jobs: [], skipped: "already" }; // the same version was sent twice
    for (const x of rows) await c.d.items.insertOne(x); await c.log(rows[0].type === "deploy" ? "code.private.deploy_asked" : "code.private.build_started", { project: r.id, run: rows[0].run, jobs: rows.length, trigger: rows[0].trigger });
    if (rows[0].state === "approval") { tell(c, rows[0], "release_waiting", bosses(c)); await event(c, rows[0], "release.waiting"); } return { run: rows[0].run, jobs: rows.map((x) => x.id) };
  },
  async "job.list"(c) { on(c); const r = c.repo(); await settle(c, r); const before = String(c.body.before || ""); const l = await c.d.items.find({ kind: "codeJob", repoId: r.id, ...(before ? { createdAt: { $lt: before } } : {}) }).sort({ createdAt: -1 }).limit(100).toArray(); return { jobs: l.map(view), more: l.length === 100 }; },
  async "job.get"(c) { on(c); const r = c.repo(); await settle(c, r); return { job: view(await job(c, r, c.body.id)) }; },
  async "job.cancel"(c) { on(c); const r = c.repo(true); await settle(c, r); const x = await job(c, r, c.body.id); if (!ACTIVE.includes(x.state)) return { state: x.state }; const running = OPEN.includes(x.state); if (!(await put(c, x, running ? { cancel: true } : { state: "cancelled", endedAt: c.now, reason: "asked" }))) c.no(409, "This changed just now. Look again.", "CONFLICT"); await c.log("code.private.job_cancelled", { project: r.id, job: x.id }); await settle(c, r); return { state: running ? "stopping" : "cancelled" }; },
  async "job.approve"(c) {
    on(c); const r = c.repo(true); const keys = keysOf(c); const o = await saidByMe(c, "release", c.body.release, r, keys); await settle(c, r); const x = await job(c, r, c.body.id); if (x.state !== "approval") c.no(409, "This deployment isn't waiting for an answer any more.", "NOT_OPEN"); const j = JSON.parse(x.job.body); const rules = await rulesOf(c, r); if (j.v !== rules.v) c.no(409, "The rules changed after this was asked for. Ask for the deployment again.", "CONFLICT"); if (!allows(o, j, c.now) || o.until !== j.until) c.no(400, "The signature is not valid.", "BAD_SIGNATURE");
    const e = rules.envs.find((v) => v.env === x.env); if (o.ok && x.by === c.me && !e.self) c.no(403, "You asked for this deployment, so someone else has to allow it.", "OWN_CHANGE"); if (e.who === "managers" && !(c.manager && keys.get(c.me).manager)) c.no(403, "Only the owner or an admin can decide this.");
    const approvals = [...x.approvals.filter((s) => JSON.parse(s.body).by !== c.me), clean(c.body.release)]; const y = await yeses(c, r, { ...x, approvals }, rules, keys); const state = !o.ok ? "cancelled" : y.good >= y.need ? "queued" : "approval"; if (!(await put(c, x, { approvals, state, ...(o.ok ? {} : { endedAt: c.now, reason: "refused" }) }))) c.no(409, "This changed just now. Look again.", "CONFLICT");
    await c.log(o.ok ? "code.private.deploy_allowed" : "code.private.deploy_refused", { project: r.id, job: x.id, environment: x.env }); if (!o.ok) tell(c, x, "deploy_refused"); if (state !== "approval") await event(c, x, "release.decided"); return { state, good: y.good, need: y.need };
  },

  /* ---- for machines ---- */
  async "runner.open"(c) { return { cert: c.runner.cert, bundle: c.runner.join.bundle }; },
  async "runner.join"(c) {
    const m = c.runner; const cert = JSON.parse(m.cert.body); const k = await readIt("runnerkey", c.body.proof, { vaultId: c.vault.vaultId, repoId: m.repoId }); if (!k || c.body.proof.by !== cert.key || k.runner !== m.id) c.no(400, "The signature is not valid.", "BAD_SIGNATURE"); const token = randomBytes(32).toString("base64url");
    const u = await c.d.items.updateOne({ _id: m._id, unused: true }, { $set: { keys: clean(c.body.proof), token: sha(token), unused: false, joinedAt: c.now, seenAt: c.now }, $unset: { join: "", joinUntil: "" } }); if (!u.matchedCount) c.no(409, "This code was used already. Ask for a new one.", "USED"); await c.log("code.private.machine_joined", { project: m.repoId, machine: m.id }); return { token: `inr_${m.id}.${token}` };
  },
  async "runner.me"(c) { const m = c.runner; const t = c.vault.trust; const rules = await rulesRow(c, c.repo()); return { vaultId: c.vault.vaultId, cert: m.cert, paused: !!m.paused, epoch: c.vault.epoch, grant: m.grant, trust: { chain: t?.chain || [], people: t?.people || null, rootTag: t?.rootTag || null }, rules: rules ? { rules: rules.rules, sealed: rules.sealed } : null }; },
  /** Gives out one job. Two machines asking at the same moment never get the same one. */
  async "job.next"(c) {
    const m = c.runner; const r = c.repo(); const about = { os: String(c.body.os || "").slice(0, 40), app: String(c.body.app || "").slice(0, 20) }; if (!m.seenAt || +c.d.now() - +new Date(m.seenAt) > 60_000) await c.d.items.updateOne({ _id: m._id }, { $set: { seenAt: c.now, about } });
    if (m.paused || r.archived) return { paused: true }; const l = await settle(c, r); const rules = await rulesOf(c, r); const busy = new Set(l.filter((x) => x.type === "deploy" && OPEN.includes(x.state)).map((x) => x.env));
    for (const x of l) {
      if (x.state !== "queued" || x.type !== m.type || (x.target && x.target !== m.id) || x.until <= c.now || busy.has(x.env)) continue; if (JSON.parse(x.job.body).v > rules.v) continue; const attempt = x.attempt + 1; if (!(await put(c, x, { state: "assigned", attempt, reason: null, lock: { runner: m.id, until: at(c, LEASE) } }, { state: "queued" }))) continue; const out = { job: x.job, id: x.id, sealed: x.sealed, attempt, approvals: x.approvals };
      if (x.type === "deploy") { const b = await job(c, r, x.needs[0]); const bm = await c.d.items.findOne({ _id: `codeRunner:${JSON.parse(b.result.body).runner}`, kind: "codeRunner" }); out.build = { result: b.result, out: b.out, attempt: b.attempt, runner: proof(bm) }; out.secrets = (await c.d.items.find({ kind: "codeSecret", repoId: r.id, env: x.env }).limit(MAX_SECRETS).toArray()).filter((s) => s.boxes[m.id]).map((s) => ({ said: s.said, box: s.boxes[m.id] })); } return { job: out };
    }
    return { job: null, soon: l.some((x) => ["queued", "waiting", ...OPEN].includes(x.state)) };
  },
  /** Every half minute while it works. The answer says whether to stop. */
  async "job.beat"(c) { const r = c.repo(); const x = await job(c, r, c.body.id); if (!OPEN.includes(x.state) || x.lock?.runner !== c.runner.id || x.attempt !== Number(c.body.attempt)) return { stop: true }; await put(c, x, { state: "running", startedAt: x.startedAt || c.now, lock: { runner: c.runner.id, until: at(c, LEASE) } }); return { cancel: !!x.cancel }; },
  async "job.done"(c) {
    const r = c.repo(); const x = await job(c, r, c.body.id); const m = c.runner; const j = JSON.parse(x.job.body); if (x.result?.sig && x.result.sig === c.body.result?.sig) return { state: x.state }; const late = x.type === "deploy" && x.state === "failed" && x.reason === "lost" && !x.result; /* the connection was gone for a while, but the machine finished and knows how it ended */ if ((!OPEN.includes(x.state) && !late) || x.lock?.runner !== m.id || x.attempt !== Number(c.body.attempt)) c.no(409, "This job was given to another machine or ended.", "GONE");
    const o = await readIt("check", c.body.result, { vaultId: c.vault.vaultId, repoId: r.id }); if (!o || c.body.result.by !== JSON.parse(m.keys.body).sign || o.runner !== m.id || o.job !== x.id || o.commit !== x.commit || o.check !== x.check || o.def !== j.def) c.no(400, "The signature is not valid.", "BAD_SIGNATURE");
    const objects = Array.isArray(c.body.objects) && c.body.objects.length <= 5 ? c.body.objects : c.no(400, "Too many files."); for (const id of objects) { const f = await c.d.store.get(`${c.root}/${r.id}/o/${id32(c, id, "file")}.json`); if (!f || !JSON.parse(f).done) c.no(409, "A file didn't arrive. Send it again.", "UPLOAD_MISSING"); }
    const state = o.ok ? "succeeded" : x.cancel || c.body.cancelled ? "cancelled" : "failed"; if (!(await put(c, x, { state, result: clean(c.body.result), out: box(c, c.body.out, 60_000), objects, endedAt: c.now, reason: state === "cancelled" ? "asked" : null }))) c.no(409, "This changed just now. Try again.", "CONFLICT");
    await c.log(`code.private.${x.type === "deploy" ? "deploy" : "build"}_${state}`, { project: r.id, job: x.id, machine: m.id }); if (state === "failed") tell(c, x, x.type === "deploy" ? "deploy_failed" : "build_failed"); if (x.type === "deploy" && state === "succeeded") tell(c, x, "deployed"); await event(c, x, `${x.type}.${state}`); await settle(c, r); return { state };
  },
};

/** Files of builds that the clean-up must keep. */
export async function jobFiles(d, repoId) { if (!d.items) return []; return (await d.items.find({ kind: "codeJob", repoId, "objects.0": { $exists: true } }).toArray()).flatMap((x) => x.objects); }
/** Once a day: old jobs go, and the files of old builds. The last deployments stay complete, so one of them can be put back. */
export async function tidyJobs(d, repoId) {
  if (!d.items) return; const now = +d.now(); const old = (ms) => new Date(now - ms).toISOString(); const l = await d.items.find({ kind: "codeJob", repoId, createdAt: { $lt: old(KEEP_FILES) } }).limit(2000).toArray(); if (!l.length) return; const deploys = await d.items.find({ kind: "codeJob", repoId, type: "deploy", state: "succeeded" }).sort({ createdAt: -1 }).limit(500).toArray(); const keep = new Set(); const n = {}; for (const x of deploys) if ((n[x.env] = (n[x.env] || 0) + 1) <= KEEP_DEPLOYS) { keep.add(x.id); keep.add(x.needs[0]); }
  for (const x of l) if (!keep.has(x.id) && !ACTIVE.includes(x.state)) { if (x.createdAt < old(KEEP_JOBS)) await d.items.deleteOne({ _id: x._id }); else if (x.objects?.length) await d.items.updateOne({ _id: x._id }, { $set: { objects: [], gone: true } }); }
}

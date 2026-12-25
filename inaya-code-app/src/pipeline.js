// src/lib/code/private/pipeline.js -- builds, checks and deployments, on the customer's device (website, app and build machine).
//
// Our server never starts anything by itself and never sees a command. Work starts only with a job that a person signed on their own
// device. What the job may do is written in the project's pipeline file, and a manager has to approve that exact file first. A build
// machine belongs to the customer. It gets the key of ONE project, never the company key, and it checks every signature itself.
import { PrivateError, aliasFor, joinProof, newIdentity, newSigner, openFor, openJoin, openJson, openSigner, random, sealFor, sealJoin, sealJson, sha256Hex, b64, epochOf, toHex } from "./core.js";
import { MAX_DEFS, TRIGGERS, allows, hashOf, readIt, sayIt } from "./statements.js";

export const PIPELINE_FILE = "inaya-pipeline.json";
const newId = () => toHex(random(16)); const base = (ring, repoId, me) => ({ vaultId: ring.vaultId, repoId, by: me.id }); const later = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const needKey = (me) => me?.signer || (() => { throw new PrivateError("Your signing key isn't ready yet. Open Inaya Code on the website first.", "NO_SIGNER"); })();
const stop = (why) => new PrivateError(`Stopped: ${why}. Nothing was run. Contact your admin.`, "JOB_REFUSED");
const theirs = (trust, id, pub) => { const p = trust?.people.get(id); return !!p && (p.pub === pub || p.old.includes(pub)); };
const byBoss = (trust, o, s) => !!trust && trust.bosses.has(s.by) && theirs(trust, o.by, s.by);
/** This person is in the company today and this is their key of today. */
const current = (trust, id, pub) => { const p = trust?.people.get(id); return !!p && !p.left && p.pub === pub; };
export const commitAlias = (ring, repoId, oid) => aliasFor(ring, repoId, `commit:${oid}`);
export const defAlias = async (ring, repoId, text) => aliasFor(ring, repoId, `pipeline:${await sha256Hex(text)}`);
export const artifactAlias = (ring, repoId, sum) => aliasFor(ring, repoId, `artifact:${sum}`);
export const checkId = async (ring, repoId, task) => (await aliasFor(ring, repoId, `check:${task}`)).slice(0, 32);
export const envId = async (ring, repoId, name) => (await aliasFor(ring, repoId, `env:${name}`)).slice(0, 32);

/* ---------- the pipeline file ---------- */
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i; const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?$/i; const IMAGE = /^[a-z0-9][\w.\-/:]{0,199}(?:@sha256:[0-9a-f]{64})?$/; const VAR = /^[A-Z_][A-Z0-9_]{0,63}$/i;
const LEVELS = ["low", "medium", "high", "critical"];
const wrong = (t) => { throw new PrivateError(`${PIPELINE_FILE}: ${t}`, "BAD_PIPELINE"); };
const only = (o, keys, where) => { if (!o || typeof o !== "object" || Array.isArray(o)) wrong(`${where} is not filled in properly.`); for (const k of Object.keys(o)) if (!keys.includes(k)) wrong(`${where} has "${k}", which isn't known. Known: ${keys.join(", ")}.`); return o; };
const strings = (l, max, ok, where) => { if (l === undefined) return []; if (!Array.isArray(l) || l.length > max || !l.every((x) => typeof x === "string" && ok(x))) wrong(`${where} is not a valid list.`); return [...new Set(l)]; };
const number = (n, d, min, max, where) => { if (n === undefined) return d; if (typeof n !== "number" || !(n >= min && n <= max)) wrong(`${where} must be between ${min} and ${max}.`); return n; };
const relative = (p) => p.length > 0 && p.length <= 200 && !/^[/\\~-]|^[a-z]:|\\|[\0-\x1f]/i.test(p) && !p.split("/").includes("..");
function work(o, where) {
  const steps = o.steps; if (!Array.isArray(steps) || !steps.length || steps.length > 50 || !steps.every((s) => typeof s === "string" && s.trim() && s.length <= 4000 && !s.includes("\0"))) wrong(`${where} needs "steps": a list of commands.`); if (typeof o.image !== "string" || !IMAGE.test(o.image)) wrong(`${where} needs an "image", for example "node:22-alpine".`);
  const env = only(o.env || {}, Object.keys(o.env || {}), `${where}, "env"`); for (const [k, v] of Object.entries(env)) if (!VAR.test(k) || typeof v !== "string" || v.length > 2000) wrong(`${where}: the setting "${k}" is not valid.`);
  return { image: o.image, steps, env, hosts: strings(o.hosts, 30, (h) => HOST.test(h), `${where}, "hosts"`), minutes: number(o.minutes, 15, 1, 180, `${where}, "minutes"`), memory: number(o.memory, 2048, 128, 65536, `${where}, "memory" (MB)`), cpus: number(o.cpus, 2, 0.25, 32, `${where}, "cpus"`) };
}
function scanning(s, where) {
  only(s, ["secrets", "dependencies", "sbom", "ignore"], where); const d = s.dependencies === true ? {} : s.dependencies; if (d) { only(d, ["fail", "lookup"], `${where}, "dependencies"`); if (d.fail !== undefined && !LEVELS.includes(d.fail)) wrong(`${where}: "fail" must be one of ${LEVELS.join(", ")}.`); if (d.lookup !== undefined && !["offline", "online"].includes(d.lookup)) wrong(`${where}: "lookup" must be offline or online.`); }
  const ignore = (s.ignore || []).map((x) => { only(x, ["id", "reason", "until"], `${where}, "ignore"`); if (typeof x.id !== "string" || !x.id.trim() || x.id.length > 300 || typeof x.reason !== "string" || x.reason.trim().length < 5 || !/^\d{4}-\d\d-\d\d$/.test(x.until || "") || Number.isNaN(+new Date(x.until))) wrong(`${where}: everything in "ignore" needs an "id", a "reason" and an "until" date like 2027-03-31.`); return { id: x.id, reason: x.reason, until: x.until }; }); if (!s.secrets && !d && !s.sbom) wrong(`${where} doesn't scan anything.`);
  return { secrets: !!s.secrets, dependencies: d ? { fail: d.fail || "high", lookup: d.lookup || "offline" } : null, sbom: !!s.sbom, ignore };
}
/** Reads and checks the file. Everything that isn't known is refused, so a typing mistake can't switch a protection off quietly. */
export function parsePipeline(text) {
  if (typeof text !== "string" || text.length > 200_000) wrong("the file is too big."); let x; try { x = JSON.parse(text); } catch (e) { wrong(`this isn't valid JSON (${e.message}).`); }
  only(x, ["version", "tasks", "deploy"], "The file"); if (x.version !== 1) wrong('"version" must be 1.'); const tasks = {}; const deploy = {};
  for (const [name, t] of Object.entries(only(x.tasks || {}, Object.keys(x.tasks || {}), '"tasks"'))) {
    const w = `task "${name}"`; if (!NAME.test(name)) wrong(`"${name}" can't be a task name. Use letters, numbers, - and _.`); only(t, t?.scan ? ["scan", "on", "branches", "needs", "minutes", "retry"] : ["image", "steps", "on", "branches", "needs", "hosts", "minutes", "memory", "cpus", "retry", "artifacts", "env"], w);
    const on = strings(t.on, 4, (v) => TRIGGERS.includes(v), `${w}, "on"`); tasks[name] = { on: t.on === undefined ? ["push", "review", "manual"] : on, branches: strings(t.branches, 50, (b) => b.length <= 200, `${w}, "branches"`), needs: strings(t.needs, 10, (n) => NAME.test(n), `${w}, "needs"`), retry: number(t.retry, 1, 0, 2, `${w}, "retry"`), ...(t.scan ? { scan: scanning(t.scan, w), minutes: number(t.minutes, 15, 1, 180, w) } : { ...work(t, w), artifacts: strings(t.artifacts, 20, relative, `${w}, "artifacts"`) }) };
  }
  if (Object.keys(tasks).length > 20) wrong("at most 20 tasks."); const seen = {}; const visit = (n, from) => { if (!Object.hasOwn(tasks, n)) wrong(`"${from}" needs "${n}", which doesn't exist.`); if (seen[n] === 1) wrong(`"${n}" needs itself in a circle.`); if (seen[n]) return; seen[n] = 1; for (const d of tasks[n].needs) visit(d, n); seen[n] = 2; }; for (const n of Object.keys(tasks)) visit(n);
  for (const [name, t] of Object.entries(only(x.deploy || {}, Object.keys(x.deploy || {}), '"deploy"'))) {
    const w = `deployment "${name}"`; if (!NAME.test(name)) wrong(`"${name}" can't be the name of an environment.`); only(t, t?.script !== undefined ? ["from", "script", "secrets", "minutes"] : ["from", "image", "steps", "secrets", "hosts", "network", "minutes", "memory", "cpus", "env"], w); if (!Object.hasOwn(tasks, t.from) || !tasks[t.from].artifacts?.length) wrong(`${w}: "from" must name a task that has "artifacts".`);
    if (t.script !== undefined && !NAME.test(t.script)) wrong(`${w}: "script" must be the name of a script that was allowed on the machine.`); if (t.network !== undefined && t.network !== "open") wrong(`${w}: "network" can only be "open". Leave it out to allow only "hosts".`);
    deploy[name] = { from: t.from, secrets: strings(t.secrets, 30, (s) => VAR.test(s), `${w}, "secrets"`), ...(t.script !== undefined ? { script: t.script, minutes: number(t.minutes, 15, 1, 180, w) } : { ...work(t, w), open: t.network === "open" }) };
  }
  if (Object.keys(deploy).length > 10) wrong("at most 10 environments."); if (!Object.keys(tasks).length) wrong("there are no tasks."); return { tasks, deploy };
}
const like = (p, name) => (p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : p === name);
/** The tasks for this trigger, together with everything they need, in the order they have to run. */
export function plan(pipe, { trigger, ref = "", task }) {
  const name = ref.replace(/^refs\/heads\//, ""); const out = []; const add = (n) => { if (out.includes(n)) return; for (const d of pipe.tasks[n].needs) add(d); out.push(n); };
  for (const [n, t] of Object.entries(pipe.tasks)) if (task ? n === task : t.on.includes(trigger) && (!t.branches.length || t.branches.some((b) => like(b, name)))) add(n); if (task && !out.length) throw new PrivateError(`There is no task called "${task}".`, "NO_TASK"); return out;
}

/* ---------- what a manager signs ---------- */
/** Everything a device needs to know about builds in a project, with every signature checked. known = { v, hash } seen earlier. */
export async function openPipe(ring, repoId, x, trust, known) {
  const rules = await openRules(ring, repoId, x.rules, trust, known); const machines = [];
  for (const m of x.runners || []) { const r = await openRunner(ring, repoId, m, trust); let name = "Can't be opened"; try { ({ name } = await openJson(ring, repoId, `runner/${m.id}`, 0, m.name)); } catch { /* shown as it is */ } machines.push({ ...m, name, proven: r, needsKey: !!m.joined && !m.off && m.epoch < epochOf(ring) }); }
  const secrets = []; for (const s of x.secrets || []) { const o = await readIt("secret", s.said, { vaultId: ring.vaultId, repoId }); let name = "Can't be opened"; try { ({ name } = await openJson(ring, repoId, `secret/${s.id}`, 0, s.name)); } catch { /* shown as it is */ } secrets.push({ id: s.id, env: o?.env, name, by: o?.by, at: o?.at, boxes: o?.boxes || {}, proven: !!o && o.secret === s.id && !o.off && byBoss(trust, o, s.said) && o.name === (await aliasFor(ring, repoId, `secret:${name}`)) }); }
  return { rules, machines, secrets };
}
export async function openRules(ring, repoId, x, trust, known) {
  if (!x) { if (known?.v) throw stop("the rules for builds disappeared"); return { v: 0, hash: "", defs: [], envs: [] }; }
  const o = await readIt("rules", x.rules, { vaultId: ring.vaultId, repoId }); const h = o && (await hashOf(x.rules)); if (!o || !byBoss(trust, o, x.rules)) throw stop("the rules for builds aren't signed by a manager"); if (known && (o.v < known.v || (o.v === known.v && h !== known.hash) || (o.v === known.v + 1 && known.v && o.prev !== known.hash))) throw stop("the server returned older rules for builds than were seen before");
  let names = {}; try { ({ names } = await openJson(ring, repoId, "rules", o.v, x.sealed)); } catch { /* only for showing */ } return { v: o.v, hash: h, defs: o.defs, envs: o.envs.map((e) => ({ ...e, name: names[e.env] || "?" })), by: o.by, at: o.at };
}
async function sayRules(call, ring, repoId, rules, { defs = rules.defs, envs = rules.envs }, me) {
  const v = rules.v + 1; const names = Object.fromEntries(envs.map((e) => [e.env, e.name])); return call("rules.set", { repoId, sealed: await sealJson(ring, repoId, "rules", v, { names }), rules: await sayIt("rules", needKey(me), { ...base(ring, repoId, me), v, defs: defs.slice(-MAX_DEFS), envs: envs.map(({ env, branch, need, who, self }) => ({ env, branch, need, who, self })), prev: rules.hash }) });
}
/** A manager has read this pipeline file and allows machines to run it. `replace`: files approved before are no longer allowed. */
export async function approveFile(call, ring, repoId, rules, text, me, { replace = false } = {}) { parsePipeline(text); const def = await defAlias(ring, repoId, text); return sayRules(call, ring, repoId, rules, { defs: [...(replace ? [] : rules.defs.filter((d) => d !== def)), def] }, me); }
/** e = { name, branch (id of a protected branch), need, who, self }. need 0 = no approval (for a test environment). */
export async function setEnvironment(call, ring, repoId, rules, e, me) { if (!NAME.test(e.name)) throw new PrivateError("Use letters, numbers, - and _ for the name.", "BAD_NAME"); const env = await envId(ring, repoId, e.name); return sayRules(call, ring, repoId, rules, { envs: [...rules.envs.filter((x) => x.env !== env), { env, name: e.name, branch: e.branch, need: e.need ?? 1, who: e.who || "managers", self: !!e.self }] }, me); }
export const removeEnvironment = (call, ring, repoId, rules, env, me) => sayRules(call, ring, repoId, rules, { envs: rules.envs.filter((x) => x.env !== env) }, me);

/* ---------- machines ---------- */
/** The manager's part: a code that works once, for one hour, for one machine. o = { name, kind: "build" | "deploy", envs } */
export async function addMachine(call, ring, repoId, o, me, root) {
  const id = newId(); const once = await newSigner(); const secret = b64(random(32)); const until = later(1);
  const cert = await sayIt("runner", needKey(me), { ...base(ring, repoId, me), runner: id, v: 1, kind: o.kind, envs: o.kind === "deploy" ? o.envs : [], key: once.pub, until, off: false, prev: "" });
  await call("runner.create", { repoId, cert, name: await sealJson(ring, repoId, `runner/${id}`, 0, { name: String(o.name || "").trim().slice(0, 60) || "Machine" }), proof: await joinProof(secret), bundle: await sealJoin(secret, id, { once, ring, repoId, root }), epoch: epochOf(ring) }); return { id, code: `inaya-machine-${id}.${secret}`, until };
}
export const parseJoin = (t) => { const m = String(t || "").match(/inaya-machine-([0-9a-f]{32})\.([\w-]{43})/); return m ? { id: m[1], secret: m[2] } : null; };
/** The machine's part. `callWith(token)` makes the caller. Returns what the machine has to keep. Its own keys never leave it. */
export async function joinMachine(callWith, code) {
  const j = parseJoin(code); if (!j) throw new PrivateError("That code doesn't look right. Copy the whole code from the website (it starts with inaya-machine-).", "BAD_CODE"); const call = callWith(`inr_${j.id}.${await joinProof(j.secret)}`);
  const got = await call("runner.open"); const { once, ring, repoId, root } = await openJoin(j.secret, j.id, got.bundle); const identity = await newIdentity(); const signer = await newSigner(); const cert = await readIt("runner", got.cert, { vaultId: ring.vaultId, repoId }); if (!cert || cert.key !== once.pub || cert.runner !== j.id) throw stop("the join code and the server don't match");
  const { token } = await call("runner.join", { proof: await sayIt("runnerkey", once, { vaultId: ring.vaultId, repoId, by: j.id, runner: j.id, box: identity.pub, sign: signer.pub }) }); return { id: j.id, repoId, vaultId: ring.vaultId, token, identity, signer, ring, root, kind: cert.kind };
}
/** { id, kind, envs, box, sign } if a manager's signature and the machine's own keys are in order, otherwise null. */
export async function openRunner(ring, repoId, m, trust) {
  const ids = { vaultId: ring.vaultId, repoId }; const c = await readIt("runner", m?.cert, ids); if (!c || c.off || (m.id && c.runner !== m.id) || !byBoss(trust, c, m.cert)) return null; const k = m.keys && (await readIt("runnerkey", m.keys, ids)); if (!k || m.keys.by !== c.key || k.runner !== c.runner) return null; return { id: c.runner, kind: c.kind, envs: c.envs, box: k.box, sign: k.sign };
}
/** Ends a machine for good. Afterwards change the company key if you don't trust the machine: it still knows this project's key. */
export async function removeMachine(call, ring, repoId, m, me) { const c = JSON.parse(m.cert.body); return call("runner.off", { repoId, id: m.id, cert: await sayIt("runner", needKey(me), { ...base(ring, repoId, me), runner: m.id, v: c.v + 1, kind: c.kind, envs: c.envs, key: c.key, until: c.until, off: true, prev: await hashOf(m.cert) }) }); }
export const ringLabel = (ring, repoId, id) => `runner-ring|${ring.vaultId}|${repoId}|${id}`;
/** After the company key changed: hands the project's new key to the machines that are still allowed. */
export async function refreshMachines(call, ring, repoId, trust) {
  const p = await openPipe(ring, repoId, await call("pipe.get", { repoId }), trust); let n = 0; for (const m of p.machines) if (m.proven && m.needsKey) { await call("runner.grant", { repoId, id: m.id, epoch: epochOf(ring), box: await sealFor(m.proven.box, ring, ringLabel(ring, repoId, m.id)) }); n++; } return n;
}

/* ---------- deployment secrets: only the chosen machines can open them, not even the person who set them ---------- */
const secretLabel = (vaultId, repoId, o, runner) => `secret|${vaultId}|${repoId}|${o.secret}|${o.env}|${o.name}|${runner}`;
export async function setSecret(call, ring, repoId, { env, name, value, machines }, me) {
  if (!VAR.test(name)) throw new PrivateError("Use letters, numbers and _ for the name, for example DEPLOY_KEY.", "BAD_NAME"); if (!value || value.length > 20_000) throw new PrivateError("The secret is empty or too long.", "BAD_SECRET"); const to = machines.filter((m) => m.proven?.kind === "deploy" && m.proven.envs.includes(env)); if (!to.length) throw new PrivateError("Add a deployment machine for this environment first.", "NO_MACHINE");
  const o = { secret: newId(), env, name: await aliasFor(ring, repoId, `secret:${name}`) }; const boxes = {}; const hashes = {}; for (const m of to.slice(0, 10)) { boxes[m.id] = await sealFor(m.proven.box, { value }, secretLabel(ring.vaultId, repoId, o, m.id)); hashes[m.id] = await sha256Hex(boxes[m.id]); }
  return call("secret.set", { repoId, name: await sealJson(ring, repoId, `secret/${o.secret}`, 0, { name }), boxes, said: await sayIt("secret", needKey(me), { ...base(ring, repoId, me), ...o, boxes: hashes, off: false }) });
}

/* ---------- jobs ---------- */
async function sayJob(ring, repoId, me, o, about) { return { job: await sayIt("job", needKey(me), { ...base(ring, repoId, me), env: "", artifact: "", runner: "", needs: [], ...o }), sealed: await sealJson(ring, repoId, `job/${o.job}`, 0, about) }; }
/** Starts the tasks of a trigger for one version. `text` is the pipeline file of exactly that version. Returns { jobs } or { skipped }. */
export async function startJobs(call, ring, repoId, { text, oid, ref = "", trigger, task, title = "" }, rules, me) {
  if (!text) return { skipped: "no_file" }; const def = await defAlias(ring, repoId, text); const pipe = parsePipeline(text); if (!rules.defs.includes(def)) return { skipped: "not_approved" }; const names = plan(pipe, { trigger, ref, task }); if (!names.length) return { skipped: "nothing_to_do" };
  const run = newId(); const ids = new Map(names.map((n) => [n, newId()])); const commit = await commitAlias(ring, repoId, oid); const jobs = [];
  for (const n of names) jobs.push(await sayJob(ring, repoId, me, { job: ids.get(n), run, check: await checkId(ring, repoId, n), kind: "build", commit, def, v: rules.v, trigger, needs: pipe.tasks[n].needs.map((x) => ids.get(x)), until: later(24) }, { task: n, oid, ref, title: String(title).slice(0, 200) }));
  return call("job.create", { repoId, jobs, retry: Object.fromEntries(names.map((n) => [ids.get(n), pipe.tasks[n].retry])) });
}
/** Asks for a deployment of what a finished build made. `build` comes from openJob. */
export async function startDeploy(call, ring, repoId, { build, env, machine, text }, rules, me) {
  const e = rules.envs.find((x) => x.env === env) || (() => { throw new PrivateError("Choose an environment.", "NO_ENV"); })(); const art = build.out?.artifact; if (!build.proven || build.state !== "succeeded" || !art) throw new PrivateError("Choose a build that finished and made files.", "NO_ARTIFACT"); const def = await defAlias(ring, repoId, text); const pipe = parsePipeline(text); if (!rules.defs.includes(def)) throw new PrivateError("This version's pipeline file isn't approved.", "NOT_APPROVED"); if (pipe.deploy[e.name]?.from !== build.said.task) throw new PrivateError(`The pipeline file has no deployment "${e.name}" from the task "${build.said.task}".`, "NO_ENV"); const job = newId();
  return call("job.create", { repoId, retry: { [job]: 0 }, jobs: [await sayJob(ring, repoId, me, { job, run: build.run, check: await checkId(ring, repoId, `deploy:${e.name}`), kind: "deploy", commit: build.commit, def, v: rules.v, trigger: "manual", needs: [build.id], env, artifact: await artifactAlias(ring, repoId, art.sha256), runner: machine, until: later(72) }, { task: e.name, oid: build.said.oid, ref: build.said.ref, title: build.said.title })] });
}
/** Yes or no to exactly this deployment: these files, this environment, this version, once. */
export async function decideDeploy(call, ring, repoId, x, ok, me) { const j = JSON.parse(x.job.body); return call("job.approve", { repoId, id: x.id, release: await sayIt("release", needKey(me), { ...base(ring, repoId, me), job: j.job, env: j.env, commit: j.commit, artifact: j.artifact, v: j.v, ok, until: j.until }) }); }

/** Did an allowed machine really say this about this job? */
export async function provenResult(ring, repoId, x, trust, runner) {
  const o = await readIt("check", x.result, { vaultId: ring.vaultId, repoId }); const m = await openRunner(ring, repoId, runner, trust); if (!o || !m || x.result.by !== m.sign || o.runner !== m.id) return null; return { ...o, machine: m };
}
/** One job for the screen: what it is, how it ended, and whether that could be proven here. */
export async function openJob(ring, repoId, x, trust, machines) {
  const j = await readIt("job", x.job, { vaultId: ring.vaultId, repoId }); let said = { task: "Can't be opened" }; let out = null; try { said = await openJson(ring, repoId, `job/${x.id}`, 0, x.sealed); } catch { /* shown as it is */ } if (x.out) try { out = await openJson(ring, repoId, `result/${x.id}`, x.attempt || 1, x.out); } catch { /* shown as it is */ }
  const asked = !!j && j.job === x.id && theirs(trust, j.by, x.job.by) && j.commit === (await commitAlias(ring, repoId, said.oid || "")); let proven = false;
  let removed = false; if (x.result) { const by = machines.find((m) => m.id === JSON.parse(x.result.body).runner); removed = !by; const r = await provenResult(ring, repoId, x, trust, by); proven = asked && !!r && r.job === x.id && r.commit === j.commit && r.check === j.check && r.machine.kind === j.kind && r.ok === (x.state === "succeeded") && (!out?.artifact || r.artifact === (await artifactAlias(ring, repoId, out.artifact.sha256))); }
  return { ...x, said, out, asked, proven, /** its machine was removed since: the result doesn't count any more */ removed };
}
/** Control characters in a log could change what a terminal or a page shows. */
export const plainLog = (t) => t.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|$)/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
/** Which required checks passed for this version, counted on this device. list = [{ result, runner }] from the server. */
export async function passedChecks(ring, repoId, list, commit, trust) { const ok = new Set(); for (const x of list || []) { const r = await provenResult(ring, repoId, x, trust, x.runner); if (r?.ok && r.commit === commit && r.machine.kind === "build") ok.add(r.check); } return ok; }

/* ---------- what a machine checks before it runs anything ---------- */
/**
 * me = { id, kind }, x = the server's answer. Returns { job, said } or throws JOB_REFUSED. `inBranch(oid, branchOid)` is answered by
 * git on the machine; `branches` were checked by openBranches.
 */
export async function checkJob(ring, repoId, x, { me, trust, rules, branches, inBranch, now = new Date().toISOString() }) {
  const ids = { vaultId: ring.vaultId, repoId }; const j = await readIt("job", x.job, ids); if (!j) throw stop("the job isn't signed properly"); if (!current(trust, j.by, x.job.by)) throw stop("the person who asked isn't in the company, or their signing key isn't confirmed"); if (j.job !== x.id || j.kind !== me.kind) throw stop("this job is not for this machine"); if (j.until <= now) throw stop("the job is too old"); if (!rules.defs.includes(j.def)) throw stop("its pipeline file isn't approved");
  const said = await openJson(ring, repoId, `job/${j.job}`, 0, x.sealed); if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(said.oid) || (await commitAlias(ring, repoId, said.oid)) !== j.commit || (await checkId(ring, repoId, `${j.kind === "deploy" ? "deploy:" : ""}${said.task}`)) !== j.check) throw stop("the job names another version than its text does");
  if (j.kind === "build") return { job: j, said };
  const e = rules.envs.find((r) => r.env === j.env); if (j.runner !== me.id || !me.envs.includes(j.env)) throw stop("this deployment is for another machine"); if (!e || (await envId(ring, repoId, said.task)) !== j.env) throw stop("this environment isn't in the rules"); if (j.v !== rules.v) throw stop("the rules changed after this deployment was asked for");
  const b = branches.find((r) => r.id === e.branch); if (!b || !(await inBranch(said.oid, b.oid))) throw stop("this version isn't in the protected branch of this environment"); const yes = new Set();
  for (const s of x.approvals || []) { const a = await readIt("release", s, ids); if (!a || !allows(a, j, now) || !current(trust, a.by, s.by) || (e.who === "managers" && trust.managers.get(a.by) !== s.by) || (a.by === j.by && !e.self)) continue; if (!a.ok) throw stop("someone said no to this deployment"); yes.add(a.by); } if (yes.size < e.need) throw stop("approvals are missing");
  const r = await provenResult(ring, repoId, x.build || {}, trust, x.build?.runner); if (!r?.ok || r.machine.kind !== "build" || r.job !== j.needs[0] || r.commit !== j.commit || r.artifact !== j.artifact) throw stop("the files to deploy don't come from an approved build of this version"); const out = await openJson(ring, repoId, `result/${r.job}`, x.build.attempt || 1, x.build.out); if (!out.artifact || (await artifactAlias(ring, repoId, out.artifact.sha256)) !== j.artifact) throw stop("the files to deploy are not the approved ones"); return { job: j, said, artifact: out.artifact };
}
/** Opens the secrets this deployment asks for. Missing ones stop the deployment. */
export async function openSecrets(ring, repoId, list, names, env, me, trust) {
  const out = {}; for (const name of names) { const alias = await aliasFor(ring, repoId, `secret:${name}`); const s = (list || []).find((x) => { try { const o = JSON.parse(x.said.body); return o.name === alias && o.env === env; } catch { return false; } }); const o = s && (await readIt("secret", s.said, { vaultId: ring.vaultId, repoId })); if (!o || o.off || !byBoss(trust, o, s.said) || !s.box || (await sha256Hex(s.box)) !== o.boxes[me.id]) throw new PrivateError(`The secret ${name} isn't set for this machine. An admin can set it on the website.`, "NO_SECRET"); out[name] = (await openFor(me.identity, s.box, secretLabel(ring.vaultId, repoId, o, me.id))).value; } return out;
}
export const sayResult = (ring, repoId, signer, j, runner, { ok, artifact = "" }) => sayIt("check", signer, { vaultId: ring.vaultId, repoId, check: j.check, commit: j.commit, ok, job: j.job, runner, def: j.def, artifact });
export { openSigner };

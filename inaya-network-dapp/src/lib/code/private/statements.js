// src/lib/code/private/statements.js -- the signed sentences behind protected branches. Used by the customer's device to write and
// check them, and by our server to refuse a move that isn't allowed. They hold no names and no content: only random numbers and
// keyed fingerprints ("alias") that mean something only to people with the project's key.
//
//   policy    a manager says how a branch is protected.        { branchId, v, name, tip, need, who, emergency, checks, off, prev }
//   approval  one person looked at exactly this change.         { branchId, review, v, from, to, prev, by, ok, until }
//   move      the branch goes from one version to the next.     { branchId, gen, v, from, to, review, prev, by, emergency }
//
// And behind builds and deployments (pipeline.js):
//   rules     a manager says which pipeline files may run and how each environment is protected.   { v, defs, envs, prev }
//   runner    a manager lets one machine work for this project.   { runner, v, kind, envs, key, until, off, prev }
//   runnerkey the machine names its own keys, signed with the one-time key of its join code.      { runner, box, sign }
//   job       a person asks for exactly this work, once.          { job, run, check, kind, commit, def, v, trigger, needs, env, artifact, runner, until }
//   check     the machine says how that work ended.               { check, commit, ok, job, runner, def, artifact }
//   release   a person allows exactly this deployment.            { job, env, commit, artifact, v, ok, until }
//   secret    a manager set a deployment secret for some machines. { secret, env, name, boxes: { machine: hash }, off }
//   goal      a manager planned a date, or says it was reached.      { goal, kind, due, state, v, map, prev }
//
// from/to are fingerprints of whole commits, so an approval is worth nothing for any other result, any other starting point, any
// other branch or project, or after the rules changed. `prev` is the hash of the move before, which ties all moves to a chain.
import { checkText, sha256Hex, signText } from "./core.js";
export const APPROVAL_DAYS = 14; export const MAX_NEED = 5;
const HEX32 = /^[0-9a-f]{32}$/; const ALIAS = /^[0-9a-f]{64}$/; const SIG = /^[\w-]{86}$/; const PUB = /^[\w-]{87}$/; const BOXPUB = /^(?:[\w-]{87}|[\w-]{1666})$/; // signing keys; and keys that boxes are sealed to
const day = (s) => typeof s === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(s);
const hash = (s) => s === "" || ALIAS.test(s || "");
const whole = (n) => Number.isSafeInteger(n) && n > 0; const list = (l, max, ok) => Array.isArray(l) && l.length <= max && l.every(ok);
export const TRIGGERS = ["push", "review", "approved", "manual"]; export const MAX_DEFS = 20; export const MAX_ENVS = 10;
const SHAPE = {
  policy: (o) => HEX32.test(o.branchId) && Number.isSafeInteger(o.v) && o.v > 0 && ALIAS.test(o.name) && ALIAS.test(o.tip) && Number.isInteger(o.need) && o.need >= 0 && o.need <= MAX_NEED && ["managers", "all"].includes(o.who) && typeof o.emergency === "boolean" && Array.isArray(o.checks) && o.checks.length <= 20 && o.checks.every((x) => HEX32.test(x)) && typeof o.off === "boolean" && hash(o.prev),
  approval: (o) => HEX32.test(o.branchId) && HEX32.test(o.review) && Number.isSafeInteger(o.v) && ALIAS.test(o.from) && ALIAS.test(o.to) && hash(o.prev) && typeof o.ok === "boolean" && day(o.until),
  move: (o) => HEX32.test(o.branchId) && Number.isSafeInteger(o.gen) && o.gen > 0 && Number.isSafeInteger(o.v) && hash(o.from) && ALIAS.test(o.to) && (o.review === "" || HEX32.test(o.review)) && hash(o.prev) && typeof o.emergency === "boolean",
  check: (o) => HEX32.test(o.check) && ALIAS.test(o.commit) && typeof o.ok === "boolean" && HEX32.test(o.job) && HEX32.test(o.runner) && ALIAS.test(o.def) && hash(o.artifact),
  rules: (o) => whole(o.v) && hash(o.prev) && list(o.defs, MAX_DEFS, (x) => ALIAS.test(x)) && list(o.envs, MAX_ENVS, (e) => HEX32.test(e?.env) && HEX32.test(e.branch) && Number.isInteger(e.need) && e.need >= 0 && e.need <= MAX_NEED && ["managers", "all"].includes(e.who) && typeof e.self === "boolean") && new Set(o.envs.map((e) => e.env)).size === o.envs.length,
  runner: (o) => HEX32.test(o.runner) && whole(o.v) && ["build", "deploy"].includes(o.kind) && list(o.envs, MAX_ENVS, (x) => HEX32.test(x)) && (o.kind === "deploy") === !!o.envs.length && PUB.test(o.key) && day(o.until) && typeof o.off === "boolean" && hash(o.prev),
  runnerkey: (o) => HEX32.test(o.runner) && BOXPUB.test(o.box) && PUB.test(o.sign),
  job: (o) => HEX32.test(o.job) && HEX32.test(o.run) && HEX32.test(o.check) && ["build", "deploy"].includes(o.kind) && ALIAS.test(o.commit) && ALIAS.test(o.def) && whole(o.v) && TRIGGERS.includes(o.trigger) && list(o.needs, 20, (x) => HEX32.test(x)) && day(o.until) && (o.kind === "build" ? o.env === "" && o.artifact === "" && o.runner === "" : HEX32.test(o.env) && ALIAS.test(o.artifact) && HEX32.test(o.runner) && o.needs.length === 1 && o.trigger === "manual"),
  release: (o) => HEX32.test(o.job) && HEX32.test(o.env) && ALIAS.test(o.commit) && ALIAS.test(o.artifact) && whole(o.v) && typeof o.ok === "boolean" && day(o.until),
  goal: (o) => HEX32.test(o.goal) && ["milestone", "security"].includes(o.kind) && /^20\d\d-\d\d-\d\d$/.test(o.due) && !Number.isNaN(Date.parse(o.due)) && ["open", "done", "gone"].includes(o.state) && whole(o.v) && hash(o.map) && hash(o.prev),
  secret: (o) => HEX32.test(o.secret) && HEX32.test(o.env) && ALIAS.test(o.name) && o.boxes && typeof o.boxes === "object" && Object.keys(o.boxes).length <= 10 && Object.entries(o.boxes).every(([k, h]) => HEX32.test(k) && ALIAS.test(h)) && typeof o.off === "boolean",
};
export async function sayIt(kind, signer, o) { const body = JSON.stringify({ t: kind, at: new Date().toISOString(), ...o }); return { body, by: signer.pub, sig: await signText(signer, kind, body) }; }
/** The sentence, if it is really one of this kind, for this project, and signed with the key it names. Otherwise null. */
export async function readIt(kind, s, { vaultId, repoId }) {
  if (typeof s?.body !== "string" || s.body.length > 8000 || !PUB.test(s.by || "") || !SIG.test(s.sig || "")) return null; let o; try { o = JSON.parse(s.body); } catch { return null; }
  if (!o || o.t !== kind || o.vaultId !== vaultId || o.repoId !== repoId || !day(o.at) || (kind !== "check" && (typeof o.by !== "string" || o.by.length > 40)) || !SHAPE[kind](o)) return null;
  return (await checkText(s.by, kind, s.body, s.sig)) ? o : null;
}
export const clean = ({ body, by, sig }) => ({ body, by, sig });
export const hashOf = (s) => sha256Hex(s.body);
/** Does this yes or no count for exactly this deployment? */
export const allows = (a, j, now) => ["job", "env", "commit", "artifact", "v"].every((k) => a[k] === j[k]) && a.until > now;
/** Does this approval count for exactly this step of the branch? */
export const fits = (a, { branchId, review, v, from, to, prev }, now) => a.branchId === branchId && a.review === review && a.v === v && a.from === from && a.to === to && a.prev === prev && a.until > now;

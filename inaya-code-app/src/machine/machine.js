// src/machine/machine.js -- the customer's build machine. It asks for work over a normal outgoing connection (no open port), checks
// every signature itself, runs the work in a throwaway container, and sends back an encrypted log and a signed result.
// It holds the key of one project. A deployment machine also opens the secrets that were set for it, only while it deploys.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { chmod, mkdir, open, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getObject, putObject, readHead } from "../client.js";
import { epochOf, openFor, PrivateError, sealJson } from "../core.js";
import { PIPELINE_FILE, artifactAlias, checkJob, defAlias, joinMachine, openRules, openSecrets, parsePipeline, ringLabel, sayResult } from "../pipeline.js";
import { lock, unlock } from "../keystore.js";
import { caller, checkServer, home, read, SERVER, write } from "../store.js";
import { readIt } from "../statements.js";
import { verifyTrust } from "../trust.js";
import { HELPER, own, ready, run, sweep } from "./sandbox.js";
import { scan } from "./scan.js";

const LOG_HEAD = 1e6, LOG_TAIL = 4e6; const FILES_MAX = 2 * 1024 ** 3; const BEAT = Number(process.env.INAYA_CODE_BEAT_MS) || 30_000;
const file = (id, n) => `machines/${id}/${n}.json`; const folder = (id, ...p) => path.join(home(), "machines", id, ...p);
export const machines = () => { try { return readdirSync(path.join(home(), "machines")).filter((d) => /^[0-9a-f]{32}$/.test(d) && existsSync(folder(d, "machine.json"))); } catch { return []; } };
function save(m) { const { token, identity, signer, ring, root, ...rest } = m; delete rest.kept; const secrets = { token, identity, signer, ring, root }; const l = lock(home(), `machine:${m.id}`, secrets, machines().filter((x) => x !== m.id).every((x) => read(file(x, "machine"))?.kept !== "system")); write(file(m.id, "machine"), { ...rest, ...(l || { kept: "file", secrets }) }); }
export function load(id) { const x = read(file(id, "machine")); if (!x) throw new PrivateError("This computer isn't a build machine yet. Run: inaya-code machine join"); const { box, salt, secrets, ...rest } = x; return { ...rest, ...(secrets || unlock(home(), `machine:${id}`, x)) }; }
export async function join({ code, server = SERVER }) { const at = checkServer(server); const m = await joinMachine((token) => caller({ server: at, token }), code); const all = { ...m, server: at, scripts: {}, lan: false }; save(all); return { id: m.id, kind: m.kind, kept: read(file(m.id, "machine")).kept }; }
/** Forgets the keys. keep: leaves only the fingerprints of what was seen and done (for a machine that starts empty each time, github.js). */
export function leave(id, { keep } = {}) { if (!keep) return rmSync(folder(id), { recursive: true, force: true }); for (const f of readdirSync(folder(id))) if (!["seen.json", "done.json"].includes(f)) rmSync(folder(id, f), { recursive: true, force: true }); }
export function take(m) { save({ ...m, server: checkServer(m.server), scripts: {}, lan: false }); }
const mine = (p) => { const s = lstatSync(p); if (!path.isAbsolute(p) || !s.isFile() || !(s.mode & 0o111) || s.mode & 0o022) throw new PrivateError("Give the full path of a script that can be run and that only its owner can change (chmod 755)."); return p; };
/** Settings only somebody at this computer can change: which local scripts a deployment may start, and access to the own network. */
export function settings(id, { script, path: p, lan }) { const m = load(id); if (script) { if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(script)) throw new PrivateError("Use letters, numbers, - and _ for the name."); if (p) m.scripts[script] = mine(path.resolve(p)); else delete m.scripts[script]; } if (lan !== undefined) m.lan = lan; save(m); return { scripts: m.scripts, lan: m.lan }; }

const GIT = { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_LFS_SKIP_SMUDGE: "1" };
function git(dir, args, { ok, env, max = 64e6 } = {}) { return new Promise((res, rej) => { const p = spawn("git", ["--git-dir", dir, "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", ...args], { env: { ...process.env, ...GIT, ...env }, stdio: ["ignore", "pipe", "pipe"] }); const out = []; let n = 0, err = ""; p.stdout.on("data", (b) => { if ((n += b.length) < max) out.push(b); }); p.stderr.on("data", (b) => { err += b; }); p.on("error", rej); p.on("close", (c) => (ok ? res(c === 0) : c ? rej(new Error(err.trim().slice(0, 500) || "git stopped")) : res(Buffer.concat(out).toString("utf8")))); }); }
/** Brings the project's newest encrypted parts to this machine. Finished objects are checked by git: their name is their content. */
async function sync(dir, call, ring, repoId, packs) {
  const list = path.join(dir, "inaya-packs.json"); const has = async () => new Set(JSON.parse(await readFile(list, "utf8").catch(() => "[]"))); let done = await has(); const now = new Set(packs.map((p) => p.id)); if ([...done].filter((x) => !now.has(x)).length > 100) { rmSync(dir, { recursive: true, force: true }); done = new Set(); } if (!existsSync(path.join(dir, "HEAD"))) { await mkdir(dir, { recursive: true, mode: 0o700 }); await git(dir, ["init", "-q", "--bare"]); done = new Set(); }
  for (const p of packs) if (!done.has(p.id)) {
    const c = spawn("git", ["--git-dir", dir, "index-pack", "--stdin", "--fix-thin"], { env: { ...process.env, ...GIT }, stdio: ["pipe", "ignore", "pipe"] }); let err = ""; c.stderr.on("data", (b) => { err += b; }); c.stdin.on("error", () => {}); const end = new Promise((r) => c.on("close", r)); try { await getObject(call, ring, repoId, { id: p.id }, async (b) => { if (!c.stdin.write(b)) await Promise.race([new Promise((r) => c.stdin.once("drain", r)), end]); }); } catch (e) { c.kill(); throw e; } c.stdin.end(); if (await end) throw new Error(`git could not read a part: ${err.trim().slice(0, 300)}`); done.add(p.id); await writeFile(list, JSON.stringify([...done]));
  }
}
/** The files of one version, in a fresh folder. Links stay links. Big files are fetched too. */
async function checkout(dir, oid, to, { call, ring, repoId }) {
  await mkdir(to, { recursive: true, mode: 0o755 }); const env = { GIT_INDEX_FILE: `${to}.index`, GIT_WORK_TREE: to }; await git(dir, ["read-tree", oid], { env }); await git(dir, ["-c", "core.bare=false", "checkout-index", "-a", "-f"], { env }); rmSync(`${to}.index`, { force: true });
  const big = await new Promise((res) => { let s = ""; const p = spawn("git", ["--git-dir", dir, "grep", "-lzI", "-e", "^version https://git-lfs.github.com/spec/v1$", oid], { env: { ...process.env, ...GIT } }); p.stdout.on("data", (b) => { s += b; }); p.on("error", () => res([])); p.on("close", () => res(s.split("\0").filter(Boolean).map((x) => x.slice(oid.length + 1)))); });
  for (const f of big) { const t = path.join(to, f); const s = lstatSync(t); if (!s.isFile() || s.size > 1000) continue; const m = /^oid sha256:([0-9a-f]{64})$/m.exec(await readFile(t, "utf8")); if (!m) continue; const h = createHash("sha256"); const w = await open(t, "w"); try { await getObject(call, ring, repoId, { oid: m[1] }, async (b) => { h.update(b); await w.write(b); }); } finally { await w.close(); } if (h.digest("hex") !== m[1]) throw new Error("A big file doesn't match its fingerprint."); }
}
const upload = async (s, f) => { const h = await open(f, "r"); try { const { size } = await h.stat(); return await putObject(s.call, s.ring, s.repoId, { size, read: async (at, len) => { const b = Buffer.alloc(len); await h.read(b, 0, len, at); return new Uint8Array(b.buffer, b.byteOffset, len); } }); } finally { await h.close(); } };
const sum = async (f) => { const h = createHash("sha256"); const x = await open(f, "r"); try { for await (const b of x.createReadStream({ highWaterMark: 1 << 20 })) h.update(b); } finally { await x.close().catch(() => {}); } return h.digest("hex"); };

/** How a text looks inside base64, wherever it starts: also in "user:password" or with a line end after it. */
function inside64(v) { return [0, 1, 2].flatMap((o) => { const b = Buffer.concat([Buffer.alloc(o), Buffer.from(v)]); const t = b.toString("base64").slice([0, 2, 3][o], Math.floor((b.length * 8) / 6)); return [t, t.replaceAll("+", "-").replaceAll("/", "_")]; }); }
/** Keeps the start and the end of a long log, and takes every secret out before it is encrypted. */
export function logbook(secrets = {}) {
  const head = [], tail = []; let h = 0, t = 0, lost = 0; const hide = new Set(); for (const v of Object.values(secrets)) for (const x of [v, v.trim(), ...v.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 8), ...inside64(v), Buffer.from(v).toString("hex"), encodeURIComponent(v), JSON.stringify(v).slice(1, -1)]) if (x.length >= 4) hide.add(x); const order = [...hide].sort((a, b) => b.length - a.length);
  const add = (b) => { b = Buffer.from(b); if (h < LOG_HEAD) { const n = Math.min(b.length, LOG_HEAD - h); head.push(b.subarray(0, n)); h += n; b = b.subarray(n); } if (b.length) { tail.push(b); t += b.length; while (t - tail[0].length >= LOG_TAIL) { const x = tail.shift(); t -= x.length; lost += x.length; } } };
  const clean = (s) => { for (const x of order) s = s.replaceAll(x, "[secret]"); return s; }; // a cut could leave half a secret at the edge: the lines at both edges are dropped
  return { add, text: () => { if (!lost) return clean(Buffer.concat([...head, ...tail]).toString("utf8")); const a = Buffer.concat(head).toString("utf8"), b = Buffer.concat(tail).toString("utf8"); const edge = Math.max(200, ...order.map((x) => x.length)); return `${clean(a).slice(0, -edge)}\n\n[... ${Math.round(lost / 1024)} KB left out ...]\n\n${clean(b).slice(edge)}`; }, clean };
}
const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`; const script = (steps) => `set -e\n${steps.map((s) => `printf '%s\\n' ${quote(`$ ${s}`)}\n${s}`).join("\n")}\n`;

async function pack(base, ws, paths, to, log) {
  let n = 0; const w = createWriteStream(to, { mode: 0o600 }); const stop = new AbortController(); const r = await run({ ...base, id: `${base.id}-pack`, image: HELPER, entry: "sh", args: ["-c", 'for p in "$@"; do [ -e "$p" ] || { echo "missing: $p" >&2; exit 44; }; done; exec tar -cf - -- "$@"', "pack", ...paths], dir: ws, readOnly: true, hosts: [], open: false, minutes: 15, log, signal: stop.signal, onOut: (b) => { if ((n += b.length) > FILES_MAX) stop.abort(); else w.write(b); } }); await new Promise((res, rej) => { w.on("error", rej); w.end(res); });
  if (n > FILES_MAX) throw new Error("The files to keep are bigger than 2 GB."); if (r.code) throw new Error('The files to keep couldn\'t be collected. Check "artifacts" in the pipeline file.'); return { size: n, sha256: await sum(to) };
}
/** Unpacks what a build made. A file that would land outside the folder, or a link that points outside, stops the deployment. */
async function unpack(tar, to) {
  await mkdir(to, { recursive: true }); await new Promise((res, rej) => { const p = spawn("tar", ["-xf", tar, "-C", to, "--no-same-owner", "--no-same-permissions"], { stdio: ["ignore", "ignore", "pipe"] }); let e = ""; p.stderr.on("data", (b) => { e += b; }); p.on("error", rej); p.on("close", (c) => (c ? rej(new Error(`The files couldn't be unpacked. ${e.trim().slice(0, 200)}`)) : res())); });
  const top = realpathSync(to); for (const e of readdirSync(top, { withFileTypes: true, recursive: true })) if (e.isSymbolicLink()) { let t; try { t = realpathSync(path.join(e.parentPath, e.name)); } catch { t = null; } if (!t || !(t === top || t.startsWith(top + path.sep))) throw new Error(`The files contain a link that points outside: ${e.name}`); } else if (!e.isFile() && !e.isDirectory()) throw new Error(`The files contain something that isn't a file: ${e.name}`);
}
/** The two ways to deploy. Another one only needs this shape: ({ ... }) => { code, why }. */
export const ADAPTERS = {
  container: (o) => run({ ...o.base, id: o.id, image: o.plan.image, entry: "sh", args: ["-c", script(o.plan.steps)], env: { ...o.plan.env, ...o.about }, secrets: o.secrets, dir: o.ws, hosts: o.plan.hosts, open: o.plan.open, minutes: o.plan.minutes, memory: o.plan.memory, cpus: o.plan.cpus, log: o.log, signal: o.signal }),
  /** The customer's own script on this computer. Somebody at this computer has to allow it by name first. */
  script: (o) => new Promise((res) => {
    const f = o.scripts[o.plan.script]; if (!f) throw new Error(`The script "${o.plan.script}" isn't allowed on this machine. Run there: inaya-code machine allow ${o.plan.script} /path/to/script`); mine(f); let why = null; const p = spawn(f, [], { cwd: o.ws, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", HOME: os.homedir(), LANG: "C.UTF-8", ...o.about, ...o.secrets } }); const kill = (w) => { why ||= w; try { process.kill(-p.pid, "SIGTERM"); } catch { /* gone */ } setTimeout(() => { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }, 10_000).unref(); };
    const asked = () => kill("stopped"); o.signal.addEventListener("abort", asked, { once: true }); const t = setTimeout(() => kill("time"), o.plan.minutes * 60_000); p.stdout.on("data", o.log); p.stderr.on("data", o.log); p.on("error", (e) => { clearTimeout(t); o.log(`${e.message}\n`); res({ code: 126, why }); }); p.on("close", (code) => { clearTimeout(t); o.signal.removeEventListener("abort", asked); res({ code: code ?? 137, why }); });
  }),
};

/** One machine at work. say(text) reports what happens. */
export function machine(id, { say = () => {}, app = "", via = process.env.INAYA_RUNNER_PROXY || null } = {}) {
  let m = load(id); const call = caller(m); const halt = new AbortController(); let working = null; const known = () => read(file(id, "seen")) || {}; const remember = (x) => write(file(id, "seen"), { ...known(), ...x }); const done = () => read(file(id, "done")) || {}; const note = (job, x) => { const now = Date.now(); write(file(id, "done"), Object.fromEntries([...Object.entries(done()).filter(([, v]) => now - v.at < 14 * 86400_000), [job, { ...done()[job], ...x, at: now }]])); };
  /** The newest rules, people and versions, every one checked and never older than before. */
  async function look() {
    const s = await call("runner.me"); if (s.vaultId !== m.vaultId) throw new PrivateError("The server answered for another company.", "JOB_REFUSED"); const seen = known(); const trust = await verifyTrust({ vaultId: m.vaultId }, s.trust, seen.trust || { root: m.root }); if (!trust) throw new PrivateError("The list of signing keys is missing.", "JOB_REFUSED"); remember({ trust: trust.pin });
    if (s.epoch > epochOf(m.ring)) { if (!s.grant?.box || s.grant.epoch !== s.epoch) return { wait: "The company key was changed. An admin has to open Builds on the website once, so this machine gets the new one." }; const next = await openFor(m.identity, s.grant.box, ringLabel(m.ring, m.repoId, id)); if (next.vaultId !== m.vaultId || next.keys.length <= m.ring.keys.length || m.ring.keys.some((k, i) => k !== next.keys[i])) throw new PrivateError("The new key from the server doesn't match the one this machine has.", "JOB_REFUSED"); m = { ...m, ring: { vaultId: next.vaultId, keys: next.keys } }; save(m); say("got the project's new key"); }
    const cert = await readIt("runner", s.cert, { vaultId: m.vaultId, repoId: m.repoId }); if (!cert || cert.runner !== id || cert.off || !trust.bosses.has(s.cert.by)) throw new PrivateError("This machine's permission isn't in order.", "JOB_REFUSED"); const rules = await openRules(m.ring, m.repoId, s.rules, trust, seen.rules); if (rules.v) remember({ rules: { v: rules.v, hash: rules.hash } }); const head = await readHead(call, m.ring, m.repoId, seen.head, trust); remember({ head: { gen: head.gen, hash: head.hash, guards: head.guards } }); return { trust, rules, head, me: { id, kind: cert.kind, envs: cert.envs, identity: m.identity } };
  }
  async function work(x) {
    const ids = { vaultId: m.vaultId, repoId: m.repoId }; const j = await readIt("job", x.job, ids); if (!j || j.job !== x.id) { say("refused a job without a valid signature"); return; } const was = done()[j.job]; if (was && (j.kind === "deploy" || was.end)) { say(`refused job ${j.job.slice(0, 8)}: it already ran here`); return; }
    const dir = folder(id, "work", `${j.job.slice(0, 12)}-${randomBytes(4).toString("hex")}`); const ws = path.join(dir, "files"); await mkdir(dir, { recursive: true, mode: 0o700 }); const stop = new AbortController(); const quit = () => stop.abort(); halt.signal.addEventListener("abort", quit, { once: true }); let gone = false, cancelled = false, book = logbook(); const log = (b) => book.add(b); const started = Date.now(); const objects = []; const out = {}; let ok = false; let artifact = "";
    const beat = async () => { try { const r = await call("job.beat", { id: x.id, attempt: x.attempt }); if (r.stop && j.kind === "build") { gone = "the server gave this job to another machine"; stop.abort(); } if (r.cancel) { cancelled = true; stop.abort(); } } catch (e) { if (e.status === 401) { gone = "this machine was removed, so the work was stopped"; stop.abort(); } /* offline: go on, the next one may arrive */ } }; await beat(); const timer = setInterval(beat, BEAT); const git0 = folder(id, "code.git");
    try {
      if (stop.signal.aborted) throw new Error("Stopped before it began."); const l = await look(); if (l.wait) throw new Error(l.wait); await sync(git0, call, m.ring, m.repoId, l.head.manifest.packs); const { said, artifact: art } = await checkJob(m.ring, m.repoId, x, { ...l, branches: l.head.branches, inBranch: (oid, tip) => git(git0, ["merge-base", "--is-ancestor", oid, tip], { ok: true }) }); note(j.job, { start: true });
      const text = await git(git0, ["cat-file", "blob", `${said.oid}:${PIPELINE_FILE}`]); if ((await defAlias(m.ring, m.repoId, text)) !== j.def) throw new PrivateError("Stopped: this version has another pipeline file than the approved one.", "JOB_REFUSED"); const pipe = parsePipeline(text); const base = { label: id, id: `${j.job.slice(0, 12)}-${x.attempt}`, lan: m.lan, via }; const about = { CI: "true", INAYA_COMMIT: said.oid, INAYA_BRANCH: String(said.ref || "").replace(/^refs\/heads\//, ""), INAYA_TASK: said.task }; let r;
      say(`${j.kind === "deploy" ? "deploying to" : "running"} ${said.task}`); log(`${said.task}, version ${said.oid.slice(0, 10)}\n`);
      if (j.kind === "build") {
        const t = Object.hasOwn(pipe.tasks, said.task) ? pipe.tasks[said.task] : null; if (!t) throw new Error("The pipeline file doesn't have this task."); await checkout(git0, said.oid, ws, { call, ring: m.ring, repoId: m.repoId });
        if (t.scan) { await chmod(dir, 0o755); const o = path.join(dir, "out"); await mkdir(o); await chmod(o, 0o777); await own(ws); await own(o); const s = await scan(t.scan, { dir: ws, out: o, cache: folder(id, "cache"), base: { ...base, minutes: t.minutes, signal: stop.signal }, log }); r = { code: s.ok ? 0 : 1, why: null }; out.summary = s.summary; out.findings = s.findings.slice(0, 60).map(({ id: i, where, level, text: d, fixed, ignored, stops }) => ({ id: String(i).slice(0, 120), where: String(where).slice(0, 160), level, text: String(d || "").slice(0, 160), fixed, ignored, stops })); const rep = path.join(dir, "report.json"); await writeFile(rep, JSON.stringify(s.findings, null, 1)); out.report = await upload({ call, ring: m.ring, repoId: m.repoId }, rep); objects.push(out.report.id); if (s.sbom) { out.sbom = await upload({ call, ring: m.ring, repoId: m.repoId }, s.sbom); objects.push(out.sbom.id); } }
        else { await chmod(dir, 0o755); await own(ws); r = await run({ ...base, image: t.image, entry: "sh", args: ["-c", script(t.steps)], env: { ...t.env, ...about }, dir: ws, hosts: t.hosts, minutes: t.minutes, memory: t.memory, cpus: t.cpus, log, signal: stop.signal }); out.image = r.digest; if (!r.code && t.artifacts.length) { const f = path.join(dir, "files.tar"); const a = await pack({ ...base, signal: undefined }, ws, t.artifacts, f, log); const up = await upload({ call, ring: m.ring, repoId: m.repoId }, f); out.artifact = { id: up.id, ...a }; objects.push(up.id); artifact = await artifactAlias(m.ring, m.repoId, a.sha256); log(`kept ${t.artifacts.join(", ")}: ${a.sha256}\n`); } }
      } else {
        const t = pipe.deploy[said.task]; if (!t) throw new Error("The pipeline file doesn't have this deployment."); const secrets = await openSecrets(m.ring, m.repoId, x.secrets, t.secrets, j.env, l.me, l.trust); book = logbook(secrets); log(`${said.task}, version ${said.oid.slice(0, 10)}, files ${art.sha256}\n`); const f = path.join(dir, "files.tar"); const w = await open(f, "wx", 0o600); try { await getObject(call, m.ring, m.repoId, { id: art.id }, async (b) => { await w.write(b); }); } finally { await w.close(); } if ((await sum(f)) !== art.sha256) throw new PrivateError("Stopped: the files are not the approved ones.", "JOB_REFUSED"); await unpack(f, ws); await chmod(dir, 0o755); if (!t.script) await own(ws); artifact = j.artifact; if (stop.signal.aborted) throw new Error("Stopped before it began."); note(j.job, { run: true });
        r = await ADAPTERS[t.script ? "script" : "container"]({ base, id: base.id, plan: t, ws, secrets, about: { ...about, INAYA_ENVIRONMENT: said.task, INAYA_FILES: t.script ? ws : "/work", INAYA_FILES_SHA256: art.sha256 }, scripts: m.scripts, log, signal: stop.signal });
      }
      out.code = r.code; ok = r.code === 0; if (r.why) { out.why = r.why; log(`\n${{ time: "Stopped: it took longer than allowed.", disk: "Stopped: it used more than 10 GB of disk.", stopped: "Stopped." }[r.why]}\n`); } else if (r.code) log(`\nEnded with code ${r.code}\n`);
    } catch (e) { ok = false; out.refused = e.code === "JOB_REFUSED"; out.error = book.clean(String(e.message)).slice(0, 500); log(`\n${e.message}\n`); say(book.clean(e.message)); }
    try {
      if (halt.signal.aborted && !cancelled) { if (j.kind === "build") return; out.why = "machine"; } if (gone) { say(gone); return; } if (!ok) { artifact = j.kind === "deploy" ? artifact : ""; delete out.artifact; } const f = path.join(dir, "log.txt"); await writeFile(f, book.text() || "\n", { mode: 0o600 }); let up = null; for (let i = 0; !up; i++) try { up = await upload({ call, ring: m.ring, repoId: m.repoId }, f); } catch (e) { if (i > 4 || e.status === 401) { say(`the log couldn't be sent: ${e.message}`); break; } await new Promise((r) => setTimeout(r, 2000 * 2 ** i)); } if (up) { out.log = up; objects.unshift(up.id); } out.seconds = Math.round((Date.now() - started) / 1000);
      const body = { id: x.id, attempt: x.attempt, cancelled, objects: objects.filter((o) => ok || o !== out.artifact?.id), out: await sealJson(m.ring, m.repoId, `result/${j.job}`, x.attempt, out), result: await sayResult(m.ring, m.repoId, m.signer, j, id, { ok, artifact }) }; for (let i = 0; ; i++) try { const s = await call("job.done", body); note(j.job, { end: s.state }); say(`${s.state} (${out.seconds} s)`); break; } catch (e) { if (e.code === "GONE" || e.status === 401 || i > 6) { note(j.job, { end: "unsent" }); say(`the result couldn't be delivered: ${e.message}`); break; } await new Promise((r) => setTimeout(r, 2000 * 2 ** i)); }
    } finally { clearInterval(timer); halt.signal.removeEventListener("abort", quit); rmSync(dir, { recursive: true, force: true }); }
  }
  /** Asks once for work and does it. Returns "worked", "soon", "idle", "paused" or a text to wait for. */
  async function once() { const r = await call("job.next", { os: `${os.type()} ${os.arch()}`, app }); if (r.paused) return "paused"; if (!r.job) return r.soon ? "soon" : "idle"; working = work(r.job); try { await working; } finally { working = null; } return "worked"; }
  /** Does what is waiting now, and what follows from it, then ends. Returns how many jobs it did. */
  async function drain({ wait, calm, limit }) {
    say(`Docker ${await ready()} is ready`); await sweep(id); const begun = Date.now(); let n = 0, quietAt = 0, bad = 0;
    while (!halt.signal.aborted && Date.now() - begun < limit) {
      let r; try { r = await once(); bad = 0; } catch (e) { if (e.status === 401) throw new PrivateError("This machine was removed by an admin, or its access ended. Make a new key with: inaya-code machine github"); if (++bad > 5) throw e; say(e.message); r = "soon"; }
      if (r === "worked") { n++; quietAt = Date.now(); continue; } if (r === "paused") { say("paused by an admin"); break; } if (r === "idle" && Date.now() - quietAt >= (n ? calm : 0)) break; if (Date.now() - Math.max(quietAt, begun) > 5 * calm) break; /* what is left waits for another machine or a person */ await new Promise((x) => setTimeout(x, wait));
    }
    say(n ? `finished ${n} job${n === 1 ? "" : "s"}` : "nothing is waiting"); return n;
  }
  return {
    drain, once, look, stop: async () => { halt.abort(); await working?.catch(() => {}); },
    async start() {
      say(`Docker ${await ready()} is ready`); await sweep(id); rmSync(folder(id, "work"), { recursive: true, force: true }); let quietAt = Date.now(), last = "", bad = 0; say("waiting for work");
      while (!halt.signal.aborted) {
        let wait; try { const r = await once(); bad = 0; if (r !== last && r === "paused") say("paused by an admin"); last = r; if (r === "worked") { quietAt = Date.now(); continue; } if (r === "soon") quietAt = Date.now(); wait = Date.now() - quietAt < 300_000 ? 5000 : 20_000; }
        catch (e) { if (e.status === 401) throw new PrivateError("This machine was removed by an admin, or its access ended. Join again with a new code."); say(e.message); wait = Math.min(60_000, 5000 * 2 ** bad++); } await new Promise((r) => { const t = setTimeout(r, wait); halt.signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true }); });
      }
    },
  };
}
export const UNIT = (bin, user) => `[Unit]\nDescription=Inaya Code build machine\nAfter=network-online.target docker.service\nWants=network-online.target\n\n[Service]\nUser=${user}\nExecStart=${bin} machine start\nRestart=always\nRestartSec=10\nNoNewPrivileges=true\nProtectSystem=full\nProtectKernelTunables=true\nProtectKernelModules=true\nProtectControlGroups=true\n# If the keys are locked with a passphrase, put INAYA_CODE_KEY_PASSPHRASE=... in this file (chmod 600, owner root):\nEnvironmentFile=-/etc/inaya-code-machine.env\n\n[Install]\nWantedBy=multi-user.target\n`;

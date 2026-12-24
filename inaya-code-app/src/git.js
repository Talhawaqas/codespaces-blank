// src/git.js -- lets git itself work with encrypted projects: git clone / pull / push inaya://company/project
// git starts this as "git-remote-inaya". Everything is packed, encrypted and opened on this computer.
import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { getObject, putObject, readHead, writeHead } from "./client.js";
import { PIPELINE_FILE, openRules, startJobs } from "./pipeline.js";
import { findProject, parseUrl, remember, seen, session } from "./store.js";

const say = (t) => process.stderr.write(`inaya: ${t}\n`);
const git = (args, { input, ok } = {}) => new Promise((res, rej) => { const p = execFile("git", args, { maxBuffer: 512e6 }, (e, out, err) => (e && !(ok && typeof e.code === "number") ? rej(new Error(err.trim() || e.message)) : res(ok ? !e : out))); if (input !== undefined) { p.stdin.on("error", () => {}); p.stdin.end(input); } });
const has = (oid) => git(["cat-file", "-e", `${oid}^{object}`], { ok: true });
const size = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`);
const MANY = 40; const REPACK_MAX = 2 * 1024 ** 3;

async function sha256File(file) { const h = createHash("sha256"); const f = await open(file, "r"); try { for await (const b of f.createReadStream({ highWaterMark: 1 << 20 })) h.update(b); } finally { await f.close().catch(() => {}); } return h.digest("hex"); }

export async function remoteHelper(url) {
  const { slug, name } = parseUrl(url); const dir = path.join(process.env.GIT_DIR || (await git(["rev-parse", "--absolute-git-dir"])).trim(), "inaya"); let s, project, head;
  const ready = async () => { if (!s) { s = await session(slug); project = findProject(s, name); await mkdir(path.join(dir, "tmp"), { recursive: true }); await lfsSettings(); } };
  const load = async () => { await ready(); head = await readHead(s.call, project.ring, project.id, seen(s.status.vaultId, project.id), s.trust); if (s.trust && head.saved?.state === "unknown") say("careful: the newest version was saved with a signing key that your admin hasn't confirmed yet"); remember(s.status.vaultId, project.id, head); };
  const listFile = () => path.join(dir, `packs-${project.id}.json`); const have = async () => new Set(JSON.parse(await readFile(listFile(), "utf8").catch(() => "[]")));

  async function getPacks(all) {
    const done = all ? new Set() : await have(); const todo = head.manifest.packs.filter((p) => !done.has(p.id)); if (!todo.length) return;
    say(`getting ${todo.length} encrypted part${todo.length === 1 ? "" : "s"} (${size(todo.reduce((n, p) => n + p.size, 0))}) and opening on this computer`);
    for (const p of todo) {
      const child = spawn("git", ["index-pack", "--stdin", "--fix-thin"], { stdio: ["pipe", "ignore", "pipe"] }); let err = ""; child.stderr.on("data", (d) => { err += d; }); const end = new Promise((res) => child.on("close", res)); child.stdin.on("error", () => {});
      try { await getObject(s.call, project.ring, project.id, { id: p.id }, async (b) => { if (!child.stdin.write(b)) await Promise.race([new Promise((r) => child.stdin.once("drain", r)), end]); }); } catch (e) { child.kill(); throw e; }
      child.stdin.end(); if (await end) throw new Error(`git could not read a part: ${err.trim()}`); done.add(p.id); await writeFile(listFile(), JSON.stringify([...done]));
    }
  }
  const complete = (tips) => git(["rev-list", "--objects", "--quiet", "--stdin"], { input: `${tips.join("\n")}\n--not\n--all\n`, ok: true });
  async function fetchAll(tips) { await getPacks(false); if (!(await complete(tips))) { await getPacks(true); if (!(await complete(tips))) throw new Error("Part of this project is missing on the server."); } }

  /** Packs everything reachable from `want` and not from `not`, encrypts and uploads it. Null when there is nothing to send. */
  async function sendPack(want, not, basedOn) {
    // If sending breaks off, the packed file and its state stay in .git/inaya, and the next push sends only what is missing.
    const half = path.join(dir, `unsent-${project.id}`); const state = `${half}.json`; const key = createHash("sha256").update([...want].sort().join("\n")).digest("hex");
    const send = async (file, sum) => {
      const f = await open(file, "r");
      try {
        const total = (await f.stat()).size; const keep = basedOn && { sum, load: async () => JSON.parse(await readFile(state, "utf8").catch(() => "null"))?.up, save: async (up) => { await writeFile(`${state}.tmp`, JSON.stringify({ key, basedOn, at: Date.now(), up }), { mode: 0o600 }); await rename(`${state}.tmp`, state); }, clear: async () => { await rm(state, { force: true }); } };
        return await putObject(s.call, project.ring, project.id, { size: total, read: async (at, len) => { const b = Buffer.alloc(len); await f.read(b, 0, len, at); return new Uint8Array(b.buffer, b.byteOffset, len); } }, { resume: keep, onResume: (n, all) => say(`continuing an upload that was interrupted: ${Math.floor((100 * n) / all)}% was already sent`) });
      } finally { await f.close(); }
    };
    if (basedOn) {
      const was = JSON.parse(await readFile(state, "utf8").catch(() => "null")); const now = new Set(basedOn);
      if (was && was.key === key && Date.now() - was.at < 2 * 86400_000 && was.basedOn.every((id) => now.has(id))) { const sum = await sha256File(half).catch(() => null); if (sum && sum === was.up.sum) { basedOn = was.basedOn; const p = await send(half, sum); await rm(half, { force: true }); return p; } }
      await rm(state, { force: true }); await rm(half, { force: true });
    }
    const file = basedOn ? half : path.join(dir, "tmp", randomBytes(6).toString("hex")); let sent = !basedOn;
    try {
      const child = spawn("git", ["pack-objects", "--revs", "--stdout", "--delta-base-offset", "-q"], { stdio: ["pipe", "pipe", "pipe"] }); let err = ""; child.stderr.on("data", (d) => { err += d; }); child.stdin.on("error", () => {});
      const out = createWriteStream(file, { mode: 0o600 }); const saved = new Promise((res, rej) => { out.on("close", res); out.on("error", rej); }); child.stdout.pipe(out); const end = new Promise((res) => child.on("close", res));
      child.stdin.end([...want, ...not.map((x) => `^${x}`)].join("\n") + "\n"); const code = await end; await saved; if (code) throw new Error(err.trim() || "git could not prepare your changes.");
      const f = await open(file, "r"); const top = Buffer.alloc(12); let total; try { total = (await f.stat()).size; await f.read(top, 0, 12, 0); } finally { await f.close(); } if (top.readUInt32BE(8) === 0) { sent = true; return null; } say(`encrypting and sending ${size(total)}`);
      const p = await send(file, basedOn && (await sha256File(file))); sent = true; return p;
    } finally { if (sent || !(await readFile(state, "utf8").catch(() => ""))) await rm(file, { force: true }); }
  }

  async function push(specs) {
    const say1 = new Map(); const pause = path.join(dir, `join-later-${project.id}`); let join = Date.now() > Number(await readFile(pause, "utf8").catch(() => 0)); let sent = null; // { pack, basedOn } of an earlier try in this same push
    for (let tries = 0; ; tries++) {
      say1.clear(); const refs = { ...head.manifest.refs }; const want = [];
      for (const { force, src, dst } of specs) {
        const guard = head.branches.find((b) => b.ref === dst); if (guard) { if (src && (await git(["rev-parse", "--verify", src])).trim() === guard.oid) say1.set(dst, `ok ${dst}`); else say1.set(dst, `error ${dst} this branch is protected. Push to another branch and open a review on the website`); continue; }
        if (!src) { if (!refs[dst]) say1.set(dst, `error ${dst} not found`); else if (dst === head.manifest.head) say1.set(dst, `error ${dst} the main branch can't be deleted`); else { delete refs[dst]; say1.set(dst, `ok ${dst}`); } continue; }
        const oid = (await git(["rev-parse", "--verify", src])).trim(); const old = refs[dst];
        if (old && old !== oid && !force) { if (dst.startsWith("refs/tags/")) { say1.set(dst, `error ${dst} already exists`); continue; } if (!(await has(old))) { say1.set(dst, `error ${dst} fetch first`); continue; } if (!(await git(["merge-base", "--is-ancestor", old, oid], { ok: true }))) { say1.set(dst, `error ${dst} non-fast-forward`); continue; } }
        refs[dst] = oid; want.push(oid); say1.set(dst, `ok ${dst}`);
      }
      if (![...say1.values()].some((v) => v.startsWith("ok"))) return say1;
      let packs = [...head.manifest.packs]; const ids = new Set(packs.map((p) => p.id));
      if (want.length) {
        if (!sent || !sent.basedOn.every((id) => ids.has(id))) { const known = []; for (const o of new Set(Object.values(head.manifest.refs))) if (await has(o)) known.push(o); const pack = await sendPack(want, known, [...ids]); sent = { pack, basedOn: [...ids] }; }
        if (sent.pack && !ids.has(sent.pack.id)) packs.push(sent.pack); // already there if our save worked but its answer was lost
      }
      const tips = [...new Set(Object.values(refs))]; let whole = null;
      const many = packs; if (join && packs.length > MANY && packs.reduce((n, p) => n + p.size, 0) < REPACK_MAX && tips.length && (await complete2(tips))) { say("tidying up: joining many small parts into one"); whole = await sendPack(tips, []); if (whole) packs = [whole]; }
      const branches = Object.keys(refs).filter((r) => r.startsWith("refs/heads/")); let main = head.manifest.head; if (!refs[main]) main = branches.find((b) => b === "refs/heads/main") || branches.find((b) => b === "refs/heads/master") || branches[0] || "";
      try { head = await writeHead(s.call, project.ring, project.id, head, { head: main, refs, packs }, s.me); remember(s.status.vaultId, project.id, head); const mine = await have(); for (const p of packs) if (p === sent?.pack || p === whole) mine.add(p.id); await writeFile(listFile(), JSON.stringify([...mine])); return say1; }
      catch (e) { if (e.code === "KEPT_FULL" && whole && many.length <= 400) { join = false; await writeFile(pause, String(Date.now() + 86400_000)); continue; } /* earlier versions are using the room: save without joining */ if (e.code !== "CONFLICT" || tries >= 8) throw e; await new Promise((r) => setTimeout(r, 200 + Math.random() * 600 * (tries + 1))); await load(); }
    }
  }
  /** The approved pipeline file may ask for work after a push. A problem here never stops the push: the code is already saved. */
  async function start(specs, answers) {
    if (!s.status.runners || !s.me) return; for (const { src, dst } of specs) if (src && dst.startsWith("refs/heads/") && answers.get(dst)?.startsWith("ok") && !head.branches.some((b) => b.ref === dst)) try {
      const oid = (await git(["rev-parse", "--verify", src])).trim(); const text = await git(["cat-file", "blob", `${oid}:${PIPELINE_FILE}`]).catch(() => null); if (!text) continue; const p = await s.call("pipe.get", { repoId: project.id }); const rules = await openRules(project.ring, project.id, p.rules, s.trust); if (!rules.v) continue; const title = (await git(["log", "-1", "--format=%s", oid])).trim(); const r = await startJobs(s.call, project.ring, project.id, { text, oid, ref: dst, trigger: "push", title }, rules, s.me); if (r.jobs?.length) say(`started ${r.jobs.length} task${r.jobs.length === 1 ? "" : "s"} for ${dst.slice(11)}. See: inaya-code builds ${project.name}`); else if (r.skipped === "not_approved") say(`nothing was started: this version's ${PIPELINE_FILE} isn't approved yet. An admin can approve it on the website`);
    } catch (e) { say(`the code is saved, but no build was started: ${e.message}`); }
  }
  const complete2 = async (tips) => { for (const t of tips) if (!(await has(t))) return false; return git(["rev-list", "--objects", "--quiet", "--stdin"], { input: `${tips.join("\n")}\n`, ok: true }); };

  /** Big files (Git LFS) go through this program too. Set per project folder, never for the whole computer. */
  async function lfsSettings() {
    // The desktop app starts this through small launcher files (INAYA_CODE_BIN); the npm install runs node directly.
    const bin = process.env.INAYA_CODE_BIN; const agent = fileURLToPath(new URL("../bin/inaya-code-lfs.mjs", import.meta.url));
    const set = { "lfs.standalonetransferagent": "inaya", "lfs.customtransfer.inaya.path": bin ? path.join(bin, "inaya-code-lfs") : process.execPath, "lfs.customtransfer.inaya.args": bin ? `"${url}"` : `"${agent}" "${url}"`, "lfs.customtransfer.inaya.concurrent": "false", "lfs.locksverify": "false" };
    const now = (await git(["config", "--local", "--list"]).catch(() => "")).split("\n"); for (const [k, v] of Object.entries(set)) if (!now.includes(`${k}=${v}`)) await git(["config", "--local", k, v]).catch(() => {});
  }

  const out = (t) => process.stdout.write(t); let batch = [];
  for await (const line of readline.createInterface({ input: process.stdin })) {
    if (line === "capabilities") out("fetch\npush\noption\n\n");
    else if (line.startsWith("option ")) out("unsupported\n");
    else if (line.startsWith("list")) { await load(); const { refs, head: h } = head.manifest; if (h && refs[h] && !line.includes("for-push")) out(`@${h} HEAD\n`); for (const [r, o] of Object.entries(refs)) out(`${o} ${r}\n`); out("\n"); }
    else if (line.startsWith("fetch ") || line.startsWith("push ")) batch.push(line);
    else if (line === "") {
      if (!batch.length) break; const work = batch; batch = [];
      if (work[0].startsWith("fetch ")) { await fetchAll([...new Set(work.map((l) => l.split(" ")[1]))]); out("\n"); }
      else { const specs = work.map((l) => { const m = l.slice(5).match(/^(\+?)([^:]*):(.+)$/); return { force: !!m[1], src: m[2], dst: m[3] }; }); let r; try { r = await push(specs); await start(specs, r); } catch (e) { r = new Map(specs.map((x) => [x.dst, `error ${x.dst} ${e.message.replace(/\s+/g, " ")}`])); } out(`${[...r.values()].join("\n")}\n\n`); }
    }
  }
}

/** Remembers which parts of a big file were sent, so a broken upload continues. A big file's name is its SHA-256. */
async function halfFile(oid) {
  const dir = path.join(process.env.GIT_DIR ? path.resolve(process.env.GIT_DIR) : (await git(["rev-parse", "--absolute-git-dir"])).trim(), "inaya"); await mkdir(dir, { recursive: true }); const f = path.join(dir, `unsent-big-${oid}.json`);
  return { sum: oid, load: async () => { try { return JSON.parse(await readFile(f, "utf8")); } catch { return null; } }, save: async (x) => { await writeFile(`${f}.tmp`, JSON.stringify(x), { mode: 0o600 }); await rename(`${f}.tmp`, f); }, clear: async () => { await rm(f, { force: true }); } };
}
/** Git LFS "custom transfer agent": big files go straight to encrypted storage. */
export async function lfsAgent(url) {
  const { slug, name } = parseUrl(url); let s, project; const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`); const { createHash } = await import("node:crypto"); const os = await import("node:os");
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const m = JSON.parse(line); if (m.event === "terminate") break;
    try {
      if (m.event === "init") { s = await session(slug); project = findProject(s, name); send({}); continue; }
      if (!/^[0-9a-f]{64}$/.test(m.oid)) throw new Error("Unknown big file."); const step = (n, total) => send({ event: "progress", oid: m.oid, bytesSoFar: total, bytesSinceLast: n });
      if (m.event === "upload") {
        const there = await s.call("obj.info", { repoId: project.id, alias: await (await import("./core.js")).aliasFor(project.ring, project.id, m.oid) }).catch((e) => { if (e.status === 404) return null; throw e; });
        if (!there) { const f = await open(m.path, "r"); try { await putObject(s.call, project.ring, project.id, { size: m.size, read: async (at, len) => { const b = Buffer.alloc(len); await f.read(b, 0, len, at); return new Uint8Array(b.buffer, b.byteOffset, len); } }, { oid: m.oid, onProgress: step, resume: await halfFile(m.oid) }); } finally { await f.close(); } }
        send({ event: "complete", oid: m.oid });
      } else if (m.event === "download") {
        const file = path.join(os.tmpdir(), `inaya-lfs-${randomBytes(8).toString("hex")}`); const f = await open(file, "wx", 0o600); const h = createHash("sha256"); let n = 0;
        try { await getObject(s.call, project.ring, project.id, { oid: m.oid }, async (b) => { h.update(b); await f.write(b); n += b.length; step(b.length, n); }); } catch (e) { await f.close(); await rm(file, { force: true }); throw e; }
        await f.close(); if (h.digest("hex") !== m.oid) { await rm(file, { force: true }); throw new Error("The big file doesn't match its fingerprint."); } send({ event: "complete", oid: m.oid, path: file });
      }
    } catch (e) { send(m.event === "init" ? { error: { code: 1, message: e.message } } : { event: "complete", oid: m.oid, error: { code: 1, message: e.message } }); }
  }
}
export { git };

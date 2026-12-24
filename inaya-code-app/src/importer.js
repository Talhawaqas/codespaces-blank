// importer.js -- brings a project from GitHub, GitLab, Bitbucket, any other Git server or a folder into Inaya Code.
// It runs on this computer only. The source is only ever read; its sign-in stays in memory or in git's own key store and is
// never written down or sent to Inaya. Branches, tags, every version with its author and date, and big files keep their exact fingerprints.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createProject, PrivateError } from "./client.js";
import { findProject, home, session } from "./store.js";

const READ_BACK_MAX = 2 * 1024 ** 3; const USER = { "github.com": "x-access-token", "gitlab.com": "oauth2", "bitbucket.org": "x-token-auth" };
const no = (m, code) => new PrivateError(m, code);
const REFS = ["+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*"];

/** Where the project comes from. A name or key inside the address is taken out, so it is never written to a file. */
export function source(from, { user, token } = {}) {
  from = String(from || "").trim(); if (!from || from.startsWith("-") || /[\0\r\n]/.test(from)) throw no("Give the address of the project, for example https://github.com/company/project.git");
  if (path.isAbsolute(from) || /^\.{1,2}([\\/]|$)/.test(from)) { const dir = path.resolve(from); if (!existsSync(dir)) throw no("That folder doesn't exist."); return { url: pathToFileURL(dir).href, name: path.basename(dir), local: true }; }
  if (/^[\w.-]+@[\w.-]+:[^:]+$/.test(from) || /^ssh:\/\//.test(from)) return { url: from, name: last(from), host: from.match(/@([\w.-]+)/)?.[1] };
  let u; try { u = new URL(from); } catch { throw no("That isn't an address git can use. Copy it from the \"Clone\" button of your project."); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) throw no("Use an address that starts with https:// or git@.");
  const key = token || decodeURIComponent(u.password) || (u.username && !user ? decodeURIComponent(u.username) : ""); const who = user || (u.password ? decodeURIComponent(u.username) : "") || USER[u.hostname] || "git"; u.username = u.password = ""; u.search = u.hash = "";
  return { url: u.href, name: last(u.pathname), host: u.hostname, ...(key ? { auth: `Basic ${Buffer.from(`${who}:${key}`).toString("base64")}`, origin: `${u.origin}/` } : {}) };
}
const last = (s) => decodeURIComponent(s.replace(/\/+$/, "").split(/[/:]/).at(-1) || "").replace(/\.git$/, "");
const nameFor = (n) => n.normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 63);

/** One import. env = extra environment for git (the desktop app's launchers), tell = progress in plain words. */
export function importer({ slug, from, user, token, tell = () => {}, env = {}, ask = false }) {
  const src = source(from, { user, token }); const dir = path.join(home(), "imports", createHash("sha256").update(`${slug}\n${src.url}`).digest("hex").slice(0, 24)); const repo = path.join(dir, "copy.git"); const stateFile = path.join(dir, "state.json"); let child = null, stopped = false, state = null;
  const hide = (t) => { for (const x of [token, src.auth?.slice(6)]) if (x) t = t.replaceAll(x, "***"); return t.replace(/(\/\/)[^/@\s]+@/g, "$1"); };
  const base = { ...process.env, ...env, LC_ALL: "C", GIT_ALLOW_PROTOCOL: "https:http:ssh:file:inaya", GIT_LFS_SKIP_SMUDGE: "1", ...(ask ? {} : { GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || "ssh -oBatchMode=yes" }) }; delete base.GIT_DIR; delete base.ELECTRON_RUN_AS_NODE;
  // The key travels to git in the environment: not in the command line (other programs can see those) and not in a file.
  const signedIn = src.auth ? { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `http.${src.origin}.extraHeader`, GIT_CONFIG_VALUE_0: `Authorization: ${src.auth}` } : {};
  function git(args, { cwd = repo, outside, soft, input, each } = {}) {
    if (stopped) return Promise.reject(no("Stopped. Start it again to continue where it was.", "STOPPED"));
    return new Promise((res, rej) => {
      const c = spawn("git", args, { cwd, env: { ...base, ...(outside ? signedIn : {}) }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" && !ask }); child = c; const out = []; let err = "";
      c.on("error", (e) => rej(e.code === "ENOENT" ? no("Git isn't installed on this computer yet. Install it from git-scm.com first.", "NO_GIT") : e)); c.stdout.on("data", (d) => (each ? each(d) : out.push(d))); c.stderr.on("data", (d) => { const t = String(d); err = (err + t).slice(-20_000); const p = t.match(/(Receiving objects|Resolving deltas|Downloading LFS objects|Uploading LFS objects):\s+(\d+)%/g)?.at(-1); if (p) tell(`${{ R: "Getting versions", D: "Getting big files", U: "Sending big files" }[/^Res/.test(p) ? "R" : p[0]]}: ${p.match(/\d+/)[0]}%`); const mine = t.match(/^inaya: (.+)$/m); if (mine) tell(mine[1]); }); c.stdin.on("error", () => {}); c.stdin.end(input || "");
      c.on("close", (code) => { if (child === c) child = null; if (stopped) return rej(no("Stopped. Start it again to continue where it was.", "STOPPED")); const o = Buffer.concat(out).toString(); if (!code) res(soft ? { ok: true, out: o } : o); else if (soft) res({ ok: false, out: o, err: hide(err) }); else rej(plain(hide(err))); });
    });
  }
  function plain(t) {
    if (/Authentication failed|could not read Username|Permission denied|HTTP Basic|403|401/i.test(t)) return no(`${src.host || "The other side"} didn't accept the sign-in. Use an access key that may read this project.`, "SIGN_IN");
    if (/not found|does not appear to be a git|does not exist|404/i.test(t)) return no("That project wasn't found. Check the address. For a private project you need an access key that may read it.", "NOT_FOUND");
    if (/Could not resolve host|unable to access|timed out|early EOF|hung up|reset by peer/i.test(t)) return no("The connection broke off. Start it again to continue where it was.", "NETWORK");
    return no([...t.matchAll(/^inaya: (.+)$/gm)].at(-1)?.[1] || t.trim().split("\n").filter((l) => /^(fatal|error|remote|batch)/i.test(l)).slice(-3).join("\n") || t.trim().slice(-400) || "git stopped without a reason.");
  }
  const save = async (x) => { state = { ...state, ...x }; await writeFile(`${stateFile}.tmp`, JSON.stringify(state), { mode: 0o600 }); await rename(`${stateFile}.tmp`, stateFile); };
  const hasLfs = async () => (await git(["lfs", "version"], { cwd: dir, soft: true })).ok;
  const refsOf = (t) => Object.fromEntries(t.split("\n").map((l) => l.split(/\s+/)).filter(([o, r]) => /^[0-9a-f]{40}$/.test(o) && /^refs\/(heads|tags)\//.test(r || "") && !r.endsWith("^{}")).map(([o, r]) => [r, o])); const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  const local = async () => refsOf((await git(["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/tags"])));
  const bigFile = (oid) => path.join(repo, "lfs", "objects", oid.slice(0, 2), oid.slice(2, 4), oid);
  async function bigFiles() { // every version of every big file, once each
    const pointers = new Map(); const small = []; let rest = ""; await git(["cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], { each: (d) => { const l = (rest + d).split("\n"); rest = l.pop(); for (const x of l) { const [o, t, n] = x.split(" "); if (t === "blob" && n >= 100 && n <= 1024) small.push(o); } } });
    for (let i = 0; i < small.length; i += 20_000) { const t = await git(["cat-file", "--batch"], { input: `${small.slice(i, i + 20_000).join("\n")}\n` }); for (const m of t.matchAll(/version https:\/\/git-lfs\.github\.com\/spec\/v1\n(?:ext-[^\n]*\n)*oid sha256:([0-9a-f]{64})\nsize (\d{1,15})\n/g)) pointers.set(m[1], Number(m[2])); } return pointers;
  }
  const whatIsMissing = async (big) => { const l = []; for (const [oid, size] of big) { const s = await stat(bigFile(oid)).catch(() => null); if (!s || s.size !== size) l.push(oid); } return l; };

  return {
    stop() { stopped = true; const c = child; if (!c) return; try { if (process.platform === "win32") spawn("taskkill", ["/pid", String(c.pid), "/T", "/F"], { windowsHide: true }); else if (ask) c.kill(); else process.kill(-c.pid, "SIGTERM"); } catch { /* it ended by itself */ } },
    /** Copies the source to this computer and says what would come along. Nothing is sent to Inaya yet. */
    async check() {
      await mkdir(dir, { recursive: true, mode: 0o700 }); state = JSON.parse(await readFile(stateFile, "utf8").catch(() => "{}")); tell("Looking at the project"); const there = await git(["ls-remote", "--symref", src.url, "HEAD", "refs/heads/*", "refs/tags/*"], { cwd: dir, outside: true }); const want = refsOf(there); if (!Object.keys(want).some((r) => r.startsWith("refs/heads/"))) throw no("This project is empty: it has no branches yet.");
      if (!existsSync(path.join(repo, "HEAD"))) await git(["init", "-q", "--bare", repo], { cwd: dir }); const remotes = (await git(["remote"])).split("\n");
      if (!remotes.includes("source")) await git(["remote", "add", "source", src.url]); await git(["config", "remote.source.pushurl", "never-push-to-the-source"]); await git(["config", "gc.auto", "0"]); tell("Getting every version"); await git(["fetch", "--progress", "--prune", "--no-tags", "source", ...REFS], { outside: true });
      if ((await git(["rev-parse", "--is-shallow-repository"])).trim() === "true") throw no("That folder holds only the newest part of the history. Use the original project's address instead."); if (!same(want, await local())) throw no("Someone changed the project just now. Check it again.");
      const big = await bigFiles(); let missing = [];
      if (big.size) { if (!(await hasLfs())) throw no("This project has big files (Git LFS). Install Git LFS from git-lfs.com first, then try again.", "NO_LFS"); tell("Getting big files"); for (const k of ["lfs.standalonetransferagent"]) await git(["config", "--unset-all", k], { soft: true }); const r = (await whatIsMissing(big)).length ? await git(["lfs", "fetch", "--all", "source"], { outside: true, soft: true }) : { ok: true }; missing = await whatIsMissing(big); if (!r.ok && missing.length === big.size) throw plain(r.err); }
      const commits = Number(await git(["rev-list", "--count", "--all"])); const people = new Set((await git(["log", "--all", "--format=%ae"])).toLowerCase().split("\n").filter(Boolean)).size; const count = await git(["count-objects", "-v"]); const size = 1024 * (Number(count.match(/^size-pack: (\d+)/m)[1]) + Number(count.match(/^size: (\d+)/m)[1])); const bigSize = [...big].reduce((n, [o, s]) => n + (missing.includes(o) ? 0 : s), 0);
      const s = await session(slug); const room = Math.max(0, s.status.storage.limitBytes - s.status.storage.usedBytes); const names = Object.keys(want); const main = there.match(/^ref: (refs\/heads\/\S+)\s+HEAD/m)?.[1]; const head = want[main] ? main : names.find((r) => /heads\/(main|master)$/.test(r)) || names.find((r) => r.startsWith("refs/heads/")); await save({ from: src.url, head, refs: want, big: big.size });
      const total = size + bigSize; return { from: src.url, name: state.name || nameFor(src.name), started: !!state.projectId, branches: names.filter((r) => r.startsWith("refs/heads/")).length, tags: names.filter((r) => r.startsWith("refs/tags/")).length, main: head.slice(11), commits, people, size, big: { count: big.size, size: bigSize, missing: missing.length }, total, room, fits: total * 1.02 <= room || !!state.projectId, submodules: (await git(["cat-file", "-e", `${head}:.gitmodules`], { soft: true })).ok, canCreate: !!s.status.canManage };
    },
    /** Encrypts and sends everything, then gets it back from Inaya and compares. */
    async run({ name } = {}) {
      if (!state?.head) throw no("Check the project first."); let s = await session(slug);
      if (state.projectId && !s.projects.some((p) => p.id === state.projectId)) state.projectId = null; // it was deleted on the website: start a new one
      if (!state.projectId) { if (!s.status.canManage) throw no("Only the owner or an admin can create a project."); await createProject(s.call, s.ring, s.projects, { name: name || nameFor(src.name) }); s = await session(slug); const p = findProject(s, name || nameFor(src.name)); await save({ projectId: p.id, name: p.name }); }
      const project = s.projects.find((p) => p.id === state.projectId); const url = `inaya://${slug}/${encodeURIComponent(project.name)}`; await git(["remote", "remove", "inaya"], { soft: true }); await git(["remote", "add", "inaya", url]); const big = await bigFiles(); const missing = await whatIsMissing(big);
      await git(["ls-remote", "inaya"]); // connects, and tells Git LFS to use Inaya for this copy
      if (big.size > missing.length) { tell("Encrypting and sending big files"); await git([...(missing.length ? ["-c", "lfs.allowincompletepush=true"] : []), "lfs", "push", "--all", "inaya"]); }
      tell("Encrypting and sending every version"); await git(["push", "inaya", `${state.head}:${state.head}`]); await git(["push", "inaya", "refs/heads/*:refs/heads/*", "refs/tags/*:refs/tags/*"]); // the main branch goes first, so it stays the main branch
      return { ...(await this.verify({ url, big, missing })), project: project.name };
    },
    async verify({ url, big, missing }) {
      tell("Checking: getting it back and comparing"); const back = path.join(dir, "check.git"); await rm(back, { recursive: true, force: true }); const mine = await local();
      const reach = async (cwd) => { const h = createHash("sha256"); let n = 0; const all = (await git(["rev-list", "--objects", "--no-object-names", "--all"], { cwd })).split("\n").filter(Boolean).sort(); for (const o of all) { h.update(o); n++; } return { n, h: h.digest("hex") }; };
      try {
        await git(["clone", "-q", "--mirror", url, back], { cwd: dir }); const theirs = refsOf(await git(["for-each-ref", "--format=%(objectname) %(refname)"], { cwd: back })); if (!same(mine, theirs)) throw no("The copy in Inaya Code isn't the same yet. Start the import again to finish it.", "DIFFERENT"); await git(["fsck", "--no-dangling", "--no-progress"], { cwd: back, soft: true }).then((r) => { if (/missing|broken link|corrupt/i.test(`${r.out}${r.err || ""}`)) throw no("A part didn't arrive. Start the import again to finish it.", "DIFFERENT"); });
        const [a, b] = [await reach(repo), await reach(back)]; if (a.h !== b.h) throw no("The copy in Inaya Code isn't the same yet. Start the import again to finish it.", "DIFFERENT"); const files = [...big].filter(([o]) => !missing.includes(o)); const bytes = files.reduce((n, [, x]) => n + x, 0); let readBack = 0;
        if (files.length && bytes <= READ_BACK_MAX) { await git(["-c", "lfs.concurrenttransfers=1", "lfs", "fetch", "--all", "origin"], { cwd: back, soft: true }); for (const [oid, x] of files) { const f = await stat(path.join(back, "lfs", "objects", oid.slice(0, 2), oid.slice(2, 4), oid)).catch(() => null); if (f?.size !== x) throw no("A big file didn't arrive. Start the import again to finish it.", "DIFFERENT"); readBack++; } }
        await save({ done: new Date().toISOString() }); return { branches: Object.keys(mine).filter((r) => r.startsWith("refs/heads/")).length, tags: Object.keys(mine).filter((r) => r.startsWith("refs/tags/")).length, objects: a.n, big: { sent: files.length, readBack, missing: missing.length }, same: true };
      } finally { await rm(back, { recursive: true, force: true }).catch(() => {}); }
    },
    /** Removes the working copy from this computer. The source and the project in Inaya Code stay as they are. */
    clean: () => rm(dir, { recursive: true, force: true }), dir,
  };
}

const mb = (n) => (n >= 1024 ** 3 ? `${Number((n / 1024 ** 3).toFixed(1))} GB` : `${Math.max(1, Math.ceil(n / 1024 ** 2))} MB`); const some = (n, a, b = `${a}s`) => `${n} ${n === 1 ? a : b}`;
/** What would come along, and what wouldn't, in plain words. */
export const importText = (p) => [`${some(p.commits, "saved version")} by ${some(p.people, "person", "people")}, ${some(p.branches, "branch", "branches")} (main branch: ${p.main}) and ${some(p.tags, "tag")}. ${p.big.count ? `${some(p.big.count, "big file")} (${mb(p.big.size)}). ` : ""}About ${mb(p.total)} in all; you have ${mb(p.room)} free.`,
  p.big.missing ? `Careful: ${some(p.big.missing, "big file")} can't be found at the old place, so ${p.big.missing === 1 ? "it" : "they"} can't come along.` : "", p.submodules ? "This project points to other projects (submodules). Import those separately and change their addresses." : "", p.fits ? "" : "There isn't enough room for it yet.", p.started ? "This import was started before and will continue." : "",
  "Issues, pull requests, wikis and automatic jobs stay at the old place. The old project isn't changed."].filter(Boolean).join("\n");
export const doneText = (r) => `Done, checked and the same: ${some(r.branches, "branch", "branches")}, ${some(r.tags, "tag")}${r.big.sent ? `, ${some(r.big.sent, "big file")}${r.big.readBack < r.big.sent ? " (sent, but not fetched back to compare because they are very large)" : ""}` : ""}.${r.big.missing ? ` ${some(r.big.missing, "big file")} couldn't be found at the old place.` : ""}`;

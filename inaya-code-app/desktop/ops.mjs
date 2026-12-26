// desktop/ops.mjs -- what the Inaya Code window can do. No Electron in here, so the tests drive it on every system.
// git does the version work; it reaches Inaya through this program's own launchers, so nothing has to be installed twice.
import { execFile } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProject, PrivateError } from "../src/client.js";
import { suggestions } from "../src/aiDesk.js";
import { doneText, importer, importText } from "../src/importer.js";
import { companies, connect, disconnect, home, parseUrl, session } from "../src/store.js";

const root = fileURLToPath(new URL("..", import.meta.url)); const BIG = 20 * 1024 * 1024;
const binDir = () => path.join(home(), "bin"); const foldersFile = () => path.join(home(), "folders.json"); const sh = (p) => p.replace(/\\/g, "/").replace(/(["$`])/g, "\\$1");

/** Copies this program's git parts next to the settings and writes the launchers git looks for. Done at every start, so an update or a moved app keeps working. */
export function installLaunchers({ exe = process.env.APPIMAGE || process.execPath, asNode = false, version = "dev" } = {}) {
  const app = path.join(home(), "app", version); mkdirSync(binDir(), { recursive: true, mode: 0o700 }); const copy = (d) => { mkdirSync(path.join(app, d), { recursive: true }); for (const f of readdirSync(path.join(root, d))) if (statSync(path.join(root, d, f)).isDirectory()) copy(path.join(d, f)); else writeFileSync(path.join(app, d, f), readFileSync(path.join(root, d, f))); }; copy("src"); copy("bin");
  writeFileSync(path.join(app, "package.json"), '{"type":"module"}'); // plain copies: git can't read inside the packaged app
  for (const n of ["git-remote-inaya", "inaya-code-lfs", "inaya-code"]) { const f = path.join(binDir(), n); writeFileSync(f, `#!/bin/sh\n${asNode ? "ELECTRON_RUN_AS_NODE=1\nexport ELECTRON_RUN_AS_NODE\n" : ""}INAYA_CODE_BIN="${sh(binDir())}"\nexport INAYA_CODE_BIN\nexec "${sh(exe)}" "${sh(path.join(app, "bin", `${n}.mjs`))}" "$@"\n`); chmodSync(f, 0o755); }
  writeFileSync(path.join(binDir(), "launch.json"), JSON.stringify({ exe, script: path.join(app, "bin", "inaya-code.mjs"), asNode })); // for the VS Code extension, which starts programs without a shell
  if (process.platform === "win32") writeFileSync(path.join(binDir(), "inaya-code.cmd"), `@echo off\r\n${asNode ? "set ELECTRON_RUN_AS_NODE=1\r\n" : ""}"${exe}" "${path.join(app, "bin", "inaya-code.mjs")}" %*\r\n`);
}
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
// Apps opened from the Mac Dock get a short PATH, so the usual places for git and git-lfs are added.
const extra = process.platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : [];
function run(args, { cwd, soft, input } = {}) {
  const env = { ...process.env, [pathKey]: [binDir(), process.env[pathKey], ...extra].join(path.delimiter), INAYA_CODE_BIN: binDir(), GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", LC_ALL: "C" }; delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((res, rej) => { const c = execFile("git", args, { cwd, env, maxBuffer: 256e6, windowsHide: true }, (e, out, err) => { if (!e) return res(soft ? { ok: true, out } : out); if (soft) return res({ ok: false, out: `${out}\n${err}` }); rej(plain(e, `${out}\n${err}`)); }); c.stdin.on("error", () => {}); c.stdin.end(input || ""); });
}
function plain(e, text) {
  if (e.code === "ENOENT") return new PrivateError("Git isn't installed on this computer yet. Install it from git-scm.com, then open Inaya Code again.", "NO_GIT");
  const ours = [...text.matchAll(/^inaya: (?!getting|encrypting|tidying|continuing|careful)(.+)$/gm)].at(-1)?.[1]; const refused = text.match(/! \[remote rejected\][^(]*\((.+)\)/)?.[1];
  return new PrivateError(ours || (/fetch first|non-fast-forward/.test(text) ? "Someone else sent changes first. Press Get latest, then send again." : refused) || text.trim().split("\n").filter((l) => /^(fatal|error)/.test(l)).join("\n") || text.trim().slice(-500));
}
export async function tools() { const g = await run(["--version"], { soft: true }).catch(() => ({ ok: false })); const l = g.ok && (await run(["lfs", "version"], { soft: true })); return { git: !!g.ok, lfs: !!l?.ok }; }

const folders = () => { try { return JSON.parse(readFileSync(foldersFile(), "utf8")); } catch { return []; } };
const saveFolders = (l) => { mkdirSync(home(), { recursive: true, mode: 0o700 }); writeFileSync(foldersFile(), JSON.stringify([...new Set(l)], null, 1), { mode: 0o600 }); };
export const list = () => companies();
export const connectHere = ({ token, password, file, server }) => connect({ token, password, backupText: readFileSync(file, "utf8"), ...(server ? { server } : {}) });
export const forget = (slug) => disconnect(slug);

/** Everything the window shows for one company. */
export async function overview(slug) {
  const s = await session(slug); const here = [];
  for (const f of folders()) { if (!existsSync(path.join(f, ".git"))) continue; const r = await run(["remote", "-v"], { cwd: f, soft: true }); const m = r.ok && r.out.match(/^(\S+)\s+(inaya:\/\/\S+)/m); if (!m) continue; const u = parseUrl(m[2]); if (u.slug === slug) here.push({ folder: f, remote: m[1], name: u.name, suggestions: suggestions(f).length, ...(await state(f)) }); }
  return { canManage: s.status.canManage, storage: s.status.storage, email: s.status.email, projects: s.projects.map((p) => ({ name: p.name, description: p.description || "", archived: p.archived, damaged: !!p.damaged, savedAt: p.savedAt, here: here.filter((h) => h.name.toLowerCase() === p.name.toLowerCase()) })) };
}
async function state(cwd) { const r = await run(["status", "--porcelain=v2", "--branch"], { cwd, soft: true }); if (!r.ok) return { broken: true }; const ab = r.out.match(/^# branch\.ab \+(\d+) -(\d+)/m); const l = r.out.split("\n").filter((x) => x && x[0] !== "#"); return { branch: r.out.match(/^# branch\.head (.+)$/m)?.[1], unsent: Number(ab?.[1] || 0), changed: l.length, conflicts: l.filter((x) => x[0] === "u").length }; }
const LFS = ["-c", "filter.lfs.clean=git-lfs clean -- %f", "-c", "filter.lfs.smudge=git-lfs smudge -- %f", "-c", "filter.lfs.process=git-lfs filter-process", "-c", "filter.lfs.required=true"];
const safeName = (n) => n.replace(/[<>:"/\\|?*]/g, "-");

export async function getProject({ slug, name, into }) {
  let folder = path.join(into, safeName(name)); for (let n = 2; existsSync(folder); n++) folder = path.join(into, `${safeName(name)}-${n}`); const t = await tools();
  await run(["clone", ...(t.lfs ? LFS : []), `inaya://${slug}/${encodeURIComponent(name)}`, folder]); if (t.lfs) await run(["lfs", "install", "--local"], { cwd: folder, soft: true }); saveFolders([...folders(), folder]); return { folder };
}
async function who(cwd, slug) { if ((await run(["config", "user.email"], { cwd, soft: true })).ok) return []; const { status } = await session(slug); return ["-c", `user.email=${status.email}`, "-c", `user.name=${status.email.split("@")[0]}`]; }
async function saveAll(cwd, slug, message) {
  if ((await tools()).lfs) { // very large new files go through Git LFS, so history stays quick
    const l = (await run(["ls-files", "--others", "--modified", "--exclude-standard", "-z"], { cwd })).split("\0").filter((f) => f && existsSync(path.join(cwd, f)) && statSync(path.join(cwd, f)).isFile() && statSync(path.join(cwd, f)).size > BIG);
    if (l.length) { await run(["lfs", "install", "--local"], { cwd, soft: true }); for (const f of l) if (!/filter: lfs/.test(await run(["check-attr", "filter", "--", f], { cwd }))) await run(["lfs", "track", "--filename", "--", f], { cwd }); }
  }
  await run(["add", "-A"], { cwd }); if (!(await run(["diff", "--cached", "--quiet"], { cwd, soft: true })).ok) await run([...(await who(cwd, slug)), "commit", "-m", String(message || "").trim() || `Changes from ${os.hostname()}`], { cwd });
}
export async function send({ folder, slug, message }) {
  if ((await state(folder)).conflicts) throw new PrivateError("Some files have changes from two people in the same place. Open them, choose what to keep, then send again."); await saveAll(folder, slug, message);
  const remote = await remoteOf(folder); try { await run(["push", "-u", remote, "HEAD"], { cwd: folder }); return state(folder); } catch (e) { if (!/this branch is protected/.test(e.message)) throw e; }
  // The main branch only changes through a review: the work goes out on a branch of its own, and the main branch here goes back to what everybody has.
  const { branch } = await state(folder); const day = new Date().toISOString().slice(0, 10); let mine; for (let n = 1; ; n++) { mine = `changes-${day}${n > 1 ? `-${n}` : ""}`; if (!(await run(["rev-parse", "--verify", "-q", mine], { cwd: folder, soft: true })).ok && !(await run(["rev-parse", "--verify", "-q", `${remote}/${mine}`], { cwd: folder, soft: true })).ok) break; }
  await run(["switch", "-c", mine], { cwd: folder }); await run(["push", "-u", remote, "HEAD"], { cwd: folder }); await run(["branch", "-f", branch, `${remote}/${branch}`], { cwd: folder, soft: true }); return { ...(await state(folder)), review: { branch: mine, into: branch } };
}
const remoteOf = async (cwd) => (await run(["remote", "-v"], { cwd })).match(/^(\S+)\s+inaya:\/\//m)[1];
export async function latest({ folder, slug }) {
  const s = await state(folder); if (s.changed) await saveAll(folder, slug, `Saved on ${os.hostname()} before getting the latest`); const remote = await remoteOf(folder); await run(["fetch", remote], { cwd: folder });
  const top = (await run(["ls-remote", "--symref", remote, "HEAD"], { cwd: folder, soft: true })).out.match(/^ref: refs\/heads\/(\S+)\s+HEAD/m)?.[1]; // work that was merged through a review: back to the main branch
  if (top && top !== s.branch && !(await state(folder)).unsent && (await run(["merge-base", "--is-ancestor", "HEAD", `${remote}/${top}`], { cwd: folder, soft: true })).ok) { await run(["switch", top], { cwd: folder }); await run(["merge", "--ff-only", `${remote}/${top}`], { cwd: folder }); return state(folder); }
  const up = `${remote}/${s.branch}`;
  if (!(await run(["rev-parse", "--verify", "-q", up], { cwd: folder, soft: true })).ok) return state(folder); const m = await run([...(await who(folder, slug)), "merge", "--no-edit", up], { cwd: folder, soft: true }); const now = await state(folder); if (!m.ok && !now.conflicts) throw plain({}, m.out); return now;
}
/** Puts a folder from this computer into a new encrypted project. A folder that already uses git keeps its whole history and its other address. */
export async function addFolder({ slug, folder, name }) {
  if (!(await tools()).git) await run(["--version"]); const s = await session(slug); const own = existsSync(path.join(folder, ".git")); if (!own) await run(["init", "-b", "main"], { cwd: folder });
  const remotes = (await run(["remote", "-v"], { cwd: folder })); if (/inaya:\/\//.test(remotes)) throw new PrivateError("This folder is already in Inaya Code."); await saveAll(folder, slug, "First version"); if (!(await run(["rev-parse", "HEAD"], { cwd: folder, soft: true })).ok) throw new PrivateError("This folder is empty. Add a file first.");
  await createProject(s.call, s.ring, s.projects, { name }); const remote = /^origin\s/m.test(remotes) ? "inaya" : "origin"; await run(["remote", "add", remote, `inaya://${slug}/${encodeURIComponent(name)}`], { cwd: folder }); await run(["push", "-u", remote, "HEAD"], { cwd: folder }); await run(["push", remote, "--all"], { cwd: folder }); await run(["push", remote, "--tags"], { cwd: folder }); saveFolders([...folders(), folder]); return { folder };
}
/** Bringing in a project from another Git service. One at a time; the window asks importState() how far it is. */
let bringing = null, bringText = "";
const launch = () => ({ [pathKey]: [binDir(), process.env[pathKey], ...extra].join(path.delimiter), INAYA_CODE_BIN: binDir() });
export async function importCheck({ slug, from, user, token }) { bringText = "Looking at the project"; bringing = importer({ slug, from, user, token, env: launch(), tell: (t) => { bringText = t; } }); const p = await bringing.check(); return { ...p, text: importText(p) }; }
export async function importRun({ name }) { if (!bringing) throw new PrivateError("Check the project first."); const r = await bringing.run({ name }); await bringing.clean().catch(() => {}); bringing = null; return { ...r, text: doneText(r) }; }
export const importState = () => ({ text: bringText }); export const importStop = () => { bringing?.stop(); };
export const removeFromList = (folder) => saveFolders(folders().filter((f) => f !== folder));

/** Lets git in a terminal or code editor reach Inaya too. Only when the person presses the button. */
export async function terminal() {
  if (process.platform === "win32") { await new Promise((res, rej) => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$p=[Environment]::GetEnvironmentVariable('Path','User'); if (($p -split ';') -notcontains $env:INAYA_ADD) { [Environment]::SetEnvironmentVariable('Path', (@($p,$env:INAYA_ADD) | Where-Object { $_ }) -join ';', 'User') }"], { env: { ...process.env, INAYA_ADD: binDir() }, windowsHide: true }, (e) => (e ? rej(new Error("Windows didn't allow the change.")) : res()))); return { done: true }; }
  const line = `export PATH="$PATH:${binDir()}" # Inaya Code`; const files = process.platform === "darwin" ? [".zprofile", ".bash_profile"] : [".profile", ".bashrc"]; for (const n of files) { const f = path.join(process.env.INAYA_CODE_SHELL_HOME || os.homedir(), n); if (n !== files[0] && !existsSync(f)) continue; if (!existsSync(f) || !readFileSync(f, "utf8").includes(line)) appendFileSync(f, `\n${line}\n`); } return { done: true };
}

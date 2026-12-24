// Bringing a project in from somewhere else, with the real git and Git LFS.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { world } from "./world.mjs";
import * as C from "../src/client.js";
const tmp = mkdtempSync(path.join(os.tmpdir(), "inaya code import ")); process.env.GIT_CONFIG_GLOBAL = path.join(tmp, "gc"); process.env.GIT_CONFIG_NOSYSTEM = "1"; writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[core]\n autocrlf = false\n"); process.env.INAYA_CODE_HOME = path.join(tmp, "settings");
const ops = await import("../desktop/ops.mjs"); const { importer, source } = await import("../src/importer.js"); ops.installLaunchers({ version: "1" });
const w = await world(); after(() => w.close()); const PASS = "backup password 9"; const env = { PATH: `${path.join(process.env.INAYA_CODE_HOME, "bin")}${path.delimiter}${process.env.PATH}`, INAYA_CODE_BIN: path.join(process.env.INAYA_CODE_HOME, "bin") };
const g = (cwd, args, more = {}) => execFileSync("git", args, { cwd, stdio: "pipe", env: { ...process.env, ...env, ...more } }).toString().trim(); const ga = async (cwd, ...a) => (await promisify(execFile)("git", a, { cwd, maxBuffer: 1e8, env: { ...process.env, ...env } })).stdout.trim();
const files = (d) => readdirSync(d, { recursive: true }).map((f) => path.join(d, String(f))).filter((f) => statSync(f).isFile()); const print = (d) => createHash("sha256").update(files(d).sort().map((f) => `${path.relative(d, f)} ${createHash("sha256").update(readFileSync(f)).digest("hex")}`).join("\n")).digest("hex");
const LFS = (() => { try { execFileSync("git", ["lfs", "version"], { stdio: "pipe" }); return true; } catch { return false; } })(); const big = [randomBytes(3e6), randomBytes(2e6)]; const src = path.join(tmp, "Old shop"); let slug, before;

test("a project with branches, tags, several authors and big files arrives exactly the same", async () => {
  const ana = await w.person("ana@acme.test", "owner"); const v = await C.prepareVault(); await C.switchOn(w.web(ana), String(ana._id), v); const f = path.join(tmp, "ana.inayakey"); writeFileSync(f, await C.makeBackup({ role: "member", ...v }, PASS)); const { token } = await w.web(ana)("token.create", { scope: "write", days: 7 }); slug = (await ops.connectHere({ token, password: PASS, file: f, server: w.url })).slug;
  mkdirSync(src); g(src, ["init", "-qb", "develop"]); const as = (n, day) => ({ GIT_AUTHOR_NAME: n, GIT_AUTHOR_EMAIL: `${n}@old.test`, GIT_COMMITTER_NAME: n, GIT_COMMITTER_EMAIL: `${n}@old.test`, GIT_AUTHOR_DATE: `2021-03-0${day}T10:00:00+05:00`, GIT_COMMITTER_DATE: `2021-03-0${day}T11:00:00+05:00` });
  if (LFS) { g(src, ["lfs", "install", "--local"]); g(src, ["lfs", "track", "*.bin"]); } writeFileSync(path.join(src, "a.txt"), "the old secret line 5512\n"); if (LFS) writeFileSync(path.join(src, "film.bin"), big[0]); g(src, ["add", "."]); g(src, ["commit", "-qm", "Erste Änderung"], as("Zoë", 1)); g(src, ["tag", "-a", "v1", "-m", "first"], as("Zoë", 1)); if (LFS) { writeFileSync(path.join(src, "film.bin"), big[1]); g(src, ["commit", "-qam", "new film"], as("Bilal", 2)); }
  g(src, ["switch", "-qc", "feature/ünï"]); writeFileSync(path.join(src, "b.txt"), "b"); g(src, ["add", "."]); g(src, ["commit", "-qm", "b"], as("Bilal", 3)); g(src, ["switch", "-q", "develop"]); writeFileSync(path.join(src, "a.txt"), "changed\n"); g(src, ["commit", "-qam", "a"], as("Zoë", 4)); g(src, ["merge", "-q", "--no-edit", "feature/ünï"], as("Zoë", 5)); g(src, ["branch", "main", "v1"]); g(src, ["tag", "light"]); before = print(src);
  const said = []; const i = importer({ slug, from: src, env, tell: (t) => said.push(t) }); const p = await i.check(); assert.deepEqual([p.branches, p.tags, p.main, p.people, p.commits, p.name, p.fits, p.started], [3, 2, "develop", 2, LFS ? 5 : 4, "Old-shop", true, false]); if (LFS) assert.deepEqual(p.big, { count: 2, size: 5e6, missing: 0 }); assert.equal((await ops.overview(slug)).projects.length, 0, "looking sends nothing");
  const r = await i.run({ name: "Shop" }); assert.deepEqual([r.same, r.branches, r.tags, r.big], [true, 3, 2, { sent: LFS ? 2 : 0, readBack: LFS ? 2 : 0, missing: 0 }]);
  const { folder } = await ops.getProject({ slug, name: "Shop", into: tmp }); assert.equal(await ga(folder, "log", "--all", "--format=%H %an %ae %ad %cd %s", "--date-order"), g(src, ["log", "--all", "--format=%H %an %ae %ad %cd %s", "--date-order"])); assert.equal(await ga(folder, "branch", "--show-current"), "develop"); assert.equal(await ga(folder, "rev-parse", "v1"), g(src, ["rev-parse", "v1"])); if (LFS) assert.ok(readFileSync(path.join(folder, "film.bin")).equals(big[1]));
  assert.equal(print(src), before, "the source must not change"); const all = await w.everything(); for (const s of ["the old secret line 5512", "Zoë", "feature/", "Erste"]) assert.equal(all.indexOf(s), -1, s); assert.ok(!existsSync(path.join(i.dir, "check.git"))); await i.clean(); assert.ok(!existsSync(i.dir));
});

test("an import that breaks off continues, and never makes a second project", async () => {
  const one = importer({ slug, from: src, env, tell: (t) => { if (/sending every/.test(t)) one.stop(); } }); await one.check(); await assert.rejects(one.run({ name: "Again" }), /Stopped/); const two = importer({ slug, from: src, env }); const p = await two.check(); assert.equal(p.started, true); assert.equal(p.name, "Again"); assert.equal((await two.run({ name: "ignored" })).same, true); assert.equal((await ops.overview(slug)).projects.length, 2);
  writeFileSync(path.join(src, "later.txt"), "x"); g(src, ["add", "."]); g(src, ["-c", "user.name=Z", "-c", "user.email=z@z", "commit", "-qm", "later"]); const three = importer({ slug, from: src, env }); await three.check(); assert.equal((await three.run()).same, true); assert.equal((await ops.overview(slug)).projects.length, 2); await three.clean();
});

test("a private project over the web: the key works, and is never written down or shown", { skip: process.platform === "win32" }, async () => {
  const KEY = "ghp_SuperSecretKey123"; const root = path.join(tmp, "web"); mkdirSync(root); g(tmp, ["clone", "-q", "--mirror", src, path.join(root, "p.git")]); let writes = 0; const backend = path.join(g(tmp, ["--exec-path"]), "git-http-backend");
  const srv = http.createServer((q, r) => { const u = new URL(q.url, "http://x"); if (/receive-pack/.test(q.url)) writes++; if (q.headers.authorization !== `Basic ${Buffer.from(`git:${KEY}`).toString("base64")}`) { r.writeHead(401, { "WWW-Authenticate": "Basic" }); return r.end(); } const c = spawn(backend, { env: { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: u.pathname, QUERY_STRING: u.search.slice(1), REQUEST_METHOD: q.method, CONTENT_TYPE: q.headers["content-type"] || "", GIT_PROTOCOL: q.headers["git-protocol"] || "", HTTP_CONTENT_ENCODING: q.headers["content-encoding"] || "" } }); q.pipe(c.stdin); c.stdin.on("error", () => {}); const out = []; c.stdout.on("data", (d) => out.push(d)); c.on("close", () => { const b = Buffer.concat(out); const at = b.indexOf("\r\n\r\n"); const h = Object.fromEntries(b.subarray(0, at).toString().split("\r\n").map((l) => l.split(/: (.*)/))); const s = Number(h.Status?.slice(0, 3) || 200); delete h.Status; r.writeHead(s, h); r.end(b.subarray(at + 4)); }); }); await new Promise((r) => srv.listen(0, "127.0.0.1", r)); after(() => srv.close());
  const url = `http://127.0.0.1:${srv.address().port}/p.git`; await assert.rejects(importer({ slug, from: url, env }).check(), /didn't accept the sign-in/); const i = importer({ slug, from: url.replace("//", `//git:${KEY}@`), env }); if (LFS) g(path.join(root, "p.git"), ["update-ref", "-d", "refs/heads/feature/ünï"]);
  if (LFS) await assert.rejects(i.check(), (e) => !e.message.includes(KEY)); /* this small server has no big files at all */ else await i.check(); for (const f of files(process.env.INAYA_CODE_HOME)) assert.equal(readFileSync(f).indexOf(KEY), -1, f); assert.equal(writes, 0); await i.clean();
});

test("addresses: only real project addresses, keys taken out", () => {
  const s = source("https://github.com/acme/shop.git", { token: "k1" }); assert.equal(s.url, "https://github.com/acme/shop.git"); assert.equal(Buffer.from(s.auth.slice(6), "base64").toString(), "x-access-token:k1"); assert.equal(Buffer.from(source("https://me:k2@gitlab.com/a/b").auth.slice(6), "base64").toString(), "me:k2"); assert.ok(!source("https://me:k2@gitlab.com/a/b").url.includes("k2")); assert.equal(source("git@bitbucket.org:a/b.git").name, "b");
  for (const bad of ["", "-x", "--upload-pack=touch /tmp/x", "ext::sh -c id", "http://example.com/a.git", "ftp://a/b", "/no/such/folder", "https://a/b\n--x"]) assert.throws(() => source(bad), bad);
});

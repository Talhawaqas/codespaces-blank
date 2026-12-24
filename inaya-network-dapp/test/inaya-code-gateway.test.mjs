// test/inaya-code-gateway.test.mjs -- Inaya Code reserve storage and gateway (24 Dec 2026).
// The storage checks always run. The end-to-end part starts a REAL Forgejo and uses real git and git-lfs; it is skipped
// unless INAYA_CODE_FORGEJO_BIN points at the engine:
//   INAYA_CODE_FORGEJO_BIN=/path/to/forgejo node --test test/inaya-code-gateway.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReserve, folderBackend } from "../src/lib/code/reserve.js";
import { createGateway, repoOf } from "../src/lib/code/gateway.js";
import { createEngine, tenantSlug } from "../src/lib/code/engine.js";
import { getCodeStatus } from "../src/lib/code/service.js";

const run = promisify(execFile);
const sha = (b) => createHash("sha256").update(b).digest("hex");
const KEY = "ab".repeat(32);
const root = mkdtempSync(join(tmpdir(), "icode-gw-"));
after(() => rmSync(root, { recursive: true, force: true }));
const files = (d) => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)) : []);

test("reserve: stores encrypted, reads back, refuses changed, missing, foreign and wrongly keyed data", async () => {
  const dir = join(root, "r1"); const r = createReserve({ backend: folderBackend(dir), masterKey: KEY });
  const plain = Buffer.concat([Buffer.from("SECRET-MARKER refs/heads/main "), randomBytes(17 * 1024 * 1024)]); // two pieces
  const src = join(root, "src.bin"); writeFileSync(src, plain);
  const put = (n) => r.putFile({ slug: "taaa", kind: "repos", name: n, path: src, size: plain.length, sha256: sha(plain) });
  const rec = await put("app");
  await r.getToFile(await r.record("taaa", "repos", "app"), join(root, "out.bin"));
  assert.equal(sha(readFileSync(join(root, "out.bin"))), sha(plain));
  for (const f of files(dir)) assert.ok(!readFileSync(f).includes("SECRET-MARKER"), "no stored object is readable");

  const other = createReserve({ backend: folderBackend(dir), masterKey: "cd".repeat(32) });
  await assert.rejects(other.record("taaa", "repos", "app"), /signature/);
  mkdirSync(join(dir, "code/tbbb/repos"), { recursive: true }); cpSync(join(dir, "code/taaa/repos/app.json"), join(dir, "code/tbbb/repos/app.json"));
  await assert.rejects(r.record("tbbb", "repos", "app"), /something else/);

  const piece = join(dir, rec.prefix, "a/1"); const good = readFileSync(piece); const bad = Buffer.from(good); bad[100] ^= 1;
  writeFileSync(piece, bad); await assert.rejects(r.read(rec), /integrity/);
  rmSync(piece); await assert.rejects(r.read(rec), /missing/); writeFileSync(piece, good); await r.read(rec);
  assert.throws(() => createReserve({ backend: {}, masterKey: "short" }), /64 hex/);
  await assert.rejects(r.record("../x", "repos", "app"), /Invalid/);
});

test("reserve: a failed save never replaces the last good copy, and old copies are trimmed", async () => {
  const dir = join(root, "r2"); const real = folderBackend(dir); let breakAt = null;
  const r = createReserve({ masterKey: KEY, backend: { ...real, put: async (k, b) => { if (breakAt && k.endsWith(breakAt)) throw new Error("storage down"); return real.put(k, b); } } });
  const put = async (s) => { const f = join(root, "v"); writeFileSync(f, s); return r.putFile({ slug: "t1", kind: "repos", name: "a", path: f, size: s.length, sha256: sha(s), keep: 2 }); };
  await put("one"); breakAt = "beta.json"; await assert.rejects(put("two"), /storage down/); breakAt = null;
  assert.equal((await r.record("t1", "repos", "a")).sha256, sha("one"));
  await put("three"); await put("four");
  assert.deepEqual((await r.record("t1", "repos", "a")).older.map((o) => o.sha256), [sha("three")]);
  assert.equal(readdirSync(join(dir, "code/t1/repos/a")).length, 2, "only the kept copies remain");
});

test("requests are matched to repositories", () => {
  assert.equal(repoOf("/tabc/App.git/info/refs").id, "tabc/app");
  assert.equal(repoOf("//tabc//app/src/branch/main/.github/x").id, "tabc/app");
  assert.equal(repoOf("/tabc/app.wiki.git/info/refs").id, "tabc/app");
  assert.equal(repoOf("/api/v1/repos/tabc/app/branches").id, "tabc/app");
  for (const p of ["/", "/tabc", "/tabc/..%2f..", "/%zz/a"]) assert.equal(repoOf(p), null, p);
});

const BIN = process.env.INAYA_CODE_FORGEJO_BIN;
const skip = BIN && existsSync(BIN) ? false : "no INAYA_CODE_FORGEJO_BIN";
const W = join(root, "engine"); const EPORT = 3391, GPORT = 3392; const GW = `http://127.0.0.1:${GPORT}`;
const A = "taaaaaaaaaaaaaaa", B = "tbbbbbbbbbbbbbbb"; const reserveDir = join(root, "reserve"); const stateDir = join(root, "state"); const repoRoot = join(W, "repos");
let engine, gw, op, tok = {}; const logs = [];
const newGateway = (over = {}) => createGateway({ engineUrl: `http://127.0.0.1:${EPORT}`, publicUrl: GW, repoRoot, stateDir, reserve: createReserve({ backend: folderBackend(reserveDir), masterKey: KEY }), adminKey: "adm", signingKey: "sig", saveDelayMs: 3600e3, minFreeBytes: 0, log: (m) => logs.push(m), ...over });
const listen = (g) => new Promise((r) => g.server.listen(GPORT, "127.0.0.1", r));
const api = async (method, path, body, t = op) => { const r = await fetch(`${GW}/api/v1${path}`, { method, headers: { Authorization: `token ${t}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const url = (t, slug, name) => `http://x:${t}@127.0.0.1:${GPORT}/${slug}/${name}.git`;
const git = (dir, ...a) => run("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "" }, maxBuffer: 64e6 });
const ok = async (p) => { try { await p; return true; } catch { return false; } };
const usage = async (slug, method = "GET", body) => (await fetch(`${GW}/_inaya/tenants/${slug}`, { method, headers: { "x-inaya-key": "adm" }, body: body && JSON.stringify(body) })).json();
const app = { slug: A, name: "app", id: `${A}/app` };

before(async () => {
  if (skip) return;
  mkdirSync(W, { recursive: true });
  writeFileSync(join(W, "app.ini"), `RUN_MODE = prod\nWORK_PATH = ${W}\n[server]\nHTTP_ADDR = 127.0.0.1\nHTTP_PORT = ${EPORT}\nROOT_URL = ${GW}/\nLOCAL_ROOT_URL = http://127.0.0.1:${EPORT}/\nDISABLE_SSH = true\nOFFLINE_MODE = true\nLFS_START_SERVER = false\n[database]\nDB_TYPE = sqlite3\nPATH = ${W}/engine.db\n[repository]\nROOT = ${repoRoot}\nDEFAULT_PRIVATE = private\n[security]\nINSTALL_LOCK = true\nSECRET_KEY = test-only-secret-not-for-production-0000\nINTERNAL_TOKEN = test-only-internal-token-not-for-production-000000000000000000000000\n[service]\nDISABLE_REGISTRATION = true\nREQUIRE_SIGNIN_VIEW = true\n[log]\nROOT_PATH = ${W}/log\nLEVEL = Error\n`);
  const env = { ...process.env, USER: process.env.USER || "root" };
  const cli = (...a) => execFileSync(BIN, ["admin", "user", ...a, "-c", join(W, "app.ini")], { stdio: "pipe", env }).toString().trim().split("\n").at(-1);
  engine = spawn(BIN, ["web", "-c", join(W, "app.ini")], { stdio: ["ignore", "ignore", "inherit"], env });
  for (let i = 0; i < 120; i++) { if (await fetch(`http://127.0.0.1:${EPORT}/api/v1/version`).then(() => true, () => false)) break; await new Promise((r) => setTimeout(r, 250)); }
  cli("create", "--username", "op", "--password", "Test-Only-1!", "--email", "op@x.invalid", "--admin", "--must-change-password=false");
  op = cli("generate-access-token", "--username", "op", "--token-name", "t", "--scopes", "all", "--raw");
  gw = newGateway(); await listen(gw);
  for (const [org, user] of [[A, "ma"], [B, "mb"]]) {
    await api("POST", "/orgs", { username: org, visibility: "private" });
    await api("POST", "/admin/users", { username: user, email: `${user}@x.invalid`, password: "Test-Only-1!", must_change_password: false });
    const team = await api("POST", `/orgs/${org}/teams`, { name: "members", permission: "write", includes_all_repositories: true, units: ["repo.code", "repo.wiki"] });
    await api("PUT", `/teams/${team.body.id}/members/${user}`);
    await api("POST", `/orgs/${org}/repos`, { name: "app", private: true, auto_init: true, default_branch: "main" });
    tok[user] = cli("generate-access-token", "--username", user, "--token-name", "w", "--scopes", "write:repository", "--raw");
    tok[`${user}Read`] = cli("generate-access-token", "--username", user, "--token-name", "r", "--scopes", "read:repository", "--raw");
  }
});
after(() => { gw?.stop(); engine?.kill(); });

const a = join(root, "a"); let big, head;
test("big files: git-lfs pushes and pulls through the reserve, encrypted, nothing on the server disk", { skip }, async () => {
  process.env.GIT_CONFIG_GLOBAL = join(root, "gitconfig"); await run("git", ["lfs", "install", "--skip-repo"]); // every clone below knows Git LFS
  await run("git", ["clone", "-q", url(tok.ma, A, "app"), a]);
  await git(a, "lfs", "install", "--local"); await git(a, "lfs", "track", "*.bin");
  big = Buffer.concat([Buffer.from("BIGFILE-MARKER"), randomBytes(40 * 1024 * 1024)]);
  writeFileSync(join(a, "video.bin"), big); writeFileSync(join(a, "main.txt"), "hello\n");
  await git(a, "add", "."); await git(a, "commit", "-qm", "big"); await git(a, "push", "-q", "origin", "main");
  head = (await git(a, "rev-parse", "HEAD")).stdout.trim();
  await run("git", ["clone", "-q", url(tok.maRead, A, "app"), join(root, "b")]);
  assert.equal(sha(readFileSync(join(root, "b/video.bin"))), sha(big), "a read-only token gets the same file back");
  for (const f of [...files(W), ...files(stateDir)]) assert.ok(statSync(f).size < 30e6, `not on the server disk: ${f}`);
  for (const f of files(reserveDir)) assert.ok(!readFileSync(f).includes("BIGFILE-MARKER"));
});

test("big files: read tokens cannot upload, other companies see nothing, links cannot be reused", { skip }, async () => {
  const oid = sha(big); const batch = (t, slug, operation, objects) => fetch(`${GW}/${slug}/app.git/info/lfs/objects/batch`, { method: "POST", headers: { ...(t ? { Authorization: `token ${t}` } : {}), "Content-Type": "application/vnd.git-lfs+json" }, body: JSON.stringify({ operation, objects }) });
  const small = Buffer.from("small file"); const o = { oid: sha(small), size: small.length };
  assert.equal((await batch(null, A, "download", [{ oid, size: big.length }])).status, 401);
  assert.equal((await batch(tok.maRead, A, "upload", [o])).status, 403);
  assert.equal((await batch(tok.mb, A, "download", [{ oid, size: big.length }])).status, 404);
  assert.equal((await (await batch(tok.mb, B, "download", [{ oid, size: big.length }])).json()).objects[0].error.code, 404, "the same file id in another company is not found");
  const up = (await (await batch(tok.ma, A, "upload", [o])).json()).objects[0].actions.upload;
  const put = (href, header, body) => fetch(href, { method: "PUT", headers: header, body }).then((r) => r.status);
  assert.equal(await put(up.href, {}, small), 403);
  assert.equal(await put(up.href.replace(A, B), up.header, small), 403, "a link works for one company only");
  assert.equal(await put(up.href, up.header, Buffer.from("SMALL FILE")), 422, "different content is refused");
  assert.equal((await fetch(up.href, { headers: up.header })).status, 403, "an upload link cannot download");
  assert.equal(await put(up.href, up.header, small), 200);
});

test("working copy: saved, removed from the disk, and back with the same code when opened", { skip }, async () => {
  assert.equal(await gw.save(app), "saved"); assert.equal(await gw.save(app), "unchanged");
  assert.equal(await gw.sleep(app), true); assert.equal(existsSync(join(repoRoot, A, "app.git")), false, "gone from the server disk");
  assert.equal((await api("GET", `/orgs/${A}/repos`)).body.length, 1, "still listed while resting");
  assert.equal((await usage(A)).repos[0].resting, true);

  // Strangers cannot bring it back.
  assert.equal(await ok(run("git", ["ls-remote", url(tok.mb, A, "app")])), false);
  assert.equal(await ok(run("git", ["ls-remote", `${GW}/${A}/app.git`], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })), false);
  assert.equal(existsSync(join(repoRoot, A, "app.git")), false);

  // Ten people open it at the same moment: it is fetched once.
  const before = logs.filter((l) => l.startsWith("opened")).length;
  const out = await Promise.all(Array.from({ length: 10 }, () => run("git", ["ls-remote", url(tok.maRead, A, "app"), "refs/heads/main"])));
  for (const o of out) assert.ok(o.stdout.startsWith(head));
  assert.equal(logs.filter((l) => l.startsWith("opened")).length, before + 1);
  writeFileSync(join(a, "main.txt"), "after\n"); await git(a, "commit", "-qam", "after"); await git(a, "push", "-q", "origin", "main");
  head = (await git(a, "rev-parse", "HEAD")).stdout.trim();
});

test("working copy: the control plane can archive a resting repository, and archived ones refuse pushes", { skip }, async () => {
  await gw.sleep(app);
  assert.equal((await api("PATCH", `/repos/${A}/app`, { archived: true })).status, 200);
  await git(a, "commit", "-q", "--allow-empty", "-m", "x"); assert.equal(await ok(git(a, "push", "-q", "origin", "main")), false);
  await api("PATCH", `/repos/${A}/app`, { archived: false }); await git(a, "push", "-q", "origin", "main");
  head = (await git(a, "rev-parse", "HEAD")).stdout.trim();
});

test("pushing again and again while it is being put away never loses a commit", { skip }, async () => {
  let stop = false; let rested = 0;
  const rest = (async () => { while (!stop) { if (await gw.sleep(app)) rested++; await new Promise((r) => setTimeout(r, 5)); } })();
  for (let i = 0; i < 12; i++) { await git(a, "commit", "-q", "--allow-empty", "-m", `n${i}`); await git(a, "push", "-q", "origin", `HEAD:refs/heads/b${i}`, "HEAD:main"); await new Promise((r) => setTimeout(r, 60)); }
  stop = true; await rest; assert.ok(rested > 2, `rested ${rested} times`);
  head = (await git(a, "rev-parse", "HEAD")).stdout.trim();
  const refs = (await run("git", ["ls-remote", url(tok.ma, A, "app")])).stdout;
  assert.ok(refs.includes(`${head}\trefs/heads/main`)); for (let i = 0; i < 12; i++) assert.ok(refs.includes(`refs/heads/b${i}`));
});

test("the disk copy stays when the reserve is broken, and a damaged reserve copy is refused, not opened", { skip }, async () => {
  gw.stop(); const real = folderBackend(reserveDir); let down = true;
  gw = newGateway({ reserve: createReserve({ masterKey: KEY, backend: { ...real, put: async (k, b) => { if (down) throw new Error("storage down"); return real.put(k, b); } } }) }); await listen(gw);
  await git(a, "commit", "-q", "--allow-empty", "-m", "during outage"); await git(a, "push", "-q", "origin", "main"); head = (await git(a, "rev-parse", "HEAD")).stdout.trim();
  await assert.rejects(gw.sleep(app), /storage down/); assert.ok(existsSync(join(repoRoot, A, "app.git")));
  assert.equal((await gw.maintain(Date.now() + 48 * 3600e3)).failed >= 1, true); assert.ok(existsSync(join(repoRoot, A, "app.git")), "work continues on the disk copy");
  down = false; assert.equal(await gw.sleep(app), true);
  const rec = JSON.parse(readFileSync(join(reserveDir, `code/${A}/repos/app.json`), "utf8")).record; const piece = join(reserveDir, rec.prefix, "b/0");
  const good = readFileSync(piece); const bad = Buffer.from(good); bad[20] ^= 1; writeFileSync(piece, bad);
  assert.equal(await ok(run("git", ["ls-remote", url(tok.ma, A, "app")])), false);
  writeFileSync(piece, good); assert.ok((await run("git", ["ls-remote", url(tok.ma, A, "app")])).stdout.includes(head));
});

test("storage limit per company: big files and pushes stop, reading continues, others are not affected", { skip }, async () => {
  assert.equal((await fetch(`${GW}/_inaya/tenants/${A}`)).status, 404, "usage needs the key");
  await gw.save(app); const u = await usage(A); assert.ok(u.bigFileBytes >= big.length && u.repoBytes > 0);
  await usage(A, "PUT", { limitBytes: u.usedBytes + 1000 });
  writeFileSync(join(a, "two.bin"), randomBytes(5000)); await git(a, "add", "."); await git(a, "commit", "-qm", "two");
  await assert.rejects(git(a, "push", "origin", "main"), /storage is full/);
  await usage(A, "PUT", { limitBytes: 10 }); await git(a, "reset", "-q", "HEAD~1"); await git(a, "commit", "-q", "--allow-empty", "-m", "y");
  assert.equal(await ok(git(a, "push", "-q", "origin", "main")), false); assert.ok(await ok(git(a, "fetch", "-q", "origin")));
  assert.ok(await ok(run("git", ["ls-remote", url(tok.mb, B, "app")])));
  await usage(A, "PUT", { limitBytes: 1e9 }); await git(a, "push", "-q", "origin", "main"); head = (await git(a, "rev-parse", "HEAD")).stdout.trim();
});

test("the Inaya Code screen shows storage use, and works without a gateway", { skip }, async () => {
  const cfg = { url: GW, token: op, slugKey: "k", gatewayKey: "adm" }; const org = { code: { slug: A, teamId: 1, users: [] } };
  const status = (c) => getCodeStatus({ orgId: "o", membership: { _id: "m", role: "owner" } }, { cfg: c, engine: createEngine(c), toObjectId: (x) => x, collections: { orgs: { findOne: async () => org } } });
  const s = await status(cfg); assert.ok(s.storage.usedBytes > big.length && s.storage.limitBytes > 0); assert.ok(s.repos[0].savedAt); assert.equal(s.repos[0].resting, false);
  await createEngine(cfg).setStorageLimit(A, 2e9); assert.equal((await status(cfg)).storage.limitBytes, 2e9);
  const { gatewayKey, ...plain } = cfg; assert.equal((await status(plain)).storage, null); assert.ok(gatewayKey);
  assert.match(tenantSlug("o", "k"), /^[a-z0-9]{1,40}$/);
});

test("the server's disk is lost: every repository and big file comes back from the reserve", { skip }, async () => {
  await gw.maintain(); gw.stop();
  rmSync(repoRoot, { recursive: true, force: true }); rmSync(stateDir, { recursive: true, force: true }); mkdirSync(repoRoot);
  gw = newGateway(); assert.equal(await gw.recover(), 2); await listen(gw);
  await run("git", ["clone", "-q", url(tok.ma, A, "app"), join(root, "c")]);
  assert.equal((await git(join(root, "c"), "rev-parse", "HEAD")).stdout.trim(), head);
  await git(join(root, "c"), "fsck", "--full"); assert.equal(sha(readFileSync(join(root, "c/video.bin"))), sha(big));
  assert.ok(await ok(run("git", ["ls-remote", url(tok.mb, B, "app")])));
  assert.equal((await fetch(`${GW}/api/internal/x`)).status, 404);
});

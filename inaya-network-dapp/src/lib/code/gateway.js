// src/lib/code/gateway.js -- Inaya Code gateway (founder request, 24 Dec 2026). Runs on the code server, in front of the
// git engine (Forgejo). It is the only public door, and does two jobs:
//
// 1. Working copies. The permanent copy of every repository is encrypted in reserve storage (reserve.js). The server's disk
//    holds a copy only while people use it: it is saved to the reserve after every push, removed after a quiet period, and
//    brought back when someone opens it. A working copy is removed ONLY when the reserve holds exactly the same branches and
//    tags, and that stored copy has been downloaded, unpacked and checked by git.
// 2. Big files (Git LFS). They go straight to the reserve, encrypted, and never stay on the server's disk.
//
// Who may read or write is always the engine's decision: the gateway asks it with the person's own token.
import http from "node:http";
import https from "node:https";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { join } from "node:path";
import { SLUG_RE, NAME_RE } from "./reserve.js";

const run = promisify(execFile);
const LFS_TYPE = "application/vnd.git-lfs+json";
const OID_RE = /^[0-9a-f]{64}$/;
const GB = 1024 ** 3;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** Which repository a request is for (null: not a repository). Names are case-insensitive in the engine. */
export function repoOf(pathname) {
  let p; try { p = decodeURIComponent(pathname); } catch { return null; }
  const m = p.match(/^\/+api\/+v1\/+repos\/+([^/]+)\/+([^/]+)/i) || p.match(/^\/+([^/]+)\/+([^/]+)/);
  if (!m) return null;
  const slug = m[1].toLowerCase(); const name = m[2].toLowerCase().replace(/\.git$/, "").replace(/\.wiki$/, "");
  return SLUG_RE.test(slug) && NAME_RE.test(name) ? { slug, name, id: `${slug}/${name}` } : null;
}

/** All branches and tags with their commits, plus HEAD: equal fingerprints mean the same code. */
async function fingerprint(dir) {
  const refs = (await run("git", ["--git-dir", dir, "for-each-ref", "--format=%(refname) %(objectname)"], { maxBuffer: 64e6 })).stdout;
  return createHash("sha256").update(await readFile(join(dir, "HEAD"))).update(refs).digest("hex");
}
async function fileHash(path) {
  const h = createHash("sha256"); for await (const b of createReadStream(path)) h.update(b); return h.digest("hex");
}

export function createGateway({
  engineUrl, publicUrl, repoRoot, stateDir, reserve, adminKey, signingKey,
  idleMs = 24 * 3600e3, checkMs = 5 * 60e3, saveDelayMs = 5e3, maxObjectBytes = 5 * GB, defaultLimitBytes = 20 * GB, minFreeBytes = 2 * GB, log = console.log,
}) {
  const engine = new URL(engineUrl); const upstream = engine.protocol === "https:" ? https : http;
  const pub = String(publicUrl).replace(/\/+$/, "");
  const repos = new Map(); const limits = new Map(); const usage = new Map(); const pendingLfs = new Map();
  let timer = null;
  const liveDir = (r, wiki = false) => join(repoRoot, r.slug, `${r.name}${wiki ? ".wiki" : ""}.git`);
  const markPath = (r) => join(stateDir, "repos", r.slug, `${r.name}.json`);
  const tmp = async () => { const d = join(stateDir, "tmp", randomBytes(8).toString("hex")); await mkdir(d, { recursive: true }); return d; };

  async function entry(r) {
    let e = repos.get(r.id);
    if (!e) {
      let mark = null; try { mark = JSON.parse(await readFile(markPath(r), "utf8")); } catch { /* first time */ }
      e = repos.get(r.id);
      if (!e) { e = { ...r, readers: 0, writers: 0, waiting: 0, busy: null, mark: mark || { state: "live", lastUsed: Date.now() } }; repos.set(r.id, e); }
    }
    return e;
  }
  async function setMark(e, patch) {
    const next = { ...e.mark, ...patch };
    await mkdir(join(stateDir, "repos", e.slug), { recursive: true });
    const t = `${markPath(e)}.${randomBytes(4).toString("hex")}`; await writeFile(t, JSON.stringify(next)); await rename(t, markPath(e));
    e.mark = next;
  }
  /** One maintenance job at a time per repository; requests that need the repository wait for it. */
  async function exclusive(e, ready, fn) {
    while (e.busy) await e.busy;
    if (!ready()) return false;
    let done; e.busy = new Promise((r) => { done = r; });
    try { return await fn(); } finally { e.busy = null; done(); }
  }

  // ---- usage and limits -------------------------------------------------------------------------------------------
  async function usageOf(slug) {
    if (!usage.has(slug)) usage.set(slug, reserve.records(slug).then((rs) => new Map(rs.map((x) => [`${x.kind}/${x.name}`, x.size]))).catch((err) => { usage.delete(slug); throw err; }));
    return usage.get(slug);
  }
  async function totals(slug) {
    let repoBytes = 0, bigFileBytes = 0;
    for (const [k, n] of await usageOf(slug)) if (k.startsWith("lfs/")) bigFileBytes += n; else repoBytes += n;
    let pending = 0; for (const p of pendingLfs.values()) if (p.slug === slug) pending += p.size;
    return { repoBytes, bigFileBytes, usedBytes: repoBytes + bigFileBytes, pending, limitBytes: await limitOf(slug) };
  }
  async function limitOf(slug) {
    if (!limits.has(slug)) { let n = defaultLimitBytes; try { n = Number(await readFile(join(stateDir, "limits", slug), "utf8")) || n; } catch { /* default */ } limits.set(slug, n); }
    return limits.get(slug);
  }

  // ---- working copies ---------------------------------------------------------------------------------------------
  async function currentFingerprint(e) {
    const main = await fingerprint(liveDir(e));
    return existsSync(liveDir(e, true)) ? `${main}+${await fingerprint(liveDir(e, true))}` : main;
  }
  /** Unpacks a saved copy and lets git check it. Returns the unpacked folder. */
  async function unpackAndCheck(e, tar, dir, wanted) {
    await run("tar", ["-xf", tar, "-C", dir]);
    const main = join(dir, `${e.name}.git`); const wiki = join(dir, `${e.name}.wiki.git`);
    let fp = await fingerprint(main); if (existsSync(wiki)) fp += `+${await fingerprint(wiki)}`;
    if (fp !== wanted) throw new Error("the copy does not have the same branches and tags");
    for (const d of existsSync(wiki) ? [main, wiki] : [main]) await run("git", ["--git-dir", d, "fsck", "--connectivity-only", "--no-dangling"], { maxBuffer: 64e6 });
    return { main, wiki: existsSync(wiki) ? wiki : null };
  }
  /** Saves the repository to the reserve if it changed. The lock is held only while a local archive is made. */
  async function save(r) {
    const e = await entry(r);
    if (e.saving) return e.saving;
    e.saving = (async () => {
      if (e.mark.state !== "live" || !existsSync(liveDir(e))) return "skipped";
      const dir = await tmp();
      try {
        let fp = null;
        for (let i = 0; i < 200 && !fp; i++) {
          const ok = await exclusive(e, () => e.writers === 0 && e.mark.state === "live", async () => {
            const now = await currentFingerprint(e);
            if (now === e.mark.savedFingerprint) return "same";
            const names = [`${e.name}.git`, ...(existsSync(liveDir(e, true)) ? [`${e.name}.wiki.git`] : [])];
            await run("tar", ["-cf", join(dir, "r.tar"), "-C", join(repoRoot, e.slug), ...names]);
            return now;
          });
          if (ok === "same") return "unchanged";
          fp = ok || null; if (!fp) await sleepMs(50);
        }
        if (!fp) return "busy";
        const tar = join(dir, "r.tar"); const { size } = await stat(tar);
        await mkdir(join(dir, "check")); await unpackAndCheck(e, tar, join(dir, "check"), fp);
        const rec = await reserve.putFile({ slug: e.slug, kind: "repos", name: e.name, path: tar, size, sha256: await fileHash(tar), extra: { fingerprint: fp }, keep: 3 });
        (await usageOf(e.slug)).set(`repos/${e.name}`, size);
        await setMark(e, { savedFingerprint: fp, savedSha: rec.sha256, savedAt: rec.savedAt });
        log(`saved ${e.id} (${size} bytes)`);
        return "saved";
      } finally { await rm(dir, { recursive: true, force: true }); }
    })().finally(() => { e.saving = null; });
    return e.saving;
  }
  /** Removes the working copy. Refuses unless nobody is using it and the reserve holds exactly this code. */
  async function sleep(r) {
    const e = await entry(r);
    await save(r);
    const rec = await reserve.record(e.slug, "repos", e.name);
    return exclusive(e, () => e.mark.state === "live" && e.readers + e.writers + e.waiting === 0 && existsSync(liveDir(e)), async () => {
      const fp = await currentFingerprint(e);
      if (!rec || rec.fingerprint !== fp || rec.sha256 !== e.mark.savedSha) return false;
      await reserve.read(rec); // the stored copy opens, today
      const dir = await tmp();
      await setMark(e, { state: "sleeping", savedFingerprint: fp });
      await rename(liveDir(e), join(dir, "main")); if (existsSync(liveDir(e, true))) await rename(liveDir(e, true), join(dir, "wiki"));
      await rm(dir, { recursive: true, force: true });
      log(`put to rest ${e.id}`);
      return true;
    });
  }
  async function wake(e) {
    return exclusive(e, () => e.mark.state === "sleeping", async () => {
      const t0 = Date.now(); const rec = await reserve.record(e.slug, "repos", e.name);
      // The mark remembers what was put away: an older stored copy is never opened quietly.
      if (!rec || rec.fingerprint !== e.mark.savedFingerprint) throw new Error(`the reserve copy of ${e.id} is missing or not the latest`);
      const dir = await tmp();
      try {
        await reserve.getToFile(rec, join(dir, "r.tar")); await mkdir(join(dir, "x"));
        const got = await unpackAndCheck(e, join(dir, "r.tar"), join(dir, "x"), rec.fingerprint);
        await mkdir(join(repoRoot, e.slug), { recursive: true });
        // A crash while putting to rest or waking can leave a folder behind; the verified copy replaces it.
        await rm(liveDir(e), { recursive: true, force: true }); await rm(liveDir(e, true), { recursive: true, force: true });
        if (got.wiki) await rename(got.wiki, liveDir(e, true));
        await rename(got.main, liveDir(e));
        await setMark(e, { state: "live", lastUsed: Date.now(), savedSha: rec.sha256, savedAt: rec.savedAt });
        log(`opened ${e.id} in ${Date.now() - t0} ms`);
        return true;
      } finally { await rm(dir, { recursive: true, force: true }); }
    });
  }
  async function enter(r, writing) {
    const e = await entry(r);
    e.waiting++; // someone waiting always goes before putting the repository to rest again
    try { for (;;) { while (e.busy) await e.busy; if (e.mark.state !== "sleeping") break; await wake(e); } } finally { e.waiting--; }
    if (writing) e.writers++; else e.readers++;
    let left = false;
    return () => {
      if (left) return; left = true;
      if (writing) e.writers--; else e.readers--;
      e.mark.lastUsed = Date.now();
      if (writing) { clearTimeout(e.saveTimer); e.saveTimer = setTimeout(() => save(e).catch((err) => log(`save failed ${e.id}: ${err.message}`)), saveDelayMs); e.saveTimer.unref?.(); }
    };
  }
  /** Every few minutes: save what changed, put quiet repositories to rest. */
  async function maintain(now = Date.now()) {
    const out = { saved: 0, rested: 0, failed: 0 };
    for (const slug of await readdir(repoRoot).catch(() => [])) {
      if (!SLUG_RE.test(slug)) continue;
      for (const f of await readdir(join(repoRoot, slug)).catch(() => [])) {
        const name = f.replace(/\.git$/, ""); if (!f.endsWith(".git") || f.endsWith(".wiki.git") || !NAME_RE.test(name)) continue;
        const r = { slug, name, id: `${slug}/${name}` };
        try {
          const e = await entry(r); if (e.mark.state !== "live") continue;
          if ((await save(r)) === "saved") out.saved++;
          if (now - e.mark.lastUsed >= idleMs) { if (await sleep(r)) out.rested++; } else await setMark(e, {});
        } catch (err) { out.failed++; log(`maintenance failed ${r.id}: ${err.message}`); }
      }
    }
    return out;
  }
  /** On a new server: marks every repository in the reserve as resting, so each one returns when it is first opened. */
  async function recover() {
    let n = 0;
    for (const rec of await reserve.records()) {
      if (rec.kind !== "repos") continue;
      const e = await entry({ slug: rec.slug, name: rec.name, id: `${rec.slug}/${rec.name}` });
      if (existsSync(liveDir(e))) continue;
      await setMark(e, { state: "sleeping", savedFingerprint: rec.fingerprint, savedSha: rec.sha256, savedAt: rec.savedAt }); n++;
    }
    return n;
  }

  // ---- asking the engine ------------------------------------------------------------------------------------------
  function ask(path, headers = {}) {
    return new Promise((resolve, reject) => {
      const q = upstream.request({ hostname: engine.hostname, port: engine.port, path, headers }, (s) => { s.resume(); s.on("end", () => resolve(s.statusCode)); s.on("error", reject); });
      q.on("error", reject); q.end();
    });
  }
  // The repository record is in the engine's database, so this works while the working copy is away.
  const mayOpen = async (r, auth) => !!auth && (await ask(`/api/v1/repos/${r.slug}/${r.name}`, { authorization: auth })) === 200;
  // git's own permission check: a read-only token, or an archived repository, is refused for receive-pack.
  const mayGit = async (r, auth, write) => !!auth && (await ask(`/${r.slug}/${r.name}.git/info/refs?service=git-${write ? "receive" : "upload"}-pack`, { authorization: auth })) === 200;

  // ---- http -------------------------------------------------------------------------------------------------------
  const send = (res, status, body, headers = {}) => { const b = Buffer.from(JSON.stringify(body)); res.writeHead(status, { "Content-Type": "application/json", "Content-Length": b.length, "Cache-Control": "no-store", ...headers }); res.end(b); };
  const lfsErr = (res, status, message, headers = {}) => send(res, status, { message }, { "Content-Type": LFS_TYPE, ...headers });
  const text = (res, status, message) => { res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }); res.end(message + "\n"); };
  async function bodyJson(req, max = 2e6) { const a = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) return null; a.push(c); } try { return JSON.parse(Buffer.concat(a).toString("utf8")); } catch { return null; } }
  function same(a, b) { const x = createHash("sha256").update(String(a)).digest(); const y = createHash("sha256").update(String(b)).digest(); return timingSafeEqual(x, y); }

  const ticket = (r, op, oid, size, exp) => createHmac("sha256", signingKey).update([r.id, op, oid, size, exp].join("|")).digest("base64url");
  function action(r, op, o) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return { href: `${pub}/${r.slug}/${r.name}.git/info/lfs/objects/${o.oid}`, header: { "X-Inaya-Ticket": `${op}.${o.size}.${exp}.${ticket(r, op, o.oid, o.size, exp)}` }, expires_in: 3600 };
  }
  function checkTicket(req, r, op, oid) {
    const [gotOp, size, exp, sig] = String(req.headers["x-inaya-ticket"] || "").split(".");
    if (gotOp !== op || !sig || !/^\d+$/.test(size) || !(Number(exp) > Date.now() / 1000)) return null;
    return same(sig, ticket(r, op, oid, size, exp)) ? { size: Number(size) } : null;
  }

  async function lfsBatch(req, res, r) {
    const b = await bodyJson(req);
    const op = b?.operation;
    if (!["upload", "download"].includes(op) || !Array.isArray(b.objects) || b.objects.length > 1000) return lfsErr(res, 422, "This request is not valid.");
    const auth = req.headers.authorization;
    if (!auth) return lfsErr(res, 401, "Sign in with your Inaya Code token.", { "LFS-Authenticate": 'Basic realm="Inaya Code"', "WWW-Authenticate": 'Basic realm="Inaya Code"' });
    if (!(await mayOpen(r, auth))) return lfsErr(res, 404, "Repository not found.");
    const leave = await enter(r, false);
    try { if (!(await mayGit(r, auth, op === "upload"))) return lfsErr(res, 403, op === "upload" ? "This token cannot upload here." : "This token cannot read here."); } finally { leave(); }
    const t = await totals(r.slug); let room = t.limitBytes - t.usedBytes - t.pending;
    const objects = [];
    for (const o of b.objects) {
      const out = { oid: String(o?.oid), size: Number(o?.size), authenticated: true };
      if (!OID_RE.test(out.oid) || !Number.isSafeInteger(out.size) || out.size < 0) { objects.push({ ...out, error: { code: 422, message: "Not a valid file id." } }); continue; }
      const have = await reserve.record(r.slug, "lfs", out.oid);
      if (op === "download") objects.push(have ? { ...out, actions: { download: action(r, op, out) } } : { ...out, error: { code: 404, message: "This file is not stored here." } });
      else if (have) objects.push(out);
      else if (out.size > maxObjectBytes) objects.push({ ...out, error: { code: 422, message: `Files can be up to ${Math.round(maxObjectBytes / GB * 10) / 10} GB.` } });
      else if (out.size > room) objects.push({ ...out, error: { code: 507, message: "Your company's code storage is full." } });
      else { room -= out.size; objects.push({ ...out, actions: { upload: action(r, op, out) } }); }
    }
    send(res, 200, { transfer: "basic", objects, hash_algo: "sha256" }, { "Content-Type": LFS_TYPE });
  }

  async function lfsPut(req, res, r, oid) {
    const t = checkTicket(req, r, "upload", oid);
    if (!t) return lfsErr(res, 403, "This upload link is not valid. Push again.");
    const key = randomBytes(8).toString("hex");
    const sums = await totals(r.slug);
    if (t.size > sums.limitBytes - sums.usedBytes - sums.pending) return lfsErr(res, 507, "Your company's code storage is full.");
    pendingLfs.set(key, { slug: r.slug, size: t.size });
    const dir = await tmp();
    try {
      const fs = await statfs(dir); if (fs.bavail * fs.bsize < t.size + minFreeBytes) return lfsErr(res, 507, "The code server is short of space. Try again later.");
      const path = join(dir, "f"); const out = createWriteStream(path); const h = createHash("sha256"); let n = 0;
      for await (const c of req) { n += c.length; if (n > t.size) break; h.update(c); if (!out.write(c)) await once(out, "drain"); }
      out.end(); await once(out, "finish");
      if (n !== t.size || h.digest("hex") !== oid) return lfsErr(res, 422, "The file changed on the way. Push again.");
      if (!(await reserve.record(r.slug, "lfs", oid))) await reserve.putFile({ slug: r.slug, kind: "lfs", name: oid, path, size: n, sha256: oid });
      (await usageOf(r.slug)).set(`lfs/${oid}`, n);
      res.writeHead(200, { "Content-Length": 0 }); res.end();
    } finally { pendingLfs.delete(key); await rm(dir, { recursive: true, force: true }); }
  }
  async function lfsGet(req, res, r, oid) {
    if (!checkTicket(req, r, "download", oid)) return lfsErr(res, 403, "This download link is not valid. Pull again.");
    const rec = await reserve.record(r.slug, "lfs", oid);
    if (!rec) return lfsErr(res, 404, "This file is not stored here.");
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": rec.size });
    await reserve.read(rec, async (b) => { if (res.destroyed) throw new Error("the person stopped the download"); if (!res.write(b)) await Promise.race([once(res, "drain"), once(res, "close")]); });
    res.end();
  }

  function proxy(req, res, path) {
    return new Promise((resolve) => {
      const headers = { ...req.headers, "x-forwarded-for": req.headers["x-forwarded-for"] || req.socket.remoteAddress, "x-forwarded-proto": new URL(pub).protocol.slice(0, -1) };
      const q = upstream.request({ hostname: engine.hostname, port: engine.port, method: req.method, path, headers }, (s) => {
        res.writeHead(s.statusCode, s.headers); s.pipe(res); s.on("error", () => res.destroy());
        res.on("close", () => { s.unpipe(res); s.resume(); });
      });
      q.on("error", () => { if (!res.headersSent) text(res, 502, "The code server is not answering. Try again shortly."); else res.destroy(); });
      // Released only when the engine has finished too: a push whose client has gone may still be updating branches.
      let open = 2; const done = () => { if (--open === 0) resolve(); };
      q.on("close", done); res.on("close", () => { if (!req.complete) q.destroy(); done(); });
      req.pipe(q);
    });
  }

  async function admin(req, res, path) {
    if (!adminKey || !same(req.headers["x-inaya-key"] || "", adminKey)) return send(res, 404, { error: "Not found." });
    const slug = path.match(/^\/_inaya\/tenants\/([a-z0-9]+)$/)?.[1];
    if (!slug || !SLUG_RE.test(slug)) return send(res, 404, { error: "Not found." });
    if (req.method === "PUT") {
      const n = Number((await bodyJson(req))?.limitBytes);
      if (!Number.isSafeInteger(n) || n < 1) return send(res, 400, { error: "limitBytes must be a positive whole number." });
      await mkdir(join(stateDir, "limits"), { recursive: true }); await writeFile(join(stateDir, "limits", slug), String(n)); limits.set(slug, n);
    }
    const repoList = [];
    for (const rec of await reserve.records(slug)) if (rec.kind === "repos") { const e = await entry({ slug, name: rec.name, id: `${slug}/${rec.name}` }); repoList.push({ name: rec.name, resting: e.mark.state === "sleeping", savedAt: rec.savedAt, bytes: rec.size }); }
    const { pending, ...t } = await totals(slug);
    return send(res, 200, { ...t, repos: repoList });
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://gateway.invalid"); const path = url.pathname;
    if (path === "/_inaya/health") return send(res, (await ask("/api/v1/version").catch(() => 0)) ? 200 : 503, { ok: true });
    if (path.startsWith("/_inaya/")) return admin(req, res, path);
    if (/^\/+api\/+internal(\/|$)/i.test(path)) return text(res, 404, "Not found.");
    const r = repoOf(path);
    const lfs = r && path.match(/^\/+[^/]+\/+[^/]+\/info\/lfs\/(.*)$/);
    if (lfs) {
      if (lfs[1] === "objects/batch" && req.method === "POST") return lfsBatch(req, res, r);
      const oid = lfs[1].match(/^objects\/([0-9a-f]{64})$/)?.[1];
      if (oid && req.method === "PUT") return lfsPut(req, res, r, oid);
      if (oid && req.method === "GET") return lfsGet(req, res, r, oid);
      return lfsErr(res, 404, "Not supported.");
    }
    if (!r || (!existsSync(liveDir(r)) && !existsSync(markPath(r)))) return proxy(req, res, path + url.search);
    const writing = !["GET", "HEAD", "OPTIONS"].includes(req.method) && !path.endsWith("/git-upload-pack");
    const e = await entry(r);
    // Only someone the engine lets in can bring a resting repository back; others get the engine's own refusal.
    if (e.mark.state === "sleeping" && !(await mayOpen(r, req.headers.authorization))) return proxy(req, res, path + url.search);
    if (writing && path.endsWith("/git-receive-pack")) { const t = await totals(r.slug); if (t.usedBytes >= t.limitBytes) return text(res, 507, "Your company's code storage is full."); }
    const leave = await enter(r, writing);
    try { await proxy(req, res, path + url.search); } finally { leave(); }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => { log(`request failed: ${err.message}`); if (!res.headersSent) text(res, 503, "Your code is safe, but it could not be opened just now. Try again shortly."); else res.destroy(); });
  });
  server.requestTimeout = 0; server.headersTimeout = 60e3; // big pushes on slow lines can take hours

  return {
    server, save, sleep, maintain, recover, totals,
    start() { const loop = async () => { await maintain().catch((e) => log(`maintenance failed: ${e.message}`)); timer = setTimeout(loop, checkMs); }; timer = setTimeout(loop, checkMs); },
    stop() { clearTimeout(timer); for (const e of repos.values()) clearTimeout(e.saveTimer); server.close(); server.closeAllConnections?.(); },
  };
}

// src/store.js -- what this computer remembers, in ~/.inaya-code. The keys and the access code are locked with a key that the
// system keeps (keystore.js); where there is none, the file is readable only by this user, like an SSH key.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { epochOf, openBackup, PrivateError, unlock, openProjects } from "./client.js";
import { canLock, lock, unlock as unlockHere } from "./keystore.js";
import { mySigner, verifyTrust } from "./trust.js";

export const home = () => process.env.INAYA_CODE_HOME || path.join(os.homedir(), ".inaya-code");
export const SERVER = "https://www.inayanetwork.com";
export function read(name) { try { return JSON.parse(readFileSync(path.join(home(), name), "utf8")); } catch (e) { if (e.code === "ENOENT") return null; throw new PrivateError(`${path.join(home(), name)} can't be read. ${e.message}`); } }
export function write(name, obj) {
  const f = path.join(home(), name); mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); if (process.platform !== "win32") chmodSync(home(), 0o700);
  const t = `${f}.${randomBytes(4).toString("hex")}.tmp`; writeFileSync(t, JSON.stringify(obj, null, 1), { mode: 0o600 }); renameSync(t, f);
}
export const companies = () => Object.entries(read("config.json")?.companies || {}).map(([slug, c]) => ({ slug, name: c.name, server: c.server, kept: c.kept || "file" }));
export function company(slug) { const c = read("config.json")?.companies?.[slug]; if (!c) throw new PrivateError(`This computer isn't connected to "${slug}" yet. Open the Inaya Code app, or run: inaya-code connect`, "NOT_CONNECTED"); if (!c.box) return { slug, kept: "file", ...c }; const { box, salt, ...open } = c; try { return { slug, ...open, ...unlockHere(home(), c.vaultId, c) }; } catch (e) { throw new PrivateError(e.message, "LOCKED"); } }
const mayMake = (all, slug) => !Object.entries(all).some(([s, c]) => s !== slug && c.kept === "system");
function save(slug, c) { const all = read("config.json") || { v: 1, companies: {} }; if (c) { const { slug: _s, kept: _k, token, identity, ring, root, ...open } = c; const secrets = { token, identity, ring, ...(root ? { root } : {}) }; const locked = lock(home(), c.vaultId, secrets, mayMake(all.companies, slug)); all.companies[slug] = { ...open, ...(locked || secrets) }; } else delete all.companies[slug]; write("config.json", all); }

/** HTTPS only, except this same computer (for tests). Redirects are refused so the access code can't travel elsewhere. */
export function checkServer(server) { const u = new URL(server); const local = ["localhost", "127.0.0.1"].includes(u.hostname); if (u.protocol !== "https:" && !local) throw new PrivateError("The server address must start with https://"); return u.origin; }
export function caller({ server, token }) {
  const url = `${checkServer(server)}/api/orgs/code/private`;
  return async (action, body = {}) => {
    let r; for (let n = 0; ; n++) {
      try { r = await fetch(url, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...body, action }) }); if (r.status !== 503 && r.status !== 504) break; } catch { r = null; }
      if (n >= 3) throw new PrivateError("Inaya can't be reached. Check your internet connection and try again.", "OFFLINE"); // every action is safe to repeat: saving checks the version first
      await new Promise((x) => setTimeout(x, 500 * 2 ** n));
    }
    const data = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new PrivateError(data.error || `The server answered ${r.status}.`, data.code), { status: r.status }); return data;
  };
}

/** First use on this computer: an access code from the website plus the member's backup file and its password. */
export async function connect({ server = SERVER, token, backupText, password }) {
  if (!/^inc_[\w-]{43}$/.test(String(token || "").trim())) throw new PrivateError("That access code doesn't look right. Copy it again from Inaya Code on the website (it starts with inc_).");
  const b = await openBackup(backupText, password); if (b.role !== "member") throw new PrivateError("This is the company recovery file. Use your own backup file here.", "WRONG_FILE");
  const c = { server: checkServer(server), token: token.trim(), identity: b.identity, ring: b.ring, ...(b.root ? { root: b.root } : {}) }; const s = await caller(c)("status");
  if (!s.enabled) throw new PrivateError("Your company hasn't switched on Inaya Code yet.");
  const ring = await unlock(s, c); const base = (s.company || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "company";
  let slug = base; const all = read("config.json")?.companies || {}; for (let n = 2; all[slug] && all[slug].vaultId !== s.vaultId; n++) slug = `${base}-${n}`;
  save(slug, { ...c, ring, vaultId: s.vaultId, memberId: s.memberId, name: s.company || slug }); return { slug, name: s.company || slug };
}
export function disconnect(slug) { if (!companies().some((c) => c.slug === slug)) company(slug); save(slug, null); }

/** Opens the company on this computer: { call, ring, projects, status }. Picks up a changed company key by itself. */
export async function session(slug) {
  const c = company(slug); const call = caller(c); const status = await call("status"); const ring = await unlock(status, c);
  if (epochOf(ring) !== epochOf(c.ring) || (c.kept === "file" && canLock(home(), mayMake(read("config.json").companies, slug)))) save(slug, { ...c, ring }); // the second: keys from before the key store was used, or a system that can keep them now
  return { slug, call, ring, status, projects: await openProjects(ring, status.repos), ...(await signatures(c, call, ring, status)) };
}
/** Who signs with which key, checked on this computer, and this person's own signing key (made on the website). */
async function signatures(c, call, ring, status) {
  if (!status.signing) return {}; const file = `trust/${ring.vaultId}.json`; const trust = await verifyTrust(ring, await call("trust.get"), read(file) || (c.root ? { root: c.root } : {})); if (trust) write(file, trust.pin);
  const signer = await mySigner(call, ring, status, c.identity); return { trust, ...(signer ? { me: { id: status.memberId, signer } } : {}) };
}
export function findProject(s, name) { const n = name.toLowerCase(); return s.projects.find((p) => !p.damaged && p.name.toLowerCase() === n) || (() => { throw new PrivateError(`There is no project called "${name}" in ${s.slug}.`, "NO_PROJECT"); })(); }
/** The newest version of a project this computer has seen, so an old copy can't be passed off as the current one. */
export const seen = (vaultId, repoId) => read(`seen/${vaultId}-${repoId}.json`) || undefined;
export const remember = (vaultId, repoId, h) => write(`seen/${vaultId}-${repoId}.json`, { gen: h.gen, hash: h.hash, ...(h.guards && Object.keys(h.guards).length ? { guards: h.guards } : {}) });
export function parseUrl(url) { const m = String(url).match(/^(?:inaya:\/\/)([^/]+)\/(.+?)\/?$/); if (!m) throw new PrivateError(`"${url}" isn't an Inaya Code address. It looks like inaya://company/project`); return { slug: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]) }; }

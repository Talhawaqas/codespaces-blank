// src/lib/code/private/client.js -- Inaya Code private mode: what a customer's device does with the server.
// Shared by the web page and the inaya-code command. `call(action, body)` posts to /api/orgs/code/private.
import { PrivateError, PART_SIZE, newIdentity, newKeyring, nextKeyring, epochOf, sealRing, openRing, tagPub, checkTag, sealInvite, openInvite, sealJson, openJson, aliasFor, partCount, sealedSize, dataSealer, dataOpener, makeBackup, openBackup, random, toHex, sha256Hex, newShare, projectRing } from "./core.js";
import { checkSave, retag, signSave } from "./trust.js";
import { guardIds, openBranches, overlay } from "./together.js";

export const RECOVERY = "recovery";
const entry = async (ring, who, pub) => ({ pub, tag: await tagPub(ring, who, pub), sealed: await sealRing(ring, pub) });

/** Step 1 of switching on: make the keys on this device. Nothing is sent yet. */
export async function prepareVault() { return { ring: newKeyring(), identity: await newIdentity(), recovery: await newIdentity() }; }

/** Step 2: only after both backup files were opened again successfully (the page checks this). */
export async function switchOn(call, memberId, { ring, identity, recovery }) {
  return call("setup", { vaultId: ring.vaultId, me: await entry(ring, memberId, identity.pub), recovery: await entry(ring, RECOVERY, recovery.pub) });
}

/** The company keyring for this member: opens the server's copy and checks it against what this device already knows. */
export async function unlock(status, { identity, ring }) {
  if (!status.me?.sealed || status.me.pub !== identity.pub) throw new PrivateError("This key isn't the one registered for you. Ask your admin for a new invite.", "NOT_MY_KEY");
  return openRing(identity, status.vaultId, status.me.sealed, ring);
}

export async function invite(call, ring, memberId, root) {
  const { secret, sealed } = await sealInvite(ring, memberId, root);
  const { inviteId, expiresAt } = await call("invite", { memberId, sealed, epoch: epochOf(ring) });
  return { code: `inaya-invite-${inviteId}.${secret}`, expiresAt }; // a code to paste, never part of a web address: addresses end up in logs and visitor statistics
}
export function parseInvite(text) { const m = String(text || "").match(/inaya-invite-([0-9a-f]{24})\.([\w-]{43})/); return m ? { inviteId: m[1], secret: m[2] } : null; }
/** Opens the invite and makes this member's own key. Call `finish` after the member's backup file was checked. */
export async function openInvitation(call, { inviteId, secret }) {
  const { sealed, memberId } = await call("invite.open", { inviteId });
  const { root, ...ring } = await openInvite(secret, sealed, memberId); const identity = await newIdentity();
  return { ring, identity, ...(root ? { root } : {}), finish: async () => call("invite.accept", { inviteId, me: await entry(ring, memberId, identity.pub) }) };
}

/** Uses the company recovery file to give this member a fresh key. */
export async function recover(call, backup) {
  if (backup.role !== RECOVERY) throw new PrivateError("Choose the company recovery file, not a personal backup.", "WRONG_FILE");
  const s = await call("recovery.get", {});
  if (s.recovery.pub !== backup.identity.pub) throw new PrivateError("This recovery file belongs to an older setup or another company.", "WRONG_FILE");
  const ring = await openRing(backup.identity, s.vaultId, s.recovery.sealed, backup.ring); const identity = await newIdentity();
  return { ring, identity, recovery: backup.identity, ...(backup.root ? { root: backup.root } : {}), finish: async () => call("rejoin", { me: await entry(ring, s.memberId, identity.pub), epoch: epochOf(ring) }) };
}

/** A rehearsal: would this backup file really bring everything back? Opens the keys and the newest record of every project with
 *  it, on this device, and changes nothing. Returns { role, projects }. */
export async function rehearse(call, backup, status) {
  const company = backup.role === RECOVERY; const ring = company ? (await recover(call, backup)).ring : await unlock(status, backup); const list = await openProjects(ring, status.repos); let saved = 0;
  for (const p of list) { if (p.damaged) throw new PrivateError("This file opens the keys, but not every project. Make a new backup file and tell us.", "INCOMPLETE"); const h = await call("head", { repoId: p.id }); if (h.gen) { await openJson(p.ring, p.id, "manifest", h.gen, h.manifest); saved++; } }
  await call("backup.tested", { which: company ? "company" : "mine" }); return { role: backup.role, projects: list.length, saved };
}

/**
 * New company key after someone leaves. Seals it only to people whose public key was vouched for with the current key.
 * Returns the new ring and anyone skipped (they need a new invite).
 */
export async function rotate(call, ring) {
  const s = await call("rotate.get", {});
  if (s.epoch !== epochOf(ring)) throw new PrivateError("The company key was just changed by someone else. Reload and try again.", "CONFLICT");
  if (!(await checkTag(ring, RECOVERY, s.recovery.pub, s.recovery.tag))) throw new PrivateError("The company recovery key failed its check. Stop and contact us.", "BAD_TAG");
  const next = nextKeyring(ring); const members = []; const skipped = [];
  for (const m of s.members) {
    if (await checkTag(ring, m.memberId, m.pub, m.tag)) members.push({ memberId: m.memberId, ...(await entry(next, m.memberId, m.pub)) }); else skipped.push(m.memberId);
  }
  await call("rotate", { rev: s.rev, members, recovery: await entry(next, RECOVERY, s.recovery.pub), ...(await retag(ring, next, await call("trust.get", {}))) });
  return { ring: next, skipped };
}

/* ---------- projects ----------
   openProjects gives every project its own `ring`. Everything below that takes (ring, repoId) wants that one. */
export async function openProjects(ring, repos) {
  return Promise.all((repos || []).map(async (r) => {
    try { const own = await projectRing(ring, r.id, r.share); const { name, description } = await openJson(own, r.id, "meta", 0, r.meta); return { ...r, name: String(name), description: String(description || ""), ring: own }; }
    catch (e) { return { ...r, name: "Can't be opened with your key", damaged: true, description: e.message }; }
  }));
}
export const PROJECT_NAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,62}$/u;
export async function createProject(call, ring, existing, { name, description = "" }) {
  if (!PROJECT_NAME.test(name)) throw new PrivateError("Use 1 to 63 letters, numbers, dots, dashes or underscores, starting with a letter or number.", "BAD_NAME");
  if (existing.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new PrivateError("A project with that name already exists.", "NAME_TAKEN");
  const id = toHex(random(16)); const share = newShare();
  await call("repo.create", { repoId: id, share, meta: await sealJson(await projectRing(ring, id, share), id, "meta", 0, { name, description: String(description).slice(0, 300) }) });
  return id;
}

/** Deletes a project for good. `typed` must be its name, so it can't happen by accident. Returns { deleted, cleaned }. */
export async function deleteProject(call, project, typed) {
  if (String(typed).trim() !== project.name) throw new PrivateError("Type the project's name exactly to delete it.", "NAME_MISMATCH");
  return call("repo.delete", { repoId: project.id, confirm: project.id });
}
/** The project's current state: { gen, manifest, saved, branches }. The manifest lists branches, tags and packs. gen 0 = nothing pushed yet.
 *  `trust` (from verifyTrust) checks the signature of the person who saved it. */
export async function readHead(call, ring, repoId, seen, trust) {
  const h = await call("head", { repoId });
  if (seen && h.gen < seen.gen) throw new PrivateError("The server returned an older version of this project than you have already seen. Nothing was changed. Contact your admin.", "ROLLED_BACK");
  if (!h.gen) return { gen: 0, hash: "", branches: [], guards: {}, manifest: { v: 1, gen: 0, prev: "", head: "", refs: {}, packs: [] } };
  const manifest = await openJson(ring, repoId, "manifest", h.gen, h.manifest);
  const hash = await sha256Hex(h.manifest);
  if (manifest.gen !== h.gen || (seen && h.gen === seen.gen && seen.hash !== hash)) throw new PrivateError("The project's record doesn't match what you have already seen. Contact your admin.", "ROLLED_BACK");
  const saved = await checkSave(ring, repoId, manifest, trust); const { branches, guards } = await openBranches(call, ring, repoId, h.branches, trust, seen?.guards);
  return { gen: h.gen, hash, manifest: overlay(manifest, branches), saved, branches, guards };
}
/** Saves the next state, signed when `me` = { id, signer } is given. Throws code CONFLICT if someone else saved first. */
export async function writeHead(call, ring, repoId, before, { head, refs, packs }, me) {
  const gen = before.gen + 1; let manifest = { v: 1, gen, prev: before.hash, head, refs, packs }; if (me?.signer) manifest = await signSave(ring, repoId, manifest, me);
  const sealed = await sealJson(ring, repoId, "manifest", gen, manifest);
  await call("commit", { repoId, expectGen: before.gen, manifest: sealed, objects: packs.map((p) => p.id), guards: guardIds(before.branches) });
  return { gen, hash: await sha256Hex(sealed), manifest, branches: before.branches || [], guards: before.guards || {} };
}

/** An earlier version's record, opened here. Throws if it can't be opened with this key. */
export async function openVersion(call, ring, repoId, gen) {
  const m = await openJson(ring, repoId, "manifest", gen, (await call("version.get", { repoId, gen })).manifest);
  if (m.gen !== gen) throw new PrivateError("This version doesn't match its record. Contact your admin.", "ROLLED_BACK"); return m;
}
/** Goes back to an earlier version: its branches and files are saved again as the newest version, so this can be undone as well.
 *  It also works when the newest version can't be opened (damaged, or saved by someone without the key). */
export async function goBack(call, ring, repoId, gen, me, trust) {
  const m = await openVersion(call, ring, repoId, gen);
  const now = await call("head", { repoId }); let { head, refs, packs } = m; let branches = [];
  if (now.branches?.length) { // protected branches never go back. The parts they need are kept, if the newest record can still be opened
    ({ branches } = await openBranches(call, ring, repoId, now.branches, trust)); refs = overlay({ refs }, branches).refs;
    const cur = await openJson(ring, repoId, "manifest", now.gen, now.manifest).catch(() => null); const ids = new Set(packs.map((p) => p.id)); packs = [...packs, ...(cur?.packs || []).filter((p) => /^[0-9a-f]{32}$/.test(p?.id) && !ids.has(p.id))];
  }
  return writeHead(call, ring, repoId, { gen: now.gen, hash: await sha256Hex(now.manifest), branches }, { head, refs, packs }, me);
}

/* ---------- objects (packs and big files) ---------- */
async function retry(fn, tries = 4) { for (let n = 1; ; n++) { try { return await fn(); } catch (e) { if (n >= tries || e.fatal) throw e; await new Promise((r) => setTimeout(r, 400 * 2 ** n)); } } }
async function pool(n, limit, job) { let next = 0; await Promise.all(Array.from({ length: Math.min(n, limit) }, async () => { while (next < n) await job(next++); })); }
function linkBook(call, action, body, count) { // short-lived links, fetched 50 at a time
  const books = new Map();
  return async (i, fresh) => { const from = i - (i % 50); if (fresh || !books.has(from)) books.set(from, call(action, { ...body, from, count: Math.min(50, count - from) })); return (await books.get(from)).links[i - from]; };
}

/** Encrypts and uploads. source = { size, read(offset, length) -> Uint8Array }. Returns { id, size }.
 *  resume = { sum, load(), save(state), clear() } continues an upload that was interrupted. `sum` is the SHA-256 of the whole
 *  source: only exactly the same bytes may continue. The state holds no secret. */
export async function putObject(call, ring, repoId, source, { oid, fetchImpl = fetch, onProgress, resume, onResume } = {}) {
  const count = partCount(source.size); const alias = oid ? await aliasFor(ring, repoId, oid) : undefined;
  let id, salt; const there = new Set(); const was = resume && (await resume.load());
  if (was && was.sum === resume.sum && was.size === source.size && was.epoch === epochOf(ring) && was.repoId === repoId) {
    try { const r = await call("obj.parts", { repoId, id: was.id }); if (r.done) { await resume.clear(); return { id: was.id, size: source.size }; } ({ id, salt } = was); for (const i of r.have) there.add(i); if (there.size) onResume?.(there.size, count); }
    catch (e) { if (e.status !== 404 && e.status !== 409 && e.code !== "NOT_FOUND") throw e; } // removed meanwhile: start again
  }
  if (!id) ({ id } = await call("obj.start", { repoId, size: sealedSize(source.size), parts: count }));
  const link = linkBook(call, "obj.put", { repoId, id }, count); const s = await dataSealer(ring, repoId, id, source.size, salt); let done = 0; if (!salt) await resume?.save({ id, repoId, salt: s.salt, sum: resume.sum, size: source.size, epoch: epochOf(ring) });
  await pool(count, 3, async (i) => {
    if (there.has(i)) { const n = Math.min(PART_SIZE, source.size - i * PART_SIZE); done += n; onProgress?.(n, done); return; }
    const plain = await source.read(i * PART_SIZE, Math.min(PART_SIZE, source.size - i * PART_SIZE)); const body = await s.part(i, plain); let again = false;
    await retry(async () => { const url = await link(i, again); again = true; const r = await fetchImpl(url, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body }); if (!r.ok) throw new PrivateError(`Upload failed (${r.status}).`, "UPLOAD_FAILED"); });
    done += plain.length; onProgress?.(plain.length, done);
  });
  await call("obj.finish", { repoId, id, ...(alias ? { alias } : {}) });
  await resume?.clear(); return { id, size: source.size };
}
/** Downloads and opens. onChunk receives the plain bytes in order. `ref` is { id } for a pack or { oid } for a big file. */
export async function getObject(call, ring, repoId, ref, onChunk, { fetchImpl = fetch } = {}) {
  const o = await call("obj.info", { repoId, ...(ref.oid ? { alias: await aliasFor(ring, repoId, ref.oid) } : { id: ref.id }) });
  const link = linkBook(call, "obj.get", { repoId, id: o.id }, o.parts); let open;
  const part = (i) => { let again = false; return retry(async () => { const url = await link(i, again); again = true; const r = await fetchImpl(url); if (!r.ok) throw new PrivateError(`Download failed (${r.status}).`, "DOWNLOAD_FAILED"); return new Uint8Array(await r.arrayBuffer()); }); };
  const ahead = new Map();
  for (let i = 0; i < o.parts; i++) {
    for (let k = i; k < Math.min(o.parts, i + 3); k++) if (!ahead.has(k)) { const p = part(k); p.catch(() => {}); ahead.set(k, p); }
    const bytes = await ahead.get(i); ahead.delete(i);
    if (i === 0) open = await dataOpener(ring, repoId, o.id, o.parts, bytes);
    await onChunk(await open(i, bytes));
  }
}
export { makeBackup, openBackup, epochOf, PrivateError };

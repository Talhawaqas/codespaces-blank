// src/lib/code/private/trust.js -- who has which signing key. Runs on the customer's device, like core.js.
//
// Our server only stores these lists. It can't change one, because every list is signed:
//   chain[]   the managers, one record per change. Record 0 is signed by its own first manager (the "root"). Every later one
//             must be signed by somebody who was a manager in the record before it.
//   people    everybody's signing key (and the ones they had before), signed by a manager of the newest chain record.
// The company recovery file is always a manager too, so a company can't lock itself out.
//
// How a device knows the root: from the invite code or the backup file, or because it saw it before. A device that has none of
// these accepts it only with a mark made with the company key, which our server doesn't have. After that the device remembers the
// newest lists it saw and refuses older ones.
//
// What this doesn't solve: a server can still hide a newer list from a device that hasn't seen it.
import { PrivateError, checkTag, checkText, newSigner, openSigner, sealSigner, sha256Hex, signText, tagPub } from "./core.js";

const RECOVERY = "recovery"; const bad = (m) => new PrivateError(m, "TRUST_BROKEN");
const STOP = "The list of people and their signing keys failed its check. Nothing was changed. Contact your admin.";
const signTag = (who) => `sign:${who}`;
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
async function record(signer, kind, obj) { const body = JSON.stringify(obj); return { body, by: signer.pub, sig: await signText(signer, kind, body) }; }
async function open(kind, r, allowed) {
  if (typeof r?.body !== "string" || !allowed.includes(r.by) || !(await checkText(r.by, kind, r.body, r.sig))) throw bad(STOP);
  const o = JSON.parse(r.body); if (o.t !== kind || !Array.isArray(o.list) || o.list.some((x) => typeof x[0] !== "string" || typeof x[1] !== "string") || new Set(o.list.map((x) => x[0])).size !== o.list.length) throw bad(STOP); return o;
}

/**
 * Checks everything and returns { root, managers, people, chain, pin }. `pin` is what this device should remember.
 * known = { root?, n?, hash?, pn?, phash? } from an earlier check, an invite or a backup file.
 */
export async function verifyTrust(ring, t, known = {}) {
  if (!t?.chain?.length) { if (known.root) throw bad("The list of signing keys is missing. Nothing was changed. Contact your admin."); return null; }
  const first = JSON.parse(t.chain[0].body); const root = t.chain[0].by;
  if (known.root ? known.root !== root : !(await checkTag(ring, "root", root, t.rootTag))) throw bad(STOP);
  let allowed = [root]; let prev = ""; let managers; const bosses = new Set(); if (first.list?.every((x) => x[1] !== root)) throw bad(STOP);
  for (const [n, r] of t.chain.entries()) {
    const o = await open("managers", r, allowed); if (o.vaultId !== ring.vaultId || o.n !== n || o.prev !== prev || !o.list.some((x) => x[0] === RECOVERY)) throw bad(STOP);
    prev = await sha256Hex(r.body); if (n === known.n && prev !== known.hash) throw bad(STOP); managers = new Map(o.list); allowed = [...managers.values()]; for (const k of allowed) bosses.add(k);
  }
  const n = t.chain.length - 1; if (n < (known.n ?? 0)) throw bad(STOP);
  const p = await open("people", t.people, allowed); const phash = await sha256Hex(t.people.body);
  if (p.vaultId !== ring.vaultId || p.m !== n || p.n < (known.pn ?? 0) || (p.n === known.pn && phash !== known.phash)) throw bad(STOP);
  const people = new Map(p.list.map(([id, pub, left, old]) => [id, { pub, left: left || null, old: old || [] }]));
  for (const [id, pub] of managers) if (id !== RECOVERY && people.get(id)?.pub !== pub) throw bad(STOP);
  return { root, managers, bosses, people, n, pn: p.n, last: prev, pin: { root, n, hash: prev, pn: p.n, phash } };
}

/** This person's signing key: opened with their own identity. Made once, on the website, the first time it is needed. */
export async function mySigner(call, ring, status, identity, { make } = {}) {
  if (status.me?.signer) return openSigner(identity, ring.vaultId, status.me.signer);
  if (!make) return null; const s = await newSigner(); // two windows may do this at the same moment: the first one counts
  try { await call("signer.set", { signer: { pub: s.pub, tag: await tagPub(ring, signTag(status.memberId), s.pub), box: await sealSigner(identity.pub, ring.vaultId, s) } }); return s; }
  catch (e) { if (!["HAS_SIGNER", "CONFLICT"].includes(e.code)) throw e; const now = await call("status"); if (!now.me?.signer && make === "again") throw e; return mySigner(call, ring, now, identity, { make: "again" }); }
}

const body = (ring, t, n, prev, list) => ({ t, vaultId: ring.vaultId, n, ...(t === "managers" ? { prev } : { m: prev }), at: new Date().toISOString(), list });
/** The first list of a company. Done once by the owner or an admin. */
export async function startTrust(call, ring, status, signer) {
  const rec = await newSigner(); const s = await call("trust.get"); if (s.chain?.length) return s;
  const chain = [await record(signer, "managers", body(ring, "managers", 0, "", [[status.memberId, signer.pub], [RECOVERY, rec.pub]]))];
  const people = await record(signer, "people", body(ring, "people", 0, 0, [[status.memberId, signer.pub]]));
  try { await call("trust.put", { expect: null, chain, people, rootTag: await tagPub(ring, "root", signer.pub), recovery: { pub: rec.pub, box: await sealSigner(s.recoveryPub, ring.vaultId, rec) } }); } catch (e) { if (e.code !== "CONFLICT") throw e; }
  return call("trust.get");
}

/**
 * What a manager should bring up to date. `safe` can be done by itself: people listed for the first time whose key carries the
 * company mark, and people who left. `ask` needs a person's yes: a replaced key, a key without the mark, and a new manager.
 */
export async function reviewTrust(ring, s, t) {
  const safe = { add: [], left: [] }; const ask = { keys: [], managers: [], unmanagers: [] }; const here = new Set(s.signers.map((x) => x.memberId));
  for (const x of s.signers) {
    const was = t.people.get(x.memberId);
    if (x.pub && (!was || was.left || was.pub !== x.pub)) ((!was && (await checkTag(ring, signTag(x.memberId), x.pub, x.tag))) ? safe.add : ask.keys).push({ id: x.memberId, name: x.name, pub: x.pub });
    const listed = t.managers.has(x.memberId); if (x.manager && !listed && was?.pub === x.pub && !was.left) ask.managers.push({ id: x.memberId, name: x.name, pub: x.pub }); if (!x.manager && listed) ask.unmanagers.push({ id: x.memberId, name: x.name });
  }
  for (const [id, p] of t.people) if (!here.has(id) && !p.left) safe.left.push({ id }); for (const id of t.managers.keys()) if (id !== RECOVERY && !here.has(id)) ask.unmanagers.push({ id, name: "Someone who left" });
  return { safe, ask, any: [...Object.values(safe), ...Object.values(ask)].some((l) => l.length) };
}

/** Signs and saves new lists. change = { add: [{ id, pub }], left: [{ id }], managers: [{ id, pub }], unmanagers: [{ id }] }. */
export async function changeTrust(call, ring, signer, t, { add = [], left = [], managers = [], unmanagers = [] }) {
  const people = new Map([...t.people].map(([id, p]) => [id, [id, p.pub, p.left, p.old]])); const now = new Date().toISOString(); const boss = new Map(t.managers);
  for (const { id } of [...unmanagers, ...left]) if (id !== RECOVERY) boss.delete(id);
  for (const { id } of left) if (people.has(id)) { const p = people.get(id); people.set(id, [id, p[1], now, p[3]]); }
  for (const x of [...add, ...managers]) { const p = people.get(x.id); people.set(x.id, [x.id, x.pub, null, p ? [...new Set([...(p[3] || []), p[1]])].filter((k) => k !== x.pub).slice(-20) : []]); if (boss.has(x.id) || managers.includes(x)) boss.set(x.id, x.pub); }
  const moved = !same([...boss].map(String), [...t.managers].map(String)); const chain = moved ? [await record(signer, "managers", body(ring, "managers", t.n + 1, t.last, [...boss]))] : [];
  await call("trust.put", { expect: { n: t.n, pn: t.pn }, chain, people: await record(signer, "people", body(ring, "people", t.pn + 1, t.n + chain.length, [...people.values()])) });
}

/** After recovering with the company file: the recovery key itself signs this person back in as a manager with their new key. */
export async function recoverTrust(call, ring, status, recoveryIdentity, signer, known) {
  const s = await call("trust.get"); if (!s.chain?.length) return null; const t = await verifyTrust(ring, s, known);
  const rec = await openSigner(recoveryIdentity, ring.vaultId, s.recovery); const me = [{ id: status.memberId, pub: signer.pub }];
  await changeTrust(call, ring, rec, t, { add: me, managers: me }); return call("trust.get");
}

/** A new company key makes the old marks useless, so they are made again for every key that was in order. */
export async function retag(ring, next, s) {
  const signers = []; for (const x of s.signers || []) if (x.pub && (await checkTag(ring, signTag(x.memberId), x.pub, x.tag))) signers.push({ memberId: x.memberId, tag: await tagPub(next, signTag(x.memberId), x.pub) });
  const root = s.chain?.[0]?.by; return { signers, ...(root && (await checkTag(ring, "root", root, s.rootTag)) ? { rootTag: await tagPub(next, "root", root) } : {}) };
}

/* ---------- signed saves ---------- */
const saveText = (ring, repoId, m) => `${ring.vaultId}|${repoId}|${JSON.stringify(m)}`;
/** Adds who saved it, when, and the signature. The rest of the record stays as it was, so older apps can still read it. */
export async function signSave(ring, repoId, manifest, me) { const m = { ...manifest, by: me.id, key: me.signer.pub, at: new Date().toISOString() }; return { ...m, sig: await signText(me.signer, "save", saveText(ring, repoId, m)) }; }
/** { state, by, at }: "signed"; "unsigned" (an older app); "unknown" (a key no manager has confirmed for this person yet, so it
 *  proves nothing). A signature that is wrong, or somebody else's key under this name, stops everything. */
export async function checkSave(ring, repoId, manifest, trust) {
  const { sig, ...m } = manifest; if (!sig) return { state: "unsigned" }; const who = trust?.people.get(m.by); const mine = who && [who.pub, ...who.old].includes(m.key); const other = !mine && trust && [...trust.people].some(([id, p]) => id !== m.by && [p.pub, ...p.old].includes(m.key));
  if (!mine && !other) return { state: "unknown", by: m.by, at: m.at };
  if (other || !(await checkText(m.key, "save", saveText(ring, repoId, m), sig))) throw new PrivateError("The newest version claims to be from someone who didn't sign it. Nothing was opened. Contact your admin.", "BAD_SIGNATURE");
  return { state: "signed", by: m.by, at: m.at, left: !!who.left };
}
/** A short code for one exact version. Two people who read the same code to each other have the same version. */
export async function checkCode(repoId, gen, hash) { const h = await sha256Hex(`check|${repoId}|${gen}|${hash}`); const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return Array.from({ length: 16 }, (_, i) => abc[parseInt(h.slice(i * 2, i * 2 + 2), 16) % 32] + (i % 4 === 3 && i < 15 ? "-" : "")).join(""); }

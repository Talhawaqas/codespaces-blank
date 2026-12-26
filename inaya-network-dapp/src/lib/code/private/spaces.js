// src/lib/code/private/spaces.js -- Inaya Code on the dApp: for one person or a small team, without a company account.
//
// The same private service (server.js) over different records. A "space" is a person's or team's own place:
//   _meta { kind: "codeSpace", name, createdAt, members: [{ _id, who, role, status, addedAt }], code: { vault, plan, pack, orders } }
//   api_keys                access codes for the app, exactly like the Business ones (orgId = the space)
//   magic_links, sessions   rows whose tokenHash starts with "code:", so a Business OS login can never match them, nor the
//                           other way round. An Inaya Code email link opens Inaya Code and nothing else.
// No new MongoDB collections, and nothing here is an `orgs` record, so spaces never show up in company lists or licences.
//
// `who` is "email:<address>" or "wallet:<0x address>". Files go to IPFS, encrypted (store.js, ipfsStoreConfig).
import { createHash, randomBytes } from "node:crypto";
import { Refused } from "./server.js";
import { reviewsOn } from "./collab.js";
import { DEVELOPERS, developersOf, MAX_EXTRA } from "./levels.js";
import { runnersOn } from "./runServer.js";
import { walletMessage } from "./walletMessage.js";

export const spacesOn = () => process.env.NEXT_PUBLIC_INAYA_CODE_DAPP === "on";
export const FREE_BYTES = 1024 ** 3; export const SESSION_COOKIE = "inaya_code_session"; export const LINK_COOKIE = "inaya_code_link";
export const SESSION_DAYS = 14; const LINK_MINUTES = 20; const MAX_MEMBERS = DEVELOPERS; const MAX_FREE_SPACES = () => Number(process.env.INAYA_CODE_FREE_SPACES) || 200;
const no = (status, message, code) => { throw new Refused(status, message, code); };
const hash = (t) => `code:${createHash("sha256").update(String(t)).digest("hex")}`;
const secret = () => randomBytes(32).toString("base64url");
export const labelOf = (who) => String(who).replace(/^(email|wallet):/, "");
export function cleanWho(v) {
  const s = String(v || "").trim().toLowerCase();
  if (/^0x[0-9a-f]{40}$/.test(s)) return `wallet:${s}`; if (s.length <= 200 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z0-9-]{2,}$/.test(s)) return `email:${s}`;
  return no(400, "Enter an email address, or a wallet address that starts with 0x.");
}

async function cols() { const { getOrgCollections, toObjectId } = await import("../../orgs.js"); const { db, magicLinks, sessions, apiKeys } = await getOrgCollections(); return { meta: db.collection("_meta"), activity: db.collection("rate_limit_hits"), magicLinks, sessions, apiKeys, toObjectId }; }
const only = (meta) => ({ findOne: (q, o) => meta.findOne({ ...q, kind: "codeSpace" }, o), find: (q, o) => meta.find({ ...q, kind: "codeSpace" }, o), updateOne: (q, u) => meta.updateOne({ ...q, kind: "codeSpace" }, u) });
export const spaceBook = async () => only((await cols()).meta);

/** What server.js needs, pointed at spaces. Members live inside the space, and look to the service like company members. */
export async function spaceDeps(given) {
  const c = given || (await cols()); const spaces = only(c.meta); const { store, sales } = given || {};
  const asMember = (s, m) => ({ _id: m._id, orgId: s._id, email: labelOf(m.who), role: m.role, status: m.status });
  const members = async (q) => { const s = await spaces.findOne({ _id: q.orgId }, { projection: { members: 1 } }); return (s?.members || []).map((m) => asMember(s, m)).filter((m) => (!q.status || m.status === q.status) && (!q._id || String(m._id) === String(q._id))); };
  return {
    orgs: spaces, items: c.meta, packs: reviewsOn() ? ["team", ...(runnersOn() ? ["devops"] : [])] : null, tell: given ? given.tell : (x) => import("./tell.js").then((m) => m.tellSpace(x)), apiKeys: c.apiKeys, toObjectId: c.toObjectId, freeLimit: FREE_BYTES, now: given?.now || (() => new Date()),
    orgMembers: { findOne: async (q) => (await members(q))[0] || null, find: (q) => { const cur = { limit: () => cur, toArray: () => members(q) }; return cur; } },
    store: store !== undefined ? store : await import("./store.js").then((m) => m.openStore(m.ipfsStoreConfig())), sales: sales !== undefined ? sales : (await import("./sales.js")).sales("dapp"), log: given?.log || (async () => {}), // the dApp keeps no activity log about people
    /** Anyone can sign up, so what one space may start uploading in a day is capped at three times its storage. */
    async meter({ orgId, bytes, limit }) {
      const since = new Date(+new Date() - 86400_000); const key = `code:${orgId}`; const [t] = await c.activity.aggregate([{ $match: { action: "code-upload", key, createdAt: { $gte: since } } }, { $group: { _id: null, bytes: { $sum: "$bytes" }, n: { $sum: 1 } } }]).toArray();
      if ((t?.bytes || 0) + bytes > limit * 3 || (t?.n || 0) >= 5000) no(429, "That's a lot of uploads in one day. Try again tomorrow, or write to contact@inayanetwork.com.", "TOO_MANY_UPLOADS");
      await c.activity.insertOne({ action: "code-upload", key, bytes, createdAt: new Date() });
    },
  };
}

/* ---------- signing in ---------- */
/** Makes a single-use email link. The caller sends it. */
export async function newLink(email, c) { c ||= await cols(); const who = cleanWho(email); if (!who.startsWith("email:")) no(400, "Enter an email address."); const token = secret(); await c.magicLinks.insertOne({ tokenHash: hash(token), purpose: "inaya_code", who, usedAt: null, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + LINK_MINUTES * 60_000) }); return token; }
async function newSession(who, c) { const token = secret(); await c.sessions.insertOne({ tokenHash: hash(token), purpose: "inaya_code", who, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + SESSION_DAYS * 86400_000) }); return { who, token }; }
export async function useLink(token, c) {
  c ||= await cols(); const r = /^[\w-]{43}$/.test(String(token || "")) && (await c.magicLinks.findOneAndUpdate({ tokenHash: hash(token), purpose: "inaya_code", usedAt: null, expiresAt: { $gt: new Date() } }, { $set: { usedAt: new Date().toISOString() } })); const row = r?.value ?? r;
  if (!row?.who) no(400, "This link was already used or has expired. Ask for a new one.", "LINK_GONE"); return newSession(row.who, c);
}
export async function walletLogin({ address, issuedAt, signature }, site, c) {
  c ||= await cols(); const { ethers } = await import("ethers"); const at = Number(issuedAt); if (!ethers.isAddress(address) || !Number.isSafeInteger(at) || typeof signature !== "string" || signature.length > 400) no(400, "The wallet's answer is not valid. Try again.");
  if (Math.abs(Date.now() - at) > 10 * 60_000) no(400, "That signature is too old. Check the clock on this device and try again.");
  let by = ""; try { by = ethers.verifyMessage(walletMessage(address, at, site), signature); } catch { /* handled below */ }
  if (by.toLowerCase() !== String(address).toLowerCase()) no(401, "The signature doesn't belong to this wallet."); return newSession(cleanWho(address), c);
}
/** The whole row, for a ticket to Inaya Code's own address (enter.js). */
export async function sessionRow(token, c) { if (!/^[\w-]{43}$/.test(String(token || ""))) return null; c ||= await cols(); return c.sessions.findOne({ tokenHash: hash(token), purpose: "inaya_code", expiresAt: { $gt: new Date() } }); }
export async function sessionOf(token, c) { if (!/^[\w-]{43}$/.test(String(token || ""))) return null; c ||= await cols(); return (await c.sessions.findOne({ tokenHash: hash(token), purpose: "inaya_code", expiresAt: { $gt: new Date() } }))?.who || null; }
export async function signOut(token, c) { c ||= await cols(); await c.sessions.deleteOne({ tokenHash: hash(token), purpose: "inaya_code" }); }

/* ---------- spaces and people ---------- */
const active = (who) => ({ members: { $elemMatch: { who, status: "active" } } });
export async function listSpaces(who, c) { c ||= await cols(); const l = await only(c.meta).find(active(who), { projection: { name: 1, members: 1 } }).limit(50).toArray(); return l.map((s) => ({ id: String(s._id), name: s.name, role: s.members.find((m) => m.who === who && m.status === "active").role })); }
export async function createSpace(who, name, c) {
  c ||= await cols(); const clean = String(name || "").replace(/[^\p{L}\p{N} ._&'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 60) || no(400, "Give it a name.");
  if (await c.meta.countDocuments({ kind: "codeSpace", owner: who })) no(409, "You already have your own space.", "HAS_SPACE");
  if ((await c.meta.countDocuments({ kind: "codeSpace", "code.plan": { $exists: false }, "code.pack": { $exists: false }, "code.aiPack": { $exists: false } })) >= MAX_FREE_SPACES()) no(503, "All free places are taken right now. Write to contact@inayanetwork.com and we'll tell you when there is room.", "FREE_FULL");
  // The _id comes from the owner, so two clicks at the same moment can't make two spaces.
  const _id = c.toObjectId(createHash("sha256").update(`code-space|${who}`).digest("hex").slice(0, 24)); const at = new Date().toISOString();
  try { await c.meta.insertOne({ _id, kind: "codeSpace", name: clean, owner: who, createdAt: at, members: [{ _id: c.toObjectId(randomBytes(12).toString("hex")), who, role: "owner", status: "active", addedAt: at }] }); } catch (e) { if (e.code === 11000) no(409, "You already have your own space.", "HAS_SPACE"); throw e; }
  return { id: String(_id), name: clean };
}
/** { orgId, membership, email } for server.js, or a refusal that doesn't say whether the space exists. */
export async function enter(who, spaceId, c) {
  c ||= await cols(); let _id; try { _id = c.toObjectId(String(spaceId || "")); } catch { no(404, "Space not found."); }
  const s = _id && (await only(c.meta).findOne({ _id, ...active(who) }, { projection: { members: 1, kind: 1, "code.pack": 1 } })); if (!s) no(404, "Space not found."); const m = s.members.find((x) => x.who === who && x.status === "active");
  return { orgId: String(s._id), email: labelOf(who), membership: { _id: m._id, orgId: s._id, email: labelOf(who), role: m.role, status: "active" }, members: s.members, room: Math.max(MAX_MEMBERS, developersOf(s) || 0) };
}
export async function addPerson(auth, input, c) {
  c ||= await cols(); if (auth.membership.role !== "owner") no(403, "Only the owner can do this."); const who = cleanWho(input); const _id = c.toObjectId(auth.orgId); const here = auth.members.filter((m) => m.status === "active");
  if (here.some((m) => m.who === who)) no(409, "This person is already here."); if (here.length >= auth.room) no(409, auth.room >= MAX_MEMBERS + MAX_EXTRA ? `A space can have up to ${auth.room} people. Write to contact@inayanetwork.com for a bigger team.` : `This space can have up to ${auth.room} people. For more, add extra developers to Inaya Code Team or DevOps, under Your package.`, "SPACE_FULL");
  const r = await only(c.meta).updateOne({ _id, members: { $not: { $elemMatch: { who, status: "active" } } }, [`members.${auth.members.length + Math.max(1, auth.room - here.length) - 1}`]: { $exists: false } }, { $push: { members: { _id: c.toObjectId(randomBytes(12).toString("hex")), who, role: "member", status: "active", addedAt: new Date().toISOString() } } });
  if (!r.matchedCount) no(409, "This person is already here."); return { added: labelOf(who) };
}
/** Ends a person's access at once, access codes included. The owner is then asked to change the team key. */
export async function removePerson(auth, memberId, c) {
  c ||= await cols(); if (auth.membership.role !== "owner") no(403, "Only the owner can do this."); if (String(memberId) === String(auth.membership._id)) no(400, "You can't remove yourself."); const m = auth.members.find((x) => String(x._id) === String(memberId) && x.status === "active") || no(404, "Person not found."); const _id = c.toObjectId(auth.orgId);
  await only(c.meta).updateOne({ _id, "members._id": m._id }, { $set: { "members.$.status": "removed", "members.$.who": `removed:${randomBytes(6).toString("hex")}` } }); await c.apiKeys.updateMany({ orgId: _id, kind: "code", private: true, memberId: String(m._id), revokedAt: null }, { $set: { revokedAt: new Date().toISOString(), revokedReason: "person removed" } });
  return { removed: true };
}
/** The shared service speaks of a company; here it is a team. */
export const forTeam = (t) => t.replace(/\bcompany's\b/g, "team's").replace(/\bcompany\b/g, "team").replace(/\bCompany\b/g, "Team").replace(/the owner or an admin|(your|an) admin/g, "the owner");

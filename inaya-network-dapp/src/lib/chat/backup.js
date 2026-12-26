// src/lib/chat/backup.js
//
// Chat backup: a person's own readable history, encrypted on their device with a key that only their passphrase opens, so a new browser or laptop can
// get it back. The server holds: the wrapped key (in chat_preferences) and opaque chunks (in chat_blob_parts, so deleting a conversation removes them).
// A chunk is one person's copy of 50 message numbers of one conversation. Every write names the revision it builds on, so two devices can't undo each other.

import { createHash } from "node:crypto";
import { Binary } from "mongodb";
import { slidingWindowCheck } from "../rateLimit.js";
import { chatDb, fail, isId, nowIso, normEmail } from "./common.js";
import { assertAccess, getChatSettings } from "./conversations.js";

export const BACKUP_MAX_BYTES = 20 * 1024 * 1024; // per person; compressed text, so well over 100,000 messages
const CHUNK_MAX = 3 * 1024 * 1024; const PAGE_BYTES = 2.5 * 1024 * 1024; const MAX_INDEX = 1_000_000;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/; const b64ok = (s, max) => typeof s === "string" && s.length > 0 && s.length <= max && B64.test(s);
const keyIdOk = (s) => typeof s === "string" && /^[0-9a-f]{24}$/.test(s);
const blobOf = (orgId, email, conversationId) => `bk:${createHash("sha256").update(`${orgId}|${normEmail(email)}|${conversationId}`).digest("hex").slice(0, 40)}`;

async function open(orgId, email) {
  const c = await chatDb(); const who = { orgId: String(orgId), email: normEmail(email) };
  const row = await c.prefs.findOne(who, { projection: { backup: 1 } });
  return { ...c, who, blobs: c.db.collection("chat_blob_parts"), backup: row?.backup || null };
}
async function myBlobs(c) {
  const mine = await c.participants.find({ email: c.who.email }).project({ conversationId: 1 }).toArray();
  return new Map(mine.map((p) => [blobOf(c.who.orgId, c.who.email, p.conversationId), p.conversationId]));
}

export async function getBackup({ orgId, email }) {
  const c = await open(orgId, email); const allowed = (await getChatSettings(orgId)).allowBackup;
  if (!c.backup) return { allowed, vault: null, chunks: [] };
  const ids = await myBlobs(c); const { keyId, kdf, wrapped, createdAt, savedAt = null } = c.backup;
  const rows = ids.size ? await c.blobs.find({ blobId: { $in: [...ids.keys()] }, keyId }).project({ blobId: 1, index: 1, rev: 1 }).toArray() : [];
  return { allowed, vault: { keyId, kdf, wrapped, createdAt, savedAt }, chunks: rows.map((r) => ({ conversationId: ids.get(r.blobId), index: r.index, rev: r.rev })) };
}

/** First set-up, a new passphrase for the same key, or (replace) a new key after a forgotten passphrase, which erases what the old key protected. */
export async function setBackup({ orgId, email, vault, replace = false }) {
  const v = vault || {}; const iter = v.kdf?.iter;
  if (!keyIdOk(v.keyId) || !b64ok(v.kdf?.salt, 64) || !Number.isInteger(iter) || iter < 100_000 || iter > 5_000_000 || !b64ok(v.wrapped?.iv, 32) || !b64ok(v.wrapped?.ct, 128)) fail(400, "Malformed backup key.", "BAD_ENCODING");
  if (!(await getChatSettings(orgId)).allowBackup) fail(403, "Chat backups are turned off by your organization.", "POLICY");
  const rl = await slidingWindowCheck({ action: "chat:backup-key", key: `${orgId}:${normEmail(email)}`, max: 20, windowMs: 3600_000 }); if (!rl.allowed) fail(429, "Too many changes. Try again later.", "RATE_LIMITED");
  const c = await open(orgId, email); const same = c.backup?.keyId === v.keyId;
  if (c.backup && !same && !replace) fail(409, "A chat backup already exists. Open it with its passphrase.", "BACKUP_EXISTS");
  const next = { keyId: v.keyId, kdf: { salt: v.kdf.salt, iter }, wrapped: { iv: v.wrapped.iv, ct: v.wrapped.ct }, createdAt: same ? c.backup.createdAt : nowIso(), savedAt: same ? c.backup.savedAt || null : null, bytes: same ? c.backup.bytes || 0 : 0 };
  await c.prefs.updateOne(c.who, { $setOnInsert: c.who }, { upsert: true });
  // Only over what we just looked at: two devices setting up at the same moment must not end with two keys.
  const r = await c.prefs.updateOne({ ...c.who, "backup.keyId": c.backup ? c.backup.keyId : { $exists: false } }, { $set: { backup: next } });
  if (!r.matchedCount) fail(409, "The backup was just changed on another device. Try again.", "BACKUP_EXISTS");
  if (c.backup && !same) await c.blobs.deleteMany({ blobId: { $in: [...(await myBlobs(c)).keys()] } });
  return { ok: true };
}

export async function removeBackup({ orgId, email }) {
  const c = await open(orgId, email); await c.prefs.updateOne(c.who, { $unset: { backup: "" } });
  const r = await c.blobs.deleteMany({ blobId: { $in: [...(await myBlobs(c)).keys()] } }); return { removed: r.deletedCount };
}

/** A person who left, was removed, or deleted the conversation for themselves keeps no copy of it on the server. */
export async function dropConversationBackup({ email, conversationId }) {
  const { db } = await chatDb(); await db.collection("chat_blob_parts").deleteMany({ conversationId, backupOf: normEmail(email) });
}

export async function putChunk({ orgId, email, conversationId, index, baseRev, keyId, data }) {
  await assertAccess({ orgId, email, conversationId, statuses: ["active"] });
  if (!Number.isInteger(index) || index < 0 || index > MAX_INDEX || !Number.isInteger(baseRev) || baseRev < 0) fail(400, "Invalid chunk.");
  if (!b64ok(data, Math.ceil(CHUNK_MAX / 3) * 4)) fail(413, "Malformed or oversized chunk.", "TOO_LARGE");
  const c = await open(orgId, email);
  if (!c.backup || c.backup.keyId !== keyId) fail(409, "The backup key changed on another device.", "BACKUP_KEY");
  if (!(await getChatSettings(orgId)).allowBackup) fail(403, "Chat backups are turned off by your organization.", "POLICY");
  const rl = await slidingWindowCheck({ action: "chat:backup", key: `${orgId}:${c.who.email}`, max: 3000, windowMs: 3600_000 }); if (!rl.allowed) fail(429, "Too many backup writes. It continues later.", "RATE_LIMITED");
  const bytes = Buffer.from(data, "base64"); const blobId = blobOf(c.who.orgId, email, conversationId);
  const old = await c.blobs.findOne({ blobId, index }, { projection: { rev: 1, keyId: 1, size: 1 } }); const rev = old?.keyId === keyId ? old.rev : 0;
  if (rev !== baseRev) fail(409, "Another device saved this part first.", "STALE_REV");
  const grow = bytes.length - (old?.size || 0);
  if (grow > 0 && (c.backup.bytes || 0) + grow > BACKUP_MAX_BYTES) fail(413, "Your chat backup is full.", "BACKUP_FULL");
  const row = { conversationId, backupOf: c.who.email, keyId, rev: rev + 1, size: bytes.length, data: new Binary(bytes), createdAt: new Date() };
  if (old) { const r = await c.blobs.updateOne({ _id: old._id, rev: old.rev, keyId: old.keyId }, { $set: row }); if (!r.matchedCount) fail(409, "Another device saved this part first.", "STALE_REV"); }
  else { try { await c.blobs.insertOne({ blobId, index, ...row }); } catch (e) { if (e?.code === 11000) fail(409, "Another device saved this part first.", "STALE_REV"); throw e; } }
  await c.prefs.updateOne({ ...c.who, "backup.keyId": keyId }, { $inc: { "backup.bytes": grow }, $set: { "backup.savedAt": nowIso() } });
  return { rev: rev + 1 };
}

/** The person's own chunks of one conversation from `from` on, and which messages were deleted since, so a deleted message never comes back from a backup. */
export async function readChunks({ orgId, email, conversationId, from = 0 }) {
  await assertAccess({ orgId, email, conversationId, statuses: ["active"] });
  if (!isId(conversationId)) fail(404, "Conversation not found.");
  const c = await open(orgId, email); const start = Math.max(0, parseInt(from, 10) || 0); if (!c.backup) return { chunks: [], next: null, deleted: [] };
  const chunks = []; let size = 0; let next = null;
  for await (const r of c.blobs.find({ blobId: blobOf(c.who.orgId, email, conversationId), keyId: c.backup.keyId, index: { $gte: start } }).sort({ index: 1 })) {
    if (chunks.length && size + r.size > PAGE_BYTES) { next = r.index; break; }
    chunks.push({ index: r.index, rev: r.rev, data: Buffer.from(r.data.buffer).toString("base64") }); size += r.size;
  }
  const gone = start ? [] : await c.messages.find({ conversationId, sub: "msg", purged: true }).project({ _id: 1 }).limit(20000).toArray();
  return { chunks, next, deleted: gone.map((m) => String(m._id)) };
}

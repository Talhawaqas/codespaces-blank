// src/lib/chat/client/backup.js
//
// Chat backup on the device. A random key encrypts the person's own readable history; their passphrase wraps that key (PBKDF2-SHA256, 310k). The passphrase
// and the key never leave the device readable, so we can't open a backup or reset it. Each chunk is bound to its person, conversation and place, so the
// server can't pass one off as another. Backed-up messages give up MLS forward secrecy (whoever has the passphrase can read them): it is the person's choice.

import { PBKDF2_ITERATIONS } from "../../filerequests/clientCrypto.js";
import { bytesToHex, fromB64, toB64 } from "./mls.js";

const te = new TextEncoder(); const td = new TextDecoder(); const PER_CHUNK = 50; const EVERY_MS = 60_000;
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n)); const aes = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
export class BackupError extends Error { constructor(message, code) { super(message); this.code = code; } }

async function passKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", te.encode(String(passphrase)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
async function seal(key, bytes, aad) { const iv = rnd(12); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(aad) }, key, bytes)); return { iv, ct }; }
const unseal = async (key, iv, ct, aad) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: te.encode(aad) }, key, ct));
async function wrap(passphrase, raw, keyId, who) {
  if (String(passphrase || "").length < 10) throw new BackupError("Use a passphrase of at least 10 characters.", "WEAK_PASSPHRASE");
  const salt = rnd(16); const w = await seal(await passKey(passphrase, salt, PBKDF2_ITERATIONS), raw, `inaya-chat-backup-key|${who}|${keyId}`);
  return { keyId, kdf: { salt: toB64(salt), iter: PBKDF2_ITERATIONS }, wrapped: { iv: toB64(w.iv), ct: toB64(w.ct) } };
}

// What is kept of a message, in one fixed order, so the same message gives the same bytes on every device.
const slim = (m) => ({ seq: m.seq, serverId: m.serverId, at: m.at, from: m.from, text: m.deleted ? "" : m.text, attachments: m.deleted ? [] : m.attachments || [], clientMsgId: m.clientMsgId || null, ...(m.editedAt ? { editedAt: m.editedAt } : {}), ...(m.deleted ? { deleted: true } : {}), ...(m.embedDisabled ? { embedDisabled: true } : {}) });
function mergeOne(a, b) {
  const [x, y] = (a.editedAt || "") >= (b.editedAt || "") ? [a, b] : [b, a]; const out = { ...y, ...x, at: a.at < b.at ? a.at : b.at };
  if (a.deleted || b.deleted) return { ...out, deleted: true, text: "", attachments: [] };
  return out;
}
/** Joins two lists of the same conversation: nothing is lost, a deletion always wins, and of two edits the later one counts. */
export function mergeMessages(mine, theirs, gone = new Set()) {
  const by = new Map(mine.map((m) => [m.serverId, m]));
  for (const m of theirs) by.set(m.serverId, by.has(m.serverId) ? mergeOne(by.get(m.serverId), m) : m);
  return [...by.values()].map((m) => (gone.has(m.serverId) && !m.deleted ? { ...m, deleted: true, text: "", attachments: [] } : m)).sort((a, b) => a.seq - b.seq);
}

export class ChatBackup {
  constructor(client) { this.c = client; this.dirty = new Set(); this.key = null; this.keyId = null; this.started = false; this.last = 0; this.busy = null; this.problem = null; }
  get who() { return `${this.c.orgId}|${this.c.email}`; }
  get on() { return !!this.key; }
  async load() { const k = await this.c.store.get("backup"); if (k) { this.key = await aes(fromB64(k.key)); this.keyId = k.keyId; } }
  async _keep(raw, keyId) { await this.c.store.set("backup", { keyId, key: toB64(raw) }); this.key = await aes(raw); this.keyId = keyId; this.started = false; this.problem = null; }
  /** Forget the key on this device (history erased here, or another device started a new backup). The backup itself stays. */
  async lock() { this.key = null; this.keyId = null; this.started = false; await this.c.store.delete("backup"); for (const k of await this.c.store.keys("bk:")) await this.c.store.delete(k); }

  /** off: none yet. locked: there is one, this device needs the passphrase. on: this device saves to it. */
  async status() {
    const s = await this.c.api.backupGet(); this.vault = s.vault;
    if (this.key && s.vault?.keyId !== this.keyId) await this.lock();
    return { state: !s.vault ? "off" : this.key ? "on" : "locked", allowed: s.allowed, savedAt: s.vault?.savedAt || null, problem: this.problem, chunks: s.chunks };
  }
  async create(passphrase, { replace = false } = {}) {
    const raw = rnd(32); const keyId = bytesToHex(rnd(12)); await this.c.api.backupSet({ vault: await wrap(passphrase, raw, keyId, this.who), replace });
    await this.lock(); await this._keep(raw, keyId); raw.fill(0); return this.save();
  }
  async unlock(passphrase) {
    const { vault } = await this.c.api.backupGet(); if (!vault) throw new BackupError("There is no chat backup yet.", "NO_BACKUP");
    let raw; try { raw = await unseal(await passKey(passphrase, fromB64(vault.kdf.salt), vault.kdf.iter), fromB64(vault.wrapped.iv), fromB64(vault.wrapped.ct), `inaya-chat-backup-key|${this.who}|${vault.keyId}`); }
    catch { throw new BackupError("That passphrase doesn't open this backup.", "BAD_PASSPHRASE"); }
    await this._keep(raw, vault.keyId); raw.fill(0); return this.restore();
  }
  async changePassphrase(passphrase) { const k = await this.c.store.get("backup"); if (!k) throw new BackupError("Open the backup on this device first.", "LOCKED"); await this.c.api.backupSet({ vault: await wrap(passphrase, fromB64(k.key), k.keyId, this.who) }); }
  async remove() { await this.c.api.backupRemove(); await this.lock(); }

  _aad(conv, index) { return `inaya-chat-backup|${this.who}|${this.keyId}|${conv}|${index}`; }
  async _pack(conv, index, obj) { const { iv, ct } = await seal(this.key, await pipe(te.encode(JSON.stringify(obj)), new CompressionStream("gzip")), this._aad(conv, index)); const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return toB64(out); }
  async _unpack(conv, index, data) { const b = fromB64(data); return JSON.parse(td.decode(await pipe(await unseal(this.key, b.slice(0, 12), b.slice(12), this._aad(conv, index)), new DecompressionStream("gzip")))); }
  async _parts(conv) { // index 0 is the title, the rest are 50 message numbers each
    const parts = new Map(); const { title } = await this.c._meta(conv); if (title) parts.set(0, { v: 1, title });
    for (const m of await this.c.messages(conv)) { const i = 1 + Math.floor(m.seq / PER_CHUNK); if (!parts.has(i)) parts.set(i, { v: 1, msgs: [] }); parts.get(i).msgs.push(slim(m)); }
    return parts;
  }
  async _hash(obj) { return toB64(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(JSON.stringify(obj))))); }
  async _take(conv, index, rev, obj, gone) { // put one saved part into this device's history
    await this.c._withLock(conv, async () => {
      if (index === 0) { const meta = await this.c._meta(conv); if (!meta.title && obj.title) await this.c._saveMeta(conv, { ...meta, title: obj.title }); return; }
      const theirs = (Array.isArray(obj.msgs) ? obj.msgs : []).map((m) => ({ ...m, status: m.from === this.c.email ? "sent" : "received" }));
      await this.c._saveMsgs(conv, mergeMessages(await this.c._msgs(conv), theirs, gone));
    });
    const known = (await this.c.store.get(`bk:${conv}`)) || {}; known[index] = { rev, hash: await this._hash(obj) }; await this.c.store.set(`bk:${conv}`, known);
  }
  async _fetch(conv, only = null) {
    let from = only ?? 0; let n = 0; let gone = new Set();
    while (from !== null) {
      const page = await this.c.api.backupRead({ conversationId: conv, from }); if (page.deleted.length) gone = new Set(page.deleted);
      for (const p of page.chunks) { if (only !== null && p.index !== only) return n; 
        let obj; try { obj = await this._unpack(conv, p.index, p.data); }
        catch (e) { if (only === null) throw e; const known = (await this.c.store.get(`bk:${conv}`)) || {}; known[p.index] = { rev: p.rev, hash: null }; await this.c.store.set(`bk:${conv}`, known); n++; continue; } // damaged there, whole here: our copy replaces it
        await this._take(conv, p.index, p.rev, obj, gone); n++;
      }
      from = only === null ? page.next : null;
    }
    return n;
  }
  /** Brings saved history that this device doesn't have yet. One damaged or unreachable conversation doesn't stop the others. */
  async restore() {
    const s = await this.c.api.backupGet(); if (!s.vault || s.vault.keyId !== this.keyId) { await this.lock(); throw new BackupError("The backup changed on another device.", "BACKUP_KEY"); }
    const need = new Set(); const known = new Map();
    for (const p of s.chunks) { if (!known.has(p.conversationId)) known.set(p.conversationId, (await this.c.store.get(`bk:${p.conversationId}`)) || {}); if (known.get(p.conversationId)[p.index]?.rev !== p.rev) need.add(p.conversationId); }
    let conversations = 0; let failed = 0; for (const conv of need) { try { if (await this._fetch(conv)) conversations++; } catch { failed++; } }
    return { conversations, failed };
  }
  mark(conv) { this.dirty.add(conv); }
  /** Saves what changed. Runs at most once a minute unless forced; a part another device saved first is fetched, joined and saved again. */
  async tick({ force = false } = {}) { if (!this.key || (this.started && !this.dirty.size) || (!force && this.started && Date.now() - this.last < EVERY_MS)) return null; return this.save(); }
  save() { this.busy ||= this._save().finally(() => { this.busy = null; }); return this.busy; }
  async _save() {
    if (!this.key) return { saved: 0 }; this.last = Date.now(); let saved = 0;
    try {
      if (!this.started) { await this.restore(); for (const k of await this.c.store.keys("msgs:")) this.dirty.add(k.slice(5)); this.started = true; }
      for (const conv of [...this.dirty]) {
        this.dirty.delete(conv);
        try { saved += await this._saveConv(conv); }
        catch (e) { if (e.status === 403 && e.code !== "POLICY") continue; if (e.status === 404) continue; this.dirty.add(conv); throw e; } // no longer in that conversation: nothing to keep
      }
      this.problem = null;
    } catch (e) { if (e.code === "BACKUP_KEY") await this.lock(); this.problem = e.code || "OFFLINE"; if (!["BACKUP_KEY", "BACKUP_FULL", "POLICY", "RATE_LIMITED"].includes(e.code) && e.status && e.status < 500) throw e; }
    return { saved };
  }
  async _saveConv(conv) {
    let saved = 0; let parts = await this._parts(conv);
    for (const index of [...parts.keys()]) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const obj = parts.get(index); if (!obj) break; const hash = await this._hash(obj);
        const known = (await this.c.store.get(`bk:${conv}`)) || {}; if (known[index]?.hash === hash) break;
        try {
          const { rev } = await this.c.api.backupPut({ conversationId: conv, index, baseRev: known[index]?.rev || 0, keyId: this.keyId, data: await this._pack(conv, index, obj) });
          const now = (await this.c.store.get(`bk:${conv}`)) || {}; now[index] = { rev, hash }; await this.c.store.set(`bk:${conv}`, now); saved++; break;
        } catch (e) { if (e.code !== "STALE_REV") throw e; if (!(await this._fetch(conv, index))) { delete known[index]; await this.c.store.set(`bk:${conv}`, known); } parts = await this._parts(conv); }
      }
    }
    return saved;
  }
}

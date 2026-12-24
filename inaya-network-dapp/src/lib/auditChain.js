// src/lib/auditChain.js
//
// Phase 2 — Cryptographic Audit Trail. A hash-chained, tamper-evident
// overlay on top of the existing plain-insert logs (org-activity-log.js,
// activity-log.js, security.js's event recording) — those functions keep
// writing the same human-readable event they always have; this module
// additionally appends a linked, verifiable entry so a direct database
// edit to any of them can be detected after the fact.
//
// entryHash = sha256(prevHash + canonicalJSON(eventFields)) — each entry
// commits to the entire chain before it, not just its own content, so
// altering or deleting any past entry breaks every hash after it.
//
// CONCURRENCY: one org's chain is a strictly sequential structure (entry N
// must know entry N-1's real, committed hash), so this can't be made
// race-safe with a single atomic $inc the way a maxUses counter can —
// appendAuditEntry instead does an optimistic compare-and-swap on
// audit_chain_heads (claim only succeeds if the head hasn't moved since it
// was read) and retries on conflict. Under real contention this means a
// few wasted reads, never a corrupted chain: a conflicting write always
// fails closed rather than silently overwriting.

import { createHash, randomUUID } from "node:crypto";
import { getOrgCollections, toObjectId } from "./orgs.js";

const GENESIS_HASH = "0".repeat(64);
const MAX_APPEND_ATTEMPTS = 40;

function canonicalize(fields) {
  // Stable key order so the same logical event always hashes the same way
  // regardless of property insertion order.
  return JSON.stringify(fields, Object.keys(fields).sort());
}

function computeEntryHash(prevHash, canonicalFields) {
  return createHash("sha256").update(prevHash + canonicalFields).digest("hex");
}

/** Appends one entry to orgId's audit chain. Returns the inserted entry.
 *  Callers pass the same shape of fields they'd hand to logOrgActivity/
 *  logDocumentActivity — this doesn't replace those calls, it runs
 *  alongside them (see the wiring in org-activity-log.js/activity-log.js). */
export async function appendAuditEntry({ orgId, recordType, recordId, actorEmail, action, previousState, newState, metadata }) {
  const [entry] = await appendAuditEntries({ orgId, events: [{ recordType, recordId, actorEmail, action, previousState, newState, metadata }] });
  return entry;
}

/** Appends many events in one go: they take consecutive places in the chain with a single claim, each linked to the one before. */
export async function appendAuditEntries({ orgId, events }) {
  if (!events.length) return [];
  const fields = events.map((e) => ({ recordType: e.recordType, recordId: e.recordId ? e.recordId.toString() : null, actorEmail: e.actorEmail || null, action: e.action, previousState: e.previousState ?? null, newState: e.newState ?? null, timestamp: new Date().toISOString(), metadata: e.metadata || {} }));
  // One writer per company on each server: whatever arrives while it is writing goes out together in its next step, so a busy
  // company's people don't compete with each other for the next place in the chain (25 Dec 2026: 300 people at once lost entries).
  const key = String(orgId);
  return new Promise((ok, no) => {
    const job = { fields, ok, no };
    if (waiting.has(key)) { waiting.get(key).push(job); return; }
    waiting.set(key, [job]); writeWaiting(key);
  });
}

const waiting = new Map(); // orgId -> jobs not yet written; present only while its writer runs
async function writeWaiting(key) {
  while (waiting.get(key).length) {
    const queue = waiting.get(key); const jobs = []; let n = 0;
    while (queue.length && (!jobs.length || n + queue[0].fields.length <= 1000)) { n += queue[0].fields.length; jobs.push(queue.shift()); }
    try { const entries = await claimAndWrite(key, jobs.flatMap((x) => x.fields)); let at = 0; for (const x of jobs) { x.ok(entries.slice(at, at + x.fields.length)); at += x.fields.length; } }
    catch (err) { for (const x of jobs) x.no(err); }
  }
  waiting.delete(key);
}

async function claimAndWrite(orgId, fields) {
  const { auditChainEntries, auditChainHeads } = await getOrgCollections(); const orgObjectId = toObjectId(orgId);
  const canonical = fields.map(canonicalize);
  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, Math.random() * Math.min(250, 5 * 2 ** attempt))); // other servers are writing for this company too: step aside for a moment
    const head = await auditChainHeads.findOne({ orgId: orgObjectId });
    let seq = head?.lastSeq || 0, prevHash = head?.lastHash || GENESIS_HASH;
    const entries = fields.map((f, i) => { const entryHash = computeEntryHash(prevHash, canonical[i]); const entry = { eventId: randomUUID(), orgId: orgObjectId, seq: ++seq, prevHash, entryHash, ...f }; prevHash = entryHash; return entry; });
    // Only advance the head if it still matches what was just read. First entry: only a head that has no lastSeq yet may be
    // claimed, so a second concurrent writer's upsert collides on the unique {orgId} index instead of re-claiming place 1.
    const filter = head ? { orgId: orgObjectId, lastSeq: head.lastSeq } : { orgId: orgObjectId, lastSeq: { $exists: false } };
    let claimed;
    try { claimed = await auditChainHeads.findOneAndUpdate(filter, { $set: { orgId: orgObjectId, lastSeq: seq, lastHash: prevHash } }, { upsert: !head, returnDocument: "after" }); }
    catch (err) { if (err?.code === 11000) continue; throw err; }
    if (!claimed || claimed.lastSeq !== seq || claimed.lastHash !== prevHash) continue;
    if (entries.length === 1) await auditChainEntries.insertOne(entries[0]); else await auditChainEntries.insertMany(entries);
    return entries;
  }
  throw new Error(`auditChain: failed to append ${fields.length} event(s) after ${MAX_APPEND_ATTEMPTS} attempts (org ${orgId} under heavy concurrent write load)`);
}

/** Walks orgId's whole chain and recomputes every hash. Returns
 *  { valid: true, count } or { valid: false, count, brokenAtSeq, reason }
 *  — a direct DB edit to any entry's stored fields, or a deleted/
 *  reordered entry, changes the recomputed hash and is caught here. */
const LONG = 20000; const REMEMBER_MS = 5 * 60000; const checked = new Map(); // orgId -> { at, seq, hash }: how far this server has just proved a long chain
export async function verifyChainIntegrity(orgId, { last = 0, quick = false } = {}) {
  const { auditChainEntries } = await getOrgCollections(); const org = toObjectId(orgId); const key = String(orgId);
  // `last`: check only the newest entries (a frequent background check); the entry before them is trusted as the starting point.
  // `quick`: for screens opened many times a day. A long chain proved from its first entry within the last five minutes is
  // continued from there, not started again. Everything that states a proof (exports, passports, the audit page) checks it all.
  let start = null; const known = quick && !last ? checked.get(key) : null;
  if (last) start = await auditChainEntries.findOne({ orgId: org }, { sort: { seq: -1 }, skip: last });
  else if (known && Date.now() - known.at < REMEMBER_MS) { const e = await auditChainEntries.findOne({ orgId: org, seq: known.seq }); if (e && e.entryHash === known.hash) start = e; }
  let expectedPrevHash = start ? start.entryHash : GENESIS_HASH; let expectedSeq = start ? start.seq + 1 : 1; const from = !last && start ? start.seq : 0; let count = 0;
  const bad = async (entry, reason) => { checked.delete(key); const q = { orgId: org, ...(last && start ? { seq: { $gt: start.seq } } : {}) }; return { valid: false, count: await auditChainEntries.countDocuments(q), brokenAtSeq: entry.seq, reason }; };
  for await (const entry of auditChainEntries.find({ orgId: org, ...(start ? { seq: { $gt: start.seq } } : {}) }).sort({ seq: 1 }).batchSize(5000)) {
    count += 1;
    if (entry.seq !== expectedSeq) return bad(entry, `expected seq ${expectedSeq}, found ${entry.seq} (a gap or reorder)`);
    if (entry.prevHash !== expectedPrevHash) return bad(entry, "prevHash does not match the prior entry's hash");
    const { _id, eventId, orgId: _o, seq: _s, prevHash: _p, entryHash, ...eventFields } = entry;
    if (computeEntryHash(expectedPrevHash, canonicalize(eventFields)) !== entryHash) return bad(entry, "entry content does not match its recorded hash — this entry was altered after being written");
    expectedPrevHash = entryHash;
    expectedSeq += 1;
  }
  if (!last && from + count > LONG) { if (checked.size > 500) checked.clear(); checked.set(key, { at: from ? known.at : Date.now(), seq: expectedSeq - 1, hash: expectedPrevHash }); }
  return { valid: true, count: from + count };
}

export async function listAuditChain(orgId, { limit = 200 } = {}) {
  const { auditChainEntries } = await getOrgCollections();
  return auditChainEntries.find({ orgId: toObjectId(orgId) }).sort({ seq: -1 }).limit(limit).toArray();
}

// src/lib/erx/store.js -- storage, settings and stop controls for Inaya Business OS actions (ERX SOW 2, 3, 4.1, 4.7).
//
// Everything is kept in the existing `calendar_records` collection under its own kinds (no new collections):
//   x_proposal  one immutable version of a proposed action, with its decision, command intent, receipt and outcome
//   x_policy    one immutable version of a delegation rule
//   x_settings  per company: the mode of every workflow, pauses, the stop switch
//   x_counter   per rule and business day: how much of the allowance is used
//   x_cursor    per company and workflow: where the last bounded scan stopped
//   x_own       a rule the company made itself (own.js)      x_op   one run of an action that keeps no operation id of its own
//   x_lock      held for a moment while one action is checked and carried out, so two can't use the same stock
//   x_usage     per company and day: scans, records checked and AI use
// Two partial indexes, both limited to documents that carry the field, so no other kind in the collection is affected.
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../orgs.js";
import { canManageOrg } from "../orgGates.js";
import { ccol } from "../commerce/store.js";
import { logOrgActivity } from "../org-activity-log.js";
import { ensureOperationIndexes } from "../operations.js";

export const K = { lock: "x_lock", proposal: "x_proposal", policy: "x_policy", settings: "x_settings", counter: "x_counter", cursor: "x_cursor", usage: "x_usage", alert: "x_alert", own: "x_own", op: "x_op" };
export const FLAG = "FEATURE_ERX";
export const MODES = ["OFF", "OBSERVE", "RECOMMEND", "APPROVE", "POLICY"];
export const SYSTEM_ACTOR = "inaya-actions";
export const oid = (v) => { try { return v instanceof ObjectId ? v : new ObjectId(String(v)); } catch { return null; } };
export const sid = (v) => (v === null || v === undefined ? null : String(v));
export const nowIso = () => new Date().toISOString();
export const fail = (error, status = 400, code) => ({ error, status, ...(code ? { code } : {}) });
export const clean = (v, max = 300) => (v === undefined || v === null ? null : String(v).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) || null);
export const r6 = (n) => Math.round(Number(n) * 1e6) / 1e6;
export { ccol };

/** Stable JSON (sorted keys) so equal content always gives the same hash. */
export function canonical(v) {
  if (v instanceof ObjectId || v instanceof Date) return JSON.stringify(String(v instanceof Date ? v.toISOString() : v));
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const hashOf = (v) => createHash("sha256").update(canonical(v)).digest("hex");

let ready = null;
export async function ensureErxIndexes() {
  if (ready) return ready;
  ready = (async () => {
    const c = await ccol();
    await Promise.all([
      // one open case, one active rule per scope, one counter per day, one settings record
      c.createIndex({ orgId: 1, xKey: 1 }, { unique: true, partialFilterExpression: { xKey: { $type: "string" } }, name: "x_key_unique" }),
      c.createIndex({ orgId: 1, xStatus: 1, updatedAt: -1 }, { partialFilterExpression: { xStatus: { $type: "string" } }, name: "x_inbox" }),
      ensureOperationIndexes(),
    ]);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}
export const isKeyConflict = (e) => e?.code === 11000;

/**
 * Checking a record and acting on it has to be one step when two actions draw on the same thing (two branches asking for the
 * last spare stock). Whoever comes second waits, then checks again with the first one's result in place. The lock ends by
 * itself if a worker stops. Without a key nothing is locked.
 */
export async function withLock({ orgId, key, waitMs = 15000, holdMs = 60000 }, fn) {
  if (!key) return fn();
  const c = await ccol(); const o = oid(orgId); const xKey = `lock:${key}`; const token = new ObjectId(); const until = Date.now() + waitMs;
  for (;;) {
    const now = Date.now();
    try { await c.updateOne({ orgId: o, xKey, lockUntil: { $lt: now } }, { $set: { token, lockUntil: now + holdMs }, $setOnInsert: { orgId: o, kind: K.lock, xKey } }, { upsert: true }); break; }
    catch (e) { if (!isKeyConflict(e)) throw e; }
    if (Date.now() > until) return fail("Someone is approving another action for the same stock right now. Try again in a moment.", 409, "BUSY");
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 80));
  }
  try { return await fn(); } finally { await c.deleteOne({ orgId: o, xKey, token }).catch(() => {}); }
}

/** Audit: the company's existing hash-chained trail. Identifiers, versions and outcomes only -- never document contents. */
export async function auditAction({ orgId, recordId, actorEmail, action, previousState = null, newState = null, metadata = {} }) {
  try { const r = await logOrgActivity({ orgId: oid(orgId), recordType: "BUSINESS_ACTION", recordId: oid(recordId) || oid(orgId), actorEmail: actorEmail || SYSTEM_ACTOR, action, previousState, newState, metadata }); return r?.auditChain || null; }
  catch (e) { console.error("action audit failed:", e?.name || "error"); return null; }
}

// ---------------------------------------------------------------- settings
export const DEFAULT_WORKFLOW = { mode: "OFF", paused: false, approver: "module", locations: [], config: {} };
const EMPTY = { version: 0, stop: { on: false }, workflows: {}, policyManagers: [] };

/** The company's settings. Every workflow a company never touched is OFF. */
export async function getErxSettings(orgId) {
  const c = await ccol(); const s = await c.findOne({ orgId: oid(orgId), kind: K.settings });
  return { ...EMPTY, ...(s?.settings || {}), version: s?.version || 0, updatedAt: s?.updatedAt || null };
}
export const workflowSettings = (settings, key) => ({ ...DEFAULT_WORKFLOW, ...(settings.workflows?.[key] || {}), config: { ...(settings.workflows?.[key]?.config || {}) } });

/** Optimistic update: `fn` gets a copy and returns the new settings; retried when another writer got there first. */
export async function mutateSettings(orgId, email, fn) {
  await ensureErxIndexes(); const c = await ccol(); const o = oid(orgId);
  for (let i = 0; i < 6; i++) {
    const cur = await getErxSettings(orgId); const { version, updatedAt: _u, ...body } = structuredClone(cur);
    const next = fn(body); if (next?.error) return next;
    const active = Object.values(next.workflows || {}).some((w) => w.mode && w.mode !== "OFF");
    const doc = { settings: next, active, version: version + 1, updatedAt: nowIso(), updatedBy: email };
    if (version === 0) {
      try { await c.insertOne({ orgId: o, kind: K.settings, xKey: "settings", ...doc }); return { settings: { ...next, version: 1 } }; }
      catch (e) { if (isKeyConflict(e)) continue; throw e; }
    }
    const r = await c.updateOne({ orgId: o, kind: K.settings, version }, { $set: doc });
    if (r.modifiedCount === 1) return { settings: { ...next, version: version + 1 } };
  }
  return fail("The settings changed at the same moment. Try again.", 409);
}

/** Why nothing may be written right now, or null. Read fresh immediately before every command. */
export async function stopReason(orgId, workflowKey) {
  const { isFeatureEnabled } = await import("../featureFlags.js");
  if (!(await isFeatureEnabled(FLAG, orgId))) return { code: "OFF", message: "Actions are switched off for this company." };
  const s = await getErxSettings(orgId);
  if (s.stop?.on) return { code: "STOPPED", message: "All actions are stopped for this company." };
  const w = workflowSettings(s, workflowKey);
  if (w.mode === "OFF") return { code: "WORKFLOW_OFF", message: "This workflow is switched off." };
  if (w.paused) return { code: "PAUSED", message: "This workflow is paused." };
  return null;
}
export const canStop = (m) => canManageOrg(m);

// ---------------------------------------------------------------- people, usage
export async function memberByEmail(orgId, email) {
  if (!email) return null; const { orgMembers } = await getOrgCollections();
  return orgMembers.findOne({ orgId: oid(orgId), email: String(email).toLowerCase(), status: "active" });
}
/** Job volume and AI use per company and day (SOW 10). Best effort: never blocks an action. */
export async function addUsage(orgId, inc) {
  try {
    const c = await ccol(); const day = nowIso().slice(0, 10); const k = Object.fromEntries(Object.entries(inc).filter(([, v]) => v)); if (!Object.keys(k).length) return;
    const u = { $inc: k, $setOnInsert: { orgId: oid(orgId), kind: K.usage, xKey: `usage:${day}`, day } };
    await c.updateOne({ orgId: oid(orgId), xKey: `usage:${day}` }, u, { upsert: true }).catch((e) => (isKeyConflict(e) ? c.updateOne({ orgId: oid(orgId), xKey: `usage:${day}` }, { $inc: k }) : null));
  } catch (e) { console.error("action usage not recorded:", e?.name || "error"); }
}

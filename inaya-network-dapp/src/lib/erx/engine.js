// src/lib/erx/engine.js -- from a business situation to a verified result (ERX SOW 4).
//
//   scan        looks at the company's records (bounded, repeatable) and keeps one open action per case
//   decide      a person approves, dismisses or changes one exact version of an action
//   execute     claim -> allowance -> saved command intent -> the normal business service -> receipt -> read back
//   recover     finishes, retries or surfaces anything that stopped half way, always looking for the receipt first
//   track       follows the created record until the outcome is known
//
// State of an action (xStatus):
//   SHADOW (observe only) | OPEN (waiting for a decision) | REVIEW (needs information, nothing to approve)
//   EXECUTING | UNCERTAIN (the answer was lost; being reconciled) | FAILED (nothing was created; can be tried again)
//   TRACKING (record created, outcome not known yet) | CLOSED | DISMISSED | WITHDRAWN | EXPIRED | SUPERSEDED
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../orgs.js";
import { nextNumber } from "../commerce/store.js";
import { ccol, K, oid, sid, nowIso, fail, clean, hashOf, canonical, ensureErxIndexes, isKeyConflict, auditAction, getErxSettings, workflowSettings, stopReason, memberByEmail, addUsage, SYSTEM_ACTOR, withLock } from "./store.js";
import { getWorkflow, WORKFLOWS, availableFor } from "./registry.js";
import { getAction, validateCommand } from "./actions.js";
import { measureOf } from "./delegation.js";
import { policyFor, policyStamp, policyObjections, reserveAllowance, releaseAllowance, hardCapCheck, companyZone } from "./policies.js";

export const WAITING = ["OPEN", "REVIEW", "SHADOW"];
export const LEASE_MS = 2 * 60 * 1000, COMMAND_TIMEOUT_MS = 25 * 1000, MAX_ATTEMPTS = 3;
const SNOOZE_HOURS = 24, EXPIRE_HOURS = 24;
/** At most this many undecided actions per workflow, so switching one on in a company with years of records doesn't flood people.
 *  The rest isn't lost: it is found again as soon as there is room. */
export const MAX_WAITING = 100;
export const DISMISS_REASONS = { NOT_NEEDED: "Not needed", WRONG_DATA: "The information is wrong", HANDLED: "Already handled another way", WRONG_AMOUNT: "Wrong amount or choice", TIMING: "Not now", OTHER: "Another reason" };
const event = (by, what, detail = null) => ({ at: nowIso(), by: by || SYSTEM_ACTOR, event: what, ...(detail ? { detail: clean(detail, 400) } : {}) });
const orgDoc = async (orgId) => { const { orgs } = await getOrgCollections(); return orgs.findOne({ _id: oid(orgId) }); };
const col = ccol;

// ------------------------------------------------------------------------------------------------ evaluating a case
async function contextFor({ orgId, wf, settings, now = new Date(), caseKey = null, cursor = null, limit = 200, tz = null }) {
  const own = workflowSettings(settings, wf.key); const shared = wf.sharesConfigWith ? workflowSettings(settings, wf.sharesConfigWith).config : {};
  return { orgId: sid(orgId), o: oid(orgId), now, config: { ...shared, ...own.config }, locations: own.locations, then: own.then || null, caseKey, cursor, limit, tz: tz || await companyZone(orgId) };
}
/** Settings that change what may be done: a different value makes an older approval invalid. */
const settingsStamp = (settings, wf) => { const w = workflowSettings(settings, wf.key); const s = wf.sharesConfigWith ? workflowSettings(settings, wf.sharesConfigWith).config : {}; return hashOf({ mode: w.mode, approver: w.approver, locations: w.locations, config: { ...s, ...w.config }, ...(w.then ? { then: w.then } : {}) }).slice(0, 12); };

async function stamp({ orgId, wf, settings, finding }) {
  const policy = finding.command ? await policyFor({ orgId, workflow: wf.key, command: finding.command }) : null;
  const parts = { command: finding.command, missing: (finding.missing || []).map((m) => m.code).sort(), cautions: (finding.cautions || []).map((m) => m.code).sort(), material: finding.material || null, rule: wf.rule, settings: settingsStamp(settings, wf), policy: policyStamp(policy) };
  return { policy, fingerprint: hashOf(parts), parts };
}

/** The case as it is right now, including a manager's own quantity. null = it no longer exists. */
export async function currentFinding({ orgId, wf, settings, caseKey, edit = null, now = new Date(), tz = null }) {
  const ctx = await contextFor({ orgId, wf, settings, caseKey, now, tz });
  if (edit && wf.edit) { const r = await wf.edit(ctx, edit); return r.error ? { error: r } : { finding: r.finding }; }
  const r = await wf.detect(ctx); return { finding: r.findings.find((f) => f.caseKey === caseKey) || null };
}

// ------------------------------------------------------------------------------------------------ keeping one open action per case
const caseXKey = (wf, caseKey) => `case:${wf.key}:${caseKey}`;
const stateFor = (mode, finding) => (mode === "OBSERVE" ? "SHADOW" : finding.command ? "OPEN" : "REVIEW");

async function insertVersion({ orgId, wf, settings, finding, edit = null, previous = null, by = null, mode, now = new Date() }) {
  const c = await col(); const st = await stamp({ orgId, wf, settings, finding }); const at = now.toISOString();
  const last = previous || await c.findOne({ orgId: oid(orgId), kind: K.proposal, workflow: wf.key, caseKey: finding.caseKey }, { sort: { version: -1 }, projection: { version: 1, number: 1, xStatus: 1 } });
  const content = { workflow: wf.key, module: wf.module, caseKey: finding.caseKey, title: finding.title, summary: finding.summary, evidence: finding.evidence || [], workings: finding.workings || [], missing: finding.missing || [], cautions: finding.cautions || [], inputs: finding.inputs || {}, alternatives: finding.alternatives || [], command: finding.command || null, preview: finding.preview || null, expected: finding.expected || null, source: finding.source || null, rule: wf.rule, settingsStamp: st.parts.settings, policyStamp: st.parts.policy };
  const _id = new ObjectId();
  const doc = { _id, orgId: oid(orgId), kind: K.proposal, number: `ACT-${String(await nextNumber(orgId, "erx_action")).padStart(5, "0")}`, xKey: caseXKey(wf, finding.caseKey), xStatus: stateFor(mode, finding), version: (last?.version || 0) + 1, previousId: previous?._id || null,
    ...content, fingerprint: st.fingerprint, contentHash: hashOf(content), mode, priority: finding.priority || "MEDIUM", warehouseIds: (finding.warehouseIds || []).map(sid), departmentId: finding.departmentId ? sid(finding.departmentId) : null, viewers: finding.viewers || null, sensitive: !!wf.sensitive,
    ...(edit ? { edit, editedBy: by } : {}), ...(previous?.alertedAt && !(finding.priority === "URGENT" && previous.priority !== "URGENT") ? { alertedAt: previous.alertedAt } : {}), // a new version of the same case isn't news
    eventAt: finding.eventAt || null, detectedAt: previous?.detectedAt || at, createdAt: at, updatedAt: at, lastSeenAt: at, expiresAt: new Date(now.getTime() + (wf.expireHours || EXPIRE_HOURS) * 3600000).toISOString(),
    history: [event(by, previous ? "NEW_VERSION" : "DETECTED", previous ? `Replaces ${previous.number} v${previous.version}` : null)] };
  try { await c.insertOne(doc); return doc; } catch (e) { if (isKeyConflict(e)) return null; throw e; } // another worker recorded the same case first
}

async function closeWaiting(p, xStatus, { by = null, what, detail = null, set = {} }) {
  const c = await col(); const at = nowIso();
  return c.findOneAndUpdate({ _id: p._id, xStatus: { $in: WAITING } }, { $set: { xStatus, updatedAt: at, closedAt: at, ...set }, $unset: { xKey: "" }, $push: { history: event(by, what, detail) } }, { returnDocument: "after" });
}
async function supersede({ orgId, wf, settings, old, finding, edit = null, by = null, mode, why, now }) {
  const closed = await closeWaiting(old, "SUPERSEDED", { by, what: "REPLACED", detail: why }); if (!closed) return null;
  const next = await insertVersion({ orgId, wf, settings, finding, edit, previous: old, by, mode, now });
  if (next) { const c = await col(); await c.updateOne({ _id: old._id }, { $set: { nextId: next._id } }); await auditAction({ orgId, recordId: next._id, actorEmail: by, action: "ACTION_NEW_VERSION", previousState: `${old.number} v${old.version}`, newState: `${next.number} v${next.version}`, metadata: { workflow: wf.key, why: clean(why, 200) } }); }
  return next;
}

/** Checked again and nothing changed: the same version stays valid for another period from this check. */
const stillTrue = (c, wf, p, now) => c.updateOne({ _id: p._id, xStatus: { $in: WAITING } }, { $set: { lastSeenAt: now.toISOString(), expiresAt: new Date(now.getTime() + (wf.expireHours || EXPIRE_HOURS) * 3600000).toISOString() } });

/** Records one finding. Returns { action: created|unchanged|replaced|snoozed|busy, proposal }. */
async function record({ orgId, wf, settings, finding, now, room = Infinity }) {
  const c = await col(); const o = oid(orgId); const mode = workflowSettings(settings, wf.key).mode;
  const open = await c.findOne({ orgId: o, xKey: caseXKey(wf, finding.caseKey) });
  if (!open) {
    const st = await stamp({ orgId, wf, settings, finding });
    const dismissed = await c.findOne({ orgId: o, kind: K.proposal, workflow: wf.key, caseKey: finding.caseKey, xStatus: "DISMISSED", snoozeUntil: { $gt: now.toISOString() } }, { sort: { updatedAt: -1 } });
    if (dismissed && hashOf({ c: dismissed.command }) === hashOf({ c: finding.command || null })) return { action: "snoozed" };
    // the created task is finished but the situation is still there: don't open a second one straight away
    const done = wf.recheckHours ? await c.findOne({ orgId: o, kind: K.proposal, workflow: wf.key, caseKey: finding.caseKey, xStatus: "CLOSED", quietUntil: { $gt: now.toISOString() } }) : null; if (done) return { action: "snoozed" };
    if (room <= 0) return { action: "held" };
    const p = await insertVersion({ orgId, wf, settings, finding, mode, now }); if (!p) return { action: "busy" };
    await auditAction({ orgId, recordId: p._id, action: p.xStatus === "SHADOW" ? "ACTION_OBSERVED" : "ACTION_PROPOSED", newState: p.xStatus, metadata: { number: p.number, workflow: wf.key, rule: wf.rule, source: p.source?.type || null, sourceId: p.source?.id || null } });
    return { action: "created", proposal: p, policy: st.policy };
  }
  if (!WAITING.includes(open.xStatus)) return { action: "busy", proposal: open };
  if (open.edit && wf.edit) {
    const cur = await currentFinding({ orgId, wf, settings, caseKey: open.caseKey, edit: open.edit, now });
    if (cur.finding) { const s2 = await stamp({ orgId, wf, settings, finding: cur.finding }); if (s2.fingerprint === open.fingerprint) { await stillTrue(c, wf, open, now); return { action: "unchanged", proposal: open }; } }
  } else {
    const st = await stamp({ orgId, wf, settings, finding });
    if (st.fingerprint === open.fingerprint && open.xStatus === stateFor(mode, finding)) { await stillTrue(c, wf, open, now); return { action: "unchanged", proposal: open, policy: st.policy }; }
  }
  const next = await supersede({ orgId, wf, settings, old: open, finding, mode, why: open.edit ? "The records changed after a manager edited this." : "The records or the rules changed.", now });
  return next ? { action: "replaced", proposal: next } : { action: "busy" };
}

// ------------------------------------------------------------------------------------------------ scan
/** One pass over a company. Safe to run at any time and as often as you like: a repeated or late event finds the same case. */
export async function scanCompany({ orgId, workflows = null, now = new Date(), heartbeat = null, budget = 400 }) {
  await ensureErxIndexes(); const { isFeatureEnabled } = await import("../featureFlags.js"); if (!(await isFeatureEnabled("FEATURE_ERX", orgId))) return { skipped: "off" };
  const org = await orgDoc(orgId); if (!org) return { skipped: "no company" };
  const settings = await getErxSettings(orgId); const out = { created: 0, replaced: 0, unchanged: 0, held: 0, withdrawn: 0, expired: 0, executed: 0, checked: 0, errors: [], byWorkflow: {} }; const c = await col();
  out.recovered = await recoverCompany({ orgId, now });
  out.tracked = await trackCompany({ orgId, now });
  if (settings.stop?.on) return { ...out, skipped: "stopped" };
  // read once for the whole pass, not once per workflow: with every workflow on that was several hundred questions per company
  const tz = await companyZone(orgId); const cursors = new Map((await c.find({ orgId: oid(orgId), kind: K.cursor }).toArray()).map((x) => [x.xKey, x])); const older = { orgId: oid(orgId), kind: K.proposal, xStatus: { $in: WAITING }, lastSeenAt: { $lt: now.toISOString() } };
  const waitingIn = new Set((await c.aggregate([{ $match: older }, { $group: { _id: "$workflow" } }]).toArray()).map((x) => x._id)); let marks = []; let beat = Date.now();
  const saveMarks = async () => { if (!marks.length) return; const m = marks; marks = []; await c.bulkWrite(m, { ordered: false }).catch((e) => { if (!isKeyConflict(e)) throw e; }); };
  for (const wf of WORKFLOWS) {
    if (workflows && !workflows.includes(wf.key)) continue;
    const w = workflowSettings(settings, wf.key); if (w.mode === "OFF" || w.paused || !availableFor(wf, org)) continue;
    if (heartbeat && Date.now() - beat > 15000) { beat = Date.now(); await heartbeat(); await saveMarks(); }
    try {
      const cur = cursors.get(`cursor:${wf.key}`); const ctx = await contextFor({ orgId, wf, settings, now, tz, cursor: cur?.cursor || null, limit: Math.min(budget, wf.batch || 200) });
      const r = await wf.detect(ctx); const seen = new Set(); const n = { found: r.findings.length, created: 0, executed: 0, held: 0 };
      let room = MAX_WAITING - (r.findings.length ? await c.countDocuments({ orgId: oid(orgId), kind: K.proposal, workflow: wf.key, xStatus: { $in: WAITING } }) : 0);
      for (const f of r.findings) {
        if (seen.has(f.caseKey)) continue; seen.add(f.caseKey);
        if (w.locations?.length && (f.warehouseIds || []).some((id) => !w.locations.includes(sid(id)))) continue;
        const bad = f.command ? await validateCommand({ orgId, command: f.command }) : null; if (bad) { out.errors.push(`${wf.key}: ${bad}`); continue; }
        const x = await record({ orgId, wf, settings, finding: f, now, room }); if (out[x.action] !== undefined) out[x.action]++; if (x.action === "created") { n.created++; room--; } if (x.action === "held") n.held++;
        if (x.proposal && x.proposal.xStatus === "OPEN" && w.mode === "POLICY" && ["created", "replaced", "unchanged"].includes(x.action)) { const e = await tryPolicy({ orgId, wf, proposal: x.proposal, finding: f, now }); if (e?.executed) { out.executed++; n.executed++; } }
      }
      // cases that were open but are no longer true: check each one itself, then withdraw it
      for (const p of !waitingIn.has(wf.key) ? [] : await c.find({ ...older, workflow: wf.key }).sort({ lastSeenAt: 1 }).limit(100).toArray()) {
        if (seen.has(p.caseKey)) continue; const st = await currentFinding({ orgId, wf, settings, caseKey: p.caseKey, now, tz });
        if (!st.finding && !st.error) { if (await closeWaiting(p, "WITHDRAWN", { what: "WITHDRAWN", detail: "The situation cleared by itself." })) { out.withdrawn++; await auditAction({ orgId, recordId: p._id, action: "ACTION_WITHDRAWN", previousState: p.xStatus, newState: "WITHDRAWN", metadata: { number: p.number } }); } }
        else if (p.expiresAt <= now.toISOString()) { if (await closeWaiting(p, "EXPIRED", { what: "EXPIRED" })) out.expired++; }
        else if (st.finding) { const x = await record({ orgId, wf, settings, finding: st.finding, now }); if (out[x.action] !== undefined) out[x.action]++; }
      }
      const upd = { $set: { cursor: r.nextCursor || null, held: n.held, lastScanAt: now.toISOString(), highWaterAt: r.findings.map((f) => f.eventAt).filter(Boolean).sort().at(-1) || cur?.highWaterAt || null, updatedAt: nowIso() }, $inc: { scans: 1, checked: r.checked ?? r.findings.length }, $setOnInsert: { orgId: oid(orgId), kind: K.cursor, xKey: `cursor:${wf.key}`, workflow: wf.key } };
      marks.push({ updateOne: { filter: { orgId: oid(orgId), xKey: `cursor:${wf.key}` }, update: upd, upsert: true } });
      out.checked += r.checked ?? r.findings.length; out.byWorkflow[wf.key] = n;
    } catch (e) { console.error("action scan failed:", wf.key, e?.name || "error"); out.errors.push(`${wf.key}: ${clean(e?.message, 120)}`); }
  }
  await saveMarks();
  if (!workflows) out.alerts = await (await import("./alerts.js")).alertCompany({ orgId, now }).catch((e) => { console.error("action alerts failed:", e?.name || "error"); return null; });
  await addUsage(orgId, { scans: 1, recordsChecked: out.checked });
  return out;
}

// ------------------------------------------------------------------------------------------------ who may see and decide
/** null when this person may see the action. People outside the company or the scope get "not found", never a hint. */
export function visibleTo(m, p) {
  const wf = getWorkflow(p.workflow); if (!wf || !m) return false;
  if (!wf.audience(m)) return false;
  if (wf.canSee) return wf.canSee(m, p);
  return true;
}
export function approveObjection(m, p, settings) {
  const wf = getWorkflow(p.workflow); const w = workflowSettings(settings, wf.key);
  if (w.approver === "owner" && m?.role !== "owner") return "Only the company owner approves this.";
  if (!wf.approver(m)) return "You don't have the role that approves this.";
  if (wf.canApproveFinding && !wf.canApproveFinding(m, p)) return "It involves a branch or department outside your access.";
  return null;
}

async function load(orgId, id) { const _id = oid(id); if (!_id || !/^[a-f0-9]{24}$/i.test(String(id))) return null; const c = await col(); return c.findOne({ _id, orgId: oid(orgId), kind: K.proposal }); }
export async function getProposal({ orgId, membership, proposalId }) { const p = await load(orgId, proposalId); return p && visibleTo(membership, p) ? p : null; }
const missingAction = () => fail("Action not found.", 404);
const doneAlready = (p) => ({ proposal: p, receipt: p.receipt || null, duplicate: true });

// ------------------------------------------------------------------------------------------------ decide
export async function dismiss({ orgId, membership, email, proposalId, version, reasonCode, note }) {
  const p = await getProposal({ orgId, membership, proposalId }); if (!p) return missingAction();
  const no = approveObjection(membership, p, await getErxSettings(orgId)); if (no) return fail(no, 403, "NOT_ALLOWED");
  if (!DISMISS_REASONS[reasonCode]) return fail("Choose why you're dismissing this."); if (reasonCode === "OTHER" && !clean(note)) return fail("Write a short reason.");
  if (Number(version) !== p.version) return fail("This action changed. Reload to see the current version.", 409, "STALE");
  const wf = getWorkflow(p.workflow);
  const d = await closeWaiting(p, "DISMISSED", { by: email, what: "DISMISSED", detail: `${DISMISS_REASONS[reasonCode]}${note ? `: ${note}` : ""}`, set: { decision: { kind: "DISMISSED", by: email, at: nowIso(), reasonCode, note: clean(note) }, snoozeUntil: new Date(Date.now() + (wf.snoozeHours || SNOOZE_HOURS) * 3600000).toISOString() } });
  if (!d) return fail("Someone already decided this.", 409, "DECIDED");
  await auditAction({ orgId, recordId: p._id, actorEmail: email, action: "ACTION_DISMISSED", previousState: p.xStatus, newState: "DISMISSED", metadata: { number: p.number, version: p.version, reason: reasonCode } });
  return { proposal: d };
}

/** A manager asks for something different. The changed action is a NEW version that needs its own decision. */
export async function requestChange({ orgId, membership, email, proposalId, version, quantity, note }) {
  const p = await getProposal({ orgId, membership, proposalId }); if (!p) return missingAction(); const settings = await getErxSettings(orgId);
  const no = approveObjection(membership, p, settings); if (no) return fail(no, 403, "NOT_ALLOWED"); const wf = getWorkflow(p.workflow);
  if (!WAITING.includes(p.xStatus) || p.xStatus === "SHADOW") return fail("This action can't be changed any more.", 409); if (Number(version) !== p.version) return fail("This action changed. Reload to see the current version.", 409, "STALE");
  if (!wf.edit) return fail("This action has nothing to change. Approve or dismiss it.", 400);
  const edit = { quantity: Number(quantity), ...(clean(note) ? { note: clean(note) } : {}) }; const cur = await currentFinding({ orgId, wf, settings, caseKey: p.caseKey, edit }); if (cur.error) return cur.error;
  const bad = await validateCommand({ orgId, command: cur.finding.command }); if (bad) return fail(bad);
  const next = await supersede({ orgId, wf, settings, old: p, finding: cur.finding, edit, by: email, mode: workflowSettings(settings, wf.key).mode, why: `Changed to ${edit.quantity}${note ? `: ${clean(note, 200)}` : ""}` });
  return next ? { proposal: next } : fail("Someone already decided this.", 409, "DECIDED");
}

/** Approves one exact version and carries it out through the normal service. */
export async function approve({ orgId, membership, email, proposalId, version, contentHash = null, override = null, now = new Date(), fault = null }) {
  await ensureErxIndexes(); const p = await getProposal({ orgId, membership, proposalId }); if (!p) return missingAction(); const wf = getWorkflow(p.workflow);
  const stop = await stopReason(orgId, p.workflow); const settings = await getErxSettings(orgId);
  const no = approveObjection(membership, p, settings); if (no) return fail(no, 403, "NOT_ALLOWED");
  if (["TRACKING", "CLOSED"].includes(p.xStatus) && p.receipt) return doneAlready(p); // a double click, or a second approver: same receipt
  if (["EXECUTING", "UNCERTAIN"].includes(p.xStatus)) return { ...fail("It is being carried out right now.", 409, "IN_PROGRESS"), proposal: p };
  if (p.xStatus === "SHADOW") return fail("This workflow only observes. Switch it to 'Approve and execute' first.", 409, "OBSERVE_ONLY");
  if (stop) return fail(stop.message, 409, stop.code);
  if (!availableFor(wf, await orgDoc(orgId))) return fail("Your package doesn't include this module.", 403, "PLAN_UPGRADE_REQUIRED");
  if (!["OPEN", "FAILED"].includes(p.xStatus)) return fail(p.xStatus === "REVIEW" ? "Some information is missing, so there is nothing to approve yet." : "This action is closed.", 409, p.xStatus === "SUPERSEDED" ? "STALE" : "CLOSED");
  if (Number(version) !== p.version || (contentHash && contentHash !== p.contentHash)) return fail("This action changed. Reload to see the current version.", 409, "STALE");
  const mode = workflowSettings(settings, wf.key).mode; if (!["APPROVE", "POLICY"].includes(mode)) return fail("This workflow only recommends. An owner or admin can switch it to 'Approve and execute'.", 409, "RECOMMEND_ONLY");
  if (p.expiresAt <= now.toISOString()) { await closeWaiting(p, "EXPIRED", { what: "EXPIRED" }); return fail("This action expired. Check again to get a fresh one.", 409, "EXPIRED"); }
  return alone(orgId, p, async () => {
  const seen = await load(orgId, p._id); // decided by someone else (or by the first of two clicks) while this one waited
  if (seen?.receipt) return doneAlready(seen); if (["EXECUTING", "UNCERTAIN"].includes(seen?.xStatus)) return { ...fail("It is being carried out right now.", 409, "IN_PROGRESS"), proposal: seen };
  if (!seen || seen.xStatus !== p.xStatus) return fail("This action changed. Reload to see the current version.", 409, "STALE");
  const check = await recheck({ orgId, wf, settings, p, by: email, now }); if (check.error) return check;
  const size = measureOf(p.command)?.n; const cap = size ? hardCapCheck({ policy: check.policy, quantity: size, membership, override }) : { ok: true }; if (!cap.ok) { const { ok: _ok, ...e } = cap; return e; }
  return execute({ orgId, wf, p, actor: { email, kind: "person", authorizedBy: email, membership }, policy: check.policy, auto: false, overrideCap: cap.overridden, overrideReason: cap.overridden ? clean(override.reason) : null, now, fault });
  });
}
/** The last check and the writing happen together, one at a time for actions that draw on the same stock. */
const alone = (orgId, p, fn) => withLock({ orgId, key: getAction(p.command?.type)?.lockKey?.(p.command.args) }, fn);

/** Right before writing: does a fresh look at the records still lead to exactly this command, under the same rules? */
async function recheck({ orgId, wf, settings, p, by, now }) {
  const cur = await currentFinding({ orgId, wf, settings, caseKey: p.caseKey, edit: p.edit || null, now });
  if (cur.error || !cur.finding) {
    const replacement = cur.error && p.edit ? (await currentFinding({ orgId, wf, settings, caseKey: p.caseKey, now })).finding : null;
    if (replacement) { const next = await supersede({ orgId, wf, settings, old: p, finding: replacement, by, mode: p.mode, why: cur.error.error, now }); return { ...fail(`${cur.error.error} Look at the new version.`, 409, "STALE"), proposal: next }; }
    if (WAITING.includes(p.xStatus)) await closeWaiting(p, "WITHDRAWN", { by, what: "WITHDRAWN", detail: "The situation cleared before it was approved." });
    return fail("The situation changed and this is no longer needed. Nothing was done.", 409, "CLEARED");
  }
  const st = await stamp({ orgId, wf, settings, finding: cur.finding });
  if (st.fingerprint !== p.fingerprint) {
    const why = st.parts.policy !== p.policyStamp ? "The delegation rule changed." : st.parts.settings !== p.settingsStamp ? "The workflow settings changed." : "The records changed since this was prepared.";
    const next = WAITING.includes(p.xStatus) ? await supersede({ orgId, wf, settings, old: p, finding: cur.finding, edit: p.edit || null, by, mode: workflowSettings(settings, wf.key).mode, why, now }) : null;
    return { ...fail(`${why} Nothing was done. Look at the new version and decide again.`, 409, "STALE"), proposal: next };
  }
  const bad = await validateCommand({ orgId, command: p.command }); if (bad) return fail(bad, 409, "INVALID");
  return { finding: cur.finding, policy: st.policy };
}

// ------------------------------------------------------------------------------------------------ delegated execution
async function tryPolicy({ orgId, wf, proposal: p, finding, now }) {
  const policy = await policyFor({ orgId, workflow: wf.key, command: p.command }); const c = await col();
  const no = await policyObjections({ orgId, policy, finding, now }); const settings = await getErxSettings(orgId); const setter = policy ? await memberByEmail(orgId, policy.createdBy) : null;
  // a rule never reaches further than the person who set it: what they couldn't approve themselves, waits
  if (!no.length) { const own = approveObjection(setter, p, settings); if (own) no.push(`The person who set the rule can't approve this themselves. ${own}`); }
  if (!no.length) {
    const r = await alone(orgId, p, async () => { const check = await recheck({ orgId, wf, settings, p, by: null, now }); if (check.error) return { stop: true }; return execute({ orgId, wf, p, actor: { email: policy.createdBy, kind: "policy", authorizedBy: policy.createdBy, membership: setter }, policy: check.policy, auto: true, now }); }); if (r.stop) return { executed: false };
    if (r.receipt) return { executed: true }; if (r.code && !["DAILY_COUNT", "DAILY_QUANTITY", "HARD_CAP_DAY"].includes(r.code)) return { executed: false }; no.push(r.error);
  }
  const reasons = no.slice(0, 5); const cur = await load(orgId, p._id); if (canonical(cur?.waitingBecause || []) !== canonical(reasons)) await c.updateOne({ _id: p._id, xStatus: "OPEN" }, { $set: { waitingBecause: reasons, updatedAt: nowIso() }, $push: { history: event(null, "WAITS_FOR_APPROVAL", reasons.join(" ")) } });
  return { executed: false };
}

// ------------------------------------------------------------------------------------------------ execute
const operationOf = (p) => `erx:${sid(p._id)}`;
const originOf = (p, actor, policy) => ({ source: "inaya-action", actionId: sid(p._id), actionNumber: p.number, workflow: p.workflow, module: p.module, authorizedBy: actor.authorizedBy, ...(actor.kind === "policy" ? { rule: policyStamp(policy) } : {}), ...(p.source ? { record: p.source } : {}) });
const withTimeout = (promise, ms) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error("The service didn't answer in time."), { timedOut: true })), ms); })]).finally(() => clearTimeout(t)); };

async function execute({ orgId, wf, p, actor, policy, auto, overrideCap = false, overrideReason = null, now = new Date(), fault = null }) {
  const c = await col(); const operationId = operationOf(p); const from = p.xStatus;
  const intent = { operationId, command: p.command, by: actor.email, kind: actor.kind, authorizedBy: actor.authorizedBy, policy: policy ? policyStamp(policy) : null, auto, overrideReason, startedAt: nowIso(), leaseUntil: new Date(Date.now() + LEASE_MS).toISOString(), attempt: 1 };
  // 1. claim: exactly one worker gets past this line for this version
  const claimed = await c.findOneAndUpdate({ _id: p._id, xStatus: from, version: p.version }, { $set: { xStatus: "EXECUTING", intent, decision: { kind: auto ? "AUTOMATIC" : "APPROVED", by: actor.email, at: nowIso(), ...(overrideReason ? { overrideReason } : {}) }, updatedAt: nowIso() }, $unset: { error: "", waitingBecause: "" }, $push: { history: event(actor.email, auto ? "ALLOWED_BY_RULE" : "APPROVED", auto ? `Rule ${policyStamp(policy)}` : overrideReason ? `Above the hard limit: ${overrideReason}` : null) } }, { returnDocument: "after" });
  if (!claimed) { const cur = await load(orgId, p._id); return cur?.receipt ? doneAlready(cur) : { ...fail("It is being carried out right now.", 409, "IN_PROGRESS"), proposal: cur }; }
  await auditAction({ orgId, recordId: p._id, actorEmail: actor.email, action: auto ? "ACTION_ALLOWED_BY_RULE" : "ACTION_APPROVED", previousState: from, newState: "EXECUTING", metadata: { number: p.number, version: p.version, contentHash: p.contentHash, workflow: p.workflow, operationId, ...(policy ? { rule: policyStamp(policy) } : {}), ...(overrideReason ? { overrideReason } : {}) } });
  return carryOut({ orgId, p: claimed, actor, policy, auto, overrideCap, now, fault, returnTo: from });
}

/** Steps 2 to 5, shared by the first attempt and by recovery. */
async function carryOut({ orgId, p, actor, policy, auto, overrideCap, now, fault = null, returnTo = "OPEN" }) {
  const c = await col(); const action = getAction(p.command.type); const { operationId } = p.intent;
  const back = async (why, code) => { await releaseAllowance({ orgId, operationId }); await c.updateOne({ _id: p._id, xStatus: "EXECUTING" }, { $set: { xStatus: returnTo, updatedAt: nowIso() }, $unset: { intent: "", decision: "" }, $push: { history: event(null, "NOT_DONE", why) } }); return fail(why, 409, code); };
  // 2. the day's allowance, taken in one conditional update
  const size = measureOf(p.command)?.n; if (policy && size) { const a = await reserveAllowance({ orgId, policy, operationId, quantity: size, auto, overrideCap, now }); if (!a.ok) return back(a.message, a.code); }
  // 3. the stop switch and pauses are read again at the last moment, so queued work never slips through
  const stop = await stopReason(orgId, p.workflow); if (stop) return back(stop.message, stop.code);
  if (fault === "before_command") throw new Error("fault: worker stopped before the command");
  // 4. the normal business service, with the approver's own permissions
  let r;
  try { r = await withTimeout((async () => { if (fault === "slow_command") { action.execute({ orgId, membership: actor.membership, actorEmail: actor.email, args: p.command.args, operationId, origin: originOf(p, actor, policy) }).catch(() => {}); await new Promise((x) => setTimeout(x, 400)); throw Object.assign(new Error("timeout"), { timedOut: true }); } return action.execute({ orgId, membership: actor.membership, actorEmail: actor.email, args: p.command.args, operationId, origin: originOf(p, actor, policy) }); })(), COMMAND_TIMEOUT_MS); }
  catch (e) { r = { uncertain: true, message: e?.timedOut ? "The service didn't answer in time." : "The service stopped unexpectedly." }; }
  if (fault === "after_command") throw new Error("fault: worker stopped after the command");
  if (r.uncertain) {
    // never retry blindly: look for what the lost call may have created
    const found = fault === "slow_command" ? null : await action.find({ orgId, operationId }).catch(() => null); if (found) return finish({ orgId, p, receipt: found, actor, how: "Found after the answer was lost" });
    await c.updateOne({ _id: p._id, xStatus: "EXECUTING" }, { $set: { xStatus: "UNCERTAIN", updatedAt: nowIso(), error: { code: "UNCERTAIN", message: r.message, retryable: true, at: nowIso() } }, $push: { history: event(null, "UNCERTAIN", r.message) } });
    await auditAction({ orgId, recordId: p._id, actorEmail: actor.email, action: "ACTION_UNCERTAIN", previousState: "EXECUTING", newState: "UNCERTAIN", metadata: { number: p.number, operationId } });
    return { ...fail("The result isn't known yet. Inaya is checking whether it went through; don't do it by hand yet.", 202, "UNCERTAIN"), proposal: await load(orgId, p._id) };
  }
  if (r.error) {
    await releaseAllowance({ orgId, operationId }); const retryable = (r.status || 500) >= 500 || r.status === 409;
    await c.updateOne({ _id: p._id, xStatus: "EXECUTING" }, { $set: { xStatus: "FAILED", updatedAt: nowIso(), error: { code: r.code || "REFUSED", message: clean(r.error), retryable, at: nowIso() } }, $push: { history: event(null, "FAILED", r.error) } });
    await auditAction({ orgId, recordId: p._id, actorEmail: actor.email, action: "ACTION_FAILED", previousState: "EXECUTING", newState: "FAILED", metadata: { number: p.number, code: r.code || null, retryable } });
    return { ...fail(r.error, r.status || 409, r.code || "FAILED"), proposal: await load(orgId, p._id) };
  }
  return finish({ orgId, p, receipt: r.receipt, actor, how: r.duplicate ? "It had already been created" : null });
}

/** 5. save the receipt, then read the record back. The case stays closed to new actions while the outcome is open. */
async function finish({ orgId, p, receipt, actor, how = null }) {
  const c = await col(); const action = getAction(p.command.type); const at = nowIso();
  const u = await c.findOneAndUpdate({ _id: p._id, xStatus: { $in: ["EXECUTING", "UNCERTAIN"] } }, { $set: { xStatus: "TRACKING", receipt, executedAt: at, updatedAt: at }, $unset: { error: "", "intent.leaseUntil": "", ...(action.holdsCase || action.keepsCase ? {} : { xKey: "" }) }, $push: { history: event(actor?.email, "CREATED", `${receipt.number}${how ? ` (${how.toLowerCase()})` : ""}`) } }, { returnDocument: "after" });
  if (!u) return doneAlready(await load(orgId, p._id));
  await auditAction({ orgId, recordId: p._id, actorEmail: actor?.email, action: "ACTION_EXECUTED", previousState: "EXECUTING", newState: "TRACKING", metadata: { number: p.number, operationId: p.intent.operationId, receiptType: receipt.type, receiptId: receipt.id, receiptNumber: receipt.number, authorizedBy: p.intent.authorizedBy, rule: p.intent.policy } });
  const t = await trackOne({ orgId, p: u }); return { proposal: t || u, receipt, duplicate: false };
}

// ------------------------------------------------------------------------------------------------ recovery
/** Anything that stopped between the command and the confirmation. Looks for the receipt first, always. */
export async function recoverCompany({ orgId, now = new Date(), only = null }) {
  const c = await col(); const out = { found: 0, retried: 0, waiting: 0, failed: 0 };
  const q = { orgId: oid(orgId), kind: K.proposal, xStatus: { $in: ["EXECUTING", "UNCERTAIN"] }, ...(only ? { _id: oid(only) } : { $or: [{ "intent.leaseUntil": { $lt: now.toISOString() } }, { xStatus: "UNCERTAIN" }] }) };
  for (const p of await c.find(q).limit(50).toArray()) {
    const action = getAction(p.command.type); const actor = { email: p.intent.by, kind: p.intent.kind, authorizedBy: p.intent.authorizedBy, membership: await memberByEmail(orgId, p.intent.by) };
    const found = await action.find({ orgId, operationId: p.intent.operationId }); if (found) { await finish({ orgId, p, receipt: found, actor, how: "Found during recovery" }); out.found++; continue; }
    const surface = async (message, code) => { out.waiting++; if (p.xStatus !== "UNCERTAIN" || p.error?.code !== code) await c.updateOne({ _id: p._id, xStatus: p.xStatus }, { $set: { xStatus: "UNCERTAIN", updatedAt: nowIso(), error: { code, message, retryable: true, at: nowIso() } }, $push: { history: event(null, "NEEDS_ATTENTION", message) } }); };
    const stop = await stopReason(orgId, p.workflow); if (stop) { await surface(`${stop.message} Nothing was created. It will be looked at again when work resumes.`, "HELD"); continue; }
    await alone(orgId, p, async () => {
    // nothing was created: the operation id makes a second attempt safe, but only if it is still allowed and still right
    const settings = await getErxSettings(orgId); const wf = getWorkflow(p.workflow); const cur = await currentFinding({ orgId, wf, settings, caseKey: p.caseKey, edit: p.edit || null, now }); const st = cur.finding ? await stamp({ orgId, wf, settings, finding: cur.finding }) : null;
    const policyOk = p.intent.auto ? st && !(await policyObjections({ orgId, policy: st.policy, finding: cur.finding, now, operationId: p.intent.operationId })).length : true;
    const stillOk = st && st.fingerprint === p.fingerprint && actor.membership && !approveObjection(actor.membership, p, settings) && policyOk;
    if (!stillOk || p.intent.attempt >= MAX_ATTEMPTS) {
      await releaseAllowance({ orgId, operationId: p.intent.operationId }); const why = !actor.membership || (st && approveObjection(actor.membership, p, settings)) ? "The person who approved it no longer has the authority." : p.intent.attempt >= MAX_ATTEMPTS ? "It was tried several times without a result." : "The records changed in the meantime.";
      const u = await c.updateOne({ _id: p._id, xStatus: p.xStatus }, { $set: { xStatus: "FAILED", updatedAt: nowIso(), closedAt: nowIso(), error: { code: "NOT_DONE", message: `${why} Nothing was created.`, retryable: false, at: nowIso() } }, $unset: { xKey: "" }, $push: { history: event(null, "FAILED", why) } });
      if (u.modifiedCount) { out.failed++; await auditAction({ orgId, recordId: p._id, action: "ACTION_FAILED", previousState: p.xStatus, newState: "FAILED", metadata: { number: p.number, code: "NOT_DONE" } }); } return;
    }
    const again = await c.findOneAndUpdate({ _id: p._id, xStatus: p.xStatus, "intent.attempt": p.intent.attempt }, { $set: { xStatus: "EXECUTING", "intent.leaseUntil": new Date(Date.now() + LEASE_MS).toISOString(), updatedAt: nowIso() }, $inc: { "intent.attempt": 1 }, $push: { history: event(null, "TRIED_AGAIN", "Checked first that nothing had been created") } }, { returnDocument: "after" });
    if (!again) return; await carryOut({ orgId, p: again, actor, policy: st.policy, auto: p.intent.auto, overrideCap: !!p.intent.overrideReason, now, returnTo: "FAILED" }); out.retried++;
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ outcomes
async function trackOne({ orgId, p, now = new Date() }) {
  const c = await col(); const action = getAction(p.command.type); const wf = getWorkflow(p.workflow); const at = nowIso();
  const seen = await action.read({ orgId, receipt: p.receipt, args: p.command.args }); let outcome = { state: seen.state, label: seen.label, detail: seen.detail, achieved: seen.closed ? !!seen.ok : null, predicted: seen.predicted ?? null, actual: seen.actual ?? null, checkedAt: at, by: seen.by || null }; let closed = seen.closed; let quietUntil = null;
  if (action.holdsCase && wf) {
    // a task is only a means: the result counts when the record it was about is in order again
    const cur = wf.confirmBy === "person" ? { finding: true } : await currentFinding({ orgId, wf, settings: await getErxSettings(orgId), caseKey: p.caseKey, now });
    if (!cur.finding) {
      // a deleted or cancelled record isn't a success, so the workflow may say why the case is over
      const why = wf.resolution ? await wf.resolution(await contextFor({ orgId, wf, settings: await getErxSettings(orgId), caseKey: p.caseKey, now })) : null;
      outcome = why ? { ...outcome, ...why } : { ...outcome, state: "ACHIEVED", label: "Done and checked", detail: action.doneText || (seen.ok ? "The task is done and the record is in order." : "The record is in order again."), achieved: true }; closed = true;
    }
    else if (seen.ok && ["person", "either"].includes(wf.confirmBy)) { outcome = { ...outcome, state: "CONFIRMED", label: "Confirmed by a person", detail: `${seen.by || "The assignee"} finished the review.`, achieved: true }; closed = true; quietUntil = new Date(now.getTime() + (wf.recheckHours || 168) * 3600000).toISOString(); }
    else if (seen.closed) { outcome = { ...outcome, state: seen.ok ? "NOT_FIXED" : seen.state, label: seen.ok ? (action.doneText ? "Done, but not solved" : "Task done, but not fixed") : seen.label, detail: seen.ok ? (action.doneText ? `${seen.label}. The record still shows the same problem.` : "The task was marked done, but the record still shows the same problem.") : seen.detail, achieved: false }; closed = true; quietUntil = new Date(now.getTime() + (seen.quietHours ?? (wf.recheckHours || 24)) * 3600000).toISOString(); }
  }
  // told, written or started once: the same record isn't brought up again until the workflow's own period is over
  if (action.once && closed) quietUntil = new Date(now.getTime() + (wf?.recheckHours || 168) * 3600000).toISOString();
  const changed = p.outcome?.state !== outcome.state;
  const upd = { $set: { outcome, updatedAt: changed || closed ? at : p.updatedAt, ...(closed ? { xStatus: "CLOSED", closedAt: at, ...(quietUntil ? { quietUntil } : {}) } : {}) }, ...(closed ? { $unset: { xKey: "" } } : {}), ...(changed ? { $push: { history: event(null, "OUTCOME", outcome.label) } } : {}) };
  const u = await c.findOneAndUpdate({ _id: p._id, xStatus: "TRACKING" }, upd, { returnDocument: "after" });
  if (u && closed && action.settled) await action.settled({ orgId, receipt: p.receipt }).catch(() => {});
  if (u && changed) await auditAction({ orgId, recordId: p._id, action: "ACTION_OUTCOME", previousState: p.outcome?.state || null, newState: outcome.state, metadata: { number: p.number, receiptId: p.receipt.id, achieved: outcome.achieved } });
  return u;
}
export async function trackCompany({ orgId, now = new Date(), limit = 200, ids = null }) {
  const c = await col(); let n = 0; const rows = await c.find({ orgId: oid(orgId), kind: K.proposal, xStatus: "TRACKING", ...(ids ? { _id: { $in: ids.map(oid) } } : {}) }).sort({ "outcome.checkedAt": 1 }).limit(limit).toArray();
  for (const p of rows) { try { await trackOne({ orgId, p, now }); n++; } catch (e) { console.error("action outcome check failed:", e?.name || "error"); } }
  return n;
}
/** Called when a person opens an action: the outcome shown is the one right now. */
export async function refresh({ orgId, p }) { if (p?.xStatus !== "TRACKING") return p; return (await trackOne({ orgId, p }).catch(() => null)) || load(orgId, p._id); }

/** A failed action can be closed by a person once they have looked at it. */
/** An answer that stayed unknown this long can be settled by a person. No command can still be running by then (25 seconds at most). */
export const SETTLE_MS = 15 * 60 * 1000;
export const maySettle = (p, now = Date.now()) => p.xStatus === "UNCERTAIN" && now - Date.parse(p.updatedAt || p.decision?.at || 0) > SETTLE_MS;
/** Closes a failed action, or one whose result stayed unknown: the record is looked for once more, and only when there is none may a
 *  person close it, with a note about what they checked. */
export async function closeFailed({ orgId, membership, email, proposalId, note }) {
  const p = await getProposal({ orgId, membership, proposalId }); if (!p) return missingAction(); const no = approveObjection(membership, p, await getErxSettings(orgId)); if (no) return fail(no, 403, "NOT_ALLOWED");
  const from = p.xStatus; const unknown = from === "UNCERTAIN"; if (from !== "FAILED" && !unknown) return fail("Only a failed action can be closed.", 409); const c = await col();
  if (unknown) {
    const found = await getAction(p.command.type).find({ orgId, operationId: p.intent.operationId }); if (found) return finish({ orgId, p, receipt: found, actor: { email: p.intent.by }, how: "Found when a person looked into it" });
    if (!maySettle(p)) return fail("Inaya is still checking this one. You can close it when it stays unknown for 15 minutes.", 409, "STILL_CHECKING"); if (!clean(note)) return fail("Write what you checked.", 400, "NOTE_REQUIRED"); await releaseAllowance({ orgId, operationId: p.intent.operationId });
  }
  const u = await c.findOneAndUpdate({ _id: p._id, xStatus: from }, { $set: { xStatus: "CLOSED", closedAt: nowIso(), updatedAt: nowIso(), outcome: { state: "NOT_DONE", label: "Not done", detail: clean(note) || "Closed by a person.", achieved: false, checkedAt: nowIso(), by: email } }, $unset: { xKey: "" }, $push: { history: event(email, "CLOSED", note) } }, { returnDocument: "after" });
  if (u) await auditAction({ orgId, recordId: p._id, actorEmail: email, action: "ACTION_CLOSED", previousState: from, newState: "CLOSED", metadata: { number: p.number, ...(unknown ? { operationId: p.intent.operationId, settledByHand: true } : {}) } }); return { proposal: u || p };
}

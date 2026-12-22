// src/lib/erx/pilot.js -- Inaya's own view of the Action Inbox: which companies take part, whether anything needs attention, and
// looking up one action by its number (docs/erx/runbook.md). Support sees numbers, states and times, never a company's titles,
// amounts, customers or evidence. Switching a company on changes one switch: every workflow stays off until its owner turns it on.
import { getOrgCollections } from "../orgs.js";
import { ccol, K, FLAG, oid, sid, nowIso, fail, clean, getErxSettings, auditAction } from "./store.js";
import { erxLevel, bought } from "./levels.js";
import { getWorkflow } from "./registry.js";
import { metrics } from "./inbox.js";

const SUPPORT = { role: "owner", email: null, departmentIds: [] }; // only for counting; no record is returned with it
const LEVEL = { plus: "Action Inbox Plus", core: "Action Inbox" };

async function row(org) {
  const orgId = sid(org._id); const [{ companyRegister }, settings, m] = [await import("./register.js"), await getErxSettings(orgId), await metrics({ orgId, membership: SUPPORT, days: 30 })]; const reg = companyRegister({ org, settings }); const c = await ccol(); const raw = await c.findOne({ orgId: org._id, kind: K.settings }, { projection: { lastScanAt: 1 } });
  const modes = {}; for (const w of Object.values(settings.workflows || {})) if (w.mode && w.mode !== "OFF") modes[w.mode] = (modes[w.mode] || 0) + 1;
  return { orgId, name: org.name, demo: !!org.isDemo, plan: org.plan || null, on: org.features?.[FLAG] === true || (!!bought(org) && org.features?.[FLAG] !== false), how: bought(org) ? "bought" : "pilot", level: LEVEL[erxLevel(org)], agreedBy: org.erxPilot?.agreedBy || null, since: org.erxPilot?.at || null, stopped: !!settings.stop?.on, modes, modules: { on: reg.totals.enabled, of: reg.totals.available }, lastCheckedAt: raw?.lastScanAt || null,
    health: m.health, duplicates: m.duplicateWrites, held: m.heldForApproval, volume: m.volume, workflows: m.workflows.map(({ workflow, label, found, approved, automatic, dismissed, observed, failed, acceptance, medianMinutesToRequest, achieved, notAchieved, reasons }) => ({ workflow, label, found, approved, automatic, dismissed, observed, failed, acceptance, medianMinutesToRequest, achieved, notAchieved, reasons })) };
}

/** Every company that takes part (or took part). Demo copies are counted, not listed. */
export async function pilots() {
  const { orgs } = await getOrgCollections(); const q = { $or: [{ [`features.${FLAG}`]: { $exists: true } }, { "addOns.actions": true }, { "addOns.actionsPlus": true }] };
  const list = await orgs.find({ ...q, isDemo: { $ne: true } }).sort({ name: 1 }).limit(200).toArray(); const companies = []; for (const o of list) companies.push(await row(o)); // eslint-disable-line no-await-in-loop
  const bad = (x) => x.on && (x.health.stuck > 0 || x.health.uncertain > 0 || x.health.failed > 0 || x.duplicates > 0 || (x.lastCheckedAt && Object.keys(x.modes).length && Date.now() - Date.parse(x.lastCheckedAt) > 2 * 3600000));
  return { companies: companies.map((x) => ({ ...x, attention: !!bad(x) })), demoCopies: await orgs.countDocuments({ ...q, isDemo: true }) };
}

const find = async (company) => { const { orgs } = await getOrgCollections(); const s = clean(company, 120); if (!s) return null; if (/^[0-9a-f]{24}$/i.test(s)) return orgs.findOne({ _id: oid(s) }); const list = await orgs.find({ ownerEmail: s.toLowerCase(), isDemo: { $ne: true } }).limit(2).toArray(); return list.length === 1 ? list[0] : list.length ? { many: true } : null; };

/** Switches one company's part in the pilot on or off. Off keeps every record and stops all new work at once. */
export async function setPilot({ company, enabled, agreedBy, actor }) {
  const org = await find(company); if (!org) return fail("No company with that id or owner email.", 404); if (org.many) return fail("That owner has more than one company. Use the company id."); if (org.isDemo) return fail("Demo copies have it already.");
  const who = clean(agreedBy, 120); if (enabled && !who) return fail("Write who at the company agreed to the pilot."); const { orgs } = await getOrgCollections(); const at = nowIso();
  await orgs.updateOne({ _id: org._id }, { $set: { [`features.${FLAG}`]: !!enabled, ...(enabled ? { erxPilot: { agreedBy: who, at, by: actor } } : { "erxPilot.endedAt": at, "erxPilot.endedBy": actor }), updatedAt: at } });
  await auditAction({ orgId: sid(org._id), actorEmail: actor, action: enabled ? "ACTION_INBOX_PILOT_STARTED" : "ACTION_INBOX_PILOT_ENDED", metadata: enabled ? { agreedBy: who } : {} }); return { ok: true, company: await row(await orgs.findOne({ _id: org._id })) };
}

/** One action by its number, or by the number or id of the record it made: what happened, when and by whom. */
export async function trace({ company, q }) {
  const org = await find(company); if (!org || org.many) return fail("No single company with that id or owner email.", 404); const s = clean(q, 60); if (!s) return fail("Enter an action or record number."); const c = await ccol();
  const rows = await c.find({ orgId: org._id, kind: K.proposal, $or: [{ number: s.toUpperCase() }, { "receipt.number": { $in: [s, s.toUpperCase()] } }, { "receipt.id": s }, { "intent.operationId": s }] }).sort({ version: -1 }).limit(20).toArray();
  return { company: org.name, items: rows.map((p) => ({ number: p.number, version: p.version, workflow: getWorkflow(p.workflow)?.label || p.workflow, rule: p.rule || null, state: p.xStatus, foundAt: p.detectedAt, decision: p.decision ? { kind: p.decision.kind, by: p.decision.by, at: p.decision.at } : null, operationId: p.intent?.operationId || null, attempts: p.intent?.attempt || 0, receipt: p.receipt ? { type: p.receipt.type, number: p.receipt.number, id: p.receipt.id || null, at: p.receipt.createdAt } : null, error: p.error ? { code: p.error.code, at: p.error.at } : null, outcome: p.outcome?.label || null, policy: p.policyStamp && p.policyStamp !== "none" ? p.policyStamp : null, history: (p.history || []).map((h) => ({ at: h.at, by: h.by, event: h.event })) })) };
}

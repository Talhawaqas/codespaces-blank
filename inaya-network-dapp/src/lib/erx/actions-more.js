// src/lib/erx/actions-more.js -- actions any module can use after approval: tell people, write to a customer or supplier, start
// one of the company's own automations, and the small fixes a module already has a button for.
//
// Same contract as actions.js. Because these services don't all keep an operation id themselves, every run is noted first in one
// row (kind x_op, unique per operation): a second attempt finds the finished result, or looks whether the record already changed.
//   record.fix   decides or switches something off: always a person, never a rule (delegation.js has no kind for it)
//   job.retry    runs something again that already was the company's own: a rule may do it inside its limits
import { getOrgCollections } from "../orgs.js";
import { canManageOrg, canAccessDepartment } from "../orgGates.js";
import { logOrgActivity } from "../org-activity-log.js";
import { ccol, K, oid, sid, fail, nowIso, memberByEmail, isKeyConflict } from "./store.js";
import { isId, str, optional, shape, receipt } from "./action-kit.js";
import { deliver, isAddress, LEFT } from "./mail.js";
import { runTwin, SCENARIOS } from "./twin.js";

const VIEW = (v) => typeof v === "string" && /^[A-Za-z0-9]{1,40}$/.test(v); const LINK = { view: VIEW, section: optional((v) => str(v, 40)), recordId: optional((v) => str(v, 80)) };
const linkOf = (a) => ({ view: a.view, section: a.section || null, id: a.recordId || null });
const REF = (id) => sid(id).slice(-6).toUpperCase();

// ---------------------------------------------------------------- one row per run
const rowOf = async (orgId, operationId) => (await ccol()).findOne({ orgId: oid(orgId), kind: K.op, xKey: `op:${operationId}` });
/** Notes the run, does it once, notes the result. `already()` answers whether an interrupted earlier attempt did reach the record. */
async function once({ orgId, operationId, type, actorEmail, already = null, run }) {
  const c = await ccol(); const key = { orgId: oid(orgId), xKey: `op:${operationId}` }; let row = await rowOf(orgId, operationId); if (row?.receipt) return { receipt: row.receipt, duplicate: true };
  if (!row) { try { await c.insertOne({ ...key, kind: K.op, type, by: actorEmail, createdAt: nowIso() }); } catch (e) { if (!isKeyConflict(e)) throw e; } }
  else if (already) { const r = await already(); if (r) { await c.updateOne(key, { $set: { receipt: r, updatedAt: nowIso() } }); return { receipt: r, duplicate: true }; } }
  const r = await run(); if (r.error) { await c.deleteOne({ ...key, receipt: { $exists: false } }); return r; } // refused by the service: nothing happened
  await c.updateOne(key, { $set: { receipt: r.receipt, updatedAt: nowIso() } }); row = null; return { receipt: r.receipt };
}
const found = async ({ orgId, operationId }) => (await rowOf(orgId, operationId))?.receipt || null;
/** Services that throw say no with a status; everything else is unknown and goes back to the engine as such. */
const said = async (fn) => { try { return (await fn()) || {}; } catch (e) { if (e?.status && e.status < 500) return fail(e.message, e.status, e.code); throw e; } };

// ---------------------------------------------------------------- the fixes
const read1 = async (name, orgId, id, project) => { const c = await getOrgCollections(); return (c[name] || c.db.collection(name)).findOne({ _id: oid(id), orgId: oid(orgId) }, project ? { projection: project } : {}); };
const keyGone = async (orgId, id) => { const k = await read1("api_keys", orgId, id, { revokedAt: 1 }); return !k || !!k.revokedAt; };
const admin = (m) => (canManageOrg(m) ? null : fail("Only an owner or admin can do this.", 403));
/** ref: what the receipt is called. ok(): is the record in the wanted state? run(): the module's own service. */
export const FIXES = {
  "leave.approve": { label: "Approve the leave request", done: "Leave approved", detail: "The person was told and the days are booked.",
    ok: async (o, id) => (await read1("leaveRequests", o, id, { status: 1 }))?.status === "APPROVED",
    async run({ orgId, membership, actorEmail, id, origin }) {
      const r = await read1("leaveRequests", orgId, id); const e = r && await read1("employees", orgId, r.employeeId, { memberEmail: 1 }); if (e?.memberEmail && e.memberEmail.toLowerCase() === String(actorEmail).toLowerCase() && membership?.role !== "owner") return fail("This is your own request. Somebody else has to answer it.", 403, "SELF_APPROVAL");
      return (await import("../leave-workflow.js")).transitionLeaveRequest({ orgId, leaveRequestId: id, action: "approve", membership, actorEmail, note: `Action ${origin.actionNumber}` });
    } },
  "time.approve": { label: "Approve the time correction", done: "Correction approved", detail: "The hours are corrected on the timesheet.", ok: async (o, id) => (await read1("calendar_records", o, id, { status: 1 }))?.status === "APPROVED", run: async ({ orgId, membership, actorEmail, id, origin }) => (await import("../workforce/time.js")).decideCorrection({ orgId, membership, actorEmail, id, approve: true, note: `Action ${origin.actionNumber}` }) },
  "swap.approve": { label: "Approve the shift swap", done: "Swap approved", detail: "The rota shows the new person.", ok: async (o, id) => (await read1("calendar_records", o, id, { status: 1 }))?.status === "APPROVED", run: async ({ orgId, membership, actorEmail, id }) => (await import("../workforce/time.js")).decideSwap({ orgId, membership, actorEmail, id, approve: true }) },
  "booking.confirm": { label: "Confirm the booking", done: "Booking confirmed", detail: "The guest gets the normal confirmation.", ok: async (o, id) => ["CONFIRMED", "ARRIVED", "SEATED", "COMPLETED"].includes((await read1("calendar_records", o, id, { status: 1 }))?.status), run: async ({ orgId, membership, actorEmail, id }) => (await import("../hospitality/reservations.js")).transitionReservation({ orgId, membership, actorEmail, id, toStatus: "CONFIRMED" }) },
  "share.off": { label: "Switch the link off", done: "Link switched off", detail: "Nobody can open the file with it any more.", ok: async (o, id) => !!(await read1("documentShares", o, id, { revokedAt: 1 }))?.revokedAt, run: async ({ orgId, membership, actorEmail, id }) => (await import("../sharing/shares.js")).revokeShare({ orgId, shareId: id, membership, actorEmail }) },
  "key.remove": { label: "Remove the key", done: "Key removed", detail: "Nothing can connect with it any more.", ok: keyGone, run: async ({ orgId, membership, id }) => admin(membership) || (await import("../api-keys.js")).revokeApiKey({ orgId, apiKeyId: id }) },
  "powerbi.remove": { label: "Remove the connection", done: "Connection removed", detail: "The person can connect again at any time.", ok: keyGone, run: async ({ orgId, membership, actorEmail, id }) => admin(membership) || (await import("../analytics/oauth.js")).adminRevoke({ orgId, membership, actorEmail, grantId: id }) },
  "assistant.remove": { label: "Remove the connection", done: "Connection removed", detail: "The person can connect again at any time.", ok: keyGone, run: async ({ orgId, membership, actorEmail, id }) => admin(membership) || (await import("../mcp/policy.js")).adminRevoke({ orgId, membership, actorEmail, grantId: id }) },
  "portal.remind": { label: "Remind the customer", done: "Customer reminded", detail: "The normal reminder went out.", ok: null, async run({ orgId, membership, actorEmail, id }) { const { getSettings } = await import("../support/settings.js"); return (await import("../support/portalRequests.js")).remind({ orgId, settings: await getSettings(orgId), membership, actorEmail, requestId: id }); } },
};
export const RETRIES = {
  "webhook.resend": { label: "Send the messages again", done: "Messages queued again", detail: "Inaya sends them again now. If the other system still doesn't answer, this comes back.", ok: null,
    async run({ orgId, membership, actorEmail, id }) {
      const { redeliver } = await import("../webhooks/registry.js"); const { db } = await getOrgCollections(); const rows = await db.collection("org_webhook_deliveries").find({ orgId: oid(orgId), webhookId: oid(id), status: "DEAD" }, { projection: { _id: 1 } }).sort({ createdAt: 1 }).limit(50).toArray(); let n = 0; let last = null;
      for (const d of rows) { const r = await said(() => redeliver({ orgId, membership, actorEmail, deliveryId: sid(d._id) })); if (r.error) last = r; else n++; } return n || !last ? { n } : last;
    } },
  "automation.retry": { label: "Run it again from the failed step", done: "Automation started again", detail: "Finished steps aren't repeated.", ok: async (o, id) => !["FAILED", "EXPIRED"].includes((await read1("workflowExecutions", o, id, { status: 1 }))?.status), run: async ({ orgId, membership, actorEmail, id }) => (await import("../workflows/service.js")).retryExecution({ orgId, executionId: id, membership, actorEmail, wait: false }) },
  "document.retry": { label: "Make the document again", done: "Document made", detail: "It was made from the stored details, with the same number.", ok: async (o, id) => (await read1("generatedDocuments", o, id, { pipelineState: 1 }))?.pipelineState === "COMPLETE", run: async ({ orgId, membership, actorEmail, id }) => (await import("../documentAutomation/jobs.js")).retryDocument({ orgId, documentId: id, membership, actorEmail }) },
};
const doing = (table, label, word) => ({
  label, record: word, holdsCase: false, once: true,
  validate: shape({ op: (v) => Object.hasOwn(table, v), id: isId, name: (v) => str(v, 200), ...LINK }),
  async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
    const f = table[args.op]; const rc = () => receipt("CHANGE", args.id, `${f.done}: ${args.name}`.slice(0, 120), linkOf(args), { op: args.op });
    return once({ orgId, operationId, type: args.op, actorEmail, already: f.ok ? async () => ((await f.ok(orgId, args.id)) ? rc() : null) : null, run: async () => { const r = await said(() => f.run({ orgId, membership, actorEmail, id: args.id, origin })); return r.error ? fail(r.error, r.status || 409, r.code) : { receipt: rc() }; } });
  },
  find: found,
  async read({ args }) { const f = table[args.op]; return { state: "DONE", label: f.done, detail: f.detail, closed: true, ok: true }; },
});

// ---------------------------------------------------------------- the actions
/** What the button says: the change itself ("Switch the link off"), not the kind of step. */
export const wordFor = (cmd) => (cmd?.type === "record.fix" ? FIXES[cmd.args?.op]?.label : null) || null;
export const MORE = {
  "record.fix": doing(FIXES, "Do it in the module", "change"),
  "job.retry": doing(RETRIES, "Run it again", "second run"),

  "people.notify": {
    label: "Tell people in Inaya", record: "message", once: true,
    validate: shape({ to: (v) => Array.isArray(v) && v.length > 0 && v.length <= 20 && v.every(isAddress) && new Set(v).size === v.length, title: (v) => str(v, 200), body: optional((v) => str(v, 1000)), urgent: (v) => typeof v === "boolean", ...LINK }),
    async execute({ orgId, actorEmail, args, operationId }) {
      return once({ orgId, operationId, type: "people.notify", actorEmail, run: async () => {
        const { createNotification } = await import("../notifications.js"); for (const email of args.to) await createNotification({ scope: "org", orgId: sid(orgId), targetEmail: email, category: "business", severity: args.urgent ? "warning" : "info", type: "erx.rule", title: args.title, body: args.body || "", sourceModule: "erx", sourceId: args.recordId || operationId, actionUrl: `/business?view=${args.view}`, dedupeKey: `tell:${operationId}:${email}` });
        return { receipt: receipt("MESSAGE", oid(operationId.split(":").pop()) || operationId, `Message to ${args.to.length === 1 ? args.to[0] : `${args.to.length} people`}`, linkOf(args)) };
      } });
    },
    find: found, async read({ args }) { return { state: "TOLD", label: "People were told", detail: `${args.to.length === 1 ? args.to[0] : `${args.to.length} people`} got it in Inaya.`, closed: true, ok: true }; },
  },

  "message.send": {
    label: "Send the email", record: "email", once: true,
    validate: shape({ source: (v) => str(v, 40), to: isAddress, subject: (v) => str(v, 200), text: (v) => str(v, 5000), replyTo: optional(isAddress), company: (v) => str(v, 80), name: (v) => str(v, 200), ...LINK, recordId: isId }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const { recipient } = await import("./own-sources.js"); const who = await recipient({ orgId, source: args.source, recordId: args.recordId }); if (!who || who.email !== args.to) return fail("The address on the record changed in the meantime.", 409, "CHANGED");
      if (who.departmentId && !canAccessDepartment(membership, who.departmentId) && !canManageOrg(membership)) return fail("You don't have access to this record's department.", 403);
      return once({ orgId, operationId, type: "message.send", actorEmail, run: async () => {
        const d = await deliver({ to: args.to, subject: args.subject, text: args.text, replyTo: args.replyTo, company: args.company, operationId, orgId }); if (d.error) return d;
        if (who.contactId) await logContact({ orgId, who, actorEmail, args, operationId, origin }); // the customer's file shows it, so nobody writes twice
        return { receipt: receipt("EMAIL", args.recordId, `Email to ${args.to}`, linkOf(args), { mail: d.state }) };
      } });
    },
    find: found, async read({ receipt: rc, args }) { return { state: "SENT", label: rc.mail === "DEMO" ? "Demo: nothing left Inaya" : "Email sent", detail: `${LEFT[rc.mail] || "Sent"} (${args.to}).`, closed: true, ok: true }; },
  },

  "twin.check": {
    label: "Run a What-If check", record: "check", once: true,
    validate: shape({ scenario: (v) => SCENARIOS.includes(v), entityId: (v) => str(v, 200), name: (v) => str(v, 200), ask: (v) => str(v, 200), days: optional((v) => Number.isInteger(v) && v > 0 && v <= 180), ...LINK }),
    async execute({ orgId, membership, actorEmail, args, operationId }) {
      return once({ orgId, operationId, type: "twin.check", actorEmail, run: async () => { const r = await said(() => runTwin({ orgId, membership, actorEmail, ...args })); return r.error ? r : { receipt: receipt("SIMULATION", r.simulationId, `What-If ${String(r.simulationId).slice(-6).toUpperCase()}`, { view: "whatIf", section: null, id: String(r.simulationId) }, { lines: r.lines, impact: r.impact }) }; } });
    },
    find: found, async read({ receipt: rc, args }) { return { state: rc.impact ? "IMPACT" : "NO_IMPACT", label: rc.impact ? "What-If: records would be hit" : "What-If: nothing would be hit", detail: `${args.ask} ${rc.lines.join(". ")}.`, closed: true, ok: true }; },
  },

  "automation.start": {
    label: "Start an automation", record: "automation run", once: true,
    validate: shape({ workflowId: isId, name: (v) => str(v, 200), input: (v) => !!v && typeof v === "object" && !Array.isArray(v) && JSON.stringify(v).length <= 8000 }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const { executeWorkflow } = await import("../workflows/service.js"); const r = await executeWorkflow({ orgId, id: args.workflowId, membership, actorEmail, mode: "production", payload: { ...args.input, action: origin.actionNumber }, idempotencyKey: operationId, wait: false });
      if (r.error) return fail(r.error, r.status || 409, r.code); return { receipt: await this.find({ orgId, operationId }), duplicate: !!r.duplicate };
    },
    async find({ orgId, operationId }) { const { workflowExecutions } = await getOrgCollections(); const e = await workflowExecutions.findOne({ orgId: oid(orgId), idempotencyKey: operationId }, { projection: { createdAt: 1 } }); return e ? { ...receipt("AUTOMATION_RUN", e._id, `Run ${REF(e._id)}`, { view: "workflows", section: "executions", id: sid(e._id) }), createdAt: e.createdAt } : null; },
    async read({ orgId, receipt: rc, args }) {
      const e = await read1("workflowExecutions", orgId, rc.id, { status: 1 }); if (!e) return { state: "MISSING", label: "Run not found", detail: "The run isn't kept any more.", closed: true, ok: false };
      if (e.status === "COMPLETED") return { state: "RAN", label: "Automation finished", detail: `"${args.name}" ran to the end.`, closed: true, ok: true };
      if (["FAILED", "EXPIRED", "CANCELLED"].includes(e.status)) return { state: "RUN_FAILED", label: "Automation didn't finish", detail: `"${args.name}" stopped. Automations shows the step.`, closed: true, ok: false };
      return { state: "RUNNING", label: "Automation is running", detail: `"${args.name}" was started.`, closed: false };
    },
  },
};
async function logContact({ orgId, who, actorEmail, args, operationId, origin }) {
  const { crmActivities } = await getOrgCollections(); const at = nowIso(); if (await crmActivities.findOne({ orgId: oid(orgId), operationId }, { projection: { _id: 1 } })) return;
  await crmActivities.insertOne({ orgId: oid(orgId), contactId: who.contactId, departmentId: who.departmentId || null, dealId: who.dealId || null, type: "EMAIL", subject: args.subject, body: args.text, at, durationMinutes: null, createdByEmail: actorEmail, createdAt: at, operationId, origin });
  await logOrgActivity({ orgId: oid(orgId), recordType: "CRM_CONTACT", recordId: who.contactId, actorEmail, action: "EMAIL_SENT", previousState: null, newState: null, metadata: { action: origin.actionNumber } }).catch(() => {});
}

/** The part of the command gate that needs the database: people are members, the address is the record's own, the automation is live. */
export async function checkMore({ orgId, type, args: x }) {
  if (type === "people.notify") { for (const e of x.to) if (!(await memberByEmail(orgId, e))) return `${e} isn't an active member of this company.`; }
  if (type === "message.send") { const { recipient } = await import("./own-sources.js"); const w = await recipient({ orgId, source: x.source, recordId: x.recordId }); if (!w) return "That record has no email address."; if (w.email !== x.to) return "That isn't the address on the record."; }
  if (type === "automation.start") { const w = await read1("workflows", orgId, x.workflowId, { status: 1, deletedAt: 1, published: 1 }); if (!w || w.deletedAt || w.status !== "ACTIVE" || !w.published) return "That automation isn't switched on."; }
  return null;
}

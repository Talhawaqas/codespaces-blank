// src/lib/notify/router.js
//
// Smart notifications (Competitive Expansion SOW workstream V, NOTIFY-001): one place that turns an EVENT into notifications on the right CHANNELS for each
// person, extending the existing in-app subsystem (src/lib/notifications.js). Channels: in-app, email, push, desktop, webhook.
//   in-app   the notification feed (delivered by createNotification, deduped).
//   email    via the existing email sender with the organization's branding.
//   push     NOT_CONFIGURED: this deployment has no mobile push credentials (APNs/FCM through Expo). The router records the intent and the state; when a
//            push adapter is configured it sends a generic text only.
//   desktop  the desktop app shows the same feed; recorded as delivered-to-feed.
//   webhook  only for events that have a registry equivalent (see WEBHOOK_TYPE).
// PRIVACY: an event may carry `protectedContent` (file names, titles, anything from a confidential context). Channels differ in trust: in-app and desktop
// are authenticated surfaces; email, push and webhook are not. Protected details are NEVER placed in a lower-trust channel; those get the generic text.
// Preferences are per person and per event with documented defaults. Collections: notification_prefs, notification_deliveries.

import { getOrgCollections, toObjectId } from "../orgs.js";
import { createNotification } from "../notifications.js";
import { sendEmail } from "../email.js";
import { brandedEmail } from "../branding/branding.js";
import { finishLater } from "../finishLater.js";

export const CHANNELS = ["inApp", "email", "push", "desktop", "webhook"];
const HIGH_TRUST = new Set(["inApp", "desktop"]);
/** event -> label, defaults, severity, and the registry webhook type (if any). `generic` is the text safe for any channel. */
export const EVENTS = {
  // Company license notices (License Manager SOW 14). The e-mail copy is mandatory and sent by src/lib/licensing/notices.js,
  // so this event only puts the in-app notice in front of Owners and Admins.
  "billing.license": { label: "Billing and license notices", defaults: { inApp: true }, severity: "warning", generic: "There is a notice about your Business OS subscription. Open Billing for details." },
  // Sovereign Infrastructure Fabric SOW §123
  "infra.node_revoked": { label: "An infrastructure node was revoked", defaults: { inApp: true, email: true }, severity: "warning", generic: "An infrastructure node's certificate was revoked." },
  "infra.operation_failed": { label: "An infrastructure operation failed", defaults: { inApp: true }, severity: "warning", generic: "A compute/network/storage operation failed on one of your nodes." },
  "file.shared": { label: "A file is shared with me", defaults: { inApp: true, email: true }, severity: "info", generic: "A file was shared with you." },
  "file.changed": { label: "A file I follow changed", defaults: { inApp: true }, severity: "info", generic: "A file you follow was changed." },
  "file.locked": { label: "A file is locked", defaults: { inApp: true }, severity: "info", generic: "A file was locked for editing." },
  "file.unlocked": { label: "A file is unlocked", defaults: { inApp: true }, severity: "info", generic: "A file was unlocked." },
  "share.expiring": { label: "A share link is about to expire", defaults: { inApp: true, email: true }, severity: "warning", generic: "A share link you created expires soon." },
  "share.revoked": { label: "A share link was revoked", defaults: { inApp: true }, severity: "info", generic: "A share link was revoked.", webhook: "share.revoked" },
  "dlp.blocked": { label: "An action was blocked by data protection", defaults: { inApp: true, email: true }, severity: "warning", generic: "A data protection rule blocked an action.", webhook: "dlp.decision" },
  "classification.changed": { label: "A file's classification changed", defaults: { inApp: true }, severity: "info", generic: "A file's classification changed." },
  "governance.review": { label: "Documents need a retention review", defaults: { inApp: true, email: true }, severity: "info", generic: "Some documents reached the end of their retention period." },
  "backup.failed": { label: "A backup failed", defaults: { inApp: true, email: true, desktop: true }, severity: "warning", generic: "A backup run failed.", webhook: "backup.event" },
  // Hosted NAS watchdog (src/lib/nas/watchdog.js): scheduled snapshots/backups overdue, i.e. the on-host NAS worker likely stopped.
  "nas.schedule_stale": { label: "Scheduled NAS snapshots or backups stopped running", defaults: { inApp: true, email: true }, severity: "warning", generic: "Scheduled NAS snapshots or backups have stopped running. The NAS worker on your appliance host may be down; open NAS in Inaya for details." },
  "resilience.failed": { label: "A resilience test failed", defaults: { inApp: true, email: true }, severity: "critical", generic: "A resilience test failed.", webhook: "resilience.event" },
  "chat.message": { label: "New chat message", defaults: { inApp: true, push: true, desktop: true }, severity: "info", generic: "You have a new message." },
  "note.shared": { label: "A note is shared with me", defaults: { inApp: true, email: false }, severity: "info", generic: "A secure note was shared with you." },
  "workflow.approval": { label: "A workflow needs my approval", defaults: { inApp: true, email: true }, severity: "info", generic: "A workflow is waiting for your approval.", webhook: "workflow.event" },
  "vdr.invitation": { label: "I was invited to a data room", defaults: { email: true }, severity: "info", generic: "You were invited to a secure data room." },
  "customer.upload": { category: "external_share", label: "A customer uploaded a file", defaults: { inApp: true, email: true }, severity: "info", generic: "Someone uploaded a file to your request.", webhook: "file_request.received" },
  "gateway.offline": { label: "A gateway went offline", defaults: { inApp: true, email: true }, severity: "warning", generic: "A gateway in your network has stopped reporting.", webhook: "gateway.event" },
  "security.mfa_required": { label: "My company asks for an authenticator app", defaults: { inApp: true, email: true }, severity: "warning", generic: "Your company asks everyone to use an authenticator app. Open Security in Business OS to set it up." },
  "device.revoked": { label: "A device was removed or blocked", defaults: { inApp: true, email: true }, severity: "warning", generic: "A device on your account was removed or blocked.", webhook: "device.revoked" },
  "security.incident": { label: "A security incident was detected", defaults: { inApp: true, email: true, push: true, desktop: true }, severity: "critical", generic: "Unusual activity was detected. Review it in Inaya.", webhook: "ransomware.signal" },
  "meeting.invitation": { label: "I'm invited to a meeting", defaults: { inApp: true, email: true }, severity: "info", generic: "You're invited to a meeting." },
  "meeting.participant_waiting": { label: "Someone is waiting to join my meeting", defaults: { inApp: true, desktop: true }, severity: "info", generic: "Someone is waiting in your meeting's lobby." },
  "meeting.admitted": { label: "I was admitted to a meeting", defaults: { inApp: true, desktop: true }, severity: "info", generic: "You were admitted to a meeting." },
  // Business OS gap closure, Batch 1 — Business Operations
  "task.assigned": { label: "A task is assigned to me", defaults: { inApp: true }, severity: "info", generic: "A task was assigned to you." },
  "task.due_soon": { label: "A task of mine is due tomorrow", defaults: { inApp: true }, severity: "info", generic: "One of your tasks is due tomorrow." },
  "task.overdue": { label: "A task of mine is overdue", defaults: { inApp: true }, severity: "warning", generic: "One of your tasks is overdue." },
  "procurement.approval": { category: "approval", label: "A purchase request or order needs my approval", defaults: { inApp: true, email: true }, severity: "info", generic: "A purchase request or purchase order is waiting for your approval." },
  "procurement.decided": { label: "My purchase request or order was decided", defaults: { inApp: true }, severity: "info", generic: "A purchase request or purchase order you submitted was decided." },
  "leave.approval": { category: "approval", label: "A leave request needs my approval", defaults: { inApp: true, email: true }, severity: "info", generic: "A leave request is waiting for your approval." },
  "leave.decided": { label: "My leave request was decided", defaults: { inApp: true }, severity: "info", generic: "Your leave request was decided." },
  // Quality-Controlled Inventory & ATP SOW 4.10: inspection queue and quality / availability alerts (deduplicated).
  "quality.inspection": { category: "approval", label: "Quality: an inspection is waiting or needs my approval", defaults: { inApp: true, email: true }, severity: "info", generic: "A quality inspection needs attention." },
  "quality.alerts": { label: "Quality: holds, expiry, orders at risk, supplier failures, low ATP", defaults: { inApp: true, email: true }, severity: "warning", generic: "There is a stock quality or availability alert." },
  "inventory.reorder_drafted": { label: "A reorder request was drafted for low stock", defaults: { inApp: true }, severity: "info", generic: "A reorder purchase request was drafted for a low-stock product." },
  // ERX (src/lib/erx/alerts.js sends these itself: one message for several actions, push and email without details).
  "erx.decision": { category: "approval", label: "ERX: an action needs my decision, or didn't go through", defaults: { inApp: true, push: true, email: true }, severity: "info", generic: "An action is waiting for your decision." },
  "erx.daily": { category: "approval", label: "ERX: one email a day with what still waits for me", defaults: { email: true }, severity: "info", generic: "Actions are waiting for your decision." },
  "erx.shift": { label: "ERX: an open shift is offered to me", defaults: { inApp: true, push: true, email: true }, severity: "info", generic: "An open shift is offered to you." },
  // Manage Orders SOW 10.5 / 16: technicians and managers choose where job updates reach them (lock-screen push included).
  "ops.jobs": { label: "Manage Orders: my jobs (new, changed, rework, instructions)", defaults: { inApp: true, push: true }, severity: "info", generic: "There is an update on one of your jobs." },
  "ops.review": { label: "Manage Orders: items to review and parts requests (managers)", defaults: { inApp: true, push: true }, severity: "warning", generic: "There is a Manage Orders item to review." },
  "ops.cheques": { label: "Manage Orders: cheque approvals", defaults: { inApp: true }, severity: "info", generic: "A cheque needs attention." },
};

let indexed = false;
async function cols() { const c = await getOrgCollections(); const prefs = c.db.collection("notification_prefs"); const deliveries = c.db.collection("notification_deliveries"); if (!indexed) { await Promise.all([prefs.createIndex({ orgId: 1, email: 1 }, { unique: true }), deliveries.createIndex({ createdAt: 1 }, { expireAfterSeconds: 30 * 86400 })]); indexed = true; } return { c, prefs, deliveries }; }
const norm = (e) => String(e || "").trim().toLowerCase();
// Event names contain dots, which Mongo reads as nested paths; they are stored with "~" in their place.
const ek = (event) => String(event).replaceAll(".", "~");

/** Effective preference for one person and event: their choice, else the documented default. */
export function resolveChannels(event, stored) {
  const def = EVENTS[event]?.defaults || {}; const mine = stored?.[ek(event)] || {}; const out = {};
  for (const ch of CHANNELS) out[ch] = ch in mine ? !!mine[ch] : !!def[ch]; if (!EVENTS[event]?.webhook) out.webhook = false; return out;
}
export async function getPrefs({ orgId, email }) {
  const { prefs } = await cols(); const row = await prefs.findOne({ orgId: toObjectId(orgId), email: norm(email) });
  return { catalog: Object.entries(EVENTS).map(([key, e]) => ({ key, label: e.label, webhook: !!e.webhook, defaults: e.defaults })), channels: CHANNELS, prefs: Object.fromEntries(Object.keys(EVENTS).map((k) => [k, resolveChannels(k, row?.events)])), pushStatus: pushConfigured() ? "CONFIGURED" : "NOT_CONFIGURED" };
}
export async function setPrefs({ orgId, email, changes }) {
  const { prefs } = await cols(); const set = {};
  for (const [event, chs] of Object.entries(changes || {})) { if (!EVENTS[event]) throw Object.assign(new Error(`Unknown event "${event}".`), { status: 400 }); for (const [ch, on] of Object.entries(chs || {})) { if (!CHANNELS.includes(ch)) throw Object.assign(new Error(`Unknown channel "${ch}".`), { status: 400 }); if (ch === "webhook" && !EVENTS[event].webhook) throw Object.assign(new Error("That event has no webhook equivalent."), { status: 400 }); set[`events.${ek(event)}.${ch}`] = !!on; } }
  if (Object.keys(set).length) await prefs.updateOne({ orgId: toObjectId(orgId), email: norm(email) }, { $set: set }, { upsert: true }); return getPrefs({ orgId, email });
}
const pushConfigured = () => !!(process.env.EXPO_ACCESS_TOKEN || process.env.FCM_SERVER_KEY || process.env.APNS_KEY_ID);

/**
 * Notify one person (or, with targetEmail null, every member) about an event.
 *   title/body : may include protected detail (shown only in high-trust channels when protectedContent is true)
 *   generic    : optional override of the catalog's safe text
 */
export async function notifyEvent({ orgId, event, targetEmail = null, audience = "all", title, body, link = null, sourceId = null, dedupeKey, protectedContent = true, orgName = "Inaya", sender = sendEmail }) {
  const ev = EVENTS[event]; if (!ev) throw new Error(`Unknown notification event "${event}".`);
  const { c, prefs, deliveries } = await cols(); const recipients = targetEmail ? [norm(targetEmail)] : (await c.orgMembers.find({ orgId: toObjectId(orgId), status: "active", ...(audience === "admins" ? { role: { $in: ["owner", "admin"] } } : {}) }).project({ email: 1 }).toArray()).map((m) => norm(m.email));
  // The company name is only needed for e-mail, so it is looked up alongside the preference reads below rather than before them
  // (SQA 17 Nov 2026: one fewer sequential database round trip on every in-app notification, e.g. each chat message).
  const orgNameP = orgName !== "Inaya" ? Promise.resolve(orgName) : c.orgs.findOne({ _id: toObjectId(orgId) }, { projection: { name: 1 } }).then((d) => d?.name || "Inaya", () => "Inaya");
  const results = [];
  for (const email of recipients) {
    const row = await prefs.findOne({ orgId: toObjectId(orgId), email }); const ch = resolveChannels(event, row?.events);
    const safeTitle = protectedContent ? ev.generic : title || ev.generic; const safeBody = protectedContent ? "Open Inaya to see the details." : body || "";
    const rec = (channel, state, extra = {}) => results.push({ email, channel, state, ...extra });
    if (ch.inApp || ch.desktop) { try { await createNotification({ scope: "org", orgId, targetEmail: email, category: ev.category || event.split(".")[0], severity: ev.severity, type: event, title: title || ev.generic, body: body || "", sourceModule: "notify", sourceId, actionUrl: link, metadata: { channels: [ch.inApp && "inApp", ch.desktop && "desktop"].filter(Boolean) }, dedupeKey: `${dedupeKey}:${email}` }); if (ch.inApp) rec("inApp", "DELIVERED"); if (ch.desktop) rec("desktop", "DELIVERED_TO_FEED"); } catch (e) { rec("inApp", "FAILED", { error: String(e.message).slice(0, 80) }); } }
    if (ch.email) {
      try { const m = await brandedEmail({ orgId, orgName: await orgNameP, title: safeTitle, lines: safeBody ? [safeBody] : [], ctaUrl: link ? new URL(link, process.env.NEXT_PUBLIC_APP_URL || "https://inaya.network").href : null, ctaLabel: "Open in Inaya" }); const r = await sender({ to: email, subject: safeTitle, html: m.html, text: m.text }); rec("email", r?.sent === false ? "NOT_CONFIGURED" : "SENT", r?.sent === false ? { reason: r.reason } : {}); } catch (e) { rec("email", "FAILED", { error: String(e.message).slice(0, 80) }); }
    }
    if (ch.push) rec("push", pushConfigured() ? "QUEUED" : "NOT_CONFIGURED", { note: pushConfigured() ? "A generic text would be sent." : "No push credentials are configured for this deployment." });
    if (ch.webhook && ev.webhook) { finishLater(import("../webhooks/registry.js").then((m) => m.emitWebhookEvent({ orgId, type: ev.webhook, eventId: `notify:${dedupeKey}`, data: { event, recipient: email, generic: ev.generic } })).catch(() => {})); rec("webhook", "QUEUED"); }
  }
  try { if (results.length) await deliveries.insertOne({ orgId: toObjectId(orgId), event, dedupeKey, createdAt: new Date(), results: results.map(({ email, channel, state }) => ({ email, channel, state })) }); } catch { /* history is best effort */ }
  return { results };
}
export { HIGH_TRUST };

// src/lib/erx/alerts.js -- telling people that ERX needs them (founder decision 22 Dec 2026: phone, email, in the app).
//
//   straight away   urgent actions, and work that didn't go through: in the app, on the phone and by email
//   in the day      everything else: in the app and on the phone, between 08:00 and 20:00 where the company is
//   once a day      one email with how much still waits, from 08:00, only when something does
//
// Only someone who may decide the action is told. Several new actions make one message. The lock screen and the inbox are
// not private places: a push or an email names the kind of work and the number of actions, never a customer, a person or an
// amount. Each person switches channels off under Notifications. Nothing can be approved from a message: it opens the action.
import { getOrgCollections } from "../orgs.js";
import { ccol, K, oid, sid, nowIso, isKeyConflict, getErxSettings, workflowSettings } from "./store.js";
import { getWorkflow } from "./registry.js";
import { visibleTo, approveObjection } from "./engine.js";
import { zonedDateKey, zonedParts } from "../engagement/time.js";
import { companyZone } from "./policies.js";

export const DAY_FROM = 8, DAY_TO = 20, MAX_PEOPLE = 200;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LINK = "/business?view=actionInbox";
let sendMail = null; /** Tests look at the email instead of sending it. */ export function __setAlertMail(fn) { sendMail = fn; }

async function channels(orgId, email, event) { const { getPrefs } = await import("../notify/router.js"); return getPrefs({ orgId, email }).then((p) => p.prefs[event]).catch(() => ({ inApp: true, push: true, email: true })); }

/** One message to one person over the channels that person keeps on. */
async function tell({ orgId, orgName, email, event, title, body, safeTitle, safeBody, link, data, key, severity = "info", mail = true, only = null }) {
  const ch = await channels(orgId, email, event); const out = {}; const on = (c) => ch[c] !== false && (!only || only.includes(c));
  if (on("inApp")) { const { createNotification } = await import("../notifications.js"); await createNotification({ scope: "org", orgId: sid(orgId), targetEmail: email, category: "approval", severity, type: event, title, body, sourceModule: "erx", sourceId: data?.actionId || null, actionUrl: link, dedupeKey: `${sid(orgId)}:${key}:${email}` }).then(() => { out.inApp = true; }).catch((e) => console.error("erx notice failed:", e?.name || "error")); }
  if (on("push")) { const { sendPush } = await import("../ops/core.js"); out.push = (await sendPush({ orgId, email, title: safeTitle, body: safeBody, data: { orgId: sid(orgId), ...data }, dedupeKey: key }).catch(() => ({ sent: 0 }))).sent > 0; }
  if (mail && on("email")) out.email = await mailTo({ orgId, orgName, email, title: safeTitle, line: safeBody, link, key });
  return out;
}
async function mailTo({ orgId, orgName, email, title, line, link, key }) {
  try {
    const { brandedEmail } = await import("../branding/branding.js"); const m = await brandedEmail({ orgId, orgName, title, lines: [line, "Open it to see the facts and decide. Nothing is done until someone approves."], ctaUrl: new URL(link, process.env.NEXT_PUBLIC_APP_URL || "https://www.inayanetwork.com").href, ctaLabel: "Open in Inaya" });
    const send = sendMail || (await import("../email.js")).sendEmail; const r = await send({ to: email, subject: title, html: m.html, text: m.text, idempotencyKey: `erx-alert:${sid(orgId)}:${key}:${email}`.slice(0, 250) }); return r?.sent !== false;
  } catch (e) { console.error("erx email failed:", e?.name || "error"); return false; }
}

const team = async (orgId) => { const { orgMembers } = await getOrgCollections(); return orgMembers.find({ orgId: oid(orgId), status: "active" }).limit(1000).toArray(); };
const decides = (m, p, settings) => visibleTo(m, p) && !approveObjection(m, p, settings);

/** After every check of a company: tells each person once about what is new for them, then the daily email. */
export async function alertCompany({ orgId, now = new Date() }) {
  const settings = await getErxSettings(orgId); const out = { people: 0, actions: 0, daily: 0 }; if (settings.stop?.on) return out; const c = await ccol(); const o = oid(orgId);
  const tz = await companyZone(orgId); const hour = zonedParts(now, tz).hour; const daytime = hour >= DAY_FROM && hour < DAY_TO;
  const asks = (p) => (p.xStatus === "OPEN" ? !!p.command && ["APPROVE", "POLICY"].includes(workflowSettings(settings, p.workflow).mode) : true);
  const fresh = (await c.find({ orgId: o, kind: K.proposal, xStatus: { $in: ["OPEN", "FAILED", "UNCERTAIN"] }, $or: [{ alertedAt: { $exists: false }, xStatus: "OPEN" }, { troubleAt: { $exists: false }, xStatus: { $in: ["FAILED", "UNCERTAIN"] } }] }, { projection: { evidence: 0, history: 0, workings: 0, alternatives: 0, preview: 0 } }).sort({ createdAt: 1 }).limit(300).toArray()).filter(asks);
  const due = fresh.filter((p) => daytime || p.priority === "URGENT" || p.xStatus !== "OPEN"); const mine = [];
  for (const p of due) { const f = p.xStatus === "OPEN" ? "alertedAt" : "troubleAt"; const r = await c.updateOne({ _id: p._id, xStatus: p.xStatus, [f]: { $exists: false } }, { $set: { [f]: now.toISOString() } }); if (r.modifiedCount) mine.push(p); }
  const today = zonedDateKey(now, tz); const daily = hour >= DAY_FROM && !(await c.findOne({ orgId: o, xKey: "alert:daily", day: today })); if (!mine.length && !daily) return out;
  const members = await team(orgId); const { orgs } = await getOrgCollections(); const orgName = (await orgs.findOne({ _id: o }, { projection: { name: 1 } }))?.name || "Inaya"; out.actions = mine.length; const mailed = new Set();
  if (mine.length) for (const m of members) {
    if (out.people >= MAX_PEOPLE) break; const list = mine.filter((p) => decides(m, p, settings)); if (!list.length) continue; out.people++;
    const urgent = list.filter((p) => p.priority === "URGENT" || p.xStatus !== "OPEN"); const one = list.length === 1 ? list[0] : null; const failed = one && one.xStatus !== "OPEN"; const label = one ? getWorkflow(one.workflow)?.label || "An action" : null; const key = `erx:${sid(list[0]._id)}:${list.length}:${one?.xStatus || "many"}`; if (urgent.length) mailed.add(m.email);
    await tell({ orgId, orgName, email: m.email, event: "erx.decision", severity: urgent.length ? "warning" : "info", key, mail: urgent.length > 0, link: one ? `${LINK}&record=${sid(one._id)}` : LINK, data: one ? { actionId: sid(one._id), type: "erx" } : { type: "erx" },
      title: one ? (failed ? `Didn't go through: ${one.title}` : one.title) : `${plural(list.length, "action")} wait for your decision`, body: one ? one.summary : list.slice(0, 3).map((p) => p.title).join(" · "),
      safeTitle: failed ? "An approved action needs a look" : one?.priority === "URGENT" ? "Urgent: a decision is waiting" : one ? "A decision is waiting for you" : `${plural(list.length, "decision")} waiting for you`, safeBody: one ? `${label} (${one.number})` : `${urgent.length ? `${plural(urgent.length, "is urgent", "are urgent")}. ` : ""}Open ERX to look at them.` });
  }
  if (daily) out.daily = await dailyEmails({ orgId, orgName, members, settings, today, skip: mailed });
  return out;
}

/** One email a day for whoever still has something to decide. The day is claimed first, so two checks never send it twice. */
async function dailyEmails({ orgId, orgName, members, settings, today, skip }) {
  const c = await ccol(); const o = oid(orgId);
  try { const r = await c.updateOne({ orgId: o, xKey: "alert:daily", day: { $ne: today } }, { $set: { day: today, updatedAt: nowIso() }, $setOnInsert: { orgId: o, kind: K.alert, xKey: "alert:daily" } }, { upsert: true }); if (!r.modifiedCount && !r.upsertedCount) return 0; } catch (e) { if (isKeyConflict(e)) return 0; throw e; }
  const open = (await c.find({ orgId: o, kind: K.proposal, xStatus: { $in: ["OPEN", "FAILED", "UNCERTAIN"] } }, { projection: { evidence: 0, history: 0, workings: 0, alternatives: 0, preview: 0 } }).limit(2000).toArray()).filter((p) => p.xStatus !== "OPEN" || ["APPROVE", "POLICY"].includes(workflowSettings(settings, p.workflow).mode)); let n = 0; if (!open.length) return 0;
  for (const m of members) {
    if (n >= MAX_PEOPLE) break; if (skip.has(m.email)) continue; const list = open.filter((p) => decides(m, p, settings)); if (!list.length) continue; const by = new Map(); for (const p of list) { const l = getWorkflow(p.workflow)?.label; by.set(l, (by.get(l) || 0) + 1); }
    if ((await channels(orgId, m.email, "erx.daily")).email === false) continue; n++;
    await mailTo({ orgId, orgName, email: m.email, title: `${plural(list.length, "decision")} waiting for you today`, line: [...by].slice(0, 8).map(([l, k]) => `${l}: ${k}`).join(". ") + ".", link: LINK, key: `daily:${today}` });
  }
  return n;
}

/** An open shift was offered: everyone asked hears it once. Accepting happens on the person's own shifts screen. */
export async function pushShiftOffer({ orgId, offer }) {
  const { orgs } = await getOrgCollections(); const orgName = (await orgs.findOne({ _id: oid(orgId) }, { projection: { name: 1 } }))?.name || "Inaya"; const id = sid(offer._id || offer.id); const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${offer.date}T00:00:00Z`)).replace(",", "");
  for (const email of (offer.to || []).slice(0, MAX_PEOPLE)) await tell({ orgId, orgName, email, event: "erx.shift", key: `shift:${id}`, link: "/business?view=workforce", data: { type: "shift_offer", offerId: id }, title: `Open shift at ${offer.branch} on ${day}`, body: "It is yours if you accept it first. You can also say no.", safeTitle: "An open shift is offered to you", safeBody: `On ${day}. Open your shifts to answer.` });
}

// src/lib/securityReview.js -- one place where the owner sees how well the company is protected, and what to do next.
//   score        plain checks, each with points. It measures this company's own settings; it is not a certificate or an audit.
//   connections  every key and connected app, who made it, when it was last used and when it ends. Never a secret.
//   conflicts    people whose roles let them do both halves of a job that two people should do
//   leavers      people who left but still have something open: access, a till shift, keys, tasks
//   weekly       a Monday email with the score, off until the owner switches it on
// No collection of its own: the history (one line a week) and the switch are on the company's record.
import { createHash } from "node:crypto";
import { getOrgCollections, toObjectId, normalizeEmail } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { logOrgActivity } from "./org-activity-log.js";
import { listSodRules } from "./segregation-of-duties.js";
import { isOutside } from "./outsideAccess.js";
import { KINDS } from "./commerce/store.js";

const DAY = 86400000; const fail = (error, status = 400) => ({ error, status }); const boss = (m) => (canManageOrg(m) ? null : fail("Only the owner or an admin can see this.", 403));
const low = (e) => String(e || "").trim().toLowerCase(); const ago = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / DAY : Infinity); const iso = (d) => (d ? new Date(d).toISOString() : null);

// ------------------------------------------------------------------------------------------------ keys and connected apps
const APPS = { microsoft_365: "Microsoft 365", google_workspace: "Google Workspace" }; const words = (id) => APPS[id] || String(id || "App").replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
/** Every working key and connection. `end` false: this one is managed on its own page (`view`). */
export async function connections({ orgId, membership }) {
  const no = boss(membership); if (no) return no; const { db, apiKeys, integrationConnections } = await getOrgCollections(); const o = toObjectId(orgId); const now = new Date().toISOString();
  const [keys, s3, hooks, apps, infra] = await Promise.all([
    apiKeys.find({ orgId: o, revokedAt: null }, { projection: { tokenHash: 0, refreshHash: 0, previousRefreshHashes: 0 } }).sort({ createdAt: -1 }).limit(500).toArray(),
    db.collection("s3_credentials").find({ ownerType: "org", ownerId: String(orgId), revokedAt: null }, { projection: { accessKeyId: 1, label: 1, scope: 1, createdByEmail: 1, createdAt: 1 } }).limit(200).toArray(),
    db.collection("org_webhooks").find({ orgId: o, deletedAt: null }, { projection: { url: 1, description: 1, createdBy: 1, createdAt: 1, active: 1 } }).limit(100).toArray(),
    integrationConnections.find({ orgId: o, status: { $ne: "DISABLED" } }, { projection: { providerId: 1, status: 1, ownerEmail: 1, createdAt: 1, updatedAt: 1, lastSyncAt: 1 } }).limit(100).toArray(),
    db.collection("infra_aws_credentials").find({ orgId: o, revokedAt: null }, { projection: { accessKeyId: 1, label: 1, createdByEmail: 1, createdAt: 1 } }).limit(100).toArray(),
  ]);
  const K = { support: "Customer support key", code: "Inaya Code key", oauth_grant: "Microsoft Power BI", mcp_grant: "AI assistant" }; const rows = [];
  for (const k of keys) {
    if (k.kind && !K[k.kind]) continue; if (k.expiresAt && k.expiresAt <= now) continue; const grant = k.kind === "oauth_grant" || k.kind === "mcp_grant";
    rows.push({ id: `${grant ? k.kind : "key"}:${k._id}`, type: K[k.kind] || "API key", name: k.kind === "mcp_grant" ? k.clientName || "AI assistant" : k.kind === "oauth_grant" ? "Power BI reports" : k.label || "API key", by: k.email || k.createdByEmail || null, at: iso(k.createdAt), lastUsed: iso(k.lastUsedAt), expires: iso(k.expiresAt), canWrite: grant ? (k.scopes || []).some((s) => /write|act/i.test(s)) : k.kind === "support" ? false : (k.scope || "full") !== "read", tracksUse: k.kind !== "code", noEnd: !grant && !k.expiresAt, end: true });
  }
  for (const c of s3) if (!c.scope?.expiresAt || c.scope.expiresAt > now) rows.push({ id: `s3:${c.accessKeyId}`, type: "Storage key", name: c.label || `${String(c.accessKeyId).slice(0, 8)}…`, by: c.createdByEmail, at: iso(c.createdAt), lastUsed: null, tracksUse: false, expires: iso(c.scope?.expiresAt), canWrite: !c.scope?.operations || c.scope.operations.some((x) => x !== "READ" && x !== "LIST"), noEnd: !c.scope?.expiresAt, end: true });
  for (const w of hooks) { let host = "a website"; try { host = new URL(w.url).host; } catch { /* shown without a name */ } rows.push({ id: `hook:${w._id}`, type: "Webhook", name: `Sends events to ${host}${w.active ? "" : " (paused)"}`, by: w.createdBy || null, at: iso(w.createdAt), lastUsed: null, tracksUse: false, expires: null, canWrite: false, end: true }); }
  for (const a of apps) rows.push({ id: `app:${a.providerId}`, type: "Connected app", name: words(a.providerId), by: a.ownerEmail || null, at: iso(a.createdAt), lastUsed: iso(a.lastSyncAt), tracksUse: !!a.lastSyncAt, expires: null, canWrite: null, end: true });
  for (const i of infra) rows.push({ id: `infra:${i._id}`, type: "Infrastructure key", name: i.label || "Infrastructure", by: i.createdByEmail || null, at: iso(i.createdAt), lastUsed: null, tracksUse: false, expires: null, canWrite: true, noEnd: true, end: false });
  const idle = (r) => r.tracksUse && ago(r.lastUsed || r.at) > 90;
  return { rows: rows.map((r) => ({ ...r, warn: idle(r) ? "Not used for 90 days" : r.noEnd ? "Never ends" : null })), isOwner: membership.role === "owner" };
}
export async function endConnection({ orgId, membership, actorEmail, id }) {
  const no = boss(membership); if (no) return no; const m = /^(key|oauth_grant|mcp_grant|s3|hook|app):([A-Za-z0-9_.-]{1,80})$/.exec(typeof id === "string" ? id : ""); if (!m) return fail("Choose a key or an app."); const [, type, ref] = m; const o = toObjectId(orgId);
  if (type !== "s3" && type !== "app" && !/^[0-9a-f]{24}$/.test(ref)) return fail("Not found.", 404); const { apiKeys } = await getOrgCollections(); let done = false;
  if (type === "key") { const { revokeApiKey } = await import("./api-keys.js"); const k = await apiKeys.findOne({ _id: toObjectId(ref), orgId: o }, { projection: { kind: 1 } }); done = !!k && !["oauth_grant", "mcp_grant", "mcp_client"].includes(k.kind) && !(await revokeApiKey({ orgId, apiKeyId: ref })).error; }
  else if (type === "oauth_grant" || type === "mcp_grant") { if (await apiKeys.findOne({ _id: toObjectId(ref), orgId: o, kind: type, revokedAt: null }, { projection: { _id: 1 } })) { const { revokeGrant } = await import(type === "mcp_grant" ? "./mcp/oauth.js" : "./analytics/oauth.js"); await revokeGrant({ grantId: ref, by: actorEmail }); done = true; } }
  else if (type === "s3") { const { revokeS3Credential } = await import("./s3-compat/credentials.js"); done = await revokeS3Credential({ owner: { type: "org", orgId: String(orgId) }, accessKeyId: ref }); }
  else if (type === "hook") { const { deleteWebhook } = await import("./webhooks/registry.js"); try { await deleteWebhook({ orgId, membership, actorEmail, webhookId: ref }); done = true; } catch (e) { if (e.status !== 404) throw e; } }
  else { const { disableIntegration } = await import("./integrations.js"); done = !(await disableIntegration({ orgId, providerId: ref, actorEmail, membership })).error; }
  if (!done) return fail("This was already ended.", 404); await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: orgId, actorEmail, action: "CONNECTION_ENDED", metadata: { type, ref } }); return { ended: true };
}

// ------------------------------------------------------------------------------------------------ roles that should not sit together
const finMgr = (m) => m.financeRole === "manager" || m.financeRole === "controller";
export const CONFLICTS = [
  { id: "payroll", test: (m) => m.hrRole === "manager" && finMgr(m), title: "Adds employees and approves their pay", risk: "One person could add somebody who doesn't exist and approve the salary.", fix: "Give HR and finance approval to two people." },
  { id: "till", test: (m) => m.commerceRole === "manager" && finMgr(m), title: "Runs the tills and approves the money", risk: "Refunds and cash differences could be hidden in the books by the same person.", fix: "Let somebody else hold the finance role." },
  { id: "buying", test: (m) => (m.managedDepartmentIds || []).length > 0 && finMgr(m), title: "Approves purchases and pays for them", risk: "A made-up supplier could be ordered from and paid by one person.", fix: "Let the department and the payments have different managers." },
  { id: "quality", test: (m) => m.qualityRole === "manager" && (m.managedDepartmentIds || []).length > 0, title: "Buys the goods and decides if they are good", risk: "Poor goods could be accepted to help a supplier.", fix: "Give the quality role to somebody outside that department." },
  { id: "auditor", test: (m) => (m.adminRoles || []).includes("auditor") && (m.adminRoles || []).length > 1, title: "Checks their own work", risk: "An auditor who also holds admin roles would be checking what they did themselves.", fix: "Keep the auditor role apart from the other admin roles." },
];
export const conflictsFor = (members) => members.filter((m) => m.status === "active" && !canManageOrg(m) && !isOutside(m)).flatMap((m) => CONFLICTS.filter((c) => c.test(m)).map(({ id, title, risk, fix }) => ({ email: m.email, id, title, risk, fix })));

// ------------------------------------------------------------------------------------------------ people who left
async function leaversOf(orgId, members, keyRows) {
  const { employees, tasks, db } = await getOrgCollections(); const o = toObjectId(orgId); const here = new Map(members.map((m) => [low(m.email), m])); const active = (e) => here.get(e)?.status === "active";
  const [left, shifts, open] = await Promise.all([
    employees.find({ orgId: o, employmentStatus: "TERMINATED" }, { projection: { memberEmail: 1, contactEmail: 1, fullName: 1, updatedAt: 1 } }).limit(2000).toArray(),
    db.collection("calendar_records").find({ orgId: o, kind: KINDS.shift, status: "OPEN" }, { projection: { shiftNumber: 1, openedBy: 1, openedAt: 1 } }).limit(200).toArray(),
    tasks.aggregate([{ $match: { orgId: o, deletedAt: null, status: { $nin: ["DONE", "CANCELLED"] }, assigneeEmail: { $type: "string" } } }, { $group: { _id: { $toLower: "$assigneeEmail" }, n: { $sum: 1 } } }, { $limit: 5000 }]).toArray(),
  ]);
  const people = new Map(); const of = (email, name) => { const e = low(email); if (!e) return null; if (!people.has(e)) people.set(e, { email: e, name: null, items: [], canClose: false }); const p = people.get(e); if (name) p.name = name; return p; };
  const gone = new Set(); for (const e of left) { const mail = [e.memberEmail, e.contactEmail].map(low).find((x) => x && here.has(x)); if (!mail || here.get(mail).role === "owner") continue; gone.add(mail); if (active(mail)) { const p = of(mail, e.fullName); p.items.push("Can still open the company"); p.canClose = true; } }
  const isGone = (e) => e && (gone.has(e) || (here.has(e) && !["active", "invited"].includes(here.get(e).status)));
  for (const s of shifts) if (isGone(low(s.openedBy))) of(s.openedBy).items.push(`Till shift ${s.shiftNumber} is still open`);
  const keyCount = new Map(); for (const k of keyRows) { const e = low(k.by); if (isGone(e)) keyCount.set(e, (keyCount.get(e) || 0) + 1); } for (const [e, n] of keyCount) of(e).items.push(n === 1 ? "1 key or connected app still works" : `${n} keys or connected apps still work`);
  for (const t of open) if (isGone(t._id)) of(t._id).items.push(t.n === 1 ? "1 open task is still theirs" : `${t.n} open tasks are still theirs`);
  return [...people.values()].filter((p) => p.items.length);
}
/** Closes a leaver's access: signed out, keys and shares ended, roles removed. */
export async function closeLeaver({ orgId, membership, actorEmail, email }) {
  const no = boss(membership); if (no) return no; const target = normalizeEmail(typeof email === "string" ? email : ""); if (!target) return fail("Choose a person."); if (target === low(actorEmail)) return fail("You can't close your own access.");
  const { orgMembers, employees } = await getOrgCollections(); const o = toObjectId(orgId); const m = await orgMembers.findOne({ orgId: o, email: target, status: "active" }); if (!m) return fail("This person has no access any more.", 404);
  if (m.role === "owner") return fail("An owner's access can't be closed here.", 403); if (m.role === "admin" && membership.role !== "owner") return fail("Only the owner can close an admin's access.", 403);
  if (!(await employees.findOne({ orgId: o, employmentStatus: "TERMINATED", $or: [{ memberEmail: target }, { contactEmail: target }] }, { projection: { _id: 1 } }))) return fail("HR doesn't show this person as left.", 409);
  const { revokeAccess } = await import("./identity/revocation.js"); const r = await revokeAccess({ orgId, email: target, trigger: "leaver", reason: "Left the company", actor: actorEmail }); return r.error ? r : { closed: true, complete: r.revocation?.state === "REVOCATION_COMPLETE" };
}

// ------------------------------------------------------------------------------------------------ the score
const deviceId = (e) => createHash("sha256").update(`sign-in-devices|${e}`).digest("hex");
async function quietPeople(members) {
  const { db, sessions } = await getOrgCollections(); const old = members.filter((m) => m.status === "active" && ago(m.joinedAt || m.acceptedAt || m.invitedAt || m.createdAt || m._id.getTimestamp()) > 60).map((m) => low(m.email)); if (!old.length) return [];
  const [open, seen] = await Promise.all([sessions.distinct("email", { email: { $in: old }, expiresAt: { $gt: new Date().toISOString() } }), db.collection("calendar_records").find({ _id: { $in: old.map(deviceId) } }, { projection: { devices: 1 } }).toArray()]);
  const has = new Set(open.map(low)); const last = new Map(seen.map((s) => [s._id, Math.max(0, ...(s.devices || []).map((d) => new Date(d.lastAt).getTime()))])); return old.filter((e) => !has.has(e) && !(Date.now() - (last.get(deviceId(e)) || 0) < 60 * DAY));
}
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
/** Everything on the page. `rows` in `checks`: { id, title, state: "good"|"some"|"bad", points, of, text, todo, view }. */
export async function securityReview({ orgId, membership }) {
  const no = boss(membership); if (no) return no; const { db, orgs, orgMembers } = await getOrgCollections(); const o = toObjectId(orgId);
  const [org, members, conn, rules, meta] = await Promise.all([
    orgs.findOne({ _id: o }, { projection: { mfaPolicy: 1, sessionDays: 1, signInPlaces: 1, costView: 1, securityHistory: 1, securityWeekly: 1 } }),
    orgMembers.find({ orgId: o }, { projection: { email: 1, role: 1, status: 1, financeRole: 1, hrRole: 1, commerceRole: 1, qualityRole: 1, adminRoles: 1, managedDepartmentIds: 1, accessScope: 1, accessEndsAt: 1, joinedAt: 1, acceptedAt: 1, invitedAt: 1, createdAt: 1 } }).limit(10000).toArray(),
    connections({ orgId, membership }), listSodRules(orgId), db.collection("_meta").findOne({ _id: "dbBackups" }, { projection: { runs: { $slice: -1 } } }),
  ]);
  const live = members.filter((m) => m.status === "active"); const mfa = await db.collection("member_mfa").find({ _id: { $in: live.map((m) => low(m.email)) }, $or: [{ "totp.verified": true }, { "sms.verified": true }, { "passkeys.0": { $exists: true } }] }, { projection: { _id: 1 } }).toArray();
  const [quiet, leavers] = await Promise.all([quietPeople(live), leaversOf(orgId, members, conn.rows)]); const conflicts = conflictsFor(members); const checks = [];
  const add = (id, title, of, share, text, todo, view) => { const points = Math.round(of * Math.max(0, Math.min(1, share))); checks.push({ id, title, of, points, state: points === of ? "good" : points >= of / 2 ? "some" : "bad", text, todo: points === of ? null : todo, view }); };
  const safe = mfa.length; const need = org?.mfaPolicy?.required; add("second_step", "A second step when signing in", 30, live.length ? (safe / live.length) * (need ? 1 : 0.9) : 0, `${safe} of ${many(live.length, "person has", "people have")} an authenticator app, a code by text or a passkey.${need ? " It is required for everyone." : ""}`, need ? "Remind the people who haven't set it up." : "Require an authenticator app for everyone.", "security");
  const top = live.filter(canManageOrg).length; const limit = Math.max(3, Math.ceil(live.length * 0.1)); add("admins", "Few people with full control", 10, top <= limit ? 1 : limit / top / 1.5, `${many(top, "person is", "people are")} owner or admin.`, `Keep it to ${limit} or fewer. Most people only need a role in their own area.`, "settings");
  const owners = live.filter((m) => m.role === "owner").length; add("spare_owner", "Somebody can step in for the owner", 5, owners > 1 || top > 1 ? 1 : 0, owners > 1 || top > 1 ? "More than one person can manage the company." : "Only one person can manage the company.", "Make one trusted person an admin, in case the owner loses access.", "settings");
  add("leavers", "People who left are out", 15, leavers.length ? Math.max(0, 0.5 - leavers.length * 0.1) : 1, leavers.length ? `${many(leavers.length, "person who left still has", "people who left still have")} something open.` : "Nobody who left has anything open.", "Close what is listed below.", null);
  const stale = conn.rows.filter((r) => r.warn).length; add("keys", "Keys and connected apps are tidy", 15, conn.rows.length ? 1 - stale / conn.rows.length : 1, conn.rows.length ? `${many(conn.rows.length, "key or app works", "keys or apps work")}; ${stale ? `${stale} never end or were not used for 90 days` : "all of them are in use and end by themselves"}.` : "There are no keys and no connected apps.", "End the ones you don't need, and make new keys with an end date.", null);
  add("roles", "Two people for sensitive work", 10, conflicts.length ? Math.max(0, 0.6 - conflicts.length * 0.2) : 1, conflicts.length ? `${many(new Set(conflicts.map((c) => c.email)).size, "person holds", "people hold")} roles that should be apart.` : "Nobody holds two roles that should be apart.", "Split the roles listed below between two people.", null);
  const off = rules.filter((r) => !r.enabled && r.ruleType !== "owner_needs_second_person").length; add("approvals", "Nobody approves their own request", 5, off ? 0 : 1, off ? `${many(off, "rule is", "rules are")} switched off.` : "All these rules are on.", "Switch them on again under Identity & Access.", "identity");
  const days = org?.sessionDays || 30; add("sign_in_again", "Everyone signs in again regularly", 5, days <= 14 ? 1 : 0.5, `Everyone signs in again every ${days === 1 ? "day" : `${days} days`}.`, "Choose 14 days or fewer.", "security");
  add("quiet", "No forgotten accounts", 5, quiet.length ? 1 - Math.min(1, (quiet.length / Math.max(1, live.length)) * 4) : 1, quiet.length ? `${many(quiet.length, "person hasn't", "people haven't")} signed in for 60 days.` : "Everyone with an account uses it.", "Remove people who don't need an account.", "settings");
  const score = Math.round((checks.reduce((n, c) => n + c.points, 0) / checks.reduce((n, c) => n + c.of, 0)) * 100); const b = meta?.runs?.[0]; const { listOutside } = await import("./outsideAccess.js"); const { costViewOf } = await import("./costVisibility.js");
  return { score, checks, conflicts, leavers, quiet: quiet.slice(0, 200), connections: conn.rows, outside: (await listOutside({ orgId, membership })).people, costs: costViewOf(org), history: org?.securityHistory || [], weekly: !!org?.securityWeekly?.on, isOwner: membership.role === "owner",
    backup: b ? { at: b.takenAt, readBack: b.restoreCheck ? !!b.restoreCheck.ok : null } : null };
}
/** One line a week, so the owner sees whether it goes up or down. */
export async function rememberScore(orgId, score, now = new Date()) {
  const { orgs } = await getOrgCollections(); const day = now.toISOString().slice(0, 10); const week = new Date(now.getTime() - 6.5 * DAY).toISOString().slice(0, 10);
  await orgs.updateOne({ _id: toObjectId(orgId), "securityHistory.day": { $not: { $gt: week } } }, { $push: { securityHistory: { $each: [{ day, score }], $slice: -26 } } });
}
export async function setWeekly({ orgId, membership, actorEmail, on }) {
  if (membership?.role !== "owner") return fail("Only the owner can change this.", 403); if (typeof on !== "boolean") return fail("Say whether it should be on or off."); const { orgs } = await getOrgCollections();
  await orgs.updateOne({ _id: toObjectId(orgId) }, on ? { $set: { securityWeekly: { on: true, setBy: actorEmail, setAt: new Date().toISOString() } } } : { $unset: { securityWeekly: "" } }); await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: String(orgId), actorEmail, action: on ? "SECURITY_EMAIL_ON" : "SECURITY_EMAIL_OFF", metadata: {} }); return { weekly: on };
}
/** Mondays: the score and the first three things to do, to the owners of companies that asked for it. */
export async function runWeeklyReviews({ now = new Date(), orgIds = null, notice = null } = {}) {
  if (now.getUTCDay() !== 1) return { skipped: "not Monday" }; const { orgs } = await getOrgCollections(); const day = now.toISOString().slice(0, 10); const { securityNotice, managersOf } = await import("./securityNotice.js"); const send = notice || securityNotice; let sent = 0, failed = 0;
  const list = await orgs.find({ "securityWeekly.on": true, "securityWeekly.last": { $ne: day }, ...(orgIds ? { _id: { $in: orgIds.map(toObjectId) } } : {}) }, { projection: { name: 1, securityHistory: 1 } }).limit(2000).toArray();
  for (const org of list) try {
    if (!(await orgs.updateOne({ _id: org._id, "securityWeekly.last": { $ne: day } }, { $set: { "securityWeekly.last": day } })).modifiedCount) continue;
    const r = await securityReview({ orgId: String(org._id), membership: { role: "owner" } }); const before = (org.securityHistory || []).at(-1)?.score; await rememberScore(org._id, r.score, now); const todo = r.checks.filter((c) => c.todo).sort((a, b) => b.of - b.points - (a.of - a.points)).slice(0, 3);
    await send({ orgId: org._id, to: await managersOf(org._id, { ownerOnly: true }), type: "weekly_security_review", key: `week:${day}`, view: "securityReview", severity: "info", title: `Security score of ${org.name}: ${r.score} of 100`, lines: [before === undefined ? "This is your first weekly review." : before === r.score ? "The same as last time." : `${r.score > before ? "Up" : "Down"} from ${before} last time.`, ...(todo.length ? todo.map((c) => `${c.title}: ${c.text} ${c.todo}`) : ["Nothing to do this week."])] }); sent++;
  } catch (e) { failed++; console.error("weekly security review failed:", e.message); }
  return { sent, failed };
}

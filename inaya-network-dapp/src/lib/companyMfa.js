// lib/companyMfa.js -- the owner can require an authenticator app from everyone in the company.
//
// The two-step verification itself belongs to the person (mfa.js) and protects sign-in for every company they are in. This
// file only adds the company's rule: from a chosen day, a member without it can't open this company until it is set up.
//   org.mfaPolicy = { required: true, from: ISO, setAt, setBy }
// Nobody gets locked out: setting it up never needs the company, the person who switches this on has a working app (step-up),
// recovery codes exist, and the owner or an admin can reset a colleague who lost their phone.
// Counts as done: an authenticator app or a code by text message; for one sign-in also a passkey, or this company's own
// single sign-on (its identity provider decides about the second step there).

import { getOrgCollections, toObjectId, normalizeEmail } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { logOrgActivity } from "./org-activity-log.js";
import { hasStepUp } from "./stepup.js";
import { clearFactors } from "./mfa.js";
import { finishLater } from "./finishLater.js";

export const NOTICE_DAYS = [0, 3, 7, 14, 30];
const DAY = 86400000; const TTL = 30_000;
export class CompanyMfaError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const fail = (status, message, code) => { throw new CompanyMfaError(status, message, code); };
const done = (m) => !!(m?.totp?.verified || m?.sms?.verified);
const policyOf = (org) => (org?.mfaPolicy?.required ? org.mfaPolicy : null);

const policies = new Map(); // orgId -> { policy, until }: one small read per company every half minute, not on every request
const enrolled = new Map(); // email -> until: only a "yes" is remembered, so setting it up helps at once
export const clearCompanyMfaCache = () => { policies.clear(); enrolled.clear(); };
async function rulesFor(orgId) {
  const key = String(orgId); const hit = policies.get(key); if (hit && hit.until > Date.now()) return hit;
  const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { mfaPolicy: 1, sessionDays: 1, signInPlaces: 1, costView: 1 } });
  const rules = { policy: policyOf(org), sessionDays: org?.sessionDays || null, places: org?.signInPlaces || null, costView: org?.costView || null, until: Date.now() + TTL }; if (policies.size > 5000) policies.clear(); policies.set(key, rules); return rules;
}
/** The company's rules that every request needs (also lib/signInPlaces.js and lib/costVisibility.js). */
export const companyRules = rulesFor;
async function hasSecondStep(email) {
  if ((enrolled.get(email) || 0) > Date.now()) return true;
  const { db } = await getOrgCollections(); const ok = done(await db.collection("member_mfa").findOne({ _id: email }, { projection: { totp: 1, sms: 1 } }));
  if (ok) { if (enrolled.size > 5000) enrolled.clear(); enrolled.set(email, Date.now() + TTL); } return ok;
}
const signedInStrongly = (session, orgId) => session?.via === "passkey" || (session?.via === "sso" && session.ssoOrgId === String(orgId));

/** What this person still has to do for one company: null, or { from, now } (now: the day has come). `org` is the company's document. */
export async function mfaDuty({ org, session }) {
  const p = policyOf(org); if (!p || signedInStrongly(session, org._id) || (await hasSecondStep(normalizeEmail(session.email)))) return null;
  return { from: p.from, now: new Date(p.from).getTime() <= Date.now() };
}

/** Called by requireMembership for every request: null, or the refusal. */
export async function companyMfaGate({ orgId, session }) {
  const { policy: p, sessionDays } = await rulesFor(orgId);
  if (sessionDays) { const { tooOld } = await import("./signIns.js"); if (await tooOld(session, sessionDays)) return { error: `Please sign in again. Your company asks for this every ${sessionDays === 1 ? "day" : `${sessionDays} days`}.`, status: 401, code: "SIGN_IN_AGAIN" }; }
  if (!p || new Date(p.from).getTime() > Date.now()) return null;
  if (signedInStrongly(session, orgId) || (await hasSecondStep(normalizeEmail(session.email)))) return null;
  return { error: "Your company asks everyone to use an authenticator app. Set it up under Security, then try again.", status: 403, code: "MFA_SETUP_REQUIRED" };
}

/** For the owner and admins: the rule, and who is ready. Never a phone number or anything secret. */
export async function companyMfaStatus({ orgId, membership }) {
  if (!canManageOrg(membership)) fail(403, "Only the owner or an admin can see this.");
  const { db, orgs, orgMembers } = await getOrgCollections(); const id = toObjectId(orgId);
  const [org, members] = await Promise.all([orgs.findOne({ _id: id }, { projection: { mfaPolicy: 1 } }), orgMembers.find({ orgId: id, status: "active" }, { projection: { email: 1, role: 1, name: 1 } }).sort({ email: 1 }).limit(5000).toArray()]);
  const rows = await db.collection("member_mfa").find({ _id: { $in: members.map((m) => m.email) } }, { projection: { "totp.verified": 1, "sms.verified": 1, "passkeys.credentialId": 1 } }).toArray(); const by = new Map(rows.map((r) => [r._id, r]));
  const p = policyOf(org);
  return { required: !!p, from: p?.from || null, setBy: p?.setBy || null, isOwner: membership.role === "owner", noticeDays: NOTICE_DAYS,
    members: members.map((m) => { const r = by.get(m.email); return { email: m.email, name: m.name || null, role: m.role, app: !!r?.totp?.verified, text: !!r?.sms?.verified, passkey: !!r?.passkeys?.length, ready: done(r) }; }) };
}

const audit = (orgId, actorEmail, action, metadata) => logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: String(orgId), actorEmail, action, previousState: null, newState: null, metadata });
async function tell({ orgId, from, emails, round }) {
  const { notifyEvent } = await import("./notify/router.js"); const at = new Date(from); const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const body = `${at.getTime() <= Date.now() ? "Your company now asks everyone to use an authenticator app." : `From ${day} your company asks everyone to use an authenticator app.`} It takes two minutes: open Business OS, go to Security and choose Set up under Authenticator App. Google Authenticator and Microsoft Authenticator both work.`;
  for (const email of emails) await notifyEvent({ orgId, event: "security.mfa_required", targetEmail: email, title: "Set up your authenticator app", body, link: "/business?view=security", dedupeKey: `mfa-required:${orgId}:${round}:${email}`, protectedContent: false }).catch((e) => console.error("mfa notice failed:", e?.message));
}

/** Switches the rule on (with a number of days' notice) or off. Owner only, with a fresh code. */
export async function setCompanyMfa({ orgId, membership, actorEmail, on, days }) {
  if (membership?.role !== "owner") fail(403, "Only the owner can change this.");
  if (typeof on !== "boolean") fail(400, "Say whether it should be on or off."); if (on && !NOTICE_DAYS.includes(days)) fail(400, "Choose one of the listed numbers of days.");
  if (!(await hasStepUp(actorEmail))) fail(403, "Confirm with a code from your authenticator app first.", "STRONGER_AUTH_REQUIRED");
  const { orgs } = await getOrgCollections(); const _id = toObjectId(orgId); const now = Date.now(); const from = new Date(now + (days || 0) * DAY).toISOString();
  if (on) await orgs.updateOne({ _id }, { $set: { mfaPolicy: { required: true, from, setAt: new Date(now).toISOString(), setBy: actorEmail } } });
  else await orgs.updateOne({ _id }, { $unset: { mfaPolicy: "" } });
  policies.delete(String(orgId)); await audit(orgId, actorEmail, on ? "MFA_REQUIRED" : "MFA_NOT_REQUIRED", on ? { from } : {});
  const status = await companyMfaStatus({ orgId, membership });
  if (on) finishLater(tell({ orgId, from, emails: status.members.filter((m) => !m.ready).map((m) => m.email), round: now }));
  return status;
}

/** Reminds everyone who isn't ready. Once a day is enough. */
export async function remindCompanyMfa({ orgId, membership, actorEmail }) {
  const status = await companyMfaStatus({ orgId, membership }); if (!status.required) fail(409, "This isn't switched on.");
  const { slidingWindowCheck } = await import("./rateLimit.js");
  if (!(await slidingWindowCheck({ action: "mfa-remind", key: String(orgId), max: 1, windowMs: DAY })).allowed) fail(429, "A reminder already went out in the last 24 hours.");
  const emails = status.members.filter((m) => !m.ready).map((m) => m.email); finishLater(tell({ orgId, from: status.from, emails, round: Date.now() }));
  await audit(orgId, actorEmail, "MFA_REMINDER", { people: emails.length }); return { ok: true, people: emails.length };
}

/** A colleague lost their phone and their recovery codes: they are signed out everywhere and set up a new app after signing in. */
export async function resetMemberMfa({ orgId, membership, actorEmail, email }) {
  if (!canManageOrg(membership)) fail(403, "Only the owner or an admin can do this.");
  const { db, orgMembers, sessions } = await getOrgCollections(); const target = normalizeEmail(email); if (!target) fail(400, "Choose a person.");
  if (target === normalizeEmail(actorEmail)) fail(400, "You can change your own on the Security page.");
  const m = await orgMembers.findOne({ orgId: toObjectId(orgId), email: target, status: "active" }); if (!m) fail(404, "This person is not in your company.");
  if (m.role === "owner") fail(403, "An owner's authenticator can't be reset by somebody else."); if (canManageOrg(m) && membership.role !== "owner") fail(403, "Only the owner can reset an admin.");
  if (!(await hasStepUp(actorEmail))) fail(403, "Confirm with a code from your authenticator app first.", "STRONGER_AUTH_REQUIRED");
  // The authenticator protects their other companies too, and those owners have no say here.
  if (await orgMembers.findOne({ email: target, status: "active", orgId: { $ne: toObjectId(orgId) } }, { projection: { _id: 1 } })) fail(409, "This person also works in another company on Inaya, so only they can change it, with a recovery code. If those are lost too, contact Inaya support.");
  if (!done(await db.collection("member_mfa").findOne({ _id: target }))) fail(409, "This person has no authenticator to reset.");
  await clearFactors(target); await sessions.deleteMany({ email: target }); await db.collection("step_ups").deleteMany({ email: target }); enrolled.delete(target);
  await audit(orgId, actorEmail, "MFA_RESET", { member: target });
  const { notifyEvent } = await import("./notify/router.js");
  finishLater(notifyEvent({ orgId, event: "security.mfa_required", targetEmail: target, title: "Your authenticator was reset", body: `${actorEmail} reset your two-step verification because you lost access to it. Sign in and set up your authenticator app again. If you didn't ask for this, tell your company's owner at once.`, link: "/business?view=security", dedupeKey: `mfa-reset:${orgId}:${target}:${Date.now()}`, protectedContent: false }).catch((e) => console.error("mfa reset notice failed:", e?.message)));
  return { ok: true };
}

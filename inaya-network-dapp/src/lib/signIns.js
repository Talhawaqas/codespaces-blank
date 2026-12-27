// src/lib/signIns.js -- who signed in, from what, and how to end it.
//
// Every new sign-in writes one line in the audit log of each company the person is in. A sign-in from a kind of device, or a
// country, that this person never used before also sends them an email. People see their open sign-ins and can end them; the
// owner or an admin can sign a colleague out everywhere; the owner can choose after how many days everyone signs in again.
// Kept: the kind of device ("Chrome on Windows") and the country. Never the IP address or the full browser line.
import { createHash } from "node:crypto";
import { getOrgCollections, toObjectId, normalizeEmail } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { logOrgActivity } from "./org-activity-log.js";
import { securityNotice } from "./securityNotice.js";
import { clearCompanyMfaCache } from "./companyMfa.js";

const fail = (error, status = 400) => ({ error, status });
export const SESSION_DAYS = [1, 7, 14, 30];

export function deviceLabel(ua) {
  const s = String(ua || ""); if (!s) return null;
  const app = /Inaya|okhttp|Expo|CFNetwork/i.test(s) && !/Mozilla/i.test(s) ? "Inaya app" : /Tauri|Electron/i.test(s) ? "Inaya desktop app" : null;
  const browser = app || (/Edg(e|A|iOS)?\//.test(s) ? "Edge" : /OPR\/|Opera/.test(s) ? "Opera" : /SamsungBrowser/.test(s) ? "Samsung Internet" : /Firefox|FxiOS/.test(s) ? "Firefox" : /Chrome|CriOS/.test(s) ? "Chrome" : /Safari/.test(s) ? "Safari" : "A browser");
  const os = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows" : /Mac OS X|Macintosh/.test(s) ? "Mac" : /CrOS/.test(s) ? "Chromebook" : /Linux/.test(s) ? "Linux" : null;
  return os ? `${browser} on ${os}` : browser;
}
const countryName = (c) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c); } catch { return c; } };

/** The device and country of the request being answered, or nulls outside a request (tests, jobs). */
export async function whereFrom() {
  try { const { headers } = await import("next/headers"); const h = await headers(); const c = h.get("x-vercel-ip-country"); return { device: deviceLabel(h.get("user-agent")), country: /^[A-Z]{2}$/.test(c || "") ? c : null }; } catch { return { device: null, country: null }; }
}

/** After a sign-in: the audit log, and an email when the device or the country is new. `quiet`: the same person moving into our app. */
export async function recordSignIn({ email, device, country, via = null, quiet = false, now = new Date() }) {
  const { db, orgMembers } = await getOrgCollections(); const at = now.toISOString(); const who = normalizeEmail(email); const c = db.collection("calendar_records"); const kind = "sign_in_device"; let fresh = false; // never a new collection: the database is at its limit
  if (device) {
    // One record per person, found by its id, so it needs no index of its own.
    const _id = createHash("sha256").update(`sign-in-devices|${who}`).digest("hex"); const key = createHash("sha256").update(`${who}|${device}|${country || ""}`).digest("hex"); const oldest = new Date(now.getTime() - 400 * 86400000);
    let known = (await c.findOne({ _id, kind }))?.devices || [];
    if (known.some((k) => k.lastAt < oldest)) { await c.updateOne({ _id, kind }, { $pull: { devices: { lastAt: { $lt: oldest } } } }); known = known.filter((k) => k.lastAt >= oldest); }
    if (known.some((k) => k.key === key)) await c.updateOne({ _id, kind, "devices.key": key }, { $set: { "devices.$.lastAt": now } });
    else {
      fresh = known.length > 0 && (!known.some((k) => k.device === device) || (!!country && known.some((k) => k.country) && !known.some((k) => k.country === country)));
      // Two sign-ins at the same moment: the second finds the device already there and sends no second email.
      const added = await c.updateOne({ _id, kind, "devices.key": { $ne: key } }, { $setOnInsert: { email: who }, $push: { devices: { $each: [{ key, device, country, firstAt: now, lastAt: now }], $slice: -200 } } }, { upsert: true }).then(() => true, (e) => { if (e.code === 11000) return false; throw e; }); fresh &&= added;
    }
  }
  const place = country ? ` in ${countryName(country)}` : "";
  const members = await orgMembers.find({ email: who, status: "active" }, { projection: { orgId: 1 } }).limit(20).toArray();
  for (const m of members) await logOrgActivity({ orgId: m.orgId, recordType: "SIGN_IN", recordId: null, actorEmail: who, action: fresh ? "SIGNED_IN_NEW_DEVICE" : "SIGNED_IN", metadata: { device: device || "Unknown device", country: country || null, ...(via ? { via } : {}) } });
  if (fresh && !quiet) await securityNotice({ to: [who], type: "new_device_sign_in", key: createHash("sha256").update(`${who}|${device}|${country}|${at}`).digest("hex").slice(0, 24), view: "security", title: "New sign-in to your Inaya account", lines: [`${device}${place}, ${now.toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "long", timeStyle: "short" })} UTC.`, "If this was you, you don't have to do anything.", "If it was not you, open Security in Business OS and press Sign out everywhere else. Then set up an authenticator app, and tell your company's owner."] });
  return { fresh };
}

/** This person's open sign-ins. */
export async function mySignIns({ session }) {
  const { sessions } = await getOrgCollections();
  const rows = await sessions.find({ email: session.email, expiresAt: { $gt: new Date().toISOString() } }, { projection: { createdAt: 1, device: 1, country: 1 } }).sort({ createdAt: -1 }).limit(50).toArray();
  return { signIns: rows.map((s) => ({ id: String(s._id), device: s.device || "Unknown device", country: s.country ? countryName(s.country) : null, at: s.createdAt, current: String(s._id) === String(session._id) })) };
}
/** Ends one of this person's own sign-ins, or all of them except the one in use. Open sign-in links stop working too. */
export async function endMySignIns({ session, id = null }) {
  const { sessions, magicLinks } = await getOrgCollections();
  if (id) { const { ObjectId } = await import("mongodb"); if (!ObjectId.isValid(id)) return fail("Choose a sign-in."); const r = await sessions.deleteOne({ _id: new ObjectId(id), email: session.email }); return { ended: r.deletedCount }; }
  const r = await sessions.deleteMany({ email: session.email, _id: { $ne: session._id } }); await magicLinks.updateMany({ email: session.email, purpose: "login", usedAt: null }, { $set: { usedAt: new Date().toISOString() } });
  return { ended: r.deletedCount };
}
/** The owner or an admin signs a colleague out everywhere, for example after a lost phone. */
export async function signOutColleague({ orgId, membership, actorEmail, email }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can do this.", 403);
  const { orgMembers, sessions, magicLinks } = await getOrgCollections(); const target = normalizeEmail(email); if (!target) return fail("Choose a person.");
  const m = await orgMembers.findOne({ orgId: toObjectId(orgId), email: target }); if (!m) return fail("This person is not in your company.", 404);
  if (m.role === "owner" && membership.role !== "owner") return fail("Only the owner can sign out an owner.", 403);
  const r = await sessions.deleteMany({ email: target }); await magicLinks.updateMany({ email: target, purpose: "login", usedAt: null }, { $set: { usedAt: new Date().toISOString() } });
  await logOrgActivity({ orgId, recordType: "SIGN_IN", recordId: null, actorEmail, action: "SIGNED_OUT_EVERYWHERE", metadata: { member: target, signIns: r.deletedCount } }); return { ended: r.deletedCount };
}
/** The company's sign-ins, newest first, and its rule. For the owner and admins. */
export async function companySignIns({ orgId, membership }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can see this.", 403);
  const { orgActivity, orgs } = await getOrgCollections(); const o = toObjectId(orgId);
  const [rows, org] = await Promise.all([orgActivity.find({ orgId: o, recordType: "SIGN_IN" }, { projection: { actorEmail: 1, action: 1, timestamp: 1, metadata: 1 } }).sort({ timestamp: -1 }).limit(60).toArray(), orgs.findOne({ _id: o }, { projection: { sessionDays: 1 } })]);
  return { days: org?.sessionDays || 30, dayChoices: SESSION_DAYS, isOwner: membership.role === "owner", log: rows.map((r) => ({ who: r.actorEmail, action: r.action, at: r.timestamp, device: r.metadata?.device || null, country: r.metadata?.country ? countryName(r.metadata.country) : null, member: r.metadata?.member || null })) };
}
export async function setSessionDays({ orgId, membership, actorEmail, days }) {
  if (membership?.role !== "owner") return fail("Only the owner can change this.", 403); if (!SESSION_DAYS.includes(days)) return fail("Choose one of the listed numbers of days.");
  const { orgs } = await getOrgCollections(); await orgs.updateOne({ _id: toObjectId(orgId) }, days === 30 ? { $unset: { sessionDays: "" } } : { $set: { sessionDays: days } }); clearCompanyMfaCache();
  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: String(orgId), actorEmail, action: "SESSION_DAYS_SET", metadata: { days } }); return { days };
}

/** True when a sign-in is older than a company allows. The sign-in is ended, so the next page asks to sign in again. */
export async function tooOld(session, days) {
  if (!days || days >= 30 || !session?.createdAt || Date.now() - new Date(session.createdAt).getTime() <= days * 86400000) return false;
  if (session.tokenHash) await (await getOrgCollections()).sessions.deleteOne({ tokenHash: session.tokenHash }); return true;
}

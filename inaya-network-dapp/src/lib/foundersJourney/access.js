// src/lib/foundersJourney/access.js -- the founder-history permission boundary (SOW §3).
//
// Separate from ordinary admin and company roles. Every API route, search, attachment and export calls
// founderAccess(req) first; there is no other way in. Denied unless ALL of these hold:
//   1. FEATURE_FOUNDERS_JOURNEY is on (env; off by default, and "0"/"off" is the kill switch);
//   2. a valid admin session that names a person (the session only carries an email when ADMIN_EMAILS is set, i.e.
//      the admin signed in with the passphrase AND their own Inaya sign-in);
//   3. that person has two-step sign-in (MFA) turned on;
//   4. that person is a curator (env FOUNDER_HISTORY_CURATORS, comma-separated, the only root of trust) or holds an
//      active reader grant in fj_access_grants that a curator gave them.
// Founder decision 15 Dec 2026: founder only for now, so in practice only the curator list is used.

import { readAdminSession, ADMIN_SESSION_COOKIE } from "../admin-auth.js";
import { archiveDb } from "./db.js";

const ON = new Set(["1", "on", "true"]);
export const featureOn = () => ON.has(String(process.env.FEATURE_FOUNDERS_JOURNEY || "").toLowerCase());
export const curatorEmails = () => String(process.env.FOUNDER_HISTORY_CURATORS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

let mfaCheck = async (email) => (await import("../mfa.js")).isMfaEnrolled(email);
/** Tests replace the MFA lookup (it reads MongoDB). */
export function setMfaCheckForTests(fn) { mfaCheck = fn; }

const deny = (status, error) => ({ ok: false, status, error });

/** Returns { ok: true, email, role: "curator" | "reader" } or { ok: false, status, error }. */
export async function founderAccess(req, { need = "reader" } = {}) {
  if (!featureOn()) return deny(404, "Not found."); // the feature does not exist while switched off
  const session = readAdminSession(req.cookies?.get?.(ADMIN_SESSION_COOKIE)?.value);
  if (!session) return deny(401, "Sign in to the admin area first.");
  const email = session.email ? String(session.email).toLowerCase() : null;
  if (!email) return deny(403, "The founder archive needs a personal admin sign-in (ADMIN_EMAILS), not the shared passphrase alone.");
  // Who you are is checked before MFA, so someone without access is simply told so.
  let role = curatorEmails().includes(email) ? "curator" : null;
  if (!role) {
    const db = await archiveDb();
    const grants = await db.select("fj_access_grants", { where: { email, revoked_at: { is: null } } });
    if (grants.some((g) => g.role === "reader")) role = "reader";
  }
  if (!role) return deny(403, "You do not have access to the founder archive.");
  let mfa = false;
  try { mfa = await mfaCheck(email); } catch { mfa = false; }
  if (!mfa) return deny(403, "Turn on two-step sign-in for your account before opening the founder archive.");
  if (need === "curator" && role !== "curator") return deny(403, "Only the curator can do this.");
  return { ok: true, email, role };
}

/** Curator-only: grant or revoke a reader. Revocation applies on the reader's next request. */
export async function setReaderGrant({ email, grant, actor }) {
  const e = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw Object.assign(new Error("Give a valid email."), { status: 400 });
  const db = await archiveDb();
  const now = new Date().toISOString();
  if (grant) {
    const active = await db.select("fj_access_grants", { where: { email: e, revoked_at: { is: null } } });
    if (!active.length) await db.insert("fj_access_grants", { email: e, role: "reader", granted_by: actor, granted_at: now, revoked_at: null });
  } else {
    await db.update("fj_access_grants", { email: e, revoked_at: { is: null } }, { revoked_at: now, revoked_by: actor });
  }
  await db.insert("fj_audit", { at: now, actor, action: grant ? "access.grant" : "access.revoke", target_type: "grant", target_id: e, meta: {} });
  return { email: e, active: !!grant };
}

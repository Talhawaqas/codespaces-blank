// src/lib/code/private/enter.js -- signing in at Inaya Code's own address (host.js). People sign in on the main site as always.
// There, "Open Inaya Code" makes a ticket: one use, one minute, carried behind the # so it is never sent to a server or logged.
// The new address swaps it for its own session, which opens nothing but Inaya Code and ends with the session it came from.
//   magic_links  { tokenHash: "code-enter:...", purpose: "code_enter", kind, email|who, place, parent, ... }
//   sessions     { tokenHash: "code-web:...", purpose: "code_web", kind, email|who, parent, deviceId }
// Neither can match a normal session or link, because those never start with "code-". Removing someone's sessions by email
// (offboarding, "sign out everywhere") removes these too.
import { createHash, randomBytes } from "node:crypto";
import { Refused } from "./server.js";
export const WEB_COOKIE = "inaya_code_web"; export const WEB_HOURS = 12;
const token = () => randomBytes(32).toString("base64url"); const shape = /^[\w-]{43}$/;
const hash = (kind, t) => `${kind}:${createHash("sha256").update(String(t)).digest("hex")}`;
async function cols() { const { getOrgCollections } = await import("../../orgs.js"); return getOrgCollections(); }
const alive = (s, now) => s && +new Date(s.expiresAt) > +now;

/** session = the row of the main site's session. place = the company or space to open first. */
export async function makeTicket({ kind, session, place }, { c, now = new Date() } = {}) {
  c ||= await cols(); const t = token(); const { email, who, deviceId } = session;
  await c.magicLinks.insertOne({ tokenHash: hash("code-enter", t), purpose: "code_enter", kind, ...(email && { email }), ...(who && { who }), ...(deviceId && { deviceId }), place: String(place || ""), parent: session._id, usedAt: null, createdAt: now.toISOString(), expiresAt: new Date(+now + 60_000) }); return t;
}
export async function useTicket(t, kind, { c, now = new Date() } = {}) {
  c ||= await cols(); const gone = () => new Refused(400, "This sign-in has expired. Go back and press Open Inaya Code again.", "TICKET_GONE"); if (!shape.test(String(t || ""))) throw gone();
  const found = await c.magicLinks.findOneAndUpdate({ tokenHash: hash("code-enter", t), purpose: "code_enter", kind, usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now.toISOString() } }); const r = found?.value !== undefined ? found.value : found; if (!r?.parent) throw gone();
  const parent = await c.sessions.findOne({ _id: r.parent }); if (!alive(parent, now)) throw gone(); const s = token();
  await c.sessions.insertOne({ tokenHash: hash("code-web", s), purpose: "code_web", kind, ...(r.email && { email: r.email }), ...(r.who && { who: r.who }), ...(r.deviceId && { deviceId: r.deviceId }), parent: r.parent, createdAt: now.toISOString(), expiresAt: new Date(Math.min(+now + WEB_HOURS * 3600_000, +new Date(parent.expiresAt))) });
  return { token: s, who: r.email || r.who, place: r.place };
}
export async function webSession(t, kind, { c, now = new Date() } = {}) {
  if (!shape.test(String(t || ""))) return null; c ||= await cols(); const s = await c.sessions.findOne({ tokenHash: hash("code-web", t), purpose: "code_web", kind }); if (!alive(s, now)) return null;
  return alive(await c.sessions.findOne({ _id: s.parent }), now) ? s : null;
}
export async function endWebSession(t, { c } = {}) { if (!shape.test(String(t || ""))) return; c ||= await cols(); await c.sessions.deleteOne({ tokenHash: hash("code-web", t), purpose: "code_web" }); }
export const webCookie = (res, value, maxAge) => { res.cookies.set(WEB_COOKIE, value, { httpOnly: true, secure: process.env.NODE_ENV !== "development" && !process.env.INAYA_USE_TEST_DB, sameSite: "strict", path: "/api", maxAge }); return res; };

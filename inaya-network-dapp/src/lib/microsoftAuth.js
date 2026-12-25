// lib/microsoftAuth.js -- "Sign in with Microsoft" (work, school and personal accounts), next to Google.
//
// Off until NEXT_PUBLIC_MICROSOFT_CLIENT_ID and MICROSOFT_SIGNIN_CLIENT_SECRET are set (docs/microsoft-sign-in.md).
// Why the first sign-in asks for a code by email: the administrator of any Microsoft company account can write any address
// into the token, also somebody else's. So the address in it is never believed. The first time, a code goes to that address and
// is typed into the same browser; from then on the Microsoft account itself (tenant + object id, which nobody can choose) is
// tied to the person. One exception: a personal account (Microsoft's own tenant, no administrator) with a mailbox at Microsoft
// itself, such as hotmail.com. Only Microsoft hands those out, so signing in there already proves the mailbox. The link is kept in member_mfa.microsoft, the unfinished sign-in in mfa_pending.

import { createHash, randomInt } from "node:crypto";
import { connectToDatabase } from "./mongodb.js";
import { createSession, generateToken, hashToken, isValidEmail, normalizeEmail } from "./orgs.js";
import { verifyIdToken } from "./support/sso.js";
import { appUrl, ssoRequiredFor } from "./workforceSso.js";
import { isMfaEnrolled, issueMfaPendingToken } from "./mfa.js";
import { slidingWindowCheck } from "./rateLimit.js";

const BASE = "https://login.microsoftonline.com"; const TTL = 10 * 60 * 1000; const PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad", OWN_MAIL = new Set(["hotmail.com", "outlook.com", "live.com", "msn.com"]); const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const MICROSOFT_CALLBACK = "/api/orgs/login/microsoft/callback";
export class MicrosoftError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new MicrosoftError(status, message); };
const config = () => ({ id: process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID || "", secret: process.env.MICROSOFT_SIGNIN_CLIENT_SECRET || "" });
export const microsoftOn = () => { const c = config(); return GUID.test(c.id) && !!c.secret; };
const cols = async () => { const { db } = await connectToDatabase(); return { pending: db.collection("mfa_pending"), people: db.collection("member_mfa") }; };
const row = (token, purpose, more) => ({ tokenHash: hashToken(token), purpose, usedAt: null, attempts: 0, expiresAt: new Date(Date.now() + TTL).toISOString(), createdAt: new Date().toISOString(), ...more });
const live = () => ({ usedAt: null, expiresAt: { $gt: new Date().toISOString() } });

/** Where to send the browser. `state` also goes into a cookie, so only the browser that started can finish. */
export async function startMicrosoft() {
  if (!microsoftOn()) fail(404, "Microsoft sign-in isn't available."); const { id } = config();
  const state = generateToken(), nonce = generateToken(), verifier = generateToken() + generateToken();
  await (await cols()).pending.insertOne(row(state, "microsoft", { nonce, verifier }));
  const u = new URL(`${BASE}/common/oauth2/v2.0/authorize`);
  for (const [k, v] of Object.entries({ client_id: id, response_type: "code", redirect_uri: appUrl() + MICROSOFT_CALLBACK, response_mode: "query", scope: "openid email profile", state, nonce, prompt: "select_account", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })) u.searchParams.set(k, v);
  return { url: u.toString(), state };
}

async function exchange({ code, verifier, nonce }) {
  const { id, secret } = config();
  const res = await fetch(`${BASE}/common/oauth2/v2.0/token`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000), headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: id, client_secret: secret, redirect_uri: appUrl() + MICROSOFT_CALLBACK, code_verifier: verifier }) });
  const t = await res.json().catch(() => ({})); if (!res.ok || !t.id_token) throw new Error("Microsoft did not accept the sign-in.");
  // The tenant says who issued the token; it is only a claim until the signature and that same issuer have been checked.
  let tid = ""; try { tid = String(JSON.parse(Buffer.from(String(t.id_token).split(".")[1], "base64url").toString()).tid || ""); } catch { /* refused below */ }
  if (!GUID.test(tid)) throw new Error("The Microsoft token has no tenant.");
  return verifyIdToken(t.id_token, { issuer: `${BASE}/${tid}/v2.0`, clientId: id, nonce, jwksUri: `${BASE}/common/discovery/v2.0/keys` });
}

async function admit(email) {
  const sso = await ssoRequiredFor(email); if (sso) fail(403, sso);
  if (await isMfaEnrolled(email)) return { email, mfaPendingToken: await issueMfaPendingToken(email) };
  return { email, sessionToken: (await createSession(email)).sessionToken };
}

const tie = (people, email, tid, oid) => people.updateOne({ _id: email }, { $push: { microsoft: { $each: [{ tid, oid, at: new Date().toISOString() }], $slice: -5 } } }, { upsert: true });

/** After Microsoft: { sessionToken } | { mfaPendingToken } | { linkToken, email } when the address still has to be proven. */
export async function finishMicrosoft({ code, state, cookieState, exchangeCode = exchange, sender = null }) {
  if (!microsoftOn()) fail(404, "Microsoft sign-in isn't available.");
  if (typeof state !== "string" || !state || state !== cookieState || typeof code !== "string" || !code) fail(400, "This sign-in expired or was started in another window. Please try again.");
  const { pending, people } = await cols(); const st = await pending.findOneAndUpdate({ tokenHash: hashToken(state), purpose: "microsoft", ...live() }, { $set: { usedAt: new Date().toISOString() } });
  if (!st) fail(400, "This sign-in expired or was already used. Please try again.");
  const claims = await exchangeCode({ code, verifier: st.verifier, nonce: st.nonce }); const tid = String(claims.tid || "").toLowerCase(), oid = String(claims.oid || "").toLowerCase(); if (!GUID.test(tid) || !GUID.test(oid)) fail(400, "Microsoft didn't say which account this is.");
  const known = await people.findOne({ microsoft: { $elemMatch: { tid, oid } } }, { projection: { _id: 1 } }); if (known) return admit(known._id);
  const email = normalizeEmail(claims.email || claims.preferred_username || ""); if (!isValidEmail(email)) fail(400, "Your Microsoft account has no email address. Sign in another way.");
  if (tid === PERSONAL && OWN_MAIL.has(email.split("@")[1])) { const entry = await admit(email); await tie(people, email, tid, oid); return entry; }
  if (!(await slidingWindowCheck({ action: "microsoft-code", key: email, max: 5, windowMs: 3600_000 })).allowed) fail(429, "Too many codes were sent to this address. Try again in an hour.");
  const token = generateToken(), digits = String(randomInt(0, 1000000)).padStart(6, "0");
  await pending.insertOne(row(token, "microsoft-link", { email, tid, oid, codeHash: hashToken(`${token}:${digits}`) }));
  const send = sender || (await import("./email.js")).sendEmail;
  let sent; try { sent = await send({ to: email, subject: `Your Inaya code: ${digits}`, text: `Somebody signed in to Inaya with a Microsoft account that uses this email address. If that was you, type this code on the page that is waiting for it: ${digits}\n\nIt works for 10 minutes, and you only need it once.\n\nIf it wasn't you, ignore this email and don't give the code to anyone. Without it nobody gets in.\n\nInaya Network` }); }
  catch { sent = { sent: false }; }
  if (sent?.sent === false) fail(502, "We couldn't send the code. Sign in another way, or try again later.");
  return { linkToken: token, email };
}

/** The code from the email, typed into the waiting page. */
export async function confirmMicrosoft({ token, code }) {
  if (typeof token !== "string" || !token) fail(400, "Please sign in again."); const { pending, people } = await cols();
  // counted before it is checked, so guesses sent at the same moment can't get past the five tries
  const r = await pending.findOneAndUpdate({ tokenHash: hashToken(token), purpose: "microsoft-link", attempts: { $lt: 5 }, ...live() }, { $inc: { attempts: 1 } });
  if (!r) fail(400, "This code expired or was tried too often. Please sign in again.");
  if (r.codeHash !== hashToken(`${token}:${String(code || "").trim()}`)) fail(400, "That code is not right.");
  const used = await pending.updateOne({ _id: r._id, usedAt: null }, { $set: { usedAt: new Date().toISOString() } }); if (!used.modifiedCount) fail(400, "Please sign in again.");
  const other = await people.findOne({ microsoft: { $elemMatch: { tid: r.tid, oid: r.oid } } }, { projection: { _id: 1 } }); if (other && other._id !== r.email) fail(409, "This Microsoft account already belongs to another email address on Inaya.");
  const entry = await admit(r.email); // a company that insists on its own sign-in is refused before anything is tied
  if (!other) await tie(people, r.email, r.tid, r.oid);
  return entry;
}

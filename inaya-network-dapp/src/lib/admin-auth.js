// src/lib/admin-auth.js
//
// Phase 3 Tier 2 — auth for the internal Enterprise Dashboard. There was
// no "admin" concept anywhere in this codebase before this — every
// existing pattern (wallet signature, Stripe cookie session) is designed
// for a customer accessing their OWN data, not an operator aggregating
// everyone's. Deliberately the simplest viable option per the SOW: a
// single shared admin passphrase, stored as an env var
// (ADMIN_DASHBOARD_PASSPHRASE — set your own value in .env.local /
// Vercel, never commit or paste the actual value anywhere), checked
// server-side before any dashboard route returns data.
//
// Session model: see computeAdminSessionCookieValue() below (signed, expiring session since 8 Dec 2026).

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ADMIN_SESSION_COOKIE = "inaya_admin_session";
// 30 minutes, renewed on activity by GET /api/admin/session (app/admin/layout.js), so an admin is
// signed out 30 minutes after their last activity (founder request, 16 Nov 2026).
const SESSION_MAX_AGE_SECONDS = 30 * 60;

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Compares a submitted passphrase against ADMIN_DASHBOARD_PASSPHRASE. Throws if the env var
 *  isn't configured at all, rather than silently treating "unset" as "any passphrase works." */
export function verifyAdminPassphrase(submittedPassphrase) {
  const expected = process.env.ADMIN_DASHBOARD_PASSPHRASE;
  if (!expected) {
    throw new Error("ADMIN_DASHBOARD_PASSPHRASE is not configured on the server — the dashboard cannot be enabled until it's set.");
  }
  if (!submittedPassphrase) return false;
  return timingSafeStringEqual(submittedPassphrase, expected);
}

// Security Review 8 Dec 2026: the cookie used to be sha256(passphrase), the same value forever, so a copied cookie
// worked until the passphrase changed. It is now a signed session: random id + issue time + expiry, HMAC-signed with
// a key derived from the passphrase. The server rejects it after 30 minutes without activity (the renewal in
// /api/admin/session issues a fresh one) and after 12 hours in any case. Changing ADMIN_DASHBOARD_PASSPHRASE signs
// every admin out at once. No database record and no new env var.
const SESSION_ABSOLUTE_MAX_MS = 12 * 60 * 60 * 1000;

// Individual admins (optional): when ADMIN_EMAILS is set (comma-separated), signing in also needs an Inaya Business
// sign-in for one of those emails, the session records which admin it is, and removing an email from the list ends
// that one admin's access at their next request. Unset: passphrase only, as before.
export function adminEmailAllowList() {
  return String(process.env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

function sessionKey() {
  return createHash("sha256").update(`inaya-admin-session-v2|${process.env.ADMIN_DASHBOARD_PASSPHRASE}`, "utf8").digest();
}
function sign(payload) {
  return createHmac("sha256", sessionKey()).update(payload, "utf8").digest("base64url");
}

/** A fresh signed session value. Pass the current cookie's start time to renew without extending the 12h cap. */
export function computeAdminSessionCookieValue({ startedAt, email } = {}) {
  const now = Date.now();
  const start = Number.isFinite(startedAt) ? startedAt : now;
  const who = email ? Buffer.from(String(email).toLowerCase(), "utf8").toString("base64url") : "-";
  const payload = `v2.${randomBytes(12).toString("base64url")}.${start}.${now + SESSION_MAX_AGE_SECONDS * 1000}.${who}`;
  return `${payload}.${sign(payload)}`;
}

/** Parses and checks a session value; returns { startedAt, email } or null. */
export function readAdminSession(value, now = Date.now()) {
  if (!process.env.ADMIN_DASHBOARD_PASSPHRASE || typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 6 || parts[0] !== "v2") return null;
  const payload = parts.slice(0, 5).join(".");
  if (!timingSafeStringEqual(parts[5], sign(payload))) return null;
  const startedAt = Number(parts[2]); const expiresAt = Number(parts[3]);
  if (!Number.isFinite(startedAt) || !Number.isFinite(expiresAt)) return null;
  if (now >= expiresAt || now - startedAt > SESSION_ABSOLUTE_MAX_MS) return null;
  const email = parts[4] === "-" ? null : Buffer.from(parts[4], "base64url").toString("utf8");
  const allow = adminEmailAllowList();
  if (allow.length && (!email || !allow.includes(email))) return null;
  return { startedAt, email };
}

/** Every dashboard API route calls this first. True only for a correctly signed, unexpired session cookie. */
export function isAdminAuthenticated(req) {
  return readAdminSession(req.cookies.get(ADMIN_SESSION_COOKIE)?.value) !== null;
}

export const ADMIN_SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: SESSION_MAX_AGE_SECONDS,
};

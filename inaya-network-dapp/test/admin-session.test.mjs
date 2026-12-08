// test/admin-session.test.mjs -- Security Review 8 Dec 2026: admin cookie is a signed, expiring session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
process.env.ADMIN_DASHBOARD_PASSPHRASE = "admin-session-test-passphrase";
const { computeAdminSessionCookieValue, readAdminSession, isAdminAuthenticated, ADMIN_SESSION_COOKIE } = await import("../src/lib/admin-auth.js");
const req = (v) => ({ cookies: { get: (n) => (n === ADMIN_SESSION_COOKIE && v ? { value: v } : undefined) } });

test("fresh session is accepted, and each login gets a different value", () => {
  const a = computeAdminSessionCookieValue(), b = computeAdminSessionCookieValue();
  assert.notEqual(a, b);
  assert.ok(isAdminAuthenticated(req(a)));
});
test("the old static sha256(passphrase) cookie no longer works", () => {
  const legacy = createHash("sha256").update(process.env.ADMIN_DASHBOARD_PASSPHRASE).digest("hex");
  assert.equal(isAdminAuthenticated(req(legacy)), false);
});
test("tampered, expired, over-12h and other-passphrase sessions are refused", () => {
  const v = computeAdminSessionCookieValue();
  const parts = v.split("."); parts[3] = String(Date.now() + 99e9);
  assert.equal(readAdminSession(parts.join(".")), null, "extended expiry without re-signing");
  assert.equal(readAdminSession(v, Date.now() + 31 * 60e3), null, "idle > 30 min");
  const old = computeAdminSessionCookieValue({ startedAt: Date.now() - 13 * 3600e3 });
  assert.equal(readAdminSession(old), null, "renewed past the 12h cap");
  process.env.ADMIN_DASHBOARD_PASSPHRASE = "rotated";
  assert.equal(readAdminSession(v), null, "rotating the passphrase signs everyone out");
  process.env.ADMIN_DASHBOARD_PASSPHRASE = "admin-session-test-passphrase";
  assert.ok(readAdminSession(v));
});

test("ADMIN_EMAILS: a session is tied to one admin, and removing that email ends it", () => {
  process.env.ADMIN_EMAILS = "a@inaya.test, b@inaya.test";
  const a = computeAdminSessionCookieValue({ email: "A@inaya.test" });
  assert.equal(readAdminSession(a).email, "a@inaya.test");
  assert.equal(readAdminSession(computeAdminSessionCookieValue()), null, "passphrase-only sessions are refused once the list is set");
  process.env.ADMIN_EMAILS = "b@inaya.test";
  assert.equal(readAdminSession(a), null, "a removed admin is signed out");
  delete process.env.ADMIN_EMAILS;
  assert.ok(readAdminSession(a), "no list: any valid session works, as before");
});

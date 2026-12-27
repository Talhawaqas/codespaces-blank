// Admin > Faucet "return my reward to the pool": admin only, needs the exact confirmation, and never shows library errors.
import test from "node:test";
import assert from "node:assert/strict";
process.env.ADMIN_DASHBOARD_PASSPHRASE = "test-only-passphrase"; delete process.env.ADMIN_EMAIL_ALLOWLIST;
process.env.FAUCET_PRIVATE_KEY = "0x" + "11".repeat(32); process.env.BNB_TESTNET_RPC = "http://127.0.0.1:9/secret-path";
const { GET, POST } = await import("../src/app/api/admin/staking-return/route.js");
const { ADMIN_SESSION_COOKIE, computeAdminSessionCookieValue, isAdminAuthenticated } = await import("../src/lib/admin-auth.js");
const req = (body, cookie) => ({ method: "POST", url: "https://x.test/api", headers: new Headers(), cookies: { get: (n) => (n === ADMIN_SESSION_COOKIE && cookie ? { value: cookie } : undefined) }, json: async () => body });

test("nobody without the admin sign-in can see or send", async () => {
  assert.equal((await GET(req())).status, 401);
  assert.equal((await POST(req({ confirm: "RETURN" }))).status, 401);
  assert.equal((await POST(req({ confirm: "RETURN" }, "forged"))).status, 401);
});
test("an admin still has to confirm, and amounts or addresses in the request are ignored", async () => {
  const cookie = computeAdminSessionCookieValue({}); assert.ok(isAdminAuthenticated(req({}, cookie)));
  for (const b of [null, {}, { confirm: true }, { confirm: "yes", amount: "1", to: "0x1" }]) assert.equal((await POST(req(b, cookie))).status, 400);
});

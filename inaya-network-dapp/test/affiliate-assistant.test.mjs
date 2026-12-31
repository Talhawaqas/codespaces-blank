// test/affiliate-assistant.test.mjs -- Affiliate Portal assistant: status is counts only; guide carries program rules.
import { test, after } from "node:test";
import assert from "node:assert/strict";
const AS = await import("../src/lib/salesPortal/affiliateAssistant.js");
after(async () => { try { await (await (await import("../src/lib/mongodb.js")).default).close(); } catch {} });

test("statusLines gives counts, never business names, emails or amounts", () => {
  const s = AS.statusLines({
    affiliate: { status: "active", email: "aff@x.test", link: "https://x/r/ABCD", clicks: 7 },
    referrals: [{ company: "Secret Foods", status: "approved" }, { company: "Other", status: "under_review" }],
    commissions: [{ customer: "Secret Foods", amount: 298.5, status: "pending_hold" }],
    payouts: [{ amount: 123.45 }] });
  for (const bad of ["Secret", "aff@x", "298", "123", "ABCD"]) assert.ok(!s.includes(bad), `leaked ${bad}`);
  assert.match(s, /Link clicks: 7/); assert.match(s, /Referrals: approved 1, under review 1/);
  assert.match(s, /Commission lines: pending hold 1/); assert.match(s, /Payouts received: 1/);
});

test("guide carries product, rates, hold, disclosure and testnet rules", () => {
  for (const k of ["$7.99", "Business OS has no free trial", "15% for Business", "20% for Enterprise", "10% of each monthly payment", "first 10 paid months", "Business ERP", "held 30 days", "90 days", "disclose", "testnet", "affiliates/portal", "Register referral"]) assert.ok(AS.GUIDE.includes(k), k);
});

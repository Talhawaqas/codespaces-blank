// test/sales-assistant.test.mjs -- Sales Partner Portal assistant: status is counts only (no names, emails, amounts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
const AS = await import("../src/lib/salesPortal/assistant.js");
after(async () => { try { await (await (await import("../src/lib/mongodb.js")).default).close(); } catch {} });

test("statusLines gives counts and rates, never lead or customer details", () => {
  const now = Date.parse("2026-12-20T00:00:00Z");
  const s = AS.statusLines({
    partner: { status: "active", email: "rep@x.test" },
    policy: { monthlyMonths: 10, rates: { business: { annual: 0.15, monthly: 0.1 }, enterprise: { annual: 0.2, monthly: 0.15 } } },
    leads: [{ status: "approved", company: "Secret Foods LLC", contactEmail: "ceo@secret.test", active: true, protectedUntil: "2026-12-25T00:00:00Z" }, { status: "submitted", company: "Other Co" }],
    opps: [{ stage: "demo_done", name: "Secret deal", estimatedValue: 9588 }],
    tasks: [{ status: "open", dueAt: "2026-12-01T00:00:00Z", title: "Call Secret" }, { status: "open", dueAt: "2027-01-01T00:00:00Z" }],
    checklist: [{ key: "profile", label: "Profile", done: true }, { key: "pricing_training", label: "Pricing training", done: false }], now });
  for (const bad of ["Secret", "ceo@", "9588", "rep@x"]) assert.ok(!s.includes(bad), `leaked ${bad}`);
  assert.match(s, /enterprise: 20% annual once, 15% monthly for up to 10 months/);
  assert.match(s, /Leads: approved 1, submitted 1/);
  assert.match(s, /protection ends within 14 days: 1/);
  assert.match(s, /Demo completed 1/);
  assert.match(s, /Open tasks: 2 \(1 overdue\)/);
  assert.match(s, /Onboarding steps not done: 1 \(Pricing training\)/);
});

test("libraryNotes trims to the budget", () => {
  const m = Array.from({ length: 50 }, (_, i) => ({ title: `Doc ${i}`, category: "Pricing", body: "x".repeat(900) }));
  const n = AS.libraryNotes(m, 3000); assert.ok(n.length <= 3000 && n.includes("Doc 0") && !n.includes("Doc 49"));
});

test("guide carries the current prices, trial and testnet rule", () => {
  for (const k of ["$7.99", "$799", "Business OS has no free trial", "testnet", "inayanetwork.com/sales", "15% of the first year"]) assert.ok(AS.GUIDE.includes(k), k);
});

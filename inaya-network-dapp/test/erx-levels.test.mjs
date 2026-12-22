// test/erx-levels.test.mjs -- Action Inbox and Action Inbox Plus (founder decision 22 Dec 2026): not on sale, and what each level allows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { suite, company, turnOn, proposals, onDay, uses } from "./_erx-fixtures.mjs";
import * as E from "../src/lib/erx/engine.js";
import * as I from "../src/lib/erx/inbox.js";
import * as P from "../src/lib/erx/policies.js";
import { erxLevel, inLevel, mayActAlone, maySwitchOn, CORE_MODULES } from "../src/lib/erx/levels.js";
import { WORKFLOWS, availableFor } from "../src/lib/erx/registry.js";
import { ADD_ONS, addOnCatalogue, cleanAddOns, addOnsPrice, upgradeHint, addOnForPlan } from "../src/lib/addOns.js";
import { resolveFeature, isFeatureEnabled } from "../src/lib/featureFlags.js";
import { NAV_ITEMS } from "../src/lib/navigation/navItems.js";
uses("hr_leave_requests", "invoices");

suite([], { more() {
  test("prices are fixed but nothing is on sale: not in a price list, not in a request, for any package or currency", () => {
    assert.equal(ADD_ONS.actions.usd, 49); assert.equal(ADD_ONS.actionsPlus.usd, 99); assert.equal(addOnsPrice({ actions: true }), 49); assert.equal(addOnsPrice({ actionsPlus: true }, { interval: "year" }), 990);
    assert.ok(!addOnCatalogue().some((a) => /^actions/.test(a.id))); assert.equal(addOnCatalogue().length, Object.keys(ADD_ONS).length - 2, "every other add-on is still listed");
    for (const plan of ["starter", "professional", "business", "enterprise"]) for (const k of ["actions", "actionsPlus"]) assert.match(cleanAddOns({ [k]: true }, plan).error, /isn't on sale yet/);
    assert.equal(maySwitchOn({ plan: "enterprise" }), false, "Enterprise can't start it either before it is released");
    ADD_ONS.actions.forSale = ADD_ONS.actionsPlus.forSale = true; try {
      assert.deepEqual(cleanAddOns({ actions: true }, "business").addOns, { actions: true }); assert.match(cleanAddOns({ actions: true, actionsPlus: true }, "business").error, /Choose one of the two/); assert.match(cleanAddOns({ actionsPlus: true }, "enterprise").error, /already includes/); assert.match(cleanAddOns({ actions: true }, "starter").error, /cannot add it/); assert.equal(maySwitchOn({ plan: "enterprise" }), true); assert.equal(maySwitchOn({ plan: "business" }), false);
    } finally { ADD_ONS.actions.forSale = ADD_ONS.actionsPlus.forSale = false; }
    assert.equal(upgradeHint({ actionsPlus: true, connect: true, storageTB: 2 }), null, "Business doesn't include it, so it is no reason to move up");
  });
  test("levels: pilot and Enterprise have everything, the $49 level the daily business, and anything unclear the least", () => {
    const pilot = { features: { FEATURE_ERX: true } }; assert.equal(erxLevel({ plan: "professional", ...pilot }), "plus"); assert.equal(erxLevel({ plan: "enterprise" }), "plus"); assert.equal(erxLevel({ plan: "business", addOns: { actions: true }, ...pilot }), "core", "what they buy replaces the pilot"); assert.equal(erxLevel({ plan: "business", addOns: { actionsPlus: true } }), "plus"); for (const o of [{}, null, { plan: "professional" }, { plan: "starter", addOns: { actionsPlus: true } }]) assert.equal(mayActAlone(o), false);
    for (const k of CORE_MODULES) assert.ok(NAV_ITEMS.some((n) => n.key === k), k); for (const k of ["inventory", "procurement", "crm", "finance", "tasks"]) assert.ok(inLevel({ plan: "business", addOns: { actions: true } }, k)); for (const k of ["hr", "payroll", "documents", "complianceReadiness", "health"]) assert.ok(!inLevel({ plan: "business", addOns: { actions: true } }, k), k);
    const core = WORKFLOWS.filter((w) => availableFor(w, { plan: "business", addOns: { actions: true } })); assert.ok(core.length > 15 && core.every((w) => CORE_MODULES.has(w.module)));
    assert.equal(resolveFeature("FEATURE_ERX", {}, {}, "business", { plan: "business", addOns: { actions: true } }), true); assert.equal(resolveFeature("FEATURE_ERX", { FEATURE_ERX: false }, {}, "business", { plan: "business", addOns: { actions: true } }), false, "the company can switch it off"); assert.equal(resolveFeature("FEATURE_ERX", {}, {}, "enterprise", { plan: "enterprise" }), false, "off by default"); assert.equal(resolveFeature("FEATURE_ERX", {}, { FEATURE_ERX: "off" }, "business", { plan: "business", addOns: { actions: true } }), false, "the platform switch wins"); assert.ok(!addOnForPlan("actions", "starter"));
  });
  test("a company on the $49 level: approvals work, other modules and acting alone don't, also after moving down from Plus", { timeout: 90000 }, async () => {
    const s = await company("lvl", { org: { plan: "business", addOns: { actionsPlus: true }, features: {} } }); await s.c.orgs.updateOne({ _id: s.orgId }, { $unset: { "features.FEATURE_ERX": "" } }); assert.equal(await isFeatureEnabled("FEATURE_ERX", s.oid), true, "bought, so it is on"); const owner = await s.who("owner"); const base = { orgId: s.oid, membership: owner, email: s.team.owner };
    let r = await I.saveSettings({ ...base, input: { workflow: "inventory.shortage", mode: "POLICY" } }); assert.ok(!r.error, r.error); assert.equal(r.level, "plus"); const all = r.workflows.length; const hr = WORKFLOWS.find((w) => w.module === "hr"); r = await I.saveSettings({ ...base, input: { workflow: hr.key, mode: "APPROVE" } }); assert.ok(!r.error, r.error);
    await s.c.orgs.updateOne({ _id: s.orgId }, { $set: { addOns: { actions: true } } }); r = await I.settingsView({ orgId: s.oid, membership: owner }); assert.equal(r.level, "core"); assert.ok(r.workflows.length < all && !r.workflows.some((w) => w.module === "hr")); assert.ok(r.workflows.every((w) => w.area && w.moduleLabel));
    for (const input of [{ workflow: "inventory.shortage", mode: "POLICY" }, { workflow: hr.key, mode: "APPROVE" }]) { const x = await I.saveSettings({ ...base, input }); assert.equal(x.code, "PLAN_UPGRADE_REQUIRED"); }
    assert.equal((await P.createPolicy({ ...base, input: { workflow: "inventory.shortage" } })).code, "PLAN_UPGRADE_REQUIRED"); assert.match((await P.policyObjections({ orgId: s.oid, policy: { policyId: "RULE-0001", limits: {}, unit: "carton", expiresAt: "2099" }, finding: { command: { args: { unit: "carton" } } } }))[0], /part of Action Inbox Plus/, "an older rule stops acting");
    await turnOn(s, "tasks.overdue"); await s.put("tasks", { departmentId: s.A, title: "Late job", assigneeEmail: s.team.lead, status: "TODO", dueDate: onDay(-9), createdByEmail: s.team.owner }); await E.scanCompany({ orgId: s.oid }); const [p] = await proposals(s, "tasks.overdue"); const a = await E.approve({ ...base, proposalId: String(p._id), version: p.version }); assert.ok(!a.error, a.error);
    await s.c.orgs.updateOne({ _id: s.orgId }, { $set: { addOns: {} } }); assert.equal((await E.scanCompany({ orgId: s.oid })).skipped, "off", "the add-on ended: nothing runs, the records stay"); assert.equal((await proposals(s, "tasks.overdue")).length, 1);
  });
} });

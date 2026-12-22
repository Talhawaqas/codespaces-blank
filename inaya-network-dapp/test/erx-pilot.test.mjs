// test/erx-pilot.test.mjs -- Inaya's own panel: starting and ending a pilot, health, one action by its number, and what support never sees.
import assert from "node:assert/strict";
import { test } from "node:test";
import { suite, company, turnOn, proposals, onDay, uses } from "./_erx-fixtures.mjs";
import * as E from "../src/lib/erx/engine.js";
import * as I from "../src/lib/erx/inbox.js";
import { pilots, setPilot, trace } from "../src/lib/erx/pilot.js";
import { isFeatureEnabled } from "../src/lib/featureFlags.js";
uses("calendar_records");
const mine = async (s) => (await pilots()).companies.find((x) => x.orgId === s.oid);

suite([], { more() {
  test("start, use, trace and end: workflows start off, support sees states but no company data, ending stops work and keeps records", { timeout: 90000 }, async () => {
    const s = await company("pilot", { org: { features: {} } }); await s.c.orgs.updateOne({ _id: s.orgId }, { $unset: { "features.FEATURE_ERX": "" }, $set: { ownerEmail: s.team.owner } }); assert.equal(await isFeatureEnabled("FEATURE_ERX", s.oid), false); assert.equal(await mine(s), undefined);
    assert.match((await setPilot({ company: s.oid, enabled: true, actor: "admin" })).error, /who at the company agreed/); assert.match((await setPilot({ company: "nobody@example.test", enabled: true, agreedBy: "x", actor: "admin" })).error, /No company/);
    let r = await setPilot({ company: s.team.owner, enabled: true, agreedBy: "Olga Owner", actor: "Inaya admin" }); assert.ok(r.ok, r.error); assert.equal(await isFeatureEnabled("FEATURE_ERX", s.oid), true); assert.deepEqual(r.company.modes, {}); assert.equal(r.company.agreedBy, "Olga Owner"); assert.equal(r.company.level, "Action Inbox Plus"); assert.equal((await E.scanCompany({ orgId: s.oid })).created, 0, "nothing runs until the owner turns a workflow on");
    const log = await s.c.orgActivity.findOne({ orgId: s.orgId, action: "ACTION_INBOX_PILOT_STARTED" }); assert.equal(log.metadata.agreedBy, "Olga Owner", "the company sees it in its own audit trail");
    await turnOn(s, "tasks.overdue"); await s.put("tasks", { departmentId: s.A, title: "Secret client Zebra", assigneeEmail: s.team.lead, status: "TODO", dueDate: onDay(-9), createdByEmail: s.team.owner }); await E.scanCompany({ orgId: s.oid }); const [p] = await proposals(s, "tasks.overdue"); const a = await E.approve({ orgId: s.oid, membership: await s.who("owner"), email: s.team.owner, proposalId: String(p._id), version: p.version }); assert.ok(!a.error, a.error); const done = (await proposals(s, "tasks.overdue"))[0];
    for (const q of [p.number, p.number.toLowerCase(), done.receipt.id, done.intent.operationId]) { const t = await trace({ company: s.oid, q }); assert.equal(t.items.length, 1, q); assert.equal(t.items[0].decision.by, s.team.owner); assert.equal(t.items[0].receipt.number, done.receipt.number); assert.ok(t.items[0].history.length >= 2); assert.ok(!JSON.stringify(t).includes("Zebra"), "no title, summary or evidence"); }
    const x = await mine(s); assert.equal(x.modes.APPROVE, 1); assert.equal(x.workflows[0].approved, 1); assert.equal(x.duplicates, 0); assert.equal(x.attention, false); assert.ok(!JSON.stringify(x).includes("Zebra"));
    await s.edit("calendar_records", p._id, { xStatus: "UNCERTAIN" }); assert.equal((await mine(s)).attention, true); await s.edit("calendar_records", p._id, { xStatus: "TRACKING" }); await s.put("tasks", { departmentId: s.A, title: "Another late one", assigneeEmail: s.team.lead, status: "TODO", dueDate: onDay(-9), createdByEmail: s.team.owner });
    r = await setPilot({ company: s.oid, enabled: false, actor: "Inaya admin" }); assert.equal(r.company.on, false); assert.equal((await E.scanCompany({ orgId: s.oid })).skipped, "off"); assert.equal((await proposals(s, "tasks.overdue")).length, 1, "nothing new, nothing removed"); assert.equal(await s.c.tasks.countDocuments({ orgId: s.orgId, "origin.source": "inaya-action" }), 1); assert.equal((await mine(s)).on, false);
    r = await setPilot({ company: s.oid, enabled: true, agreedBy: "Olga Owner", actor: "Inaya admin" }); assert.equal(r.company.modes.APPROVE, 1, "their settings are still there"); await E.scanCompany({ orgId: s.oid }); assert.equal((await proposals(s, "tasks.overdue")).length, 2);
  });
  test("another company's number finds nothing, and the API is closed without an admin session", async () => {
    const s = await company("trace-a"), o = await company("trace-b"); await turnOn(s, "tasks.overdue"); await s.put("tasks", { departmentId: s.A, title: "Late", assigneeEmail: s.team.lead, status: "TODO", dueDate: onDay(-9), createdByEmail: s.team.owner }); await E.scanCompany({ orgId: s.oid }); const [p] = await proposals(s, "tasks.overdue"); assert.equal((await trace({ company: o.oid, q: String(p.intent?.operationId || p._id) })).items.length, 0); assert.ok((await trace({ company: s.oid, q: "" })).error);
    const route = await import("../src/app/api/admin/actions/route.js"); const { NextRequest } = await import("next/server"); const url = "http://localhost/api/admin/actions"; assert.equal((await route.GET(new NextRequest(url))).status, 401); assert.equal((await route.POST(new NextRequest(url, { method: "POST", body: JSON.stringify({ company: s.oid, enabled: false }) }))).status, 401); assert.equal(await isFeatureEnabled("FEATURE_ERX", s.oid), true);
  });
} });

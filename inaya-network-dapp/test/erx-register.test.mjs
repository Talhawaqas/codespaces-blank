// test/erx-register.test.mjs -- the module register matches the real product, the Brief and What Changed show checked results,
// and the limits that keep the inbox usable (ERX SOW 2, 7, 10).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { suite, company, turnOn, proposals, ago, onDay, id, uses } from "./_erx-fixtures.mjs";
import * as E from "../src/lib/erx/engine.js";
import * as I from "../src/lib/erx/inbox.js";
import { K, ccol, mutateSettings } from "../src/lib/erx/store.js";
import { WORKFLOWS } from "../src/lib/erx/registry.js";
import { NAV_ITEMS } from "../src/lib/navigation/navItems.js";
import { buildRegister, companyRegister, peopleFor, ROUTE_MODULE, JOB_MODULE, FLAG_MODULE, EXTERNAL, BLOCKED, DEMO_VERIFIED, BASE, NETWORK } from "../src/lib/erx/register.js";
import { markdown, testsByRule, FILE } from "../scripts/erx-register.mjs";
import { generateBusinessBrief } from "../src/lib/business-brief.js";
import { generateWhatChanged } from "../src/lib/activityCenter.js";
import { createCampaign } from "../src/lib/engagement/campaigns.js";
uses("invoices", "marketing_records", "crmContacts", "projects", "calendar_records", "engagement_records"); const root = new URL("..", import.meta.url);
const nav = new Set(NAV_ITEMS.map((n) => n.key));

suite([], { more() {
  test("every screen, company API, scheduled job, feature switch and rule has its place in the register", () => {
    const later = ["/api/cron/founders-journey"]; const same = (real, map, what) => { assert.deepEqual(real.filter((k) => !map[k]), [], `${what} without a module`); assert.deepEqual(Object.keys(map).filter((k) => !real.includes(k) && !later.includes(k)), [], `${what} that no longer exist`); for (const [k, v] of Object.entries(map)) assert.ok(nav.has(v) || v === BASE || v === NETWORK, `${k} -> ${v}`); };
    same(readdirSync(new URL("src/app/api/orgs/", root), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name), ROUTE_MODULE, "API folders");
    same([...new Set(JSON.parse(readFileSync(new URL("vercel.json", root), "utf8")).crons.map((x) => x.path.split("?")[0]))], JOB_MODULE, "scheduled jobs");
    same([...new Set(readFileSync(new URL("src/lib/featureFlags.js", root), "utf8").match(/FEATURE_[A-Z0-9_]{3,}/g))], FLAG_MODULE, "feature switches");
    for (const w of WORKFLOWS) { for (const k of [w.module, ...(w.modules || [])]) assert.ok(nav.has(k), `${w.key}: ${k}`); for (const f of ["label", "about", "trigger", "owner", "done", "recordType", "action", "rule"]) assert.ok(w[f], `${w.key} has no ${f}`); assert.ok(peopleFor(w.audience).length, `${w.key}: nobody can see it`); }
    for (const e of EXTERNAL) for (const k of e.modules) assert.ok(nav.has(k), k); for (const k of Object.keys(BLOCKED)) assert.ok(nav.has(k)); for (const k of DEMO_VERIFIED) assert.ok(WORKFLOWS.some((w) => w.key === k), k);
  });
  test("a module that isn't in this version takes its rules, switches and blocked line with it", () => {
    for (const map of [ROUTE_MODULE, JOB_MODULE, FLAG_MODULE]) for (const v of Object.values(map)) assert.ok(nav.has(v) || v === BASE || v === NETWORK, v);
    const code = nav.has("inayaCode"); assert.equal(WORKFLOWS.some((w) => w.key === "code.token_ending"), code); assert.equal("FEATURE_INAYA_CODE" in FLAG_MODULE, code); assert.equal("inayaCode" in BLOCKED, code); assert.equal(EXTERNAL.some((e) => e.name === "Code server"), code);
  });
  test("coverage counts tested rules only, keeps blocked modules in the total, and the document is up to date", () => {
    const tests = testsByRule(); assert.deepEqual(WORKFLOWS.filter((w) => !tests[w.key].length).map((w) => w.key), [], "rules without a test");
    const { modules, totals } = buildRegister({ tests }); assert.equal(totals.modules, NAV_ITEMS.length); assert.deepEqual(modules.filter((m) => !m.covered && !m.blocked).map((m) => m.key), []); assert.equal(totals.covered + totals.blocked, totals.modules);
    const none = buildRegister({ tests: {} }); assert.equal(none.totals.covered, 3, "without tests only the three result screens count"); assert.equal(readFileSync(FILE, "utf8"), markdown(), "run scripts/erx-register.mjs");
  });
  test("a company's own register: only what its package, switches and industry include, and what is on", { timeout: 60000 }, async () => {
    const s = await company("reg", { org: { plan: "professional" } }); const view = async (z, who = "owner") => I.registerView({ orgId: z.oid, membership: await z.who(who) }); let r = await view(s); const row = (k) => r.modules.find((m) => m.key === k);
    assert.equal(r.modules.length, NAV_ITEMS.length); assert.equal(r.totals.enabled, 0, "everything is off"); for (const k of ["health", "legal", "inayaCode", "aiAssistants"]) assert.ok(!row(k)?.available, k); for (const k of ["tasks", "inventory", "billing"]) assert.equal(row(k).available, true, k);
    await turnOn(s, "tasks.overdue"); await turnOn(s, "hr.onboarding", { paused: true }); r = await view(s); assert.equal(row("tasks").on, true); assert.equal(row("hr").on, false, "paused is not on"); assert.ok(row("hr").rules.some((q) => q.paused)); assert.equal(row("brief").on, true); assert.equal((await view(s, "lead")).status, 403); assert.ok(r.totals.enabled < 8 && r.totals.enabled >= 3, String(r.totals.enabled));
    const h = await company("reg-h", { org: { plan: "enterprise", vertical: "healthcare" } }); r = await view(h); assert.equal(row("health").available, true); assert.equal(row("legal").available, false);
    assert.equal(companyRegister({ org: { plan: "starter" }, settings: { workflows: {} } }).modules.find((m) => m.key === "inventory").available, false);
  });
  test("Brief and What Changed: waiting decisions and checked results, for this reader only, and nothing while it is off", { timeout: 90000 }, async () => {
    const s = await company("brief"); const put = (departmentId, title) => s.put("tasks", { departmentId, title, assigneeEmail: s.team.lead, status: "TODO", priority: "HIGH", dueDate: onDay(-9), createdByEmail: s.team.owner }); const mine = await put(s.A, "Paint the shop"); await put(s.B, "Zebra plan");
    const lines = async (who) => { const m = await s.who(who); const b = await generateBusinessBrief({ orgId: s.oid, membership: m, email: m.email, period: "weekly", includeNarrative: false }); const w = await generateWhatChanged({ scope: "org", orgId: s.oid, membership: m, email: m.email, period: "weekly", orgName: "x" }); const sec = w.sections.find((q) => q.module === "actions")?.bullets || []; const rest = w.sections.filter((q) => q.module !== "actions").flatMap((q) => q.bullets); assert.ok(!rest.some((l) => /Action Inbox/.test(l)), "said once"); return { brief: b.highlights.filter((l) => /Action Inbox|solved and checked|without solving/.test(l)), sec }; };
    assert.deepEqual(await lines("lead"), { brief: [], sec: [] }); await turnOn(s, "tasks.overdue"); await E.scanCompany({ orgId: s.oid }); const all = await proposals(s, "tasks.overdue"); assert.equal(all.length, 2);
    let l = await lines("lead"); assert.match(l.brief[0], /^1 action is waiting for a decision/); assert.deepEqual(l.brief, l.sec); assert.match((await lines("owner")).brief[0], /^2 actions are waiting/); assert.deepEqual((await lines("worker")).brief, []);
    const p = all.find((q) => q.caseKey === String(mine)); const a = await E.approve({ orgId: s.oid, membership: await s.who("lead"), email: s.team.lead, proposalId: String(p._id), version: p.version }); assert.ok(!a.error, a.error); await s.edit("tasks", mine, { status: "DONE" }); await E.trackCompany({ orgId: s.oid });
    l = await lines("lead"); assert.match(l.brief[0], /^1 problem solved and checked in the records, for example: .*Paint the shop/); assert.doesNotMatch(JSON.stringify(await lines("outsider")), /Paint/); const strip = await I.moduleActions({ orgId: s.oid, membership: await s.who("lead"), module: "brief" }); assert.equal(strip.items[0].id, String(p._id), "the Brief links to the same action");
    await s.c.orgs.updateOne({ _id: s.orgId }, { $set: { "features.FEATURE_ERX": false } }); assert.deepEqual(await lines("lead"), { brief: [], sec: [] });
  });
  test("a private action is counted for the person it is about and never named to anyone else", { timeout: 60000 }, async () => {
    const s = await company("quiet"); const x = await ccol(); const at = new Date().toISOString(); const wf = WORKFLOWS.find((w) => w.scope === "person" && !w.entitlement && !w.feature); await turnOn(s, wf.key);
    await x.insertOne({ orgId: s.orgId, kind: K.proposal, number: "ACT-90001", workflow: wf.key, module: wf.module, caseKey: "a", version: 1, xStatus: "OPEN", viewers: [s.team.worker], title: "Zebra private", priority: "HIGH", createdAt: at, updatedAt: at, detectedAt: at, inputs: {}, warehouseIds: [] });
    const say = async (who) => I.resultLines({ orgId: s.oid, membership: await s.who(who), sinceIso: ago(7) }); assert.equal((await say("worker")).length, 1); for (const who of ["owner", "lead", "outsider"]) { assert.deepEqual(await say(who), [], who); assert.equal((await I.inbox({ orgId: s.oid, membership: await s.who(who) })).counts.waiting, 0); }
    await x.updateOne({ orgId: s.orgId, number: "ACT-90001" }, { $set: { xStatus: "CLOSED", closedAt: at, outcome: { achieved: true, label: "ok" } } }); assert.doesNotMatch(JSON.stringify(await say("worker")), /Zebra/);
  });
  test("at most 100 actions of one kind wait at a time; the rest is counted as held and follows when there is room", { timeout: 120000 }, async () => {
    const s = await company("cap"); await s.c.tasks.insertMany(Array.from({ length: 104 }, (_, i) => ({ orgId: s.orgId, departmentId: s.A, title: `Job ${i}`, assigneeEmail: s.team.lead, status: "TODO", dueDate: onDay(-9), createdByEmail: s.team.owner, createdAt: ago(20), updatedAt: ago(20), deletedAt: null }))); await turnOn(s, "tasks.overdue");
    const r = await E.scanCompany({ orgId: s.oid }); assert.equal(r.created, E.MAX_WAITING); assert.equal(r.held, 4); const set = await I.settingsView({ orgId: s.oid, membership: await s.who("owner") }); assert.equal(set.workflows.find((w) => w.key === "tasks.overdue").held, 4);
    const some = (await proposals(s, "tasks.overdue", "OPEN")).slice(0, 5); for (const p of some) { const d = await E.dismiss({ orgId: s.oid, membership: await s.who("lead"), email: s.team.lead, proposalId: String(p._id), version: p.version, reasonCode: "NOT_NEEDED" }); assert.ok(!d.error, d.error); }
    const again = await E.scanCompany({ orgId: s.oid }); assert.equal(again.created, 4); assert.equal(again.held, 0);
  });
  test("an action that is checked again and still true doesn't expire; one that isn't checked any more does", { timeout: 60000 }, async () => {
    const s = await company("fresh"); await s.put("tasks", { departmentId: s.A, title: "Old job", assigneeEmail: s.team.lead, status: "TODO", dueDate: onDay(-9), createdByEmail: s.team.owner }); await turnOn(s, "tasks.overdue"); await E.scanCompany({ orgId: s.oid }); const [p] = await proposals(s, "tasks.overdue"); const later = new Date(Date.parse(p.expiresAt) - 3600000);
    await E.scanCompany({ orgId: s.oid, now: later }); const [q] = await proposals(s, "tasks.overdue"); assert.equal(String(q._id), String(p._id)); assert.equal(q.version, p.version); assert.ok(q.expiresAt > p.expiresAt, "valid for another period");
    await mutateSettings(s.oid, s.team.owner, (v) => ({ ...v, workflows: {} })); const gone = await E.approve({ orgId: s.oid, membership: await s.who("lead"), email: s.team.lead, proposalId: String(q._id), version: q.version, now: new Date(Date.parse(q.expiresAt) + 1000) }); assert.ok(gone.error);
  });
  test("a campaign draft asked for twice with the same operation id is one draft; without an id nothing changes for older callers", { timeout: 60000 }, async () => {
    const s = await company("camp", { org: { plan: "enterprise" } }); const m = await s.who("owner"); const call = (operationId) => createCampaign({ orgId: s.oid, membership: m, actorEmail: m.email, name: "We miss you", useCase: "WIN_BACK", templateId: null, ...(operationId ? { operationId } : {}) }); const op = String(id());
    let [a, b] = await Promise.all([call(op), call(op)]); if (a.error && /use ?case|kind/i.test(a.error)) { assert.fail(a.error); } assert.ok(!a.error && !b.error, a.error || b.error); assert.equal(a.campaign.id, b.campaign.id); a = await call(); b = await call(); assert.notEqual(a.campaign.id, b.campaign.id);
  });
} });

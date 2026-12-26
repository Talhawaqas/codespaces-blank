// test/free-addons.test.mjs -- an add-on given for free until a day, through the real admin route: who may, what opens, that it
// ends by itself, and that it never looks like something the company bought.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
process.env.ADMIN_DASHBOARD_PASSPHRASE ||= "test-admin-passphrase-free-addons"; process.env.FEATURE_INAYA_CONNECT = "on";
const { ADMIN_SESSION_COOKIE, computeAdminSessionCookieValue } = await import("../src/lib/admin-auth.js");
const { POST, GET } = await import("../src/app/api/admin/licenses/[orgId]/route.js");
const { getOrgCollections } = await import("../src/lib/orgs.js");
const { hasAddOn, addOnsPrice, describeAddOns, freeAddOnsOf, canBeFree } = await import("../src/lib/addOns.js");
const { aiPaid, codeLevel, developersOf } = await import("../src/lib/code/private/levels.js");
const { planAllows, requirePlanFeature } = await import("../src/lib/planGates.js");
const { entitledFromOrg } = await import("../src/lib/connect/core.js");
const mongo = (await import("../src/lib/mongodb.js")).default;

const ids = { ent: new ObjectId(), biz: new ObjectId(), pro: new ObjectId() }; let c;
const req = (id, body, auth) => new NextRequest(`http://localhost/api/admin/licenses/${id}`, { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), headers: { "content-type": "application/json", ...(auth ? { cookie: `${ADMIN_SESSION_COOKIE}=${computeAdminSessionCookieValue()}` } : {}) } });
const p = (id) => ({ params: Promise.resolve({ orgId: String(id) }) });
const give = async (id, x, auth = true) => { const r = await POST(req(id, { action: "free_addon", confirm: true, reason: "our own test", ...x }, auth), p(id)); return { status: r.status, ...(await r.json()) }; };
const org = (id) => c.orgs.findOne({ _id: id }); const later = (d) => new Date(Date.now() + d * 86400_000);
before(async () => { c = await getOrgCollections(); const createdAt = new Date().toISOString(); await c.orgs.insertMany([{ _id: ids.ent, name: "free ent", plan: "enterprise", createdAt }, { _id: ids.biz, name: "free biz", plan: "business", createdAt }, { _id: ids.pro, name: "free pro", plan: "professional", createdAt }]); });
after(async () => { await c.orgs.deleteMany({ _id: { $in: Object.values(ids) } }); await (await mongo).close(); });

test("only our admin, with a yes, a reason, a known length and an add-on of that package", async () => {
  assert.equal((await give(ids.ent, { addon: "codeAi", days: 7 }, false)).status, 401);
  assert.equal((await give(ids.ent, { addon: "codeAi", days: 7, confirm: false })).status, 400);
  assert.equal((await give(ids.ent, { addon: "codeAi", days: 7, reason: " " })).status, 400);
  for (const days of [undefined, 1, -7, 3650, "abc", null, {}]) assert.equal((await give(ids.ent, { addon: "codeAi", days })).status, 400, String(days));
  for (const addon of ["erp", "storageTB", "codeTeamDevs", "actions", "__proto__", "constructor", "a.b", "", null, { $ne: 1 }]) assert.equal((await give(ids.biz, { addon, days: 7 })).status, 400, String(addon));
  assert.match((await give(ids.pro, { addon: "codeAi", days: 7 })).error, /isn't an add-on/); assert.equal((await give(new ObjectId(), { addon: "codeAi", days: 7 })).status, 404);
  for (const id of Object.values(ids)) assert.equal((await org(id)).freeAddOns, undefined);
});
test("Inaya Code AI opens, ends by itself on the day, and can be ended early", async () => {
  assert.equal(aiPaid(await org(ids.ent)), false); const r = await give(ids.ent, { addon: "codeAi", days: 14 }); assert.equal(r.status, 200); assert.ok(Math.abs(Date.parse(r.until) - later(14)) < 60_000);
  const o = await org(ids.ent); assert.equal(aiPaid(o), true); assert.equal(aiPaid(o, later(13.9)), true); assert.equal(aiPaid(o, later(14.1)), false); assert.equal(hasAddOn(o, "codeAi"), true); assert.equal(hasAddOn(o, "codeAi", later(15)), false);
  assert.equal(aiPaid({ ...o, plan: "professional" }), false, "only while the package sells it"); assert.equal(o.addOns, undefined, "it is not something they bought"); assert.equal(addOnsPrice(o.addOns), 0); assert.equal(describeAddOns(o.addOns), "");
  const seen = await (await GET(req(ids.ent, null, true), p(ids.ent))).json(); assert.equal(seen.company.freeAddOns.find((a) => a.id === "codeAi").until, r.until);
  assert.equal((await give(ids.ent, { addon: "codeAi", days: 0 })).status, 200); assert.equal(aiPaid(await org(ids.ent)), false);
});
test("the other add-ons open their part too, and close again", async () => {
  await give(ids.biz, { addon: "codeDevops", days: 30 }); await give(ids.biz, { addon: "powerBi", days: 30 }); await give(ids.pro, { addon: "payroll", days: 7 }); await give(ids.pro, { addon: "connect", days: 7 });
  const biz = await org(ids.biz); assert.equal(codeLevel(biz), "devops"); assert.equal(developersOf(biz), 10); assert.equal(codeLevel(biz, later(31)), "included"); assert.equal(developersOf(biz, later(31)), null); assert.equal(planAllows(biz, "powerBi"), true);
  const pro = await org(ids.pro); assert.equal(entitledFromOrg(pro), true); assert.equal(entitledFromOrg({ ...pro, freeAddOns: { connect: { until: later(-1).toISOString() } } }), false);
  assert.equal(await requirePlanFeature(String(ids.pro), "payroll"), null, "also when the gate reads the company itself"); await give(ids.pro, { addon: "payroll", days: 0 }); assert.equal((await requirePlanFeature(String(ids.pro), "payroll")).status, 403);
});
test("damaged data opens nothing, and a paid one stays paid", () => {
  for (const until of ["", "soon", null, {}, [], 0]) assert.equal(aiPaid({ plan: "enterprise", freeAddOns: { codeAi: { until } } }), false, String(until));
  const paid = freeAddOnsOf({ plan: "enterprise", addOns: { codeAi: true } }).find((a) => a.id === "codeAi"); assert.deepEqual([paid.paid, paid.until], [true, null]); assert.equal(canBeFree("erp"), false);
});

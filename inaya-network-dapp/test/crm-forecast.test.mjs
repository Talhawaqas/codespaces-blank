// test/crm-forecast.test.mjs -- sales forecast, targets, areas and sales by campaign: the sums are right, nothing is guessed or counted
// twice, people only see and set what is theirs, and nothing crosses companies.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import * as F from "../src/lib/crm/forecast.js";
import * as C from "../src/lib/crm/campaignSales.js";
import { addMonths, monthEnd, monthOf, today, addDays } from "../src/lib/erp/kit.js";

const orgId = new ObjectId(); const ORG = String(orgId); const other = new ObjectId(); const now = new Date().toISOString(); const day = today(); const m0 = monthOf(day); const m1 = monthOf(addMonths(`${m0}-01`, 1));
let c, sales, ops, ann, bob; const camp = new ObjectId(); const foreign = new ObjectId(); const M = {};
const deal = (x) => c.crmDeals.insertOne({ orgId, departmentId: sales, contactId: ann, projectId: null, title: "D", value: 100, status: "NEW", createdByEmail: "sam@f.example", createdAt: now, updatedAt: now, closedAt: null, deletedAt: null, ...x }).then((r) => r.insertedId);
const as = (k) => ({ orgId: ORG, membership: M[k], email: M[k].email, actorEmail: M[k].email });
const ago = (n) => new Date(Date.now() - n * 86400000).toISOString();

before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections(); await c.orgs.insertMany([{ _id: orgId, name: "f co", createdAt: now }, { _id: other, name: "other f", createdAt: now }]);
  sales = (await c.departments.insertOne({ orgId, name: "Sales", createdAt: now })).insertedId; ops = (await c.departments.insertOne({ orgId, name: "Ops", createdAt: now })).insertedId;
  const add = async (k, role, departmentIds = [], managedDepartmentIds = []) => { await c.orgMembers.insertOne({ orgId, email: `${k}@f.example`, name: k, role, departmentIds, managedDepartmentIds, status: "active", joinedAt: now }); M[k] = await c.orgMembers.findOne({ orgId, email: `${k}@f.example` }); };
  await add("owner", "owner"); await add("lead", "member", [sales], [sales]); await add("sam", "member", [sales]); await add("olga", "member", [ops]);
  const ct = (x) => c.crmContacts.insertOne({ orgId, departmentId: sales, type: "CUSTOMER", createdAt: now, deletedAt: null, ...x }).then((r) => r.insertedId); ann = await ct({ name: "Ann", email: "ann@f.example" }); bob = await ct({ name: "Bob", email: "bob@f.example" });
  await c.db.collection("marketing_records").insertMany([{ _id: camp, orgId, kind: "campaign", name: "Spring mail", status: "SENT", stats: { sent: 50, clicked: 2 }, createdAt: now }, { _id: foreign, orgId: other, kind: "campaign", name: "Secret", status: "SENT", stats: { sent: 1 }, createdAt: now }]);
});
after(async () => {
  for (const k of ["orgMembers", "departments", "crmContacts", "crmDeals", "salesOrders", "orgActivity"]) await c[k].deleteMany({ orgId: { $in: [orgId, other] } });
  for (const k of ["calendar_records", "marketing_records"]) await c.db.collection(k).deleteMany({ orgId: { $in: [orgId, other] } }); await c.orgs.deleteMany({ _id: { $in: [orgId, other] } }); await (await mongoClientPromise).close();
});

test("the forecast puts every deal in one place only, and the sums add up", () => {
  const D = (x) => ({ _id: new ObjectId(), status: "NEW", value: 1000, createdByEmail: "A@x.co", updatedAt: "2026-05-01", ...x });
  const r = F.buildForecast([
    D({ status: "PROPOSAL", expectedClose: "2026-05-20" }), D({ status: "PROPOSAL", expectedClose: "2026-06-02", chance: 80, ownerEmail: "b@x.co" }), D({ status: "WON", closedAt: "2026-05-03T10:00:00Z", value: 500 }), D({ status: "WON", closedAt: "2026-04-03T10:00:00Z" }),
    D({ status: "LOST", closedAt: "2026-05-04T10:00:00Z" }), D({ expectedClose: "2026-05-09" }), D({}), D({ expectedClose: "2027-01-01" }), D({ expectedClose: "2026-05-10", value: null }), D({ expectedClose: "2026-05-10", chance: 0 }),
  ], { months: ["2026-05", "2026-06"], day: "2026-05-10", targets: [{ month: "2026-05", scope: "company", ref: "", amount: 2000 }, { month: "2026-05", scope: "person", ref: "b@x.co", amount: 400 }, { month: "2026-07", scope: "company", ref: "", amount: 9 }] });
  assert.deepEqual(r.months.map((m) => [m.open, m.weighted, m.won, m.expected, m.target, m.reached ?? null]), [[2000, 500, 500, 1000, 2000, 25], [1000, 800, 0, 800, null, null]]);
  assert.equal(r.late.count, 1, "yesterday is late, today is not"); assert.equal(r.undated.count, 1); assert.equal(r.later.count, 1); assert.equal(r.lost, 1); assert.equal(r.noValue, 1);
  assert.deepEqual(r.groups.owner.map((g) => [g.id, g.expected, g.target]), [["a@x.co", 1000, null], ["b@x.co", 800, 400]]); assert.equal(r.total.expected, r.months.reduce((n, m) => n + m.expected, 0));
});

test("deal fields: bad values are refused, old callers change nothing, the campaign comes from the last click", async () => {
  const ok = (input, old) => F.readDealFields({ orgId: ORG, departmentId: String(sales), input, old }); assert.deepEqual(await ok({}), { set: {} });
  for (const bad of [{ expectedClose: "2026-02-31" }, { expectedClose: 5 }, { expectedClose: { $gt: "" } }, { chance: 101 }, { chance: -1 }, { chance: 5.5 }, { chance: "50" }, { ownerEmail: "olga@f.example" }, { ownerEmail: "nobody@f.example" }, { ownerEmail: { $ne: null } }, { areaId: String(new ObjectId()) }, { campaignId: String(foreign) }, { campaignId: "x" }]) assert.ok((await ok(bad)).error, JSON.stringify(bad));
  const good = await ok({ expectedClose: "2027-02-28", chance: 0, ownerEmail: "SAM@f.example", campaignId: String(camp) }); assert.equal(good.set.chance, 0); assert.equal(good.set.ownerEmail, "sam@f.example"); assert.equal(String(good.set.campaignId), String(camp));
  const mk = c.db.collection("marketing_records"); await mk.insertMany([{ orgId, kind: "send", campaignId: camp, email: "ann@f.example", contactId: ann, clickedAt: ago(40) }]); assert.equal(await C.lastClick({ orgId: ORG, contact: { _id: ann, email: "ann@f.example" } }), null, "older than 30 days");
  await mk.insertMany([{ orgId, kind: "send", campaignId: camp, email: "ann@f.example", contactId: ann, clickedAt: ago(5) }, { orgId, kind: "send", campaignId: camp, email: "bob@f.example", contactId: null, clickedAt: ago(20) }]); assert.equal((await C.lastClick({ orgId: ORG, contact: { _id: ann, email: "ann@f.example" } })).name, "Spring mail");
});

test("areas and targets: only the right people, no doubles, 12 months at once, zero removes", async () => {
  assert.equal((await F.saveArea({ ...as("sam"), input: { name: "North" } })).status, 403); const a = await F.saveArea({ ...as("lead"), input: { name: "North", leadEmail: "sam@f.example" } }); assert.ok(a.area.id); assert.equal((await F.saveArea({ ...as("owner"), input: { name: " north " } })).status, 409);
  assert.equal((await F.saveArea({ orgId: String(other), membership: { role: "owner", email: "x@y.z" }, actorEmail: "x@y.z", input: { id: a.area.id, name: "Mine" } })).status, 404);
  const set = (k, x) => F.setTarget({ ...as(k), input: { month: m0, ...x } }); assert.equal((await set("sam", { scope: "person", ref: "sam@f.example", amount: 1 })).status, 403); assert.equal((await set("lead", { scope: "company", amount: 1 })).status, 403); assert.ok((await set("lead", { scope: "person", ref: "olga@f.example", amount: 1 })).error, "not in this manager's team");
  assert.ok((await set("lead", { scope: "person", ref: "sam@f.example", amount: 700 })).ok); await Promise.all(Array.from({ length: 6 }, () => set("owner", { scope: "company", amount: 1000, repeat: 12 }))); assert.ok((await set("owner", { scope: "area", ref: a.area.id, amount: 300 })).ok);
  assert.equal(await c.db.collection("calendar_records").countDocuments({ orgId, kind: "crm_target", scope: "company" }), 12); for (const bad of [{ amount: -1 }, { amount: "5" }, { amount: 5, repeat: 13 }, { amount: 5, month: "2026-13" }, { amount: 5, scope: "x" }]) assert.ok((await set("owner", { scope: "company", ...bad })).error, JSON.stringify(bad));
  await deal({ status: "WON", closedAt: now, value: 250, areaId: new ObjectId(a.area.id), ownerEmail: "sam@f.example" }); await deal({ status: "NEGOTIATION", value: 400, expectedClose: monthEnd(m1) }); await deal({ departmentId: ops, value: 9999, expectedClose: monthEnd(m1) });
  const own = await F.forecast({ ...as("owner"), months: 2 }); assert.equal(own.months[0].won, 250); assert.equal(own.months[0].target, 1000); assert.equal(own.months[0].reached, 25); assert.equal(own.months[1].open, 10399); assert.equal(own.groups.area.find((g) => g.name === "North").target, 300);
  const sam = await F.forecast({ ...as("sam"), months: 2 }); assert.equal(sam.months[1].open, 400, "deals of another department stay hidden"); assert.equal(sam.total.target, null, "a company target next to some of the deals would mislead"); assert.deepEqual(sam.targets.map((t) => t.ref), ["sam@f.example"]);
  assert.deepEqual((await F.forecast({ ...as("olga"), months: 2 })).targets, []); await set("owner", { scope: "company", amount: 0, repeat: 12 }); assert.equal(await c.db.collection("calendar_records").countDocuments({ orgId, kind: "crm_target", scope: "company" }), 0);
  for (const bad of [{ months: 0 }, { months: 13 }, { months: "x" }, { start: "2026-1" }]) assert.ok((await F.forecast({ ...as("owner"), ...bad })).error); await F.saveArea({ ...as("owner"), input: { id: a.area.id, archived: true } }); assert.equal((await F.listAreas(ORG)).length, 0); assert.ok((await F.forecast({ ...as("owner") })).groups.area.some((g) => g.name === "North"), "an archived area keeps its name");
});

test("sales by campaign: deals and orders after a click, never twice", async () => {
  const orders = (x) => c.salesOrders.insertOne({ orgId, departmentId: sales, contactId: bob, orderNumber: "S1", status: "FULFILLED", total: 80, currency: "USD", createdAt: ago(3), deletedAt: null, ...x });
  await deal({ status: "WON", closedAt: now, value: 500, campaignId: camp }); await deal({ value: 70, campaignId: camp });
  await orders({}); await orders({ contactId: ann, total: 999 }); await orders({ status: "CANCELLED", total: 5000 }); await orders({ status: "QUOTE", total: 5000 }); await orders({ createdAt: ago(25), total: 5000 }); await orders({ channel: "ONLINE", status: "CONFIRMED", total: 5000, onlinePayment: { state: "AWAITING_PAYMENT" } });
  await orders({ channel: "POS", departmentId: undefined, status: "COMPLETED", completedAt: ago(1), total: undefined, totals: { totalMinor: 3000 }, refundedMinor: 1000, saleNumber: "P1", orderNumber: undefined });
  assert.ok((await C.saveCampaign({ ...as("sam"), input: { name: "Fair", channel: "EVENT" } })).error); const fair = await C.saveCampaign({ ...as("lead"), input: { name: "Fair", channel: "EVENT", cost: 50 } }); assert.ok(fair.campaign.id); await C.saveCampaign({ ...as("owner"), input: { id: String(camp), cost: 100 } });
  assert.equal((await C.saveCampaign({ ...as("owner"), input: { id: String(foreign), cost: 1 } })).status, 404); for (const bad of [{ name: "x" }, { name: "Good", channel: "NOPE" }, { name: "Good", channel: "PRINT", cost: -1 }, { name: "Good", channel: "PRINT", startedOn: "soon" }]) assert.ok((await C.saveCampaign({ ...as("owner"), input: bad })).error, JSON.stringify(bad));
  const r = await C.campaignSales(as("owner")); const s = r.campaigns.find((x) => x.id === String(camp)); assert.deepEqual([s.deals, s.wonDeals, s.wonValue, s.openValue, s.orders, s.orderValue, s.customers, s.earned, s.cost, s.back], [2, 1, 500, 70, 2, 100, 2, 600, 100, 6]);
  assert.equal(r.campaigns.find((x) => x.name === "Fair").back, 0); assert.ok(!JSON.stringify(r).includes("Secret")); assert.equal((await C.campaignSales(as("sam"))).status, 403); assert.ok((await C.campaignSales({ ...as("owner"), days: "x" })).error);
  assert.equal((await F.salesOptions({ ...as("olga"), departmentId: String(sales) })).status, 404, "not her department");
  const o = await F.salesOptions({ ...as("lead"), departmentId: String(sales) }); assert.deepEqual(o.campaigns.map((x) => x.name).sort(), ["Fair", "Spring mail"]); assert.deepEqual(o.people.filter((p) => p.target).map((p) => p.email), ["lead@f.example", "sam@f.example"]);
});

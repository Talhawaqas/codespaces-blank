// test/erx-storm.test.mjs -- ERX under a storm: about 100 shortages, hundreds of right, wrong and conflicting decisions at the
// same moment, stops and rules changed in the middle. Whatever happens, nothing is done without permission, nothing is
// done twice, no branch is promised stock it can't get, and every record says who allowed it.
// Run: node --env-file=.env.local --import ./test/_next-loader.mjs --test --test-force-exit test/erx-storm.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { ccol } from "../src/lib/commerce/store.js";
import { K, mutateSettings, ensureErxIndexes } from "../src/lib/erx/store.js";
import * as E from "../src/lib/erx/engine.js";
import * as I from "../src/lib/erx/inbox.js";
import * as P from "../src/lib/erx/policies.js";
import { recordStockMovement } from "../src/lib/inventory.js";

let c, x; const orgs = []; const DAY = 86400000; const iso = (ms) => new Date(ms).toISOString(); const noon = (d) => { const t = new Date(Date.now() - d * DAY); t.setUTCHours(12, 0, 0, 0); return t.toISOString(); };
let seed = Number(process.env.STORM_SEED || 11); const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); const pick = (a) => a[Math.floor(rnd() * a.length)];
before(async () => { await ensureOrgIndexes(); await ensureErxIndexes(); c = await getOrgCollections(); x = await ccol(); });
after(async () => {
  for (const n of ["org_members", "departments", "projects", "tasks", "warehouses", "products", "suppliers", "calendar_records", "stock_levels", "stock_movements", "purchase_requests", "purchase_orders", "org_activity", "org_notifications", "notifications", "audit_chain_entries", "audit_chain_heads"]) await c.db.collection(n).deleteMany({ orgId: { $in: [...orgs, ...orgs.map(String)] } });
  await c.orgs.deleteMany({ _id: { $in: orgs } }); await (await mongoClientPromise).close();
});

/** One central store and two shops. Every product is short in one shop; every fourth is short in both, with only enough to spare for one. */
async function chain(products) {
  const orgId = new ObjectId(); orgs.push(orgId); const ORG = String(orgId); const at = iso(Date.now() - 20 * DAY); const u = ORG.slice(-8);
  await c.orgs.insertOne({ _id: orgId, name: "ERX storm", features: { FEATURE_ERX: true }, createdAt: at });
  const dep = {}; for (const n of ["North", "South", "Central"]) dep[n] = (await c.departments.insertOne({ orgId, name: n, createdAt: at })).insertedId;
  const wh = {}; for (const n of Object.keys(dep)) wh[n] = (await c.warehouses.insertOne({ orgId, departmentId: dep[n], name: n, createdAt: at })).insertedId;
  const who = {}; const add = async (name, f) => { who[name] = { orgId, email: `${name}-${u}@erx.example`, status: "active", role: "member", departmentIds: [], managedDepartmentIds: [], joinedAt: at, ...f }; who[name]._id = (await c.orgMembers.insertOne({ ...who[name] })).insertedId; };
  await add("owner", { role: "owner" }); await add("admin", { role: "admin" }); const all = Object.values(dep);
  await add("north", { departmentIds: [dep.North, dep.Central], managedDepartmentIds: [dep.North], commerceRole: "manager" }); await add("south", { departmentIds: [dep.South, dep.Central], managedDepartmentIds: [dep.South], commerceRole: "manager" });
  await add("cashier", { departmentIds: all, commerceRole: "cashier" }); await add("clerk", { departmentIds: all }); await add("finance", { departmentIds: all, financeRole: "manager" });
  const items = []; const moves = []; const levels = [];
  for (let i = 0; i < products; i++) {
    const both = i % 4 === 0; const pid = new ObjectId(); const spare = both ? 22 : 46; items.push({ pid, both, shops: both ? ["North", "South"] : [i % 2 ? "North" : "South"], spare: spare - 10 });
    await c.products.insertOne({ _id: pid, orgId, departmentId: dep.Central, sku: `S-${i}`, name: `Item ${i}`, unit: "carton", unitPrice: 5, status: "ACTIVE", deletedAt: null, createdAt: at, locationRules: [{ warehouseId: String(wh.Central), safetyStock: 10 }, ...items[i].shops.map((n) => ({ warehouseId: String(wh[n]), safetyStock: 6 }))] });
    levels.push({ orgId, productId: pid, warehouseId: wh.Central, quantity: spare, reserved: 0, updatedAt: at }); moves.push({ orgId, productId: pid, warehouseId: wh.Central, delta: spare, type: "OPENING", createdAt: at, createdByEmail: "seed" });
    for (const s of items[i].shops) { levels.push({ orgId, productId: pid, warehouseId: wh[s], quantity: 18, reserved: 0, updatedAt: at }); moves.push({ orgId, productId: pid, warehouseId: wh[s], delta: 60, type: "OPENING", createdAt: at, createdByEmail: "seed" }); for (let d = 1; d <= 7; d++) moves.push({ orgId, productId: pid, warehouseId: wh[s], delta: -6, type: "SALE", createdAt: noon(d), createdByEmail: "seed" }); }
  }
  const sup = (await c.suppliers.insertOne({ orgId, departmentId: dep.Central, name: "Supplier", createdAt: at, deletedAt: null })).insertedId;
  await x.insertMany(items.map((i) => ({ orgId, kind: "i_supplier_item", supplierId: sup, productId: i.pid, price: 2, currency: "USD", leadTimeDays: 4, moq: 0, orderMultiple: 6, preferred: true, updatedAt: at })));
  await c.stockMovements.insertMany(moves); await c.stockLevels.insertMany(levels);
  const setMode = (mode) => mutateSettings(ORG, who.owner.email, (s) => ({ ...s, workflows: { ...s.workflows, "inventory.shortage": { mode, config: { transitDays: 1 } }, "procurement.shortfall": { mode: "OFF" } } })); await setMode("APPROVE");
  const props = (q = {}) => x.find({ orgId, kind: K.proposal, workflow: "inventory.shortage", ...q }).toArray(); const transfers = () => x.find({ orgId, kind: "i_transfer" }).toArray();
  const act = (name, p, o = {}) => E.approve({ orgId: ORG, membership: who[name], email: who[name].email, proposalId: String(p._id), version: p.version, ...o });
  return { orgId, ORG, dep, wh, who, items, props, transfers, act, setMode, scan: (o = {}) => E.scanCompany({ orgId: ORG, ...o }) };
}
const shopOf = (s, p) => Object.keys(s.wh).find((n) => String(s.wh[n]) === String(p.command?.args?.toWarehouseId));
const mayApprove = (s, name, p) => ["owner", "admin"].includes(name) || (name === "north" && shopOf(s, p) === "North") || (name === "south" && shopOf(s, p) === "South");

/** The rules that must hold at the end, worked out from the raw records and not from ERX's own answers. */
async function audit(s, { rule = null } = {}) {
  const [ts, ps] = await Promise.all([s.transfers(), s.props()]); const byId = new Map(ps.map((p) => [String(p._id), p])); const email = Object.fromEntries(Object.entries(s.who).map(([n, m]) => [m.email, n]));
  assert.equal(new Set(ts.map((t) => t.origin?.actionId)).size, ts.length, "one record for one action");
  const receipts = ps.filter((p) => p.receipt); assert.equal(receipts.length, ts.length, "a receipt for every record and a record for every receipt"); assert.equal(new Set(receipts.map((p) => String(p.receipt.id))).size, ts.length);
  const log = await c.orgActivity.find({ orgId: s.orgId }).toArray();
  for (const t of ts) {
    const p = byId.get(t.origin.actionId); assert.ok(p, "the action it came from exists"); const n = email[p.decision.by]; assert.ok(mayApprove(s, n, p), `${n} may not approve this`); assert.equal(t.origin.authorizedBy, p.decision.by);
    assert.equal(t.lines[0].quantity, p.command.args.quantity, "exactly the approved amount"); assert.equal(String(t.toWarehouseId), String(p.command.args.toWarehouseId)); if (p.decision.kind === "AUTOMATIC") assert.ok(rule && p.command.args.quantity <= rule.perAction, "inside the rule");
    assert.ok(log.some((e) => String(e.recordId) === String(p._id) && ["ACTION_APPROVED", "ACTION_ALLOWED_BY_RULE"].includes(e.action)), "written in the history");
  }
  assert.ok(ts.every((t) => String(t.fromWarehouseId) === String(s.wh.Central)), "a shop that is short itself never has to give");
  for (const i of s.items) { const promised = ts.filter((t) => String(t.lines[0].productId) === String(i.pid) && !["CANCELLED", "REJECTED"].includes(t.status)).reduce((n, t) => n + t.lines[0].quantity, 0); assert.ok(promised <= i.spare, `promised ${promised}, only ${i.spare} to spare`); }
  assert.equal(ps.filter((p) => p.xStatus === "EXECUTING").length, 0, "nothing left half done"); return { ts, ps };
}

test("a storm of 700 decisions by everyone at once: only permitted ones do anything, each exactly once", { timeout: 240000 }, async () => {
  const s = await chain(80), other = await chain(2); let r = await s.scan({ budget: 4000 }); assert.deepEqual(r.errors, []); await other.scan(); let ps = await s.props({ xStatus: "OPEN" }); console.log("scan", JSON.stringify({ ...r, byWorkflow: undefined }), JSON.stringify((await s.props()).reduce((a, p) => ({ ...a, [p.xStatus]: (a[p.xStatus] || 0) + 1 }), {}))); assert.ok(ps.length >= 90, `${ps.length} found`);
  const names = ["owner", "admin", "north", "south", "cashier", "clerk", "finance", "stranger", "north", "south"]; let allowedWrongly = 0; const codes = {};
  const one = async (i) => {
    const p = ps[i % ps.length]; const n = pick(names); const kind = rnd(); let a;
    if (n === "stranger") a = await E.approve({ orgId: s.ORG, membership: null, email: other.who.owner.email, proposalId: String(p._id), version: p.version }).catch((e) => ({ error: e.message, code: "THROW" }));
    else if (kind < 0.12) a = await s.act(n, p, { version: p.version + pick([1, -1, 99]) });
    else if (kind < 0.18) a = await s.act(n, p, { contentHash: "0".repeat(64) });
    else if (kind < 0.24) a = await E.requestChange({ orgId: s.ORG, membership: s.who[n], email: s.who[n].email, proposalId: String(p._id), version: p.version, quantity: pick([1, 6, 9999, -5, 0, "abc", null, 1e308]) });
    else if (kind < 0.3) a = await E.dismiss({ orgId: s.ORG, membership: s.who[n], email: s.who[n].email, proposalId: String(p._id), version: p.version, reasonCode: pick(["NOT_NEEDED", "OTHER", "__proto__", null]) });
    else if (kind < 0.34) a = await E.approve({ orgId: other.ORG, membership: other.who.owner, email: other.who.owner.email, proposalId: String(p._id), version: p.version });
    else a = await s.act(n, p);
    if (!a.error && (n === "stranger" || !mayApprove(s, n, p))) allowedWrongly++; const k = a.error ? a.code || a.status : "ok"; codes[k] = (codes[k] || 0) + 1;
  };
  let next = 0; await Promise.all(Array.from({ length: 24 }, async () => { while (next < 700) await one(next++); }));
  assert.equal(allowedWrongly, 0); assert.ok(!codes.THROW, "no crash"); const { ts } = await audit(s); assert.ok(ts.length > 30, `${ts.length} done`); assert.equal((await other.transfers()).length, 0, "the other company is untouched");
  r = await s.scan({ budget: 4000 }); assert.deepEqual(r.errors, []); await audit(s); console.log("storm", ps.length, "actions", ts.length, "done", JSON.stringify(codes));
});

test("two shops want the last spare stock at the same moment: never more than there is", { timeout: 120000 }, async () => {
  const s = await chain(40); s.items = s.items.filter((i) => i.both); await s.scan({ budget: 4000 }); const ps = (await s.props({ xStatus: "OPEN" })).filter((p) => s.items.some((i) => String(i.pid) === String(p.command.args.productId))); assert.ok(ps.length >= 10);
  await Promise.all(ps.flatMap((p) => [s.act("owner", p), s.act(shopOf(s, p).toLowerCase(), p)])); await audit(s);
});

test("stop pressed in the middle, permission taken away in the middle, stock sold in the middle", { timeout: 180000 }, async () => {
  const s = await chain(48); await s.scan({ budget: 4000 }); const ps = await s.props({ xStatus: "OPEN" }); const half = ps.slice(0, 24), rest = ps.slice(24);
  const run = half.map((p) => s.act("owner", p)); await I.setStop({ orgId: s.ORG, membership: s.who.owner, email: s.who.owner.email, on: true, reason: "Stock count" }); await Promise.all(run); const n = (await s.transfers()).length;
  const blocked = await Promise.all(rest.map((p) => s.act("admin", p))); assert.ok(blocked.every((a) => a.error)); assert.equal((await s.transfers()).length, n, "nothing moves while it is stopped"); await s.scan({ budget: 4000 }); assert.equal((await s.transfers()).length, n);
  await I.setStop({ orgId: s.ORG, membership: s.who.owner, email: s.who.owner.email, on: false }); s.who.north = { ...s.who.north, managedDepartmentIds: [], commerceRole: null }; await c.orgMembers.updateOne({ _id: s.who.north._id }, { $set: { managedDepartmentIds: [], commerceRole: null } });
  const now = await s.props({ xStatus: "OPEN" }); const gone = await Promise.all(now.map((p) => s.act("north", p))); assert.ok(gone.every((a) => a.error), "a manager who lost the role can't approve"); assert.equal((await s.transfers()).length, n);
  const sell = now.slice(0, 12).map((p) => recordStockMovement({ orgId: s.ORG, productId: String(p.command.args.productId), warehouseId: String(p.command.args.toWarehouseId), delta: -3, type: "SALE", actorEmail: "till" }));
  await Promise.all([...sell, ...now.map((p) => s.act("owner", p))]); const mayNorth = s.who.north; s.who.north = { ...mayNorth }; await audit(s);
});

test("a rule with limits, checked by many workers at once, never does more than it allows; a crash is finished once", { timeout: 180000 }, async () => {
  const s = await chain(16); const item = s.items.find((i) => !i.both && i.shops[0] === "North"); await s.setMode("POLICY"); const rule = { perAction: 12, perDayCount: 1 };
  const made = await P.createPolicy({ orgId: s.ORG, membership: s.who.owner, email: s.who.owner.email, input: { workflow: "inventory.shortage", productId: String(item.pid), fromWarehouseId: String(s.wh.Central), toWarehouseId: String(s.wh.North), ...rule } }); assert.ok(!made.error, made.error);
  await Promise.all(Array.from({ length: 8 }, () => s.scan({ budget: 4000 }))); let ts = await s.transfers(); assert.equal(ts.length, 1, "only the product in the rule, once"); assert.equal(String(ts[0].lines[0].productId), String(item.pid)); await audit(s, { rule });
  const ps = (await s.props({ xStatus: "OPEN" })).slice(0, 9); await Promise.all(ps.map((p, i) => s.act("owner", p, { fault: ["before_command", "after_command", "slow_command"][i % 3] }).catch(() => null)));
  await new Promise((r) => setTimeout(r, 1200)); const later = new Date(Date.now() + 10 * 60000); await x.updateMany({ orgId: s.orgId, kind: K.proposal, "intent.leaseUntil": { $exists: true } }, { $set: { "intent.leaseUntil": iso(Date.now() - 60000) } });
  await Promise.all([E.recoverCompany({ orgId: s.ORG, now: later }), E.recoverCompany({ orgId: s.ORG, now: later }), E.recoverCompany({ orgId: s.ORG, now: later })]); await E.recoverCompany({ orgId: s.ORG, now: later }); ts = await s.transfers(); assert.equal(new Set(ts.map((t) => t.origin.actionId)).size, ts.length, "a crash never makes two"); await audit(s, { rule });
});

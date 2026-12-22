// test/erx-engine.test.mjs -- ERX engine: the acceptance cases of ERX SOW section 8 for the retail workflow.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { ccol } from "../src/lib/commerce/store.js";
import { K, mutateSettings, ensureErxIndexes } from "../src/lib/erx/store.js";
import * as E from "../src/lib/erx/engine.js";
import * as P from "../src/lib/erx/policies.js";
import { calculate, packRound } from "../src/lib/erx/shortage.js";
import { validateCommand } from "../src/lib/erx/actions.js";
import { createTransfer, transitionTransfer } from "../src/lib/stock-control/transfers.js";
import { requestFromRecommendation } from "../src/lib/stock-control/replenish.js";
import { createTaskFromProposal } from "../src/lib/ai-record-creation.js";
import { getFreeStock, recordStockMovement } from "../src/lib/inventory.js";
import { noRawDates } from "./_erx-fixtures.mjs";

const orgs = []; let c, x;
const DAY = 86400000; const iso = (ms) => new Date(ms).toISOString(); const noon = (d) => { const t = new Date(Date.now() - d * DAY); t.setUTCHours(12, 0, 0, 0); return t.toISOString(); };
before(async () => { await ensureOrgIndexes(); await ensureErxIndexes(); c = await getOrgCollections(); x = await ccol(); });
after(async () => {
  for (const n of ["orgs", "org_members", "departments", "projects", "tasks", "warehouses", "products", "suppliers", "calendar_records", "stock_levels", "stock_movements", "purchase_requests", "purchase_orders", "org_activity", "org_notifications", "notifications"]) await c.db.collection(n).deleteMany({ orgId: { $in: [...orgs, ...orgs.map(String)] } }).catch(() => {});
  await c.orgs.deleteMany({ _id: { $in: orgs } }); await (await mongoClientPromise).close();
});

/** A fictional shop: 2 branches, one milk carton. Destination 18, 7 days x 6 sold; source can spare 36 after 6 reserved and a floor of 10. */
async function shop({ sourceOnHand = 52, mode = "APPROVE", feature = true, lead = 4, sold = 6, transit = 1, price = 2.4, pack = 6, days = 7, dest = 18 } = {}) {
  const orgId = new ObjectId(); orgs.push(orgId); const ORG = String(orgId); const at = iso(Date.now() - 20 * DAY);
  await c.orgs.insertOne({ _id: orgId, name: "ERX test shop", features: feature ? { FEATURE_ERX: true } : {}, createdAt: at });
  const dep = (await c.departments.insertOne({ orgId, name: "Retail", createdAt: at })).insertedId; const dep2 = (await c.departments.insertOne({ orgId, name: "Warehouse", createdAt: at })).insertedId;
  const wh = async (name, d) => (await c.warehouses.insertOne({ orgId, departmentId: d, name, createdAt: at })).insertedId; const S = await wh("Central", dep2), D = await wh("High Street", dep);
  const member = async (email, extra) => { const m = { orgId, email, status: "active", role: "member", departmentIds: [], managedDepartmentIds: [], joinedAt: at, ...extra }; m._id = (await c.orgMembers.insertOne(m)).insertedId; return m; };
  const u = ORG.slice(-8); const owner = await member(`owner-${u}@erx.example`, { role: "owner" }), admin = await member(`admin-${u}@erx.example`, { role: "admin" }), manager = await member(`mgr-${u}@erx.example`, { departmentIds: [dep, dep2], managedDepartmentIds: [dep], commerceRole: "manager" }), staff = await member(`staff-${u}@erx.example`, { departmentIds: [dep] }), other = await member(`far-${u}@erx.example`, { departmentIds: [dep], managedDepartmentIds: [dep], commerceRole: "manager", locationIds: [String(D)] });
  const pid = (await c.products.insertOne({ orgId, departmentId: dep, sku: "MILK-CTN", name: "Milk 1 L, carton", unit: "carton", unitPrice: 5, status: "ACTIVE", deletedAt: null, createdAt: at, safetyStock: 6, locationRules: [{ warehouseId: String(S), safetyStock: 10 }] })).insertedId;
  const mv = (w, delta, type, when) => ({ orgId, productId: pid, warehouseId: w, delta, type, createdAt: when, createdByEmail: "seed" });
  const rows = [mv(S, sourceOnHand, "OPENING", at), mv(D, dest + days * sold, "OPENING", days === 7 ? at : noon(days))]; for (let d = 1; d <= days; d++) if (sold) rows.push(mv(D, -sold, "SALE", noon(d)));
  await c.stockMovements.insertMany(rows); await c.stockLevels.insertMany([{ orgId, productId: pid, warehouseId: S, quantity: sourceOnHand, reserved: 6, updatedAt: at }, { orgId, productId: pid, warehouseId: D, quantity: dest, reserved: 0, updatedAt: at }]);
  const sup = (await c.suppliers.insertOne({ orgId, departmentId: dep, name: "Northfield Dairy", createdAt: at, deletedAt: null })).insertedId;
  await x.insertOne({ orgId, kind: "i_supplier_item", supplierId: sup, productId: pid, price, currency: "USD", leadTimeDays: lead, moq: 0, orderMultiple: pack, preferred: true, updatedAt: at });
  if (mode) await mutateSettings(ORG, owner.email, (s) => ({ ...s, workflows: { "inventory.shortage": { mode, config: transit === null ? {} : { transitDays: transit } }, "procurement.shortfall": { mode: mode === "POLICY" ? "APPROVE" : mode } } }));
  const props = (q = {}) => x.find({ orgId, kind: K.proposal, ...q }).sort({ createdAt: 1 }).toArray(); const transfers = () => x.find({ orgId, kind: "i_transfer" }).toArray();
  const scan = (o = {}) => E.scanCompany({ orgId: ORG, ...o }); const approve = (p, m = manager, o = {}) => E.approve({ orgId: ORG, membership: m, email: m.email, proposalId: String(p._id), version: p.version, ...o });
  const rule = (o = {}) => P.createPolicy({ orgId: ORG, membership: owner, email: owner.email, input: { workflow: "inventory.shortage", productId: String(pid), fromWarehouseId: String(S), toWarehouseId: String(D), perAction: 12, perDayCount: 1, ...o } });
  const sell = async (n) => assert.ok(!(await recordStockMovement({ orgId: ORG, productId: String(pid), warehouseId: String(D), delta: -n, type: "SALE", actorEmail: "till" })).error);
  return { orgId, ORG, S, D, dep, dep2, pid, sup, owner, admin, manager, staff, other, props, transfers, scan, approve, rule, sell, level: (w) => getFreeStock(ORG, String(pid), String(w)) };
}
const open = async (s, wf = "inventory.shortage") => { const p = (await s.props({ workflow: wf, xStatus: { $in: ["OPEN", "REVIEW", "SHADOW"] } })).at(-1); if (p) noRawDates(p); return p; };

test("arithmetic: 42/7=6, 18/6=3 days, 4x6+6=30, gap 12; inbound, packs and rounding", () => {
  assert.deepEqual(calculate({ free: 18, sold: 42, leadDays: 4, safety: 6, unit: "carton" }), { daily: 6, coverDays: 3, needed: 30, gap: 12, openGap: 12 });
  assert.equal(calculate({ free: 18, sold: 42, leadDays: 4, safety: 6, onTimeInbound: 12 }).gap, 0); assert.equal(calculate({ free: 18, sold: 42, leadDays: 4, safety: 6, otherInbound: 12 }).openGap, 0);
  assert.equal(calculate({ free: 0, sold: 0, leadDays: 4, safety: 6 }).coverDays, null); assert.equal(calculate({ free: 5, sold: 10, leadDays: 3, safety: 2 }).gap, 2); assert.equal(calculate({ free: 1, sold: 3.5, leadDays: 2, safety: 0.25, unit: "kg" }).gap, 0.25);
  assert.equal(packRound(7, { pack: 6 }), 12); assert.equal(packRound(12, { pack: 6 }), 12); assert.equal(packRound(7, { pack: 6, moq: 20 }), 24); assert.equal(packRound(5), 5);
});

test("existing services: the same operation id gives one record, also at the same moment; calls without one are unchanged", { timeout: 60000 }, async () => {
  const s = await shop({ mode: null }); const input = { fromWarehouseId: String(s.S), toWarehouseId: String(s.D), lines: [{ productId: String(s.pid), quantity: 2 }] };
  const many = await Promise.all(Array.from({ length: 8 }, () => createTransfer({ orgId: s.ORG, membership: s.owner, actorEmail: s.owner.email, input: { ...input, operationId: "op:transfer:1" } })));
  assert.equal(new Set(many.map((r) => r.transfer.id)).size, 1); assert.equal(many.filter((r) => !r.duplicate).length, 1); assert.equal((await s.transfers()).length, 1);
  await createTransfer({ orgId: s.ORG, membership: s.owner, actorEmail: s.owner.email, input }); await createTransfer({ orgId: s.ORG, membership: s.owner, actorEmail: s.owner.email, input }); assert.equal((await s.transfers()).length, 3, "manual transfers are never merged");
  assert.equal((await createTransfer({ orgId: s.ORG, membership: s.owner, actorEmail: s.owner.email, input: { ...input, operationId: "a b" } })).status, 400);
  const pr = await Promise.all(Array.from({ length: 5 }, () => requestFromRecommendation({ orgId: s.ORG, membership: s.owner, actorEmail: s.owner.email, input: { productId: String(s.pid), quantity: 6, operationId: "op:request:1" } }))); assert.equal(await c.purchaseRequests.countDocuments({ orgId: s.orgId }), 1); assert.equal(new Set(pr.map((r) => r.request.id)).size, 1);
  const project = (await c.projects.insertOne({ orgId: s.orgId, departmentId: s.dep, name: "P", createdAt: iso(Date.now()) })).insertedId; const task = (o) => createTaskFromProposal({ orgId: s.ORG, projectId: String(project), title: "T", actorEmail: s.owner.email, ...o });
  const ts = await Promise.all(Array.from({ length: 5 }, () => task({ operationId: "op:task:0001" }))); assert.equal(new Set(ts.map((t) => String(t.task._id))).size, 1); await task({}); await task({}); assert.equal(await c.tasks.countDocuments({ orgId: s.orgId }), 3);
});

test("off: nothing is scanned, proposed or written; observe records without writing; recommend can't execute", { timeout: 60000 }, async () => {
  const off = await shop({ feature: false }); assert.deepEqual(await off.scan(), { skipped: "off" }); assert.equal((await off.props()).length, 0);
  const none = await shop({ mode: null }); await none.scan(); assert.equal((await none.props()).length, 0, "every workflow is off until a company chooses a mode");
  const s = await shop({ mode: "OBSERVE" }); await s.scan(); const p = await open(s); assert.equal(p.xStatus, "SHADOW"); assert.equal(p.command.args.quantity, 12); assert.equal((await s.approve(p)).code, "OBSERVE_ONLY"); assert.equal((await s.transfers()).length, 0);
  const r = await shop({ mode: "RECOMMEND" }); await r.scan(); assert.equal((await r.approve(await open(r))).code, "RECOMMEND_ONLY"); assert.equal((await r.transfers()).length, 0);
});

test("first release: 12 cartons proposed with its sum and sources, approved once, on hand only rises on receipt, open inbound suppresses", { timeout: 90000 }, async () => {
  const s = await shop(); const r = await s.scan(); assert.equal(r.created, 1); assert.deepEqual(r.errors, []); const p = await open(s);
  assert.deepEqual([p.inputs.daily, p.inputs.coverDays, p.inputs.needed, p.inputs.gap], [6, 3, 30, 12]); assert.equal(p.command.type, "transfer.request"); assert.equal(p.command.args.quantity, 12);
  assert.ok(p.evidence.some((e) => e.label === "Central can spare" && e.value === "36 cartons")); assert.ok(p.evidence.every((e) => e.link)); assert.ok(p.workings.some((w) => w.formula === "4 x 6 + 6" && w.value === "30 cartons"));
  assert.ok(p.alternatives.some((a) => a.key === "buy") && p.alternatives.some((a) => a.key === "wait")); assert.match(p.preview.after[1], /doesn't move yet/); assert.equal(p.version, 1);
  await s.scan(); await s.scan(); assert.equal((await s.props()).length, 1, "a repeated or late event finds the same case");
  const a = await s.approve(p); assert.ok(!a.error, a.error); assert.match(a.receipt.number, /^TR-/); assert.equal(a.proposal.outcome.state, "REQUESTED"); assert.equal(a.proposal.decision.by, s.manager.email);
  const again = await s.approve(p, s.admin); assert.equal(again.receipt.id, a.receipt.id); assert.equal(again.duplicate, true); const [t] = await s.transfers(); assert.equal((await s.transfers()).length, 1); assert.equal(t.status, "REQUESTED"); assert.equal(t.origin.actionNumber, p.number);
  assert.equal((await s.level(s.D)).onHand, 18); assert.equal((await s.level(s.S)).onHand, 52); await s.scan(); assert.equal((await s.props({ xStatus: { $in: ["OPEN", "REVIEW"] } })).length, 0, "the open request suppresses a second one");
  const step = (action, m, extra = {}) => transitionTransfer({ orgId: s.ORG, transferId: String(t._id), action, membership: m, actorEmail: m.email, ...extra });
  assert.equal((await step("approve", { ...s.manager, role: "admin" })).code, "SELF_APPROVAL"); assert.ok(!(await step("approve", s.owner)).error); assert.equal((await s.level(s.S)).free, 34); assert.ok(!(await step("dispatch", s.owner)).error); assert.equal((await s.level(s.D)).onHand, 18); await s.scan(); assert.equal((await s.props({ xStatus: "TRACKING" }))[0].outcome.state, "DISPATCHED");
  const rec = await step("receive", s.owner, { input: { lines: [{ lineIndex: 0, received: 12 }] } }); assert.ok(!rec.error, rec.error); assert.equal((await s.level(s.D)).onHand, 30); await s.scan(); const done = (await s.props({ _id: p._id }))[0]; assert.equal(done.xStatus, "CLOSED"); assert.deepEqual([done.outcome.state, done.outcome.achieved, done.outcome.predicted, done.outcome.actual], ["RECEIVED", true, 12, 12]);
  const audit = await c.db.collection("org_activity").find({ orgId: s.orgId, recordId: p._id }).toArray(); for (const k of ["ACTION_PROPOSED", "ACTION_APPROVED", "ACTION_EXECUTED", "ACTION_OUTCOME"]) assert.ok(audit.some((e) => e.action === k), k);
});

test("double click and concurrent workers: one transfer, one receipt", { timeout: 60000 }, async () => {
  const s = await shop(); await Promise.all([s.scan(), s.scan(), s.scan()]); assert.equal((await s.props({ xKey: { $exists: true } })).length, 1); const p = await open(s);
  const r = await Promise.all(Array.from({ length: 10 }, (_, i) => s.approve(p, i % 2 ? s.manager : s.admin))); assert.equal((await s.transfers()).length, 1); const ok = r.filter((k) => k.receipt); assert.ok(ok.length >= 1); assert.equal(new Set(ok.map((k) => k.receipt.id)).size, 1); assert.ok(r.filter((k) => !k.receipt).every((k) => k.code === "IN_PROGRESS"));
});

test("stale stock, a changed rule, an edited quantity and a revoked approver all need a new decision", { timeout: 90000 }, async () => {
  const s = await shop(); await s.scan(); const p = await open(s); await s.sell(3); const r = await s.approve(p); assert.equal(r.code, "STALE"); assert.equal(r.proposal.version, 2); assert.equal(r.proposal.command.args.quantity, 15); assert.equal((await s.transfers()).length, 0); assert.equal((await s.approve(p)).code, "STALE", "the old version can never be approved");
  const e = await E.requestChange({ orgId: s.ORG, membership: s.manager, email: s.manager.email, proposalId: String(r.proposal._id), version: 2, quantity: 20 }); assert.equal(e.proposal.version, 3); assert.equal(e.proposal.command.args.quantity, 20); assert.notEqual(e.proposal.contentHash, r.proposal.contentHash); assert.equal((await s.transfers()).length, 0, "changing isn't approving");
  assert.equal((await E.requestChange({ orgId: s.ORG, membership: s.manager, email: s.manager.email, proposalId: String(e.proposal._id), version: 3, quantity: 37 })).code, "SPARE"); await s.scan(); assert.equal((await open(s)).version, 3, "a scan keeps the manager's version");
  assert.equal((await s.approve(e.proposal, s.staff)).code, "NOT_ALLOWED"); assert.equal((await s.approve(e.proposal, { ...s.manager, commerceRole: null, managedDepartmentIds: [] })).code, "NOT_ALLOWED"); assert.equal((await s.approve({ ...e.proposal, contentHash: "x" }, s.manager, { contentHash: "x" })).code, "STALE"); const done = await s.approve(e.proposal); assert.ok(done.receipt, done.error); assert.equal((await s.transfers())[0].lines[0].quantity, 20);
  const q = await shop(); await q.scan(); const op = await open(q); await q.rule(); const rr = await q.approve(op); assert.equal(rr.code, "STALE"); assert.match(rr.error, /rule changed/);
  const z = await shop(); await z.scan(); const zp = await open(z); await c.stockLevels.updateOne({ orgId: z.orgId, warehouseId: z.D }, { $set: { quantity: 60 } }); assert.equal((await z.approve(zp)).code, "CLEARED"); assert.equal((await z.transfers()).length, 0);
});

test("isolation: another company sees nothing, one-branch managers can't approve for the other branch", { timeout: 60000 }, async () => {
  const a = await shop(), b = await shop(); await a.scan(); const p = await open(a); assert.equal((await E.approve({ orgId: b.ORG, membership: b.owner, email: b.owner.email, proposalId: String(p._id), version: 1 })).status, 404); assert.equal(await E.getProposal({ orgId: b.ORG, membership: b.owner, proposalId: String(p._id) }), null); assert.equal((await b.props()).length, 0);
  assert.equal((await a.approve(p, a.other)).code, "NOT_ALLOWED"); assert.equal((await a.transfers()).length, 0); assert.match(await validateCommand({ orgId: b.ORG, command: p.command }), /doesn't exist in this company/);
});

test("candidates are checked strictly: invented products, quantities, fields and actions are refused", { timeout: 60000 }, async () => {
  const s = await shop(); await s.scan(); const cmd = (await open(s)).command; const v = (o, extra = {}) => validateCommand({ orgId: s.ORG, command: { type: cmd.type, args: { ...cmd.args, ...o }, ...extra } });
  assert.equal(await v({}), null); assert.match(await v({ productId: String(new ObjectId()) }), /doesn't exist/); assert.match(await v({ sku: "FAKE" }), /doesn't exist/); assert.match(await v({ quantity: "12" }), /quantity/); assert.match(await v({ quantity: -1 }), /quantity/); assert.match(await v({ orgId: "x" }), /orgId/); assert.match(await v({ unit: "litre" }), /counted in carton/); assert.match(await v({}, { orgId: "x" }), /don't belong/); assert.match(await validateCommand({ orgId: s.ORG, command: { type: "payments.send", args: {} } }), /isn't an action/); assert.match(await validateCommand({ orgId: s.ORG, command: { type: "constructor", args: {} } }), /isn't an action/);
});

test("delegated: one eligible request runs by itself, a second and a larger one wait, limits hold under concurrency", { timeout: 120000 }, async () => {
  const s = await shop({ mode: "POLICY" }); await s.scan(); assert.equal((await s.transfers()).length, 0); assert.match((await open(s)).waitingBecause[0], /No delegation rule/);
  assert.equal((await P.createPolicy({ orgId: s.ORG, membership: s.admin, email: s.admin.email, input: {} })).code, "POLICY_OWNER"); assert.equal((await P.createPolicy({ orgId: s.ORG, membership: s.owner, email: s.owner.email, input: { workflow: "procurement.shortfall" } })).code, "NOT_DELEGABLE"); assert.equal((await s.rule({ unit: "litre" })).code, "UNIT");
  assert.ok((await s.rule()).policy); await Promise.all([s.scan(), s.scan(), s.scan(), s.scan()]); const [t] = await s.transfers(); assert.equal((await s.transfers()).length, 1); assert.equal(t.lines[0].quantity, 12); assert.match(t.origin.rule, /^RULE-\d+@1$/); const p = (await s.props({ xStatus: "TRACKING" }))[0]; assert.equal(p.decision.kind, "AUTOMATIC"); assert.equal(p.intent.auto, true);
  // the first is cancelled: the same shortage is back, but today's one request is used
  assert.ok(!(await transitionTransfer({ orgId: s.ORG, transferId: String(t._id), action: "cancel", membership: s.owner, actorEmail: s.owner.email, input: { reason: "test" } })).error); await s.scan(); await s.scan(); assert.equal((await s.transfers()).length, 1); assert.match((await open(s)).waitingBecause.join(" "), /already used its 1 request/); assert.equal((await open(s)).history.filter((h) => h.event === "WAITS_FOR_APPROVAL").length, 1, "waiting doesn't fill the history");
  const byHand = await s.approve(await open(s)); assert.ok(byHand.receipt, "a person can still approve it"); assert.equal((await s.transfers()).length, 2);
  const big = await shop({ mode: "POLICY", dest: 10 }); await big.rule(); await big.scan(); assert.equal((await big.transfers()).length, 0); assert.match((await open(big)).waitingBecause[0], /20 cartons is more than the 12/);
  const exp = await shop({ mode: "POLICY" }); await exp.rule(); await x.updateOne({ orgId: exp.orgId, kind: K.policy }, { $set: { expiresAt: iso(Date.now() - 1000) } }); await exp.scan(); assert.equal((await exp.transfers()).length, 0);
  const gone = await shop({ mode: "POLICY" }); await gone.rule(); await c.orgMembers.updateOne({ _id: gone.owner._id }, { $set: { status: "removed" } }); await gone.scan(); assert.equal((await gone.transfers()).length, 0, "the owner who set the rule left");
});

test("allowances: concurrent reservations never pass the day's limits; repeats count once", { timeout: 60000 }, async () => {
  const s = await shop({ mode: "POLICY" }); await s.rule({ perDayCount: 3, perDayQuantity: 30, hardCapPerDay: 40 }); const policy = await x.findOne({ orgId: s.orgId, kind: K.policy }); const take = (id, quantity, auto = true) => P.reserveAllowance({ orgId: s.ORG, policy, operationId: `op-${id}`, quantity, auto });
  const r = await Promise.all(Array.from({ length: 12 }, (_, i) => take(i, 12))); assert.equal(r.filter((k) => k.ok).length, 2, "2 x 12 fits in 30"); const n = async () => x.findOne({ orgId: s.orgId, kind: K.counter }); assert.deepEqual([(await n()).autoCount, (await n()).autoQty], [2, 24]);
  const won = r.findIndex((k) => k.ok); await Promise.all([take(won, 12), take(won, 12)]); assert.equal((await n()).autoQty, 24); assert.ok((await take("human", 16, false)).ok); assert.equal((await take("human2", 1, false)).code, "HARD_CAP_DAY"); await P.releaseAllowance({ orgId: s.ORG, operationId: `op-${won}` }); await P.releaseAllowance({ orgId: s.ORG, operationId: `op-${won}` }); assert.equal((await n()).autoQty, 12); assert.equal((await n()).totalQty, 28);
});

test("hard limits bind people too: only the owner, only when the rule allows it, only with a reason", { timeout: 60000 }, async () => {
  const s = await shop({ mode: "POLICY", dest: 10 }); await s.rule({ perAction: 12, hardCapPerAction: 15 }); await s.scan(); let p = await open(s); assert.equal(p.command.args.quantity, 20); for (const m of [s.manager, s.admin, s.owner]) assert.equal((await s.approve(p, m, { override: { reason: "please" } })).code, "HARD_CAP"); assert.equal((await s.transfers()).length, 0);
  await s.rule({ perAction: 12, hardCapPerAction: 15, capOverride: "owner" }); await s.scan(); p = await open(s); assert.equal((await s.approve(p, s.manager, { override: { reason: "please" } })).code, "HARD_CAP"); assert.equal((await s.approve(p, s.owner)).code, "HARD_CAP_REASON"); const ok = await s.approve(p, s.owner, { override: { reason: "Festival weekend" } }); assert.ok(ok.receipt, ok.error); assert.equal(ok.proposal.decision.overrideReason, "Festival weekend");
});

test("pause and stop: zero writes, also for work that was already waiting", { timeout: 60000 }, async () => {
  const s = await shop({ mode: "POLICY" }); await s.scan(); const p = await open(s); await mutateSettings(s.ORG, "o", (v) => ({ ...v, stop: { on: true } })); await s.rule(); await s.scan(); assert.equal((await s.approve(p)).code, "STOPPED"); assert.equal((await s.transfers()).length, 0);
  await mutateSettings(s.ORG, "o", (v) => ({ ...v, stop: { on: false }, workflows: { ...v.workflows, "inventory.shortage": { ...v.workflows["inventory.shortage"], paused: true } } })); await s.scan(); assert.equal((await s.approve(p)).code, "PAUSED"); assert.equal((await s.transfers()).length, 0);
  // stopped between the approval and the command: the queued one never runs
  const q = await shop(); await q.scan(); const qp = await open(q); await assert.rejects(q.approve(qp, q.manager, { fault: "before_command" })); await mutateSettings(q.ORG, "o", (v) => ({ ...v, stop: { on: true } })); await x.updateOne({ _id: qp._id }, { $set: { "intent.leaseUntil": iso(Date.now() - 1) } }); await q.scan(); assert.equal((await q.transfers()).length, 0); assert.equal((await q.props({ _id: qp._id }))[0].error.code, "HELD");
  await mutateSettings(q.ORG, "o", (v) => ({ ...v, stop: { on: false } })); await q.scan(); assert.equal((await q.transfers()).length, 1, "it resumes once when work resumes");
});

test("recovery: crash before the command, after the command, and a lost answer all end with one record", { timeout: 90000 }, async () => {
  const late = (id) => x.updateOne({ _id: id }, { $set: { "intent.leaseUntil": iso(Date.now() - 1) } });
  for (const fault of ["before_command", "after_command"]) { const s = await shop(); await s.scan(); const p = await open(s); await assert.rejects(s.approve(p, s.manager, { fault })); assert.equal((await s.props({ _id: p._id }))[0].xStatus, "EXECUTING"); await s.scan(); assert.equal((await s.props({ _id: p._id }))[0].xStatus, "EXECUTING", "the lease protects a running worker"); await late(p._id); await Promise.all([s.scan(), s.scan()]); await s.scan(); assert.equal((await s.transfers()).length, 1, fault); const d = (await s.props({ _id: p._id }))[0]; assert.equal(d.xStatus, "TRACKING"); assert.equal(d.receipt.id, String((await s.transfers())[0]._id)); }
  const s = await shop(); await s.scan(); const p = await open(s); const r = await s.approve(p, s.manager, { fault: "slow_command" }); assert.equal(r.code, "UNCERTAIN"); assert.equal(r.status, 202); assert.equal((await s.approve(p)).code, "IN_PROGRESS", "nobody can start it twice while it is unclear"); await s.scan(); const d = (await s.props({ _id: p._id }))[0]; assert.equal(d.xStatus, "TRACKING"); assert.equal((await s.transfers()).length, 1);
  const z = await shop(); await z.scan(); const zp = await open(z); await assert.rejects(z.approve(zp, z.manager, { fault: "before_command" })); await c.orgMembers.updateOne({ _id: z.manager._id }, { $set: { status: "removed" } }); await late(zp._id); await z.scan(); const f = (await z.props({ _id: zp._id }))[0]; assert.equal(f.xStatus, "FAILED"); assert.match(f.error.message, /no longer has the authority/); assert.equal((await z.transfers()).length, 0);
});

test("a result that stays unknown: a person can settle it, never before Inaya looked, and an existing record always wins", { timeout: 60000 }, async () => {
  const s = await shop(); await s.scan(); const p = await open(s); await s.approve(p, s.manager, { fault: "slow_command" }); await x.updateOne({ _id: p._id }, { $set: { updatedAt: iso(Date.now() - 16 * 60000) } }); const close = (sh, id, note) => E.closeFailed({ orgId: sh.ORG, membership: sh.manager, email: sh.manager.email, proposalId: String(id), note });
  let r = await close(s, p._id, "I looked"); assert.ok(!r.error, r.error); let d = (await s.props({ _id: p._id }))[0]; assert.equal(d.xStatus, "TRACKING", "the transfer was there, so it is kept"); assert.equal(d.receipt.id, String((await s.transfers())[0]._id)); assert.equal((await s.transfers()).length, 1);
  const z = await shop(); await z.scan(); const q = await open(z); await assert.rejects(z.approve(q, z.manager, { fault: "before_command" })); await x.updateOne({ _id: q._id }, { $set: { xStatus: "UNCERTAIN", updatedAt: iso(Date.now()) } });
  assert.equal((await close(z, q._id, "nothing there")).code, "STILL_CHECKING"); await x.updateOne({ _id: q._id }, { $set: { updatedAt: iso(Date.now() - 16 * 60000) } }); assert.equal((await close(z, q._id, " ")).code, "NOTE_REQUIRED");
  r = await close(z, q._id, "Not in the transfer list"); assert.ok(!r.error, r.error); d = (await z.props({ _id: q._id }))[0]; assert.equal(d.xStatus, "CLOSED"); assert.equal(d.outcome.achieved, false); assert.equal(d.outcome.detail, "Not in the transfer list"); assert.equal((await z.transfers()).length, 0); await z.scan(); assert.ok(await open(z), "the shortage is still there, so it is proposed again"); assert.equal((await z.transfers()).length, 0);
});
test("missing evidence goes to review and never runs by itself", { timeout: 90000 }, async () => {
  const see = async (o, code) => { const s = await shop({ mode: "POLICY", ...o }); await s.rule(); await s.scan(); const p = await open(s); assert.equal(p.xStatus, "REVIEW", code); assert.equal(p.command, null); assert.ok(p.missing.some((m) => m.code === code), JSON.stringify(p.missing)); assert.equal((await s.approve(p)).code, "CLOSED"); assert.equal((await s.transfers()).length, 0); return p; };
  await see({ lead: null }, "LEAD_TIME"); await see({ transit: null }, "TRANSIT"); await see({ days: 3 }, "HISTORY"); { const calm = await shop({ days: 3, dest: 60 }); await calm.scan(); assert.equal((await calm.props()).length, 0, "short history and plenty of stock: nothing to say"); } await see({ sold: 0, dest: 3 }, "NO_DEMAND");
  const s = await shop({ mode: "POLICY" }); await s.rule(); await c.purchaseOrders.insertOne({ orgId: s.orgId, departmentId: s.dep, supplierId: s.sup, status: "ORDERED", items: [{ productId: s.pid, warehouseId: s.D, quantity: 4 }], expectedDeliveryDate: null, createdAt: noon(1), deletedAt: null }); await s.scan(); const p = await open(s); assert.equal(p.command.args.quantity, 8); assert.match(p.waitingBecause.join(" "), /no arrival date/); assert.equal((await s.transfers()).length, 0);
});

test("late deliveries, reserved stock, returns and other units are each counted openly", { timeout: 90000 }, async () => {
  const order = (s, o) => c.purchaseOrders.insertOne({ orgId: s.orgId, departmentId: s.dep, supplierId: s.sup, status: "ORDERED", expectedDeliveryDate: iso(Date.now() + 2 * DAY).slice(0, 10), createdAt: noon(1), deletedAt: null, ...o, items: [{ productId: s.pid, warehouseId: s.D, ...o.item }] }); const label = (p, t) => p.evidence.find((e) => e.label === t);
  const res = await shop(); await c.stockLevels.updateOne({ orgId: res.orgId, warehouseId: res.D }, { $set: { reserved: 6 } }); await res.scan(); let p = await open(res); assert.equal(p.command.args.quantity, 18, "6 of the 18 are promised to customers"); assert.match(label(p, "Free stock now").detail, /18 on hand, 6 reserved/);
  const ret = await shop(); await c.stockMovements.insertOne({ orgId: ret.orgId, productId: ret.pid, warehouseId: ret.D, delta: 7, type: "RETURN", createdAt: noon(2), createdByEmail: "till" }); await ret.scan(); p = await open(ret); assert.equal(p.command.args.quantity, 8, "(42 - 7) / 7 = 5 a day, 4 x 5 + 6 = 26, 26 - 18 = 8"); assert.match(label(p, "Sold in the last 7 completed days").detail, /after 7 returned/);
  const late = await shop({ mode: "POLICY" }); await late.rule(); await order(late, { expectedDeliveryDate: iso(Date.now() + 9 * DAY).slice(0, 10), item: { quantity: 4 } }); await late.scan(); p = await open(late); assert.equal(p.command.args.quantity, 8, "4 of the 12 come, but too late"); assert.match(JSON.stringify([p.cautions, p.waitingBecause]), /after the stock runs out/); assert.equal((await late.transfers()).length, 0, "a person decides when a delivery is late");
  const empty = await shop({ dest: 2 }); await empty.scan(); p = await open(empty); assert.match(p.summary, /enough for less than a day\./); assert.match(p.cautions.find((k) => k.code === "ARRIVES_LATE").text, /^A transfer would arrive \w{3} \d{1,2} \w{3}, after the stock runs out on \w{3} \d{1,2} \w{3}\.$/);
  const packs = await shop(); await order(packs, { item: { quantity: 1, unit: "pallet", unitsPerPurchaseUnit: 4 } }); await packs.scan(); p = await open(packs); assert.equal(p.command.args.quantity, 8, "one pallet of 4 cartons counts as 4 cartons");
  const odd = await shop({ mode: "POLICY" }); await odd.rule(); await order(odd, { item: { quantity: 1, unit: "pallet" } }); await odd.scan(); p = await open(odd); assert.equal(p.xStatus, "REVIEW"); assert.equal(p.command, null); assert.match(p.missing.find((m) => m.code === "UNITS").text, /written in pallet, but .* counted in carton/); assert.equal((await odd.transfers()).length, 0);
});

test("purchasing: the rest is ordered in whole packs, open orders suppress it, a missing price goes to a buyer", { timeout: 90000 }, async () => {
  const s = await shop({ sourceOnHand: 21 }); await s.scan(); const t = await open(s); assert.equal(t.command.args.quantity, 5, "Central can spare 5"); const p = await open(s, "procurement.shortfall"); assert.equal(p.inputs.gap, 12); assert.equal(p.command.args.quantity, 12, "7 rounded up to packs of 6"); const r = await s.approve(p, s.admin); assert.ok(r.receipt, r.error); const po = await c.purchaseOrders.findOne({ orgId: s.orgId }); assert.equal(po.status, "APPROVED", "an admin may approve orders, so it is approved in the same step"); assert.equal(po.items[0].quantity, 12); assert.equal(po.items[0].unitPrice, 2.4); assert.equal(po.currency, "USD"); assert.equal(po.origin.actionNumber, p.number); await s.scan(); assert.equal(await open(s, "procurement.shortfall"), undefined); assert.equal(await c.purchaseOrders.countDocuments({ orgId: s.orgId }), 1);
  const o = await shop({ sourceOnHand: 16 }); await c.purchaseOrders.insertOne({ orgId: o.orgId, departmentId: o.dep, supplierId: o.sup, status: "ORDERED", items: [{ productId: o.pid, warehouseId: o.D, quantity: 12 }], expectedDeliveryDate: iso(Date.now() + 2 * DAY).slice(0, 10), createdAt: noon(1), deletedAt: null }); await o.scan(); assert.equal((await o.props()).length, 0, "an open order that arrives in time covers it");
  const n = await shop({ sourceOnHand: 16, price: null }); await n.scan(); const np = await open(n, "procurement.shortfall"); assert.equal(np.xStatus, "REVIEW"); assert.ok(np.missing.some((m) => m.code === "PRICE")); assert.equal(np.command, null);
});

test("dismiss needs a reason, stays quiet for a day, and comes back when the facts change", { timeout: 60000 }, async () => {
  const s = await shop(); await s.scan(); const p = await open(s); const d = (o) => E.dismiss({ orgId: s.ORG, membership: s.manager, email: s.manager.email, proposalId: String(p._id), version: 1, ...o }); assert.ok((await d({})).error); assert.ok((await d({ reasonCode: "OTHER" })).error); assert.equal((await d({ reasonCode: "TIMING" })).proposal.xStatus, "DISMISSED"); assert.equal((await d({ reasonCode: "TIMING" })).code, "DECIDED"); await s.scan(); assert.equal(await open(s), undefined); await s.sell(3); await s.scan(); assert.equal((await open(s)).command.args.quantity, 15);
});

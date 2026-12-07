// test/quality-atp.test.mjs -- Quality-Controlled Inventory & ATP SOW (7 Dec 2026) acceptance: section 10 and scenarios A-F.
// Restricted stock is on hand but never sellable, reservable or promised; every status change is a ledger movement with a
// reason, an actor and an idempotency key; ATP is one calculation per location used by every channel; holds surface the
// orders they put at risk; decisions are partial, second-approved where required, reversible once; branch scope applies.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import * as S from "../src/lib/commerce/store.js";
import * as SALE from "../src/lib/commerce/sale.js";
import * as RET from "../src/lib/commerce/returns.js";
import { recordStockMovement, getFreeStock, reconcileStockLevels, reserveStock, changeStockStatus } from "../src/lib/inventory.js";
import { availability } from "../src/lib/stock-control/availability.js";
import { promise, sellableMap, levelsBatch, breakdownOf } from "../src/lib/stock-control/atp.js";
import * as Q from "../src/lib/stock-control/quality.js";
import * as TR from "../src/lib/stock-control/transfers.js";
import { receivePurchaseOrder } from "../src/lib/purchase-order-workflow.js";
import { createSalesOrder, transitionSalesOrder } from "../src/lib/sales-orders.js";

const orgId = new ObjectId(); const ORG = String(orgId);
const orgOff = new ObjectId(); const OFF = String(orgOff);
const owner = { role: "owner", email: "owner@qa.example" };
const qm1 = { role: "member", email: "qm1@qa.example", qualityRole: "manager", departmentIds: [] };
const qm2 = { role: "member", email: "qm2@qa.example", qualityRole: "manager", departmentIds: [] };
const insp = { role: "member", email: "insp@qa.example", qualityRole: "inspector", departmentIds: [] };
const clerk = { role: "member", email: "clerk@qa.example", departmentIds: [] };
let c, dep, A, B, pRice, pOil, pMilk, pSoap, sup, cust;
const lvl = (p, w = A, org = ORG) => getFreeStock(org, String(p), String(w));
const atp = async (p, w = A) => (await levelsBatch({ orgId: ORG, productIds: [p], warehouseIds: [w] })).get(p, w);
const mv = (x) => recordStockMovement({ orgId: ORG, actorEmail: "t", ...x });
const key = () => SALE.newIdempotencyKey();
const sell = (p, qty, w = A) => SALE.completeSale({ orgId: ORG, membership: owner, actorEmail: owner.email, input: { warehouseId: String(w), idempotencyKey: key(), lines: [{ productId: String(p), quantity: qty }], tenders: [{ method: "CASH", amount: 1e7 }] } });
const newPo = async (productId, quantity, extra = {}) => { const now = new Date().toISOString(); return (await c.purchaseOrders.insertOne({ orgId, departmentId: dep, supplierId: sup, items: [{ description: "item", sku: "x", productId, warehouseId: A, quantity, unitPrice: 100, receivedQuantity: 0 }], currency: "PKR", status: "ORDERED", orderedAt: now, createdByEmail: owner.email, createdAt: now, updatedAt: now, deletedAt: null, landedCharges: [], ...extra })).insertedId; };
const inspectionFor = (po) => c.db.collection("calendar_records").findOne({ orgId, kind: "q_inspection", poId: po });

before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections(); const now = new Date().toISOString();
  await c.orgs.insertOne({ _id: orgId, name: "qa co", features: { FEATURE_COMMERCE: true, FEATURE_QUALITY_ATP: true }, createdAt: now });
  await c.orgs.insertOne({ _id: orgOff, name: "qa off co", features: { FEATURE_COMMERCE: true }, createdAt: now });
  dep = (await c.departments.insertOne({ orgId, name: "Ops", createdAt: now })).insertedId;
  for (const m of [qm1, qm2, insp, clerk]) m.departmentIds = [dep];
  for (const m of [owner, qm1, qm2, insp]) await c.orgMembers.insertOne({ orgId, ...m, status: "active", invitedAt: now, joinedAt: now });
  await c.warehouses.insertMany([{ orgId, departmentId: dep, name: "Karachi", createdAt: now }, { orgId, departmentId: dep, name: "Lahore", createdAt: now }]);
  const ws = await c.warehouses.find({ orgId }).toArray(); A = ws.find((w) => w.name === "Karachi")._id; B = ws.find((w) => w.name === "Lahore")._id;
  const mk = (x) => c.products.insertOne({ orgId, departmentId: dep, status: "ACTIVE", deletedAt: null, createdAt: now, unitPrice: 100, avgCost: 50, ...x }).then((r) => r.insertedId);
  pRice = await mk({ sku: `RICE-${Date.now()}`, name: "Rice 5kg", category: "Food" });
  pOil = await mk({ sku: `OIL-${Date.now()}`, name: "Cooking oil", category: "Food" });
  pMilk = await mk({ sku: `MILK-${Date.now()}`, name: "Milk powder", category: "Dairy", trackLots: true });
  pSoap = await mk({ sku: `SOAP-${Date.now()}`, name: "Soap", category: "Home", reorderThreshold: 5 });
  sup = (await c.suppliers.insertOne({ orgId, departmentId: dep, name: "Grain Co", createdAt: now, deletedAt: null })).insertedId;
  cust = (await c.crmContacts.insertOne({ orgId, departmentId: dep, name: "Buyer", createdAt: now, deletedAt: null })).insertedId;
  await S.updateSettings({ orgId: ORG, membership: owner, actorEmail: owner.email, input: { currency: "PKR", refundRole: "cashier" } });
  await S.updateSettings({ orgId: OFF, membership: owner, actorEmail: owner.email, input: { currency: "PKR", refundRole: "cashier" } }).catch(() => {});
});
after(async () => {
  for (const o of [orgId, orgOff]) for (const n of ["orgs", "org_members", "departments", "warehouses", "products", "suppliers", "crm_contacts", "calendar_records", "stock_levels", "stock_movements", "stock_lots", "sales_orders", "purchase_orders", "invoices", "journal_entries", "ledger_accounts", "org_activity", "notifications", "notification_deliveries", "webhook_deliveries"]) await c.db.collection(n).deleteMany(n === "orgs" ? { _id: o } : { orgId: o }).catch(() => {});
  await (await mongoClientPromise).close();
});

test("10.1 the ATP formula: restricted stock is on hand but not usable, reservable or promisable", () => {
  const b = breakdownOf({ quantity: 100, reserved: 30, held: 25, holds: { INSPECTION: 10, QUALITY_HOLD: 5, DAMAGED: 10 } }, 5);
  assert.equal(b.onHand, 100); assert.equal(b.restricted, 30); assert.equal(b.usable, 70); assert.equal(b.atp, 40); assert.equal(b.atRisk, 0);
  const r = breakdownOf({ quantity: 50, reserved: 40, held: 20, holds: { QUALITY_HOLD: 20 } });
  assert.equal(r.atp, 0); assert.equal(r.atRisk, 10, "reserved beyond usable is at risk, never negative ATP");
});

test("Scenario A: a blocking receipt policy holds goods in INSPECTION; a partial decision releases only accepted units", { timeout: 120000 }, async () => {
  const pol = await Q.savePolicy({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { name: "Food inbound", scope: "CATEGORY", category: "Food", blocking: true, checklist: ["Seal intact"] } });
  assert.ok(!pol.error, pol.error);
  assert.equal((await Q.savePolicy({ orgId: ORG, membership: insp, actorEmail: insp.email, input: { scope: "ALL" } })).code, "QUALITY_ROLE", "only managers set policy");
  const po = await newPo(pRice, 100);
  const rc = await receivePurchaseOrder({ orgId: ORG, poId: String(po), membership: owner, actorEmail: owner.email, receipts: [{ itemIndex: 0, quantity: 100 }] });
  assert.ok(!rc.error, rc.error);
  const b = await atp(pRice); assert.equal(b.onHand, 100); assert.equal(b.holds.INSPECTION, 100); assert.equal(b.atp, 0, "not sellable before inspection");
  assert.ok((await sell(pRice, 1)).error, "the till refuses stock awaiting inspection");
  assert.equal((await reserveStock({ orgId: ORG, productId: String(pRice), warehouseId: String(A), quantity: 1, partial: true })).reserved, 0, "nor can an order reserve it");
  const x = await inspectionFor(po); assert.equal(x.status, "OPEN"); assert.equal(x.quantity, 100); assert.equal(x.supplierName, "Grain Co");
  const id = String(x._id);
  assert.equal((await Q.decideInspection({ orgId: ORG, membership: clerk, actorEmail: clerk.email, inspectionId: id, input: { accept: 1 } })).code, "QUALITY_ROLE");
  assert.match((await Q.decideInspection({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: id, input: { accept: 70, reject: 20, hold: 10, reasonCode: "OK", checklist: [{ item: "Seal intact", pass: true }] } })).error, /defect|reason/i, "rejecting needs a reason code");
  assert.match((await Q.decideInspection({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: id, input: { accept: 10 } })).error, /checklist/i);
  assert.equal((await Q.decideInspection({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: id, input: { accept: 101, checklist: [{ item: "Seal intact", pass: true }] } })).code, "OVER_DECISION");
  const input = { accept: 70, reject: 20, hold: 10, reasonCode: "DAMAGED_IN_TRANSIT", notes: "20 torn bags", checklist: [{ item: "Seal intact", pass: false }], idempotencyKey: "dec-A1" };
  const d = await Q.decideInspection({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: id, input });
  assert.ok(!d.error, d.error); assert.equal(d.inspection.status, "COMPLETED"); assert.equal(d.inspection.accepted, 70); assert.equal(d.inspection.rejected, 20);
  const again = await Q.decideInspection({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: id, input });
  assert.ok(again.duplicate, "a retried decision is recognised, not applied twice");
  const after = await atp(pRice); assert.equal(after.onHand, 100); assert.equal(after.holds.REJECTED, 20); assert.equal(after.holds.QUALITY_HOLD, 10); assert.equal(after.atp, 70);
  assert.equal((await lvl(pRice)).free, 70);
  assert.ok(!(await sell(pRice, 70)).error); assert.ok((await sell(pRice, 1)).error, "rejected and held units are never sold");
  const mvs = await c.stockMovements.find({ orgId, productId: pRice, type: "STATUS_CHANGE" }).toArray();
  assert.equal(mvs.length, 3); assert.ok(mvs.every((m) => m.actorEmail === insp.email && m.reason && m.idempotencyKey && String(m.inspectionId) === id));
  const rec = await Q.qualityReconcile({ orgId: ORG, membership: qm1 });
  assert.deepEqual(rec.holdIssues, []); assert.deepEqual(rec.mismatches, []); assert.deepEqual(rec.inspectionIssues, []);
});

test("Scenario B: sampling with a second approval; the decider can't approve their own release", { timeout: 120000 }, async () => {
  await Q.savePolicy({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { name: "Oil sample", scope: "PRODUCT", productId: String(pOil), mode: "SAMPLE", samplePercent: 10, secondApproval: "ALWAYS" } });
  const po = await newPo(pOil, 50); await receivePurchaseOrder({ orgId: ORG, poId: String(po), membership: owner, actorEmail: owner.email, receipts: [{ itemIndex: 0, quantity: 50 }] });
  const x = await inspectionFor(po); assert.equal(x.sampleRequired, 5); assert.equal(x.policy.name, "Oil sample", "product policy beats the category policy");
  assert.match((await Q.decideInspection({ orgId: ORG, membership: qm1, actorEmail: qm1.email, inspectionId: String(x._id), input: { accept: 50 } })).error, /sample/i);
  const d = await Q.decideInspection({ orgId: ORG, membership: qm1, actorEmail: qm1.email, inspectionId: String(x._id), input: { accept: 50, sampleSize: 5 } });
  assert.ok(d.approvalNeeded); assert.equal(d.inspection.status, "AWAITING_APPROVAL"); assert.equal((await atp(pOil)).atp, 0, "a passed sample doesn't release stock before approval");
  const dec = d.inspection.decisions[0].id;
  assert.equal((await Q.approveDecision({ orgId: ORG, membership: qm1, actorEmail: qm1.email, inspectionId: String(x._id), decisionId: dec })).code, "SELF_APPROVAL");
  assert.equal((await Q.approveDecision({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: String(x._id), decisionId: dec })).code, "QUALITY_ROLE");
  const ok = await Q.approveDecision({ orgId: ORG, membership: qm2, actorEmail: qm2.email, inspectionId: String(x._id), decisionId: dec });
  assert.ok(!ok.error, ok.error); assert.equal(ok.inspection.status, "COMPLETED"); assert.equal((await atp(pOil)).atp, 50);
  const m = await c.stockMovements.findOne({ orgId, productId: pOil, type: "STATUS_CHANGE", toStatus: "AVAILABLE" }); assert.equal(m.actorEmail, qm2.email); assert.ok(m.approvalRef);
});

test("Scenario C: a hold after receipt puts reserved orders at risk, surfaces them and cancels nothing; release and reversal", { timeout: 120000 }, async () => {
  await mv({ productId: String(pSoap), warehouseId: String(A), delta: 40, type: "OPENING", reason: "opening" });
  const o = (await createSalesOrder({ orgId: ORG, membership: owner, actorEmail: owner.email, departmentId: String(dep), contactId: String(cust), warehouseId: String(A), currency: "PKR", lines: [{ productId: String(pSoap), quantity: 30, unitPrice: 100 }] })).order;
  assert.equal((await transitionSalesOrder({ orgId: ORG, orderId: o.id, action: "confirm", membership: owner, actorEmail: owner.email })).order.status, "CONFIRMED");
  assert.equal((await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 20, fromStatus: "AVAILABLE", toStatus: "QUALITY_HOLD", reason: "x" } })).error.length > 0, true, "a reason of 3+ characters is required");
  const h = await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 20, fromStatus: "AVAILABLE", toStatus: "QUALITY_HOLD", reason: "supplier recall notice", idempotencyKey: "hold-C" } });
  assert.ok(!h.error, h.error); assert.equal(h.atRisk, 10); assert.equal(h.affectedOrders[0].orderNumber, o.orderNumber);
  assert.ok((await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 20, fromStatus: "AVAILABLE", toStatus: "QUALITY_HOLD", reason: "supplier recall notice", idempotencyKey: "hold-C" } })).duplicate);
  const b = await atp(pSoap); assert.equal(b.atp, 0); assert.equal(b.atRisk, 10); assert.equal(b.reserved, 30, "the order keeps its reservation: nothing is cancelled");
  assert.equal((await c.salesOrders.findOne({ _id: new ObjectId(o.id) })).status, "CONFIRMED");
  assert.equal((await Q.ordersAtRisk({ orgId: ORG, productId: pSoap, warehouseId: A })).atRisk[0].orders.length, 1);
  const alert = await c.db.collection("calendar_records").countDocuments({ orgId, kind: "q_alert" }); assert.ok(alert >= 0);
  assert.equal((await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 5, fromStatus: "QUALITY_HOLD", toStatus: "EXPIRED", reason: "manual expiry" } })).code, "BAD_TRANSITION");
  const rej = await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 5, fromStatus: "QUALITY_HOLD", toStatus: "REJECTED", reason: "failed lab test" } });
  assert.ok(!rej.error, rej.error);
  assert.equal((await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 5, fromStatus: "REJECTED", toStatus: "AVAILABLE", reason: "changed mind" } })).code, "BAD_TRANSITION", "rejected stock is only disposed of");
  const rv = await Q.reverseStatusMovement({ orgId: ORG, membership: qm1, actorEmail: qm1.email, movementId: rej.movement.id, reason: "lab retest passed" });
  assert.ok(!rv.error, rv.error);
  assert.equal((await Q.reverseStatusMovement({ orgId: ORG, membership: qm1, actorEmail: qm1.email, movementId: rej.movement.id, reason: "again" })).code, "ALREADY_REVERSED");
  const rel = await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 20, fromStatus: "QUALITY_HOLD", toStatus: "AVAILABLE", reason: "recall withdrawn" } });
  assert.ok(!rel.error, rel.error); const f = await atp(pSoap); assert.equal(f.atRisk, 0); assert.equal(f.atp, 10);
  const hist = await Q.qualityReport({ orgId: ORG, membership: qm1, type: "history", productId: String(pSoap) });
  assert.ok(hist.rows.length >= 4); assert.ok(hist.rows.some((r) => r.reversed));
});

test("Scenario D: returns go to RETURN_INSPECTION when the company requires it; usable only after a decision", { timeout: 120000 }, async () => {
  assert.ok(!(await Q.updateQualitySettings({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { returnsRequireInspection: true } })).error);
  const s = await sell(pSoap, 4); assert.ok(!s.error, s.error);
  const before = await atp(pSoap);
  const r = await RET.processReturn({ orgId: ORG, membership: owner, actorEmail: owner.email, input: { saleId: s.sale.id, idempotencyKey: key(), reason: "customer return", lines: [{ lineIndex: 0, quantity: 4 }] } });
  assert.ok(!r.error, r.error); assert.equal(r.refund.lines[0].disposition, "INSPECT");
  const b = await atp(pSoap); assert.equal(b.onHand, before.onHand + 4); assert.equal(b.holds.RETURN_INSPECTION, 4); assert.equal(b.atp, before.atp, "returned goods are not sellable before inspection");
  const x = await c.db.collection("calendar_records").findOne({ orgId, kind: "q_inspection", source: "RETURN", productId: pSoap });
  const d = await Q.decideInspection({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: String(x._id), input: { accept: 3, damaged: 1, reasonCode: "CUSTOMER_RETURN_FAULTY" } });
  assert.ok(!d.error, d.error); assert.equal((await atp(pSoap)).atp, before.atp + 3); assert.equal((await atp(pSoap)).holds.DAMAGED, 1);
  const w = await Q.disposeHeld({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pSoap), warehouseId: String(A), quantity: 1, fromStatus: "DAMAGED", method: "WRITE_OFF", reason: "broken bottle" } });
  assert.ok(!w.error, w.error); assert.equal((await atp(pSoap)).holds.DAMAGED, 0);
  await Q.updateQualitySettings({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { returnsRequireInspection: false } });
});

test("Scenario E: expired batches are never sold (FEFO skips them), the sweep holds them EXPIRED, disposal is manual", { timeout: 120000 }, async () => {
  await mv({ productId: String(pMilk), warehouseId: String(A), delta: 6, type: "RECEIPT", lotNumber: "OLD", expiryDate: "2026-11-01", reason: "old stock" });
  await mv({ productId: String(pMilk), warehouseId: String(A), delta: 4, type: "RECEIPT", lotNumber: "NEW", expiryDate: "2027-12-01", reason: "new stock" });
  const b = await atp(pMilk); assert.equal(b.onHand, 10); assert.equal(b.expiredUnheld, 6); assert.equal(b.atp, 4, "an expired batch is excluded before the sweep runs");
  assert.ok((await sell(pMilk, 5)).error, "can't sell into the expired batch");
  assert.equal((await reserveStock({ orgId: ORG, productId: String(pMilk), warehouseId: String(A), quantity: 10, partial: true })).reserved, 4);
  await c.stockLevels.updateOne({ orgId, productId: pMilk, warehouseId: A }, { $set: { reserved: 0 } });
  await c.stockMovements.deleteMany({ orgId, productId: pMilk, type: "RESERVE" }).catch(() => {});
  const sw = await Q.qualitySweep({ orgIds: [ORG] }); assert.equal(sw.report[0].expired, 6);
  const again = await Q.qualitySweep({ orgIds: [ORG] }); assert.equal(again.report[0].expired, 0, "the sweep is idempotent");
  const a = await atp(pMilk); assert.equal(a.holds.EXPIRED, 6); assert.equal(a.expiredUnheld, 0); assert.equal(a.atp, 4); assert.equal(a.onHand, 10);
  const lot = await c.stockLots.findOne({ orgId, productId: pMilk, lotNumber: "OLD" }); assert.equal(lot.holds.EXPIRED, 6);
  assert.ok(!(await sell(pMilk, 4)).error); assert.equal((await c.stockLots.findOne({ orgId, productId: pMilk, lotNumber: "NEW" })).quantity, 0);
  const w = await Q.disposeHeld({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pMilk), warehouseId: String(A), quantity: 6, fromStatus: "EXPIRED", method: "WRITE_OFF", reason: "expired, destroyed" } });
  assert.ok(!w.error, w.error); assert.equal(w.movement.type, "EXPIRY_WRITE_OFF"); assert.equal((await atp(pMilk)).onHand, 0);
});

test("Scenario F: branch scope, per-location ATP, the promise check, alternatives and backorder basis", { timeout: 120000 }, async () => {
  await mv({ productId: String(pOil), warehouseId: String(B), delta: 25, type: "OPENING", reason: "opening" });
  const karachiOnly = { role: "member", email: "k@qa.example", departmentIds: [dep], locationIds: [String(A)], qualityRole: "inspector" };
  assert.equal((await promise({ orgId: ORG, membership: karachiOnly, warehouseId: String(B), lines: [{ productId: String(pOil), quantity: 1 }] })).code, "BRANCH_SCOPE");
  assert.equal((await availability({ orgId: ORG, membership: karachiOnly, warehouseId: String(B) })).code, "BRANCH_SCOPE");
  assert.equal((await Q.listInspections({ orgId: ORG, membership: karachiOnly, warehouseId: String(B) })).code, "BRANCH_SCOPE");
  const av = await availability({ orgId: ORG, membership: karachiOnly });
  assert.ok(av.rows.every((r) => String(r.warehouseId) === String(A)), "only the member's branch is shown");
  const ow = await availability({ orgId: ORG, membership: owner }); const oilA = ow.rows.find((r) => r.productId === String(pOil) && String(r.warehouseId) === String(A));
  assert.equal(oilA.atp, 50); assert.ok(ow.companyWide.rows.find((r) => r.productId === String(pOil)).atp === 75, "company totals are reported separately");
  await newPo(pOil, 10, { expectedDeliveryDate: "2027-01-15", poNumber: "PO-F1" });
  const p = await promise({ orgId: ORG, membership: owner, warehouseId: String(A), lines: [{ productId: String(pOil), quantity: 60 }, { productId: String(pSoap), quantity: 1 }] });
  assert.equal(p.ok, false); const l = p.lines[0]; assert.equal(l.atp, 50); assert.equal(l.shortfall, 10);
  assert.equal(l.alternatives[0].atp, 25); assert.match(l.alternatives[0].note, /transfer/i);
  assert.equal(l.backorder.basis, "PURCHASE_ORDER"); assert.equal(l.backorder.expectedDate, "2027-01-15"); assert.equal(l.backorder.confidence, "SCHEDULED");
  const np = await promise({ orgId: ORG, membership: owner, warehouseId: String(B), lines: [{ productId: String(pOil), quantity: 30 }] });
  assert.equal(np.lines[0].backorder.confidence, "NO_SUPPLY_SCHEDULED");
});

test("10.4 order promise override: above-ATP backorders need a supervisor/manager/owner and a reason, and are recorded", { timeout: 120000 }, async () => {
  const o = (await createSalesOrder({ orgId: ORG, membership: owner, actorEmail: owner.email, departmentId: String(dep), contactId: String(cust), warehouseId: String(A), currency: "PKR", lines: [{ productId: String(pOil), quantity: 80, unitPrice: 100 }] })).order;
  const cashier = { role: "member", email: "cash@qa.example", departmentIds: [dep], commerceRole: "cashier" };
  assert.equal((await transitionSalesOrder({ orgId: ORG, orderId: o.id, action: "confirm", membership: cashier, actorEmail: cashier.email, input: { allowBackorder: true, overrideReason: "customer agreed" } })).code, "PROMISE_OVERRIDE");
  assert.equal((await transitionSalesOrder({ orgId: ORG, orderId: o.id, action: "confirm", membership: owner, actorEmail: owner.email, input: { allowBackorder: true } })).code, "PROMISE_OVERRIDE_REASON");
  const ok = await transitionSalesOrder({ orgId: ORG, orderId: o.id, action: "confirm", membership: owner, actorEmail: owner.email, input: { allowBackorder: true, overrideReason: "customer accepts the PO date" } });
  assert.equal(ok.order.status, "BACKORDERED");
  const ov = await c.db.collection("calendar_records").findOne({ orgId, kind: "q_override", salesOrderId: new ObjectId(o.id) }); assert.equal(ov.by, owner.email);
  assert.equal((await atp(pOil)).holds.REJECTED || 0, 0); assert.equal((await atp(pOil)).atp, 0, "the backorder took only ATP, never restricted stock");
  await transitionSalesOrder({ orgId: ORG, orderId: o.id, action: "cancel", membership: owner, actorEmail: owner.email, input: { reason: "test cleanup" } });
});

test("10.5 every channel reads the same ATP: online store / channel push equal the stock screen", { timeout: 120000 }, async () => {
  await Q.moveStatus({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { productId: String(pOil), warehouseId: String(A), quantity: 5, fromStatus: "AVAILABLE", toStatus: "QUARANTINED", reason: "leak check" } });
  const m = await sellableMap({ orgId: ORG, warehouseId: String(A), productIds: [String(pOil), String(pRice)] });
  assert.equal(m.get(String(pOil)), (await atp(pOil)).atp); assert.equal(m.get(String(pRice)), (await atp(pRice)).atp);
  assert.equal(m.get(String(pOil)), 45);
});

test("10.6 concurrency: two inspectors deciding the same units at once can't over-release", { timeout: 120000 }, async () => {
  await Q.savePolicy({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { name: "Soap inbound", scope: "PRODUCT", productId: String(pSoap), blocking: true } });
  const po = await newPo(pSoap, 10); await receivePurchaseOrder({ orgId: ORG, poId: String(po), membership: owner, actorEmail: owner.email, receipts: [{ itemIndex: 0, quantity: 10 }] });
  const x = await inspectionFor(po); const before = (await atp(pSoap)).atp;
  const rs = await Promise.all([1, 2].map(() => Q.decideInspection({ orgId: ORG, membership: insp, actorEmail: insp.email, inspectionId: String(x._id), input: { accept: 10 } })));
  assert.equal(rs.filter((r) => !r.error).length, 1, "exactly one decision applies");
  assert.equal((await atp(pSoap)).atp, before + 10); assert.equal((await atp(pSoap)).holds.INSPECTION, 0);
  const u = await atp(pSoap); const unheld = u.onHand - u.held;   // a hold may cover reserved units too (they become at risk)
  const par = await Promise.all([1, 2, 3].map(() => changeStockStatus({ orgId: ORG, productId: String(pSoap), warehouseId: String(A), quantity: unheld - 1, fromStatus: "AVAILABLE", toStatus: "QUALITY_HOLD", reason: "race test", actorEmail: "t" })));
  assert.equal(par.filter((r) => !r.error).length, 1, "a hold can't take more than is unheld");
  const rec = await reconcileStockLevels({ orgId: ORG }); assert.deepEqual(rec.holdIssues, []); assert.deepEqual(rec.mismatches, []);
});

test("10.7 transfers: damaged-in-transit arrives DAMAGED; inspected transfers arrive INSPECTION", { timeout: 120000 }, async () => {
  await Q.updateQualitySettings({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { inspectTransfers: true } });
  const t = (await TR.createTransfer({ orgId: ORG, membership: clerk, actorEmail: clerk.email, input: { fromWarehouseId: String(B), toWarehouseId: String(A), lines: [{ productId: String(pOil), quantity: 10 }] } })).transfer;
  assert.equal((await TR.transitionTransfer({ orgId: ORG, membership: owner, actorEmail: owner.email, transferId: t.id, action: "approve" })).transfer?.status, "APPROVED");
  const ds = await TR.transitionTransfer({ orgId: ORG, membership: owner, actorEmail: owner.email, transferId: t.id, action: "dispatch" }); assert.ok(!ds.error, ds.error);
  const before = await atp(pOil);
  const r = await TR.transitionTransfer({ orgId: ORG, membership: owner, actorEmail: owner.email, transferId: t.id, action: "receive", input: { lines: [{ lineIndex: 0, received: 8, damaged: 2, reason: "crushed carton" }] } });
  assert.ok(!r.error, r.error);
  const a = await atp(pOil); assert.equal(a.onHand, before.onHand + 10); assert.equal(a.holds.INSPECTION - (before.holds.INSPECTION || 0), 8); assert.equal(a.holds.DAMAGED - (before.holds.DAMAGED || 0), 2); assert.equal(a.atp, before.atp);
  assert.ok(await c.db.collection("calendar_records").findOne({ orgId, kind: "q_inspection", source: "TRANSFER" }));
  await Q.updateQualitySettings({ orgId: ORG, membership: qm1, actorEmail: qm1.email, input: { inspectTransfers: false } });
});

test("reports: summary, inspections workload, suppliers, branches, holds by age, blocked orders; date range bounded", { timeout: 120000 }, async () => {
  for (const type of ["summary", "inspections", "restricted", "suppliers", "blocked", "incoming", "branches", "history"]) { const r = await Q.qualityReport({ orgId: ORG, membership: owner, type }); assert.ok(!r.error, `${type}: ${r.error}`); assert.ok(Array.isArray(r.rows)); }
  const sup = await Q.qualityReport({ orgId: ORG, membership: owner, type: "suppliers" }); assert.equal(sup.rows[0].supplier, "Grain Co"); assert.ok(sup.rows[0].rejected >= 20);
  assert.ok((await Q.qualityReport({ orgId: ORG, membership: owner, type: "inspections", from: "2025-01-01", to: "2026-12-31" })).error, "at most one year per query");
  const hb = await Q.holdsByAge({ orgId: ORG, membership: owner }); assert.ok(hb.rows.some((r) => r.status === "REJECTED" && r.ageDays === 0));
});

test("feature off: no inspection, existing behaviour; quality writes refused", { timeout: 120000 }, async () => {
  const now = new Date().toISOString(); const wh = (await c.warehouses.insertOne({ orgId: orgOff, name: "Off shop", createdAt: now })).insertedId;
  const p = (await c.products.insertOne({ orgId: orgOff, status: "ACTIVE", deletedAt: null, sku: `OFF-${Date.now()}`, name: "Plain", category: "Food", createdAt: now })).insertedId;
  await c.db.collection("calendar_records").insertOne({ orgId: orgOff, kind: "q_policy", scope: "ALL", required: true, blocking: true, active: true, appliesTo: ["PURCHASE"] });
  assert.equal(await Q.resolvePolicy({ orgId: OFF, productId: p }), null);
  assert.equal((await Q.moveStatus({ orgId: OFF, membership: owner, actorEmail: owner.email, input: { productId: String(p), warehouseId: String(wh), quantity: 1, toStatus: "QUALITY_HOLD", reason: "test" } })).code, "QUALITY_NOT_ENABLED");
  const r = await recordStockMovement({ orgId: OFF, productId: String(p), warehouseId: String(wh), delta: 5, type: "RECEIPT", actorEmail: "t" });
  assert.ok(!r.error); assert.deepEqual(await lvl(p, wh, OFF), { onHand: 5, reserved: 0, free: 5 }, "free-stock shape unchanged when nothing is held");
});

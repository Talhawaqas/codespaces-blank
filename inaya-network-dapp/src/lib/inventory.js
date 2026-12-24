// src/lib/inventory.js
//
// Stock movement ledger — the ONLY place stock_levels changes, and always
// via a signed $inc, never a direct $set. stock_movements is the real
// audit trail (append-only, one row per receipt/issue/adjustment/
// transfer); stock_levels is a materialized sum kept in sync with it, the
// same "ledger is truth, balance is a cache of the ledger" relationship
// FAUCET_INAYA_LIFETIME_CAP's getTotalInayaSentToWallet() has to its own
// dispatch history (src/lib/faucet.js) — a snapshot number is never
// trusted on its own, it's always derivable by re-summing the ledger.
//
// This is also the integration point purchase-order-workflow.js's
// "receive" action calls into when a PO line item is linked to a real
// product+warehouse — the one place this pass closes the "PO receiving
// doesn't move real inventory yet" gap the original phased plan flagged
// as an accepted one-release trade-off.

import { randomUUID } from "node:crypto";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { logOrgActivity } from "./org-activity-log.js";
import { planLots, applyLots, applyLotStatus, lotTakeable, allocateFefo } from "./inventory-lots.js";

// CONSUME / PRODUCE: components used and finished goods made by a production order (production.js).
// SALE / RETURN: POS sales and returns (Inaya Commerce); WRITE_OFF: damaged/expired stock; COUNT: stock-count correction.
export const MOVEMENT_TYPES = ["RECEIPT", "ISSUE", "ADJUSTMENT", "TRANSFER_IN", "TRANSFER_OUT", "CONSUME", "PRODUCE", "SALE", "RETURN", "WRITE_OFF", "COUNT", "OPENING", "SUPPLIER_RETURN", "EXPIRY_WRITE_OFF"];
// Reservation events (Master SOW 7.3): recorded in the movement history with delta 0 (quantity on hand is unchanged) and
// reservedDelta set, so the history shows when stock was held for and released from an order.
export const EVENT_TYPES = ["RESERVATION", "RESERVATION_RELEASE", "STATUS_CHANGE"];

// Quality-controlled inventory (ATP SOW 4.1, 7 Dec 2026). Stock at a location is either AVAILABLE (usable) or in one of
// these restricted buckets: stock_levels.holds.<STATUS> (and stock_lots.holds.<STATUS> per batch), with `held` = their sum.
// A bucket changes only through the ledger: a receipt/return posted INTO a status, a disposal (write-off, supplier return)
// FROM a status, or a STATUS_CHANGE event (delta 0) between buckets. Existing stock has no holds, so it stays available.
// Reserved and in-transit stock are not buckets: reserved is stock_levels.reserved, in transit lives on the transfer.
export const QUALITY_STATUSES = ["INSPECTION", "QUALITY_HOLD", "REJECTED", "DAMAGED", "QUARANTINED", "RETURN_INSPECTION", "EXPIRED"];
// Allowed transitions (server-side; ATP SOW 4.1 "status transitions must be validated server-side"). AVAILABLE is usable stock.
export const STATUS_TRANSITIONS = {
  AVAILABLE: ["QUALITY_HOLD", "QUARANTINED", "DAMAGED", "EXPIRED"],
  INSPECTION: ["AVAILABLE", "REJECTED", "QUALITY_HOLD", "DAMAGED", "QUARANTINED"],
  RETURN_INSPECTION: ["AVAILABLE", "REJECTED", "QUALITY_HOLD", "DAMAGED", "QUARANTINED"],
  QUALITY_HOLD: ["AVAILABLE", "REJECTED", "DAMAGED", "QUARANTINED"],
  QUARANTINED: ["AVAILABLE", "REJECTED", "DAMAGED"],
  DAMAGED: ["AVAILABLE", "REJECTED"],
  REJECTED: [],
  EXPIRED: [],
};
// Movements that may carry stock INTO a hold, and those that may take it OUT of one (a disposal or a move of held stock).
const INTO_STATUS_TYPES = ["RECEIPT", "RETURN", "TRANSFER_IN", "OPENING", "ADJUSTMENT", "COUNT"];
const FROM_STATUS_TYPES = ["WRITE_OFF", "SUPPLIER_RETURN", "EXPIRY_WRITE_OFF", "TRANSFER_OUT", "ADJUSTMENT", "COUNT"];
// Stock-outs that sell or use stock: they take only usable, unexpired, unreserved stock.
const SELL_TYPES = ["SALE", "ISSUE", "CONSUME", "TRANSFER_OUT"];
/** The ONE free-stock expression (ATP SOW 4.5): on hand - reserved - held. Used by every guarded write. */
export const FREE_EXPR = { $subtract: [{ $subtract: ["$quantity", { $ifNull: ["$reserved", 0] }] }, { $ifNull: ["$held", 0] }] };
const UNHELD_EXPR = { $subtract: ["$quantity", { $ifNull: ["$held", 0] }] };
/** Free (promisable) quantity of a stock_levels document. */
export const freeOf = (l) => Math.max(0, (l?.quantity || 0) - (l?.reserved || 0) - (l?.held || 0));

/** A stock problem inside a transaction: thrown to abort it, returned to the caller as { error, status }. */
export class StockError extends Error { constructor(message, status = 409, code = "STOCK") { super(message); this.status = status; this.code = code; } }

/** Runs fn(session) in a MongoDB transaction, or inside the caller's transaction when one is passed (a POS sale
 *  completes all of its stock movements, payments and records in ONE transaction). withTransaction retries on
 *  transient write conflicts, which is how two concurrent issues of the same stock are serialised. */
export async function withStockTransaction(fn, session = null) {
  if (session) return fn(session);
  const { connectToDatabase } = await import("./mongodb.js");
  const { client } = await connectToDatabase();
  const s = client.startSession();
  try {
    let out;
    await s.withTransaction(async () => { out = await fn(s); }, { readPreference: "primary", readConcern: { level: "local" }, writeConcern: { w: "majority" } });
    return out;
  } finally { await s.endSession(); }
}

/** Applies a signed stock change and records the movement that caused it, ATOMICALLY (Master SOW 5.4; Lightspeed audit
 *  P0, 21 Nov 2026). The level change, the batch (lot) changes and the movement insert run in one MongoDB transaction,
 *  so the ledger and the balance can no longer diverge if a process dies between writes. A stock-out is a CONDITIONAL
 *  decrement (the level must still hold the quantity at the moment of the write), so two concurrent issues can never
 *  take the same last unit: the loser gets 409. Lot decrements are guarded the same way.
 *  - session: join the caller's transaction (multi-line sales, transfers);
 *  - idempotencyKey: a retried request returns the original movement instead of moving stock again;
 *  - allowNegative: { reason } lets a permitted caller deliberately go below zero; the override is recorded on the
 *    movement. Without it, negative stock is always refused. */
//
// Batch / lot tracking (inventory-lots.js): lotNumber + expiryDate name the
// lot a movement touches, or `lots` lists several explicitly (a transfer's
// IN leg reuses the OUT leg's lots). For a trackLots product a stock-out
// without a lot is allocated earliest-expiry-first, and defaultLotNumber is
// used for a stock-in that names none (PO receipts pass the PO's number).
export async function recordStockMovement({ orgId, productId, warehouseId, delta, type, relatedPurchaseOrderId, relatedSalesOrderId, relatedProductionOrderId, relatedSaleId, note, actorEmail, lotNumber, expiryDate, lots, defaultLotNumber, session = null, idempotencyKey = null, allowNegative = null, unitCost = null, consumeReserved = 0, reason = null, reversesMovementId = null, approvalRef = null, relatedTransferId = null, relatedCountId = null, serials = null, intoStatus = null, fromStatus = null, inspectionId = null }) {
  if (!MOVEMENT_TYPES.includes(type)) return { error: `Unknown movement type "${type}".`, status: 400 };
  if (intoStatus && (!QUALITY_STATUSES.includes(intoStatus) || !(delta > 0) || !INTO_STATUS_TYPES.includes(type))) return { error: "Stock can only be received into a quality status by a receipt, return or transfer.", status: 400 };
  if (fromStatus && (!QUALITY_STATUSES.includes(fromStatus) || !(delta < 0) || !FROM_STATUS_TYPES.includes(type))) return { error: "Held stock can only leave by a write-off, supplier return or transfer.", status: 400 };
  if (!Number.isFinite(delta) || delta === 0) return { error: "delta must be a non-zero number.", status: 400 };
  if (allowNegative && String(allowNegative.reason || "").trim().length < 3) return { error: "A reason is required to allow negative stock.", status: 400 };
  try {
    return await withStockTransaction((s) => applyMovement({ orgId, productId, warehouseId, delta, type, relatedPurchaseOrderId, relatedSalesOrderId, relatedProductionOrderId, relatedSaleId, note, actorEmail, lotNumber, expiryDate, lots: Array.isArray(serials) && serials.length ? serials.map((n) => ({ lotNumber: n, quantity: 1 })) : lots, defaultLotNumber, idempotencyKey, allowNegative, unitCost, consumeReserved, reason, reversesMovementId, approvalRef, relatedTransferId, relatedCountId, intoStatus, fromStatus, inspectionId }, s), session);
  } catch (e) {
    if (e instanceof StockError && !session) return { error: e.message, status: e.status, code: e.code };
    throw e; // inside a caller's transaction the caller decides (and the whole transaction aborts)
  }
}

async function applyMovement(a, session) {
  const { stockLevels, stockMovements, stockLots, products } = await getOrgCollections();
  const o = { session };
  const orgObjectId = toObjectId(a.orgId);
  const productObjectId = toObjectId(a.productId);
  const warehouseObjectId = toObjectId(a.warehouseId);
  const key = { orgId: orgObjectId, productId: productObjectId, warehouseId: warehouseObjectId };

  const idem = a.idempotencyKey ? String(a.idempotencyKey).slice(0, 200) : null;
  if (idem) {
    const prior = await stockMovements.findOne({ orgId: orgObjectId, idempotencyKey: idem }, o);
    if (prior) {
      const level = await stockLevels.findOne(key, o);
      return { movement: prior, newQuantity: level?.quantity ?? 0, lots: prior.lots, duplicate: true };
    }
  }

  const product = await products.findOne({ _id: productObjectId, orgId: orgObjectId }, { projection: { trackLots: 1, trackSerials: 1, avgCost: 1, costPrice: 1, productType: 1 }, session });
  if (!product) throw new StockError("Product not found.", 404, "NOT_FOUND");
  if (product.productType === "KIT") throw new StockError("A kit has no stock of its own; its components move instead.", 400, "KIT");
  const plan = await planLots({
    stockLots, orgId: orgObjectId, productId: productObjectId, warehouseId: warehouseObjectId, delta: a.delta,
    trackLots: !!product.trackLots, lotNumber: a.lotNumber, expiryDate: a.expiryDate, lots: a.lots, defaultLotNumber: a.defaultLotNumber, session,
    mode: a.fromStatus ? { status: a.fromStatus } : SELL_TYPES.includes(a.type) ? "sell" : "unheld",
  });
  if (plan.error) throw new StockError(plan.error, plan.status || 400, "LOTS");
  // Serial numbers (Master SOW 7.2): a serial-tracked product holds each serial once, in quantity 1.
  if (product.trackSerials && a.delta > 0) {
    if (!Number.isInteger(a.delta) || !plan.lots || plan.lots.some((l) => l.quantity !== 1) || new Set(plan.lots.map((l) => l.lotNumber)).size !== plan.lots.length) throw new StockError("This product tracks serial numbers: enter one unique serial number per unit.", 400, "SERIALS");
    const taken = await stockLots.findOne({ orgId: orgObjectId, productId: productObjectId, lotNumber: { $in: plan.lots.map((l) => l.lotNumber) }, quantity: { $gt: 0 } }, { session });
    if (taken) throw new StockError(`Serial ${taken.lotNumber} is already in stock.`, 409, "SERIAL_DUPLICATE");
  }

  let updatedLevel;
  const consume = Number(a.consumeReserved) > 0 ? Number(a.consumeReserved) : 0;
  if (a.delta < 0 && !a.allowNegative) {
    // Reservations (Master SOW 6.9): stock held for confirmed orders can only leave through those orders (consumeReserved);
    // everything else -- POS sales, transfers, production -- may take only what is free. Counts, write-offs and
    // adjustments record physical reality, so they are limited by the quantity on hand, not by reservations.
    // Quality holds (ATP SOW 4.1): units on hold never leave as usable stock -- not through a sale, an order, a transfer, a
    // count or a write-off. Held units leave only from their own bucket (fromStatus), e.g. a supplier return of REJECTED stock.
    const physical = ["COUNT", "WRITE_OFF", "ADJUSTMENT", "EXPIRY_WRITE_OFF"].includes(a.type);
    const q = -a.delta;
    const filter = a.fromStatus ? { ...key, quantity: { $gte: q }, [`holds.${a.fromStatus}`]: { $gte: q } }
      : consume ? { ...key, reserved: { $gte: consume }, $expr: { $gte: [UNHELD_EXPR, q] } }
      : physical ? { ...key, $expr: { $gte: [UNHELD_EXPR, q] } }
      : { ...key, $expr: { $gte: [FREE_EXPR, q] } };
    const inc = { quantity: a.delta, ...(consume ? { reserved: -consume } : {}), ...(a.fromStatus ? { [`holds.${a.fromStatus}`]: a.delta, held: a.delta } : {}) };
    updatedLevel = await stockLevels.findOneAndUpdate(filter, { $inc: inc }, { returnDocument: "after", session });
    if (!updatedLevel) {
      const current = await stockLevels.findOne(key, o);
      const have = current?.quantity || 0; const res = current?.reserved || 0; const hold = current?.held || 0;
      if (a.fromStatus) throw new StockError(`Only ${current?.holds?.[a.fromStatus] || 0} unit(s) are ${a.fromStatus.toLowerCase().replace(/_/g, " ")} at this warehouse (tried to remove ${q}).`, 409, "INSUFFICIENT_HELD");
      const parts = [`${have} on hand`]; if (hold > 0) parts.push(`${hold} on quality hold`); if (res > 0 && !consume && !physical) parts.push(`${res} reserved for orders`);
      throw new StockError(parts.length > 1 ? `Not enough usable stock at this warehouse (${parts.join(", ")}; tried to remove ${q}).` : `Not enough stock at this warehouse (have ${have}, tried to remove ${q}).`, 409, "INSUFFICIENT_STOCK");
    }
  } else {
    const inc = { quantity: a.delta, ...(a.intoStatus ? { [`holds.${a.intoStatus}`]: a.delta, held: a.delta } : {}), ...(a.fromStatus ? { [`holds.${a.fromStatus}`]: a.delta, held: a.delta } : {}) };
    updatedLevel = await stockLevels.findOneAndUpdate(key, { $inc: inc, $setOnInsert: key }, { upsert: true, returnDocument: "after", session });
  }
  if (plan.lots) {
    try { await applyLots({ stockLots, orgId: orgObjectId, productId: productObjectId, warehouseId: warehouseObjectId, sign: Math.sign(a.delta), lots: plan.lots, session, allowNegative: !!a.allowNegative, status: a.intoStatus || a.fromStatus || null }); }
    catch (e) { if (e?.isStockError) throw new StockError(e.message, e.status || 409, e.code || "INSUFFICIENT_LOT"); throw e; }
  }

  // Costing (Inaya Commerce, Batch 1): stock IN with a unit cost updates the moving-average cost (weighted by the stock
  // on hand across all warehouses before this movement); stock OUT records the cost at that moment for COGS.
  let costAtMovement = Number.isFinite(a.unitCost) ? a.unitCost : null;
  if (a.delta > 0 && Number.isFinite(a.unitCost) && ["RECEIPT", "PRODUCE", "RETURN", "OPENING"].includes(a.type)) {
    const levels = await stockLevels.find({ orgId: orgObjectId, productId: productObjectId }, { projection: { quantity: 1 }, session }).toArray();
    const onHandBefore = Math.max(0, levels.reduce((n, l) => n + l.quantity, 0) - a.delta);
    const prevAvg = Number.isFinite(product.avgCost) ? product.avgCost : Number.isFinite(product.costPrice) ? product.costPrice : null; // stock on hand before any purchase is worth its cost price
    const avg = prevAvg === null || onHandBefore === 0 ? a.unitCost : (onHandBefore * prevAvg + a.delta * a.unitCost) / (onHandBefore + a.delta);
    await products.updateOne({ _id: productObjectId, orgId: orgObjectId }, { $set: { avgCost: Math.round(avg * 10000) / 10000, ...(a.type === "RECEIPT" ? { lastPurchaseCost: a.unitCost } : {}), costUpdatedAt: new Date().toISOString() } }, { session });
  } else if (a.delta < 0 && costAtMovement === null) {
    costAtMovement = Number.isFinite(product.avgCost) ? product.avgCost : Number.isFinite(product.costPrice) ? product.costPrice : null;
  }

  const now = new Date().toISOString();
  const doc = {
    orgId: orgObjectId, productId: productObjectId, warehouseId: warehouseObjectId, type: a.type, delta: a.delta,
    relatedPurchaseOrderId: a.relatedPurchaseOrderId ? toObjectId(a.relatedPurchaseOrderId) : null,
    ...(a.relatedSalesOrderId ? { relatedSalesOrderId: toObjectId(a.relatedSalesOrderId) } : {}),
    ...(a.relatedProductionOrderId ? { relatedProductionOrderId: toObjectId(a.relatedProductionOrderId) } : {}),
    ...(a.relatedSaleId ? { relatedSaleId: toObjectId(a.relatedSaleId) } : {}),
    ...(idem ? { idempotencyKey: idem } : {}),
    ...(a.allowNegative ? { override: { negativeAllowed: true, reason: String(a.allowNegative.reason).trim().slice(0, 300), by: a.actorEmail || null } } : {}),
    ...(costAtMovement !== null ? { unitCost: costAtMovement } : {}),
    ...(a.reason ? { reason: String(a.reason).trim().slice(0, 300) } : {}),
    ...(a.reversesMovementId ? { reversesMovementId: toObjectId(a.reversesMovementId) } : {}),
    ...(a.approvalRef ? { approvalRef: String(a.approvalRef).slice(0, 120) } : {}),
    ...(a.relatedTransferId ? { relatedTransferId: toObjectId(a.relatedTransferId) } : {}),
    ...(a.relatedCountId ? { relatedCountId: toObjectId(a.relatedCountId) } : {}),
    ...(a.intoStatus ? { intoStatus: a.intoStatus } : {}), ...(a.fromStatus ? { fromStatus: a.fromStatus } : {}),
    ...(a.inspectionId ? { inspectionId: toObjectId(a.inspectionId) } : {}),
    balanceAfter: updatedLevel.quantity,
    note: a.note || null, lots: plan.lots, actorEmail: a.actorEmail, createdAt: now,
  };
  const result = await stockMovements.insertOne(doc, o);
  return { movement: { ...doc, _id: result.insertedId }, newQuantity: updatedLevel.quantity, lots: plan.lots };
}

/** Reconciliation (Master SOW 5.4 "administrative repair tools"): the ledger is the truth, stock_levels a cache of it.
 *  Compares every level with the sum of its movements and reports the differences; with repair=true it sets the level
 *  to the ledger sum in a transaction and records the correction in the activity log. Lots are compared with their
 *  level for lot-tracked products (report only). */
export async function reconcileStockLevels({ orgId, repair = false, actorEmail = "system" }) {
  const { stockLevels, stockMovements, stockLots, products } = await getOrgCollections();
  const orgObjectId = toObjectId(orgId);
  const sums = await stockMovements.aggregate([{ $match: { orgId: orgObjectId } }, { $group: { _id: { p: "$productId", w: "$warehouseId" }, total: { $sum: "$delta" } } }]).toArray();
  const ledger = new Map(sums.map((x) => [`${x._id.p}:${x._id.w}`, x.total]));
  const levels = await stockLevels.find({ orgId: orgObjectId }).toArray();
  const seen = new Set(); const mismatches = [];
  for (const l of levels) {
    const k = `${l.productId}:${l.warehouseId}`; seen.add(k);
    const expected = Math.round((ledger.get(k) || 0) * 1e6) / 1e6;
    if (Math.abs(expected - l.quantity) > 1e-6) mismatches.push({ productId: String(l.productId), warehouseId: String(l.warehouseId), level: l.quantity, ledger: expected });
  }
  for (const [k, total] of ledger) if (!seen.has(k) && Math.abs(total) > 1e-6) { const [p, w] = k.split(":"); mismatches.push({ productId: p, warehouseId: w, level: 0, ledger: total, missingLevel: true }); }
  const lotted = await products.find({ orgId: orgObjectId, trackLots: true }, { projection: { _id: 1 } }).toArray();
  const lotIssues = [];
  for (const p of lotted) {
    for (const l of levels.filter((x) => String(x.productId) === String(p._id))) {
      const sum = (await stockLots.find({ orgId: orgObjectId, productId: p._id, warehouseId: l.warehouseId }).toArray()).reduce((s, x) => s + x.quantity, 0);
      if (Math.abs(sum - l.quantity) > 1e-6) lotIssues.push({ productId: String(p._id), warehouseId: String(l.warehouseId), level: l.quantity, lots: sum });
    }
  }
  // reservations: the cached reserved quantity must equal what open orders hold
  const { salesOrders } = await getOrgCollections();
  const held = new Map();
  for (const ord of await salesOrders.find({ orgId: orgObjectId, channel: { $ne: "POS" }, status: { $in: ["CONFIRMED", "BACKORDERED"] } }, { projection: { warehouseId: 1, lines: 1 } }).toArray())
    for (const l of ord.lines || []) if (l.reservedQty > 0) {
      const legs = l.productType === "KIT" ? (l.kitComponents || []).map((c) => [c.productId, c.quantity]) : [[l.productId, 1]];
      for (const [p, per] of legs) { const k = `${p}:${ord.warehouseId}`; held.set(k, (held.get(k) || 0) + l.reservedQty * per); }
    }
  // approved transfers hold their stock at the source until dispatch
  const { db } = await getOrgCollections();
  for (const t of await db.collection("calendar_records").find({ orgId: orgObjectId, kind: "i_transfer", status: "APPROVED" }, { projection: { fromWarehouseId: 1, lines: 1 } }).toArray())
    for (const l of t.lines || []) if (l.reservedQty > 0) { const k = `${l.productId}:${t.fromWarehouseId}`; held.set(k, (held.get(k) || 0) + l.reservedQty); }
  // quality holds: each level's buckets must equal what the ledger moved into and out of them
  const holdLedger = new Map();
  const addH = (p, w, st, n) => { if (!st || st === "AVAILABLE") return; const k = `${p}:${w}`; const m = holdLedger.get(k) || {}; m[st] = (m[st] || 0) + n; holdLedger.set(k, m); };
  for (const mv of await stockMovements.find({ orgId: orgObjectId, $or: [{ type: "STATUS_CHANGE" }, { intoStatus: { $exists: true } }, { fromStatus: { $exists: true } }] }, { projection: { productId: 1, warehouseId: 1, type: 1, delta: 1, quantity: 1, intoStatus: 1, fromStatus: 1, toStatus: 1 } }).toArray()) {
    if (mv.type === "STATUS_CHANGE") { addH(mv.productId, mv.warehouseId, mv.fromStatus, -mv.quantity); addH(mv.productId, mv.warehouseId, mv.toStatus, mv.quantity); }
    else { addH(mv.productId, mv.warehouseId, mv.intoStatus, mv.delta); addH(mv.productId, mv.warehouseId, mv.fromStatus, mv.delta); }
  }
  const holdIssues = [];
  for (const l of levels) {
    const want = holdLedger.get(`${l.productId}:${l.warehouseId}`) || {};
    for (const st of QUALITY_STATUSES) { const a = Math.round((l.holds?.[st] || 0) * 1e6) / 1e6, b = Math.round((want[st] || 0) * 1e6) / 1e6; if (Math.abs(a - b) > 1e-6) holdIssues.push({ productId: String(l.productId), warehouseId: String(l.warehouseId), status: st, level: a, ledger: b }); }
    const sum = QUALITY_STATUSES.reduce((n, st) => n + (l.holds?.[st] || 0), 0);
    if (Math.abs(sum - (l.held || 0)) > 1e-6) holdIssues.push({ productId: String(l.productId), warehouseId: String(l.warehouseId), status: "TOTAL", level: l.held || 0, ledger: sum });
  }
  const reservationIssues = [];
  for (const l of levels) { const k = `${l.productId}:${l.warehouseId}`; const want = Math.round((held.get(k) || 0) * 1e6) / 1e6; if (Math.abs((l.reserved || 0) - want) > 1e-6) reservationIssues.push({ productId: String(l.productId), warehouseId: String(l.warehouseId), level: l.reserved || 0, orders: want }); }
  let repaired = 0;
  if (repair && reservationIssues.length) {
    for (const m of reservationIssues) await stockLevels.updateOne({ orgId: orgObjectId, productId: toObjectId(m.productId), warehouseId: toObjectId(m.warehouseId) }, { $set: { reserved: m.orders } });
    repaired += reservationIssues.length;
    await logOrgActivity({ orgId: orgObjectId, recordType: "STOCK_RECONCILIATION", recordId: orgObjectId, actorEmail, action: "STOCK_RESERVATIONS_REPAIRED", previousState: null, newState: null, metadata: { reservationIssues: reservationIssues.slice(0, 50) } }).catch(() => {});
  }
  if (repair && mismatches.length) {
    await withStockTransaction(async (session) => {
      for (const m of mismatches) {
        await stockLevels.updateOne({ orgId: orgObjectId, productId: toObjectId(m.productId), warehouseId: toObjectId(m.warehouseId) }, { $set: { quantity: m.ledger }, $setOnInsert: { orgId: orgObjectId, productId: toObjectId(m.productId), warehouseId: toObjectId(m.warehouseId) } }, { upsert: true, session });
        repaired++;
      }
    });
    await logOrgActivity({ orgId: orgObjectId, recordType: "STOCK_RECONCILIATION", recordId: orgObjectId, actorEmail, action: "STOCK_LEVELS_REPAIRED", previousState: null, newState: null, metadata: { repaired, mismatches: mismatches.slice(0, 50) } }).catch(() => {});
  }
  if (repair && holdIssues.length) {
    // rebuild the hold buckets from the ledger (the ledger is the truth); audited like every repair
    const keys = new Set(holdIssues.map((h) => `${h.productId}:${h.warehouseId}`));
    for (const k of keys) {
      const [p, w] = k.split(":"); const want = holdLedger.get(k) || {}; const holds = Object.fromEntries(QUALITY_STATUSES.map((st) => [st, Math.round((want[st] || 0) * 1e6) / 1e6]));
      await stockLevels.updateOne({ orgId: orgObjectId, productId: toObjectId(p), warehouseId: toObjectId(w) }, { $set: { holds, held: Object.values(holds).reduce((n, x) => n + x, 0) } });
      repaired++;
    }
    await logOrgActivity({ orgId: orgObjectId, recordType: "STOCK_RECONCILIATION", recordId: orgObjectId, actorEmail, action: "STOCK_HOLDS_REPAIRED", previousState: null, newState: null, metadata: { holdIssues: holdIssues.slice(0, 50) } }).catch(() => {});
  }
  return { checked: levels.length, mismatches, lotIssues, reservationIssues, holdIssues, repaired };
}

/** Reserve free stock for an order line (inside the caller's transaction when a session is given). Reserves up to
 *  `quantity` when partial=true, otherwise exactly `quantity` or nothing; returns how much was reserved. */
async function reservationEvent({ orgId, productId, warehouseId, reservedDelta, type, relatedSalesOrderId, actorEmail, session }) {
  const { stockMovements } = await getOrgCollections();
  await stockMovements.insertOne({ orgId: toObjectId(orgId), productId: toObjectId(productId), warehouseId: toObjectId(warehouseId), type, delta: 0, reservedDelta, relatedPurchaseOrderId: null, ...(relatedSalesOrderId ? { relatedSalesOrderId: toObjectId(relatedSalesOrderId) } : {}), note: null, lots: null, actorEmail: actorEmail || "system", createdAt: new Date().toISOString() }, { session });
}
export async function reserveStock({ orgId, productId, warehouseId, quantity, partial = false, session = null, relatedSalesOrderId = null, actorEmail = null }) {
  const { stockLevels } = await getOrgCollections();
  const key = { orgId: toObjectId(orgId), productId: toObjectId(productId), warehouseId: toObjectId(warehouseId) };
  const level = await stockLevels.findOne(key, { session });
  // Usable stock only (ATP SOW 4.6): units on quality hold and expired batches not yet swept are never promised.
  const expired = await expiredUnheld(key, session);
  const free = Math.max(0, freeOf(level) - expired);
  const take = partial ? Math.min(free, quantity) : (free >= quantity ? quantity : 0);
  if (!(take > 0)) return { reserved: 0, free };
  const r = await stockLevels.findOneAndUpdate({ ...key, $expr: { $gte: [{ $subtract: [FREE_EXPR, expired] }, take] } }, { $inc: { reserved: take } }, { returnDocument: "after", session });
  if (!r) return { reserved: 0, free, error: "Stock changed while reserving; try again." };
  await reservationEvent({ orgId, productId, warehouseId, reservedDelta: take, type: "RESERVATION", relatedSalesOrderId, actorEmail, session });
  return { reserved: take, free: free - take };
}
export async function releaseStock({ orgId, productId, warehouseId, quantity, session = null, relatedSalesOrderId = null, actorEmail = null }) {
  if (!(quantity > 0)) return { released: 0 };
  const { stockLevels } = await getOrgCollections();
  const key = { orgId: toObjectId(orgId), productId: toObjectId(productId), warehouseId: toObjectId(warehouseId) };
  const r = await stockLevels.findOneAndUpdate({ ...key, reserved: { $gte: quantity } }, { $inc: { reserved: -quantity } }, { returnDocument: "after", session });
  if (!r) throw new StockError("Reservation is out of step; run stock reconciliation.", 409, "RESERVATION");
  await reservationEvent({ orgId, productId, warehouseId, reservedDelta: -quantity, type: "RESERVATION_RELEASE", relatedSalesOrderId, actorEmail, session });
  return { released: quantity };
}
export async function getFreeStock(orgId, productId, warehouseId) {
  const { stockLevels } = await getOrgCollections();
  const key = { orgId: toObjectId(orgId), productId: toObjectId(productId), warehouseId: toObjectId(warehouseId) };
  const level = await stockLevels.findOne(key);
  const expired = await expiredUnheld(key);
  // held / holds / expired appear only when there is restricted stock, so the shape is unchanged for ordinary stock.
  return { onHand: level?.quantity || 0, reserved: level?.reserved || 0, ...((level?.held || 0) > 0 ? { held: level.held, holds: level.holds } : {}), ...(expired > 0 ? { expired } : {}), free: Math.max(0, freeOf(level) - expired) };
}

/** Units in batches past their expiry date that the expiry sweep hasn't put on EXPIRED hold yet (0 for products without lots). */
export async function expiredUnheld(key, session = null) {
  const { stockLots } = await getOrgCollections();
  const today = new Date().toISOString().slice(0, 10);
  const lots = await stockLots.find({ ...key, quantity: { $gt: 0 }, expiryDate: { $ne: null, $lt: today } }, { projection: { quantity: 1, held: 1 }, session }).toArray();
  return lots.reduce((n, l) => n + Math.max(0, (l.quantity || 0) - (l.held || 0)), 0);
}

/** Moves `quantity` units at one location between quality buckets (ATP SOW 4.1/4.4): AVAILABLE -> a hold, a hold -> AVAILABLE
 *  (release), or a hold -> another hold. The stock level, its batches and a STATUS_CHANGE movement change in ONE transaction;
 *  guarded so nothing moves more than the bucket holds; idempotent by key. Putting usable stock on hold may leave confirmed
 *  orders holding more than is usable: that is reported as atRisk (never silently cancelled). Returns { movement, level, atRisk }. */
export async function changeStockStatus({ orgId, productId, warehouseId, quantity, fromStatus, toStatus, lots = null, lotNumber = null, reason, actorEmail, inspectionId = null, idempotencyKey = null, reversesMovementId = null, approvalRef = null, relatedSalesOrderId = null, session = null }) {
  const q = Number(quantity);
  if (!(q > 0) || !Number.isFinite(q)) return { error: "Quantity must be a positive number.", status: 400 };
  const from = fromStatus || "AVAILABLE"; const to = toStatus || "AVAILABLE";
  if (from !== "AVAILABLE" && !QUALITY_STATUSES.includes(from)) return { error: `Unknown status ${from}.`, status: 400 };
  if (to !== "AVAILABLE" && !QUALITY_STATUSES.includes(to)) return { error: `Unknown status ${to}.`, status: 400 };
  if (!reversesMovementId && !(STATUS_TRANSITIONS[from] || []).includes(to)) return { error: `Stock can't move from ${from} to ${to}.`, status: 409, code: "BAD_TRANSITION" };
  if (String(reason || "").trim().length < 3) return { error: "A reason is required.", status: 400 };
  try {
    return await withStockTransaction(async (s) => {
      const { stockLevels, stockMovements, stockLots, products } = await getOrgCollections();
      const org = toObjectId(orgId); const key = { orgId: org, productId: toObjectId(productId), warehouseId: toObjectId(warehouseId) };
      const idem = idempotencyKey ? String(idempotencyKey).slice(0, 200) : null;
      if (idem) { const prior = await stockMovements.findOne({ orgId: org, idempotencyKey: idem }, { session: s }); if (prior) return { movement: prior, level: await stockLevels.findOne(key, { session: s }), duplicate: true, atRisk: 0 }; }
      const product = await products.findOne({ _id: key.productId, orgId: org }, { projection: { trackLots: 1, trackSerials: 1, productType: 1 }, session: s });
      if (!product) throw new StockError("Product not found.", 404, "NOT_FOUND");
      // batches: named, or allocated earliest-expiry-first from the units in the source bucket
      let plan = null;
      if (product.trackLots || product.trackSerials || lotNumber || (Array.isArray(lots) && lots.length)) {
        const mode = from === "AVAILABLE" ? "unheld" : { status: from };
        if (Array.isArray(lots) && lots.length) plan = lots.map((l) => ({ lotNumber: String(l.lotNumber), quantity: Number(l.quantity) }));
        else if (lotNumber) plan = [{ lotNumber: String(lotNumber), quantity: q }];
        else {
          const avail = (await stockLots.find({ ...key, quantity: { $gt: 0 } }, { session: s }).toArray()).map((l) => ({ ...l, quantity: lotTakeable(l, mode) }));
          const f = allocateFefo(avail, q); if (f.error) throw new StockError(`Only ${f.available} unit(s) in batches can move from ${from.toLowerCase().replace(/_/g, " ")}.`, 409, "INSUFFICIENT_LOT");
          plan = f.lots;
        }
        if (Math.abs(plan.reduce((n, l) => n + l.quantity, 0) - q) > 1e-9 || plan.some((l) => !(l.quantity > 0))) throw new StockError("Batch quantities must add up to the quantity.", 400, "LOTS");
      }
      const guard = from === "AVAILABLE" ? { $expr: { $gte: [UNHELD_EXPR, q] } } : { [`holds.${from}`]: { $gte: q } };
      const inc = {}; if (from !== "AVAILABLE") inc[`holds.${from}`] = -q; if (to !== "AVAILABLE") inc[`holds.${to}`] = (inc[`holds.${to}`] || 0) + q;
      const heldDelta = (to !== "AVAILABLE" ? q : 0) - (from !== "AVAILABLE" ? q : 0); if (heldDelta) inc.held = heldDelta;
      // Releasing to AVAILABLE also needs nothing more; holding never needs free stock (reserved units may go on hold: at risk).
      const level = await stockLevels.findOneAndUpdate({ ...key, ...guard }, { $inc: inc }, { returnDocument: "after", session: s });
      if (!level) {
        const cur = await stockLevels.findOne(key, { session: s });
        const have = from === "AVAILABLE" ? Math.max(0, (cur?.quantity || 0) - (cur?.held || 0)) : cur?.holds?.[from] || 0;
        throw new StockError(`Only ${have} unit(s) are ${from === "AVAILABLE" ? "usable" : from.toLowerCase().replace(/_/g, " ")} at this location (tried to move ${q}).`, 409, "INSUFFICIENT_HELD");
      }
      if (plan) { try { await applyLotStatus({ stockLots, ...key, lots: plan, from, to, session: s }); } catch (e) { if (e?.isStockError) throw new StockError(e.message, e.status || 409, e.code); throw e; } }
      const doc = { ...key, type: "STATUS_CHANGE", delta: 0, quantity: q, fromStatus: from, toStatus: to, heldDelta, lots: plan, reason: String(reason).trim().slice(0, 300),
        ...(inspectionId ? { inspectionId: toObjectId(inspectionId) } : {}), ...(idem ? { idempotencyKey: idem } : {}), ...(reversesMovementId ? { reversesMovementId: toObjectId(reversesMovementId) } : {}),
        ...(approvalRef ? { approvalRef: String(approvalRef).slice(0, 120) } : {}), ...(relatedSalesOrderId ? { relatedSalesOrderId: toObjectId(relatedSalesOrderId) } : {}),
        relatedPurchaseOrderId: null, heldAfter: level.held || 0, balanceAfter: level.quantity, note: null, actorEmail: actorEmail || "system", createdAt: new Date().toISOString() };
      const r = await stockMovements.insertOne(doc, { session: s });
      const usable = (level.quantity || 0) - (level.held || 0);
      return { movement: { ...doc, _id: r.insertedId }, level, atRisk: Math.max(0, Math.round(((level.reserved || 0) - usable) * 1e6) / 1e6) };
    }, session);
  } catch (e) {
    if (e instanceof StockError && !session) return { error: e.message, status: e.status, code: e.code };
    throw e;
  }
}

export async function getStockLevel(orgId, productId, warehouseId) {
  const { stockLevels } = await getOrgCollections();
  const level = await stockLevels.findOne({ orgId: toObjectId(orgId), productId: toObjectId(productId), warehouseId: toObjectId(warehouseId) });
  return level?.quantity || 0;
}

export async function listStockLevelsForProduct(orgId, productId) {
  const { stockLevels } = await getOrgCollections();
  return stockLevels.find({ orgId: toObjectId(orgId), productId: toObjectId(productId) }).toArray();
}

export async function totalStockForProduct(orgId, productId) {
  const levels = await listStockLevelsForProduct(orgId, productId);
  return levels.reduce((sum, l) => sum + l.quantity, 0);
}

export function isLowStock(product, totalQuantity) {
  return (product.reorderThreshold || 0) > 0 && totalQuantity <= product.reorderThreshold;
}

/** Business Workspace Remaining Features SOW — warehouse-to-warehouse
 *  transfer. A thin orchestration over recordStockMovement(), which
 *  already defines TRANSFER_IN/TRANSFER_OUT (unused until now) — no new
 *  stock-mutation primitive, just two calls to the existing one, linked
 *  by a shared transferId so history can group them. Rejects an
 *  identical source/destination up front; insufficient stock is rejected
 *  by the existing TRANSFER_OUT call itself (recordStockMovement's own
 *  negative-delta check), so this never invents a second stock-
 *  sufficiency check that could drift from the real one. */
export async function transferStock({ orgId, productId, sourceWarehouseId, destWarehouseId, quantity, note, actorEmail, lotNumber }) {
  if (sourceWarehouseId === destWarehouseId) return { error: "Source and destination warehouses must be different.", status: 400 };
  if (!Number.isFinite(quantity) || quantity <= 0) return { error: "quantity must be a positive number.", status: 400 };

  const transferId = randomUUID();
  const label = note ? `${note} (transfer ${transferId})` : `transfer ${transferId}`;
  // Both legs in ONE transaction: stock can no longer leave the source without arriving at the destination.
  let outResult, inResult;
  try {
    await withStockTransaction(async (session) => {
      outResult = await recordStockMovement({ orgId, productId, warehouseId: sourceWarehouseId, delta: -quantity, type: "TRANSFER_OUT", note: label, actorEmail, lotNumber, session });
      // The same batches (with their expiry dates) arrive at the destination.
      inResult = await recordStockMovement({ orgId, productId, warehouseId: destWarehouseId, delta: quantity, type: "TRANSFER_IN", note: label, actorEmail, lots: outResult.lots || undefined, session });
    });
  } catch (e) {
    if (e instanceof StockError) return { error: e.message, status: e.status, code: e.code };
    throw e;
  }

  await logOrgActivity({
    orgId: toObjectId(orgId), recordType: "STOCK_TRANSFER", recordId: outResult.movement._id, actorEmail,
    action: "STOCK_TRANSFERRED", previousState: null, newState: null,
    metadata: { transferId, productId, sourceWarehouseId, destWarehouseId, quantity },
  });

  return { transferId, from: outResult, to: inResult };
}

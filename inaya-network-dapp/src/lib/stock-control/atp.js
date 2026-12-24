// src/lib/stock-control/atp.js -- Quality-Controlled Inventory & ATP SOW (7 Dec 2026), sections 4.5, 4.6, 4.8, 4.9.
//
// The ONE server-side availability calculation. Sales orders, the till, the online store, Shopify/WooCommerce and the stock
// screens all read stock through here; the guarded writes in inventory.js enforce the same expression atomically
// (quantity - reserved - held >= q), so no channel can promise what another would refuse.
//
//   physical on hand  = stock_levels.quantity                       (everything at the location, restricted stock included)
//   restricted        = held (stock_levels.holds: inspection, quality hold, rejected, damaged, quarantined, return
//                       inspection, expired) + expired batches the expiry sweep hasn't put on hold yet
//   usable            = on hand - restricted
//   reserved          = stock_levels.reserved                         (confirmed orders, approved transfers, job parts)
//   ATP (now)         = max(0, usable - reserved)                     <- the only quantity that may be promised
//   at risk           = reserved - usable, when positive              (orders holding stock that is no longer usable)
//   projected         = ATP + in transit + incoming POs - backorders  (dated supply; NEVER shown as available now)
// Every figure is per location; a company-wide total is reported separately and never offered as stock at a branch.
import { getOrgCollections, toObjectId } from "../orgs.js";
import { QUALITY_STATUSES } from "../inventory.js";
import { memberLocations } from "../workforce/scope.js";

const r6 = (n) => Math.round(n * 1e6) / 1e6;
const k = (p, w) => `${p}:${w}`;
const today = () => new Date().toISOString().slice(0, 10);

/** Pure: the explainable breakdown of one stock level (+ unswept expired batch units). */
export function breakdownOf(level, expired = 0) {
  const onHand = r6(level?.quantity || 0); const reserved = r6(level?.reserved || 0); const held = r6(level?.held || 0);
  const holds = Object.fromEntries(QUALITY_STATUSES.map((s) => [s, r6(level?.holds?.[s] || 0)]));
  const exp = r6(Math.max(0, expired));
  const usable = r6(onHand - held - exp);
  const atp = Math.max(0, r6(usable - reserved));
  return { onHand, holds, held, expiredUnheld: exp, restricted: r6(held + exp), usable, reserved, atp, atRisk: Math.max(0, r6(reserved - Math.max(0, usable))) };
}

/** Batch read of levels + unswept expired batch units for a set of products/locations: two queries, no N+1. */
export async function levelsBatch({ orgId, productIds = null, warehouseIds = null }) {
  const { stockLevels, stockLots } = await getOrgCollections();
  const o = toObjectId(orgId);
  const q = { orgId: o, ...(productIds ? { productId: { $in: productIds.map(toObjectId) } } : {}), ...(warehouseIds ? { warehouseId: { $in: warehouseIds.map(toObjectId) } } : {}) };
  const levels = new Map((await stockLevels.find(q).toArray()).map((l) => [k(l.productId, l.warehouseId), l]));
  const expired = new Map();
  for (const x of await stockLots.aggregate([{ $match: { ...q, quantity: { $gt: 0 }, expiryDate: { $ne: null, $lt: today() } } },
    { $group: { _id: { p: "$productId", w: "$warehouseId" }, n: { $sum: { $max: [0, { $subtract: ["$quantity", { $ifNull: ["$held", 0] }] }] } } } }]).toArray())
    expired.set(k(x._id.p, x._id.w), x.n);
  return { get: (p, w) => breakdownOf(levels.get(k(p, w)), expired.get(k(p, w)) || 0), levels, expired };
}

/** Sellable (ATP) quantity per product at one location, kits included (whole kits the components allow). Used by the online
 *  store, Shopify/WooCommerce pushes and the till catalogue. Returns Map<productIdString, number>. */
export async function sellableMap({ orgId, warehouseId, productIds = null }) {
  const { products } = await getOrgCollections();
  const o = toObjectId(orgId);
  const prods = productIds ? await products.find({ orgId: o, _id: { $in: productIds.map(toObjectId) } }, { projection: { productType: 1, kitComponents: 1 } }).toArray() : null;
  const ids = new Set((productIds || []).map(String));
  for (const p of prods || []) if (p.productType === "KIT") for (const c of p.kitComponents || []) ids.add(String(c.productId));
  const b = await levelsBatch({ orgId, warehouseIds: [warehouseId], productIds: productIds ? [...ids] : null });
  const out = new Map();
  if (!productIds) { for (const l of b.levels.values()) out.set(String(l.productId), b.get(l.productId, warehouseId).atp); return out; }
  for (const id of productIds.map(String)) {
    const p = (prods || []).find((x) => String(x._id) === id);
    if (p?.productType === "KIT") {
      let kits = Infinity; for (const c of p.kitComponents || []) kits = Math.min(kits, Math.floor(b.get(c.productId, warehouseId).atp / c.quantity + 1e-9));
      out.set(id, kits === Infinity ? 0 : kits);
    } else out.set(id, b.get(id, warehouseId).atp);
  }
  return out;
}

/** Converts a requested quantity to the product's stock unit (ATP SOW 4.5 unit conversion). */
export function toStockUnits(product, quantity, unit) {
  if (!unit || unit === (product.unit || "each")) return { quantity };
  if (product.purchaseUnit && unit === product.purchaseUnit && Number(product.unitsPerPurchaseUnit) > 1) return { quantity: r6(quantity * Number(product.unitsPerPurchaseUnit)) };
  return { error: `${product.name} is counted in ${product.unit || "each"}${product.purchaseUnit ? ` or ${product.purchaseUnit}` : ""}, not ${unit}.` };
}

/** Order promise check (ATP SOW 4.6): can these lines be promised from this location now? Per line: requested (stock units),
 *  ATP, shortfall, why the rest is unavailable (only to people allowed to see that location), other branches the user may
 *  use that have ATP (with the transfer caveat), and the backorder basis -- the next open purchase order and its date, or
 *  "no supply scheduled". Nothing is reserved here: confirmation reserves atomically (sales-orders.js). */
export async function promise({ orgId, membership = null, warehouseId, lines = [] }) {
  const { products, warehouses, purchaseOrders } = await getOrgCollections();
  const o = toObjectId(orgId);
  if (!Array.isArray(lines) || !lines.length || lines.length > 200) return { error: "Send 1 to 200 lines.", status: 400 };
  if (lines.some((l) => !l || typeof l !== "object")) return { error: "Each line needs a product and a quantity.", status: 400 };
  const allowed = memberLocations(membership);
  if (allowed && !allowed.includes(String(warehouseId))) return { error: "You aren't assigned to that branch.", status: 403, code: "BRANCH_SCOPE" };
  const prods = new Map((await products.find({ orgId: o, _id: { $in: lines.map((l) => toObjectId(l.productId)) }, deletedAt: null }).toArray()).map((p) => [String(p._id), p]));
  // stock legs (kits expand to components)
  const legsOf = (p) => p.productType === "KIT" ? (p.kitComponents || []).map((c) => ({ productId: String(c.productId), per: c.quantity })) : ["SERVICE", "NON_STOCK"].includes(p.productType) ? [] : [{ productId: String(p._id), per: 1 }];
  const legIds = new Set(); for (const p of prods.values()) for (const g of legsOf(p)) legIds.add(g.productId);
  const whs = await warehouses.find({ orgId: o }, { projection: { name: 1 } }).toArray();
  const visible = whs.filter((w) => !allowed || allowed.includes(String(w._id)));
  const b = await levelsBatch({ orgId, productIds: [...legIds] });
  const supply = new Map();
  for (const po of await purchaseOrders.find({ orgId: o, deletedAt: null, status: { $in: ["APPROVED", "ORDERED", "PARTIALLY_RECEIVED"] }, "items.productId": { $in: [...legIds].map(toObjectId) } }, { projection: { items: 1, expectedDeliveryDate: 1, poNumber: 1 } }).toArray())
    for (const it of po.items || []) {
      if (!it.productId || String(it.warehouseId) !== String(warehouseId)) continue;
      const per = Number(it.unitsPerPurchaseUnit) > 0 ? Number(it.unitsPerPurchaseUnit) : 1; const open = r6((it.quantity - (it.receivedQuantity || 0)) * per); if (open <= 0) continue;
      const s = supply.get(String(it.productId)) || { quantity: 0, expected: null, purchaseOrders: [] };
      s.quantity = r6(s.quantity + open); if (po.expectedDeliveryDate && (!s.expected || po.expectedDeliveryDate < s.expected)) s.expected = po.expectedDeliveryDate; s.purchaseOrders.push(po.poNumber || String(po._id));
      supply.set(String(it.productId), s);
    }
  const atpOf = (p, w) => { const legs = legsOf(p); if (!legs.length) return Infinity; if (p.productType !== "KIT") return b.get(legs[0].productId, w).atp; let n = Infinity; for (const g of legs) n = Math.min(n, Math.floor(b.get(g.productId, w).atp / g.per + 1e-9)); return n === Infinity ? 0 : n; };
  const out = []; let all = true;
  for (const l of lines) {
    const p = prods.get(String(l.productId)); if (!p) return { error: "A product wasn't found.", status: 404 };
    const conv = toStockUnits(p, Number(l.quantity), l.unit); if (conv.error) return { error: conv.error, status: 400 };
    const requested = conv.quantity; if (!(requested > 0)) return { error: "Each line needs a positive quantity.", status: 400 };
    const atp = atpOf(p, warehouseId);
    if (atp === Infinity) { out.push({ productId: String(p._id), name: p.name, sku: p.sku || null, requested, atp: null, promisable: requested, shortfall: 0, ok: true, nonStock: true }); continue; }
    const shortfall = Math.max(0, r6(requested - atp)); if (shortfall > 0) all = false;
    const row = { productId: String(p._id), name: p.name, sku: p.sku || null, unit: p.unit || "each", requested, atp, promisable: Math.min(requested, atp), shortfall, ok: shortfall === 0 };
    if (shortfall > 0) {
      if (p.productType !== "KIT") { const x = b.get(p._id, warehouseId); row.why = { onHand: x.onHand, awaitingInspection: r6(x.holds.INSPECTION + x.holds.RETURN_INSPECTION), onHold: r6(x.holds.QUALITY_HOLD + x.holds.QUARANTINED), rejectedOrDamaged: r6(x.holds.REJECTED + x.holds.DAMAGED), expired: r6(x.holds.EXPIRED + x.expiredUnheld), reservedForOtherOrders: x.reserved }; }
      row.alternatives = visible.filter((w) => String(w._id) !== String(warehouseId)).map((w) => ({ warehouseId: String(w._id), warehouse: w.name, atp: atpOf(p, w._id) })).filter((a) => a.atp > 0).sort((a, z) => z.atp - a.atp).slice(0, 5)
        .map((a) => ({ ...a, note: "Stock at another branch: it must be transferred (or the order dispatched from that branch) before it can be promised here." }));
      const s = p.productType === "KIT" ? null : supply.get(String(p._id));
      row.backorder = s ? { basis: "PURCHASE_ORDER", incoming: s.quantity, expectedDate: s.expected, confidence: s.expected ? (s.expected >= today() ? "SCHEDULED" : "OVERDUE") : "NO_DATE", purchaseOrders: s.purchaseOrders.slice(0, 5) } : { basis: "NONE", incoming: 0, expectedDate: null, confidence: "NO_SUPPLY_SCHEDULED" };
    }
    out.push(row);
  }
  return { warehouseId: String(warehouseId), ok: all, lines: out, rule: "ATP = usable stock (on hand minus quality holds and expired batches) minus active reservations, at this location only." };
}

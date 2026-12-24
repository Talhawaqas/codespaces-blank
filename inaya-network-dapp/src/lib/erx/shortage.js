// src/lib/erx/shortage.js -- "will this branch run out before a supplier could deliver?" (ERX SOW 5, 6 Purchasing).
//
//   daily demand = net sales (sold minus returned) over the 7 completed business days / 7
//   needed       = supplier lead days x daily demand + the branch's safety stock
//   gap          = needed - free stock - inbound that is already ordered or on its way
//
// Free stock is the company's own available-to-promise figure (on hand, minus quality holds, expired and reserved), minus
// quantities other branches have already asked this branch for. A branch may only give away what is above its own safety
// stock and what it will sell itself before a supplier could refill it, so two short branches never empty each other. Everything here is arithmetic on business records: no AI is involved, and anything that is missing, late, undated
// or in another unit is stated and sent to a person instead of being guessed.
import { getOrgCollections } from "../orgs.js";
import { availability, TRANSFER_KIND } from "../stock-control/availability.js";
import { zonedDateKey, zonedToUtc } from "../engagement/time.js";
import { ccol, oid, sid, r6 } from "./store.js";
import { show, daysText, amount, day } from "./words.js";

export const RULE = "shortage-7d-v1";
export const WINDOW_DAYS = 7;
const MEASURED = new Set(["kg", "g", "lb", "oz", "l", "ml", "litre", "liter", "m", "cm", "ft"]);
export const roundUp = (q, unit) => (MEASURED.has(String(unit).toLowerCase()) ? Math.ceil(q * 1000 - 1e-6) / 1000 : Math.ceil(q - 1e-6));
const roundDown = (q, unit) => (MEASURED.has(String(unit).toLowerCase()) ? Math.floor(q * 1000 + 1e-6) / 1000 : Math.floor(q + 1e-6));
export const addDays = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Pure. The whole decision from plain numbers. */
export function calculate({ free, sold, leadDays, safety, onTimeInbound = 0, otherInbound = 0, unit = "each", days = WINDOW_DAYS }) {
  const daily = r6(sold / days); const coverDays = daily > 0 ? r6(free / daily) : null; const needed = r6(leadDays * daily + safety);
  const gap = Math.max(0, r6(needed - free - onTimeInbound)); const openGap = Math.max(0, r6(gap - otherInbound));
  return { daily, coverDays, needed, gap: gap > 0 ? roundUp(gap, unit) : 0, openGap: openGap > 0 ? roundUp(openGap, unit) : 0 };
}
/** Pure. Rounds a quantity to buy up to whole packs and the supplier's minimum. */
export function packRound(quantity, { pack = 1, moq = 0 } = {}) { const p = pack > 0 ? pack : 1; return r6(Math.max(Math.ceil(quantity / p - 1e-9), Math.ceil((moq || 0) / p - 1e-9)) * p); }

const line = (label, value, extra = {}) => ({ label, value, ...extra });
const inv = (section, id = null) => ({ view: "inventory", section, ...(id ? { id: sid(id) } : {}) });

/**
 * Evaluates every (product, branch) that has a safety stock. Bounded: `limit` products per call, continuing after `cursor`.
 * `only` = { productId, warehouseId } evaluates one case. Read-only.
 */
export async function evaluate({ orgId, now = new Date(), transitDays = null, only = null, limit = 200, cursor = null }) {
  const { products, warehouses, stockMovements, purchaseOrders, purchaseRequests, suppliers } = await getOrgCollections(); const c = await ccol(); const o = oid(orgId);
  const tracked = { orgId: o, deletedAt: null, status: { $ne: "DISCONTINUED" }, discontinuedAt: null, $or: [{ safetyStock: { $gt: 0 } }, { "locationRules.safetyStock": { $gt: 0 } }] };
  if (only) tracked._id = oid(only.productId); else if (cursor) tracked._id = { $gt: oid(cursor) };
  const prods = (await products.find(tracked).sort({ _id: 1 }).limit(only ? 1 : limit).toArray()).filter((p) => !["SERVICE", "NON_STOCK", "KIT"].includes(p.productType));
  const nextCursor = !only && prods.length === limit ? sid(prods.at(-1)._id) : null;
  if (!prods.length) return { cases: [], nextCursor: null, checked: 0 };
  const ids = prods.map((p) => p._id);
  const { getSettings } = await import("../commerce/store.js"); const own = await getSettings(orgId).catch(() => ({})); const tz = own.timezone || "UTC";
  const today = zonedDateKey(now, tz); const from = zonedToUtc(addDays(today, -WINDOW_DAYS), "00:00", tz).toISOString(); const to = zonedToUtc(today, "00:00", tz).toISOString();
  const [avail, whs, sales, first, transfers, orders, requests, items] = await Promise.all([
    availability({ orgId, productIds: ids.map(String) }), warehouses.find({ orgId: o }, { projection: { name: 1, departmentId: 1 } }).toArray(),
    stockMovements.aggregate([{ $match: { orgId: o, productId: { $in: ids }, type: { $in: ["SALE", "RETURN"] }, createdAt: { $gte: from, $lt: to } } }, { $group: { _id: { p: "$productId", w: "$warehouseId", t: "$type" }, q: { $sum: "$delta" }, n: { $sum: 1 }, last: { $max: "$createdAt" } } }]).toArray(),
    stockMovements.aggregate([{ $match: { orgId: o, productId: { $in: ids } } }, { $group: { _id: { p: "$productId", w: "$warehouseId" }, at: { $min: "$createdAt" }, last: { $max: "$createdAt" } } }]).toArray(),
    c.find({ orgId: o, kind: TRANSFER_KIND, "lines.productId": { $in: ids }, status: { $in: ["REQUESTED", "APPROVED", "DISPATCHED", "PARTIALLY_RECEIVED"] } }).toArray(),
    purchaseOrders.find({ orgId: o, deletedAt: null, status: { $in: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ORDERED", "PARTIALLY_RECEIVED"] } }, { projection: { items: 1, expectedDeliveryDate: 1, status: 1, createdAt: 1 } }).toArray(),
    purchaseRequests.find({ orgId: o, deletedAt: null, reorderForProductId: { $in: ids }, status: { $in: ["DRAFT", "PENDING_APPROVAL", "APPROVED"] } }).toArray(),
    c.find({ orgId: o, kind: "i_supplier_item", productId: { $in: ids } }).toArray(),
  ]);
  // an order nobody has approved yet isn't on its way, but it does mean a buyer is already on it
  const pos = orders.filter((x) => !["DRAFT", "PENDING_APPROVAL"].includes(x.status)); const written = orders.filter((x) => ["DRAFT", "PENDING_APPROVAL"].includes(x.status));
  if (avail.error) return { cases: [], nextCursor: null, checked: 0, error: avail.error };
  const supName = new Map((await suppliers.find({ _id: { $in: items.map((i) => i.supplierId) }, orgId: o }, { projection: { name: 1 } }).toArray()).map((s) => [sid(s._id), s.name]));
  const wh = new Map(whs.map((w) => [sid(w._id), w])); const k = (p, w) => `${sid(p)}:${sid(w)}`;
  const at = new Map(avail.rows.map((r) => [k(r.productId, r.warehouseId), r])); const hist = new Map(first.map((f) => [k(f._id.p, f._id.w), f]));
  const net = new Map(); for (const s of sales) { const x = net.get(k(s._id.p, s._id.w)) || { sold: 0, returned: 0, last: null }; if (s._id.t === "SALE") x.sold = r6(x.sold - s.q); else x.returned = r6(x.returned + s.q); if (!x.last || s.last > x.last) x.last = s.last; net.set(k(s._id.p, s._id.w), x); }
  // what other branches already asked this branch for, before it is reserved (a REQUESTED transfer holds no stock yet)
  const promised = new Map(); for (const t of transfers) if (t.status === "REQUESTED") for (const l of t.lines) promised.set(k(l.productId, t.fromWarehouseId), r6((promised.get(k(l.productId, t.fromWarehouseId)) || 0) + l.quantity));

  const cases = [];
  for (const p of prods) {
    const unit = p.unit || "each"; const name = p.name;
    for (const w of whs) {
      if (only && sid(w._id) !== String(only.warehouseId)) continue;
      const a = at.get(k(p._id, w._id)); if (!a || a.quarantine || !(a.safetyStock > 0)) continue;
      const missing = []; const cautions = []; const evidence = []; const h = hist.get(k(p._id, w._id));
      const free = Math.max(0, r6(a.available - (promised.get(k(p._id, w._id)) || 0)));
      const s = net.get(k(p._id, w._id)) || { sold: 0, returned: 0, last: null }; const sold = Math.max(0, r6(s.sold - s.returned)); 
      // completed business days since the first movement here; under 7 the average isn't reliable yet
      const daysSeen = h?.at ? Math.max(0, Math.round((Date.parse(today) - Date.parse(zonedDateKey(new Date(h.at), tz))) / 86400000)) : 0; const short = daysSeen < WINDOW_DAYS;
      // supplier lead time: the preferred supplier, or the only one
      const mine = items.filter((i) => sid(i.productId) === sid(p._id)); let sup = mine.find((i) => i.preferred) || (mine.length === 1 ? mine[0] : null);
      if (!sup && mine.length > 1) { if (new Set(mine.map((i) => i.leadTimeDays)).size === 1) sup = mine[0]; else missing.push({ code: "SUPPLIER_AMBIGUOUS", text: `${mine.length} suppliers sell this and none is marked preferred, so the lead time isn't known.`, link: inv("suppliers") }); }
      const leadDays = sup && Number.isFinite(sup.leadTimeDays) && sup.leadTimeDays !== null ? sup.leadTimeDays : null;
      if (leadDays === null && !missing.length) missing.push({ code: "LEAD_TIME", text: sup ? `${supName.get(sid(sup.supplierId)) || "The supplier"} has no lead time recorded.` : "No supplier with a lead time is recorded for this product.", link: inv("suppliers") });
      if (short) missing.push({ code: "HISTORY", text: `Only ${daysSeen} completed day${daysSeen === 1 ? "" : "s"} of history at ${w.name}; ${WINDOW_DAYS} are needed to work out demand.`, link: inv("movements") });
      // open inbound: transfers and purchase orders, each on time, late or undated
      const daily = r6(sold / (short ? Math.max(1, daysSeen) : WINDOW_DAYS)); const lasts = daily > 0 ? addDays(today, Math.floor(free / daily)) : null; const inbound = [];
      for (const t of transfers) { if (sid(t.toWarehouseId) !== sid(w._id)) continue; for (const l of t.lines) { if (sid(l.productId) !== sid(p._id)) continue;
        const q = ["REQUESTED", "APPROVED"].includes(t.status) ? l.quantity : r6((l.dispatchedQty || 0) - (l.receivedQty || 0) - (l.shortQty || 0) - (l.damagedQty || 0)); if (!(q > 0)) continue;
        const eta = t.neededBy ? String(t.neededBy).slice(0, 10) : t.dispatchedAt && transitDays !== null ? addDays(zonedDateKey(new Date(t.dispatchedAt), tz), transitDays) : null;
        inbound.push({ ref: t.number, id: sid(t._id), kind: "transfer", status: t.status, quantity: q, eta, from: wh.get(sid(t.fromWarehouseId))?.name || "another branch", link: inv("transfers", t._id) }); } }
      for (const po of pos) for (const it of po.items || []) { if (sid(it.productId) !== sid(p._id) || sid(it.warehouseId) !== sid(w._id)) continue;
        const per = Number(it.unitsPerPurchaseUnit) > 0 ? Number(it.unitsPerPurchaseUnit) : 1; const open = r6((it.quantity - (it.receivedQuantity || 0)) * per); if (!(open > 0)) continue; const ref = `PO ${sid(po._id).slice(-6).toUpperCase()}`;
        if (it.unit && it.unit !== unit && !(Number(it.unitsPerPurchaseUnit) > 0)) { missing.push({ code: "UNITS", text: `${ref} is written in ${it.unit}, but ${name} is counted in ${unit}. The two can't be added up.`, link: { view: "procurement", section: "orders", id: sid(po._id) } }); continue; }
        inbound.push({ ref, id: sid(po._id), kind: "purchase order", status: po.status, quantity: open, eta: po.expectedDeliveryDate ? String(po.expectedDeliveryDate).slice(0, 10) : null, from: "a supplier", link: { view: "procurement", section: "orders", id: sid(po._id) } }); }
      for (const i of inbound) i.timing = !i.eta ? "undated" : i.eta < today ? "overdue" : lasts && i.eta > lasts ? "late" : "on time";
      const onTime = r6(inbound.filter((i) => i.timing === "on time").reduce((n, i) => n + i.quantity, 0)); const other = r6(inbound.filter((i) => i.timing !== "on time").reduce((n, i) => n + i.quantity, 0));
      for (const i of inbound.filter((x) => x.timing !== "on time")) cautions.push({ code: `INBOUND_${i.timing.toUpperCase()}`, text: i.timing === "undated" ? `${i.ref} brings ${amount(i.quantity, unit)} but has no arrival date.` : i.timing === "overdue" ? `${i.ref} for ${amount(i.quantity, unit)} was due ${day(i.eta, now)} and hasn't been received.` : `${i.ref} brings ${amount(i.quantity, unit)} on ${day(i.eta, now)}, after the stock runs out.` });
      if (!sold && !short) { if (free >= a.safetyStock) continue; missing.push({ code: "NO_DEMAND", text: `No sales in the last ${WINDOW_DAYS} days, so future demand can't be worked out. Stock is below the safety level.`, link: inv("movements") }); }
      // a short history never gives a number, but if the pace so far would run the branch out, a person should look at it
      if (short && daysSeen > 0 && leadDays !== null && !(calculate({ free, sold, leadDays, safety: a.safetyStock, onTimeInbound: onTime, unit, days: daysSeen }).gap > 0)) continue;
      const calc = leadDays === null || short ? null : calculate({ free, sold, leadDays, safety: a.safetyStock, onTimeInbound: onTime, otherInbound: other, unit });
      // enough stock even with what we know: nothing to say
      if (calc && !(calc.gap > 0)) continue;
      // the lead time isn't known: say so when stock is at its safety level or won't last a week
      if (!calc && free > a.safetyStock && !(daily > 0 && free / daily < WINDOW_DAYS)) continue;

      // who could spare some
      const sources = []; for (const x of whs) { if (sid(x._id) === sid(w._id)) continue; const b = at.get(k(p._id, x._id)); if (!b || b.quarantine) continue;
        const out = promised.get(k(p._id, x._id)) || 0; const floor = b.safetyStock; const bs = net.get(k(p._id, x._id)); const bd = Math.max(0, r6(((bs?.sold || 0) - (bs?.returned || 0)) / WINDOW_DAYS));
        const own = r6(bd * (leadDays || 0)); // what it sells itself before a supplier could refill it
        const spare = floor === null || floor === undefined ? null : Math.max(0, roundDown(b.available - out - floor - own, unit));
        sources.push({ warehouseId: sid(x._id), name: x.name, onHand: b.onHand, reserved: b.reserved, promised: out, floor, own, spare, daily: bd, why: spare === null ? "no safety stock is set there, so it isn't known what it can spare" : spare <= 0 ? (own > 0 && b.available - out - floor > 0 ? "it needs its stock for its own sales until a supplier can deliver" : "nothing to spare above its own safety stock") : null }); }
      sources.sort((x, y) => (y.spare || 0) - (x.spare || 0));
      const arrival = transitDays === null ? null : addDays(today, transitDays); const need = calc ? calc.openGap : 0; const best = sources.find((x) => x.spare > 0) || null;
      if (transitDays === null) missing.push({ code: "TRANSIT", text: "How many days a delivery between branches takes isn't set.", link: { view: "actionInbox", section: "settings" } });
      const late = arrival && lasts && arrival > lasts; if (late) cautions.push({ code: "ARRIVES_LATE", text: `A transfer would arrive ${day(arrival, now)}, after the stock runs out on ${day(lasts, now)}.` });
      const move = best && need > 0 ? Math.min(best.spare, need) : 0; const residual = need > 0 ? r6(need - move) : 0;
      evidence.push(
        line("Free stock now", `${amount(free, unit)}`, { detail: `${show(a.onHand)} on hand, ${show(a.reserved)} reserved${a.held ? `, ${show(a.held)} on quality hold` : ""}${promised.get(k(p._id, w._id)) ? `, ${show(promised.get(k(p._id, w._id)))} asked for by other branches` : ""}`, link: inv("availability"), warehouseId: sid(w._id), source: { type: "STOCK_BALANCE", id: k(p._id, w._id), at: h?.last || null } }),
        line(`Sold in the last ${WINDOW_DAYS} completed days`, `${amount(sold, unit)}`, { detail: `${day(addDays(today, -WINDOW_DAYS), now)} to ${day(addDays(today, -1), now)}${s.returned ? `, after ${show(s.returned)} returned` : ""}`, link: inv("movements"), warehouseId: sid(w._id), source: { type: "SALES_HISTORY", id: k(p._id, w._id), at: s.last } }),
        line("Supplier lead time", leadDays === null ? "Not recorded" : `${leadDays} day${leadDays === 1 ? "" : "s"}`, { detail: sup ? supName.get(sid(sup.supplierId)) || null : null, link: inv("suppliers"), source: sup ? { type: "SUPPLIER_ITEM", id: sid(sup._id), at: sup.updatedAt || null } : null }),
        line("Safety stock", `${amount(a.safetyStock, unit)}`, { link: inv("products"), warehouseId: sid(w._id) }),
        line("Already on its way", inbound.length ? `${amount(onTime + other, unit)}` : "Nothing", { detail: inbound.map((i) => `${i.ref}: ${show(i.quantity)} (${i.status.toLowerCase().replace(/_/g, " ")}, ${i.eta ? day(i.eta, now) : "no date"}, ${i.timing})`).join("; ") || "No open transfer or purchase order", link: inbound[0]?.link || inv("transfers"), warehouseId: sid(w._id) }));
      for (const x of sources) evidence.push(line(`${x.name} can spare`, x.spare === null ? "Not known" : `${amount(x.spare, unit)}`, { detail: x.why || `${show(x.onHand)} on hand, ${show(x.reserved)} reserved${x.promised ? `, ${show(x.promised)} already asked for` : ""}, ${show(x.floor)} kept as its own safety stock${x.own ? `, ${show(x.own)} for its own sales until a supplier can deliver` : ""}`, link: inv("availability"), warehouseId: x.warehouseId, source: { type: "STOCK_BALANCE", id: k(p._id, x.warehouseId), at: hist.get(k(p._id, x.warehouseId))?.last || null } }));
      cases.push({ currency: own.currency || "USD", product: { id: sid(p._id), name, sku: p.sku, unit, purchaseUnit: p.unitsPerPurchaseUnit > 1 ? p.purchaseUnit || null : null, departmentId: p.departmentId || null }, branch: { id: sid(w._id), name: w.name, departmentId: w.departmentId || null }, today, lasts, arrival, calc, free, sold, leadDays, safety: a.safetyStock, onTime, other, inbound, sources, best, move, residual, need, missing, cautions, evidence, late: !!late,
        supplier: sup ? { id: sid(sup.supplierId), name: supName.get(sid(sup.supplierId)) || null, price: sup.price ?? null, currency: sup.currency || null, moq: sup.moq || 0, pack: sup.orderMultiple || p.unitsPerPurchaseUnit || 1, itemId: sid(sup._id) } : null,
        requests: requests.filter((r) => sid(r.reorderForProductId) === sid(p._id)).map((r) => ({ id: sid(r._id), status: r.status, quantity: r.reorderQuantity || null, warehouseId: sid(r.reorderWarehouseId) }))
          .concat(written.flatMap((x) => (x.items || []).filter((i) => sid(i.productId) === sid(p._id)).map((i) => ({ id: sid(x._id), status: x.status, quantity: i.quantity, warehouseId: sid(i.warehouseId) })))), eventAt: [h?.last, s.last].filter(Boolean).sort().at(-1) || null });
    }
  }
  return { cases, nextCursor, checked: prods.length };
}

/** The sum in words, line by line, exactly as the screen shows it. */
export function workings(x) {
  if (!x.calc) return [];
  const u = x.product.unit, c = x.calc;
  return [
    { label: "Daily demand", formula: `${show(x.sold)} / ${WINDOW_DAYS}`, value: `${amount(c.daily, u)} a day` },
    ...(c.coverDays !== null ? [{ label: "Stock lasts", formula: `${show(x.free)} / ${show(c.daily)}`, value: daysText(c.coverDays) }] : []),
    { label: "Needed until a supplier can deliver", formula: `${x.leadDays} x ${show(c.daily)} + ${show(x.safety)}`, value: `${amount(c.needed, u)}` },
    { label: "Gap", formula: `${show(c.needed)} - ${show(x.free)}${x.onTime ? ` - ${show(x.onTime)} on its way` : ""}`, value: `${amount(c.gap, u)}` },
    ...(x.other ? [{ label: "Not covered by late or undated deliveries", formula: `${show(c.gap)} - ${show(x.other)}`, value: `${amount(c.openGap, u)}` }] : []),
  ];
}

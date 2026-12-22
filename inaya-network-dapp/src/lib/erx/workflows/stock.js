// src/lib/erx/workflows/stock.js -- the retail replenishment workflows (ERX SOW 5 and 6 "Purchasing").
//   inventory.shortage     a branch will run short, another branch can help  -> a transfer REQUEST (never a dispatch)
//   procurement.shortfall  no branch can cover (all of) it                   -> one purchase order, inside the normal approval levels
//   procurement.order_send an approved order nobody has sent yet             -> the email to the supplier, word for word
import { canManageOrg, canAccessDepartment } from "../../orgGates.js";
import { allowedLocation } from "../../workforce/scope.js";
import { evaluate, workings, packRound, addDays, roundUp, RULE } from "../shortage.js";
import { r6, sid, oid } from "../store.js";
import { getOrgCollections } from "../../orgs.js";
import { address, writtenBy } from "../mail.js";
import { computePoTotals } from "../../purchase-order-totals.js";
import { poRef } from "../actions-work.js";
import { watch, records, leads, on } from "./build.js";
import { show, daysText, amount, money, day, stop, unitWord, plural } from "../words.js";

const caseOf = (key) => { const [productId, warehouseId] = String(key).split(":"); return { productId, warehouseId }; };
const run = (ctx) => evaluate({ orgId: ctx.orgId, now: ctx.now, transitDays: Number.isFinite(ctx.config?.transitDays) ? ctx.config.transitDays : null, only: ctx.caseKey ? caseOf(ctx.caseKey) : null, cursor: ctx.cursor, limit: ctx.limit });
/** Owners, admins, department managers and store managers decide about stock. */
const stockManager = (m) => canManageOrg(m) || m?.commerceRole === "manager" || (m?.managedDepartmentIds || []).length > 0;
/** Seen by people who work with at least one of the branches (and its department); the rest is left out for them. */
const seesStock = (m, p) => (p.warehouseIds || []).some((id) => allowedLocation(m, id)) && (canManageOrg(m) || canAccessDepartment(m, p.departmentId || "") || m?.commerceRole === "manager");
const inWarehouses = (m, ids) => ids.every((id) => allowedLocation(m, id));
const urgency = (x) => (x.lasts && x.calc?.coverDays <= 1 ? "URGENT" : "HIGH");

function base(x) {
  const u = x.product.unit;
  return { caseKey: `${x.product.id}:${x.branch.id}`, departmentId: x.branch.departmentId, evidence: x.evidence, workings: workings(x), missing: x.missing, cautions: x.cautions, eventAt: x.eventAt, priority: urgency(x),
    source: { type: "PRODUCT", id: x.product.id, label: `${x.product.sku} at ${x.branch.name}` },
    inputs: { product: x.product.name, sku: x.product.sku, unit: u, branch: x.branch.name, free: x.free, soldLast7Days: x.sold, leadDays: x.leadDays, safetyStock: x.safety, onTimeInbound: x.onTime, otherInbound: x.other, today: x.today, lastsUntil: x.lasts, ...(x.calc || {}) } };
}
const buyText = (x, q) => (x.supplier?.price != null ? `about ${money(q * x.supplier.price, x.supplier.currency)} with ${x.supplier.name}` : `price not recorded${x.supplier?.name ? ` for ${x.supplier.name}` : ""}`);

export const shortage = {
  key: "inventory.shortage", recordType: "PRODUCT", done: "The goods are received at the branch that ran short", nothing: "Stock on hand doesn't change until someone receives the goods.", module: "inventory", modules: ["inventory"], label: "Stock shortage to branch transfer", rule: RULE, action: "transfer.request", entitlement: "inventory",
  about: "Finds a branch that will run out before its supplier can deliver, and asks another branch for stock you already own.",
  trigger: "Free stock and open deliveries won't cover the supplier's lead time plus the safety stock", owner: "Branch or stock manager", editable: "quantity",
  config: [{ key: "transitDays", label: "Days a delivery between branches takes", type: "number", min: 0, max: 30, help: "Used to work out when a transfer would arrive. Until it is set, shortages go to review." }],
  audience: (m) => !!m, approver: stockManager,
  async detect(ctx) {
    const r = await run(ctx); const findings = [];
    for (const x of r.cases) {
      const u = x.product.unit; const f = base(x); const title = `${x.product.name} is running short at ${x.branch.name}`;
      const waitsOnOrders = x.calc && x.calc.gap > 0 && !(x.calc.openGap > 0);
      if (x.missing.length || !x.best || waitsOnOrders) {
        // nothing another branch can send: that is the purchasing workflow's case, unless evidence is missing or a late order needs a look
        if (!x.missing.length && !waitsOnOrders) continue;
        findings.push({ ...f, title, warehouseIds: [x.branch.id], command: null, material: { gap: x.calc?.gap ?? null },
          summary: x.missing.length ? `Inaya can't recommend a quantity yet: ${x.missing.map((m) => m.text).join(" ")}` : `Open deliveries would cover the gap of ${amount(x.calc.gap, u)}, but not in time. Chase them, or set a quantity to move from another branch.`,
          expected: "Nothing is created until the open points are settled.", alternatives: [] });
        continue;
      }
      const after = r6(x.free + x.move);
      findings.push({ ...f, title, warehouseIds: [x.branch.id, x.best.warehouseId], material: { gap: x.calc.gap, openGap: x.calc.openGap, late: x.late },
        summary: `${x.branch.name} sells about ${amount(x.calc.daily, u)} a day and has ${show(x.free)} left, enough for ${daysText(x.calc.coverDays)}. The supplier needs ${x.leadDays}. ${x.best.name} can spare ${show(x.best.spare)}.`,
        command: { type: "transfer.request", args: { productId: x.product.id, sku: x.product.sku, productName: x.product.name, unit: u, quantity: x.move, fromWarehouseId: x.best.warehouseId, fromName: x.best.name, toWarehouseId: x.branch.id, toName: x.branch.name, neededBy: x.arrival } },
        preview: { before: [`${x.branch.name}: ${amount(x.free, u)} free`, `${x.best.name}: ${amount(x.best.spare, u)} it can spare`, "No open transfer for this"], after: [`A transfer request for ${amount(x.move, u)}, ${x.best.name} to ${x.branch.name}`, "Status: requested. Stock doesn't move yet", `When it is received: ${amount(after, u)} free at ${x.branch.name}`] },
        expected: `A transfer request is created. Stock at ${x.branch.name} only goes up when the delivery is received.`,
        alternatives: [
          { key: "transfer", chosen: true, label: `Move ${amount(x.move, u)} from ${x.best.name}`, detail: `Could arrive ${x.arrival ? day(x.arrival) : "on an unknown date"}. No new supplier spend.${x.residual ? ` Leaves ${amount(x.residual, u)} still missing.` : ""}` },
          ...x.sources.filter((s) => s !== x.best && s.spare > 0).slice(0, 3).map((s) => ({ key: `from:${s.warehouseId}`, label: `Move from ${s.name}`, detail: `It can spare ${amount(s.spare, u)}.`, warehouseId: s.warehouseId })),
          { key: "buy", label: `Buy ${amount(packRound(x.calc.openGap, x.supplier || {}), u)} from a supplier`, detail: stop(`Would arrive in ${x.leadDays} days, ${day(addDays(x.today, x.leadDays))}; ${buyText(x, packRound(x.calc.openGap, x.supplier || {}))}`) },
          { key: "wait", label: "Do nothing", detail: x.lasts ? `Stock runs out around ${day(x.lasts)}.` : "Stock keeps falling." },
        ] });
    }
    return { findings, nextCursor: r.nextCursor, checked: r.checked };
  },
  /** A manager's own quantity: allowed up to what the sending branch can spare. Also used to act on a case that waits on a late order. */
  async edit(ctx, { quantity }) {
    const r = await run(ctx); const x = r.cases[0]; if (!x) return { error: "This shortage no longer exists.", status: 409, code: "CLEARED" };
    if (x.missing.length) return { error: x.missing.map((m) => m.text).join(" "), status: 409, code: "MISSING" };
    const u = x.product.unit; const q = Number(quantity); if (!(q > 0) || roundUp(q, u) !== q) return { error: `Enter a quantity in whole ${unitWord(u, 2)}.`, status: 400 };
    if (!x.best) return { error: "No other branch can spare any.", status: 409 };
    if (q > x.best.spare) return { error: `${x.best.name} can only spare ${amount(x.best.spare, u)}.`, status: 409, code: "SPARE" };
    const only = await shortage.detect(ctx); const f = only.findings[0] || {}; const b = base(x);
    return { finding: { ...b, ...f, title: f.title || `${x.product.name} is running short at ${x.branch.name}`, warehouseIds: [x.branch.id, x.best.warehouseId], material: { gap: x.calc.gap, openGap: x.calc.openGap, late: x.late },
      summary: `Changed by a manager to ${amount(q, u)}. Inaya worked out ${show(x.calc.gap)}.`,
      command: { type: "transfer.request", args: { productId: x.product.id, sku: x.product.sku, productName: x.product.name, unit: u, quantity: q, fromWarehouseId: x.best.warehouseId, fromName: x.best.name, toWarehouseId: x.branch.id, toName: x.branch.name, neededBy: x.arrival } },
      preview: { before: [`${x.branch.name}: ${amount(x.free, u)} free`, `${x.best.name}: ${amount(x.best.spare, u)} it can spare`], after: [`A transfer request for ${amount(q, u)}, ${x.best.name} to ${x.branch.name}`, "Status: requested. Stock doesn't move yet", `When it is received: ${amount(r6(x.free + q), u)} free at ${x.branch.name}`] },
      expected: f.expected || `A transfer request is created. Stock at ${x.branch.name} only goes up when the delivery is received.`, alternatives: f.alternatives || [] } };
  },
  canSee: seesStock,
  canApproveFinding: (m, p) => inWarehouses(m, p.warehouseIds || []) && (canManageOrg(m) || canAccessDepartment(m, p.departmentId || "")),
};

/** "Sat 26 Dec 2026": a supplier reads it the same way in every country. */
const inFull = (key) => { const k = String(key).slice(0, 10); return `${day(k, new Date(`${k}T00:00:00Z`))} ${k.slice(0, 4)}`; };
/** A recorded price this far from the last order's price needs a person. */
export const PRICE_MOVE = 0.05;
async function lastPrices(ctx, cases) {
  const { purchaseOrders } = await getOrgCollections(); const want = cases.filter((x) => x.residual > 0 && x.supplier?.price != null); const out = new Map(); if (!want.length) return out;
  const rows = await purchaseOrders.aggregate([{ $match: { orgId: ctx.o, deletedAt: null, status: { $in: ["APPROVED", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] }, supplierId: { $in: [...new Set(want.map((x) => x.supplier.id))].map(oid) } } }, { $sort: { createdAt: -1 } }, { $limit: 2000 }, { $unwind: "$items" }, { $match: { "items.productId": { $in: want.map((x) => oid(x.product.id)) }, "items.unitPrice": { $gt: 0 } } }, { $group: { _id: { p: "$items.productId", s: "$supplierId", c: "$currency" }, price: { $first: "$items.unitPrice" }, id: { $first: "$_id" } } }]).toArray();
  for (const g of rows) out.set(`${sid(g._id.p)}:${sid(g._id.s)}:${g._id.c}`, { price: g.price, id: g.id }); return out;
}

export const shortfall = {
  key: "procurement.shortfall", recordType: "PRODUCT", done: "The ordered goods are received", nothing: "The supplier isn't contacted.", module: "procurement", modules: ["procurement"], label: "Remaining shortage to supplier order", rule: `${RULE}+pack2`, action: "purchase.order", entitlement: "inventory",
  about: "When no branch can cover a shortage, prepares the order to the supplier for the rest, rounded to the supplier's pack size. Products bought in another unit than they are counted in become a request a buyer checks first.",
  trigger: "A shortage remains after what other branches can spare and what is already ordered", owner: "Buyer",
  config: shortage.config.map((x) => ({ ...x, sharedWith: "inventory.shortage" })), sharesConfigWith: "inventory.shortage",
  audience: (m) => !!m, approver: stockManager,
  async detect(ctx) {
    const r = await run(ctx); const findings = []; const paid = await lastPrices(ctx, r.cases);
    for (const x of r.cases) {
      if (!x.calc || !(x.residual > 0) || x.missing.some((m) => m.code !== "TRANSIT")) continue; // missing evidence is raised once, by the shortage workflow
      if (x.requests.some((q) => !q.warehouseId || q.warehouseId === x.branch.id)) continue;      // a buyer already has it
      const u = x.product.unit; const s = x.supplier; const quantity = packRound(x.residual, s || {}); const pack = s?.pack > 1 ? `, rounded up to packs of ${show(s.pack)}` : "";
      const missing = []; if (!s) missing.push({ code: "SUPPLIER", text: "No supplier is recorded for this product.", link: { view: "inventory", section: "suppliers" } }); else if (s.price === null) missing.push({ code: "PRICE", text: `${s.name} has no price recorded for this product.`, link: { view: "inventory", section: "suppliers" } });
      // bought in another unit than it is counted in (a box of 12): what the recorded price is for isn't certain, so a buyer checks it first
      const direct = !x.product.purchaseUnit && !!x.product.departmentId; const currency = s?.currency || x.currency; const f = base(x);
      // the process stops for a person when the price moved, also when a rule could have ordered it
      const was = s?.price != null ? paid.get(`${x.product.id}:${s.id}:${currency}`) : null; const moved = was?.price > 0 ? (s.price - was.price) / was.price : 0; if (Math.abs(moved) > PRICE_MOVE) f.cautions = [...f.cautions, { code: "PRICE_CHANGED", text: `The price changed: ${money(s.price, currency)} now, ${money(was.price, currency)} in the last order (${poRef(was.id)}), ${Math.round(Math.abs(moved) * 100)}% ${moved > 0 ? "higher" : "lower"}.` }];
      findings.push({ ...f, missing, title: `Buy ${x.product.name} for ${x.branch.name}`, warehouseIds: [x.branch.id], material: { residual: x.residual, move: x.move, price: s?.price ?? null, currency: s?.currency || null },
        evidence: [...f.evidence, { label: "Still missing after transfers", value: `${amount(x.residual, u)}`, detail: x.move ? `${show(x.calc.openGap)} needed, ${show(x.move)} can come from ${x.best.name}` : "No branch can spare any", link: { view: "inventory", section: "transfers" }, warehouseId: x.branch.id }, ...(s ? [{ label: "Supplier price", value: s.price === null ? "Not recorded" : `${money(s.price, s.currency)} per ${u}`, detail: `${s.name}; pack of ${show(s.pack)}${s.moq ? `, minimum ${show(s.moq)}` : ""}`, link: { view: "inventory", section: "suppliers" }, source: { type: "SUPPLIER_ITEM", id: s.itemId, at: null } }] : [])],
        summary: missing.length ? `${amount(x.residual, u)} are still missing at ${x.branch.name}. ${missing.map((m) => m.text).join(" ")} A buyer needs to complete it.` : `${amount(x.residual, u)} are still missing at ${x.branch.name} after transfers. ${s.name} sells it at ${money(s.price, s.currency)}${pack}.`,
        ...(missing.length ? { command: null, preview: null } : direct ? {
          command: { type: "purchase.order", args: { productId: x.product.id, sku: x.product.sku, productName: x.product.name, unit: u, quantity, warehouseId: x.branch.id, warehouseName: x.branch.name, departmentId: sid(x.product.departmentId), supplierId: s.id, supplierName: s.name, unitPrice: s.price, currency, leadDays: Math.min(365, Math.round(x.leadDays)) } },
          preview: { before: ["No open order for this"], after: [`One order to ${s.name}: ${amount(quantity, u)}${pack}`, `${money(quantity * s.price, currency)} at the recorded price`, "If you may approve orders of this size it is approved in the same step, otherwise it waits for the person who may", "Nothing goes to the supplier yet: sending it is the next approval"] } } : {
          command: { type: "purchase.request", args: { productId: x.product.id, sku: x.product.sku, productName: x.product.name, unit: u, quantity, warehouseId: x.branch.id, warehouseName: x.branch.name, supplierId: s.id, supplierName: s.name, unitPrice: s.price, currency: s.currency || null } },
          preview: { before: ["No open purchase request for this"], after: [`A draft purchase request for ${amount(quantity, u)}${pack}`, `Estimated ${money(quantity * s.price, s.currency)}`, "A buyer still checks price, currency and supplier before anything is ordered"] } }),
        expected: direct ? "One purchase order is created. The supplier isn't contacted until you approve the message to them." : "A draft purchase request is created. Nothing is ordered and no supplier is contacted.",
        alternatives: [{ key: "buy", chosen: true, label: `${direct ? "Order" : "Draft a request for"} ${amount(quantity, u)}`, detail: s ? `${s.name}, ${x.leadDays} days` : "Supplier to be chosen" }, { key: "wait", label: "Do nothing", detail: x.lasts ? `Stock runs out around ${day(x.lasts)}.` : "Stock keeps falling." }] });
    }
    return { findings, nextCursor: r.nextCursor, checked: r.checked };
  },
  canSee: seesStock,
  canApproveFinding: (m, p) => inWarehouses(m, p.warehouseIds || []) && (canManageOrg(m) || canAccessDepartment(m, p.departmentId || "")),
};

/** An approved order is only worth something once the supplier has it. The approver reads the exact email first. */
export const orderSend = watch({
  key: "procurement.order_send", module: "procurement", modules: ["procurement"], label: "Approved order to the supplier", entitlement: "inventory", owner: "The buyer", recordType: "PURCHASE_ORDER", action: "purchase.send", rule: "order-send-v1",
  about: "Finds approved orders the supplier doesn't have yet and prepares the email. Without an email address for the supplier, the buyer gets a task.", trigger: "Order approved, not sent", audience: (m) => !!m, approver: (m) => leads(m) || m?.commerceRole === "manager", done: "The supplier has the order", nothing: "The order isn't sent.", leave: "The order stays approved and the supplier doesn't know about it",
  sees: (m, p) => canManageOrg(m) || canAccessDepartment(m, p.departmentId || ""), decides: (m, p) => canManageOrg(m) || canAccessDepartment(m, p.departmentId || ""),
  from: async (x) => ({ c: await records("purchaseOrders"), q: { orgId: x.o, deletedAt: null, status: "APPROVED" } }),
  prepare: async (rows, x) => { const { suppliers, warehouses } = await getOrgCollections(); const by = (list) => new Map(list.map((r) => [sid(r._id), r])); return { from: await writtenBy(x.orgId), who: by(await suppliers.find({ orgId: x.o, _id: { $in: rows.map((r) => r.supplierId).filter(Boolean) } }).toArray()), where: by(await warehouses.find({ orgId: x.o }, { projection: { name: 1 } }).toArray()) }; },
  each: (r, x, n) => {
    const s = n.who.get(sid(r.supplierId)); const name = s?.name || "the supplier"; const ref = poRef(r._id); const t = computePoTotals(r); const currency = r.currency || "USD"; const to = address(s?.contactEmail || s?.email); const places = [...new Set(r.items.map((i) => n.where.get(sid(i.warehouseId))?.name).filter(Boolean))];
    const lines = r.items.map((i) => `${show(i.quantity)} ${unitWord(i.unit || "x", i.unit ? i.quantity : 1)} ${i.description}${i.sku ? ` (${i.sku})` : ""}${i.unitPrice === null ? "" : ` at ${money(i.unitPrice, currency)}`}`);
    const text = [`Hello ${s?.contactName || name},`, `${n.from.company} would like to order (reference ${ref}):`, lines.join("\n"), [t.taxAmount ? `Tax: ${money(t.taxAmount, currency)}` : null, t.shippingCost ? `Shipping: ${money(t.shippingCost, currency)}` : null, `Total: ${money(t.total, currency)}`].filter(Boolean).join("\n"),
      `${places.length ? `Deliver to: ${places.join(", ")}\n` : ""}${r.expectedDeliveryDate ? `Needed by: ${inFull(r.expectedDeliveryDate)}` : ""}`.trim(), "Please confirm the order, the price and the delivery date by replying to this email.", `Thank you,\n${n.from.company}`].filter(Boolean).join("\n\n").slice(0, 5000); const subject = `Purchase order ${ref} from ${n.from.company}`;
    const lost = r.supplierMail?.state === "SENDING" && x.now - Date.parse(r.supplierMail.at) > 3600000; // the answer of the mail service was never seen: a person asks the supplier, no second email
    const base = { dept: r.departmentId, who: r.createdByEmail, at: r.updatedAt, priority: "HIGH", label: ref, link: { view: "procurement", section: "orders", id: sid(r._id) }, facts: [["Supplier", name, to || "No email address recorded"], ["Order", lines[0], r.items.length > 1 ? `and ${plural(r.items.length - 1, "more line")}` : null], ["Total", money(t.total, currency)], ...(r.expectedDeliveryDate ? [["Needed by", on(r.expectedDeliveryDate, x)]] : [])], material: { status: r.status, total: t.total, to } };
    if (!to || lost) return { ...base, title: `${ref} is approved but ${lost ? `it isn't known whether ${name} got it` : "not sent"}`, summary: lost ? "The email was handed over, but the mail service never answered." : `${name} has no email address, so Inaya can't send the order.`, task: { title: `Send ${ref} to ${name}`, description: "Send or confirm the order with the supplier, then mark it as ordered.", due: 1 } };
    return { ...base, title: `Send ${ref} to ${name}`, summary: `The order for ${money(t.total, currency)} is approved, but ${name} doesn't have it yet.`, command: { type: "purchase.send", args: { orderId: sid(r._id), orderRef: ref, supplierId: sid(r.supplierId), supplierName: s.name, amount: t.total, currency, to, subject, text, replyTo: n.from.replyTo, company: n.from.company } },
      preview: { before: [`${ref} is approved`, `${name} doesn't know about it`], after: [`One email to ${to}`, "The order is marked as ordered", "Inaya follows the delivery until the goods are received"], message: { to, subject, text, replyTo: n.from.replyTo } }, expected: "The supplier gets one email with this order. Paying the bill is always a separate step for a person.",
      alternatives: [{ key: "send", chosen: true, label: "Send the order", detail: `To ${to}` }, { key: "leave", label: "Leave it", detail: "The order stays approved and nobody is told" }] };
  },
});
export { sid };

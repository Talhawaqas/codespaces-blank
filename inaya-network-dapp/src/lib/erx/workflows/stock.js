// src/lib/erx/workflows/stock.js -- the retail replenishment workflows (ERX SOW 5 and 6 "Purchasing").
//   inventory.shortage     a branch will run short, another branch can help  -> a transfer REQUEST (never a dispatch)
//   procurement.shortfall  no branch can cover (all of) it                   -> a DRAFT purchase request for a buyer
import { canManageOrg, canAccessDepartment } from "../../orgGates.js";
import { allowedLocation } from "../../workforce/scope.js";
import { evaluate, workings, packRound, addDays, roundUp, RULE } from "../shortage.js";
import { r6, sid } from "../store.js";
import { show, daysText, amount, money, day, stop, unitWord } from "../words.js";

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
  key: "inventory.shortage", recordType: "PRODUCT", done: "The goods are received at the branch that ran short", nothing: "Stock on hand doesn't change until someone receives the goods.", module: "inventory", modules: ["inventory"], label: "Stock shortage to branch transfer", rule: RULE, action: "transfer.request", delegable: true, entitlement: "inventory",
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

export const shortfall = {
  key: "procurement.shortfall", recordType: "PRODUCT", done: "The ordered goods are received", nothing: "Nothing is ordered from the supplier.", module: "procurement", modules: ["procurement"], label: "Remaining shortage to purchase request", rule: `${RULE}+pack`, action: "purchase.request", entitlement: "inventory",
  about: "When no branch can cover a shortage, drafts a purchase request for the rest, rounded to the supplier's pack size.",
  trigger: "A shortage remains after what other branches can spare and what is already ordered", owner: "Buyer",
  config: shortage.config.map((x) => ({ ...x, sharedWith: "inventory.shortage" })), sharesConfigWith: "inventory.shortage",
  audience: (m) => !!m, approver: stockManager,
  async detect(ctx) {
    const r = await run(ctx); const findings = [];
    for (const x of r.cases) {
      if (!x.calc || !(x.residual > 0) || x.missing.some((m) => m.code !== "TRANSIT")) continue; // missing evidence is raised once, by the shortage workflow
      if (x.requests.some((q) => !q.warehouseId || q.warehouseId === x.branch.id)) continue;      // a buyer already has it
      const u = x.product.unit; const s = x.supplier; const quantity = packRound(x.residual, s || {}); const pack = s?.pack > 1 ? `, rounded up to packs of ${show(s.pack)}` : "";
      const missing = []; if (!s) missing.push({ code: "SUPPLIER", text: "No supplier is recorded for this product.", link: { view: "inventory", section: "suppliers" } }); else if (s.price === null) missing.push({ code: "PRICE", text: `${s.name} has no price recorded for this product.`, link: { view: "inventory", section: "suppliers" } });
      const f = base(x);
      findings.push({ ...f, missing, title: `Buy ${x.product.name} for ${x.branch.name}`, warehouseIds: [x.branch.id], material: { residual: x.residual, move: x.move, price: s?.price ?? null, currency: s?.currency || null },
        evidence: [...f.evidence, { label: "Still missing after transfers", value: `${amount(x.residual, u)}`, detail: x.move ? `${show(x.calc.openGap)} needed, ${show(x.move)} can come from ${x.best.name}` : "No branch can spare any", link: { view: "inventory", section: "transfers" }, warehouseId: x.branch.id }, ...(s ? [{ label: "Supplier price", value: s.price === null ? "Not recorded" : `${money(s.price, s.currency)} per ${u}`, detail: `${s.name}; pack of ${show(s.pack)}${s.moq ? `, minimum ${show(s.moq)}` : ""}`, link: { view: "inventory", section: "suppliers" }, source: { type: "SUPPLIER_ITEM", id: s.itemId, at: null } }] : [])],
        summary: missing.length ? `${amount(x.residual, u)} are still missing at ${x.branch.name}. ${missing.map((m) => m.text).join(" ")} A buyer needs to complete it.` : `${amount(x.residual, u)} are still missing at ${x.branch.name} after transfers. ${s.name} sells it at ${money(s.price, s.currency)}${pack}.`,
        command: missing.length ? null : { type: "purchase.request", args: { productId: x.product.id, sku: x.product.sku, productName: x.product.name, unit: u, quantity, warehouseId: x.branch.id, warehouseName: x.branch.name, supplierId: s.id, supplierName: s.name, unitPrice: s.price, currency: s.currency || null } },
        preview: missing.length ? null : { before: ["No open purchase request for this"], after: [`A draft purchase request for ${amount(quantity, u)}${pack}`, `Estimated ${money(quantity * s.price, s.currency)}`, "A buyer still checks price, currency and supplier before anything is ordered"] },
        expected: "A draft purchase request is created. Nothing is ordered and no supplier is contacted.",
        alternatives: [{ key: "buy", chosen: true, label: `Draft a request for ${amount(quantity, u)}`, detail: s ? `${s.name}, ${x.leadDays} days` : "Supplier to be chosen" }, { key: "wait", label: "Do nothing", detail: x.lasts ? `Stock runs out around ${day(x.lasts)}.` : "Stock keeps falling." }] });
    }
    return { findings, nextCursor: r.nextCursor, checked: r.checked };
  },
  canSee: seesStock,
  canApproveFinding: (m, p) => inWarehouses(m, p.warehouseIds || []) && (canManageOrg(m) || canAccessDepartment(m, p.departmentId || "")),
};
export { sid };

// src/lib/erx/demo.js -- the demo company's story for ERX (ERX SOW 5, 7, 9): "Can Inaya keep my shop supplied
// before Friday, using stock I already own?" Fictional records only, and only ever inside a presenter's own demo copy.
//
// The story: the Riverside store sells 6 cartons of milk a day and has 18 left. Northfield Dairy needs 4 days. The main
// warehouse has 52, of which 6 are set aside for a customer's order and 10 are its own safety stock, so it can spare 36.
import { getOrgCollections } from "../orgs.js";
import { getSettings } from "../commerce/store.js";
import { createSalesOrder, transitionSalesOrder } from "../sales-orders.js";
import { recordStockMovement } from "../inventory.js";
import { transitionTransfer } from "../stock-control/transfers.js";
import { zonedDateKey, zonedToUtc } from "../engagement/time.js";
import { ccol, K, FLAG, oid, sid, fail, ensureErxIndexes, mutateSettings, auditAction } from "./store.js";
import { addDays } from "./shortage.js";

export const STORY = { sku: "MLK-CTN", branch: "Riverside store", left: 18, perDay: 6, days: 7, lead: 4, safety: 6, transit: 1, source: 52, sourceSafety: 10, setAside: 6, pack: 6, price: 28.8 };

async function clearStory(o) {
  const c = await getOrgCollections(); const cal = await ccol(); const p = await c.products.findOne({ orgId: o, sku: STORY.sku });
  await cal.deleteMany({ orgId: o, kind: { $in: Object.values(K) } }); await c.tasks.deleteMany({ orgId: o, "origin.source": "inaya-action" });
  if (!p) return; const pid = p._id;
  await Promise.all([cal.deleteMany({ orgId: o, kind: "i_transfer", "lines.productId": pid }), cal.deleteMany({ orgId: o, kind: "i_supplier_item", productId: pid }), c.stockMovements.deleteMany({ orgId: o, productId: pid }), c.stockLevels.deleteMany({ orgId: o, productId: pid }), c.purchaseRequests.deleteMany({ orgId: o, reorderForProductId: pid }), c.salesOrders.deleteMany({ orgId: o, "lines.productId": pid })]);
  await c.products.deleteOne({ _id: pid, orgId: o });
}

/** Builds the story again from the same numbers. Safe to repeat: it first removes only what the story itself created. */
export async function seedStory(args) {
  // one rebuild at a time: a double click or two tabs would otherwise make two of everything
  const { orgs } = await getOrgCollections(); const o = oid(args.orgId); const at = Date.now(); const got = await orgs.updateOne({ _id: o, $or: [{ demoStoryBusy: { $exists: false } }, { demoStoryBusy: { $lt: at - 60000 } }] }, { $set: { demoStoryBusy: at } });
  if (!got.modifiedCount) return fail("The demo is already being put back. Try again in a moment.", 409, "BUSY");
  try { return await build(args); } catch (e) { console.error("demo story failed:", e?.message || "error"); return fail("The demo could not be put back completely. Press Restart once more.", 500); }
  finally { await orgs.updateOne({ _id: o, demoStoryBusy: at }, { $unset: { demoStoryBusy: "" } }); }
}
async function build({ orgId, ownerEmail, presenter = null, now = new Date(), packs }) {
  await ensureErxIndexes(); const c = await getOrgCollections(); const cal = await ccol(); const o = oid(orgId); const owner = await c.orgMembers.findOne({ orgId: o, email: ownerEmail }); if (!owner) return fail("The demo company has no owner.", 500);
  await clearStory(o); const tz = (await getSettings(sid(o))).timezone || "UTC"; const today = zonedDateKey(now, tz); const at = (d) => zonedToUtc(addDays(today, -d), "12:00", tz).toISOString(); const created = at(20);
  const main = await c.warehouses.findOne({ orgId: o, name: { $ne: STORY.branch } }, { sort: { createdAt: 1, _id: 1 } }); if (!main) return fail("The demo company has no warehouse.", 500);
  let shop = await c.warehouses.findOne({ orgId: o, name: STORY.branch });
  if (!shop) { const dep = { orgId: o, name: STORY.branch, createdAt: created, createdByEmail: ownerEmail }; dep._id = (await c.departments.insertOne(dep)).insertedId; shop = { orgId: o, departmentId: dep._id, name: STORY.branch, location: "12 River Road", createdByEmail: ownerEmail, createdAt: created }; shop._id = (await c.warehouses.insertOne(shop)).insertedId; }
  const pid = (await c.products.insertOne({ orgId: o, departmentId: main.departmentId, sku: STORY.sku, name: "Whole milk, carton of 12 x 1 L", description: "", unit: "carton", unitPrice: 34.9, costPrice: STORY.price, reorderThreshold: null, status: "ACTIVE", safetyStock: STORY.safety, locationRules: [{ warehouseId: sid(main._id), safetyStock: STORY.sourceSafety }], createdByEmail: ownerEmail, createdAt: created, updatedAt: created, deletedAt: null })).insertedId;
  const mv = (w, delta, type, when, balanceAfter) => ({ orgId: o, productId: pid, warehouseId: w._id, delta, type, balanceAfter, reason: type === "SALE" ? "Sold (demo history)" : "Opening balance", createdByEmail: ownerEmail, createdAt: when }); let left = STORY.left + STORY.days * STORY.perDay;
  const rows = [mv(main, STORY.source, "OPENING", created, STORY.source), mv(shop, left, "OPENING", created, left)]; for (let d = STORY.days; d >= 1; d--) rows.push(mv(shop, -STORY.perDay, "SALE", at(d), (left -= STORY.perDay)));
  await c.stockMovements.insertMany(rows); await c.stockLevels.insertMany([[main, STORY.source], [shop, STORY.left]].map(([w, quantity]) => ({ orgId: o, productId: pid, warehouseId: w._id, quantity, reserved: 0 })));
  const sup = await c.suppliers.findOne({ orgId: o, name: "Northfield Dairy Co." }); if (sup) await cal.insertOne({ orgId: o, kind: "i_supplier_item", supplierId: sup._id, productId: pid, supplierSku: "ND-1L-12", price: STORY.price, currency: "USD", leadTimeDays: STORY.lead, moq: 0, orderMultiple: STORY.pack, preferred: true, createdAt: created, updatedAt: created });
  const buyer = await c.crmContacts.findOne({ orgId: o, name: "Bayview Cafe" });
  if (buyer) { const so = await createSalesOrder({ orgId: sid(o), membership: owner, actorEmail: ownerEmail, departmentId: sid(main.departmentId), contactId: sid(buyer._id), warehouseId: sid(main._id), currency: "USD", notes: "Weekly standing order", lines: [{ productId: sid(pid), quantity: STORY.setAside, unitPrice: 34.9 }] }); if (so.error) return fail(`Demo order: ${so.error}`, 500); const ok = await transitionSalesOrder({ orgId: sid(o), orderId: so.order.id, action: "confirm", membership: owner, actorEmail: ownerEmail }); if (ok.error) return fail(`Demo order: ${ok.error}`, 500); }
  await c.orgs.updateOne({ _id: o, isDemo: true }, { $set: { [`features.${FLAG}`]: true } });
  const s = await mutateSettings(sid(o), ownerEmail, (v) => ({ ...v, stop: { on: false }, policyManagers: presenter ? [presenter] : [], workflows: { "inventory.shortage": { mode: "APPROVE", config: { transitDays: STORY.transit } }, "procurement.shortfall": { mode: "APPROVE" } } })); if (s.error) return s;
  const { buildPacks } = await import("./demo-packs.js"); // more fixtures: bank lines, orders, staff
  const missing = await buildPacks({ orgId: sid(o), o, owner, presenter, now, tz, today }, packs);
  // the finding is already there when the presenter opens the company
  await (await import("./engine.js")).scanCompany({ orgId: sid(o) });
  return { ok: true, missing, productId: sid(pid), fromWarehouseId: sid(main._id), toWarehouseId: sid(shop._id) };
}

/** Only a presenter, only in their own demo copy. */
async function demoOnly({ orgId, membership }) {
  const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: oid(orgId), isDemo: true, ownerEmail: { $regex: "@inaya-demo\\.test$" } });
  if (!org || !membership || membership.email === org.ownerEmail || !(membership.demoPresenter || org.demoPresenter === membership.email)) return null; return org;
}
export async function demoStep({ orgId, membership, step }) {
  const org = await demoOnly({ orgId, membership }); if (!org) return fail("This only works in your own demo company.", 403); const c = await getOrgCollections(); const cal = await ccol(); const o = org._id; const owner = await c.orgMembers.findOne({ orgId: o, email: org.ownerEmail });
  if (step === "restart") { const r = await seedStory({ orgId, ownerEmail: org.ownerEmail, presenter: org.demoPresenter || membership.email }); if (r.error) return r; await auditAction({ orgId, actorEmail: membership.email, action: "DEMO_STORY_RESTARTED" }); return { ok: true, missing: r.missing, message: `The milk story is back at its starting point.${r.missing.length ? ` Not available right now: ${r.missing.join(" and ")}.` : ""}` }; }
  const p = await c.products.findOne({ orgId: o, sku: STORY.sku }); const shop = await c.warehouses.findOne({ orgId: o, name: STORY.branch }); if (!p || !shop) return fail("Restart the milk story first.", 409);
  if (step === "sell") { const r = await recordStockMovement({ orgId, productId: sid(p._id), warehouseId: sid(shop._id), delta: -8, type: "SALE", reason: "Sold (demo)", actorEmail: org.ownerEmail }); if (r.error) return fail(r.error, 409); const { scanCompany } = await import("./engine.js"); await scanCompany({ orgId }); return { ok: true, message: "8 more cartons were sold at Riverside just now." }; }
  if (step === "colleague") {
    // a request must be approved by someone other than the person who made it; in the demo that second person is the fictional owner
    const t = await cal.findOne({ orgId: o, kind: "i_transfer", "lines.productId": p._id, status: { $in: ["REQUESTED", "APPROVED", "DISPATCHED", "PARTIALLY_RECEIVED"] } }, { sort: { createdAt: 1 } }); if (!t) return fail("There is no open milk transfer. Approve one first.", 409);
    const action = { REQUESTED: "approve", APPROVED: "dispatch" }[t.status] || "receive"; const input = action === "receive" ? { lines: t.lines.map((l, i) => ({ lineIndex: i, received: l.dispatchedQty - (l.receivedQty || 0) - (l.shortQty || 0) - (l.damagedQty || 0) })).filter((l) => l.received > 0) } : {};
    const r = await transitionTransfer({ orgId, membership: owner, actorEmail: org.ownerEmail, transferId: sid(t._id), action, input }); if (r.error) return fail(r.error, r.status || 409, r.code); const { trackCompany } = await import("./engine.js"); await trackCompany({ orgId });
    return { ok: true, transfer: t.number, message: { approve: `${t.number}: a colleague approved it and the stock is held.`, dispatch: `${t.number}: the main warehouse sent it.`, receive: `${t.number}: Riverside received it, and the stock is on the shelf.` }[action] };
  }
  if (step === "supplier" || step === "staff") { const k = await import("./demo-packs.js"); const r = await (step === "supplier" ? k.supplierStep : k.staffStep)({ orgId, o, owner }); if (r.error) return fail(r.error, r.status || 409, r.code); const E = await import("./engine.js"); await E.trackCompany({ orgId }); await E.scanCompany({ orgId }); return { ok: true, message: r.message }; }
  return fail("Unknown demo step.");
}

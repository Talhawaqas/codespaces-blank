// Dec 2026: POS sales of a dish linked to a menu item use its recipe's ingredients (per serving), never block on an
// ingredient count, and the link is manager-only and Non-stock-only. Unlinking stops the deduction.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import * as S from "../src/lib/commerce/store.js";
import * as SALE from "../src/lib/commerce/sale.js";
import * as MENU from "../src/lib/hospitality/menu.js";
import { hcol, KINDS } from "../src/lib/hospitality/store.js";
import { recordStockMovement, getStockLevel } from "../src/lib/inventory.js";

const orgId = new ObjectId(); const ORG = String(orgId);
const owner = { role: "owner", email: "owner@cafe.example" };
const chef = { role: "member", hospitalityRole: "kitchen", email: "chef@cafe.example" };
let c, w, beef, bun, burger, shirt, itemId;
const sell = (lines) => SALE.completeSale({ orgId: ORG, membership: owner, actorEmail: owner.email, input: { warehouseId: String(w), idempotencyKey: SALE.newIdempotencyKey(), lines, tenders: [{ method: "CASH", amount: 100000 }] } });
const lvl = (p) => getStockLevel(ORG, String(p), String(w));
before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections(); const now = new Date().toISOString(); const dep = new ObjectId();
  await c.orgs.insertOne({ _id: orgId, name: "cafe", features: { FEATURE_COMMERCE: true }, createdAt: now });
  w = (await c.warehouses.insertOne({ orgId, departmentId: dep, name: "Kitchen", createdAt: now })).insertedId;
  const mk = (x) => c.products.insertOne({ orgId, departmentId: dep, status: "ACTIVE", deletedAt: null, createdAt: now, ...x }).then((r) => r.insertedId);
  beef = await mk({ sku: `BF-${Date.now()}`, name: "Beef mince", unit: "kg", unitPrice: 0 });
  bun = await mk({ sku: `BN-${Date.now()}`, name: "Bun", unit: "unit", unitPrice: 0 });
  burger = await mk({ sku: `BG-${Date.now()}`, name: "Burger", unitPrice: 800, productType: "NON_STOCK" });
  shirt = await mk({ sku: `SH-${Date.now()}`, name: "Stock item", unitPrice: 800 });
  await S.updateSettings({ orgId: ORG, membership: owner, actorEmail: owner.email, input: { currency: "PKR", taxMode: "exclusive" } });
  await recordStockMovement({ orgId: ORG, productId: String(beef), warehouseId: String(w), delta: 5, type: "RECEIPT", actorEmail: "t", unitCost: 2000 });
  itemId = String((await (await hcol()).insertOne({ orgId, kind: KINDS.item, name: "Classic burger", status: "draft", priceMinor: 80000, currency: "PKR", locationIds: [], modifiers: [], allergens: [], dietary: [], createdAt: now })).insertedId);
});
after(async () => {
  for (const n of ["orgs", "warehouses", "products", "stock_levels", "stock_movements", "sales_orders", "journal_entries", "ledger_accounts", "org_activity"]) await c.db.collection(n).deleteMany(n === "orgs" ? { _id: orgId } : { orgId });
  await (await hcol()).deleteMany({ orgId });
  await (await mongoClientPromise).close();
});

test("a linked dish's sales use its recipe ingredients per serving", { timeout: 120000 }, async () => {
  assert.equal((await MENU.saveRecipe({ orgId: ORG, membership: owner, actorEmail: owner.email, itemId, recipe: { yieldServings: 2, ingredients: [{ productId: String(beef), quantity: 300, unit: "g" }, { productId: String(bun), quantity: 2, unit: "unit" }] } })).error, undefined);
  assert.equal((await MENU.saveItem({ orgId: ORG, membership: chef, actorEmail: chef.email, itemId, posProductId: String(burger) })).status, 403, "only a manager links");
  assert.equal((await MENU.saveItem({ orgId: ORG, membership: owner, actorEmail: owner.email, itemId, posProductId: String(shirt) })).status, 409, "stock products can't be linked");
  const linked = await MENU.saveItem({ orgId: ORG, membership: owner, actorEmail: owner.email, itemId, posProductId: String(burger) });
  assert.equal(linked.item.posProductId, String(burger));
  assert.deepEqual((await c.products.findOne({ _id: burger })).recipeComponents.map((x) => x.quantity), [0.15, 1]);
  const r = await sell([{ productId: String(burger), quantity: 3 }]); assert.ok(!r.error, r.error);
  assert.ok(Math.abs((await lvl(beef)) - 4.55) < 1e-9, "3 x 0.15 kg of beef used");
  assert.equal(await lvl(bun), -3, "an empty ingredient never stops a dish being sold");
  const line = (await c.salesOrders.findOne({ _id: new ObjectId(r.sale.id) })).lines[0]; assert.ok(line.unitCost > 0, "food cost recorded from ingredients");
  await MENU.saveItem({ orgId: ORG, membership: owner, actorEmail: owner.email, itemId, posProductId: null });
  assert.equal((await c.products.findOne({ _id: burger })).recipeComponents, undefined, "unlinking clears the recipe from the till product");
  assert.ok(!(await sell([{ productId: String(burger), quantity: 1 }])).error); assert.ok(Math.abs((await lvl(beef)) - 4.55) < 1e-9, "no deduction once unlinked");
});

test("kitchen display: a till sale of a linked dish and a table QR order each make one ticket; staff move it through", { timeout: 120000 }, async () => {
  const K = await import("../src/lib/hospitality/kitchen.js");
  const hc = await hcol(); const now = new Date().toISOString();
  const locId = (await hc.insertOne({ orgId, kind: KINDS.location, name: "Main", currency: "PKR", warehouseId: w, deletedAt: null, createdAt: now })).insertedId;
  const tableId = (await hc.insertOne({ orgId, kind: KINDS.table, locationId: locId, label: "7", minParty: 1, maxParty: 4, deletedAt: null, createdAt: now })).insertedId;
  await hc.updateOne({ _id: new ObjectId(itemId) }, { $set: { status: "active", modifiers: [{ name: "Size", required: true, multiple: false, options: [{ name: "Regular", priceDeltaMinor: 0 }, { name: "Double", priceDeltaMinor: 30000 }] }] } });
  await MENU.saveItem({ orgId: ORG, membership: owner, actorEmail: owner.email, itemId, posProductId: String(burger) });
  await recordStockMovement({ orgId: ORG, productId: String(shirt), warehouseId: String(w), delta: 3, type: "RECEIPT", actorEmail: "t", unitCost: 100 });
  const sale = await sell([{ productId: String(burger), quantity: 2 }, { productId: String(shirt), quantity: 1 }]); assert.ok(!sale.error, sale.error);
  let list = await K.listTickets({ orgId: ORG, membership: chef, locationId: String(locId) });
  assert.equal(list.tickets.length, 1); assert.equal(list.tickets[0].saleNumber, sale.sale.saleNumber); assert.deepEqual(list.tickets[0].lines.map((l) => l.name), ["Burger"], "only linked dishes go to the kitchen");

  assert.equal((await K.tableOrderLink({ orgId: ORG, membership: chef, actorEmail: chef.email, locationId: String(locId), tableId: String(tableId), action: "on" })).status, 403, "managers set up QR links");
  const link = await K.tableOrderLink({ orgId: ORG, membership: owner, actorEmail: owner.email, locationId: String(locId), tableId: String(tableId), action: "on" });
  const token = link.url.split("/order/")[1]; assert.ok(token.length >= 20);
  const menu = await K.publicTableMenu(token); assert.equal(menu.table, "7"); assert.equal(menu.items.length, 1);
  assert.match((await K.publicTableOrder(token, { idempotencyKey: "a", lines: [{ itemId, quantity: 1 }] })).error, /Choose a size/);
  const order = { idempotencyKey: "k1", name: "Sara", lines: [{ itemId, quantity: 2, options: [{ group: "Size", option: "Double" }], priceMinor: 1 }] };
  const placed = await K.publicTableOrder(token, order); assert.equal(placed.totalMinor, 2 * 110000, "price from the menu, not the browser");
  assert.equal((await K.publicTableOrder(token, order)).repeated, true, "a resubmit is the same order");
  list = await K.listTickets({ orgId: ORG, membership: chef, locationId: String(locId) }); assert.equal(list.tickets.length, 2);
  const t = list.tickets.find((x) => x.table === "7");
  assert.equal((await K.moveTicket({ orgId: ORG, membership: chef, actorEmail: chef.email, id: t.id, to: "SERVED" })).status, 409, "no skipping steps");
  for (const to of ["PREPARING", "READY", "SERVED"]) assert.equal((await K.moveTicket({ orgId: ORG, membership: chef, actorEmail: chef.email, id: t.id, to })).ticket.status, to);
  assert.equal((await K.listTickets({ orgId: ORG, membership: { role: "member", email: "x@y.z" }, locationId: String(locId) })).status, 403);
  await K.tableOrderLink({ orgId: ORG, membership: owner, actorEmail: owner.email, locationId: String(locId), tableId: String(tableId), action: "off" });
  assert.equal((await K.publicTableMenu(token)).status, 404, "turned-off links stop working");
});

test("waitlist estimate: from this location's own history, as a range, and none without enough history", async () => {
  const { estimateWait } = await import("../src/lib/hospitality/reservations.js");
  const at = (h, m) => new Date(2026, 11, 5, h, m).toISOString();
  const hist = [10, 15, 20, 25, 30].map((w) => ({ partySize: 2, createdAt: at(19, 0), seatedAt: at(19, w) }));
  assert.equal(estimateWait({ partySize: 2, createdAt: at(19, 0) }, hist.slice(0, 4), { now: Date.parse(at(19, 0)) }), null, "fewer than 5: no estimate");
  const e = estimateWait({ partySize: 2, createdAt: at(19, 0) }, hist, { now: Date.parse(at(19, 5)) });
  assert.deepEqual([e.minutes, e.low, e.high, e.samples], [15, 10, 20, 5], "median 20 less 5 already waited");
  assert.equal(estimateWait({ partySize: 6, createdAt: at(19, 0) }, hist), null, "a different party size isn't comparable");
});

import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { newShop, addToCart, cartTotal, takePayment, runningLow, reorderPick, sendInvoice, today, money } from "../src/lib/demoTour.js";
import { codeFromName, departmentFor, warehouseFor } from "../src/lib/navigation/firstSetup.js";

test("tour: a sale takes stock, profit is sales minus cost, and an invoice counts only once sent", () => {
  for (const cur of ["USD", "PKR"]) {
    let s = addToCart(addToCart(newShop(cur), "beans"), "beans"); const p = s.products[0]; assert.equal(cartTotal(s), p.price * 2);
    s = takePayment(s); assert.equal(s.products[0].stock, 4); assert.deepEqual(s.cart, {}); assert.ok(runningLow(s).some((x) => x.id === "beans")); assert.equal(reorderPick(s).id, "beans");
    assert.equal(today(s).profit, (p.price - p.cost) * 2); assert.equal(today(s).owed, 0); assert.equal(today(sendInvoice(s)).owed, s.invoice.amount);
  }
  assert.equal(money(5500, "PKR"), "Rs 5,500"); assert.equal(money(2.5, "USD"), "$2.50");
});
test("tour: never sells more than there is, and an empty sale is not recorded", () => {
  let s = newShop(); for (let i = 0; i < 20; i++) s = addToCart(s, "beans"); assert.equal(s.cart.beans, 6);
  for (let i = 0; i < 20; i++) s = addToCart(s, "beans", -1); assert.deepEqual(s.cart, {}); assert.equal(takePayment(s).sales.length, 0);
  for (const id of ["mug", "filter"]) assert.ok(reorderPick(takePayment(addToCart(newShop(), id))).name); // whatever is sold, the next step has something to reorder
});
const server = (departments, warehouses = [], deny = false) => { const made = []; return { made, call: async (path, o) => {
  const list = path.includes("warehouses") ? warehouses : departments;
  if (o?.method === "POST") { if (deny) throw new Error("Not allowed."); const b = JSON.parse(o.body); list.push({ id: `n${list.length}`, name: b.name }); made.push(b.name); return {}; }
  return { departments, warehouses }; } }; };
test("first set-up: uses the chosen or only department, makes Main when there is none, asks when there are several", async () => {
  let s = server([{ id: "a" }]); assert.equal(await departmentFor({ orgId: "o", chosen: "x", call: s.call }), "x"); assert.equal(await departmentFor({ orgId: "o", call: s.call }), "a"); assert.deepEqual(s.made, []);
  s = server([]); const d = await departmentFor({ orgId: "o", call: s.call }); assert.equal(d, "n0"); await warehouseFor({ orgId: "o", departmentId: d, call: s.call }); assert.deepEqual(s.made, ["Main", "Main warehouse"]);
  s = server([{ id: "a" }, { id: "b" }], [{ id: "1" }, { id: "2" }]); await assert.rejects(departmentFor({ orgId: "o", call: s.call }), /Choose a department/); await assert.rejects(warehouseFor({ orgId: "o", departmentId: "a", call: s.call }), /Choose a location/);
  await assert.rejects(departmentFor({ orgId: "o", call: server([], [], true).call }), /Ask the owner or an admin/);
});
test("a product code is made from the name, in any language", () => {
  assert.match(codeFromName("Coffee beans 1 kg"), /^COFFEE-BEANS-1-[A-Z2-9]{4}$/); assert.match(codeFromName("Café crème"), /^CAFE-CREME-/); assert.match(codeFromName("چائے"), /^ITEM-/);
});
test("the New product form can set a price, and the full view's text floor is 12px", () => {
  assert.match(readFileSync(new URL("../src/components/business/InventoryView.js", import.meta.url), "utf8"), /unitPrice: price === "" \? undefined : Number\(price\)/);
  assert.match(readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8"), /\.bw:not\(\[data-simple\]\) :is\(\[class~="text-\[9px\]"\][^{]*\{ font-size: 12px/);
});

// test/switchover.test.mjs -- "Switch to Inaya": a synthetic shop moves from Shopify + QuickBooks + Zoho exports in one go.
// Files are recognised, a plan is checked without saving, one run creates everything in order (department, warehouse,
// suppliers, customers, products, opening stock), a second run adds nothing, and the assisted mode needs the owner's OK.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const F = await import("../src/lib/switchoverFormats.js");
const S = await import("../src/lib/switchover.js");
const { getOrgCollections } = await import("../src/lib/orgs.js");
const { ObjectId } = await import("mongodb"); const toId = (x) => { try { return new ObjectId(x); } catch { return x; } };
const clientPromise = (await import("../src/lib/mongodb.js")).default;

const RUN = randomBytes(3).toString("hex");
const owner = { role: "owner", email: `switch-${RUN}@example.com` }; const staff = { role: "member", email: `staff-${RUN}@example.com` };
let orgId; let oid;

const shopify = { name: "products_export.csv", headers: ["Handle", "Title", "Body (HTML)", "Option1 Name", "Option1 Value", "Variant SKU", "Variant Inventory Qty", "Variant Price", "Variant Barcode"], rows: [
  ["mug", "Blue Mug", "<p>Nice <b>mug</b></p>", "Size", "Small", `MUG-S-${RUN}`, "10", "12.50", ""],
  ["mug", "", "", "Size", "Large", `MUG-L-${RUN}`, "4", "14.00", ""],
  ["tee", "Tee", "", "Title", "Default Title", `TEE-${RUN}`, "0", "20", ""],
] };
const shopifyCustomers = { name: "customers_export.csv", headers: ["First Name", "Last Name", "Email", "Accepts Email Marketing", "Default Address Company", "Phone", "Note"], rows: [
  ["Ada", "Lovelace", `ada-${RUN}@example.com`, "yes", "Engines Ltd", "+1 555 0100", ""], ["Alan", "Turing", `alan-${RUN}@example.com`, "no", "", "", "VIP"],
] };
const qbVendors = { name: "Vendors.xlsx", headers: ["Vendor", "Company name", "Phone", "Email", "Open balance"], rows: [["Paper Co", "Paper Co", "+92 300 0000000", `paper-${RUN}@example.com`, "0"]] };
const zoho = { name: "Contacts.csv", headers: ["Display Name", "Contact Type", "EmailID", "Phone"], rows: [["Grace Hopper", "customer", `grace-${RUN}@example.com`, ""], ["Ink Supplies", "vendor", `ink-${RUN}@example.com`, ""]] };
const junk = { name: "notes.csv", headers: ["Foo", "Bar"], rows: [["1", "2"]] };

before(async () => {
  const c = await getOrgCollections();
  oid = (await c.orgs.insertOne({ name: `Switch Co ${RUN}`, ownerEmail: owner.email, plan: "starter", createdAt: new Date().toISOString() })).insertedId; orgId = String(oid);
});
after(async () => {
  const c = await getOrgCollections();
  await c.orgs.deleteOne({ _id: oid });
  for (const k of ["departments", "warehouses", "products", "crmContacts", "suppliers", "migrationRuns", "stockMovements", "inventoryLevels"]) await c[k]?.deleteMany({ orgId: oid }).catch(() => {});
  await (await clientPromise).close().catch(() => {});
});

test("files are recognised and converted (pure)", () => {
  assert.equal(F.recognizeFile(shopify).profile.id, "shopify_products");
  assert.equal(F.recognizeFile(shopifyCustomers).profile.id, "shopify_customers");
  assert.equal(F.recognizeFile(qbVendors).profile.id, "quickbooks_vendors");
  assert.equal(F.recognizeFile(zoho).profile.id, "zoho_contacts");
  assert.equal(F.recognizeFile({ name: "customers.csv", headers: ["Name", "Email"] }).generic, "customer");
  const p = F.convertFile(shopify);
  assert.deepEqual(p.records.product.map((r) => r.name), ["Blue Mug - Small", "Blue Mug - Large", "Tee"], "title carried to variant rows; Default Title dropped");
  assert.equal(p.records.product[0].description, "Nice mug", "HTML removed");
  assert.equal(p.records.stock.length, 2, "zero stock rows skipped");
  const z = F.convertFile(zoho);
  assert.equal(z.records.customer.length, 1); assert.equal(z.records.supplier.length, 1);
  assert.ok(F.convertFile(junk).unknown);
  const custom = { name: "export_2024.csv", headers: ["Customer full name", "E-mail", "Mobile no"], rows: [["Ann Lee", "ann@example.test", "555-0100"]] };
  assert.ok(F.convertFile(custom).unknown, "a customised export is not guessed");
  const chosen = F.convertFile({ ...custom, as: "customer" });
  assert.equal(chosen.system, "Chosen by you"); assert.deepEqual([chosen.records.customer[0].name, chosen.records.customer[0].email, chosen.records.customer[0].phone], ["Ann Lee", "ann@example.test", "555-0100"]);
});

test("big moves split into parts; invoices come after their customers (pure)", () => {
  // Open invoices/bills from QuickBooks carry a Customer/Vendor column: invoice columns win over the contact export.
  assert.equal(F.recognizeFile({ name: "open-invoices.csv", headers: ["Customer", "Invoice number", "Invoice date", "Due date", "Amount due"] }).generic, "open_invoice");
  assert.equal(F.recognizeFile({ name: "bills.csv", headers: ["Vendor", "Bill number", "Due date", "Amount due"] }).generic, "open_bill");
  assert.equal(F.recognizeFile({ name: "c.csv", headers: ["Customer", "Open balance", "Billing address"] }).profile.id, "quickbooks_customers");
  const recs = (n, k) => Array.from({ length: n }, (_, i) => ({ [k]: `x${i}` }));
  const conv = [{ name: "c.csv", records: { customer: recs(25000, "name") } }, { name: "p.csv", records: { product: recs(40000, "sku") } }, { name: "i.csv", records: { open_invoice: recs(10, "customer") } }];
  const parts = F.splitForSwitch(conv);
  const sizes = parts.map((p) => p.reduce((n, f) => n + Object.values(f.records)[0].length, 0));
  assert.ok(sizes.every((n) => n <= 30000), JSON.stringify(sizes)); assert.equal(sizes.reduce((a, b) => a + b, 0), 65010);
  const firstInv = parts.findIndex((p) => p.some((f) => f.records.open_invoice)); const lastCust = parts.findLastIndex((p) => p.some((f) => f.records.customer));
  assert.ok(firstInv > lastCust, "invoices in a later part than customers");
  assert.equal(F.splitForSwitch([{ name: "a", records: { customer: recs(3, "name") } }]).length, 1, "small moves stay one part");
  assert.equal(F.splitForSwitch(Array.from({ length: 70 }, (_, i) => ({ name: `f${i}`, records: { customer: recs(1, "name") } }))).length, 3, "at most 30 files a part");
});

test("plan: checks without saving; staff refused; unknown file reported", async () => {
  const conv = [shopify, shopifyCustomers, qbVendors, zoho, junk].map(F.convertFile);
  assert.equal((await S.planSwitch({ orgId, membership: staff, actorEmail: staff.email, converted: conv })).status, 403);
  const r = await S.planSwitch({ orgId, membership: owner, actorEmail: owner.email, converted: conv, source: "Shopify + QuickBooks" });
  assert.ok(!r.error, r.error);
  assert.deepEqual(r.plan.steps.map((s) => `${s.type}:${s.rows}`), ["supplier:2", "customer:3", "product:3", "stock:2"]);
  assert.deepEqual(r.plan.setup, ["a department called Main", "a warehouse called Main warehouse"]);
  assert.ok(r.plan.files.find((f) => f.name === "notes.csv").unknown);
  const c = await getOrgCollections();
  assert.equal(await c.products.countDocuments({ orgId: oid }), 0, "planning saves no records");
  assert.equal(await c.departments.countDocuments({ orgId: oid }), 0);
  globalThis.planId = r.plan.id;
});

test("run: everything created in order; running again adds nothing", async () => {
  const r = await S.runSwitch({ orgId, membership: owner, actorEmail: owner.email, planId: globalThis.planId });
  assert.ok(!r.error, r.error);
  assert.equal(r.plan.status, "COMPLETED", JSON.stringify(r.plan.results));
  const by = Object.fromEntries(r.plan.results.map((x) => [x.type, x.created]));
  assert.deepEqual(by, { supplier: 2, customer: 3, product: 3, stock: 2 });
  const c = await getOrgCollections();
  assert.equal(await c.products.countDocuments({ orgId: oid }), 3);
  assert.equal(await c.warehouses.countDocuments({ orgId: oid }), 1);
  // a new plan from the same files: everything is a duplicate, nothing added
  const conv = [shopify, shopifyCustomers, qbVendors, zoho].map(F.convertFile);
  const p2 = await S.planSwitch({ orgId, membership: owner, actorEmail: owner.email, converted: conv });
  const r2 = await S.runSwitch({ orgId, membership: owner, actorEmail: owner.email, planId: p2.plan.id });
  assert.equal(r2.plan.results.reduce((n, x) => n + x.created, 0), 0, "nothing added, stock included");
  const st2 = r2.plan.results.find((x) => x.type === "stock"); assert.equal(st2.duplicates, 2, "stock for products already in Inaya is left out, not added again");
  assert.match(p2.plan.steps.find((x) => x.type === "stock").note || "", /already in Inaya, so their stock is not changed/);
  assert.equal(await c.products.countDocuments({ orgId: oid }), 3);
  assert.equal(await c.crmContacts.countDocuments({ orgId: oid }), 3);
  const again = await S.runSwitch({ orgId, membership: owner, actorEmail: owner.email, planId: globalThis.planId });
  assert.equal(again.alreadyDone, true);
});

test("two departments: the page lists them and the chosen one is used", async () => {
  const c = await getOrgCollections();
  const before = await c.departments.countDocuments({ orgId: oid });
  const added = (await c.departments.insertMany([{ orgId: oid, name: "Shop", createdAt: new Date().toISOString() }, { orgId: oid, name: "Cafe", createdAt: new Date().toISOString() }])).insertedIds;
  const second = added[0];
  const list = await S.listSwitches({ orgId, membership: owner, actorEmail: owner.email });
  assert.equal(list.departments.length, before + 2);
  assert.ok(list.departments.some((d) => d.name === "Shop" && d.id === String(second)));
  const conv = [shopify].map(F.convertFile);
  const none = await S.planSwitch({ orgId, membership: owner, actorEmail: owner.email, converted: conv });
  assert.match(none.error || "", /Choose which department/);
  const ok = await S.planSwitch({ orgId, membership: owner, actorEmail: owner.email, converted: conv, departmentId: String(second) });
  assert.ok(!ok.error, ok.error);
  await c.departments.deleteMany({ _id: { $in: Object.values(added) } });
  const saved = await c.migrationRuns.findOne({ _id: toId(ok.plan.id) });
  assert.equal(String(saved.departmentId), String(second));
});

test("assisted: Inaya needs the owner's OK, which can be withdrawn", async () => {
  const conv = [F.convertFile({ name: "suppliers.csv", headers: ["Supplier", "Email"], rows: [[`Late Supplier ${RUN}`, ""]] })];
  const denied = await S.planSwitch({ orgId, actorEmail: "Inaya admin (Inaya success manager)", converted: conv, assisted: true });
  assert.equal(denied.status, 403);
  assert.equal((await S.setAssistGrant({ orgId, membership: staff, actorEmail: staff.email, allow: true })).status, 403);
  await S.setAssistGrant({ orgId, membership: owner, actorEmail: owner.email, allow: true });
  assert.equal((await S.getAssistGrant({ orgId })).active, true);
  const p = await S.planSwitch({ orgId, actorEmail: "Inaya admin (Inaya success manager)", converted: conv, assisted: true });
  assert.ok(!p.error, p.error);
  const r = await S.runSwitch({ orgId, actorEmail: "Inaya admin (Inaya success manager)", planId: p.plan.id, assisted: true });
  assert.equal(r.plan.results[0].created, 1);
  await S.setAssistGrant({ orgId, membership: owner, actorEmail: owner.email, allow: false });
  assert.equal((await S.planSwitch({ orgId, actorEmail: "x", converted: conv, assisted: true })).status, 403);
});

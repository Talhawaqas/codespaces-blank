// test/demo-company.test.mjs -- launch gap 7.1: the demo company is built from fictional data through Switch to Inaya,
// uses only reserved test addresses, resets to the same baseline, and can only ever delete itself.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const D = await import("../src/lib/demoCompany.js");
const db = async () => (await connectToDatabase()).db;
after(async () => { await D.removeDemo({ actor: "test" }); await (await db()).collection("billing_requests").deleteMany({ kind: "admin_demo", by: "test" }); await (await mongoClientPromise).close(); });

test("demo data is fictional: every email on a reserved .test domain, every phone in the 555 range", () => {
  const files = D.demoRecords(); const json = JSON.stringify(files);
  const emails = json.match(/[\w.+-]+@[\w.-]+/g) || []; assert.ok(emails.length >= 15);
  for (const e of emails) assert.match(e, /\.test$/, e);
  for (const p of json.match(/\+1 \d{3} \d{4}/g) || []) assert.match(p, /^\+1 555 /);
});

test("each presenter gets their own copy; reset is in place and only touches that copy", async () => {
  await D.removeDemo({ actor: "test" });
  const r = await D.buildDemo({ presenters: "presenter-a@example.test, presenter-b@example.test", actor: "test" });
  assert.equal(r.ok, true, r.error); assert.equal(r.built.length, 2); assert.equal(r.built[0].status, "COMPLETED");
  const st = await D.demoStatus(); assert.equal(st.exists, true); assert.equal(st.copies.length, 2);
  for (const c of st.copies) assert.equal(c.productCount, D.DEMO_COUNTS.products);
  const d = await db();
  const a = st.copies.find((c) => c.presenter === "presenter-a@example.test"); const b = st.copies.find((c) => c.presenter === "presenter-b@example.test");
  const oa = (await import("../src/lib/orgs.js")).toObjectId(a.orgId); const ob = (await import("../src/lib/orgs.js")).toObjectId(b.orgId);
  assert.equal(await d.collection("suppliers").countDocuments({ orgId: oa }), D.DEMO_COUNTS.suppliers);
  assert.equal(await d.collection("org_members").countDocuments({ orgId: oa, role: "admin" }), 1, "only its own presenter");
  assert.equal(await d.collection("org_members").countDocuments({ orgId: oa, email: "presenter-b@example.test" }), 0, "B is not in A's copy");
  const org = await d.collection("orgs").findOne({ _id: oa });
  assert.equal(org.features?.FEATURE_COMMERCE, true); assert.match(org.ownerEmail, /@inaya-demo\.test$/); assert.match(org.name, /presenter-a/);
  const { getSettings } = await import("../src/lib/commerce/store.js");
  const cs = await getSettings(a.orgId); assert.equal(cs.currency, "USD"); assert.equal(cs.timezone, "America/New_York");
  // Billing details are filled, so a sent invoice passes the e-invoice check.
  const { partiesFrom, validateForPeppol } = await import("../src/lib/einvoice/ubl.js"); const ds = await d.collection("documentAutomationSettings").findOne({ orgId: oa });
  const sent = await d.collection("invoices").find({ orgId: oa, status: { $in: ["SENT", "OVERDUE", "PAID"] } }).toArray(); assert.ok(sent.length > 0);
  for (const inv of sent) { const contact = await d.collection("crm_contacts").findOne({ _id: inv.contactId }); assert.deepEqual(validateForPeppol(inv, partiesFrom({ org, billingProfile: ds?.billingProfile, contact: contact || {} })), [], `${inv.invoiceNumber} ${contact?.name}`); }
  // Adding the same presenter again builds nothing new.
  const again = await D.buildDemo({ presenters: "presenter-a@example.test", actor: "test" });
  assert.equal(again.built.length, 0); assert.deepEqual(again.existing, ["presenter-a@example.test"]);
  // A changes things during a demo; B does too.
  await d.collection("products").deleteMany({ orgId: oa, sku: { $in: ["MLK-1L", "EGG-12"] } });
  await d.collection("products").insertOne({ orgId: oa, sku: "JUNK", name: "Added in A's demo" });
  await d.collection("products").insertOne({ orgId: ob, sku: "BJUNK", name: "Added in B's demo" });
  // A resets their own copy; the company id stays, so A stays on it.
  const rr = await D.presenterReset({ orgId: a.orgId, email: "presenter-a@example.test" });
  assert.equal(rr.ok, true, rr.error); assert.ok(rr.removedRecords > 0); assert.equal(rr.orgId, a.orgId);
  assert.equal(await d.collection("products").countDocuments({ orgId: oa }), D.DEMO_COUNTS.products);
  assert.equal(await d.collection("products").countDocuments({ orgId: oa, sku: "JUNK" }), 0);
  assert.equal(await d.collection("org_members").countDocuments({ orgId: oa, email: "presenter-a@example.test" }), 1, "presenter kept");
  assert.equal(await d.collection("products").countDocuments({ orgId: ob, sku: "BJUNK" }), 1, "B's copy untouched");
  // Nobody else may reset A's copy.
  assert.equal((await D.presenterReset({ orgId: a.orgId, email: "presenter-b@example.test" })).status, 403);
  assert.equal((await D.presenterReset({ orgId: a.orgId, email: org.ownerEmail })).status, 403);
  // Reset all (admin) restores B too.
  const all = await D.resetAll({ actor: "test" }); assert.equal(all.ok, true); assert.equal(all.copies, 2);
  assert.equal(await d.collection("products").countDocuments({ orgId: ob, sku: "BJUNK" }), 0);
  assert.equal((await D.buildDemo({ presenters: "not-an-email", actor: "test" })).status, 400);
  // Remove one copy only.
  const rm = await D.removeDemo({ orgId: b.orgId, actor: "test" }); assert.equal(rm.copies, 1);
  assert.equal((await D.listDemos()).length, 1); assert.equal(await d.collection("products").countDocuments({ orgId: ob }), 0);
});

test("a presenter reset is refused on a real company, even if a member is flagged", async () => {
  const d = await db(); const { toObjectId } = await import("../src/lib/orgs.js");
  const real = (await d.collection("orgs").insertOne({ name: "Real Co", ownerEmail: "owner@realco.com", isDemo: true, createdAt: new Date().toISOString() })).insertedId;
  await d.collection("org_members").insertOne({ orgId: real, email: "presenter-a@example.test", role: "admin", status: "active", demoPresenter: true });
  await d.collection("products").insertOne({ orgId: real, sku: "REAL", name: "Real product" });
  try {
    assert.equal((await D.presenterReset({ orgId: String(real), email: "presenter-a@example.test" })).status, 403);
    assert.equal((await D.resetDemo({ orgId: String(real), actor: "test" })).status, 404);
    await D.removeDemo({ actor: "test" });
    assert.equal(await d.collection("orgs").countDocuments({ _id: real }), 1, "a company with a real owner is never touched");
    assert.equal(await d.collection("products").countDocuments({ orgId: real }), 1);
    assert.equal((await D.demoStatus()).exists, false);
  } finally { await d.collection("orgs").deleteOne({ _id: real }); await d.collection("org_members").deleteMany({ orgId: real }); await d.collection("products").deleteMany({ orgId: real }); void toObjectId; }
});

test("production never mails reserved demo/test addresses; real addresses are unaffected", async () => {
  const E = await import("../src/lib/email.js");
  for (const e of ["a@customer.test", "x@crescent-demo.test", "a@example.com", "Bob <b@foo.test>"]) assert.equal(E.isReservedAddress(e), true, e);
  for (const e of ["a@gmail.com", "a@test.com", "a@contest", "a@inayanetwork.com"]) assert.equal(E.isReservedAddress(e), false, e);
  const keep = { env: process.env.VERCEL_ENV, key: process.env.RESEND_API_KEY, fetch: globalThis.fetch }; let calls = 0;
  process.env.VERCEL_ENV = "production"; process.env.RESEND_API_KEY = "re_test_placeholder"; globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ id: "m1" }), { status: 200 }); };
  try {
    assert.deepEqual(await E.sendEmail({ to: "amira.haddad@customer.test", subject: "Invoice", text: "x" }), { sent: false, reason: "reserved_test_address" });
    assert.equal(calls, 0);
    await E.sendEmail({ to: ["amira.haddad@customer.test", "owner@realco.com"], subject: "Invoice", text: "x" }); assert.equal(calls, 1, "a real recipient still gets it");
  } finally { process.env.VERCEL_ENV = keep.env ?? ""; if (keep.env === undefined) delete process.env.VERCEL_ENV; if (keep.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = keep.key; globalThis.fetch = keep.fetch; }
});

test("the practice records: every group loads, stock and books agree, and a reset gives the same numbers again", async () => {
  const { getOrgCollections, toObjectId } = await import("../src/lib/orgs.js"); const { PRACTICE, seedPractice } = await import("../src/lib/demoPractice.js"); const L = await import("../src/lib/ledger.js");
  await D.buildDemo({ presenters: "presenter-c@example.test", actor: "test" }); const copy = (await D.listDemos()).find((x) => x.presenter === "presenter-c@example.test"); const o = toObjectId(copy.orgId); const c = await getOrgCollections(); const d = await db();
  const look = async () => {
    const levels = await c.stockLevels.find({ orgId: o }).toArray(); for (const l of levels) { const moved = (await c.stockMovements.find({ orgId: o, productId: l.productId, warehouseId: l.warehouseId }).toArray()).reduce((n, m) => n + m.delta, 0); assert.equal(moved, l.quantity, "stock on the shelf = everything that moved"); assert.ok(l.quantity >= 0); }
    const tb = await L.trialBalance(copy.orgId, {}); const sum = (k) => Math.round(tb.rows.reduce((n, r) => n + r[k], 0) * 100); assert.equal(sum("debit"), sum("credit"), "the books balance"); assert.ok(sum("debit") > 0);
    const kinds = Object.fromEntries((await d.collection("calendar_records").aggregate([{ $match: { orgId: o } }, { $group: { _id: "$kind", n: { $sum: 1 } } }]).toArray()).map((k) => [k._id, k.n]));
    for (const [k, n] of Object.entries({ x_budget: 2, x_vehicle: 1, x_equipment: 1, x_asset: 1, x_workcentre: 1, x_routing: 1, x_plan: 1, x_job: 1, x_candidate: 2, x_svc: 1, x_contract: 1, p_profile: 4, c_register: 1 })) assert.equal(kinds[k], n, k);
    const sales = await c.salesOrders.find({ orgId: o, channel: "POS" }).toArray(); assert.ok(sales.length >= 90); const boxItem = await c.products.findOne({ orgId: o, sku: PRACTICE.box.sku }); assert.ok(boxItem);
    const kitchen = await c.warehouses.findOne({ orgId: o, departmentId: boxItem.departmentId }); for (const [sku, need] of PRACTICE.box.parts) { const part = await c.products.findOne({ orgId: o, sku }); const level = await c.stockLevels.findOne({ productId: part._id, warehouseId: kitchen._id }); assert.ok(level?.quantity >= need * 5, `${sku} is kept where the box is made`); } assert.equal(await c.purchaseOrders.countDocuments({ orgId: o, status: "ORDERED", "items.sku": "WTR-6P" }), 1);
    for (const e of JSON.stringify([await c.crmContacts.find({ orgId: o }).toArray(), await d.collection("calendar_records").find({ orgId: o, kind: "x_candidate" }).toArray()]).match(/[\w.+-]+@[\w.-]+/g) || []) assert.match(e, /\.test$/, e);
    return { sales: sales.reduce((n, s) => n + s.totals.totalMinor, 0), books: sum("debit") };
  };
  const first = await look(); const r = await D.presenterReset({ orgId: copy.orgId, email: "presenter-c@example.test" }); assert.equal(r.ok, true, r.error); assert.ok(!r.missing?.length, JSON.stringify(r.missing)); assert.deepEqual(await look(), first);
  // a company that isn't a demo never gets practice records
  const real = { _id: toObjectId("6a0000000000000000000abc"), name: "Not a demo", ownerEmail: "real@example.test" }; await c.orgs.insertOne(real); assert.deepEqual(await seedPractice({ orgId: String(real._id), ownerEmail: real.ownerEmail }), { missing: ["the practice records"] }); assert.equal(await c.salesOrders.countDocuments({ orgId: real._id }), 0); await c.orgs.deleteOne({ _id: real._id });
});

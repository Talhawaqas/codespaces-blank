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

test("build, refuse a second build, reset back to the same baseline, keep presenters", async () => {
  await D.removeDemo({ actor: "test" });
  const r = await D.buildDemo({ presenters: "presenter-a@example.test, presenter-b@example.test", actor: "test" });
  assert.equal(r.ok, true, r.error); assert.equal(r.status, "COMPLETED");
  const st = await D.demoStatus(); assert.equal(st.exists, true); assert.equal(st.productCount, D.DEMO_COUNTS.products);
  assert.deepEqual(st.presenters.sort(), ["presenter-a@example.test", "presenter-b@example.test"]);
  const d = await db(); const oid = (await d.collection("orgs").findOne({ isDemo: true }))._id;
  assert.equal(await d.collection("suppliers").countDocuments({ orgId: oid }), D.DEMO_COUNTS.suppliers);
  assert.equal(await d.collection("org_members").countDocuments({ orgId: oid, role: "admin" }), 2);
  const org = await d.collection("orgs").findOne({ _id: oid });
  assert.equal(org.features?.FEATURE_COMMERCE, true, "the demo shop has Point of Sale switched on");
  const { getSettings } = await import("../src/lib/commerce/store.js");
  const cs = await getSettings(String(oid)); assert.equal(cs.currency, "USD"); assert.equal(cs.timezone, "America/New_York");
  assert.equal((await D.buildDemo({ actor: "test" })).status, 409, "no second demo");
  // A presenter changes things during a demo; reset restores the baseline.
  await d.collection("products").deleteMany({ orgId: oid, sku: { $in: ["MLK-1L", "EGG-12"] } });
  await d.collection("products").insertOne({ orgId: oid, sku: "JUNK", name: "Added in a demo" });
  const again = await D.buildDemo({ reset: true, actor: "test" });
  assert.equal(again.ok, true, again.error); assert.equal(again.reset, true); assert.ok(again.removedRecords > 0);
  const st2 = await D.demoStatus(); assert.equal(st2.productCount, D.DEMO_COUNTS.products); assert.equal(st2.presenters.length, 2, "presenters kept");
  assert.equal(await d.collection("products").countDocuments({ orgId: oid }), 0, "the old company's records are gone");
  assert.equal(await d.collection("orgs").countDocuments({ isDemo: true }), 1);
  assert.equal((await D.buildDemo({ presenters: "not-an-email", reset: true, actor: "test" })).status, 400);
});

test("only the demo company can be deleted by it", async () => {
  const d = await db();
  const real = (await d.collection("orgs").insertOne({ name: "Real Co", ownerEmail: "owner@realco.com", isDemo: true, createdAt: new Date().toISOString() })).insertedId;
  try {
    await D.removeDemo({ actor: "test" }); // removes the genuine demo (test-domain owner)
    assert.equal(await d.collection("orgs").countDocuments({ _id: real }), 1, "a company with a real owner is never touched, even if flagged");
    assert.equal((await D.demoStatus()).exists, false);
  } finally { await d.collection("orgs").deleteOne({ _id: real }); }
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

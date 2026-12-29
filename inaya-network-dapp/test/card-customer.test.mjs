// test/card-customer.test.mjs -- card customers (no wallet): the cookie cannot be faked, and a genuine one can upload.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server.js";
import { connectToDatabase } from "../src/lib/mongodb.js";

process.env.STRIPE_SECRET_KEY ||= "sk_test_card_customer"; process.env.TURNSTILE_SECRET_KEY = "test-secret";
const C = await import("../src/lib/cardCustomer.js");
const route = (p) => import(`../src/app/api/${p}/route.js`);
const EMAIL = `card-${randomUUID()}@example.com`;
const db = async () => (await connectToDatabase()).db;
after(async () => { const d = await db(); await d.collection("payg_assets").deleteMany({ email: EMAIL }); await d.collection("user_subscriptions").deleteMany({ walletAddress: `card:${EMAIL}` }); });
const req = (path, cookie, body) => new NextRequest(`http://x/api/${path}`, { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), headers: cookie ? { cookie: `${C.CARD_COOKIE}=${encodeURIComponent(cookie)}` } : {} });
const shard = { encryptedShard: "abc", filename: "a.pdf", elementTag: "Alpha", walletAddress: "" };

test("only a cookie this server signed names a customer", () => {
  const good = C.signCardCustomer(EMAIL.toUpperCase());
  assert.equal(C.cardCustomerEmail(req("x", good)), EMAIL);
  const [, at, sig] = good.split("|");
  for (const bad of [null, EMAIL, `${EMAIL}|${at}`, `${EMAIL}|${at}|`, `victim@example.com|${at}|${sig}`, `${EMAIL}|${Number(at) + 1}|${sig}`, `${EMAIL}|${at}|${sig.slice(0, -1)}`]) assert.equal(C.cardCustomerEmail(req("x", bad)), null, String(bad));
  assert.equal(C.cardCustomerEmail(req("x", good), Date.now() + 366 * 864e5), null, "over a year old");
});

test("a faked cookie opens none of the card routes; the real one does", async () => {
  const d = await db();
  await d.collection("payg_assets").insertOne({ email: EMAIL, filename: "secret.pdf", fileHash: "0xabc", sizeBytes: 5, stripeSessionId: randomUUID(), uploadedAt: 1 });
  const good = C.signCardCustomer(EMAIL);
  assert.equal((await (await route("payg-assets")).GET(req("payg-assets", EMAIL))).status, 401);
  assert.equal((await (await route("corporate-plan-status")).GET(req("corporate-plan-status", EMAIL))).status, 401);
  assert.equal((await (await route("egress-unlock-status")).GET(req("egress-unlock-status?fileHash=0xabc", EMAIL))).status, 401);
  assert.equal((await (await route("egress-unlock-status")).POST(req("egress-unlock-status", EMAIL, { fileHash: "0xabc" }))).status, 401);
  assert.deepEqual(await (await (await route("whoami")).GET(req("whoami", EMAIL))).json(), { email: null });
  assert.deepEqual(await (await (await route("whoami")).GET(req("whoami", good))).json(), { email: EMAIL });
  const mine = await (await (await route("payg-assets")).GET(req("payg-assets", good))).json();
  assert.deepEqual(mine.assets.map((a) => a.filename), ["secret.pdf"]);
});

test("a card customer uploads without a wallet, a faked one cannot, and the 100 MB limit holds", async () => {
  const { POST } = await route("upload");
  assert.equal((await POST(req("upload", EMAIL, shard))).status, 401);
  const good = C.signCardCustomer(EMAIL);
  const ok = await POST(req("upload", good, shard)); const data = await ok.json();
  assert.equal(ok.status, 200, data.error); assert.ok(data.IpfsHash);
  const d = await db(); const row = await d.collection("user_subscriptions").findOne({ walletAddress: `card:${EMAIL}` });
  assert.deepEqual([row.apiRequestsCount, row.bytesUsed], [1, 3]);
  await d.collection("user_subscriptions").updateOne({ _id: row._id }, { $set: { bytesUsed: 100 * 1024 * 1024 } });
  const full = await POST(req("upload", good, shard));
  assert.equal(full.status, 429); assert.match((await full.json()).error, /^You have used your 100 MB/);
});

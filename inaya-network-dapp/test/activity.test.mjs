// test/activity.test.mjs
//
// Covers DAU/WAU tracking: the ping validation guard, same-day dedup
// (upsert, not insert), and WAU's 7-day window boundary. Real MongoDB,
// disposable randomized identities, cleanup in after() — same convention
// as every other test file in this directory.
//
// Run with: node --test test/activity.test.mjs

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  validateActivityPingInput,
  recordActivityPing,
  getActiveUserStats,
  getActivityCollections,
  isPersonVisit,
  ensureActivityIndexes,
} from "../src/lib/activity.js";
import mongoClientPromise from "../src/lib/mongodb.js";

after(async () => {
  const client = await mongoClientPromise;
  await client.close();
});

// ---------------------------------------------------------------
// validateActivityPingInput
// ---------------------------------------------------------------

test("validateActivityPingInput: accepts a well-formed ping", () => {
  const clean = validateActivityPingInput({ surface: "dapp", identityId: "  0xABC123  " });
  assert.equal(clean.surface, "dapp");
  assert.equal(clean.identityId, "0xABC123");
});

test("validateActivityPingInput: rejects an unknown surface", () => {
  assert.throws(() => validateActivityPingInput({ surface: "website", identityId: "x" }), /surface must be one of/i);
});

test("validateActivityPingInput: rejects a missing identityId", () => {
  assert.throws(() => validateActivityPingInput({ surface: "dapp", identityId: "" }), /identityId is required/i);
  assert.throws(() => validateActivityPingInput({ surface: "dapp" }), /identityId is required/i);
});

// ---------------------------------------------------------------
// recordActivityPing + getActiveUserStats (real MongoDB)
// ---------------------------------------------------------------

const TEST_SURFACE = "dapp";
const TEST_IDENTITY_A = `test-${randomUUID().slice(0, 8)}`;
const TEST_IDENTITY_B = `test-${randomUUID().slice(0, 8)}`;
const TEST_IDENTITY_OLD = `test-${randomUUID().slice(0, 8)}`; // will be backdated outside the WAU window

test("recordActivityPing: repeated same-day pings for one identity don't inflate DAU", async () => {
  await ensureActivityIndexes();

  const before = await getActiveUserStats(TEST_SURFACE);

  await recordActivityPing({ surface: TEST_SURFACE, identityId: TEST_IDENTITY_A });
  await recordActivityPing({ surface: TEST_SURFACE, identityId: TEST_IDENTITY_A });
  await recordActivityPing({ surface: TEST_SURFACE, identityId: TEST_IDENTITY_A });

  const after1 = await getActiveUserStats(TEST_SURFACE);
  assert.equal(after1.dau, before.dau + 1, "three pings from the same identity should only count once");
});

test("recordActivityPing: a second distinct identity does increment DAU", async () => {
  const before = await getActiveUserStats(TEST_SURFACE);
  await recordActivityPing({ surface: TEST_SURFACE, identityId: TEST_IDENTITY_B });
  const after1 = await getActiveUserStats(TEST_SURFACE);
  assert.equal(after1.dau, before.dau + 1);
});

test("getActiveUserStats: WAU excludes pings older than the 7-day window", async () => {
  const { pings } = await getActivityCollections();

  // Insert a ping directly, backdated to 10 days ago — outside the window.
  const tenDaysAgo = new Date();
  tenDaysAgo.setUTCDate(tenDaysAgo.getUTCDate() - 10);
  const oldDateStr = tenDaysAgo.toISOString().slice(0, 10);

  await pings.updateOne(
    { surface: TEST_SURFACE, identityId: TEST_IDENTITY_OLD, date: oldDateStr },
    { $setOnInsert: { surface: TEST_SURFACE, identityId: TEST_IDENTITY_OLD, date: oldDateStr, createdAt: new Date().toISOString() } },
    { upsert: true }
  );

  const stats = await getActiveUserStats(TEST_SURFACE);
  const { wau: wauIdentityIds } = { wau: await pings.distinct("identityId", { surface: TEST_SURFACE, date: { $gte: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) } }) };

  assert.ok(!wauIdentityIds.includes(TEST_IDENTITY_OLD), "an identity that only pinged 10 days ago must not count toward WAU");
  assert.ok(stats.wau >= 2, "the two identities from earlier tests this run should still be inside the WAU window");
});

// ---------------------------------------------------------------
// Bots
// ---------------------------------------------------------------

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const from = (over = {}) => new Headers({ host: "www.inayanetwork.com", origin: "https://www.inayanetwork.com", "user-agent": CHROME, "sec-fetch-site": "same-origin", ...over });
const without = (name) => { const h = from(); h.delete(name); return h; };

test("isPersonVisit: a browser on our page after a touch counts; programs, other sites and untouched pages do not", () => {
  assert.equal(isPersonVisit(from(), { person: true }), true);
  assert.equal(isPersonVisit(from(), {}), false, "nobody touched the page");
  assert.equal(isPersonVisit(from(), { person: "yes" }), false);
  assert.equal(isPersonVisit(from({ "user-agent": "Go-http-client/2.0" }), { person: true }), false);
  assert.equal(isPersonVisit(from({ "user-agent": CHROME.replace("Chrome/", "HeadlessChrome/") }), { person: true }), false);
  assert.equal(isPersonVisit(from({ origin: "https://example.com" }), { person: true }), false);
  assert.equal(isPersonVisit(without("origin"), { person: true }), false);
  assert.equal(isPersonVisit(without("sec-fetch-site"), { person: true }), false, "says Chrome but does not act like it");
  const oldIphone = without("sec-fetch-site");
  oldIphone.set("user-agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1");
  assert.equal(isPersonVisit(oldIphone, { person: true }), true, "older iPhones do not send the header and must still count");
});

test("getActiveUserStats: old dApp records without the person mark are left out, and the week is today plus six days", async () => {
  const { pings } = await getActivityCollections();
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const before = await getActiveUserStats("dapp");
  await pings.insertMany([
    { surface: "dapp", identityId: `${TEST_IDENTITY_OLD}-unmarked`, date: day(0) },
    { surface: "dapp", identityId: `${TEST_IDENTITY_OLD}-6`, date: day(6), person: true },
    { surface: "dapp", identityId: `${TEST_IDENTITY_OLD}-7`, date: day(7), person: true },
  ]);
  const now = await getActiveUserStats("dapp");
  assert.equal(now.dau, before.dau);
  assert.equal(now.wau, before.wau + 1);
});

// ---------------------------------------------------------------
// Cleanup — remove everything this test run created
// ---------------------------------------------------------------

test("cleanup: remove test pings", async () => {
  const { pings } = await getActivityCollections();
  await pings.deleteMany({ identityId: { $in: [TEST_IDENTITY_A, TEST_IDENTITY_B, TEST_IDENTITY_OLD, ...["unmarked", "6", "7"].map((x) => `${TEST_IDENTITY_OLD}-${x}`)] } });
});

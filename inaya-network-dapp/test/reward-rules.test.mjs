// Who gets the Genesis Airdrop upload reward (founder decision, 29 Dec 2026): 3 human checks on 3 days, bot groups held,
// crowded networks flagged only. Own throwaway database.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import * as A from "../src/lib/walletAbuse.js";
import * as R from "../src/lib/rewardRules.js";

const DAY = 86_400_000, H = R.BLOCKS_PER_HOUR;
const wallet = () => "0x" + randomBytes(20).toString("hex");
let client, db, made = [];
const w1 = () => { const w = wallet(); made.push(w); return w; };
const seen = (doc) => db.collection("calendar_records").insertOne({ kind: A.SEEN_KIND, ...doc });
const air = (wallet, uploads, firstBlock, span) => ({ _id: `airdrop:${wallet}`, kind: "airdrop_wallet", wallet, uploads, firstBlock, lastBlock: firstBlock + span });
before(async () => { client = await new MongoClient(process.env.TEST_MONGODB_URI).connect(); db = client.db(`reward_rules_test_${process.pid}`); });
after(async () => {
  for (const c of ["calendar_records", "user_subscriptions"]) await db.collection(c).deleteMany({ $or: [{ wallet: { $in: made } }, { walletAddress: { $in: made } }] });
  await client.close();
});

test("days: three passes on one day count once, three days qualify, and a pass from before today's rule counts as one day", () => {
  assert.deepEqual(A.humanDaysOf(null), []);
  assert.deepEqual(A.humanDaysOf({ humanDays: ["2026-12-30", "2026-12-29"] }), ["2026-12-29", "2026-12-30"]);
  assert.deepEqual(A.humanDaysOf({ humanUntil: new Date("2026-12-30T10:00:00Z") }), ["2026-12-29"]);
});

test("grantHumanPass: same day once, keeps an older pass, stores a fingerprint and never the IP", async () => {
  const c = (await import("../src/lib/mongodb.js").then((m) => m.connectToDatabase())).db.collection("calendar_records");
  const w = w1(); const t = Date.parse("2026-12-30T08:00:00Z");
  try {
    await c.insertOne({ kind: A.SEEN_KIND, wallet: w, humanUntil: new Date("2026-12-30T05:00:00Z") });
    await A.grantHumanPass(w, { now: t, ip: "203.0.113.7" });
    await A.grantHumanPass(w, { now: t + 3_600_000, ip: "203.0.113.7" });
    const d = await c.findOne({ kind: A.SEEN_KIND, wallet: w });
    assert.deepEqual(A.humanDaysOf(d), ["2026-12-29", "2026-12-30"]);
    assert.equal(d.humanNets.length, 1); assert.ok(!JSON.stringify(d).includes("203.0.113.7"));
    await A.grantHumanPass(w, { now: t + DAY, ip: "unknown" });
    const s = (await R.rewardStatuses([w])).get(w);
    assert.equal(s.status, "qualified"); assert.equal(s.checks, 3);
  } finally { await c.deleteMany({ kind: A.SEEN_KIND, wallet: w }); }
});

test("the bot pattern: one by one is caught, 30 files in one batch or spread over days by a person is not", () => {
  const p = (uploads, span) => R.hasBotPattern({ uploads, firstBlock: 1000, lastBlock: 1000 + span });
  assert.equal(p(30, 2400), true); assert.equal(p(30, 0), false, "a batch lands in one block"); assert.equal(p(9, 2400), false);
  assert.equal(p(30, 5 * H), true, "slow, but stops exactly at the cap"); assert.equal(p(60, 5 * H), false); assert.equal(p(15, 5 * H), false);
  const at = (n, start) => Array.from({ length: n }, (_, i) => ({ wallet: `${start}-${i}`, uploads: 30, firstBlock: start + i * 100, lastBlock: start + i * 100 + 2400 }));
  const got = R.botGroupWallets([...at(12, 1_000_000), ...at(9, 2_000_000), { wallet: "batch", uploads: 30, firstBlock: 1_000_050, lastBlock: 1_000_050 }]);
  assert.equal(got.length, 12); assert.ok(got.every((x) => x.startsWith("1000000-")), "nine alike is not a group, and a batch upload inside the group is not held");
});

test("holding: groups are held once, a person cleared by hand stays cleared, and statuses follow", async () => {
  const c = db.collection("calendar_records");
  const bots = Array.from({ length: 12 }, w1), crowd = Array.from({ length: 6 }, w1), person = w1(), blocked = w1();
  await c.insertMany([...bots.map((w, i) => air(w, 30, 5_000_000 + i * 50, 2400)), ...crowd.map((w, i) => air(w, 3, 7_000_000 + i * 90_000, 0)), air(person, 30, 5_000_010, 0), air(blocked, 5, 9_000_000, 0)]);
  await db.collection("user_subscriptions").insertMany([...crowd.map((w) => ({ walletAddress: w.toUpperCase().replace("0X", "0x"), lastReset: new Date("2026-12-21T06:30:00Z") })), { walletAddress: person, lastReset: new Date("2026-12-22T17:29:00Z") }]);
  const days = ["2026-12-29", "2026-12-30", "2026-12-31"];
  for (const w of [person, bots[0], blocked]) await seen({ wallet: w, humanDays: days });
  await seen({ wallet: crowd[0], humanDays: ["2026-12-29"] });
  await c.insertOne({ kind: A.KIND, wallet: blocked, active: true });
  assert.deepEqual(await R.holdBotGroups({ db, createdPerHour: 6 }), { held: 18 });
  assert.deepEqual(await R.holdBotGroups({ db, createdPerHour: 6 }), { held: 0 }, "nothing is held twice");
  let s = await R.rewardStatuses([person, bots[0], blocked, bots[1]], { db, now: Date.parse("2026-12-31T12:00:00Z") });
  assert.deepEqual([person, bots[0], blocked, bots[1]].map((w) => R.statusLabel(s.get(w))), ["Qualified", "Held", "Blocked", "Held"]);
  assert.equal(s.get(person).passedToday, true);
  assert.equal(await R.reviewHold(crowd[0], { cleared: true, db }), true);
  assert.deepEqual(await R.holdBotGroups({ db, createdPerHour: 6 }), { held: 0 }, "a cleared wallet is not held again");
  s = await R.rewardStatuses([crowd[0]], { db }); assert.equal(R.statusLabel(s.get(crowd[0])), "Checks 1 of 3");
  const rev = await R.heldReview({ db }); assert.equal(rev.total, 17); assert.deepEqual(rev.byReason, { pattern: 12, created: 5 });
  assert.equal((await R.heldReview({ db, wallet: crowd[0] })).wallets[0].heldAt, null);
  assert.equal(await R.reviewHold(crowd[0], { cleared: false, db }), true);
  assert.equal((await R.rewardStatuses([crowd[0]], { db })).get(crowd[0]).status, "held");
  assert.equal(await R.reviewHold(wallet(), { cleared: true, db }), false);
});

test("a crowded network is flagged for the founder but does not take the reward away", async () => {
  const same = Array.from({ length: 5 }, w1), pair = [w1(), w1()];
  for (const w of same) await seen({ wallet: w, humanDays: ["2026-12-29", "2026-12-30", "2026-12-31"], humanNets: ["n1"] });
  for (const w of pair) await seen({ wallet: w, humanDays: ["2026-12-29"], humanNets: ["n2"] });
  const s = await R.rewardStatuses([same[0], pair[0]], { db });
  assert.deepEqual([s.get(same[0]).status, s.get(same[0]).sharedWith, s.get(pair[0]).sharedWith], ["qualified", 5, 0]);
  assert.deepEqual((await R.heldReview({ db })).sharedNetworks, [[...same].sort()]);
});

test("every route that asks for the wallet signature gets it from the page (the verify button failed without it)", async () => {
  const { GATED } = await import("../src/lib/walletPassClient.js");
  const { readdirSync, readFileSync } = await import("node:fs");
  const root = new URL("../src/app/", import.meta.url).pathname;
  const page = readFileSync(root + "page.js", "utf8");
  const routes = readdirSync(root + "api", { recursive: true }).filter((f) => f.endsWith("route.js") && /requireWalletPass\(/.test(readFileSync(root + "api/" + f, "utf8"))).map((f) => "/api/" + f.replace(/\/route\.js$/, ""));
  assert.ok(routes.includes("/api/dapp/human-pass"));
  const missing = routes.filter((r) => page.includes(r) && !GATED.test(r));
  assert.deepEqual(missing, []);
});

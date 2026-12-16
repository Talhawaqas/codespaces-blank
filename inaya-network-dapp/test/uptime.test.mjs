import test from "node:test";
import assert from "node:assert/strict";
import { countWindow, memoryStore, setUptimeStore, runUptimeCheck, getUptimeSummary } from "../src/lib/uptime.js";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 17, 0, 0);
const ok = { db: async () => true, web: async () => true };
const bad = { db: async () => false, web: async () => true };

test("counting: failed minutes are down; two or more missing in a row are down; one missing minute is not counted", () => {
  const rows = [0, 1, 3, 4, 7, 8, 9].map((i) => ({ minute: T0 + i * MIN, ok: i !== 8 }));
  const c = countWindow(rows, T0, T0 + 10 * MIN);
  // minute 2 missing alone (not counted), 5-6 missing (down 2), 8 failed (down 1)
  assert.deepEqual(c, { expected: 9, down: 3, failed: 1, missing: 2 });
});

test("a run records minutes, alerts once on the 3rd failure and once on recovery, and /status figures follow", async () => {
  const s = memoryStore(); setUptimeStore(s);
  const alerts = [];
  const alert = async (a) => alerts.push(a.kind);
  for (let i = 0; i < 10; i++) await runUptimeCheck({ now: T0 + i * MIN + 5000, probes: ok, alert });
  for (let i = 10; i < 15; i++) await runUptimeCheck({ now: T0 + i * MIN + 5000, probes: bad, alert });
  for (let i = 15; i < 20; i++) await runUptimeCheck({ now: T0 + i * MIN + 5000, probes: ok, alert });
  assert.deepEqual(alerts, ["down", "recovered"]);
  const sum = await getUptimeSummary({ now: T0 + 20 * MIN });
  assert.equal(sum.since, new Date(T0).toISOString());
  assert.equal(sum.days.length, 1);
  assert.equal(sum.last30, 73.684); // 5 of 19 finished minutes failed (the minute in progress is not counted yet)
  assert.equal(sum.target, 99.9);
  setUptimeStore(null);
});

test("a monitor gap of several minutes counts as downtime", async () => {
  const s = memoryStore(); setUptimeStore(s);
  for (let i = 0; i < 5; i++) await runUptimeCheck({ now: T0 + i * MIN, probes: ok, alert: async () => {} });
  for (let i = 15; i < 20; i++) await runUptimeCheck({ now: T0 + i * MIN, probes: ok, alert: async () => {} });
  const sum = await getUptimeSummary({ now: T0 + 20 * MIN });
  assert.equal(sum.last30, 47.368); // 10 of 19 finished minutes not checked
  setUptimeStore(null);
});

test("MongoDB store (_meta, no new collection): minutes, day totals and summary round-trip", async () => {
  setUptimeStore(null);
  const { connectToDatabase } = await import("../src/lib/mongodb.js");
  const { db } = await connectToDatabase();
  await db.collection("_meta").deleteMany({ _id: { $gte: "uptime:", $lt: "uptime;" } });
  for (let i = 0; i < 6; i++) await runUptimeCheck({ now: T0 + i * MIN + 1000, probes: i === 3 ? bad : ok, alert: async () => {} });
  const sum = await getUptimeSummary({ now: T0 + 6 * MIN });
  assert.equal(sum.since, new Date(T0).toISOString());
  assert.equal(sum.last30, 80); // 1 of 5 finished minutes failed
  const names = await db.listCollections({ name: /uptime/i }).toArray();
  assert.equal(names.length, 0);
  await db.collection("_meta").deleteMany({ _id: { $gte: "uptime:", $lt: "uptime;" } });
});

test("when the store can't be written (database down), the founder is alerted at most every 15 minutes", async () => {
  const broken = { ...memoryStore(), putMinute: async () => { throw new Error("db down"); } };
  setUptimeStore(broken);
  const alerts = [];
  for (let i = 0; i < 30; i++) await runUptimeCheck({ now: T0 + i * MIN, probes: { db: async () => false, web: async () => false }, alert: async (a) => alerts.push(a.kind) });
  assert.deepEqual(alerts, ["down", "down"]);
  setUptimeStore(null);
});

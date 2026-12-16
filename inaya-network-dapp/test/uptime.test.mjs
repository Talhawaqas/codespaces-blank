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

test("without a store nothing is recorded and /status shows no figures", async () => {
  setUptimeStore(null);
  const save = [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY];
  delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.equal((await runUptimeCheck({ probes: ok })).recorded, false);
  assert.equal(await getUptimeSummary(), null);
  if (save[0]) process.env.NEXT_PUBLIC_SUPABASE_URL = save[0];
  if (save[1]) process.env.SUPABASE_SERVICE_ROLE_KEY = save[1];
});

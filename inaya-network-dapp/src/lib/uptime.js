// src/lib/uptime.js -- measured uptime behind the "99.9% uptime" promise on the pricing page (Go-Live SOW, 16 Dec 2026).
//
// Every minute a Vercel cron (/api/cron/uptime) checks two things and records one row per minute:
//   db  -- the database answers a ping within 8 s (every Business OS screen depends on it);
//   web -- the public site answers https://www.inayanetwork.com/api/health?deep=1 with "database":"ok" within 15 s,
//          which goes through the same edge, routing and functions as a customer's request.
// A minute is "up" only if both pass. How downtime is counted (conservative, written on /status):
//   - a checked minute that failed counts as down;
//   - minutes with no check count as down when two or more in a row are missing (the platform or the monitor itself
//     was down); a single missing minute between two checks is cron timing and is not counted either way.
// Stored in MongoDB's existing _meta collection (no new collection; Atlas is at its limit). A database outage can't be
// written down, but the missing minutes are counted as downtime, so it still shows. Minute detail is kept 100 days;
// the per-day totals are kept for the long view. Alerts during a database outage: see runUptimeCheck.
// Three failed minutes in a row e-mail the founder once; the first good minute after that e-mails "recovered".
// The public sees percentages and per-day bars only. Never hosts, error text or timings.

const MIN = 60_000;
const DAY = 86_400_000;
export const TARGET = 99.9;
const KEEP_MINUTE_DAYS = 100;

const floorMin = (t) => Math.floor(t / MIN) * MIN;
const dayStart = (t) => Math.floor(t / DAY) * DAY; // UTC days
const iso = (t) => new Date(t).toISOString();
const dayKey = (t) => iso(t).slice(0, 10);

// ---------- storage ----------
// One document per UTC day in the existing key-value collection _meta (_id "uptime:YYYY-MM-DD"; no new collection):
//   m: { "<minute of day>": 1 | 0 }, expected, down (the day's totals). Plus _id "uptime:first" { at } = monitoring start.
// If the database is down the minute can't be written, and the gap itself is counted as downtime (rule above).
function mongoStore() {
  const col = async () => { const { connectToDatabase } = await import("./mongodb.js"); const { db } = await connectToDatabase(); return db.collection("_meta"); };
  const idOf = (t) => `uptime:${dayKey(t)}`;
  return {
    async putMinute(row) {
      const t = Date.parse(row.minute); const c = await col();
      await c.updateOne({ _id: idOf(t) }, { $set: { [`m.${Math.round((t - dayStart(t)) / MIN)}`]: row.ok ? 1 : 0, day: dayKey(t) } }, { upsert: true });
      await c.updateOne({ _id: "uptime:first" }, { $min: { at: t } }, { upsert: true });
    },
    async minutes(from, to) {
      const ids = []; for (let d = dayStart(from); d < to; d += DAY) ids.push(idOf(d));
      const docs = await (await col()).find({ _id: { $in: ids } }, { projection: { m: 1, day: 1 } }).toArray();
      const out = [];
      for (const doc of docs) { const base = Date.parse(doc.day + "T00:00:00Z"); for (const [k, v] of Object.entries(doc.m || {})) { const t = base + Number(k) * MIN; if (t >= from && t < to) out.push({ minute: t, ok: v === 1 }); } }
      return out.sort((a, b) => a.minute - b.minute);
    },
    async firstMinute() { const d = await (await col()).findOne({ _id: "uptime:first" }); return d?.at ?? null; },
    async putDay(row) { await (await col()).updateOne({ _id: `uptime:${row.day}` }, { $set: { day: row.day, expected: row.expected, down: row.down } }, { upsert: true }); },
    async days(fromDay) {
      return (await (await col()).find({ _id: { $gte: `uptime:${fromDay}`, $lt: "uptime:9" }, expected: { $exists: true } }, { projection: { day: 1, expected: 1, down: 1 } }).sort({ _id: 1 }).toArray())
        .map(({ day, expected, down }) => ({ day, expected, down }));
    },
    async pruneMinutes(before) { await (await col()).updateMany({ _id: { $gte: "uptime:0", $lt: idOf(before) } }, { $unset: { m: "" } }); },
  };
}

/** In-memory store for tests. */
export function memoryStore() {
  const m = new Map(); const d = new Map();
  return {
    async putMinute(row) { m.set(Date.parse(row.minute), { minute: Date.parse(row.minute), ok: !!row.ok }); },
    async minutes(from, to) { return [...m.values()].filter((r) => r.minute >= from && r.minute < to).sort((a, b) => a.minute - b.minute); },
    async firstMinute() { return m.size ? Math.min(...m.keys()) : null; },
    async putDay(row) { d.set(row.day, { ...row }); },
    async days(fromDay) { return [...d.values()].filter((r) => r.day >= fromDay).sort((a, b) => a.day.localeCompare(b.day)); },
    async pruneMinutes(before) { for (const k of [...m.keys()]) if (k < before) m.delete(k); },
  };
}

let override = null;
export function setUptimeStore(s) { override = s; }
const store = () => override || mongoStore();

// ---------- counting ----------
/** Down minutes in [from, to): failed checks, plus missing minutes in runs of 2 or more. */
export function countWindow(rows, from, to) {
  const at = new Map(rows.map((r) => [r.minute, r.ok]));
  let expected = 0, down = 0, failed = 0, missing = 0, run = 0;
  const flush = () => { if (run >= 2) { down += run; missing += run; } else if (run === 1) expected -= 1; run = 0; };
  for (let t = from; t < to; t += MIN) {
    expected += 1;
    if (!at.has(t)) { run += 1; continue; }
    flush();
    if (!at.get(t)) { down += 1; failed += 1; }
  }
  flush();
  return { expected, down, failed, missing };
}

const pct = (expected, down) => (expected > 0 ? Math.floor(((expected - down) / expected) * 100000) / 1000 : null);

// ---------- probes ----------
async function dbProbe() {
  try {
    const { connectToDatabase } = await import("./mongodb.js");
    const { db } = await connectToDatabase();
    await Promise.race([db.command({ ping: 1 }), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 8000))]);
    return true;
  } catch { return false; }
}
async function webProbe() {
  const base = process.env.UPTIME_PUBLIC_URL || "https://www.inayanetwork.com";
  try {
    const r = await fetch(`${base}/api/health?deep=1`, { cache: "no-store", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "inaya-uptime" } });
    return r.ok && /"database":"ok"/.test(await r.text());
  } catch { return false; }
}

async function defaultAlert({ kind, since }) {
  const to = process.env.UPTIME_ALERT_EMAIL || process.env.INAYA_SUPPORT_NOTIFY_EMAIL;
  if (!to) return;
  const { sendEmail } = await import("./email.js");
  const subject = kind === "down" ? "Inaya is DOWN (3 minutes of failed checks)" : "Inaya has recovered";
  const text = kind === "down"
    ? `The uptime monitor has failed 3 minutes in a row since ${since} UTC.\n\nCheck https://www.inayanetwork.com/status and post an incident at /admin/status.`
    : `Checks pass again (outage started ${since} UTC). Resolve the incident note at /admin/status if you posted one.`;
  await sendEmail({ to, subject, text, html: `<pre style="font-family:inherit">${text}</pre>` });
}

/**
 * One check. Records the minute, sends an alert on the 3rd failed minute in a row (and "recovered" after),
 * keeps day rows current for the last 2 days, and prunes old minute rows once a day.
 */
export async function runUptimeCheck({ now = Date.now(), probes = { db: dbProbe, web: webProbe }, alert = defaultAlert } = {}) {
  const s = store();
  const minute = floorMin(now);
  const [db, web] = await Promise.all([probes.db(), probes.web()]);
  const ok = db && web;
  try { await s.putMinute({ minute: iso(minute), ok, db_ok: db, web_ok: web }); }
  catch {
    // Can't record (database down). Nothing to de-duplicate against, so alert at most every 15 minutes.
    if (!ok && Math.round(minute / MIN) % 15 === 0) await alert({ kind: "down", since: iso(minute) }).catch(() => {});
    return { recorded: false, ok, db, web, alerted: !ok && Math.round(minute / MIN) % 15 === 0 ? "down" : null };
  }

  const recent = await s.minutes(minute - 4 * MIN, minute + MIN);
  const state = (t) => recent.find((r) => r.minute === t)?.ok;
  let alerted = null;
  if (!ok && state(minute - MIN) === false && state(minute - 2 * MIN) === false && state(minute - 3 * MIN) !== false) {
    alerted = "down"; await alert({ kind: "down", since: iso(minute - 2 * MIN) }).catch(() => {});
  } else if (ok && state(minute - MIN) === false && state(minute - 2 * MIN) === false && state(minute - 3 * MIN) === false) {
    alerted = "recovered"; await alert({ kind: "recovered", since: iso(minute - 3 * MIN) }).catch(() => {});
  }

  await rollupDays(s, now);
  if (minute % DAY === 0) await s.pruneMinutes(minute - KEEP_MINUTE_DAYS * DAY).catch(() => {});
  return { recorded: true, ok, db, web, alerted };
}

async function rollupDays(s, now) {
  const first = await s.firstMinute();
  if (first == null) return;
  const end = floorMin(now); // the current minute is still in progress
  for (const d of [dayStart(now) - DAY, dayStart(now)]) {
    const from = Math.max(d, first); const to = Math.min(d + DAY, end);
    if (to <= from) continue;
    const c = countWindow(await s.minutes(from, to), from, to);
    await s.putDay({ day: dayKey(d), expected: c.expected, down: c.down });
  }
}

/** What /status shows: monitoring start, 30- and 90-day uptime, and one bar per day (90 days). */
export async function getUptimeSummary({ now = Date.now() } = {}) {
  const s = store();
  if (!s) return null;
  try {
    const first = await s.firstMinute();
    if (first == null) return { since: null, target: TARGET, days: [] };
    const from90 = dayStart(now) - 89 * DAY;
    const rows = await s.days(dayKey(from90));
    const days = rows.map((r) => ({ day: r.day, percent: pct(r.expected, r.down) }));
    const sum = (n) => { const cut = dayKey(dayStart(now) - (n - 1) * DAY); const sel = rows.filter((r) => r.day >= cut); return pct(sel.reduce((a, r) => a + r.expected, 0), sel.reduce((a, r) => a + r.down, 0)); };
    return { since: iso(first), target: TARGET, last30: sum(30), last90: sum(90), days };
  } catch { return null; }
}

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
// Rows live in Supabase Postgres (tables uptime_minutes, uptime_days; migration supabase/migrations/uptime_0001_init.sql),
// NOT in MongoDB: the record must survive a database outage, and MongoDB Atlas is at its collection limit.
// Minute rows are kept 100 days; one row per day (uptime_days) is kept for the long view.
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
function supabaseStore() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const call = async (path, init = {}) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...h, ...(init.headers || {}) }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`uptime store ${r.status}`);
    return r.status === 204 || init.method === "DELETE" ? null : r.json().catch(() => null);
  };
  return {
    async putMinute(row) { await call("uptime_minutes", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) }); },
    async minutes(from, to) {
      const out = [];
      for (let off = 0; ; off += 1000) {
        const page = await call(`uptime_minutes?select=minute,ok&minute=gte.${iso(from)}&minute=lt.${iso(to)}&order=minute.asc&limit=1000&offset=${off}`);
        out.push(...(page || []));
        if (!page || page.length < 1000) break;
      }
      return out.map((r) => ({ minute: Date.parse(r.minute), ok: !!r.ok }));
    },
    async firstMinute() { const r = await call("uptime_minutes?select=minute&order=minute.asc&limit=1"); return r?.[0] ? Date.parse(r[0].minute) : null; },
    async putDay(row) { await call("uptime_days", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) }); },
    async days(fromDay) { return (await call(`uptime_days?select=day,expected,down&day=gte.${fromDay}&order=day.asc`)) || []; },
    async pruneMinutes(before) { await call(`uptime_minutes?minute=lt.${iso(before)}`, { method: "DELETE" }); },
  };
}

/** In-memory store for tests and local copies without Supabase. */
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
const store = () => override || supabaseStore();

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
  if (!s) return { recorded: false, reason: "no store configured" };
  const minute = floorMin(now);
  const [db, web] = await Promise.all([probes.db(), probes.web()]);
  const ok = db && web;
  await s.putMinute({ minute: iso(minute), ok, db_ok: db, web_ok: web });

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

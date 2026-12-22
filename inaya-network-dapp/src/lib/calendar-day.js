// src/lib/calendar-day.js -- plain calendar days ("2026-12-22"), such as a due date or an invoice date. Pure, for server and browser.
// A day has no time of its own: read as a moment it is midnight UTC, which is still the evening before in New York. Read that
// way, a task due tomorrow was already "overdue" and an invoice date showed one day early there.
const PLAIN = /^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z)?$/;
const text = (v) => (v instanceof Date ? (Number.isNaN(v.getTime()) ? "" : v.toISOString()) : String(v ?? ""));

/** Today as "YYYY-MM-DD" in a time zone; without one, in the browser's (or server's) own. */
export function dayIn(timeZone, at = Date.now()) {
  try { return new Date(at).toLocaleDateString("en-CA", timeZone ? { timeZone } : {}); } catch { return new Date(at).toISOString().slice(0, 10); }
}
/** True once a due date has passed: a plain day counts until that day is over, a date with a time until that moment. */
export function pastDue(due, { now = Date.now(), timeZone } = {}) {
  const s = text(due); if (!s) return false; if (PLAIN.test(s)) return s.slice(0, 10) < dayIn(timeZone, now); const t = new Date(s).getTime(); return Number.isFinite(t) && t < now;
}
/** A date for people: a plain day is shown as that day everywhere, a moment in the reader's own time zone. */
export function showDay(value, options = {}) {
  const s = text(value); if (!s) return ""; const d = new Date(s); if (Number.isNaN(d.getTime())) return ""; return d.toLocaleDateString(undefined, PLAIN.test(s) ? { ...options, timeZone: "UTC" } : options);
}
/** An invoice that is owed and past its due date, also before the daily job has marked it OVERDUE. */
export const invoiceOverdue = (i, options) => i.status === "OVERDUE" || (i.status === "SENT" && pastDue(i.dueDate, options));

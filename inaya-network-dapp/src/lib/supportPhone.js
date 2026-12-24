// src/lib/supportPhone.js
//
// US Telephone Support SOW: the one place the Business OS support phone number and its hours live. Every page that shows the
// number reads it from here (through /api/support/phone), so there are no hard-coded copies.
//
// Founder controls (Vercel environment variables, no code change):
//   SUPPORT_PHONE = "off"            hides the phone channel everywhere (rollback = set this, redeploy not needed for the API)
//   SUPPORT_PHONE_E164 = "+1..."     changes the number (E.164). Default: the Sonetel New York number.
//
// Phone hours are separate from the support desk hours (Mon to Sat 10:00 to 19:00 PKT), which are not changed here.
// Phone: Monday to Saturday, 8:00 AM to 8:00 PM New York time, closed Sunday. America/New_York handles daylight saving.

import { DESK_HOURS_TEXT } from "./supportHours.js";

export const PHONE_TIME_ZONE = "America/New_York";
export const PHONE_DAYS = [1, 2, 3, 4, 5, 6]; // Monday..Saturday (0 = Sunday)
export const PHONE_OPEN_MIN = 8 * 60;
export const PHONE_CLOSE_MIN = 20 * 60;
const DEFAULT_E164 = "+19177644643";

export function isValidE164(v) { return /^\+[1-9]\d{7,14}$/.test(String(v || "")); }

/** "+19177644643" -> "+1 (917) 764-4643"; other countries are shown as given. */
export function formatPhone(e164) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164 || "");
  return m ? `+1 (${m[1]}) ${m[2]}-${m[3]}` : e164;
}

export function phoneConfig(env = process.env) {
  const flag = String(env.SUPPORT_PHONE || "").trim().toLowerCase();
  const enabled = !["off", "0", "false", "no"].includes(flag);
  const e164 = isValidE164(env.SUPPORT_PHONE_E164) ? env.SUPPORT_PHONE_E164 : DEFAULT_E164;
  if (!enabled) return { enabled: false };
  return {
    enabled: true, e164, display: formatPhone(e164), tel: `tel:${e164}`,
    label: "US customer support (Business OS)",
    timeZone: PHONE_TIME_ZONE, days: PHONE_DAYS, openMinutes: PHONE_OPEN_MIN, closeMinutes: PHONE_CLOSE_MIN,
    hoursText: "Monday to Saturday, 8:00 AM to 8:00 PM New York time (ET). Closed Sunday.",
    afterHours: "Outside these hours, open a request in Help & Support or email support@inayanetwork.com. We reply within one working day.",
  };
}

/**
 * How to reach Inaya, for the AI assistants' instructions: the same number and hours the pages show, so an assistant never denies
 * the phone line or invents hours. With the phone switched off it says there is no phone line at the moment.
 */
export function supportContactFacts(env = process.env) {
  const p = phoneConfig(env);
  return [
    "How to reach the Inaya team (use only these facts, never invent others):",
    p.enabled ? `Phone, US customer support for Inaya Business OS: ${p.display}. ${p.hoursText}` : "There is no phone line at the moment.",
    `WhatsApp and email desk: ${DESK_HOURS_TEXT} Email: support@inayanetwork.com.`,
    "Any time: open a request in Help & Support; we reply by email within one working day.",
    "You cannot make or transfer a call yourself.",
  ].join(" ");
}

/** Wall-clock parts of `date` in a time zone. */
export function zonedParts(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(date).map((x) => [x.type, x.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { year: +p.year, month: +p.month, day: +p.day, dow, minutes: (+p.hour % 24) * 60 + +p.minute };
}

/** Is the phone line open at `date`? */
export function isPhoneOpen(date = new Date()) {
  const z = zonedParts(date, PHONE_TIME_ZONE);
  return PHONE_DAYS.includes(z.dow) && z.minutes >= PHONE_OPEN_MIN && z.minutes < PHONE_CLOSE_MIN;
}

/** The UTC instant of a New York wall-clock time on a New York calendar date. */
export function nyInstant(year, month, day, minutes) {
  let guess = Date.UTC(year, month - 1, day, 0, minutes); // treat as UTC, then correct by the zone offset (two passes cover DST edges)
  for (let i = 0; i < 2; i++) {
    const z = zonedParts(new Date(guess), PHONE_TIME_ZONE);
    const asUtc = Date.UTC(z.year, z.month - 1, z.day, 0, z.minutes);
    guess += Date.UTC(year, month - 1, day, 0, minutes) - asUtc;
  }
  return new Date(guess);
}

/** Next opening window at or after `date`: { open: Date, close: Date }. Today's window if still open. */
export function nextPhoneWindow(date = new Date()) {
  for (let i = 0; i < 8; i++) {
    const z = zonedParts(new Date(date.getTime() + i * 86400000), PHONE_TIME_ZONE);
    if (!PHONE_DAYS.includes(z.dow)) continue;
    const open = nyInstant(z.year, z.month, z.day, PHONE_OPEN_MIN), close = nyInstant(z.year, z.month, z.day, PHONE_CLOSE_MIN);
    if (close > date) return { open, close };
  }
  return null;
}

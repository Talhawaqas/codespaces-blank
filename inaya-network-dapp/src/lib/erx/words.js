// src/lib/erx/words.js -- numbers, dates and money the way a shop reads them. Used in every action's text.
const COUNT = new Set(["carton", "case", "pack", "bottle", "can", "bag", "unit", "piece", "pallet", "tray", "jar", "roll", "crate", "bundle", "set", "pair", "sheet", "tub", "tin", "tube", "barrel", "drum", "sack", "reel", "bar", "packet", "item", "litre", "liter", "metre", "meter", "gallon", "pound", "kilo", "ton", "tonne", "hour"]);
export const show = (n) => String(Math.round(Number(n) * 100) / 100);
/** How long stock lasts, as a person says it: "3 days", "1.7 days", "less than a day". Rounded down, so it never sounds safer than it is. */
export const daysText = (n) => { const d = Math.floor(Number(n) * 10 + 1e-6) / 10; return d < 1 ? "less than a day" : `${d} ${d === 1 ? "day" : "days"}`; };
/** 1 carton, 12 cartons, 2 boxes, 3 kg, 5 each. Units it doesn't know stay as they are written. */
export function unitWord(unit, n) { const u = String(unit || "").trim(); if (Number(n) === 1) return u; const l = u.toLowerCase(); if (l === "box") return `${u}es`; if (l === "dozen" || !COUNT.has(l)) return u; return `${u}s`; }
export const amount = (n, unit) => `${show(n)} ${unitWord(unit, Math.round(Number(n) * 100) / 100)}`.trim();
export function money(n, currency) { const x = Number(n); const v = Number.isFinite(x) ? x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") : "?"; return `${currency || ""} ${v}`.trim(); }
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-24" -> "Thu 24 Dec" (with the year when it isn't within about six months). */
export function day(key, now = new Date()) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(key || "")); if (!m) return "an unknown date"; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); const far = Math.abs(d - now) > 183 * 86400000; return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${far ? ` ${m[1]}` : ""}`; }
/** Ends a sentence once, also after a name such as "Northfield Dairy Co." */
export const stop = (t) => `${String(t).replace(/[.\s]+$/, "")}.`;
export const plural = (n, one, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;

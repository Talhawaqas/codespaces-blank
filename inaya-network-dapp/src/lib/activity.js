// src/lib/activity.js
//
// DAU/WAU active-user tracking across all three surfaces (dApp, Business
// Workspace, mobile) in one shared, tiny collection. Same "public ping
// endpoint, fire-and-forget, admin-only read side" shape as Learn's
// analytics events (src/lib/learn.js), but tracking generic presence
// rather than named actions — nothing in this codebase did that before.
//
// One doc per identity+surface+day (upserted, not inserted per ping) —
// dedup is structural, not query-time logic. "Identity" is:
//   dapp      a stable anonymous id kept in the browser, also after a wallet connects (one person, one count)
//   mobile    the wallet address when connected, otherwise a device id
//   business  the email of the signed-in session, read on the server
//
// Bots: on 26 December three quarters of the devices that called the ping for the dApp were programs. A dApp visit now counts only when a
// real browser sent it from our own page after a person touched, moved or typed (isPersonVisit). This filters ordinary bots; it is not
// proof of a person, because anyone can write a program that imitates a browser completely.

import { connectToDatabase } from "./mongodb.js";

export const ACTIVITY_SURFACES = ["dapp", "business", "mobile"];
const MAX_IDENTITY_LEN = 200;
const WAU_WINDOW_DAYS = 7; // today and the six days before it
const PROGRAM = /bot|crawl|spider|headless|phantom|selenium|puppeteer|playwright|python|curl|wget|okhttp|axios|node-fetch|go-http|java\//i;

function todayUtc() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function daysAgoUtc(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function getActivityCollections() {
  const { db } = await connectToDatabase();
  return { db, pings: db.collection("activity_pings") };
}

let indexesEnsured = false;

export async function ensureActivityIndexes() {
  if (indexesEnsured) return;
  const { pings } = await getActivityCollections();
  await Promise.all([
    pings.createIndex({ surface: 1, identityId: 1, date: 1 }, { unique: true }),
    pings.createIndex({ surface: 1, date: 1 }),
  ]);
  indexesEnsured = true;
}

function isNonEmptyString(v, maxLen) {
  return typeof v === "string" && v.trim().length > 0 && v.length <= maxLen;
}

/** Throws a descriptive Error on any violation — same fail-closed
 *  convention as validateFeedbackInput/validateSaveInput. */
export function validateActivityPingInput(input) {
  const { surface, identityId } = input || {};
  if (!ACTIVITY_SURFACES.includes(surface)) {
    throw new Error(`surface must be one of: ${ACTIVITY_SURFACES.join(", ")}.`);
  }
  if (!isNonEmptyString(identityId, MAX_IDENTITY_LEN)) {
    throw new Error("identityId is required.");
  }
  return { surface, identityId: identityId.trim() };
}

/** True when a dApp ping looks like it came from a person using our page: a normal browser, our own origin, and a real touch, move or key. */
export function isPersonVisit(headers, body) {
  if (body?.person !== true) return false;
  const agent = headers.get("user-agent") || "";
  if (!agent.startsWith("Mozilla/") || PROGRAM.test(agent)) return false;
  let originHost = "";
  try { originHost = new URL(headers.get("origin") || "").host; } catch { return false; }
  if (!originHost || originHost !== headers.get("host")) return false;
  // Every current browser says where a request started. Older Safari does not, so it is only required from Chrome and Firefox.
  const site = headers.get("sec-fetch-site");
  if (site ? site !== "same-origin" : /Chrome\/|Firefox\//.test(agent)) return false;
  return true;
}

export async function recordActivityPing({ surface, identityId }) {
  await ensureActivityIndexes();
  const { pings } = await getActivityCollections();
  await pings.updateOne(
    { surface, identityId, date: todayUtc() },
    { $setOnInsert: { surface, identityId, date: todayUtc(), createdAt: new Date().toISOString() }, ...(surface === "dapp" ? { $set: { person: true } } : {}) },
    { upsert: true }
  );
}

/** DAU/WAU for one surface. Both computed via distinct() over the
 *  already-day-deduped docs — no separate rollup job needed since each
 *  identity collapses to exactly one doc per day at write time. */
export async function getActiveUserStats(surface) {
  await ensureActivityIndexes();
  const { pings } = await getActivityCollections();

  // Older dApp records have no "person" mark and include bots, so they are left out.
  const counted = surface === "dapp" ? { surface, person: true } : { surface };
  const [dauIds, wauIds] = await Promise.all([
    pings.distinct("identityId", { ...counted, date: todayUtc() }),
    pings.distinct("identityId", { ...counted, date: { $gte: daysAgoUtc(WAU_WINDOW_DAYS - 1) } }),
  ]);

  return { dau: dauIds.length, wau: wauIds.length };
}

export async function getAllActiveUserStats() {
  const [dapp, business, mobile] = await Promise.all(ACTIVITY_SURFACES.map(getActiveUserStats));
  return { dapp, business, mobile };
}

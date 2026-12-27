// src/lib/rateLimit.js
//
// Small, generic sliding-window rate limiter backed by Mongo -- same
// countDocuments-over-a-time-window idiom security.js's recordSecurityReport()
// already uses for per-node report throttling, generalized so unauthenticated
// endpoints (login-link requests, org creation, admin login) can each get a
// cheap abuse guard without a new dependency (Redis/Upstash) or any
// deployment-specific infra. Not a distributed rate limiter in the
// strict sense -- it's a shared Mongo collection every serverless instance
// reads/writes, which is exactly what's needed here (no in-memory state
// that would reset per cold start or diverge per instance).

import { connectToDatabase } from "./mongodb.js";

const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const TTL_SECONDS = 24 * 60 * 60; // garbage-collect hit records after 24h regardless of window used

export async function ensureRateLimitIndexes() {
  const { db } = await connectToDatabase();
  const collection = db.collection("rate_limit_hits");
  await collection.createIndex({ action: 1, key: 1, createdAt: 1 });
  await collection.createIndex({ createdAt: 1 }, { expireAfterSeconds: TTL_SECONDS });
}

/** One document per action and key holds the times of its recent attempts, and one atomic update both forgets the old ones and
 *  records this one. Counting first and recording afterwards (as this file did until 24 Dec 2026) let a burst of attempts sent at
 *  the same moment all read the same count and all get through. `max` attempts are admitted, never one more, however many arrive
 *  together. Only the newest `max` times are kept, so the document stays small. */
async function attempt({ action, key, max, windowMs, countRejected }) {
  const { db } = await connectToDatabase(); const now = new Date(); const since = new Date(now.getTime() - windowMs); const keep = Math.max(1, Math.ceil(max));
  const recent = { $filter: { input: { $ifNull: ["$hits", []] }, cond: { $gte: ["$$this", since] } } };
  const update = [
    { $set: { action: { $literal: action }, key: { $literal: key }, hits: recent } },
    { $set: { allowed: { $lt: [{ $size: "$hits" }, max] }, before: { $size: "$hits" }, oldest: { $first: "$hits" } } },
    { $set: { createdAt: now, hits: { $cond: [countRejected ? true : "$allowed", { $slice: [{ $concatArrays: ["$hits", [now]] }, -keep] }, "$hits"] } } },
  ];
  const run = () => db.collection("rate_limit_hits").findOneAndUpdate({ _id: `w:${action}:${windowMs}:${typeof key === "string" ? key : JSON.stringify(key)}` }, update, { upsert: true, returnDocument: "after" });
  let d; try { d = await run(); } catch (err) { if (err?.code !== 11000) throw err; d = await run(); } // two first attempts at once: one creates the document, the other joins it
  return { allowed: d.allowed, count: d.before + 1, retryAfterMs: d.allowed ? undefined : Math.min(windowMs, Math.max(1, (d.oldest?.getTime() || now.getTime()) + windowMs - now.getTime())) };
}

/** Throws "Too many attempts..." once `key` (an IP, email, etc.) has made `max` calls tagged
 *  `action` within the last `windowMs`. Records this call regardless of outcome -- a rejected
 *  attempt still counts, which is what makes this an actual limiter and not just a counter. */
export async function checkRateLimit({ action, key, max, windowMs = DEFAULT_WINDOW_MS }) {
  const r = await attempt({ action, key, max, windowMs, countRejected: true });
  if (!r.allowed) throw new Error("Too many attempts — please wait a while and try again.");
}

/** Non-throwing sliding-window check for callers that need to shape their own response (a 429
 *  with Retry-After, a soft block, etc.). By default a rejected attempt isn't recorded (it doesn't
 *  extend the caller's lockout); pass countRejected: true to keep it, matching checkRateLimit()'s
 *  "a rejected attempt still counts" behaviour. */
export async function slidingWindowCheck({ action, key, max, windowMs = DEFAULT_WINDOW_MS, countRejected = false }) {
  const r = await attempt({ action, key, max, windowMs, countRejected });
  return r.allowed ? { allowed: true, count: r.count } : r;
}

/** How many sign-ins one internet address may start in a window. A whole office shares one address, so this has to fit
 *  every person of a 100-person company arriving at nine o'clock, with a second try each. The tight limit is the one per
 *  email address (5), which is what stops somebody flooding an inbox. */
export const OFFICE_SIGN_INS = 250;

/** Best-effort caller IP from standard proxy headers. On a normal Vercel deployment,
 *  x-forwarded-for is set by Vercel itself and client-supplied values are explicitly rejected
 *  (per Vercel's own docs: "we ... overwrite the X-Forwarded-For header and do not forward
 *  external IPs ... to prevent IP spoofing") -- confirmed, not assumed, before relying on it for
 *  every rate limit in this codebase. x-vercel-forwarded-for is checked first anyway (security
 *  hardening pass, September 2026): Vercel's docs describe it as "identical to x-forwarded-for
 *  [unless] you're using a proxy on top of Vercel" -- i.e. it stays authoritative even if this
 *  project ever enables the paid "Trusted Proxy" feature (which relaxes x-forwarded-for itself),
 *  so preferring it costs nothing today and removes a footgun for that future config change. */
export function getClientIp(req) {
  const vercelForwarded = req.headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) return vercelForwarded.split(",")[0].trim();
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

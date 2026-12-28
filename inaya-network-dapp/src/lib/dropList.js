// src/lib/dropList.js
//
// Inaya Firewall (30 Dec 2026, founder decision): the website refuses requests from the network ranges on the free
// public DROP ("Don't Route Or Peer") list of networks run by spam and cyber-crime operations. Read and used ONLY on
// our own website (no copy is sent to nodes or anyone else), the same checks that refuse confirmed threat IPs
// (walletAbuse.findBlock: faucet, upload, saving file details, human check).
//
// Terms checked 30 Dec 2026 (https://www.spamhaus.org/drop/terms/): free of charge; the provider's name must NEVER be
// used in our marketing, promotional or other commercial material; do not fetch more than once an hour (once a day
// is recommended). So: one download a day, at most one attempt an hour, and the name stays out of public pages.
//
// Stored as one record in calendar_records (kind "drop_list"): no new collection, the live database is at its limit.

import { connectToDatabase } from "./mongodb.js";

export const DROP_URL = "https://www.spamhaus.org/drop/drop_v4.json";
export const DROP_KIND = "drop_list";
const DOC_ID = "drop_list:v4";
export const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000; // a new copy once a day
export const MIN_ATTEMPT_GAP_MS = 60 * 60 * 1000; // never more than one download attempt an hour
export const CACHE_MS = 10 * 60 * 1000; // each server re-reads the stored copy at most every 10 minutes
export const MIN_RANGES = 100; // a download with fewer ranges than this is treated as broken; the old copy is kept

const records = async () => (await connectToDatabase()).db.collection("calendar_records");

/** "1.2.3.4" -> unsigned 32-bit number, or null if it is not an IPv4 address. */
export function ipToInt(ip) {
  const m = String(ip || "").trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((x) => x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

/** "1.2.3.0/24" -> [start, end], or null. */
export function cidrToRange(cidr) {
  const m = String(cidr || "").trim().match(/^([\d.]+)\/(\d{1,2})$/);
  if (!m) return null;
  const base = ipToInt(m[1]);
  const bits = Number(m[2]);
  if (base === null || bits < 8 || bits > 32) return null; // nothing wider than a /8, so a bad line can never block half the internet
  const size = 2 ** (32 - bits);
  const start = base - (base % size);
  return [start, start + size - 1];
}

/** The list file (one JSON object per line) -> sorted, merged [start, end] ranges and the file's own record count. */
export function parseDrop(text) {
  const ranges = [];
  let declared = null;
  for (const line of String(text || "").split("\n")) {
    const s = line.trim();
    if (!s) continue;
    let o;
    try { o = JSON.parse(s); } catch { continue; }
    if (o?.type === "metadata") { declared = Number(o.records) || null; continue; }
    const r = o?.cidr && cidrToRange(o.cidr);
    if (r) ranges.push(r);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return { ranges: merged, parsed: ranges.length, declared };
}

/** True when the IPv4 address falls inside one of the sorted ranges. */
export function inRanges(ip, ranges) {
  const n = ipToInt(ip);
  if (n === null || !ranges?.length) return false;
  let lo = 0, hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (n < ranges[mid][0]) hi = mid - 1;
    else if (n > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Downloads the list and stores it. At most one attempt an hour (shared by every server). Keeps the old copy on any failure. */
export async function refreshDropList({ fetchImpl = fetch, now = Date.now(), force = false } = {}) {
  const c = await records();
  // Claim the attempt atomically so many servers starting together make one download, not many.
  const claim = await c.findOneAndUpdate(
    { _id: DOC_ID, ...(force ? {} : { $or: [{ lastAttemptAt: { $exists: false } }, { lastAttemptAt: { $lt: new Date(now - MIN_ATTEMPT_GAP_MS) } }] }) },
    { $set: { kind: DROP_KIND, lastAttemptAt: new Date(now) } },
    { upsert: false, returnDocument: "before" },
  ).catch(() => null);
  if (!claim) {
    // No record yet: create it (only one server wins the insert), or another server tried within the hour.
    try { await c.insertOne({ _id: DOC_ID, kind: DROP_KIND, ranges: [], count: 0, lastAttemptAt: new Date(now) }); }
    catch { if (!force) return { ok: false, skipped: "attempted within the last hour" }; }
  }
  try {
    const res = await fetchImpl(DROP_URL, { headers: { "User-Agent": "inaya-network-site" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`download answered ${res.status}`);
    const { ranges, parsed, declared } = parseDrop(await res.text());
    if (parsed < MIN_RANGES) throw new Error(`only ${parsed} ranges in the download`);
    if (declared && Math.abs(declared - parsed) > 5) throw new Error(`file says ${declared} ranges, read ${parsed}`);
    await c.updateOne({ _id: DOC_ID }, { $set: { kind: DROP_KIND, ranges, count: parsed, loadedAt: new Date(now), lastError: null } });
    cache = { at: now, ranges };
    return { ok: true, count: parsed, ranges: ranges.length };
  } catch (err) {
    await c.updateOne({ _id: DOC_ID }, { $set: { lastError: String(err.message || err).slice(0, 200) } }).catch(() => {});
    console.error("refreshDropList:", err.message);
    return { ok: false, error: err.message };
  }
}

let cache = { at: 0, ranges: [] };

/** The stored ranges (cached per server). On the live site a copy older than a day starts a new download. */
export async function dropRanges({ now = Date.now(), autoRefresh = Boolean(process.env.VERCEL) } = {}) {
  if (now - cache.at < CACHE_MS) return cache.ranges;
  try {
    const doc = await (await records()).findOne({ _id: DOC_ID }, { projection: { ranges: 1, loadedAt: 1 } });
    cache = { at: now, ranges: doc?.ranges || cache.ranges };
    const stale = !doc?.loadedAt || now - new Date(doc.loadedAt).getTime() > REFRESH_AFTER_MS;
    if (stale && autoRefresh) await refreshDropList({ now });
  } catch (err) {
    console.error("dropRanges:", err.message); // keep the last good copy; never block everyone on a read error
  }
  return cache.ranges;
}

/** True when the IP is inside a listed network. */
export async function isDropListed(ip, opts) {
  if (ipToInt(ip) === null) return false;
  return inRanges(ip, await dropRanges(opts));
}

/** For Admin: when the list was last loaded, how many ranges, and the last error. */
export async function dropListStatus() {
  const doc = await (await records()).findOne({ _id: DOC_ID }, { projection: { ranges: 0 } });
  return { loadedAt: doc?.loadedAt || null, count: doc?.count || 0, lastAttemptAt: doc?.lastAttemptAt || null, lastError: doc?.lastError || null };
}

/** Test helper: forget the per-server copy. */
export function resetDropCache() { cache = { at: 0, ranges: [] }; }

// src/lib/engagement/calendarSync.js -- two-way Google Calendar / Outlook sync for appointments (owner decision 8 Dec 2026).
//
// Each person connects THEIR OWN calendar (personal OAuth consent; an admin can't connect someone else's):
//   IN:  busy times from their calendar block booking slots (start/end only; titles and attendees are never kept;
//        events marked free, cancelled ones and the events Inaya itself wrote are skipped).
//   OUT: their Inaya appointments are written to that calendar as events and kept up to date: moved when rescheduled,
//        moved to the new person's calendar when reassigned, removed when cancelled.
// The ICS address options in feeds.js stay for people who don't want to connect an account.
// Tokens are encrypted (engagement crypto). Google uses the calendar.events scope; Microsoft Graph Calendars.ReadWrite.
// Setup (owner): add {APP_URL}/api/calendar-sync/callback as a redirect URI to the existing Google and Microsoft apps,
// enable the Google Calendar API, and add the scopes to the consent screen (Google reviews calendar scopes).
import { randomBytes, createHash } from "node:crypto";
import { toObjectId } from "../orgs.js";
import { engagementCollections, ensureEngagementIndexes, nowIso, normEmail, fail } from "./store.js";
import { seal, openSafe } from "./crypto.js";
import { appUrl } from "./messages.js";
import { mergeRanges } from "./icsBusy.js";
import { zonedToUtc } from "./time.js";

const WINDOW_DAYS = 90;
const SYNC_EVERY_MS = 10 * 60000;
const ACTIVE = ["PENDING", "CONFIRMED"];
const sha = (s) => createHash("sha256").update(String(s)).digest("hex");
const http = (...a) => globalThis.fetch(...a);
export const redirectUri = () => `${appUrl()}/api/calendar-sync/callback`;

export const PROVIDERS = {
  google: {
    name: "Google Calendar",
    configured: () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    authUrl: (state) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, response_type: "code", redirect_uri: redirectUri(), scope: "openid email https://www.googleapis.com/auth/calendar.events", access_type: "offline", prompt: "consent", include_granted_scopes: "true", state })}`,
    token: (params) => tokenCall("https://oauth2.googleapis.com/token", { client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, ...params }),
    account: async (at) => { const j = await api("GET", "https://openidconnect.googleapis.com/v1/userinfo", at); return j.email || null; },
  },
  microsoft: {
    name: "Outlook",
    configured: () => !!(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET),
    authUrl: (state) => `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${new URLSearchParams({ client_id: process.env.MICROSOFT_CLIENT_ID, response_type: "code", redirect_uri: redirectUri(), response_mode: "query", scope: MS_SCOPE, prompt: "select_account", state })}`,
    token: (params) => tokenCall("https://login.microsoftonline.com/common/oauth2/v2.0/token", { client_id: process.env.MICROSOFT_CLIENT_ID, client_secret: process.env.MICROSOFT_CLIENT_SECRET, scope: MS_SCOPE, ...params }),
    account: async (at) => { const j = await api("GET", "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", at); return j.mail || j.userPrincipalName || null; },
  },
};
const MS_SCOPE = "openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Calendars.ReadWrite";

async function tokenCall(url, params) {
  const r = await http(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) return { error: j.error_description || j.error || `The provider returned ${r.status}.`, revoked: j.error === "invalid_grant" };
  return { accessToken: j.access_token, refreshToken: j.refresh_token || null, expiresAt: new Date(Date.now() + (Number(j.expires_in) || 3600) * 1000).toISOString() };
}
async function api(method, url, at, body = null, extra = {}) {
  const r = await http(url, { method, headers: { Authorization: `Bearer ${at}`, ...(body ? { "Content-Type": "application/json" } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message || `Calendar provider returned ${r.status}`), { status: r.status });
  return j;
}

const availKey = (orgId, email) => ({ orgId: toObjectId(orgId), kind: "availability", staffEmail: normEmail(email) });

// ---------------------------------------------------------------- connect
/** Starts the provider's consent page for the signed-in person's own calendar. */
export async function startConnect({ orgId, membership, provider }) {
  const p = PROVIDERS[provider]; if (!p) return fail("Choose Google Calendar or Outlook.");
  if (!p.configured()) return fail(`${p.name} sync isn't set up on this server yet.`, 503);
  await ensureEngagementIndexes();
  const state = randomBytes(24).toString("base64url");
  const { calendar } = await engagementCollections();
  await calendar.updateOne(availKey(orgId, membership.email), { $set: { syncState: { hash: sha(state), provider, expiresAt: new Date(Date.now() + 10 * 60000) }, updatedAt: nowIso() }, $setOnInsert: { createdAt: nowIso(), timeZone: "UTC" } }, { upsert: true });
  return { url: p.authUrl(state) };
}

/** OAuth callback: single-use state, code exchange, account check, then a first sync. */
export async function completeConnect({ state, code, error }) {
  if (!state) return fail("Missing state.");
  const { calendar } = await engagementCollections();
  const doc = await calendar.findOneAndUpdate({ kind: "availability", "syncState.hash": sha(state) }, { $unset: { syncState: "" } });
  const d = doc?.value !== undefined ? doc.value : doc;
  if (!d || new Date(d.syncState.expiresAt) < new Date()) return fail("This link has expired. Connect your calendar again.", 400);
  if (error || !code) return fail(error === "access_denied" ? "You didn't allow access, so nothing was connected." : `The provider refused: ${error || "no code"}.`);
  const provider = d.syncState.provider; const p = PROVIDERS[provider];
  const t = await p.token({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  if (t.error) return fail(`Couldn't connect: ${t.error}`);
  let account = null; try { account = await p.account(t.accessToken); } catch { /* shown as unknown */ }
  await calendar.updateOne({ _id: d._id }, { $set: { sync: { provider, account, tokensSealed: seal(JSON.stringify(t)), connectedAt: nowIso(), lastSyncAt: null, lastError: null }, updatedAt: nowIso() } });
  await calendar.updateMany({ orgId: d.orgId, kind: "appointment", staffEmail: d.staffEmail, end: { $gt: new Date() } }, { $unset: { "extSync.pushedAt": "" } }); // push existing appointments
  const first = await syncPerson({ ...d, sync: { provider, tokensSealed: seal(JSON.stringify(t)) } });
  return { connected: true, provider, account, orgId: String(d.orgId), ...first };
}

export async function disconnect({ orgId, membership }) {
  const { calendar } = await engagementCollections();
  const d = await calendar.findOne(availKey(orgId, membership.email));
  if (!d?.sync) return { connected: false };
  // remove the events Inaya wrote, best effort, so the person's calendar isn't left with stale copies
  try {
    const at = await accessToken(d);
    const rows = await calendar.find({ orgId: d.orgId, kind: "appointment", "extSync.email": d.staffEmail, "extSync.eventId": { $type: "string" } }).limit(500).toArray();
    for (const a of rows) { await removeEvent(d.sync.provider, at, a.extSync.eventId).catch(() => {}); }
    if (d.sync.provider === "google") await http(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(at)}`, { method: "POST" }).catch(() => {});
  } catch { /* token already dead */ }
  await calendar.updateMany({ orgId: d.orgId, kind: "appointment", "extSync.email": d.staffEmail }, { $unset: { extSync: "" } });
  await calendar.updateOne({ _id: d._id }, { $unset: { sync: "", syncedBusy: "" }, $set: { updatedAt: nowIso() } });
  return { connected: false };
}

export function syncView(d) {
  return d?.sync ? { connected: true, provider: d.sync.provider, name: PROVIDERS[d.sync.provider]?.name, account: d.sync.account || null, lastSyncAt: d.sync.lastSyncAt || null, lastError: d.sync.lastError || null, busyBlocks: (d.syncedBusy || []).length } : { connected: false, available: Object.entries(PROVIDERS).filter(([, p]) => p.configured()).map(([k]) => k) };
}

async function accessToken(d) {
  const { calendar } = await engagementCollections();
  let t; try { t = JSON.parse(openSafe(d.sync.tokensSealed) || "null"); } catch { t = null; }
  if (!t) throw new Error("The saved connection can't be read. Connect your calendar again.");
  if (new Date(t.expiresAt).getTime() - 120000 > Date.now()) return t.accessToken;
  if (!t.refreshToken) throw new Error("The connection has expired. Connect your calendar again.");
  const n = await PROVIDERS[d.sync.provider].token({ grant_type: "refresh_token", refresh_token: t.refreshToken });
  if (n.error) throw new Error(n.revoked ? "Access was removed in your calendar account. Connect it again." : `Couldn't refresh access: ${n.error}`);
  const next = { ...n, refreshToken: n.refreshToken || t.refreshToken };
  await calendar.updateOne({ _id: d._id }, { $set: { "sync.tokensSealed": seal(JSON.stringify(next)) } });
  return next.accessToken;
}

// ---------------------------------------------------------------- IN: busy times
const MARK = "inayaAppointmentId";
export async function readBusy(provider, at, { from, to, timeZone = "UTC" }) {
  const busy = [];
  if (provider === "google") {
    let page = null, n = 0;
    do {
      const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", maxResults: "2500", fields: "items(id,status,transparency,start,end,extendedProperties),nextPageToken", ...(page ? { pageToken: page } : {}) });
      const j = await api("GET", `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, at);
      for (const e of j.items || []) {
        if (e.status === "cancelled" || e.transparency === "transparent" || e.extendedProperties?.private?.[MARK]) continue;
        const s = e.start?.dateTime ? new Date(e.start.dateTime) : e.start?.date ? zonedToUtc(e.start.date, "00:00", timeZone) : null;
        const f = e.end?.dateTime ? new Date(e.end.dateTime) : e.end?.date ? zonedToUtc(e.end.date, "00:00", timeZone) : null;
        if (s && f && f > s) busy.push({ start: s.toISOString(), end: f.toISOString() });
      }
      page = j.nextPageToken || null;
    } while (page && ++n < 10);
  } else {
    let url = `https://graph.microsoft.com/v1.0/me/calendarView?${new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $select: "id,showAs,isCancelled,start,end,transactionId", $top: "500" })}`; let n = 0;
    while (url && n++ < 10) {
      const j = await api("GET", url, at, null, { Prefer: 'outlook.timezone="UTC"' });
      for (const e of j.value || []) {
        if (e.isCancelled || e.showAs === "free" || String(e.transactionId || "").startsWith("inaya-")) continue;
        const s = new Date(`${String(e.start?.dateTime).replace(/Z?$/, "Z")}`), f = new Date(`${String(e.end?.dateTime).replace(/Z?$/, "Z")}`);
        if (f > s) busy.push({ start: s.toISOString(), end: f.toISOString() });
      }
      url = j["@odata.nextLink"] || null;
    }
  }
  return mergeRanges(busy).slice(0, 3000);
}

// ---------------------------------------------------------------- OUT: appointments as events
const eventHash = (a) => sha([a.start?.toISOString?.() || a.start, a.end?.toISOString?.() || a.end, a.status, a.typeName, a.customer?.name, a.location?.joinLink || a.location?.detail || ""].join("|"));
function eventBody(provider, a) {
  const title = `${a.status === "PENDING" ? "(to confirm) " : ""}${a.typeName}: ${a.customer?.name || "customer"}`;
  const where = a.location?.joinLink || a.location?.detail || "";
  const note = `Booked in Inaya. Manage it at ${appUrl()}/business?view=appointments&appointment=${a._id}`;
  const s = new Date(a.start).toISOString(), e = new Date(a.end).toISOString();
  return provider === "google"
    ? { summary: title, description: note, location: where || undefined, start: { dateTime: s }, end: { dateTime: e }, extendedProperties: { private: { [MARK]: String(a._id) } } }
    : { subject: title, body: { contentType: "text", content: note }, location: where ? { displayName: where } : undefined, start: { dateTime: s.slice(0, 19), timeZone: "UTC" }, end: { dateTime: e.slice(0, 19), timeZone: "UTC" }, transactionId: `inaya-${a._id}` };
}
async function writeEvent(provider, at, a, eventId) {
  const body = eventBody(provider, a);
  const base = provider === "google" ? "https://www.googleapis.com/calendar/v3/calendars/primary/events" : "https://graph.microsoft.com/v1.0/me/events";
  if (eventId) { try { await api("PATCH", `${base}/${encodeURIComponent(eventId)}`, at, body); return eventId; } catch (e) { if (![404, 410].includes(e.status)) throw e; } }
  const j = await api("POST", base, at, body);
  return j.id;
}
async function removeEvent(provider, at, eventId) {
  const base = provider === "google" ? "https://www.googleapis.com/calendar/v3/calendars/primary/events" : "https://graph.microsoft.com/v1.0/me/events";
  try { await api("DELETE", `${base}/${encodeURIComponent(eventId)}`, at); } catch (e) { if (![404, 410].includes(e.status)) throw e; }
}

/** Syncs one person both ways. Never throws; the error is saved on the connection and shown to them. */
export async function syncPerson(d, { now = new Date() } = {}) {
  const { calendar } = await engagementCollections();
  const stats = { busyBlocks: 0, written: 0, removed: 0 };
  try {
    const at = await accessToken(d);
    stats.busyBlocks = (await (async () => { const b = await readBusy(d.sync.provider, at, { from: now, to: new Date(now.getTime() + WINDOW_DAYS * 86400000), timeZone: d.timeZone || "UTC" }); await calendar.updateOne({ _id: d._id }, { $set: { syncedBusy: b } }); return b; })()).length;
    // appointments of this person changed since last pushed, plus ones that used to be theirs (reassigned away)
    const rows = await calendar.find({ orgId: d.orgId, kind: "appointment", end: { $gt: new Date(now.getTime() - 86400000) }, $or: [{ staffEmail: d.staffEmail }, { "extSync.email": d.staffEmail }] }).limit(1000).toArray();
    for (const a of rows) {
      const mine = a.staffEmail === d.staffEmail && ACTIVE.includes(a.status);
      const x = a.extSync?.email === d.staffEmail ? a.extSync : null;
      if (mine) {
        const h = eventHash(a);
        if (x?.eventId && x.hash === h) continue;
        const id = await writeEvent(d.sync.provider, at, a, x?.eventId || null);
        await calendar.updateOne({ _id: a._id }, { $set: { extSync: { email: d.staffEmail, provider: d.sync.provider, eventId: id, hash: h, pushedAt: nowIso() } } });
        stats.written++;
      } else if (x?.eventId) {
        await removeEvent(d.sync.provider, at, x.eventId);
        await calendar.updateOne({ _id: a._id, "extSync.email": d.staffEmail }, { $unset: { extSync: "" } });
        stats.removed++;
      }
    }
    await calendar.updateOne({ _id: d._id }, { $set: { "sync.lastSyncAt": nowIso(), "sync.lastError": null } });
  } catch (e) {
    await calendar.updateOne({ _id: d._id }, { $set: { "sync.lastSyncAt": nowIso(), "sync.lastError": String(e?.message || e).slice(0, 300) } });
    return { ...stats, error: String(e?.message || e).slice(0, 300) };
  }
  return stats;
}

export async function syncNow({ orgId, membership }) {
  const { calendar } = await engagementCollections();
  const d = await calendar.findOne({ ...availKey(orgId, membership.email), sync: { $exists: true } });
  if (!d) return fail("No calendar account is connected.", 404);
  return syncPerson(d);
}

/** Called after an appointment is booked, moved, reassigned or cancelled: syncs the people involved straight away. */
export async function syncAppointmentPeople(orgId, emails) {
  try {
    const { calendar } = await engagementCollections();
    const list = [...new Set((emails || []).filter(Boolean).map(normEmail))];
    if (!list.length) return;
    const docs = await calendar.find({ orgId: toObjectId(orgId), kind: "availability", staffEmail: { $in: list }, sync: { $exists: true } }).toArray();
    for (const d of docs) await syncPerson(d);
  } catch (e) { console.error("calendar sync after change failed:", e.message); }
}

/** Cron: everyone connected, at most every 10 minutes. */
export async function syncDueCalendars({ limit = 40, now = new Date() } = {}) {
  const { calendar } = await engagementCollections();
  const cut = new Date(now.getTime() - SYNC_EVERY_MS).toISOString();
  const due = await calendar.find({ kind: "availability", sync: { $exists: true }, $or: [{ "sync.lastSyncAt": null }, { "sync.lastSyncAt": { $lt: cut } }] }).limit(limit).toArray();
  let ok = 0, failed = 0;
  for (const d of due) { const r = await syncPerson(d, { now }); if (r.error) failed++; else ok++; }
  return { checked: due.length, ok, failed };
}

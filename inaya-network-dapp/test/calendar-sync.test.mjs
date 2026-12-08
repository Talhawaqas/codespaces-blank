// test/calendar-sync.test.mjs -- two-way Google Calendar / Outlook sync (calendarSync.js) against in-memory fake providers:
// consent round trip with single-use state, busy times in (free, cancelled and our own events skipped), appointments out,
// moved on reschedule, moved between people on reassignment, removed on cancel, token refresh, and disconnect cleanup.
import test from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";

process.env.GOOGLE_CLIENT_ID ||= "gid"; process.env.GOOGLE_CLIENT_SECRET ||= "gsecret";
process.env.MICROSOFT_CLIENT_ID ||= "mid"; process.env.MICROSOFT_CLIENT_SECRET ||= "msecret";
const { connectToDatabase } = await import("../src/lib/mongodb.js");
const CS = await import("../src/lib/engagement/calendarSync.js");
const { db } = await connectToDatabase();
const cal = db.collection("calendar_records");
const orgId = new ObjectId(); const ORG = String(orgId);
const ana = "ana@test.invalid", bo = "bo@test.invalid";
const H = 3600000; const t0 = new Date(Math.ceil(Date.now() / H) * H + 24 * H);

// ---- fake providers
const G = { events: new Map(), n: 0, tokenCalls: 0, external: [] }; const M = { events: new Map(), n: 0, external: [] };
const ok = (j, s = 200) => new Response(s === 204 ? null : JSON.stringify(j), { status: s });
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, init = {}) => {
  const url = new URL(String(u)); const m = init.method || "GET"; const body = init.body && typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : null;
  if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") { G.tokenCalls++; const p = new URLSearchParams(init.body); return p.get("code") === "bad" ? ok({ error: "invalid_grant" }, 400) : ok({ access_token: `g-at-${G.tokenCalls}`, refresh_token: p.get("grant_type") === "authorization_code" ? "g-rt" : undefined, expires_in: 3600 }); }
  if (url.host === "oauth2.googleapis.com" && url.pathname === "/revoke") return ok({});
  if (url.host === "login.microsoftonline.com") return ok({ access_token: "m-at", refresh_token: "m-rt", expires_in: 3600 });
  if (url.host === "openidconnect.googleapis.com") return ok({ email: "ana.personal@gmail.test" });
  if (url.host === "graph.microsoft.com" && url.pathname === "/v1.0/me") return ok({ mail: "bo@outlook.test" });
  if (url.host === "www.googleapis.com") {
    assert.match(init.headers.Authorization, /^Bearer g-at-/);
    const id = decodeURIComponent(url.pathname.split("/events/")[1] || "");
    if (m === "GET") return ok({ items: [...G.external, ...[...G.events.values()]] });
    if (m === "POST") { const e = { ...body, id: `g${++G.n}`, status: "confirmed" }; G.events.set(e.id, e); return ok(e); }
    if (!G.events.has(id)) return ok({ error: { message: "Not Found" } }, 404);
    if (m === "PATCH") { G.events.set(id, { ...G.events.get(id), ...body }); return ok(G.events.get(id)); }
    if (m === "DELETE") { G.events.delete(id); return ok(null, 204); }
  }
  if (url.host === "graph.microsoft.com") {
    const id = decodeURIComponent(url.pathname.split("/events/")[1] || "");
    if (url.pathname.endsWith("/calendarView")) return ok({ value: [...M.external, ...[...M.events.values()]] });
    if (m === "POST") { const e = { ...body, id: `m${++M.n}` }; M.events.set(e.id, e); return ok(e, 201); }
    if (!M.events.has(id)) return ok({ error: { message: "ErrorItemNotFound" } }, 404);
    if (m === "PATCH") { M.events.set(id, { ...M.events.get(id), ...body }); return ok(M.events.get(id)); }
    if (m === "DELETE") { M.events.delete(id); return ok(null, 204); }
  }
  return realFetch(u, init);
};

const member = (email) => ({ email, role: "MEMBER", calendarRole: "STAFF" });
const connect = async (email, provider, code = "c1") => {
  const s = await CS.startConnect({ orgId: ORG, membership: member(email), provider });
  const state = new URL(s.url).searchParams.get("state");
  return { state, r: await CS.completeConnect({ state, code }) };
};
const appt = async (staffEmail, startH, extra = {}) => (await cal.insertOne({ orgId, kind: "appointment", typeName: "Consultation", staffEmail, status: "CONFIRMED", start: new Date(t0.getTime() + startH * H), end: new Date(t0.getTime() + (startH + 1) * H), customer: { name: "Cara Client", email: "cara@test.invalid" }, location: { kind: "phone", detail: "Phone call" }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...extra })).insertedId;

test.after(async () => { globalThis.fetch = realFetch; await cal.deleteMany({ orgId }); });

test("connect: single-use state, consent declined, own account only", async () => {
  assert.equal((await CS.startConnect({ orgId: ORG, membership: member(ana), provider: "yahoo" })).status, 400);
  const s = await CS.startConnect({ orgId: ORG, membership: member(ana), provider: "google" });
  assert.match(s.url, /calendar\.events/);
  const state = new URL(s.url).searchParams.get("state");
  assert.match((await CS.completeConnect({ state, error: "access_denied" })).error, /didn't allow/);
  assert.match((await CS.completeConnect({ state, code: "x" })).error, /expired/, "a state works once");
  const doc = await cal.findOne({ orgId, kind: "availability", staffEmail: ana });
  assert.equal(doc.sync, undefined);
});

test("two-way: busy in, appointments out, reschedule, reassign, cancel, refresh, disconnect", async () => {
  G.external.push({ id: "x1", status: "confirmed", start: { dateTime: new Date(t0.getTime() + 5 * H).toISOString() }, end: { dateTime: new Date(t0.getTime() + 6 * H).toISOString() } });
  G.external.push({ id: "x2", status: "confirmed", transparency: "transparent", start: { dateTime: new Date(t0.getTime() + 7 * H).toISOString() }, end: { dateTime: new Date(t0.getTime() + 8 * H).toISOString() } });
  G.external.push({ id: "x3", status: "cancelled", start: { dateTime: new Date(t0.getTime() + 9 * H).toISOString() }, end: { dateTime: new Date(t0.getTime() + 10 * H).toISOString() } });
  M.external.push({ id: "y1", showAs: "busy", start: { dateTime: new Date(t0.getTime() + 2 * H).toISOString().slice(0, 19) }, end: { dateTime: new Date(t0.getTime() + 3 * H).toISOString().slice(0, 19) } });
  const a1 = await appt(ana, 1);
  const { r } = await connect(ana, "google");
  assert.equal(r.connected, true, r.error); assert.equal(r.account, "ana.personal@gmail.test");
  assert.equal(r.written, 1, "existing appointments are written on connect");
  let av = await cal.findOne({ orgId, kind: "availability", staffEmail: ana });
  assert.equal(av.syncedBusy.length, 1, "only the real busy event: free, cancelled and our own event are skipped");
  assert.ok(!JSON.stringify(av).includes("g-rt"), "tokens are stored encrypted");
  const ev = [...G.events.values()][0];
  assert.equal(ev.summary, "Consultation: Cara Client"); assert.equal(ev.extendedProperties.private.inayaAppointmentId, String(a1));
  assert.ok(!JSON.stringify(ev).includes("cara@test.invalid"), "the customer's email isn't copied into the calendar");

  // nothing changed: nothing written
  assert.equal((await CS.syncPerson(av)).written, 0);
  // reschedule
  await cal.updateOne({ _id: a1 }, { $set: { start: new Date(t0.getTime() + 3 * H), end: new Date(t0.getTime() + 4 * H) } });
  assert.equal((await CS.syncPerson(av)).written, 1);
  assert.equal(G.events.size, 1); assert.equal([...G.events.values()][0].start.dateTime, new Date(t0.getTime() + 3 * H).toISOString());

  // Bo connects Outlook; the appointment is reassigned to Bo
  const b = await connect(bo, "microsoft");
  assert.equal(b.r.account, "bo@outlook.test");
  const avB = await cal.findOne({ orgId, kind: "availability", staffEmail: bo });
  assert.equal(avB.syncedBusy.length, 1);
  await cal.updateOne({ _id: a1 }, { $set: { staffEmail: bo } });
  await CS.syncAppointmentPeople(ORG, [ana, bo]);
  assert.equal(G.events.size, 0, "removed from Ana's calendar");
  assert.equal(M.events.size, 1, "added to Bo's");
  assert.equal([...M.events.values()][0].transactionId, `inaya-${a1}`);
  // cancel
  await cal.updateOne({ _id: a1 }, { $set: { status: "CANCELLED" } });
  await CS.syncAppointmentPeople(ORG, [bo]);
  assert.equal(M.events.size, 0, "a cancelled appointment leaves the calendar");

  // expired access token is refreshed with the refresh token
  const a2 = await appt(ana, 10);
  av = await cal.findOne({ orgId, kind: "availability", staffEmail: ana });
  const { seal } = await import("../src/lib/engagement/crypto.js");
  await cal.updateOne({ _id: av._id }, { $set: { "sync.tokensSealed": seal(JSON.stringify({ accessToken: "g-at-old", refreshToken: "g-rt", expiresAt: new Date(Date.now() - 1000).toISOString() })) } });
  const before = G.tokenCalls;
  const s2 = await CS.syncPerson(await cal.findOne({ _id: av._id }));
  assert.equal(s2.error, undefined, s2.error); assert.equal(G.tokenCalls, before + 1); assert.equal(s2.written, 1);
  // the cron picks up people not synced for 10 minutes
  const due = await CS.syncDueCalendars({ now: new Date(Date.now() + 11 * 60000) });
  assert.ok(due.checked >= 2);

  // disconnect removes the events Inaya wrote and the stored tokens
  assert.equal(G.events.size, 1);
  await CS.disconnect({ orgId: ORG, membership: member(ana) });
  assert.equal(G.events.size, 0);
  av = await cal.findOne({ _id: av._id });
  assert.equal(av.sync, undefined); assert.equal(av.syncedBusy, undefined);
  assert.equal((await cal.findOne({ _id: a2 })).extSync, undefined);
});

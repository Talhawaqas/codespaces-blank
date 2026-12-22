// src/lib/workforce/offers.js -- an open shift offered to people who are free (ERX: "empty shift offered to free staff, filled").
//
// Kind `w_offer` in calendar_records. A manager's approved action creates ONE offer with one or more slots (from, to, places).
// The people it was offered to see it on Time & Rota and take a place with one tap: first come, first served. Every check the
// rota makes (another shift, approved leave, branch) runs again at that moment. A taken place becomes a normal published shift
// that the person already acknowledged. Nobody is ever put on a shift without saying yes.
import { getOrgCollections } from "../orgs.js";
import { ccol, oid, sid, fail, nowIso, audit } from "../commerce/store.js";
import { allowedLocation } from "./scope.js";
import { K, shiftChecks, shiftView, getTimeSettings, isMgr } from "./time.js";
import { ensureOperationIndexes, isDuplicateOperation } from "../operations.js";

export const OFFER = "w_offer";
const H = 3600000;
const lower = (v) => String(v || "").toLowerCase();
const left = (o) => o.slots.reduce((n, s) => n + Math.max(0, s.places - s.taken.length), 0);

/** Everyone who works at this branch and is free for all of the time asked: no other shift, not away, not unavailable, no overtime. */
export async function freeStaff({ orgId, locationId, slots, max = 30 }) {
  const { orgMembers, employees, leaveRequests } = await getOrgCollections(); const o = oid(orgId); const c = await ccol(); const settings = await getTimeSettings(orgId); if (!slots.length) return [];
  const first = slots.map((s) => s.start).sort()[0]; const last = slots.map((s) => s.end).sort().at(-1); const back = new Date(Date.parse(first) - 90 * 24 * H).toISOString();
  const recent = new Set(await c.distinct("email", { orgId: o, kind: K.shift, locationId: oid(locationId), status: { $ne: "CANCELLED" }, start: { $gte: back } }));
  const team = (await orgMembers.find({ orgId: o, status: "active" }).sort({ joinedAt: 1, _id: 1 }).limit(1000).toArray()).filter((m) => allowedLocation(m, locationId) && ((m.locationIds || []).some((id) => sid(id) === sid(locationId)) || recent.has(m.email))).filter((m) => m.role === "member" && !isMgr(m));
  if (!team.length) return []; const mails = team.map((m) => m.email); const monday = new Date(first); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7)); monday.setUTCHours(0, 0, 0, 0); const sunday = new Date(monday.getTime() + 7 * 24 * H).toISOString();
  const [shifts, away, people] = await Promise.all([
    c.find({ orgId: o, kind: K.shift, email: { $in: mails }, status: { $ne: "CANCELLED" }, start: { $lt: sunday > last ? sunday : last }, end: { $gt: monday.toISOString() } }).toArray(),
    c.find({ orgId: o, kind: K.avail, email: { $in: mails }, available: false, start: { $lt: last }, end: { $gt: first } }).toArray(),
    employees.find({ orgId: o, memberEmail: { $in: mails }, deletedAt: null }, { projection: { memberEmail: 1 } }).toArray() ]);
  const leave = people.length ? await leaveRequests.find({ orgId: o, status: "APPROVED", employeeId: { $in: people.map((e) => e._id) }, startDate: { $lte: last.slice(0, 10) + "~" }, endDate: { $gte: first.slice(0, 10) } }).toArray() : []; const mailOf = new Map(people.map((e) => [sid(e._id), e.memberEmail]));
  const off = new Set([...away.map((a) => a.email), ...leave.map((l) => mailOf.get(sid(l.employeeId)))]); const longest = Math.max(...slots.map((s) => (Date.parse(s.end) - Date.parse(s.start)) / H));
  return team.filter((m) => {
    if (off.has(m.email)) return false; const own = shifts.filter((s) => s.email === m.email); if (own.some((s) => s.start < last && s.end > first)) return false;
    const week = own.filter((s) => s.start >= monday.toISOString() && s.start < sunday).reduce((n, s) => n + (Date.parse(s.end) - Date.parse(s.start)) / H, 0); return week + longest <= settings.weeklyOvertimeHours;
  }).slice(0, max).map((m) => ({ email: m.email, name: m.name || m.email }));
}

export async function createOffer({ orgId, actorEmail, locationId, date, slots, to, operationId, origin = null }) {
  const { warehouses } = await getOrgCollections(); const w = await warehouses.findOne({ _id: oid(locationId), orgId: oid(orgId) }); if (!w) return fail("Branch not found.", 404);
  if (!slots?.length || !to?.length) return fail("Choose the hours and the people."); await ensureOperationIndexes(); const c = await ccol(); const now = nowIso();
  const prior = operationId ? await c.findOne({ orgId: oid(orgId), kind: OFFER, operationId }) : null; if (prior) return { offer: prior, duplicate: true };
  const doc = { orgId: oid(orgId), kind: OFFER, locationId: w._id, branch: w.name, date, slots: slots.map((s) => ({ start: s.start, end: s.end, places: s.places, taken: [] })), to: to.map(lower), declined: [], status: "OPEN", createdBy: actorEmail, createdAt: now, updatedAt: now, ...(operationId ? { operationId } : {}), ...(origin ? { origin } : {}) };
  try { doc._id = (await c.insertOne(doc)).insertedId; } catch (e) { if (operationId && isDuplicateOperation(e)) return { offer: await c.findOne({ orgId: oid(orgId), operationId }), duplicate: true }; throw e; }
  await audit({ orgId, actorEmail, recordType: "SHIFT_OFFER", recordId: doc._id, action: "SHIFT_OFFERED", metadata: { branch: w.name, date, people: to.length, places: left(doc) } }); return { offer: doc };
}

const view = (o, email) => ({ id: sid(o._id), branch: o.branch, date: o.date, status: o.status, slots: o.slots.map((s, i) => ({ index: i, start: s.start, end: s.end, places: s.places, left: Math.max(0, s.places - s.taken.length), mine: s.taken.some((t) => t.email === email) })), declined: o.declined.includes(email) });
/** The open shifts one person can still take. */
export async function myOffers({ orgId, membership }) {
  const c = await ccol(); const me = lower(membership.email); const rows = await c.find({ orgId: oid(orgId), kind: OFFER, status: "OPEN", to: me, declined: { $ne: me } }).sort({ date: 1 }).limit(50).toArray(); const now = nowIso();
  return { offers: rows.filter((o) => o.slots.some((s) => s.start > now)).map((o) => view(o, me)).filter((o) => o.slots.some((s) => s.left > 0 && !s.mine)) };
}
export async function declineOffer({ orgId, membership, id }) {
  const c = await ccol(); const me = lower(membership.email); const r = await c.updateOne({ _id: oid(id), orgId: oid(orgId), kind: OFFER, to: me }, { $addToSet: { declined: me }, $set: { updatedAt: nowIso() } }); return r.matchedCount ? { ok: true } : fail("This shift isn't offered to you.", 404);
}

/** Take one place. The place is claimed first (one conditional update), then the shift is written; if that fails the place is given back. */
export async function acceptOffer({ orgId, membership, id, slot = 0 }) {
  const c = await ccol(); const o = oid(orgId); const me = lower(membership.email); const cur = await c.findOne({ _id: oid(id), orgId: o, kind: OFFER, to: me }); if (!cur) return fail("This shift isn't offered to you.", 404);
  const i = Number(slot); const s = cur.slots[i]; if (!Number.isInteger(i) || !s) return fail("Choose one of the times.", 400); const operationId = `offer:${sid(cur._id)}:${i}:${sid(membership._id) || me.replace(/[^a-z0-9]/g, "-")}`.slice(0, 120);
  const mine = await c.findOne({ orgId: o, kind: K.shift, operationId }); if (mine && mine.status !== "CANCELLED") return { shift: shiftView(mine), duplicate: true };
  if (cur.status !== "OPEN") return fail(cur.status === "FILLED" ? "Someone else was faster: this shift is filled." : "This shift isn't open any more.", 409, "CLOSED"); if (s.start <= nowIso()) return fail("This shift has already started.", 409, "STARTED");
  // the rota may have been filled another way in the meantime
  if (cur.origin && await coveredNow(c, o, cur, s)) { await close(c, cur, "COVERED"); return fail("The rota already has enough people then. Thank you anyway.", 409, "COVERED"); }
  const chk = await shiftChecks(orgId, { email: me, locationId: sid(cur.locationId), start: s.start, end: s.end }); if (chk.error) return fail(chk.error.replace(me, "You").replace("You already has", "You already have").replace("You is ", "You are ").replace("You isn't", "You aren't"), 409, "SHIFT_CONFLICT");
  const at = nowIso(); const claimed = await c.findOneAndUpdate({ _id: cur._id, status: "OPEN", [`slots.${i}.taken.email`]: { $ne: me }, [`slots.${i}.taken.${s.places - 1}`]: { $exists: false } }, { $push: { [`slots.${i}.taken`]: { email: me, at } }, $set: { updatedAt: at } }, { returnDocument: "after" });
  if (!claimed) return fail("Someone else was faster: this shift is filled.", 409, "CLOSED");
  const shift = { orgId: o, kind: K.shift, email: me, locationId: cur.locationId, start: s.start, end: s.end, role: null, note: "Open shift, taken by the person", status: "ACKNOWLEDGED", publishedAt: at, publishedBy: cur.createdBy, acknowledgedAt: at, history: [{ at, by: me, change: "accepted an open shift" }], createdBy: cur.createdBy, createdAt: at, operationId, offerId: cur._id };
  try { shift._id = (await c.insertOne(shift)).insertedId; }
  catch (e) { if (isDuplicateOperation(e)) { await c.updateOne({ _id: cur._id }, { $pull: { [`slots.${i}.taken`]: { email: me } } }); return fail("You had this shift and it was cancelled. Ask your manager.", 409, "CANCELLED"); } await c.updateOne({ _id: cur._id }, { $pull: { [`slots.${i}.taken`]: { email: me } } }); throw e; }
  // two shifts taken at the same second must not overlap: the later one gives way
  const clash = await c.findOne({ orgId: o, kind: K.shift, email: me, _id: { $lt: shift._id }, status: { $ne: "CANCELLED" }, start: { $lt: s.end }, end: { $gt: s.start } });
  if (clash) { await c.deleteOne({ _id: shift._id }); await c.updateOne({ _id: cur._id }, { $pull: { [`slots.${i}.taken`]: { email: me } } }); return fail("You already have a shift then.", 409, "SHIFT_CONFLICT"); }
  if (!left(claimed)) await close(c, claimed, "FILLED");
  await audit({ orgId, actorEmail: me, recordType: "SHIFT", recordId: shift._id, action: "OPEN_SHIFT_ACCEPTED", metadata: { offer: sid(cur._id), date: cur.date } }); return { shift: shiftView(shift) };
}
const close = (c, o, status) => c.updateOne({ _id: o._id, status: "OPEN" }, { $set: { status, closedAt: nowIso(), updatedAt: nowIso() } });
/** Enough people on the rota for these hours, whoever put them there. */
async function coveredNow(c, o, offer, s) {
  const day = new Date(`${offer.date}T12:00:00Z`).getUTCDay(); const base = Date.parse(`${offer.date}T00:00:00Z`); const at = (h) => new Date(base + h * H).toISOString(); const needs = (await c.find({ orgId: o, kind: K.need, locationId: offer.locationId, weekday: day }).toArray()).filter((n) => at(n.fromHour) < s.end && at(n.toHour) > s.start); if (!needs.length) return true;
  const shifts = await c.find({ orgId: o, kind: K.shift, locationId: offer.locationId, status: { $ne: "CANCELLED" }, start: { $lt: s.end }, end: { $gt: s.start } }).toArray(); const { employees, leaveRequests } = await getOrgCollections(); const people = await employees.find({ orgId: o, memberEmail: { $in: shifts.map((x) => x.email) }, deletedAt: null }, { projection: { memberEmail: 1 } }).toArray();
  const leave = people.length ? await leaveRequests.find({ orgId: o, status: "APPROVED", employeeId: { $in: people.map((e) => e._id) }, startDate: { $lte: `${offer.date}~` }, endDate: { $gte: offer.date } }).toArray() : []; const away = new Set(leave.map((l) => people.find((p) => sid(p._id) === sid(l.employeeId))?.memberEmail)); const here = shifts.filter((x) => !away.has(x.email));
  return needs.every((n) => here.filter((x) => x.start < at(n.toHour) && x.end > at(n.fromHour)).length >= n.staff);
}
/** Where an offer stands, for the action that made it. Closes one whose hours have passed. */
export async function offerState({ orgId, id }) {
  const c = await ccol(); const o = await c.findOne({ _id: oid(id), orgId: oid(orgId), kind: OFFER }); if (!o) return null;
  if (o.status === "OPEN" && o.slots.every((s) => s.end <= nowIso())) { await close(c, o, "EXPIRED"); o.status = "EXPIRED"; }
  const places = o.slots.reduce((n, s) => n + s.places, 0); return { status: o.status, places, taken: places - left(o), people: o.to.length, declined: o.declined.length, createdAt: o.createdAt };
}
/** The rota was put in order another way: nobody should still be able to take the shift. */
export const closeOffer = async ({ orgId, id, status = "COVERED" }) => { const c = await ccol(); const o = await c.findOne({ _id: oid(id), orgId: oid(orgId), kind: OFFER }); if (o) await close(c, o, status); };


// src/lib/workforce/machine.js -- brings the scans of an attendance machine into the time clock (time.js).
//   w_machine  which person a machine number belongs to, per branch     w_import  one import: file, counts, who; can be undone
// Rules: a look first, then the import; the server reads the file again for the import. The same file twice adds nothing. Nobody
// imports their own hours, except the owner, and then the history says so. A day on which somebody already used the clock in the app is left alone. Corrections stay as they are.
import { createHash } from "node:crypto";
import { getOrgCollections } from "../orgs.js";
import { ccol, oid, sid, clean, fail, nowIso, audit } from "../commerce/store.js";
import { allowedLocation, denyLocation, scopeFilter } from "./scope.js";
import { zonedToUtc } from "../engagement/time.js";
import { ensure, isMgr, K, NEXT } from "./time.js";
import { readMachineFile } from "./machineFile.js";

export const MACHINE = "w_machine"; export const IMPORT = "w_import"; const DAY = 86400000; const low = (e) => String(e || "").toLowerCase(); const h = (...p) => createHash("sha256").update(p.join("|")).digest("hex"); const numKey = (no) => (/^\d+$/.test(no) ? String(BigInt(no)) : no.toLowerCase()); // 007 and 7 are the same person
const next = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + DAY).toISOString().slice(0, 10);

/** Reads the file, finds the people and decides for every scan what happens. Saves nothing. */
async function plan({ orgId, membership, actorEmail, input }) {
  if (!isMgr(membership)) return fail("Only a manager can import attendance.", 403); const { locationId, text, timeZone } = input; if (!oid(locationId) || !allowedLocation(membership, locationId)) return denyLocation(); const { warehouses, orgMembers } = await getOrgCollections(); if (!(await warehouses.findOne({ _id: oid(locationId), orgId: oid(orgId) }))) return fail("Branch not found.", 404);
  try { if (typeof timeZone !== "string" || !timeZone) throw 0; new Intl.DateTimeFormat("en", { timeZone }); } catch { return fail("Choose the time zone of the machine."); } const order = input.order || null; if (order && !["DMY", "MDY"].includes(order)) return fail("Choose how the dates are written."); const mode = input.mode || "AUTO"; if (!["AUTO", "MARKED", "FIRST_LAST"].includes(mode)) return fail("Choose how the machine marks in and out.");
  const cut = input.dayStart === undefined ? "04:00" : input.dayStart; if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(cut))) return fail("The start of the day is a time like 04:00.");
  const file = readMachineFile(text, { order }); if (file.error) return fail(file.error); if (file.needOrder) return { needOrder: true };
  const c = await ccol(); const org = oid(orgId); const loc = oid(locationId); const maps = new Map((await c.find({ orgId: org, kind: MACHINE, locationId: loc }).toArray()).map((x) => [x.no, x.email])); const members = await orgMembers.find({ orgId: org, status: "active" }, { projection: { email: 1, name: 1, role: 1, locationIds: 1, departmentIds: 1, managedDepartmentIds: 1, commerceRole: 1, hrRole: 1 } }).toArray(); const who = new Map(members.map((m) => [low(m.email), m]));
  // "as marked" only when the machine really marks: some machines write "in" on every scan
  const byNo = new Map(); for (const r of file.rows) { const k = numKey(r.no); (byNo.get(k) || byNo.set(k, { no: k, name: "", rows: [] }).get(k)).rows.push(r); if (r.name) byNo.get(k).name = r.name; }
  const kinds = new Set(file.rows.map((r) => r.type)); const marked = mode === "MARKED" || (mode === "AUTO" && !kinds.has(null) && kinds.has("CLOCK_IN") && kinds.has("CLOCK_OUT")); if (mode === "MARKED" && [...kinds].every((k) => k === null)) return fail("This file has no in and out marks. Choose \"first scan in, last scan out\".");
  const people = []; const add = []; const now = Date.now(); const utc = (at) => { const d = zonedToUtc(at.slice(0, 10), at.slice(11, 16), timeZone); return new Date(d.getTime() + Number(at.slice(17, 19)) * 1000); }; const dayOf = (at) => (at.slice(11, 16) < cut ? new Date(Date.parse(`${at.slice(0, 10)}T00:00:00Z`) - DAY).toISOString().slice(0, 10) : at.slice(0, 10));
  const taken = new Map(); for (const [k] of byNo) { const e = maps.get(k); if (e) taken.set(e, (taken.get(e) || 0) + 1); }
  for (const p of byNo.values()) {
    const email = maps.get(p.no) || null; const m = email ? who.get(email) : null; const guess = email ? null : members.find((x) => p.name && x.name && low(x.name).trim() === low(p.name).trim()); const one = { no: p.no, name: p.name, scans: p.rows.length, email, suggest: guess ? low(guess.email) : null, add: 0, already: 0, notes: [], skip: null }; people.push(one); const note = (day, text) => { if (one.notes.length < 60) one.notes.push({ day, text }); };
    if (!email) { one.skip = "Choose who this is."; continue; } if (!m) { one.skip = "This person is no longer active here."; continue; } if (email === low(actorEmail) && membership.role !== "owner") { one.skip = "Another manager has to import your own hours."; continue; } if (!allowedLocation(m, locationId)) { one.skip = "This person isn't assigned to this branch."; continue; } if (taken.get(email) > 1) { one.skip = "Two machine numbers in this file belong to this person. Import them separately, or correct the numbers."; continue; }
    const scans = p.rows.map((r) => ({ ...r, day: dayOf(r.at), t: utc(r.at) })).sort((a, b) => a.t - b.t); const ok = scans.filter((r) => { if (r.t.getTime() > now + 60000) { note(r.day, "A time in the future was left out."); return false; } if (r.t.getTime() < now - 400 * DAY) { note(r.day, "Older than 13 months, left out."); return false; } return true; }); if (!ok.length) continue;
    const from = new Date(ok[0].t.getTime() - 2 * DAY).toISOString(); const to = new Date(ok[ok.length - 1].t.getTime() + 2 * DAY).toISOString(); const have = await c.find({ orgId: org, kind: K.punch, email, at: { $gte: from, $lte: to } }).sort({ at: 1 }).toArray(); const idems = new Set(have.map((x) => x.idem)); const days = [...new Set(ok.map((r) => r.day))]; const want = [];
    for (const d of days) {
      const a = utc(`${d}T${cut}:00`).toISOString(); const b = utc(`${next(d)}T${cut}:00`).toISOString(); const list = ok.filter((r) => r.day === d); const self = have.some((x) => !x.voided && x.source !== "machine" && x.source !== "correction" && x.at >= a && x.at < b); if (self) { note(d, "Already used the clock in the app that day, so the machine's times were left out."); continue; }
      if (marked) { for (const r of list) { if (!r.type) { note(d, `${r.at.slice(11, 16)} has no in or out mark.`); continue; } want.push({ type: r.type, at: r.t.toISOString(), day: d, idem: `mach_${h(email, r.type, r.t.toISOString()).slice(0, 40)}` }); } continue; }
      if (b > new Date(now).toISOString()) { note(d, "This day isn't over yet. Import it tomorrow."); continue; } const first = list[0]; const last = list[list.length - 1]; want.push({ type: "CLOCK_IN", at: first.t.toISOString(), day: d, idem: `mach_${h(email, d, "first").slice(0, 40)}` });
      if (last.t - first.t >= 60000) want.push({ type: "CLOCK_OUT", at: last.t.toISOString(), day: d, idem: `mach_${h(email, d, "last").slice(0, 40)}` }); else note(d, "Only one scan: the clock-out is missing. Add it with a correction.");
    }
    // the order has to make sense together with what is already there: no second "in" without an "out"
    const seen = have.filter((x) => !x.voided).map((x) => ({ type: x.type, at: x.at, old: true })); const all = [...seen, ...want.filter((w) => { if (idems.has(w.idem) || seen.some((x) => x.type === w.type && Math.abs(Date.parse(x.at) - Date.parse(w.at)) < 60000)) { one.already += 1; return false; } return true; })].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)); let st = null; let lastAt = 0;
    for (const x of all) {
      const at = Date.parse(x.at); if (x.old) { st = x.type; lastAt = at; continue; } if (x.type === st && at - lastAt < 5 * 60000) { note(x.day, `Scanned twice at ${hm(x.at, timeZone)}; counted once.`); continue; } const may = NEXT[st] || NEXT.null;
      if (!may.includes(x.type)) { if (x.type === "CLOCK_IN" && marked && at - lastAt > 4 * 3600000) note(x.day, "The clock-out before this is missing. Add it with a correction."); else { note(x.day, `${LABEL[x.type]} at ${hm(x.at, timeZone)} doesn't fit (${st ? `last was ${LABEL[st].toLowerCase()}` : "no clock-in before it"}), left out.`); continue; } }
      st = x.type; lastAt = at; one.add += 1; add.push({ email, type: x.type, at: x.at, idem: x.idem });
    }
  }
  people.sort((a, b) => !!a.email - !!b.email || String(a.name || a.no).localeCompare(String(b.name || b.no), "en", { numeric: true })); // the ones to answer come first
  const at = file.rows.map((r) => r.at).sort(); return { plan: { org, loc, add }, view: { kind: file.kind, how: marked ? "MARKED" : "FIRST_LAST", rows: file.rows.length, from: at[0]?.slice(0, 10) || null, to: at[at.length - 1]?.slice(0, 10) || null, people, problems: file.problems.slice(0, 100), problemCount: file.problems.length, add: add.length, already: people.reduce((n, p) => n + p.already, 0) }, hash: h(text) };
}
const LABEL = { CLOCK_IN: "Clock-in", CLOCK_OUT: "Clock-out", BREAK_START: "Break start", BREAK_END: "Break end" }; const hm = (iso, timeZone) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });

export async function previewImport(b) { const p = await plan(b); if (p.error || p.needOrder) return p; const c = await ccol(); const same = await c.findOne({ orgId: p.plan.org, kind: IMPORT, hash: p.hash, undoneAt: null }, { projection: { createdAt: 1, by: 1 } }); return { ...p.view, before: same ? { at: same.createdAt, by: same.by } : null }; }
/** The people a number can belong to: those who work at this branch. */
export async function importPeople({ orgId, membership, locationId }) {
  if (!isMgr(membership)) return fail("Only a manager can see this.", 403); if (!oid(locationId) || !allowedLocation(membership, locationId)) return denyLocation(); const { orgMembers } = await getOrgCollections(); const all = await orgMembers.find({ orgId: oid(orgId), status: "active" }).toArray();
  return { people: all.filter((m) => allowedLocation(m, locationId)).map((m) => ({ email: low(m.email), name: m.name || m.email })).sort((a, b) => a.name.localeCompare(b.name)) };
}
/** Which person is number 12? Kept per branch, so it is asked once. */
export async function saveNumbers({ orgId, membership, actorEmail, input = {} }) {
  if (!isMgr(membership)) return fail("Only a manager can do this.", 403); if (!oid(input.locationId) || !allowedLocation(membership, input.locationId)) return denyLocation(); const list = Array.isArray(input.numbers) ? input.numbers : []; if (!list.length || list.length > 2000) return fail("Choose at least one person."); const { orgMembers, warehouses } = await getOrgCollections(); const org = oid(orgId); const loc = oid(input.locationId); if (!(await warehouses.findOne({ _id: loc, orgId: org }))) return fail("Branch not found.", 404); const c = await ccol(); const ops = [];
  const emails = [...new Set(list.map((x) => low(x?.email)).filter(Boolean))]; const ok = new Set((await orgMembers.find({ orgId: org, status: "active", email: { $in: emails } }).toArray()).filter((m) => allowedLocation(m, input.locationId)).map((m) => low(m.email)));
  for (const x of list) { const no = clean(x?.no, 60); if (!no) return fail("A machine number is missing."); const email = low(x.email); if (email && !ok.has(email)) return fail(`${email} isn't an active member of this branch.`); const filter = { orgId: org, kind: MACHINE, locationId: loc, no: numKey(no) }; ops.push(email ? { updateOne: { filter, update: { $set: { email, by: actorEmail, updatedAt: nowIso() } }, upsert: true } } : { deleteOne: { filter } }); }
  await c.bulkWrite(ops); await audit({ orgId, actorEmail, recordType: "ATTENDANCE_MACHINE", recordId: loc, action: "MACHINE_NUMBERS_SAVED", metadata: { numbers: list.length } }); return { saved: list.length };
}
export async function runImport(b) {
  await ensure(); const p = await plan(b); if (p.error || p.needOrder) return p; const { org, loc, add } = p.plan; if (!add.length) return fail("There is nothing new to import.", 409); const c = await ccol(); const at = nowIso();
  const doc = { orgId: org, kind: IMPORT, locationId: loc, file: clean(b.input.file, 120) || "attendance file", hash: p.hash, by: b.actorEmail, from: p.view.from, to: p.view.to, how: p.view.how, added: 0, people: new Set(add.map((x) => x.email)).size, undoneAt: null, createdAt: at }; const id = (await c.insertOne(doc)).insertedId; let added = 0;
  for (let i = 0; i < add.length; i += 1000) { const part = add.slice(i, i + 1000).map((x) => ({ orgId: org, kind: K.punch, email: x.email, type: x.type, locationId: loc, at: x.at, idem: x.idem, device: "Attendance machine", note: null, source: "machine", importId: id, createdAt: at })); try { added += (await c.insertMany(part, { ordered: false })).insertedCount; } catch (e) { if (e?.code !== 11000 && !(e?.writeErrors || []).every?.((w) => w.code === 11000)) throw e; added += e.result?.insertedCount ?? e.insertedCount ?? 0; } }
  if (!added) { await c.deleteOne({ _id: id }); return fail("There is nothing new to import.", 409); } await c.updateOne({ _id: id }, { $set: { added } }); await audit({ orgId: b.orgId, actorEmail: b.actorEmail, recordType: "ATTENDANCE_IMPORT", recordId: id, action: "ATTENDANCE_IMPORTED", metadata: { file: doc.file, hash: p.hash, ...(add.some((x) => x.email === low(b.actorEmail)) ? { ownHours: true } : {}), added, people: doc.people, from: doc.from, to: doc.to } });
  return { ...p.view, imported: added, importId: sid(id) };
}
const importView = (x) => ({ id: sid(x._id), file: x.file, by: x.by, at: x.createdAt, from: x.from, to: x.to, added: x.added, people: x.people, locationId: sid(x.locationId), undoneAt: x.undoneAt || null, undoneBy: x.undoneBy || null });
export async function listImports({ orgId, membership }) { if (!isMgr(membership)) return fail("Only a manager can see this.", 403); const c = await ccol(); return { imports: (await c.find({ orgId: oid(orgId), kind: IMPORT, ...scopeFilter(membership, "locationId") }).sort({ createdAt: -1 }).limit(50).toArray()).map(importView) }; }
/** Takes an import back. The times stay in the history as removed, and the file can be imported again. */
export async function undoImport({ orgId, membership, actorEmail, id }) {
  if (!isMgr(membership)) return fail("Only a manager can take an import back.", 403); const c = await ccol(); const org = oid(orgId); const x = oid(id) && (await c.findOne({ _id: oid(id), orgId: org, kind: IMPORT })); if (!x) return fail("Import not found.", 404); if (!allowedLocation(membership, x.locationId)) return denyLocation(); if (x.undoneAt) return fail("This import was already taken back.", 409);
  if (membership.role !== "owner" && (await c.findOne({ orgId: org, kind: K.punch, importId: x._id, email: low(actorEmail) }))) return fail("Your own hours are in this import. Another manager has to take it back.", 403); const claimed = await c.findOneAndUpdate({ _id: x._id, undoneAt: null }, { $set: { undoneAt: nowIso(), undoneBy: actorEmail } }); if (!claimed) return fail("This import was already taken back.", 409);
  const r = await c.updateMany({ orgId: org, kind: K.punch, importId: x._id }, [{ $set: { voided: true, voidedBy: actorEmail, idem: { $concat: ["undone_", { $toString: "$_id" }] } } }]); await audit({ orgId, actorEmail, recordType: "ATTENDANCE_IMPORT", recordId: x._id, action: "ATTENDANCE_IMPORT_UNDONE", metadata: { removed: r.modifiedCount } }); return { removed: r.modifiedCount };
}

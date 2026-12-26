// test/attendance-machine.test.mjs -- the file of a fingerprint/face/card machine: several shapes are read, nothing unreadable is guessed,
// nothing is imported twice, app clock-ins win, managers stay inside their branch and never import their own hours, and an import can be undone.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { readMachineFile, readDate, readTime } from "../src/lib/workforce/machineFile.js";
import * as M from "../src/lib/workforce/machine.js";
import * as T from "../src/lib/workforce/time.js";

const orgId = new ObjectId(); const ORG = String(orgId); const other = new ObjectId(); const TZ = "Asia/Karachi"; let c; let lhr; let khi; const P = {};
const D = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10); const d5 = D(5); const d4 = D(4); const d3 = D(3);
const as = (k, input) => ({ orgId: ORG, membership: P[k], actorEmail: P[k].email, email: P[k].email, input });
const imp = (k, text, x = {}) => M.runImport(as(k, { locationId: String(lhr), text, timeZone: TZ, file: "attlog.dat", ...x })); const look = (k, text, x = {}) => M.previewImport(as(k, { locationId: String(lhr), text, timeZone: TZ, ...x }));
const punches = (email, q = {}) => c.db.collection("calendar_records").find({ orgId, kind: T.K.punch, email, voided: { $ne: true }, ...q }).sort({ at: 1 }).toArray();

before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections(); const now = new Date().toISOString(); await c.orgs.insertMany([{ _id: orgId, name: "machine co", createdAt: now }, { _id: other, name: "other machine", createdAt: now }]);
  const dep = (await c.departments.insertOne({ orgId, name: "Shops", createdAt: now })).insertedId; lhr = (await c.warehouses.insertOne({ orgId, departmentId: dep, name: "Lahore", createdAt: now })).insertedId; khi = (await c.warehouses.insertOne({ orgId, departmentId: dep, name: "Karachi", createdAt: now })).insertedId;
  const add = async (k, x) => { await c.orgMembers.insertOne({ orgId, email: `${k}@m.example`, name: k, role: "member", status: "active", departmentIds: [dep], createdAt: now, ...x }); P[k] = await c.orgMembers.findOne({ orgId, email: `${k}@m.example` }); };
  await add("owner", { role: "owner" }); await add("ali", { name: "Ali Khan", locationIds: [lhr] }); await add("sara", { locationIds: [lhr] }); await add("mgr", { commerceRole: "manager", locationIds: [lhr] }); await add("kmgr", { commerceRole: "manager", locationIds: [khi] }); await add("far", { locationIds: [khi] });
});
after(async () => { for (const k of ["orgMembers", "departments", "warehouses", "orgActivity"]) await c[k].deleteMany({ orgId: { $in: [orgId, other] } }); await c.db.collection("calendar_records").deleteMany({ orgId: { $in: [orgId, other] } }); await c.orgs.deleteMany({ _id: { $in: [orgId, other] } }); await (await mongoClientPromise).close(); });

test("reading: attlog, CSV with a header, one line per day, semicolons, 12-hour times", () => {
  const a = readMachineFile("      7\t2026-12-01 08:58:01\t1\t0\t1\t0\r\n      7\t2026-12-01 17:03:20\t1\t1\t1\t0\r\n"); assert.deepEqual(a.rows.map((r) => [r.no, r.at, r.type]), [["7", "2026-12-01T08:58:01", "CLOCK_IN"], ["7", "2026-12-01T17:03:20", "CLOCK_OUT"]]);
  const b = readMachineFile('Attendance report\n\nAC-No.,Name,Time,State\n12,"Khan, Ali",13/12/2026 8:58 AM,C/In\n12,"Khan, Ali",13/12/2026 5:03 PM,C/Out\n'); assert.deepEqual(b.rows.map((r) => [r.name, r.at, r.type]), [["Khan, Ali", "2026-12-13T08:58:00", "CLOCK_IN"], ["Khan, Ali", "2026-12-13T17:03:00", "CLOCK_OUT"]]);
  const n = readMachineFile("Emp No;Date;Clock In;Clock Out\n3;2026-12-01;22:00;06:00\n3;2026-12-02;;\n3;2026-12-03;09:00;\n"); assert.deepEqual(n.rows.map((r) => r.at), ["2026-12-01T22:00:00", "2026-12-02T06:00:00", "2026-12-03T09:00:00"], "a night shift ends the next day"); assert.equal(n.kind, "DAYS");
  assert.deepEqual([readTime("12:05 AM"), readTime("12:05 pm"), readTime("24:00"), readTime("9:61"), readTime("13:00 pm")], ["00:05:00", "12:05:00", null, null, null]); assert.equal(readDate("31/02/2026"), null); assert.deepEqual(readDate("7-Dec-26"), { d: "2026-12-07" });
});

test("reading: nothing unreadable is guessed", () => {
  const amb = "Emp No,Date,Time\n1,05/12/2026,09:00\n"; assert.equal(readMachineFile(amb).needOrder, true); assert.equal(readMachineFile(amb, { order: "DMY" }).rows[0].at, "2026-12-05T09:00:00"); assert.equal(readMachineFile(amb, { order: "MDY" }).rows[0].at, "2026-05-12T09:00:00");
  assert.match(readMachineFile("Emp No,Date,Time\n1,13/12/2026,09:00\n1,12/14/2026,09:00\n").error, /mixed/); const bad = readMachineFile("Emp No,Date,Time\n1,2026-12-01,later\n,2026-12-01,09:00\n1,2026-13-01,09:00\n1,2026-12-02,09:00\n"); assert.deepEqual(bad.problems.map((p) => p.line), [2, 3, 4]); assert.equal(bad.rows.length, 1);
  for (const [t, rx] of [["", /empty/], [null, /empty/], ["PK\u0003\u0004abc", /Excel/], ["hello world", /columns/], ["Emp No,Date,Time\n", /no times/]]) assert.match(readMachineFile(t).error, rx, String(t)); assert.match(readMachineFile("Emp No,Date,Time\n" + "1,2026-12-01,09:00\n".repeat(20001)).error, /20,000/);
});

const days = `007\t${d5} 08:58:01\t1\t0\n7\t${d5} 13:00:00\t1\t0\n7\t${d5} 17:03:20\t1\t0\n7\t${d4} 09:01:00\t1\t0\n9\t${d5} 22:00:00\t1\t0\n9\t${d4} 02:30:00\t1\t0\n`;
test("import: numbers are matched once, first and last scan, a night shift stays one day, the same file adds nothing", async () => {
  const p = await look("mgr", days); assert.equal(p.add, 0); assert.equal(p.how, "FIRST_LAST", "a machine that writes 'in' on every scan is not believed"); assert.deepEqual(p.people.map((x) => [x.no, x.skip]), [["7", "Choose who this is."], ["9", "Choose who this is."]]);
  const save = (k, numbers, loc = lhr) => M.saveNumbers(as(k, { locationId: String(loc), numbers })); assert.equal((await save("ali", [{ no: "7", email: "ali@m.example" }])).status, 403); assert.equal((await save("kmgr", [{ no: "7", email: "ali@m.example" }])).status, 403); assert.ok((await save("mgr", [{ no: "7", email: "far@m.example" }])).error); assert.ok((await save("mgr", [{ no: "7", email: { $ne: null } }])).error);
  assert.equal((await save("mgr", [{ no: "7", email: "ali@m.example" }, { no: "0009", email: "sara@m.example" }])).saved, 2); const q = await look("mgr", days); assert.equal(q.add, 5); assert.ok(q.people.find((x) => x.no === "7").notes.some((n) => /Only one scan/.test(n.text))); assert.equal((await punches("ali@m.example")).length, 0, "a look saves nothing");
  const r = await imp("mgr", days); assert.equal(r.imported, 5); assert.deepEqual((await punches("ali@m.example")).map((x) => [x.type, x.at, x.source]), [["CLOCK_IN", `${d5}T03:58:01.000Z`, "machine"], ["CLOCK_OUT", `${d5}T12:03:20.000Z`, "machine"], ["CLOCK_IN", `${d4}T04:01:00.000Z`, "machine"]]); assert.deepEqual((await punches("sara@m.example")).map((x) => x.type), ["CLOCK_IN", "CLOCK_OUT"]);
  assert.equal((await imp("mgr", days)).status, 409); assert.ok((await look("mgr", days)).before); const both = await Promise.all([imp("mgr", days), imp("owner", days)]); assert.ok(both.every((x) => x.error)); assert.equal((await punches("ali@m.example")).length, 3);
});

test("import: marked in and out, app clock-ins win, future and own hours are left out", async () => {
  await c.db.collection("calendar_records").insertOne({ orgId, kind: T.K.punch, email: "sara@m.example", type: "CLOCK_IN", locationId: lhr, at: `${d3}T05:00:00.000Z`, idem: "self1", source: "self", createdAt: new Date().toISOString() }); await M.saveNumbers(as("owner", { locationId: String(lhr), numbers: [{ no: "20", email: "mgr@m.example" }] }));
  const t = `Emp No,Date,Time,Status\n7,${d3},09:00,Check In\n7,${d3},09:01,Check In\n7,${d3},12:00,Break Start\n7,${d3},12:30,Break End\n7,${d3},17:00,Check Out\n9,${d3},09:00,Check In\n20,${d3},09:00,Check In\n7,2090-01-01,09:00,Check In\n`; const p = await look("mgr", t); assert.equal(p.how, "MARKED"); const one = (n) => p.people.find((x) => x.no === n);
  assert.equal(one("7").add, 4); assert.ok(one("7").notes.some((n) => /future/.test(n.text))); assert.ok(one("7").notes.some((n) => /twice/.test(n.text))); assert.equal(one("9").add, 0); assert.match(one("9").notes[0].text, /Already used the clock/); assert.match(one("20").skip, /Another manager/);
  await M.saveNumbers(as("owner", { locationId: String(lhr), numbers: [{ no: "30", email: "owner@m.example" }] })); const own = await imp("owner", `Emp No,Date,Time\n30,${d5},09:00\n30,${d5},17:00\n`); assert.equal(own.imported, 2, "the owner may, and it's marked"); assert.equal((await c.orgActivity.findOne({ orgId, recordId: new ObjectId(own.importId) }) || await c.orgActivity.findOne({ orgId, action: "ATTENDANCE_IMPORTED", "metadata.ownHours": true })).metadata.ownHours, true);
  const race = await Promise.all([imp("mgr", t), imp("mgr", t), imp("mgr", t)]); assert.equal(race.reduce((n, r) => n + (r.imported || 0), 0), 4, "three at once add it once"); const sheet = await T.timesheet({ orgId: ORG, membership: P.owner, email: "ali@m.example", from: `${d3}T00:00:00.000Z`, to: `${d3}T23:59:59.000Z` }); assert.equal(sheet.totalHours, 7.5);
});

test("import: taken back completely, then imported again; branches and companies stay apart", async () => {
  const list = (await M.listImports(as("mgr"))).imports; assert.ok(list.length >= 2); assert.equal((await M.listImports(as("kmgr"))).imports.length, 0); assert.equal((await M.listImports(as("ali"))).status, 403); assert.deepEqual((await M.importPeople({ ...as("mgr"), locationId: String(lhr) })).people.some((x) => x.email === "far@m.example"), false); assert.equal((await M.importPeople({ ...as("kmgr"), locationId: String(lhr) })).status, 403); const id = list[list.length - 1].id; /* the oldest one */ const undo = (k, x = {}) => M.undoImport({ orgId: ORG, membership: P[k], actorEmail: P[k].email, id, ...x });
  assert.equal((await undo("ali")).status, 403); assert.equal((await undo("kmgr")).status, 403); assert.equal((await undo("owner", { orgId: String(other) })).status, 404); assert.equal((await undo("owner")).removed, 5); assert.equal((await undo("owner")).status, 409); assert.equal((await punches("ali@m.example", { at: { $lt: `${d3}T00:00:00.000Z` } })).length, 0); assert.equal((await imp("mgr", days)).imported, 5);
  for (const [k, x, rx] of [["kmgr", {}, /branch/], ["ali", {}, /manager/], ["mgr", { timeZone: "Mars/One" }, /time zone/], ["mgr", { timeZone: undefined }, /time zone/], ["mgr", { mode: "X" }, /marks/], ["mgr", { dayStart: "25:00" }, /04:00/], ["mgr", { order: "YDM" }, /dates/], ["mgr", { locationId: String(new ObjectId()) }, /branch/i]]) assert.match((await look(k, days, x)).error, rx);
});

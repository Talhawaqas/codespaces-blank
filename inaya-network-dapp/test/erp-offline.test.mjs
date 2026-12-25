// test/erp-offline.test.mjs -- item 69: hours, machine jobs, readings and fuel wait on the device and are sent later.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { company, wipe, ok, no, day, KIT } from "./_erp.mjs";
import { doneAt } from "../src/lib/erp/index.js";
import { canWait } from "../src/lib/erp/workOffline.js";

let A; const id24 = "a".repeat(24); const ago = (min) => new Date(Date.now() - min * 60000).toISOString(); const op = () => `op${Math.random().toString(36).slice(2)}${Date.now()}`;
before(async () => { A = await company("erp offline"); }); after(async () => { await wipe(A); });

test("only plain field work can wait: money, approvals and stock always need the server", () => {
  for (const [a, p] of [["projects", "records/ptime"], ["make", `records/mjob/${id24}/start`], ["make", `records/mjob/${id24}/report`], ["assets", `records/equipment/${id24}/reading`], ["assets", `records/equipment/${id24}/inspect`], ["assets", `records/vehicle/${id24}/fuel`]]) assert.ok(canWait(a, p), p);
  for (const [a, p] of [["projects", `records/ptime/${id24}/approve`], ["projects", "records/pcost"], ["finance", "records/budget"], ["assets", `records/equipment/${id24}/retire`], ["make", "records/ptime"], ["make", `records/mjob/${id24}/start/x`], ["assets", "do/sensorToken"]]) assert.ok(!canWait(a, p), p);
});

test("the time of the work: up to 14 days back, never in the future", () => {
  const now = Date.now(); assert.equal(doneAt(ago(90), now), ago(90).slice(0, 23) + "Z"); assert.equal(doneAt(new Date(now + 3600000).toISOString(), now), null); assert.equal(doneAt(ago(15 * 1440), now), null); assert.equal(doneAt("yesterday", now), null);
});

let P; let car; let eq;
test("the lists for the device hold only names and numbers this person may see", async () => {
  const orgProject = await A.c.projects.insertOne({ orgId: A.orgId, departmentId: A.dep, name: "House", createdAt: day() }); const pid = String(orgProject.insertedId); await A.c.projects.insertOne({ orgId: A.orgId, departmentId: A.dep2, name: "Secret", createdAt: day() });
  await A.add("plan", { projectId: pid, managerEmail: A.M.lead.email, startDate: day(-5), endDate: day(5), billing: "TIME", contactId: String(await A.contact("Site client")), defaultRate: 77 });
  car = await A.add("vehicle", { name: "Van", plate: "ABC-1", kind: "VAN", fuel: "DIESEL", odometer: 1000, purchaseCost: 45678 }); eq = await A.add("equipment", { name: "Press", purchaseCost: 98765, limits: [{ name: "Heat", unit: "C", low: 0, high: 80 }] });
  P = { pid }; const p = ok(await A.api("staff", "GET", "offline/pack")); assert.equal(p.email, A.M.staff.email); assert.deepEqual(p.projects.map((x) => x.name), ["House"]); assert.equal(p.vehicles[0].plate, "ABC-1"); assert.equal(p.equipment[0].limits[0].name, "Heat"); assert.doesNotMatch(JSON.stringify(p), /45678|98765|"rate|defaultRate|:"?77\b/, "no costs or prices on the device");
});

test("an entry that is sent twice is saved once, also when both arrive together", async () => {
  const o = op(); const body = { values: { projectId: P.pid, date: day(), hours: 3, billable: true, note: "Roof" }, opId: o, at: ago(120) }; const r = await Promise.all([0, 1, 2].map(() => A.api("staff", "POST", "projects/records/ptime", {}, body))); r.push(await A.api("staff", "POST", "projects/records/ptime", {}, body)); const good = r.filter((x) => !x.error); assert.ok(good.length >= 1);
  assert.equal((await KIT.find(A.as("owner"), "ptime")).length, 1);
  const f = op(); const fuel = { values: { date: day(), odometer: 1200, litres: 40, amount: 60 }, opId: f, at: ago(60) }; ok(await A.api("staff", "POST", `assets/records/vehicle/${car.id}/fuel`, {}, fuel)); ok(await A.api("staff", "POST", `assets/records/vehicle/${car.id}/fuel`, {}, fuel)); const v = await A.read("vehicle", car.id); assert.equal(v.odometer, 1200); assert.equal((await KIT.raw(A.as("owner"), "vehicle", car.id)).s.fuel.length, 1);
});

test("late work keeps its real time, and the record says it was entered later", async () => {
  const at = ago(300); ok(await A.api("staff", "POST", `assets/records/equipment/${eq.id}/inspect`, {}, { values: { condition: "3", note: "Oil leak" }, opId: op(), at })); const d = await KIT.raw(A.as("owner"), "equipment", eq.id); assert.equal(d.s.inspections.at(-1).at, at); assert.equal(d.log.at(-1).doneAt, at); assert.ok(Date.parse(d.log.at(-1).at) > Date.now() - 60000, "the moment it was sent is kept too");
  no(await A.api("staff", "POST", `assets/records/equipment/${eq.id}/inspect`, {}, { values: { condition: "9", note: "x" }, opId: op(), at }), /./, "the server still checks everything");
});

test("machine jobs sent later: the minutes are the real minutes, in the right order", async () => {
  const wc = await A.add("workcentre", { name: "Saw", locationId: String(A.w1), machines: 1 }); const j = await KIT.create(A.as("owner"), "mjob", { step: "Cut", workcentreId: wc.id, quantity: 10 }, { system: true, s: { good: 0, scrap: 0, orderId: id24, departmentId: String(A.dep), productionOrderNumber: "MO-1", runMin: 5, setupMin: 0, seq: 1 } }); assert.ok(!j.error, j.error); const id = String(j.doc?._id || j.item?.id);
  const go = (k, values, m) => A.api("staff", "POST", `make/records/mjob/${id}/${k}`, {}, { values, opId: op(), at: ago(m) }); ok(await go("start", {}, 90)); ok(await go("report", { good: 6, scrap: 0 }, 60)); ok(await go("pause", { reason: "NO_MATERIAL" }, 50)); ok(await go("start", {}, 40)); ok(await go("report", { good: 4, scrap: 0 }, 25)); ok(await go("finish", {}, 20));
  const x = await A.read("mjob", id); assert.equal(x.status, "DONE"); assert.equal(x.minutes, 60, "40 + 20 minutes of work, not the moment of sending"); assert.equal(x.stopped[0].reason, "NO_MATERIAL");
  const j2 = await KIT.create(A.as("owner"), "mjob", { step: "Cut", workcentreId: wc.id, quantity: 10 }, { system: true, s: { good: 0, scrap: 0, orderId: id24, departmentId: String(A.dep), productionOrderNumber: "MO-2", runMin: 5, setupMin: 0, seq: 1 } }); const b = String(j2.doc?._id || j2.item?.id); const go2 = (k, v, m) => A.api("staff", "POST", `make/records/mjob/${b}/${k}`, {}, { values: v, opId: op(), at: ago(m) }); ok(await go2("start", {}, 10)); ok(await go2("pause", { reason: "BREAK" }, 200)); assert.ok((await A.read("mjob", b)).minutes >= 0, "a wrong clock never gives negative time");
});

test("the offline page has its own worker scope and the workspace worker sends people to it", () => {
  const w = readFileSync(new URL("../public/pos-offline-sw.js", import.meta.url), "utf8"); assert.match(w, /page"\) === "work"/); assert.match(w, /inaya-work-offline-/); assert.match(readFileSync(new URL("../public/business-sw.js", import.meta.url), "utf8"), /href="\/business\/work-offline"/); assert.doesNotMatch(w, /caches\.put\([^)]*api/);
});

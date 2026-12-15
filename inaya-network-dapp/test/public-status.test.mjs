// test/public-status.test.mjs -- Launch Readiness 4.3: public /status page. Founder sets areas and posts notes; a database
// that stops answering shows Business OS and POS sync as degraded; the public view carries no internal details.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

const S = await import("../src/lib/publicStatus.js");
const { connectToDatabase } = await import("../src/lib/mongodb.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;
const { GET: publicGET } = await import("../src/app/api/status/route.js");
const { GET: adminGET, POST: adminPOST } = await import("../src/app/api/admin/status/route.js");

let saved;
const meta = async () => (await connectToDatabase()).db.collection("_meta");
before(async () => { saved = await (await meta()).findOne({ _id: "public_status" }); await (await meta()).deleteOne({ _id: "public_status" }); });
after(async () => {
  const c = await meta(); await c.deleteOne({ _id: "public_status" }); if (saved) await c.insertOne(saved);
  await (await clientPromise).close().catch(() => {});
});

test("fresh: every area working normally, no notes", async () => {
  const s = await S.getPublicStatus();
  assert.equal(s.overall, "operational");
  assert.deepEqual(s.areas.map((a) => a.key), ["erp", "storage", "posSync", "ai", "integrations"]);
  assert.ok(s.areas.every((a) => a.state === "operational"));
  assert.deepEqual(s.notes, []);
});

test("simulated database outage: Business OS and POS sync degraded, nothing internal shown", async () => {
  const s = await S.getPublicStatus({ probe: async () => false });
  const by = Object.fromEntries(s.areas.map((a) => [a.key, a.state]));
  assert.equal(by.erp, "degraded"); assert.equal(by.posSync, "degraded"); assert.equal(by.storage, "operational");
  assert.equal(s.overall, "degraded");
  assert.deepEqual(Object.keys(s).sort(), ["areas", "checkedAt", "notes", "overall"]);
  assert.ok(s.areas.every((a) => Object.keys(a).sort().join() === "key,label,state"));
  assert.doesNotMatch(JSON.stringify(s), /mongodb|127\.0\.0\.1|timeout|ms"|error/i);
});

test("founder sets an area and posts an incident; who posted it stays private", async () => {
  await S.setAreaState({ area: "erp", state: "outage", actor: "Founder" });
  const n = (await S.addNote({ kind: "incident", title: "  Invoices\nloading slowly ", body: "We're on it.", areas: ["erp", "nope"], actor: "Founder" })).note;
  assert.equal(n.title, "Invoices loading slowly"); assert.deepEqual(n.areas, ["erp"]);
  const s = await S.getPublicStatus();
  assert.equal(s.areas.find((a) => a.key === "erp").state, "outage"); assert.equal(s.overall, "outage");
  assert.equal(s.notes.length, 1); assert.equal(s.notes[0].resolvedAt, null);
  assert.equal(s.notes[0].by, undefined, "who posted it is not public");
  await S.updateNote({ id: n.id, resolve: true, actor: "Founder" });
  assert.ok((await S.getPublicStatus()).notes[0].resolvedAt);
  await S.deleteNote({ id: n.id });
  assert.equal((await S.getPublicStatus()).notes.length, 0);
  await S.setAreaState({ area: "erp", state: "operational", actor: "Founder" });
});

test("bad input refused", async () => {
  await assert.rejects(S.setAreaState({ area: "erp", state: "fine" }), /State must be/);
  await assert.rejects(S.setAreaState({ area: "db", state: "outage" }), /Unknown area/);
  await assert.rejects(S.addNote({ kind: "rumour", title: "x" }), /Kind must be/);
  await assert.rejects(S.addNote({ kind: "incident", title: "   " }), /Title is required/);
  await assert.rejects(S.updateNote({ id: "n_missing", resolve: true }), /not found/);
});

test("routes: public GET open, admin GET/POST need the admin session", async () => {
  const r = await publicGET(new NextRequest("http://localhost/api/status"));
  assert.equal(r.status, 200); assert.ok((await r.json()).areas.length === 5);
  assert.equal((await adminGET(new NextRequest("http://localhost/api/admin/status"))).status, 401);
  const post = await adminPOST(new NextRequest("http://localhost/api/admin/status", { method: "POST", body: JSON.stringify({ action: "set_area", area: "erp", state: "outage" }) }));
  assert.equal(post.status, 401);
  assert.equal((await S.getPublicStatus()).areas[0].state, "operational");
});

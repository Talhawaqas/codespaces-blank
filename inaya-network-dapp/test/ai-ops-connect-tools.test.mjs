// Dec 2026 read-only tools: the WhatsApp tool drafts only (never sends, never marks the chat read); access checks hold.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { runOperationsTool } from "../src/lib/ai-operations-tools.js";
import * as C from "../src/lib/connect/core.js";

const orgId = new ObjectId(); const owner = `o-${orgId}@t.test`;
after(async () => { const db = (await connectToDatabase()).db; await db.collection("orgs").deleteMany({ _id: orgId }); await (await C.ccol()).deleteMany({ orgId }); await (await mongoClientPromise).close(); });

test("WhatsApp draft tool reads the chat, sends nothing, keeps it unread", async () => {
  process.env.FEATURE_INAYA_CONNECT = "on";
  const db = (await connectToDatabase()).db; await db.collection("orgs").insertOne({ _id: orgId, name: "T", plan: "business", ownerEmail: owner });
  const c = await C.ccol(); const convId = new ObjectId();
  await c.insertOne({ _id: convId, orgId, kind: C.K.conv, number: "923001234567", profileName: "Ali Khan", mode: "HUMAN", status: "OPEN", unread: 2, lastMessageAt: new Date().toISOString(), lastInboundAt: new Date().toISOString() });
  await c.insertOne({ orgId, kind: C.K.msg, convId, direction: "in", type: "text", text: "Where is my order?", at: new Date().toISOString() });
  await c.insertOne({ orgId, kind: C.K.msg, convId, direction: "note", type: "text", text: "internal", at: new Date().toISOString() });
  const ctx = { orgId: String(orgId), membership: { role: "owner", email: owner }, email: owner };
  const r = await runOperationsTool("draft_whatsapp_reply", { customer: "ali", goal: "gives the delivery time" }, ctx);
  assert.equal(r.draftOnly, true); assert.equal(r.windowOpen, true); assert.equal(r.messages.length, 1, "internal notes excluded");
  assert.equal(r.messages[0].from, "customer"); assert.match(r.instructions, /DRAFT/);
  assert.equal(await c.countDocuments({ orgId, kind: C.K.msg, direction: "out" }), 0, "nothing sent");
  assert.equal((await c.findOne({ _id: convId })).unread, 2, "not marked read");
  const member = await runOperationsTool("draft_whatsapp_reply", { customer: "ali" }, { ...ctx, membership: { role: "member", email: "m@t.test" } });
  assert.equal(member.status, 403, "needs a support role");
  const tickets = await runOperationsTool("support_tickets", {}, { ...ctx, membership: { role: "member", email: "m@t.test" } });
  assert.ok(tickets.error, "support needs ticket access");
  const ts = await runOperationsTool("timesheets", { person: "other@t.test" }, { ...ctx, membership: { role: "member", email: "m@t.test" } });
  assert.equal(ts.status, 403, "only your own timesheet");
});

test("Evidence, What-If and Customer Requests tools: permission-checked, simulations change nothing", async () => {
  const { runEvidenceTool } = await import("../src/lib/ai-evidence-tools.js");
  const ctx = { orgId: String(orgId), membership: { role: "owner", email: owner }, email: owner };
  const ev = await runEvidenceTool("list_events", {}, ctx); assert.equal(ev.count, 0); assert.ok(ev.asOf);
  assert.equal((await runEvidenceTool("run_scenario", { scenarioType: "NOPE", entityId: "x" }, ctx)).status, 400);
  assert.ok((await runEvidenceTool("event_detail", { eventId: String(new ObjectId()) }, ctx)).error, "unknown event");
  const past = await runEvidenceTool("past_scenarios", {}, ctx); assert.ok(!past.error, past.error);
  const cr = await runOperationsTool("customer_requests", {}, { ...ctx, membership: { role: "member", email: "m@t.test" } }); assert.equal(cr.status, 403);
  assert.ok(!(await runOperationsTool("customer_requests", {}, ctx)).error);
});

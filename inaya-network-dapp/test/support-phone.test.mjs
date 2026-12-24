// test/support-phone.test.mjs -- US Telephone Support SOW: phone hours (Mon to Sat 8:00 to 20:00 New York, daylight saving),
// the founder's on/off switch, and staff logging a call as a ticket (PHONE source, call details staff-only). Synthetic data.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { isPhoneOpen, nextPhoneWindow, phoneConfig, formatPhone, nyInstant } from "../src/lib/supportPhone.js";
import { setup, makeSupportOrg, portalSession, cleanup } from "./_support-fixtures.mjs";
import { handleAgent } from "../src/lib/support/agentApi.js";
import { getTicketForCustomer } from "../src/lib/support/tickets.js";
import { flushEvidence } from "../src/lib/support/record.js";

const at = (iso) => new Date(iso);

test("hours: winter (EST, UTC-5) boundaries, Saturday open, Sunday closed", () => {
  assert.equal(isPhoneOpen(at("2027-01-04T12:59:00Z")), false); // Mon 7:59 ET
  assert.equal(isPhoneOpen(at("2027-01-04T13:00:00Z")), true);  // Mon 8:00 ET
  assert.equal(isPhoneOpen(at("2027-01-05T00:59:00Z")), true);  // Mon 19:59 ET
  assert.equal(isPhoneOpen(at("2027-01-05T01:00:00Z")), false); // Mon 20:00 ET
  assert.equal(isPhoneOpen(at("2027-01-09T15:00:00Z")), true);  // Sat 10:00 ET
  assert.equal(isPhoneOpen(at("2027-01-10T15:00:00Z")), false); // Sun 10:00 ET
});

test("hours: summer (EDT, UTC-4) shifts an hour in UTC, and the DST change days work", () => {
  assert.equal(isPhoneOpen(at("2027-07-05T12:00:00Z")), true);  // Mon 8:00 EDT
  assert.equal(isPhoneOpen(at("2027-07-06T00:00:00Z")), false); // Mon 20:00 EDT
  // US clocks go forward Sun 14 Mar 2027 and back Sun 7 Nov 2027; the next Mondays open at the right UTC hour
  assert.equal(nyInstant(2027, 3, 15, 8 * 60).toISOString(), "2027-03-15T12:00:00.000Z");
  assert.equal(nyInstant(2027, 11, 8, 8 * 60).toISOString(), "2027-11-08T13:00:00.000Z");
  assert.equal(nyInstant(2027, 3, 13, 8 * 60).toISOString(), "2027-03-13T13:00:00.000Z"); // Saturday before the change, still EST
});

test("next opening: after Saturday close it is Monday 8:00 ET", () => {
  const w = nextPhoneWindow(at("2027-01-10T02:00:00Z")); // Sat 21:00 ET
  assert.equal(w.open.toISOString(), "2027-01-11T13:00:00.000Z");
  assert.equal(w.close.toISOString(), "2027-01-12T01:00:00.000Z");
  const now = nextPhoneWindow(at("2027-01-04T15:00:00Z")); // open now -> today's window
  assert.equal(now.open.toISOString(), "2027-01-04T13:00:00.000Z");
});

test("config: default number, display format, off switch, bad override ignored", () => {
  const c = phoneConfig({});
  assert.equal(c.enabled, true); assert.equal(c.e164, "+19177644643"); assert.equal(c.display, "+1 (917) 764-4643"); assert.equal(c.tel, "tel:+19177644643");
  assert.match(c.label, /Business OS/);
  for (const v of ["off", "OFF", "0", "false"]) assert.deepEqual(phoneConfig({ SUPPORT_PHONE: v }), { enabled: false });
  assert.equal(phoneConfig({ SUPPORT_PHONE_E164: "917-764" }).e164, "+19177644643");
  assert.equal(phoneConfig({ SUPPORT_PHONE_E164: "+12125550100" }).display, "+1 (212) 555-0100");
  assert.equal(formatPhone("+442071234567"), "+442071234567");
});

let A;
before(async () => { await setup(); A = await makeSupportOrg("ph"); });
after(async () => { await flushEvidence(); await cleanup(); });

test("staff log a call: PHONE source, call details kept, shown to staff only; same key does not duplicate", async () => {
  const body = { requesterEmail: A.alice.email, subject: "Cannot print invoice", description: "Caller says the print button does nothing.", type: "Technical Support", channel: "PHONE", idempotencyKey: `call-${A.oid}`,
    phoneCall: { callerName: "Alice Test", callerCompany: "Synthetic Co", callbackNumber: "+1 212 555 0100", callTime: "2027-01-04T14:30:00Z", identityChecked: true } };
  const r = await handleAgent({ method: "POST", path: ["tickets"], query: {}, body, orgId: A.oid, membership: A.agent.membership, email: A.agent.email });
  assert.ok(!r.error, JSON.stringify(r));
  assert.equal(r.ticket.channel, "PHONE");
  assert.equal(r.ticket.phoneCall.callerCompany, "Synthetic Co"); assert.equal(r.ticket.phoneCall.identityChecked, true);
  const again = await handleAgent({ method: "POST", path: ["tickets"], query: {}, body, orgId: A.oid, membership: A.agent.membership, email: A.agent.email });
  assert.equal(again.ticket.id, r.ticket.id); assert.equal(again.duplicate, true);
  const s = await portalSession(A, A.alice.email);
  const cust = await getTicketForCustomer({ orgId: A.oid, settings: A.settings, portalUser: s.user ?? s, ticketId: r.ticket.id }).catch((e) => ({ error: e.message }));
  assert.ok(!JSON.stringify(cust).includes("Synthetic Co"), "call details stay internal");
});

test("bad call details are cleaned; a plain staff ticket has no phone details; a non-agent is refused", async () => {
  const r = await handleAgent({ method: "POST", path: ["tickets"], query: {}, orgId: A.oid, membership: A.agent.membership, email: A.agent.email,
    body: { requesterEmail: A.bob.email, subject: "Billing question", description: "Asked about renewal date.", channel: "PHONE", phoneCall: { callbackNumber: "call me maybe", callTime: "not a date", callerName: "x".repeat(500) } } });
  assert.ok(!r.error, JSON.stringify(r));
  assert.equal(r.ticket.phoneCall.callbackNumber, null); assert.equal(r.ticket.phoneCall.callerName.length, 120); assert.ok(!Number.isNaN(Date.parse(r.ticket.phoneCall.callTime)));
  const plain = await handleAgent({ method: "POST", path: ["tickets"], query: {}, orgId: A.oid, membership: A.agent.membership, email: A.agent.email, body: { requesterEmail: A.bob.email, subject: "Other thing", description: "No call.", channel: "BOGUS" } });
  assert.equal(plain.ticket.channel, "AGENT"); assert.equal(plain.ticket.phoneCall, undefined);
  const no = await handleAgent({ method: "POST", path: ["tickets"], query: {}, orgId: A.oid, membership: A.plain.membership, email: A.plain.email, body: { requesterEmail: A.bob.email, subject: "Sneaky", description: "x", channel: "PHONE" } });
  assert.ok(no.error);
});

test("every assistant knows the real phone line and hours, from the one place they live; only Inaya's own portal chat gets them", async () => {
  const { supportContactFacts } = await import("../src/lib/supportPhone.js"); const { supportSystemInstruction } = await import("../src/lib/supportAgent.js"); const { businessChatSystemInstruction } = await import("../src/lib/ai-os-router.js");
  const on = supportContactFacts({}); assert.match(on, /\+1 \(917\) 764-4643/); assert.match(on, /8:00 AM to 8:00 PM New York time/); assert.match(on, /10:00 AM to 7:00 PM Pakistan time/);
  const off = supportContactFacts({ SUPPORT_PHONE: "off" }); assert.match(off, /no phone line/); assert.ok(!off.includes("764"), "switched off = no number anywhere");
  for (const text of [supportSystemInstruction({ orgName: "X", email: "a@example.com", role: "owner", isManager: true }), businessChatSystemInstruction({ orgName: "X", role: "owner", isManager: true })]) assert.ok(text.includes("764-4643"));

  const { chat } = await import("../src/lib/support/ai.js"); const { __setAiProvider } = await import("../src/lib/workflows/ai.js");
  const s = await portalSession(A, A.alice.email); const user = s.user ?? s; const settings = { ...A.settings, ai: { ...A.settings.ai, chatEnabled: true } }; const seen = [];
  __setAiProvider(async ({ contents }) => { const p = JSON.stringify(contents); seen.push(p); return { text: JSON.stringify({ answer: "Call +1 (917) 764-4643, Monday to Saturday.", confidence: 0.95, needsHuman: false, citedSlugs: ["inaya-contact-details"] }), functionCalls: [], modelContent: null }; });
  const saved = process.env.INAYA_SUPPORT_ORG_ID;
  try {
    process.env.INAYA_SUPPORT_ORG_ID = String(A.oid);
    const r = await chat({ orgId: A.oid, settings, user, message: "Do you have a phone number zzqx?" });
    assert.ok(!r.error, JSON.stringify(r)); assert.match(r.reply.text, /764-4643/); assert.deepEqual(r.reply.citations, [], "no dead source link"); assert.equal(r.reply.handoffOffered, false); assert.ok(seen[0].includes("764-4643"));
    seen.length = 0; process.env.INAYA_SUPPORT_ORG_ID = "0".repeat(24);
    await chat({ orgId: A.oid, settings, user, message: "Do you have a phone number zzqx?" }); assert.ok(!seen.some((p) => p.includes("764-4643")), "another company's portal never gives out Inaya's number");
  } finally { __setAiProvider(null); if (saved === undefined) delete process.env.INAYA_SUPPORT_ORG_ID; else process.env.INAYA_SUPPORT_ORG_ID = saved; }
});

test("the privacy filter keeps Inaya's own published number and support email, and still hides everyone else's", async () => {
  const { redactPII, detectPII } = await import("../src/lib/aiSecurity/piiDetector.js");
  const own = "Call +1 (917) 764-4643 or 917-764-4643, or email Support@inayanetwork.com."; assert.equal(redactPII(own).text, own); assert.equal(detectPII(own).hasAny, false);
  for (const t of ["+1 (917) 764-4644", "212-555-0100", "support@inayanetwork.com.example.org", "xsupport@inayanetwork.com", "staff@inayanetwork.com", "alice@example.com"]) assert.match(redactPII(`Reach ${t} today`).text, /REDACTED/, t);
});

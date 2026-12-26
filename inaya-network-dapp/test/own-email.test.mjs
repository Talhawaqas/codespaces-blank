// test/own-email.test.mjs -- sending from a company's own address, against a real little mail server with STARTTLS and a password.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net"; import os from "node:os"; import path from "node:path"; import tls from "node:tls";
process.env.NODE_ENV = "test"; process.env.INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString("base64"); process.env.RESEND_API_KEY = "re_test";
const { ObjectId } = await import("mongodb"); const { connectToDatabase, default: client } = await import("../src/lib/mongodb.js"); const O = await import("../src/lib/ownEmail.js"); const { sendEmail } = await import("../src/lib/email.js");
const tmp = mkdtempSync(path.join(os.tmpdir(), "own-email-")); const PASS = "app-pass-UNICORN"; const mail = []; let mode = ""; let server, conns = 0; const real = globalThis.fetch; const resend = [];
const owner = { role: "owner" }; const orgs = []; let A, B; const db = async () => (await connectToDatabase()).db;
const org = async (plan) => { const _id = new ObjectId(); orgs.push(_id); await (await db()).collection("orgs").insertOne({ _id, name: "Own Mail Ltd", plan, ownerEmail: "o@own.test", createdAt: new Date().toISOString() }); return String(_id); };
function talk(sock, ctx) { // enough of SMTP for one client
  let s = sock, buf = "", data = null, auth = false; const m = {}; const say = (t) => s.write(`${t}\r\n`); conns++;
  const line = (l) => {
    if (data !== null) { if (l === ".") { m.data = data; data = null; if (mode === "hang") return s.destroy(); if (mode === "refuse") return say("550 limit"); mail.push({ ...m }); return say("250 ok"); } data += `${l}\n`; return; }
    if (/^EHLO/.test(l)) { say("250-test"); if (!s.encrypted) say("250-STARTTLS"); return say("250 AUTH PLAIN"); }
    if (l === "STARTTLS") { say("220 go"); sock.removeAllListeners("data"); s = new tls.TLSSocket(sock, { isServer: true, ...ctx }); s.on("error", () => {}); listen(); return; }
    if (/^AUTH PLAIN/.test(l)) { m.secure = !!s.encrypted; auth = Buffer.from(l.slice(11), "base64").toString().split("\0")[2] === PASS; return say(auth ? "235 ok" : "535 no such user SECRETNAME"); }
    if (/^MAIL FROM/.test(l)) { m.from = l; return say(auth ? "250 ok" : "530 auth"); } if (/^RCPT TO/.test(l)) { m.to = l; return say("250 ok"); } if (l === "DATA") { data = ""; return say("354 go"); } if (l === "QUIT") { say("221 bye"); return s.end(); } say("250 ok");
  };
  const listen = () => s.on("data", (b) => { buf += b.toString("utf8"); let i; while ((i = buf.indexOf("\r\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); line(l); } }); sock.on("error", () => {}); listen(); say("220 test");
}
before(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(tmp, "k"), "-out", path.join(tmp, "c"), "-days", "2", "-subj", "/CN=smtp.own.test"], { stdio: "ignore" }); const ctx = { key: readFileSync(path.join(tmp, "k")), cert: readFileSync(path.join(tmp, "c")) };
  server = net.createServer((s) => talk(s, ctx)); await new Promise((r) => server.listen(0, "127.0.0.1", r)); process.env.OWN_EMAIL_TEST_PORT = String(server.address().port); A = await org("business"); B = await org("business");
  globalThis.fetch = async (u, o) => (String(u).startsWith("https://api.resend.com/") ? (resend.push(JSON.parse(o.body)), new Response(JSON.stringify({ id: "r1" }), { status: 200 })) : real(u, o));
});
after(async () => { globalThis.fetch = real; server?.close(); const d = await db(); await d.collection("orgs").deleteMany({ _id: { $in: orgs } }); await d.collection("workflowCredentials").deleteMany({ orgId: { $in: orgs } }); rmSync(tmp, { recursive: true, force: true }); await (await client).close(); });
const input = { address: "Sales@Own-Mail.example.org", name: 'Own "Mail"\r\nBcc: x', host: "smtp.own-mail.example.org", port: 587, password: PASS };
const code = () => /^Subject: Your code: (\d{6})/m.exec(mail.at(-1).data)[1]; const msg = (more = {}) => ({ orgId: A, to: "buyer@shop.example.net", subject: "Invoice 7", text: "Hello", html: "<p>Hello</p>", ...more }); const rec = async () => (await db()).collection("workflowCredentials").findOne({ orgId: new ObjectId(A), status: "ACTIVE" });

test("setting it up: only owners, on the right package, with sound details and a working mailbox", async () => {
  const set = (more, o = A, m = owner) => O.setOwnEmail({ orgId: o, membership: m, actorEmail: "o@own.test", input: { ...input, ...more } });
  assert.equal((await set({}, A, { role: "member" })).status, 403); assert.equal((await O.getOwnEmail({ orgId: A, membership: { role: "member" } })).status, 403); assert.equal((await set({}, await org("starter"))).status, 403);
  for (const x of [{ address: "a@b" }, { address: "a@b.com\r\nX: y" }, { host: "127.0.0.1" }, { host: "localhost" }, { host: "a.b/c" }, { port: 25 }, { port: 22 }, { password: "" }, { password: "a\r\nb" }, { name: "" }, { user: "a\r\nRCPT" }]) assert.equal((await set(x)).status, 400, JSON.stringify(x));
  const no = await set({ password: "wrong" }); assert.match(no.error, /app password/); assert.ok(!no.error.includes("SECRETNAME"), "the server's own text isn't repeated"); assert.equal(await (await db()).collection("workflowCredentials").countDocuments({ orgId: new ObjectId(A), secretEncrypted: { $exists: true } }), 0, "a refused password isn't kept");
  const port = process.env.OWN_EMAIL_TEST_PORT; delete process.env.OWN_EMAIL_TEST_PORT; assert.match((await set({ host: "localhost.localdomain" })).error, /doesn't exist|public internet/); process.env.OWN_EMAIL_TEST_PORT = port;
});
test("a code from the mailbox switches it on; until then nothing changes", async () => {
  const r = await O.setOwnEmail({ orgId: A, membership: owner, actorEmail: "o@own.test", input }); assert.deepEqual([r.ownEmail.on, r.ownEmail.waiting], [false, "sales@own-mail.example.org"]); assert.ok(mail.at(-1).secure, "the password goes only over an encrypted line"); assert.ok(!/^Bcc:/m.test(mail.at(-1).data)); assert.ok(!JSON.stringify(r).includes(PASS));
  assert.equal((await sendEmail(msg())).sent, true); assert.equal(resend.length, 1, "still from our address");
  assert.equal((await O.confirmOwnEmail({ orgId: B, membership: owner, code: code() })).status, 410, "another company can't use the code"); assert.equal((await O.confirmOwnEmail({ orgId: A, membership: owner, code: "x" })).status, 400);
  const ok = await O.confirmOwnEmail({ orgId: A, membership: owner, actorEmail: "o@own.test", code: code() }); assert.deepEqual([ok.ownEmail.on, ok.ownEmail.waiting], [true, null]); const d = await rec(); assert.ok(!JSON.stringify(d).includes(PASS) && !d.check);
});
test("messages leave through the mailbox with all their parts; a repeat isn't sent twice; other companies are untouched", async () => {
  const n = mail.length; const r = await sendEmail(msg({ replyTo: "me@own.example.org", attachments: [{ filename: "a.pdf", content: Buffer.from("PDF").toString("base64"), contentType: "application/pdf" }], headers: { "Message-ID": "<abc@inaya>", "In-Reply-To": "<z@inaya>" } })); assert.deepEqual([r.sent, r.own, mail.length], [true, true, n + 1]); const t = mail.at(-1).data;
  for (const x of [/^From: .*sales@own-mail\.example\.org/m, /^Reply-To: me@own\.example\.org/m, /^Message-ID: <abc@inaya>/m, /^In-Reply-To: <z@inaya>/m, /filename=a\.pdf/, /UERG/]) assert.match(t, x);
  const two = [await sendEmail(msg({ idempotencyKey: "k1" })), await sendEmail(msg({ idempotencyKey: "k1" }))]; assert.ok(two.every((x) => x.sent)); assert.equal(mail.length, n + 2); await Promise.all([1, 2, 3].map(() => sendEmail(msg({ idempotencyKey: "k2" })))); assert.equal(mail.length, n + 3);
  const before = resend.length; await sendEmail(msg({ orgId: B })); await sendEmail({ ...msg(), orgId: undefined }); assert.equal(resend.length, before + 2); assert.equal(mail.length, n + 3);
});
test("a refusal goes out from our address and rests the mailbox; an unknown end is never sent twice", async () => {
  mode = "refuse"; const a = resend.length; const r = await sendEmail(msg({ idempotencyKey: "k3" })); assert.ok(r.sent && !r.own); assert.equal(resend.length, a + 1); assert.match((await O.getOwnEmail({ orgId: A, membership: owner })).ownEmail.problem, /refused the message \(code 550\)/); const c = conns; await sendEmail(msg()); assert.equal(conns, c, "resting"); assert.equal(resend.length, a + 2);
  const d = await db(); const wake = () => d.collection("workflowCredentials").updateOne({ orgId: new ObjectId(A), status: "ACTIVE" }, { $unset: { "own.problemAt": "" } }); await wake(); mode = "hang"; const u = await sendEmail(msg({ idempotencyKey: "k4" })); assert.deepEqual([u.sent, u.reason, resend.length], [false, "network_error", a + 2]); await wake(); mode = ""; const n = mail.length; assert.equal((await sendEmail(msg({ idempotencyKey: "k4" }))).sent, false); assert.equal(mail.length, n);
  assert.ok((await sendEmail(msg())).own); assert.equal((await O.getOwnEmail({ orgId: A, membership: owner })).ownEmail.problem, null, "works again");
});
test("a smaller package or turning it off goes back to our address, and the password is gone", async () => {
  const d = await db(); const n = mail.length; await d.collection("orgs").updateOne({ _id: new ObjectId(A) }, { $set: { plan: "starter" } }); assert.ok(!(await sendEmail(msg())).own); await d.collection("orgs").updateOne({ _id: new ObjectId(A) }, { $set: { plan: "business" } });
  assert.equal((await O.removeOwnEmail({ orgId: A, membership: owner, actorEmail: "o@own.test" })).ownEmail.on, false); assert.ok(!(await sendEmail(msg())).own); assert.equal(mail.length, n); assert.equal(await d.collection("workflowCredentials").countDocuments({ orgId: new ObjectId(A), secretEncrypted: { $exists: true } }), 0);
  let last; for (let i = 0; i < 12; i++) last = await O.setOwnEmail({ orgId: B, membership: owner, actorEmail: "o@own.test", input: { ...input, password: "wrong" } }); assert.equal(last.status, 429);
});

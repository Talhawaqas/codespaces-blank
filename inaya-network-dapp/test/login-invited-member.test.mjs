// test/login-invited-member.test.mjs -- an invited person whose 30-minute invitation link ran out can still get in:
// asking for a sign-in link sends an invitation link, and using it makes them an active member. Synthetic data; nothing is e-mailed.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

delete process.env.RESEND_API_KEY;
const { getOrgCollections, consumeLoginToken } = await import("../src/lib/orgs.js");
const { POST } = await import("../src/app/api/orgs/login/request/route.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;

const RUN = randomBytes(3).toString("hex");
const emails = [`invited-${RUN}@example.com`, `old-${RUN}@example.com`, `nobody-${RUN}@example.com`];
const orgIds = [];
after(async () => {
  const c = await getOrgCollections();
  await c.orgMembers.deleteMany({ email: { $in: emails } });
  await c.magicLinks.deleteMany({ email: { $in: emails } });
  await c.db.collection("org_sessions").deleteMany({ email: { $in: emails } }).catch(() => {});
  for (const id of orgIds) await c.orgs.deleteMany({ _id: id });
  await (await clientPromise).close().catch(() => {});
});
const ask = (email) => POST(new Request("http://localhost/api/orgs/login/request", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${RUN.length}.1` }, body: JSON.stringify({ email }) }));

test("expired invite: sign-in request sends an invite link that activates the member", async () => {
  const c = await getOrgCollections();
  const orgId = (await c.orgs.insertOne({ name: `Invite Co ${RUN}`, createdAt: new Date().toISOString() })).insertedId; orgIds.push(orgId);
  const invitedAt = new Date(Date.now() - 6 * 24 * 3600 * 1000).toISOString();
  await c.orgMembers.insertOne({ orgId, email: emails[0], role: "member", status: "invited", invitedAt });
  const r = await ask(emails[0]); const d = await r.json();
  assert.equal(r.status, 200); assert.equal(d.sent, true); assert.ok(d.loginUrl, "a link was made");
  const link = await c.magicLinks.findOne({ email: emails[0] }, { sort: { createdAt: -1 } });
  assert.equal(link.purpose, "invite"); assert.equal(String(link.orgId), String(orgId));
  const token = new URL(d.loginUrl).searchParams.get("token");
  const res = await consumeLoginToken(token);
  assert.ok(!res.error, JSON.stringify(res));
  assert.equal((await c.orgMembers.findOne({ email: emails[0] })).status, "active");
});

test("invite older than 30 days, or no invite at all: same reply, no link made", async () => {
  const c = await getOrgCollections();
  const orgId = (await c.orgs.insertOne({ name: `Old Co ${RUN}`, createdAt: new Date().toISOString() })).insertedId; orgIds.push(orgId);
  await c.orgMembers.insertOne({ orgId, email: emails[1], role: "member", status: "invited", invitedAt: new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString() });
  for (const e of [emails[1], emails[2]]) {
    const d = await (await ask(e)).json();
    assert.deepEqual(d, { sent: true });
    assert.equal(await c.magicLinks.countDocuments({ email: e }), 0);
  }
});

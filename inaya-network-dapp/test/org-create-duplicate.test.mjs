// test/org-create-duplicate.test.mjs -- Launch Readiness: creating the same company twice in a row (double click, retry,
// second tab) gives back the first company instead of making two. Synthetic data; nothing is e-mailed.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

delete process.env.RESEND_API_KEY;
const { getOrgCollections, createSession } = await import("../src/lib/orgs.js");
const { POST } = await import("../src/app/api/orgs/create/route.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;
const { NextRequest } = await import("next/server");

const RUN = randomBytes(3).toString("hex");
const email = `dupe-${RUN}@example.com`;
after(async () => {
  const c = await getOrgCollections();
  await c.orgs.deleteMany({ ownerEmail: email });
  await c.orgMembers.deleteMany({ email });
  await c.magicLinks.deleteMany({ email });
  await c.sessions.deleteMany({ email }).catch(() => {});
  await (await clientPromise).close().catch(() => {});
});
let ip = 0;
const create = (body, token) => POST(new NextRequest("http://localhost/api/orgs/create", { method: "POST",
  headers: { "content-type": "application/json", "x-forwarded-for": `10.77.${RUN.length}.${++ip}`, ...(token ? { cookie: `inaya_org_session=${token}` } : {}) }, body: JSON.stringify(body) }));

test("same owner + same name within 10 minutes returns the first company", async () => {
  const { sessionToken } = await createSession(email);
  const a = await (await create({ orgName: `Dupe Co ${RUN}` }, sessionToken)).json();
  const b = await (await create({ orgName: `  dupe   co ${RUN.toUpperCase()} ` }, sessionToken)).json();
  assert.ok(a.orgId); assert.equal(b.orgId, a.orgId); assert.equal(b.existing, true);
  const c = await getOrgCollections();
  assert.equal(await c.orgs.countDocuments({ ownerEmail: email }), 1);
  assert.equal(await c.orgMembers.countDocuments({ email }), 1);
});

test("a different name, or the same name after 10 minutes, makes a new company", async () => {
  const { sessionToken } = await createSession(email);
  const c = await getOrgCollections();
  const other = await (await create({ orgName: `Second Co ${RUN}` }, sessionToken)).json();
  assert.ok(other.orgId); assert.ok(!other.existing);
  await c.orgs.updateMany({ ownerEmail: email, name: `Dupe Co ${RUN}` }, { $set: { createdAt: new Date(Date.now() - 11 * 60 * 1000).toISOString() } });
  const again = await (await create({ orgName: `Dupe Co ${RUN}` }, sessionToken)).json();
  assert.ok(!again.existing);
  assert.equal(await c.orgs.countDocuments({ ownerEmail: email, name: `Dupe Co ${RUN}` }), 2);
});

test("signed-out repeat also reuses the company and still sends a sign-in link", async () => {
  const e2 = `anon-${RUN}@example.com`;
  try {
    const a = await (await create({ orgName: `Anon Co ${RUN}`, ownerEmail: e2 })).json();
    const b = await (await create({ orgName: `Anon Co ${RUN}`, ownerEmail: e2 })).json();
    assert.equal(b.orgId, a.orgId); assert.ok(b.loginUrl, "link made (no mail key in tests)");
    const c = await getOrgCollections();
    assert.equal(await c.orgs.countDocuments({ ownerEmail: e2 }), 1);
  } finally {
    const c = await getOrgCollections();
    await c.orgs.deleteMany({ ownerEmail: e2 }); await c.orgMembers.deleteMany({ email: e2 }); await c.magicLinks.deleteMany({ email: e2 });
  }
});

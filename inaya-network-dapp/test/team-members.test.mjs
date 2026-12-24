// test/team-members.test.mjs -- removing a person, changing a role, and stored files / spreadsheets that must not run (24 Dec 2026).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
const { getOrgCollections, createSession, ensureOrgIndexes } = await import("../src/lib/orgs.js");
const route = await import("../src/app/api/orgs/members/route.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;
const { csvCell } = await import("../src/lib/csv.js");
const { storedFileHeaders } = await import("../src/lib/s3-compat/safeContent.mjs");
const RUN = randomBytes(3).toString("hex"); const who = (n) => `${n}-${RUN}@example.com`; let orgId, other; const tok = {};
await ensureOrgIndexes(); const c = await getOrgCollections(); const now = new Date().toISOString();
orgId = (await c.orgs.insertOne({ name: `Team ${RUN}`, createdAt: now })).insertedId; other = (await c.orgs.insertOne({ name: `Other ${RUN}`, createdAt: now })).insertedId;
for (const [n, role, status] of [["owner", "owner", "active"], ["admin", "admin", "active"], ["admin2", "admin", "active"], ["staff", "member", "active"], ["staff2", "member", "active"], ["new", "member", "invited"]]) {
  await c.orgMembers.insertOne({ orgId, email: who(n), role, status, invitedAt: now, joinedAt: now, departmentIds: [] }); tok[n] = (await createSession(who(n))).sessionToken; }
await c.orgMembers.insertOne({ orgId: other, email: who("rival"), role: "owner", status: "active", joinedAt: now }); tok.rival = (await createSession(who("rival"))).sessionToken;
after(async () => { await c.orgMembers.deleteMany({ orgId: { $in: [orgId, other] } }); await c.orgs.deleteMany({ _id: { $in: [orgId, other] } }); await (await clientPromise).close().catch(() => {}); });
const call = async (as, method, email, role) => { const r = await route[method](new Request("http://localhost/api/orgs/members", { method, headers: { "content-type": "application/json", authorization: `Bearer ${tok[as]}` }, body: JSON.stringify({ orgId: String(orgId), email: who(email), role }) })); return { status: r.status, ...(await r.json()) }; };
const row = (n) => c.orgMembers.findOne({ orgId, email: who(n) });

test("staff, a rival company and an admin acting on another admin or the owner are refused", async () => {
  assert.equal((await call("staff", "DELETE", "staff2")).status, 403); assert.equal((await call("staff", "PATCH", "staff", "admin")).status, 403); assert.equal((await call("rival", "DELETE", "staff")).status, 403);
  assert.equal((await call("admin", "DELETE", "admin2")).status, 403); assert.equal((await call("admin", "DELETE", "owner")).status, 403); assert.equal((await call("admin", "PATCH", "owner", "member")).status, 403);
  assert.equal((await call("admin", "PATCH", "admin", "member")).status, 409); assert.equal((await call("owner", "DELETE", "owner")).status, 409); assert.equal((await call("owner", "PATCH", "staff", "owner")).status, 400);
  for (const n of ["owner", "admin", "admin2", "staff", "staff2"]) assert.equal((await row(n)).status, "active");
});
test("a removed person is out straight away, on the next request, and can be invited again", async () => {
  assert.equal((await call("admin", "DELETE", "staff")).status, 200); const m = await row("staff"); assert.equal(m.status, "revoked");
  const r = await route.GET(new Request(`http://localhost/api/orgs/members?orgId=${orgId}`, { headers: { authorization: `Bearer ${tok.staff}` } })); assert.ok([401, 403].includes(r.status));
  assert.equal((await call("owner", "DELETE", "new")).status, 200); assert.equal(await row("new"), null, "an invitation is simply cancelled");
});
test("the owner changes roles; an admin made a member can no longer manage", async () => {
  assert.equal((await call("owner", "PATCH", "admin2", "member")).role, "member"); assert.equal((await call("admin2", "DELETE", "staff2")).status, 403);
  assert.equal((await call("admin", "PATCH", "staff2", "admin")).status, 200); assert.equal((await row("staff2")).role, "admin");
});
test("spreadsheet cells can't run as formulas; numbers and phone numbers are unchanged", () => {
  assert.equal(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`); assert.equal(csvCell("@SUM(1)"), "'@SUM(1)"); assert.equal(csvCell("-1+cmd|x"), "'-1+cmd|x"); assert.equal(csvCell(" =1+1"), "' =1+1");
  assert.equal(csvCell(-5.5), "-5.5"); assert.equal(csvCell("-12.40"), "-12.40"); assert.equal(csvCell("+92 300 1234567"), "+92 300 1234567"); assert.equal(csvCell("Smith, Jo"), '"Smith, Jo"'); assert.equal(csvCell(null), "");
});
test("a stored web page is downloaded, never opened as a page of ours", () => {
  for (const t of ["text/html", "TEXT/HTML; charset=utf-8", "image/svg+xml", "application/xhtml+xml", "text/xml", "application/javascript"]) assert.equal(storedFileHeaders(t)["Content-Disposition"], "attachment", t);
  assert.equal(storedFileHeaders("text/html,x\r\nx")["Content-Type"], "application/octet-stream"); const p = storedFileHeaders("application/pdf"); assert.equal(p["Content-Type"], "application/pdf"); assert.equal(p["Content-Disposition"], undefined); assert.match(p["Content-Security-Policy"], /^sandbox/);
});

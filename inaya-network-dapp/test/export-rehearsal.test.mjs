// test/export-rehearsal.test.mjs -- Launch Readiness 8.1: customer data export rehearsal on the test copy.
// A synthetic company downloads "all company data" through the real route; the ZIP is opened and checked against the
// database: every record present, nothing from another company, no secrets, sign-in data left out, owner/admin only.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { NextRequest } from "next/server";

const { getOrgCollections, createSession } = await import("../src/lib/orgs.js");
const { connectToDatabase } = await import("../src/lib/mongodb.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;
const { GET } = await import("../src/app/api/orgs/export-zip/route.js");

const RUN = randomBytes(3).toString("hex");
const owner = `exp-owner-${RUN}@example.com`; const staff = `exp-staff-${RUN}@example.com`; const outsider = `exp-other-${RUN}@example.com`;
let A; let B; const dir = mkdtempSync(join(tmpdir(), "export-rehearsal-"));
export const report = {};

before(async () => {
  const c = await getOrgCollections(); const { db } = await connectToDatabase();
  A = (await c.orgs.insertOne({ name: `Export Co ${RUN}`, ownerEmail: owner, plan: "starter", createdAt: new Date().toISOString() })).insertedId;
  B = (await c.orgs.insertOne({ name: `Other Co ${RUN}`, ownerEmail: outsider, plan: "starter", createdAt: new Date().toISOString() })).insertedId;
  await c.orgMembers.insertMany([
    { orgId: A, email: owner, role: "owner", status: "active" },
    { orgId: A, email: staff, role: "member", status: "active" },
    { orgId: B, email: outsider, role: "owner", status: "active" },
  ]);
  await c.products.insertMany(Array.from({ length: 500 }, (_, i) => ({ orgId: A, sku: `A-${RUN}-${i}`, name: `Product ${i}`, price: 100 + i })));
  await c.crmContacts.insertMany(Array.from({ length: 300 }, (_, i) => ({ orgId: A, name: `Customer ${i}`, email: `cust${i}-${RUN}@example.com` })));
  await c.products.insertMany(Array.from({ length: 20 }, (_, i) => ({ orgId: B, sku: `B-${RUN}-${i}`, name: `Other product ${i}` })));
  await db.collection("org_webhooks").insertOne({ orgId: A, url: "https://example.com/hook", signingSecret: "should-not-leak", apiKey: "should-not-leak-either" });
  await db.collection("org_api_keys").insertOne({ orgId: A, keyHash: "x", label: "test" });
});
after(async () => {
  const c = await getOrgCollections(); const { db } = await connectToDatabase();
  for (const oid of [A, B]) {
    await c.orgs.deleteOne({ _id: oid });
    for (const n of ["org_members", "products", "crm_contacts", "org_webhooks", "org_api_keys", "org_activity_log", "activity_log"]) await db.collection(n).deleteMany({ orgId: oid }).catch(() => {});
  }
  await c.sessions.deleteMany({ email: { $in: [owner, staff, outsider] } }).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
  await (await clientPromise).close().catch(() => {});
});

const get = async (email, orgId) => {
  const { sessionToken } = await createSession(email);
  return GET(new NextRequest(`http://localhost/api/orgs/export-zip?orgId=${orgId}`, { headers: { cookie: `inaya_org_session=${sessionToken}` } }));
};

test("owner downloads the ZIP; every record is there and matches the database", async () => {
  const t0 = performance.now();
  const res = await get(owner, String(A));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.match(res.headers.get("content-disposition"), /inaya-Export-Co-[a-f0-9]+-data-\d{4}-\d{2}-\d{2}\.zip/);
  const buf = Buffer.from(await res.arrayBuffer());
  report.ms = Math.round(performance.now() - t0); report.bytes = buf.length;
  writeFileSync(join(dir, "export.zip"), buf);
  execFileSync("unzip", ["-q", "-o", join(dir, "export.zip"), "-d", join(dir, "out")]);
  const files = readdirSync(join(dir, "out", "records"));
  report.files = files.length;
  assert.ok(readFileSync(join(dir, "out", "README.txt"), "utf8").includes("Passwords, sign-in tokens, API keys"));
  const products = JSON.parse(readFileSync(join(dir, "out", "records", "products.json"), "utf8"));
  const contacts = JSON.parse(readFileSync(join(dir, "out", "records", "crm_contacts.json"), "utf8"));
  assert.equal(products.length, 500); assert.equal(contacts.length, 300);
  const skus = new Set(products.map((p) => p.sku)); assert.ok(skus.has(`A-${RUN}-0`) && skus.has(`A-${RUN}-499`));
  const members = JSON.parse(readFileSync(join(dir, "out", "records", "org_members.json"), "utf8"));
  assert.deepEqual(members.map((m) => m.email).sort(), [owner, staff].sort());
  report.records = products.length + contacts.length + members.length;
});

test("nothing from another company, no secrets, key and sign-in collections left out", async () => {
  const all = readdirSync(join(dir, "out", "records")).map((f) => readFileSync(join(dir, "out", "records", f), "utf8")).join("\n");
  assert.doesNotMatch(all, new RegExp(`B-${RUN}-|${outsider}`), "other company's data must not appear");
  assert.doesNotMatch(all, /should-not-leak/);
  const hooks = JSON.parse(readFileSync(join(dir, "out", "records", "org_webhooks.json"), "utf8"));
  assert.equal(hooks[0].signingSecret, "[removed]"); assert.equal(hooks[0].apiKey, "[removed]"); assert.equal(hooks[0].url, "https://example.com/hook");
  const names = readdirSync(join(dir, "out", "records"));
  assert.ok(!names.includes("org_api_keys.json"), "API key records are not exported");
  assert.ok(!names.some((n) => /session|token|magic|mfa|webauthn/i.test(n)), names.join(","));
});

test("staff member and another company's owner are refused; no orgId is a 400", async () => {
  assert.equal((await get(staff, String(A))).status, 403);
  assert.ok([401, 403, 404].includes((await get(outsider, String(A))).status));
  const noOrg = await GET(new NextRequest("http://localhost/api/orgs/export-zip"));
  assert.equal(noOrg.status, 400);
  const anon = await GET(new NextRequest(`http://localhost/api/orgs/export-zip?orgId=${A}`));
  assert.ok([401, 403].includes(anon.status));
  console.log("# rehearsal", JSON.stringify(report));
});

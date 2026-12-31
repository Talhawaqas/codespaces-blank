// test/affiliate-kit.test.mjs -- the seller kit download: only a signed-in, active affiliate on the current terms, only the listed files.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { ObjectId } from "mongodb";
import mongoClientPromise, { connectToDatabase } from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8); const HOME = new ObjectId(); process.env.SALES_HOME_ORG_ID = String(HOME); process.env.AFFILIATE_PROGRAM = "on";
const S = await import("../src/lib/salesPortal/core.js"); const A = await import("../src/lib/salesPortal/affiliate.js");
const { KIT_FILES } = await import("../src/lib/salesPortal/affiliateKit.js"); const { hashToken } = await import("../src/lib/orgs.js");
const { GET } = await import("../src/app/api/affiliates/[[...path]]/route.js");
const db = async () => (await connectToDatabase()).db;
async function req(email) { const h = {}; if (email) { const tok = randomUUID(); await (await db()).collection("sessions").insertOne({ tokenHash: hashToken(tok), email, expiresAt: new Date(Date.now() + 3600e3).toISOString() }); h.authorization = `Bearer ${tok}`; } return { headers: new Headers(h), cookies: { get: () => undefined } }; }
const get = async (email, ...path) => GET(await req(email), { params: Promise.resolve({ path }) });
const owner = `owner-${RUN}@kit.test`, aff = `aff-${RUN}@kit.test`; const FILE = "Inaya-1-Seller-Guide.pdf";

after(async () => {
  const d = await db();
  await d.collection("calendar_records").deleteMany({ orgId: HOME }); await d.collection("org_members").deleteMany({ orgId: HOME });
  await d.collection("sessions").deleteMany({ email: { $regex: RUN } }); await d.collection("org_activity").deleteMany({ orgId: HOME });
  await (await mongoClientPromise).close();
});

test("the kit opens only after the terms are accepted, and only the listed files are served", async () => {
  await (await db()).collection("org_members").insertOne({ orgId: HOME, email: owner, role: "owner", status: "active" });
  const mgr = await S.managerFromRequest(await req(owner));
  await A.apply({ name: "Kit Seller", email: aff, country: "Pakistan", strategy: "Shops", agree18: true });
  assert.equal((await get(null, "kit", FILE)).status, 401, "signed out");
  assert.equal((await get(aff, "kit", FILE)).status, 403, "applied, not approved");
  const id = (await A.listAffiliates(mgr))[0].id; await A.reviewAffiliate(mgr, id, { decision: "approve" });
  assert.equal((await get(aff, "kit", FILE)).status, 403, "approved, terms not accepted");
  assert.deepEqual((await (await get(aff)).json()).kit, []);

  const p = await S.partnerFromRequest(await req(aff), { type: "affiliate" });
  await A.acceptTerms(p, { version: A.AFFILIATE_TERMS_VERSION, accept: true });
  assert.equal((await (await get(aff)).json()).kit.length, KIT_FILES.length);
  for (const f of KIT_FILES) {
    const r = await get(aff, "kit", f.file); assert.equal(r.status, 200, f.file);
    assert.equal(r.headers.get("content-type"), f.type); assert.match(r.headers.get("content-disposition"), /^attachment/);
    const size = (await stat(`content/affiliate-kit/${f.file}`)).size; assert.equal((await r.arrayBuffer()).byteLength, size);
    assert.ok(size < 4.2 * 1024 * 1024, `${f.file} fits in one response`);
  }
  for (const bad of ["../../package.json", "..%2F..%2Fpackage.json", "nothing.pdf", undefined]) assert.equal((await get(aff, "kit", bad)).status, 404, String(bad));

  // an affiliate still on an older version of the terms has to accept the new one first
  await (await db()).collection("calendar_records").updateOne({ orgId: HOME, email: aff }, { $set: { "agreement.version": "1.0" } });
  assert.equal((await get(aff, "kit", FILE)).status, 403, "older terms");
});

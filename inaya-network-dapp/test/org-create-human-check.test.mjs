// POST /api/orgs/create: a browser needs the Cloudflare human check, a signed-in person does not, and the mobile app (which
// cannot show the check) still works, with a tight limit.
import test, { after } from "node:test"; import assert from "node:assert/strict"; import { randomBytes } from "node:crypto";
delete process.env.RESEND_API_KEY;
const { getOrgCollections, createSession } = await import("../src/lib/orgs.js"); const { POST } = await import("../src/app/api/orgs/create/route.js"); const { connectToDatabase } = await import("../src/lib/mongodb.js"); const { NextRequest } = await import("next/server");
const RUN = randomBytes(3).toString("hex"); const like = new RegExp(`^hc-${RUN}`); const c = await getOrgCollections(); const { db, client } = await connectToDatabase(); const hits = db.collection("rate_limit_hits");
const clearAll = () => hits.deleteMany({ action: "org-create-app-all" }); await clearAll();
const realFetch = globalThis.fetch; const old = process.env.TURNSTILE_SECRET_KEY; process.env.TURNSTILE_SECRET_KEY = "test-secret"; let asked = 0;
globalThis.fetch = async (u, o) => { if (!String(u).includes("challenges.cloudflare.com")) return realFetch(u, o); asked++; return Response.json({ success: new URLSearchParams(o.body).get("response") === "good" }); };
after(async () => { globalThis.fetch = realFetch; if (old === undefined) delete process.env.TURNSTILE_SECRET_KEY; else process.env.TURNSTILE_SECRET_KEY = old; await clearAll(); await c.orgs.deleteMany({ ownerEmail: like }); await c.orgMembers.deleteMany({ email: like }); await c.magicLinks.deleteMany({ email: like }); await c.sessions.deleteMany({ email: like }); await client?.close?.(); });
let n = 0; const mail = (w) => `hc-${RUN}-${w}@example.com`; const has = (w) => c.orgs.countDocuments({ ownerEmail: mail(w) });
const browser = { origin: "https://www.inayanetwork.com", "sec-fetch-site": "same-origin" };
const send = (who, { headers = {}, token, body = {}, ip } = {}) => POST(new NextRequest("http://localhost/api/orgs/create", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip || `10.78.${parseInt(RUN.slice(0, 2), 16)}.${++n}`, ...headers, ...(token ? { cookie: `inaya_org_session=${token}` } : {}) }, body: JSON.stringify({ orgName: `HC ${RUN} ${who}`, ownerEmail: mail(who), ...body }) }));
test("a browser without a passed check creates nothing", async () => {
  for (const [who, o] of [["none", { headers: browser }], ["originonly", { headers: { origin: "https://www.inayanetwork.com" } }], ["bad", { headers: browser, body: { turnstileToken: "bad" } }]]) { const r = await send(who, o); assert.equal(r.status, 403, who); assert.equal((await r.json()).code, "HUMAN_CHECK"); assert.equal(await has(who), 0); }
});
test("a browser that passed creates the company", async () => { assert.equal((await send("ok", { headers: browser, body: { turnstileToken: "good" } })).status, 200); assert.equal(await has("ok"), 1); });
test("someone already signed in skips the check", async () => { const before = asked; const { sessionToken } = await createSession(mail("in")); assert.equal((await send("in", { headers: browser, token: sessionToken })).status, 200); assert.equal(asked, before); });
test("the mobile app still works, twice an hour per network and 20 a day in total", async () => {
  const ip = `10.79.${parseInt(RUN.slice(0, 2), 16)}.250`; const got = []; for (const w of ["m1", "m2", "m3"]) got.push((await send(w, { ip })).status); assert.deepEqual(got, [200, 200, 429]); assert.equal(await has("m3"), 0);
  await hits.updateOne({ action: "org-create-app-all" }, { $set: { hits: Array.from({ length: 20 }, () => new Date()) } }); assert.equal((await send("m4")).status, 429); assert.equal(await has("m4"), 0);
});

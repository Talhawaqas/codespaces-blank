// POST /api/affiliates/apply needs the Cloudflare human check when its secret is set, and saves nothing without it.
import { test, after } from "node:test"; import assert from "node:assert/strict"; import { randomUUID } from "node:crypto";
import { connectToDatabase } from "../src/lib/mongodb.js"; import { K, col } from "../src/lib/salesPortal/core.js";
const { POST } = await import("../src/app/api/affiliates/[[...path]]/route.js");
const RUN = randomUUID().slice(0, 8); const email = `human-${RUN}@x.test`; const realFetch = globalThis.fetch; const old = { s: process.env.TURNSTILE_SECRET_KEY, p: process.env.AFFILIATE_PROGRAM }; let sent = null; let n = 0;
process.env.AFFILIATE_PROGRAM = "on"; process.env.TURNSTILE_SECRET_KEY = "test-secret";
globalThis.fetch = async (url, o) => { if (!String(url).includes("challenges.cloudflare.com")) return realFetch(url, o); sent = Object.fromEntries(o.body); return Response.json({ success: sent.response === "good" }); };
const send = (extra) => POST(new Request("http://localhost/api/affiliates/apply", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${parseInt(RUN.slice(0, 2), 16)}.${++n}` }, body: JSON.stringify({ name: "Test Person", email, country: "US", strategy: "My clients", agree18: true, ...extra }) }), { params: Promise.resolve({ path: ["apply"] }) });
const saved = async () => (await col()).countDocuments({ kind: K.partner, email });
after(async () => { await (await col()).deleteMany({ email }); globalThis.fetch = realFetch; for (const [k, v] of [["TURNSTILE_SECRET_KEY", old.s], ["AFFILIATE_PROGRAM", old.p]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; const { client } = await connectToDatabase(); await client?.close?.(); });
test("an application without a passed human check is refused and not saved", async () => {
  let r = await send({}); assert.equal(r.status, 403); assert.equal((await r.json()).code, "HUMAN_CHECK"); assert.equal(sent, null);
  r = await send({ turnstileToken: "bad" }); assert.equal(r.status, 403); assert.equal(sent.response, "bad"); assert.equal(await saved(), 0);
});
test("a passed human check lets the application in", async () => {
  const r = await send({ turnstileToken: "good" }); assert.equal(r.status, 200); assert.match((await r.json()).message, /review the application/); assert.equal(await saved(), 1);
});

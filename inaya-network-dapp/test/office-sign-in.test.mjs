// A 100-person company behind one internet address signs in at nine o'clock: nobody may be refused, while one inbox still can't be flooded.
import test from "node:test"; import assert from "node:assert/strict";
process.env.MONGODB_URI ||= process.env.TEST_MONGODB_URI;
const { POST } = await import("../src/app/api/orgs/login/request/route.js"); const { connectToDatabase } = await import("../src/lib/mongodb.js");
const RUN = Date.now().toString(36); const ip = `203.0.113.${1 + (Date.now() % 250)}`;
const ask = async (email) => (await POST(new Request("https://www.inayanetwork.com/api/orgs/login/request", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ email }) }))).status;
test.after(async () => { const { client } = await connectToDatabase(); await client.close(); });
test("120 people of one office can all ask for their sign-in link", async () => {
  const out = []; for (let i = 0; i < 120; i += 10) out.push(...(await Promise.all(Array.from({ length: 10 }, (_, k) => ask(`p${i + k}-${RUN}@office.test`)))));
  assert.deepEqual([...new Set(out)], [200]);
});
test("one inbox still gets at most five links in fifteen minutes", async () => {
  const out = []; for (let i = 0; i < 7; i++) out.push(await ask(`flood-${RUN}@office.test`)); assert.deepEqual(out, [200, 200, 200, 200, 200, 429, 429]);
});

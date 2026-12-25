// Notices for a dApp space: only people who took up the team key are told, each kind at most once an hour, and nothing from the project is in them.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
const uri = process.env.TEST_MONGODB_URI; const sent = [];
mock.module("../src/lib/email.js", { namedExports: { sendEmail: async (m) => { sent.push(m); return { sent: true }; } } });
test("wallets get the dApp's notice, emails a short email, strangers nothing", { skip: !uri && "TEST_MONGODB_URI is not set" }, async () => {
  const { tellSpace } = await import("../src/lib/code/private/tell.js"); const { getOrgCollections, toObjectId } = await import("../src/lib/orgs.js"); const { db } = await getOrgCollections(); const id = () => toObjectId([...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join(""));
  const orgId = id(); const run = String(orgId); const addr = `0x${run}${run}`.slice(0, 42); const m = [`email:a-${run}@example.test`, `wallet:${addr}`, `email:stranger-${run}@example.test`, `removed:abc`].map((who, i) => ({ _id: id(), who, role: "member", status: i === 3 ? "removed" : "active" }));
  after(async () => { await db.collection("_meta").deleteOne({ _id: orgId }); await db.collection("notifications").deleteMany({ walletAddress: addr }); });
  await db.collection("_meta").insertOne({ _id: orgId, kind: "codeSpace", name: "Buy cheap pills http://x.test", members: m, code: { vault: { members: [0, 1, 3].map((i) => ({ memberId: String(m[i]._id) })) } } });
  const all = m.map((x) => String(x._id)); await tellSpace({ orgId: run, memberIds: all, what: "issue" }); await tellSpace({ orgId: run, memberIds: all, what: "issue" }); await tellSpace({ orgId: run, memberIds: all, what: "comment" });
  assert.deepEqual(sent.map((x) => x.to), [`a-${run}@example.test`]); assert.ok(!/pills|x\.test\/|undefined/.test(JSON.stringify({ ...sent[0], to: "" }))); const n = await db.collection("notifications").find({ walletAddress: addr }).toArray(); assert.deepEqual(n.map((x) => x.type).sort(), ["inaya_code_comment", "inaya_code_issue"]); assert.equal(n[0].actionUrl, "/code");
  await tellSpace({ orgId: String(id()), memberIds: all, what: "issue" }); assert.equal(sent.length, 1);
});

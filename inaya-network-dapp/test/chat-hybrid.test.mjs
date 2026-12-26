// test/chat-hybrid.test.mjs -- Secure Chat with the post-quantum hybrid (X-Wing: X25519 + ML-KEM-768). New conversations use it, one with a device that
// has only the older keys stays classic so nobody misses a message, older conversations keep working, and the kinds cannot be mixed. Real MLS, real MongoDB.
import { test, before, after } from "node:test"; import assert from "node:assert/strict";
import { setup, teardown, makeChatOrg, client } from "./_chat-fixtures.mjs"; import { chatDb, CHAT_SUITE, CHAT_SUITE_PQ, LIMITS } from "../src/lib/chat/common.js";
import * as M from "../src/lib/chat/client/mls.js"; const T = { timeout: 200000 }; let org, A, B, C, k, id;
before(async () => { await setup(); k = await chatDb(); org = await makeChatOrg("hybrid"); [A, B, C] = await Promise.all([client(org, org.alice), client(org, org.bob), client(org, org.carol)]); }); after(teardown);
const talk = async (conv, from, to, text) => { await from.send(conv, { text }); for (const x of to) { await x.sync(); assert.ok((await x._msgs(conv)).some((m) => m.text === text), `${x.email} reads "${text}"`); } };

test("each device publishes both kinds of keys, and a new conversation is hybrid on the devices themselves", T, async () => {
  const st = await A.api.keyPackageStatus({ deviceId: A.device.deviceId }); assert.deepEqual([st.available, st.lastResort, st.pq.available, st.pq.lastResort], [10, 1, 30, 1]);
  ({ conversationId: id } = await A.createConversation({ kind: "group", emails: [org.bob.email] })); await B.sync();
  assert.equal((await k.conversations.findOne({ _id: id })).suite, CHAT_SUITE_PQ); assert.deepEqual([await A.isHybrid(id), await B.isHybrid(id)], [true, true]);
  await talk(id, A, [B], "hello from a hybrid chat"); await talk(id, B, [A], "and back");
  const leaf = (await A._state(id)).ratchetTree[0].leaf; assert.equal(leaf.hpkePublicKey.length, 1216, "ML-KEM-768 (1184 bytes) and X25519 (32 bytes)");
});
test("adding and removing people works, and the removed person can't read on", T, async () => {
  await A.addParticipants(id, [org.carol.email]); await C.sync(); await B.sync(); assert.equal(await C.isHybrid(id), true); await talk(id, C, [A, B], "carol is in");
  const stale = await C._state(id); await A.removeParticipant(id, org.carol.email); await B.sync(); await talk(id, A, [B], "without carol");
  const last = (await k.messages.find({ conversationId: id, kind: "app" }).sort({ seq: -1 }).limit(1).toArray())[0]; await assert.rejects(M.decryptApplication({ state: stale, wire: M.fromB64(last.ciphertext) }));
});
test("a device that has not opened chat since the update keeps the conversation classic, and a tab with the old code can still start one", T, async () => {
  await k.keyPackages.deleteMany({ deviceId: C.device.deviceId, suite: CHAT_SUITE_PQ }); await k.keyPackages.updateMany({ deviceId: C.device.deviceId }, { $unset: { suite: "" } }); // exactly what the older code stored
  const g = (await A.createConversation({ kind: "group", emails: [org.bob.email, org.carol.email] })).conversationId; assert.equal((await k.conversations.findOne({ _id: g })).suite, CHAT_SUITE);
  assert.equal(await A.isHybrid(g), false); await k.conversations.updateOne({ _id: g }, { $unset: { suite: "" } }); await B.sync(); await C.sync(); await talk(g, A, [B, C], "nobody misses this");
  const D = await client(org, org.dave); await A.addParticipants(g, [org.dave.email]); await D.sync(); await talk(g, D, [A, B, C], "a new device joins an old chat");
  await C.replenishKeyPackages(); const after = (await A.createConversation({ kind: "group", emails: [org.carol.email, org.bob.email] })).conversationId; assert.equal(await A.isHybrid(after), true, "after opening chat once, new ones are hybrid");
  const old = await A.api.createConversation({ deviceId: A.device.deviceId, conversationId: "ab".repeat(12), kind: "group", emails: [org.bob.email] }); assert.equal(old.conversation.suite, CHAT_SUITE);
});
test("a classic key can't be slipped into a hybrid conversation", T, async () => {
  const g = (await A.createConversation({ kind: "group", emails: [org.bob.email] })).conversationId; await A.api.addParticipants({ conversationId: g, emails: [org.carol.email] });
  const weak = await k.keyPackages.findOne({ deviceId: C.device.deviceId, status: "available", suite: CHAT_SUITE }) || await k.keyPackages.findOne({ deviceId: C.device.deviceId, status: "available", suite: null }); const state = await A._state(g);
  await assert.rejects(M.buildCommit({ state, adds: [M.fromB64(weak.bytes)] }), "the device refuses it itself");
});
test("a commit that adds 100 devices at once fits the limits", T, async () => {
  const sig = await M.newSignatureKeys(); const cfg = M.clientConfigFor(M.makeAuthService()); const dev = (n) => M.deviceIdentity(org.oid, `p${n}@example.com`, String(n).padStart(24, "0"));
  const make = async (n) => M.makeKeyPackage({ identity: dev(n), sigKeys: n ? await M.newSignatureKeys() : sig, suite: CHAT_SUITE_PQ }); let state = await M.createGroupState({ groupIdHex: "cd".repeat(12), kp: await make(0), clientConfig: cfg });
  for (const round of [0, 1]) { // the second round is a conversation near the 200 people limit
    const adds = []; for (let i = 1; i <= 99; i++) adds.push((await make(round * 99 + i)).wire); const c = await M.buildCommit({ state, adds }); state = c.newState;
    console.log("commit", c.commitWire.length, "welcome", c.welcomeWire.length, "key package", adds[0].length); assert.ok(adds[0].length < LIMITS.maxKeyPackageBytes); assert.ok(c.commitWire.length < LIMITS.maxCommitBytes && c.welcomeWire.length < LIMITS.maxWelcomeBytes);
  }
});

test("both people on new devices: the old direct chat can't open there, so they can start a new one; nobody else can replace it", T, async () => {
  const d = (await A.createConversation({ kind: "direct", emails: [org.bob.email] })).conversationId; await B.sync(); await talk(d, A, [B], "on the old laptops"); const A2 = await client(org, org.alice), B2 = await client(org, org.bob);
  const again = await A2.createConversation({ kind: "direct", emails: [org.bob.email] }); assert.deepEqual([again.existed, again.here, again.conversationId], [true, false, d]);
  const same = await A.createConversation({ kind: "direct", emails: [org.bob.email], startNew: true }); assert.deepEqual([same.existed, same.here], [true, true], "a device that is in it can't replace it");
  const n = await A2.createConversation({ kind: "direct", emails: [org.bob.email], startNew: true }); assert.equal(n.existed, false); assert.notEqual(n.conversationId, d); await B2.sync(); await talk(n.conversationId, A2, [B2], "on the new ones"); await talk(n.conversationId, B2, [A2], "hello again"); await talk(d, B, [A], "the old one still works where it is");
  const found = await B2.createConversation({ kind: "direct", emails: [org.alice.email] }); assert.deepEqual([found.conversationId, found.here], [n.conversationId, true], "from now on the new one is the chat of the two");
});
test("the browser build keeps every package the chat's suites need (next.config leaves unused ones out)", async () => {
  const { readFileSync } = await import("node:fs"); const conf = readFileSync(new URL("../next.config.mjs", import.meta.url), "utf8"); const out = JSON.parse(/const unused = (\[[^\]]*\])/.exec(conf)[1]);
  for (const need of ["@hpke/core", "@hpke/common", "@hpke/dhkem-x25519", "@hpke/hybridkem-x-wing"]) assert.ok(!out.includes(need), `${need} is left out of the browser: Secure Chat could not start`);
});

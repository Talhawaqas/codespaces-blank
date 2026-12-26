// test/chat-backup.test.mjs -- the chat backup: history comes back on a new device with the passphrase and nothing else opens it; two devices can't undo each
// other; deleted messages stay deleted; leaving, removal and the organization's switch are respected. Real MLS, real MongoDB.
import { test, before, after } from "node:test"; import assert from "node:assert/strict";
import { setup, teardown, makeChatOrg, client } from "./_chat-fixtures.mjs"; import { chatDb } from "../src/lib/chat/common.js"; import { setChatSettings, deleteConversation } from "../src/lib/chat/conversations.js";
import { revokeDevice } from "../src/lib/chat/devices.js"; import { mergeMessages } from "../src/lib/chat/client/backup.js"; const T = { timeout: 200000 }; const PASS = "correct horse battery 42";
let org, A, B, C, k, id; const texts = async (c, conv) => (await c.messages(conv)).map((m) => (m.deleted ? "(deleted)" : m.text)); const blobs = async (q = {}) => k.db.collection("chat_blob_parts").find({ backupOf: { $exists: true }, ...q }).toArray();
const drop = (c) => revokeDevice({ orgId: org.oid, membership: org.alice.membership, actorEmail: c.email, deviceId: c.device.deviceId });
before(async () => { await setup(); k = await chatDb(); org = await makeChatOrg("backup"); [A, B, C] = await Promise.all([client(org, org.alice), client(org, org.bob), client(org, org.carol)]); }); after(teardown);

test("history, title and file keys come back on a new device; the server only ever holds ciphertext", T, async () => {
  ({ conversationId: id } = await A.createConversation({ kind: "group", emails: [org.bob.email, org.carol.email] })); await A.rename(id, "Harbour plans"); await B.sync(); await C.sync();
  for (let i = 0; i < 60; i++) await A.send(id, { text: `UNICORN line ${i}` }); const file = await A.attachFile(id, { bytes: new TextEncoder().encode("the file"), name: "plan.txt", type: "text/plain" }); await A.send(id, { text: "with a file", attachments: [file] }); await B.sync(); await B.send(id, { text: "answer from Bob" }); await A.sync();
  assert.equal((await A.backup.status()).state, "off"); await assert.rejects(A.backup.create("short"), (e) => e.code === "WEAK_PASSPHRASE"); await A.backup.create(PASS); assert.equal((await A.backup.status()).state, "on");
  const rows = await blobs(); assert.ok(rows.length >= 3); const raw = Buffer.concat(rows.map((r) => Buffer.from(r.data.buffer))).toString("latin1") + JSON.stringify(await k.prefs.find({}).toArray()); for (const w of ["UNICORN", "Harbour", "plan.txt", PASS]) assert.ok(!raw.includes(w), w);
  const N = await client(org, org.alice, { label: "New laptop" }); assert.equal((await N.backup.status()).state, "locked"); await assert.rejects(N.backup.unlock("wrong passphrase"), (e) => e.code === "BAD_PASSPHRASE"); assert.deepEqual(await texts(N, id), []);
  const r = await N.backup.unlock(PASS); assert.deepEqual([r.conversations, r.failed], [1, 0]); assert.deepEqual(await texts(N, id), await texts(A, id)); assert.equal(await N.title(id), "Harbour plans");
  await B.sync(); await N.sync(); assert.equal(new TextDecoder().decode((await N.downloadAttachment(id, (await N.messages(id)).find((m) => m.attachments.length).attachments[0]))), "the file");
  await N.send(id, { text: "writing again from the new laptop" }); await B.sync(); assert.ok((await texts(B, id)).includes("writing again from the new laptop")); N1 = N;
}); let N1;
test("two devices save at the same time and neither loses anything", T, async () => {
  await A.sync(); await A.send(id, { text: "only on the old one" }); await Promise.all([A.backup.save(), N1.backup.save()]); await N1.sync(); await B.send(id, { text: "both see this" }); await A.sync(); await N1.sync(); await Promise.all([A.backup.save(), N1.backup.save()]); await A.backup.save(); await N1.backup.save();
  const X = await client(org, org.alice, { label: "Third" }); await X.backup.unlock(PASS); const t = await texts(X, id); for (const w of ["UNICORN line 0", "UNICORN line 59", "only on the old one", "both see this", "writing again from the new laptop"]) assert.equal(t.filter((x) => x === w).length, 1, w);
  assert.equal((await A.backup.save()).saved + (await A.backup.save()).saved, 0, "nothing changed, nothing sent"); await drop(X);
});
test("a message deleted after the save doesn't come back, and an edit keeps its last text", T, async () => {
  const msg = async (t) => (await A.messages(id)).find((m) => m.text === t).serverId; await A.editMessage(id, await msg("UNICORN line 59"), "UNICORN edited"); await A.backup.save(); await A.deleteMessage(id, await msg("UNICORN line 58")); // the deletion is not saved yet
  const X = await client(org, org.alice); await X.backup.unlock(PASS); const t = await texts(X, id); assert.ok(t.includes("UNICORN edited") && !t.includes("UNICORN line 59") && !t.includes("UNICORN line 58") && t.includes("(deleted)")); await drop(X);
  const m = { seq: 1, serverId: "a", at: "1", from: "x", text: "t", attachments: [] }; assert.equal(mergeMessages([{ ...m, editedAt: "2", text: "new" }], [m])[0].text, "new"); assert.equal(mergeMessages([m], [{ ...m, deleted: true, text: "" }])[0].deleted, true);
});
test("nobody else reaches it: other people, a swapped chunk, a second first set-up", T, async () => {
  assert.deepEqual([(await B.api.backupGet()).vault, (await B.api.backupRead({ conversationId: id })).chunks], [null, []]); const v = (await A.api.backupGet()).vault;
  await assert.rejects(B.api.backupPut({ conversationId: id, index: 1, baseRev: 0, keyId: v.keyId, data: "AAAA" }), (e) => e.code === "BACKUP_KEY"); await assert.rejects(N1.backup.create(PASS), (e) => e.code === "BACKUP_EXISTS");
  const rows = (await blobs({ backupOf: A.email })).filter((r) => r.index > 0).sort((a, b) => a.index - b.index); const col = k.db.collection("chat_blob_parts"); await col.updateOne({ _id: rows[0]._id }, { $set: { data: rows[1].data } });
  const X = await client(org, org.alice); const r = await X.backup.unlock(PASS); assert.equal(r.failed, 1, "a chunk moved to another place doesn't open"); await drop(X);
  await A.send(id, { text: "after the damage" }); const known = await A.store.get(`bk:${id}`); delete known[rows[0].index]; await A.store.set(`bk:${id}`, known); await A.backup.save(); const Y = await client(org, org.alice); assert.equal((await Y.backup.unlock(PASS)).failed, 0, "a device that has the messages repairs it"); assert.ok((await texts(Y, id)).includes("UNICORN line 0")); await drop(Y);
  for (const bad of [{ index: -1 }, { index: 1.5 }, { baseRev: -1 }, { data: "%%" }, { data: "" }]) await assert.rejects(A.api.backupPut({ conversationId: id, index: 1, baseRev: 0, keyId: v.keyId, data: "AAAA", ...bad }), (e) => [400, 413].includes(e.status)); await assert.rejects(A.api.backupSet({ vault: { ...v, kdf: { ...v.kdf, iter: 1 } } }), (e) => e.status === 400);
});
test("a new passphrase keeps the saved history; starting over locks the other devices; erasing history here forgets the key", T, async () => {
  await A.backup.changePassphrase("another passphrase 7"); const X = await client(org, org.alice); await assert.rejects(X.backup.unlock(PASS), (e) => e.code === "BAD_PASSPHRASE"); await X.backup.unlock("another passphrase 7"); assert.ok((await texts(X, id)).length > 60); assert.equal((await N1.backup.status()).state, "on");
  await X.clearCache(); assert.deepEqual([await texts(X, id), (await X.backup.status()).state, (await X.store.keys("bk:")).length], [[], "locked", 0]); await X.backup.create("a third passphrase", { replace: true }); assert.equal((await A.backup.status()).state, "locked"); await A.sync(); await A.send(id, { text: "still chatting" }); assert.equal(await A.backup.tick({ force: true }), null); await A.backup.unlock("a third passphrase"); await A.backup.save(); await X.backup.tick({ force: true });
  const Y = await client(org, org.alice); await Y.backup.unlock("a third passphrase"); assert.ok((await texts(Y, id)).includes("still chatting")); for (const d of [X, Y]) await drop(d);
});
test("both people on new devices: the new chat follows the old one and the saved messages are there", T, async () => {
  const d = (await A.createConversation({ kind: "direct", emails: [org.bob.email] })).conversationId; await B.sync(); await A.send(d, { text: "on the old laptop" }); await A.backup.save(); const A2 = await client(org, org.alice); await A2.backup.unlock("a third passphrase");
  const n = await A2.createConversation({ kind: "direct", emails: [org.bob.email], startNew: true }); const row = (await A2.sync()).conversations; const now = row.find((c) => c.id === n.conversationId), old = row.find((c) => c.id === d); assert.deepEqual([now.previousId, now.inGroup, old.replaced, old.inGroup], [d, true, true, false]); assert.deepEqual(await texts(A2, now.previousId), ["on the old laptop"]);
});
test("leaving, removal, deletion and the organization's switch", T, async () => {
  await C.sync(); await C.backup.create(PASS); const of = async (e) => (await blobs({ conversationId: id, backupOf: e })).length; assert.ok(await of(C.email)); await A.removeParticipant(id, org.carol.email); assert.equal(await of(C.email), 0); await assert.rejects(C.api.backupRead({ conversationId: id }), (e) => e.status >= 403);
  await setChatSettings({ orgId: org.oid, membership: org.owner?.membership || org.alice.membership, actorEmail: org.alice.email, patch: { allowBackup: false } }); await assert.rejects(B.backup.create(PASS), (e) => e.code === "POLICY"); await A.send(id, { text: "not saved" }); await A.backup.tick({ force: true }); const s = await A.backup.status(); assert.deepEqual([s.allowed, s.problem], [false, "POLICY"]);
  await setChatSettings({ orgId: org.oid, membership: org.owner?.membership || org.alice.membership, actorEmail: org.alice.email, patch: { allowBackup: true } }); assert.ok((await A.backup.tick({ force: true })).saved >= 1); assert.equal((await A.backup.status()).problem, null);
  await deleteConversation({ orgId: org.oid, membership: org.alice.membership, email: A.email, conversationId: id }); assert.equal(await of(A.email), 0); await A.backup.remove(); assert.deepEqual([(await A.backup.status()).state, (await blobs({ backupOf: A.email })).length], ["off", 0]);
});

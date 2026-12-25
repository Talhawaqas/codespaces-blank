// What each package may start in Inaya Code, and that nobody is locked in or out when an add-on ends.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
process.env.INAYA_CODE_SIGNING = "on"; process.env.INAYA_CODE_REVIEWS = "on"; process.env.INAYA_CODE_RUNNERS = "on"; process.env.INAYA_CODE_ERX = "on"; process.env.INTEGRATION_ENCRYPTION_KEY = "test-only-key-for-marks-0123456789";
const { world } = await import("./world.mjs"); const { company } = await import("./people.mjs"); const C = await import("../src/client.js"); const K = await import("../src/core.js"); const T = await import("../src/trust.js"); const G = await import("../src/together.js"); const P = await import("../src/pipeline.js");
const L = await import(new URL("../../inaya-network-dapp/src/lib/code/private/levels.js", import.meta.url));
let w, s; const worlds = []; after(async () => { for (const x of worlds) await x.close(); }); const buy = (addOns, plan = "business") => w.deps.orgs.updateOne({ _id: w.orgId }, { $set: { plan, addOns } });
const need = (word) => (e) => (e.code === "NEEDS_LEVEL" && e.status === 402 && e.message.includes(word)) || (console.error("got", e.code, e.message), false);
const oid = (n) => String(n).repeat(40);
const PIPE = JSON.stringify({ version: 1, tasks: { test: { on: ["push"], image: "node:22", steps: ["npm test"] } } });
beforeEach(async () => { w = await world(); worlds.push(w); Object.assign(w.deps, { event: async () => {}, observe: async () => {} }); s = await company({ w, C, K, T, G, P }); const { ana } = s.all; const h = await C.readHead(ana.call, ana.project.ring, s.repoId, undefined, ana.trust); await C.writeHead(ana.call, ana.project.ring, s.repoId, h, { head: s.MAIN, refs: { [s.MAIN]: oid(1) }, packs: [] }, ana.me); await s.open(ana); });

test("Business alone stores and signs; Team and DevOps open the rest", async () => {
  const { ana, dee } = s.all; const people = (list) => ana.call("repo.people", { repoId: s.repoId, people: list }); const issue = () => G.createIssue(ana.call, ana.project.ring, s.repoId, { title: "Slow", text: "", labels: [], assignees: [], files: [] }, ana.me); const approve = async () => P.approveFile(ana.call, ana.project.ring, s.repoId, (await P.openPipe(ana.project.ring, s.repoId, await ana.call("pipe.get", { repoId: s.repoId }), ana.trust)).rules, PIPE, ana.me); const machine = () => P.addMachine(ana.call, ana.project.ring, s.repoId, { name: "office", kind: "build", envs: [] }, ana.me, ana.trust.root);
  await buy({}); assert.equal((await ana.call("status")).level, "included"); await assert.rejects(people({ [dee.id]: "read" }), need("Team")); await assert.rejects(issue(), need("Team")); await assert.rejects(s.protect(), need("Team")); await assert.rejects(approve(), need("DevOps")); await assert.rejects(machine(), need("DevOps")); await assert.rejects(ana.call("erx.set", { on: true }), need("DevOps"));
  await buy({ codeTeam: true }); assert.equal((await ana.call("status")).level, "team"); await issue(); await people({ [dee.id]: "read" }); await s.protect(); await assert.rejects(approve(), need("DevOps")); await assert.rejects(machine(), need("DevOps"));
  await buy({ codeDevops: true }); await approve(); await machine(); assert.equal((await ana.call("erx.set", { on: true })).on, true);
  // the add-on ends: everything can still be read, loosened and removed, nothing new can be started
  await buy({}); await assert.rejects(issue(), need("Team")); await people({ [dee.id]: "write" }); assert.equal((await people(null)).people, null); await assert.rejects(people({ [dee.id]: "read" }), need("Team"));
  assert.equal((await ana.call("item.list", { repoId: s.repoId, type: "issue" })).items.length, 1); await s.open(ana); const b = ana.head.branches[0]; await G.changeRules(ana.call, ana.project.ring, s.repoId, b, b, ana.me, true); await s.open(ana); assert.equal(ana.head.branches.length, 0);
  assert.equal((await ana.call("erx.set", { on: false })).on, false); await buy({}, "enterprise"); await issue(); await machine();
});
test("an add-on covers ten people; more are bought one by one, and who has the key keeps it", async () => {
  const { ana } = s.all; await buy({ codeTeam: true }); for (let i = 0; i < 6; i++) { const m = await w.person(`p${i}@acme.test`); const { code } = await C.invite(ana.call, ana.ring, String(m._id), ana.root); if (i < 5) await (await C.openInvitation(w.web(m), C.parseInvite(code))).finish(); }
  const m = await w.person("eleven@acme.test"); await assert.rejects(C.invite(ana.call, ana.ring, String(m._id), ana.root), need("10 developers")); assert.equal((await ana.call("status")).covers, 10);
  await buy({ codeTeam: true, codeTeamDevs: 1 }); const { code } = await C.invite(ana.call, ana.ring, String(m._id), ana.root); await (await C.openInvitation(w.web(m), C.parseInvite(code))).finish();
  await buy({ codeTeam: true }); assert.ok((await w.web(m)("status")).me, "still has the key"); assert.match(L.tooFew({ codeTeam: true }, 11), /Add 1 extra developer\./); assert.equal(L.tooFew({ codeTeam: true, codeTeamDevs: 1 }, 11), null); assert.equal(L.tooFew({}, 99), null);
});

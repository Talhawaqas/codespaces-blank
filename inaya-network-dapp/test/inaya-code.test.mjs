// test/inaya-code.test.mjs
//
// Inaya Code SOW, Phase 1. Pure checks always run. The end-to-end part drives the REAL control service against a REAL
// sandbox Forgejo (INAYA_CODE_TEST_URL + INAYA_CODE_TEST_ADMIN_TOKEN, e.g. from /home/poc/icode/p1-start.sh) with
// in-memory stand-ins for the three Mongo collections it touches, and real git over HTTPS for clone/push.
// It is skipped when no test engine is given.
//
// Run: INAYA_CODE_TEST_URL=http://127.0.0.1:3311 INAYA_CODE_TEST_ADMIN_TOKEN=... node --test test/inaya-code.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ObjectId } from "mongodb";
import { engineConfig, createEngine, tenantSlug, memberUsername, validRepoName } from "../src/lib/code/engine.js";
import * as svc from "../src/lib/code/service.js";
import { planAllows } from "../src/lib/planGates.js";
import { resolveFeature } from "../src/lib/featureFlags.js";

test("names are opaque, stable and tenant-scoped", () => {
  const a = tenantSlug("org1", "k"), b = tenantSlug("org2", "k");
  assert.match(a, /^t[0-9a-f]{15}$/); assert.notEqual(a, b); assert.equal(a, tenantSlug("org1", "k"));
  assert.notEqual(memberUsername("org1", "m1", "k"), memberUsername("org2", "m1", "k"));
  assert.ok(!a.includes("org1"));
});

test("repository names", () => {
  for (const ok of ["app", "my-app.v2", "A_1"]) assert.ok(validRepoName(ok), ok);
  for (const bad of ["", ".hidden", "-x", "x.git", "a..b", "a/b", "a b", "x".repeat(64)]) assert.ok(!validRepoName(bad), bad);
});

test("configuration is all-or-nothing", () => {
  assert.equal(engineConfig({}), null);
  assert.equal(engineConfig({ INAYA_CODE_URL: "https://x", INAYA_CODE_ADMIN_TOKEN: "t" }), null);
  assert.deepEqual(engineConfig({ INAYA_CODE_URL: "https://x/", INAYA_CODE_ADMIN_TOKEN: "t", INAYA_CODE_SLUG_KEY: "k" }), { url: "https://x", token: "t", slugKey: "k" });
});

test("gating: Business and Enterprise only, and the switch is off by default", () => {
  assert.equal(planAllows({ plan: "professional" }, "inayaCode"), false);
  assert.equal(planAllows({ plan: "professional", planGrandfatheredAt: "2026-01-01" }, "inayaCode"), false); // isNew
  assert.equal(planAllows({ plan: "business" }, "inayaCode"), true);
  assert.equal(resolveFeature("FEATURE_INAYA_CODE", {}, {}, "business", { plan: "business" }), false);
  assert.equal(resolveFeature("FEATURE_INAYA_CODE", { FEATURE_INAYA_CODE: true }, {}, "business", { plan: "business" }), true);
  assert.equal(resolveFeature("FEATURE_INAYA_CODE", { FEATURE_INAYA_CODE: true }, {}, "professional", { plan: "professional" }), false);
  assert.equal(resolveFeature("FEATURE_INAYA_CODE", { FEATURE_INAYA_CODE: true }, { FEATURE_INAYA_CODE: "off" }, "business", { plan: "business" }), false);
});

test("not configured: every action refuses with 503 and nothing is attempted", async () => {
  const deps = { cfg: null, engine: null, collections: {}, toObjectId: (x) => x, now: () => new Date(), log: async () => {} };
  assert.deepEqual(await svc.getCodeStatus({ orgId: "o", membership: { role: "owner" } }, deps), { configured: false });
  assert.equal((await svc.enableCode({ orgId: "o", membership: { role: "owner" } }, deps)).status, 503);
  assert.equal((await svc.createCodeToken({ orgId: "o", membership: { role: "owner" } }, deps)).status, 503);
});

// ---- minimal in-memory Mongo stand-in (only the operators service.js uses) ----
const get = (o, p) => p.split(".").reduce((v, k) => (Array.isArray(v) ? v.map((x) => x?.[k]).flat() : v?.[k]), o);
const eq = (a, b) => (a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a === b);
function match(doc, q) {
  return Object.entries(q).every(([k, c]) => {
    if (k === "$or") return c.some((s) => match(doc, s));
    const v = get(doc, k);
    if (c && typeof c === "object" && !(c instanceof ObjectId) && Object.keys(c).some((x) => x.startsWith("$"))) {
      return Object.entries(c).every(([op, x]) => {
        const vs = Array.isArray(v) ? v : [v];
        if (op === "$exists") return x ? v !== undefined : v === undefined;
        if (op === "$ne") return !vs.some((y) => eq(y ?? null, x));
        if (op === "$in") return x.some((y) => vs.some((z) => eq(z, y)));
        if (op === "$gt") return v > x; if (op === "$lte") return v <= x;
        throw new Error("op " + op);
      });
    }
    return Array.isArray(v) ? v.some((y) => eq(y, c)) : eq(v ?? null, c);
  });
}
function setPath(o, p, v) { const ks = p.split("."); let t = o; for (const k of ks.slice(0, -1)) t = t[k] ??= {}; t[ks.at(-1)] = v; }
function apply(doc, u) {
  for (const [k, v] of Object.entries(u.$set || {})) setPath(doc, k, structuredClone(v));
  for (const [k, v] of Object.entries(u.$push || {})) { const arr = get(doc, k) || []; arr.push(v); setPath(doc, k, arr); }
  for (const [k, v] of Object.entries(u.$pull || {})) setPath(doc, k, (get(doc, k) || []).filter((x) => !match(x, v)));
}
function coll(rows = []) {
  const cursor = (r) => ({ sort() { return cursor(r); }, limit(n) { return cursor(r.slice(0, n)); }, toArray: async () => r });
  return {
    rows,
    findOne: async (q) => rows.find((d) => match(d, q)) || null,
    find: (q) => cursor(rows.filter((d) => match(d, q)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))),
    countDocuments: async (q) => rows.filter((d) => match(d, q)).length,
    insertOne: async (d) => { const _id = new ObjectId(); rows.push({ _id, ...d }); return { insertedId: _id }; },
    updateOne: async (q, u) => { const d = rows.find((x) => match(x, q)); if (d) apply(d, u); return { modifiedCount: d ? 1 : 0 }; },
    findOneAndUpdate: async (q, u) => { const d = rows.find((x) => match(x, q)); if (d) apply(d, u); return d || null; },
  };
}

const URL_ = process.env.INAYA_CODE_TEST_URL, TOK = process.env.INAYA_CODE_TEST_ADMIN_TOKEN;
test("end to end against a sandbox Forgejo", { skip: !URL_ || !TOK ? "no INAYA_CODE_TEST_URL / INAYA_CODE_TEST_ADMIN_TOKEN" : false }, async () => {
  const cfg = { url: URL_, token: TOK, slugKey: "test-" + Date.now() };
  let clock = new Date();
  const orgA = new ObjectId(), orgB = new ObjectId();
  const owner = { _id: new ObjectId(), orgId: orgA, role: "owner", email: "owner@a.test", status: "active" };
  const dev = { _id: new ObjectId(), orgId: orgA, role: "member", email: "dev@a.test", status: "active" };
  const ownerB = { _id: new ObjectId(), orgId: orgB, role: "owner", email: "owner@b.test", status: "active" };
  const audit = [];
  const deps = {
    cfg, engine: createEngine(cfg), toObjectId: (x) => (x instanceof ObjectId ? x : new ObjectId(String(x))), now: () => clock,
    collections: { orgs: coll([{ _id: orgA }, { _id: orgB }]), orgMembers: coll([owner, dev, ownerB]), apiKeys: coll() },
    log: async (e) => { audit.push(e.action); },
  };
  const git = (tok, ...args) => execFileSync("git", ["-c", "credential.helper=", "-c", `http.extraHeader=Authorization: token ${tok}`, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdio: "pipe" }).toString();
  const canGit = (tok, ...args) => { try { git(tok, ...args); return true; } catch { return false; } };

  // Members cannot enable or create repositories; owners can (idempotent enable).
  assert.equal((await svc.enableCode({ orgId: orgA, membership: dev, actorEmail: dev.email }, deps)).status, 403);
  assert.deepEqual(await svc.enableCode({ orgId: orgA, membership: owner, actorEmail: owner.email }, deps), { enabled: true });
  assert.equal((await svc.enableCode({ orgId: orgA, membership: owner, actorEmail: owner.email }, deps)).already, true);
  await svc.enableCode({ orgId: orgB, membership: ownerB, actorEmail: ownerB.email }, deps);
  assert.equal((await svc.createRepo({ orgId: orgA, membership: dev, actorEmail: dev.email, name: "app" }, deps)).status, 403);
  assert.equal((await svc.createRepo({ orgId: orgA, membership: owner, actorEmail: owner.email, name: "bad/name" }, deps)).status, 400);
  const repo = await svc.createRepo({ orgId: orgA, membership: owner, actorEmail: owner.email, name: "app", description: "main app" }, deps);
  assert.equal((await svc.createRepo({ orgId: orgA, membership: owner, actorEmail: owner.email, name: "APP" }, deps)).status, 409);
  await svc.createRepo({ orgId: orgB, membership: ownerB, actorEmail: ownerB.email, name: "secret" }, deps);
  const repoB = svc.getCodeStatus && (await svc.getCodeStatus({ orgId: orgB, membership: ownerB }, deps)).repos[0].cloneUrl;

  // Token validation.
  assert.equal((await svc.createCodeToken({ orgId: orgA, membership: dev, actorEmail: dev.email, scope: "admin" }, deps)).status, 400);
  assert.equal((await svc.createCodeToken({ orgId: orgA, membership: dev, actorEmail: dev.email, expiresInDays: 365 }, deps)).status, 400);

  // A member's write token: clone + push to their company's repo, nothing of the other company.
  const w = await svc.createCodeToken({ orgId: orgA, membership: dev, actorEmail: dev.email, label: "laptop", scope: "write", expiresInDays: 7 }, deps);
  assert.ok(w.token && w.gitUsername);
  const stored = deps.collections.apiKeys.rows.find((k) => String(k._id) === w.tokenId);
  assert.ok(!JSON.stringify(stored).includes(w.token), "the raw token is never stored");
  assert.match(stored.tokenHash, /^code-engine:/, "a marker, not a hash: a git token can never pass as an API key");
  const dir = mkdtempSync(join(tmpdir(), "icode-"));
  try {
    git(w.token, "clone", "-q", repo.cloneUrl, join(dir, "a"));
    writeFileSync(join(dir, "a", "hello.txt"), "hi\n");
    execFileSync("git", ["-C", join(dir, "a"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "x", "--allow-empty"]);
    execFileSync("git", ["-C", join(dir, "a"), "add", "."]); execFileSync("git", ["-C", join(dir, "a"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "hello"]);
    git(w.token, "-C", join(dir, "a"), "push", "-q", "origin", "main");
    assert.equal(canGit(w.token, "ls-remote", repoB), false, "cross-tenant read refused");

    // Read-only token cannot push.
    const r = await svc.createCodeToken({ orgId: orgA, membership: dev, actorEmail: dev.email, scope: "read", expiresInDays: 30 }, deps);
    assert.ok(canGit(r.token, "ls-remote", repo.cloneUrl));
    writeFileSync(join(dir, "a", "two.txt"), "2\n"); execFileSync("git", ["-C", join(dir, "a"), "add", "."]);
    execFileSync("git", ["-C", join(dir, "a"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "two"]);
    assert.equal(canGit(r.token, "-C", join(dir, "a"), "push", "-q", "origin", "main"), false, "read token cannot push");

    // Listing never returns a token; members see only their own, owners can see all.
    assert.equal((await svc.listCodeTokens({ orgId: orgA, membership: dev }, deps)).tokens.length, 2);
    assert.ok(!JSON.stringify(await svc.listCodeTokens({ orgId: orgA, membership: owner, all: true }, deps)).includes(w.token));
    assert.equal((await svc.listCodeTokens({ orgId: orgA, membership: owner }, deps)).tokens.length, 0);

    // Revoke: immediate in the engine.
    assert.equal((await svc.revokeCodeToken({ orgId: orgB, membership: ownerB, actorEmail: ownerB.email, tokenId: r.tokenId }, deps)).status, 404, "other company cannot revoke");
    assert.deepEqual(await svc.revokeCodeToken({ orgId: orgA, membership: dev, actorEmail: dev.email, tokenId: r.tokenId }, deps), { revoked: true });
    assert.equal(canGit(r.token, "ls-remote", repo.cloneUrl), false, "revoked token refused at once");

    // Expiry: Inaya's clock passes the 7-day expiry, the sweep deletes the engine token.
    assert.ok(canGit(w.token, "ls-remote", repo.cloneUrl));
    clock = new Date(clock.getTime() + 8 * 86400000);
    const s1 = await svc.sweepCode(deps);
    assert.equal(s1.tokensDeleted, 1);
    assert.equal(canGit(w.token, "ls-remote", repo.cloneUrl), false, "expired token refused after the sweep");

    // Archive makes the repo read-only.
    const w2 = await svc.createCodeToken({ orgId: orgA, membership: dev, actorEmail: dev.email, expiresInDays: 30 }, deps);
    await svc.setRepoArchived({ orgId: orgA, membership: owner, actorEmail: owner.email, name: "app", archived: true }, deps);
    assert.equal(canGit(w2.token, "-C", join(dir, "a"), "push", "-q", "origin", "main"), false, "archived repo refuses push");
    await svc.setRepoArchived({ orgId: orgA, membership: owner, actorEmail: owner.email, name: "app", archived: false }, deps);
    assert.ok(canGit(w2.token, "-C", join(dir, "a"), "push", "-q", "origin", "main"));

    // The member leaves: the sweep deletes their tokens, removes and suspends them.
    deps.collections.orgMembers.rows.splice(deps.collections.orgMembers.rows.indexOf(dev), 1);
    const s2 = await svc.sweepCode(deps);
    assert.equal(s2.membersRemoved, 1);
    assert.equal(canGit(w2.token, "ls-remote", repo.cloneUrl), false, "a leaver's token is refused");
    assert.equal(deps.collections.orgs.rows[0].code.users.length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }

  for (const a of ["code.enabled", "code.repo.created", "code.token.created", "code.token.revoked", "code.repo.archived", "code.repo.restored", "code.member.removed"]) assert.ok(audit.includes(a), a);
});

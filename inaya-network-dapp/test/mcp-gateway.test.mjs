// test/mcp-gateway.test.mjs -- Inaya AI Gateway (SOW INAYA-AI-GATEWAY-MCP-SOW-2026-V1): OAuth (DCR, CIMD, PKCE, resource
// binding, single-use codes, refresh rotation + reuse revocation), eligibility (package/add-on, release switch, licence, policy,
// members), per-request re-authorisation (revoke, removal, downgrade), tool tiers and module switches, strict arguments, tenant
// and branch isolation through a real tool call, and magic-link return paths. Real test database, throwaway companies.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import * as O from "../src/lib/mcp/oauth.js";
import { gatewayEligibility, setPolicy } from "../src/lib/mcp/policy.js";
import { visibleTools, allTools, toJsonSchema } from "../src/lib/mcp/catalog.js";
import { handleMessage, validateArgs } from "../src/lib/mcp/server.js";

const RUN = randomUUID().slice(0, 8); const orgIds = []; const emails = [];
async function db() { return (await connectToDatabase()).db; }
async function mkOrg(plan, extra = {}) { const _id = new ObjectId(); orgIds.push(_id); await (await db()).collection("orgs").insertOne({ _id, name: `MCP ${RUN} ${plan}`, plan, ownerEmail: `o-${RUN}@mcp.test`, features: { FEATURE_AI_GATEWAY: true }, createdAt: new Date().toISOString(), ...extra }); return _id; }
async function mkMember(orgId, email, f = {}) { emails.push(email); await (await db()).collection("org_members").insertOne({ orgId, email, role: "member", status: "active", departmentIds: [], createdAt: new Date().toISOString(), ...f }); }
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const verifier = () => randomBytes(32).toString("base64url");
const req = (token) => ({ headers: new Headers(token ? { authorization: `Bearer ${token}` } : {}) });
async function client() { return (await O.registerClient({ client_name: "Test Assistant", redirect_uris: [REDIRECT] })).client_id; }
async function connect(orgId, email, scope = "inaya.read inaya.draft inaya.approve") {
  const cid = await client(); const v = verifier();
  const params = { response_type: "code", client_id: cid, redirect_uri: REDIRECT, code_challenge: O.challengeOf(v), code_challenge_method: "S256", state: "st", scope, resource: O.mcpResource() };
  const { redirect } = await O.approve({ email, orgId: String(orgId), params }); const u = new URL(redirect);
  assert.equal(u.searchParams.get("state"), "st"); assert.ok(u.searchParams.get("iss"));
  const t = await O.exchangeToken({ grant_type: "authorization_code", code: u.searchParams.get("code"), redirect_uri: REDIRECT, code_verifier: v, client_id: cid, resource: O.mcpResource() });
  return { ...t, cid };
}
after(async () => {
  const d = await db();
  for (const c of ["org_members", "org_activity", "calendar_records", "sales_orders", "warehouses", "stock_levels", "products"]) await d.collection(c).deleteMany({ orgId: { $in: orgIds } });
  await d.collection("api_keys").deleteMany({ $or: [{ kind: "mcp_grant", orgId: { $in: orgIds } }, { kind: "mcp_client", clientName: { $in: ["Test Assistant", "Claude CIMD"] } }] });
  await d.collection("mfa_pending").deleteMany({ purpose: "mcp-code", orgId: { $in: orgIds } });
  await d.collection("magic_links").deleteMany({ email: { $in: emails } }); await d.collection("sessions").deleteMany({ email: { $in: emails } });
  await d.collection("orgs").deleteMany({ _id: { $in: orgIds } });
  await (await mongoClientPromise).close();
});

test("tokens: signed, audience-bound, expiring; resource matching", () => {
  const exp = Math.floor(Date.now() / 1000) + 60; const t = O.signAccessToken({ grantId: "g1", exp, scope: "inaya.read" });
  assert.equal(O.readAccessToken(t).g, "g1"); assert.equal(O.readAccessToken(t.slice(0, -3) + "abc"), null);
  assert.equal(O.readAccessToken(O.signAccessToken({ grantId: "g1", exp: exp - 120 })), null, "expired");
  assert.ok(O.sameResource(O.mcpResource())); assert.ok(O.sameResource(O.mcpResource().replace("://www.", "://")), "apex accepted");
  assert.ok(!O.sameResource("https://evil.test/api/mcp")); assert.ok(!O.sameResource(O.mcpResource().replace("https", "http")));
});

test("clients: dynamic registration and Client ID Metadata Documents", async () => {
  await assert.rejects(O.registerClient({ redirect_uris: ["http://evil.test/cb"] }), /https/);
  await assert.rejects(O.registerClient({ redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" }), /public clients/);
  assert.ok((await O.registerClient({ redirect_uris: ["http://127.0.0.1:33418/cb"] })).client_id, "loopback allowed for desktop clients");
  const url = `https://claude.example/${RUN}/client.json`;
  O.__setClientFetcher(async (u) => ({ client_id: u, client_name: "Claude CIMD", redirect_uris: [REDIRECT] }));
  const c = await O.getClient(url); assert.equal(c.clientName, "Claude CIMD"); assert.deepEqual(c.redirectUris, [REDIRECT]);
  O.__setClientFetcher(async () => ({ client_id: "https://other.example/x.json", redirect_uris: [REDIRECT] }));
  await assert.rejects(O.getClient(`https://claude.example/${RUN}/forged.json`), /doesn't match/);
  O.__setClientFetcher(null);
  await assert.rejects(O.getClient("not-registered"), /Unknown AI assistant/);
});

test("authorise: PKCE, exact redirect, resource; eligibility gates", async () => {
  const cid = await client(); const base = { response_type: "code", client_id: cid, redirect_uri: REDIRECT, code_challenge: "a".repeat(43), code_challenge_method: "S256" };
  await assert.rejects(O.validateAuthorizeParams({ ...base, code_challenge_method: "plain" }), /PKCE/);
  await assert.rejects(O.validateAuthorizeParams({ ...base, redirect_uri: "https://claude.ai/other" }), /redirect/);
  await assert.rejects(O.validateAuthorizeParams({ ...base, resource: "https://evil.test/api/mcp" }), /different service/);
  assert.deepEqual((await O.validateAuthorizeParams(base)).scopes, ["inaya.read"], "read is always included");

  const biz = await mkOrg("business"); await mkMember(biz, `own-b-${RUN}@mcp.test`, { role: "owner" });
  assert.match((await gatewayEligibility(biz, `own-b-${RUN}@mcp.test`)).reason, /Enterprise/);
  const bizAdd = await mkOrg("business", { addOns: { aiGateway: true } }); await mkMember(bizAdd, `own-ba-${RUN}@mcp.test`, { role: "owner" });
  const eb = await gatewayEligibility(bizAdd, `own-ba-${RUN}@mcp.test`); assert.ok(eb.ok); assert.equal(eb.tier, "business"); assert.equal(eb.limits.callsPerUserPerDay, 500); assert.equal(eb.approvalTools, false);
  const off = await mkOrg("enterprise", { features: {} }); await mkMember(off, `own-o-${RUN}@mcp.test`, { role: "owner" });
  assert.match((await gatewayEligibility(off, `own-o-${RUN}@mcp.test`)).reason, /not switched on/);
  const ent = await mkOrg("enterprise"); await mkMember(ent, `own-e-${RUN}@mcp.test`, { role: "owner" }); await mkMember(ent, `mem-e-${RUN}@mcp.test`);
  assert.match((await gatewayEligibility(ent, `mem-e-${RUN}@mcp.test`)).reason, /owners and admins/);
  assert.match((await gatewayEligibility(ent, `stranger-${RUN}@mcp.test`)).reason, /not an active member/);
  process.env.AI_GATEWAY_DISABLED = "1"; assert.match((await gatewayEligibility(ent, `own-e-${RUN}@mcp.test`)).reason, /temporarily/); delete process.env.AI_GATEWAY_DISABLED;
  // Business add-on can't use Enterprise policy controls
  assert.equal((await setPolicy({ orgId: String(bizAdd), membership: { role: "owner" }, actorEmail: "x", input: { approvalTools: true } })).status, 403);
});

test("token lifecycle: single-use code, PKCE, rotation, reuse revokes, revoke and removal take effect at once", async () => {
  const ent = await mkOrg("enterprise"); const email = `life-${RUN}@mcp.test`; await mkMember(ent, email, { role: "owner" });
  const cid = await client(); const v = verifier(); const params = { response_type: "code", client_id: cid, redirect_uri: REDIRECT, code_challenge: O.challengeOf(v), code_challenge_method: "S256" };
  const code = new URL((await O.approve({ email, orgId: String(ent), params })).redirect).searchParams.get("code");
  await assert.rejects(O.exchangeToken({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: verifier(), client_id: cid }), /PKCE/);
  await assert.rejects(O.exchangeToken({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: v, client_id: cid }), /invalid or expired/, "single use even after a failed try");
  const t1 = await connect(ent, email);
  assert.deepEqual(t1.scope.split(" "), ["inaya.read", "inaya.draft"], "approval scope dropped: company hasn't allowed approval tools");
  const r1 = await O.resolveBearer(req(t1.access_token)); assert.equal(r1.ctx.email, email); assert.equal(r1.ctx.tier, "enterprise");
  const t2 = await O.exchangeToken({ grant_type: "refresh_token", refresh_token: t1.refresh_token });
  await assert.rejects(O.exchangeToken({ grant_type: "refresh_token", refresh_token: t1.refresh_token }), /no longer valid/);
  assert.equal((await O.resolveBearer(req(t2.access_token))).status, 401, "reusing a rotated refresh token revoked the connection");
  const t3 = await connect(ent, email); assert.ok((await O.resolveBearer(req(t3.access_token))).ctx);
  await (await db()).collection("orgs").updateOne({ _id: ent }, { $set: { plan: "professional" } });
  assert.equal((await O.resolveBearer(req(t3.access_token))).status, 403, "downgrade applies on the next call");
  await (await db()).collection("orgs").updateOne({ _id: ent }, { $set: { plan: "enterprise" } });
  await (await db()).collection("org_members").updateOne({ orgId: ent, email }, { $set: { status: "removed" } });
  assert.equal((await O.resolveBearer(req(t3.access_token))).status, 403, "removed member refused");
  await (await db()).collection("org_members").updateOne({ orgId: ent, email }, { $set: { status: "active" } });
  await O.revokeToken(t3.access_token); assert.equal((await O.resolveBearer(req(t3.access_token))).status, 401, "revoked at once");
  assert.equal((await O.resolveBearer(req("mcp1.bad.token"))).status, 401); assert.equal((await O.resolveBearer(req(null))).status, 401);
});

test("tools: catalogue tiers, scopes, module switches, strict arguments, protocol", async () => {
  const all = allTools(); assert.ok(all.length > 60); assert.ok(all.every((t) => /^[a-z0-9_]{1,64}$/.test(t.name)), "client-safe names");
  assert.ok(!all.some((t) => /guided_task|trigger_resilience/.test(t.name)), "native-only tools hidden");
  for (const n of ["ops_sales_summary", "ops_stock_levels", "ops_work_orders", "ops_payroll_summary"]) assert.ok(all.find((t) => t.name === n && t.tier === "read"), n);
  for (const [n, m] of [["ops_online_orders", "online"], ["ops_support_tickets", "support"], ["ops_timesheets", "workforce"], ["ops_automation_runs", "workflows"], ["ops_loyalty_promotions", "growth"], ["ops_signing_status", "sign"], ["ops_customer_requests", "portalRequests"]]) assert.ok(all.find((t) => t.name === n && t.tier === "read" && t.module === m), n);
  for (const [n, m] of [["evidence_list_events", "evidence"], ["evidence_event_detail", "evidence"], ["evidence_event_what_if", "evidence"], ["whatif_run_scenario", "whatIf"], ["whatif_past_scenarios", "whatIf"]]) assert.ok(all.find((t) => t.name === n && t.tier === "read" && t.module === m), n);
  assert.ok(all.find((t) => t.name === "ops_draft_whatsapp_reply" && t.tier === "draft" && t.module === "inayaConnect"), "WhatsApp is draft-only");
  assert.equal(all.find((t) => t.name === "business_propose_expense_decision").tier, "approval");
  const readOnly = visibleTools({ scopes: ["inaya.read"], policy: { disabledModules: [] } }); assert.ok(readOnly.every((t) => t.tier === "read"));
  const noPay = visibleTools({ scopes: ["inaya.read"], policy: { disabledModules: ["payroll"] } }); assert.ok(!noPay.find((t) => t.module === "payroll"));
  const s = toJsonSchema({ type: "OBJECT", properties: { limit: { type: "INTEGER" }, status: { type: "ARRAY", items: { type: "STRING", enum: ["A"] } } } });
  assert.equal(s.type, "object"); assert.equal(s.additionalProperties, false); assert.equal(s.properties.limit.type, "integer");
  assert.match(validateArgs(s, { evil: "$where" }), /Unknown argument/); assert.match(validateArgs(s, { limit: "5" }), /number/); assert.match(validateArgs(s, { status: ["B"] }), /isn't allowed/); assert.equal(validateArgs(s, { limit: 5, status: ["A"] }), null);
  const ctx = { orgId: String(new ObjectId()), grantId: String(new ObjectId()), email: "x@mcp.test", orgName: "X", scopes: ["inaya.read"], policy: { disabledModules: [] }, membership: { role: "owner" }, limits: {} };
  const init = await handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, ctx); assert.equal(init.result.protocolVersion, "2025-06-18"); assert.ok(init.result.capabilities.tools);
  const list = await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, ctx); assert.ok(list.result.tools.every((t) => t.annotations.readOnlyHint));
  const forged = await handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "business_propose_expense_decision", arguments: {} } }, ctx);
  assert.equal(forged.error.data.code, "TOOL_NOT_AVAILABLE", "guessed approval tool refused without the scope");
  assert.equal(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, ctx), null);
  assert.equal((await handleMessage({ jsonrpc: "2.0", id: 4, method: "admin/everything" }, ctx)).error.code, -32601);
  const limited = await handleMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "ops_stock_levels", arguments: {} } }, ctx, { rateCheck: async () => "Too many requests." });
  assert.equal(limited.result.structuredContent.error.code, "RATE_LIMITED");
});

test("isolation: a real tool call sees only its own company and the caller's branches", async () => {
  const d = await db(); const A = await mkOrg("enterprise"); const B = await mkOrg("enterprise");
  const wA1 = new ObjectId(), wA2 = new ObjectId(), wB = new ObjectId(); const p = new ObjectId();
  await d.collection("warehouses").insertMany([{ _id: wA1, orgId: A, name: "Karachi" }, { _id: wA2, orgId: A, name: "Lahore" }, { _id: wB, orgId: B, name: "Other company" }]);
  await d.collection("products").insertOne({ _id: p, orgId: A, name: `Widget ${RUN}`, sku: "W1", reorderThreshold: 5 });
  await d.collection("stock_levels").insertMany([{ orgId: A, productId: p, warehouseId: wA1, quantity: 3 }, { orgId: A, productId: p, warehouseId: wA2, quantity: 40 }, { orgId: B, productId: p, warehouseId: wB, quantity: 987654321 }]);
  const owner = `iso-o-${RUN}@mcp.test`; const branchOnly = `iso-b-${RUN}@mcp.test`;
  await mkMember(A, owner, { role: "owner" }); await mkMember(A, branchOnly, { role: "member", locationIds: [String(wA2)] });
  await d.collection("orgs").updateOne({ _id: A }, { $set: { aiGateway: { enabled: true, membersMayConnect: true } } });
  const call = async (email) => { const t = await connect(A, email); const { ctx } = await O.resolveBearer(req(t.access_token)); return (await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ops_stock_levels", arguments: {} } }, ctx)).result; };
  const all = await call(owner); assert.ok(!all.isError, JSON.stringify(all.structuredContent));
  assert.equal(all.structuredContent.items.length, 2); assert.ok(!JSON.stringify(all).includes("987654321"), "the other company's stock never appears");
  const low = (await (async () => { const t = await connect(A, owner); const { ctx } = await O.resolveBearer(req(t.access_token)); return (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "ops_stock_levels", arguments: { lowStockOnly: true } } }, ctx)).result; })()).structuredContent;
  assert.deepEqual(low.items.map((i) => i.branch), ["Karachi"], "low-stock filter");
  const mine = await call(branchOnly); assert.deepEqual(mine.structuredContent.items.map((i) => i.branch), ["Lahore"], "a member limited to Lahore sees only Lahore");
  const audit = await d.collection("org_activity").find({ orgId: A, recordType: "AI_GATEWAY", action: "AI_TOOL_CALL" }).toArray();
  assert.ok(audit.length >= 2 && audit.every((x) => x.metadata.tool && !JSON.stringify(x.metadata).includes("Widget")), "audited without payloads");
});

test("magic link: return path only to Inaya's consent pages", async () => {
  const { consumeLoginToken, generateToken, hashToken } = await import("../src/lib/orgs.js");
  const email = `ml-${RUN}@mcp.test`; emails.push(email); const token = generateToken();
  await (await db()).collection("magic_links").insertOne({ tokenHash: hashToken(token), email, orgId: null, purpose: "login", returnTo: "/business/ai-authorize?client_id=x", expiresAt: new Date(Date.now() + 600000).toISOString(), usedAt: null, createdAt: new Date().toISOString() });
  const r = await consumeLoginToken(token); assert.equal(r.returnTo, "/business/ai-authorize?client_id=x"); assert.ok(r.sessionToken);
});

test("change tier: off by default, role-gated, preview + confirm, audited, undo by managers only, daily cap", async () => {
  const C = await import("../src/lib/mcp/changes.js"); const { canManageFinance } = await import("../src/lib/orgGates.js");
  const d = await db(); const ent = await mkOrg("enterprise"); const owner = `ch-o-${RUN}@mcp.test`; const member = `ch-m-${RUN}@mcp.test`;
  await mkMember(ent, owner, { role: "owner" }); await mkMember(ent, member, { role: "member" });
  const task = (await d.collection("tasks").insertOne({ orgId: ent, title: `AI task ${RUN}`, status: "TODO", departmentId: new ObjectId(), deletedAt: null, createdAt: new Date().toISOString() })).insertedId;
  const tool = C.CHANGE_TOOLS.find((t) => t.name === "change_task_status"); const args = { taskId: String(task), action: "start" };
  const base = { orgId: String(ent), grantId: String(new ObjectId()), email: owner, clientName: "Test Assistant", tier: "enterprise", membership: { role: "owner", email: owner } };
  assert.equal((await C.runChange({ ...base, policy: { changeTools: false } }, tool, args)).code, "CHANGES_OFF");
  const ctx = { ...base, policy: { changeTools: true } };
  assert.equal((await C.runChange({ ...ctx, membership: { role: "member" } }, tool, args)).code, "NOT_PERMITTED", "a plain member can't");
  assert.ok(!visibleTools({ scopes: ["inaya.read", "inaya.change"], policy: { changeTools: true, disabledModules: [] }, membership: { role: "member" } }).some((t) => t.tier === "change"), "change tools hidden from non-managers");
  assert.ok(visibleTools({ scopes: ["inaya.read", "inaya.change"], policy: { changeTools: true, disabledModules: [] }, membership: { role: "member", financeRole: "controller" } }).some((t) => t.name === "decide_expense"), "Finance Controller sees finance changes");
  assert.ok(canManageFinance({ role: "member", financeRole: "controller" }), "controller has finance-manager authority");
  const preview = await C.runChange(ctx, tool, args); assert.ok(preview.confirmCode); assert.equal((await d.collection("tasks").findOne({ _id: task })).status, "TODO", "preview changes nothing");
  assert.equal((await C.runChange(ctx, tool, { ...args, action: "cancel", confirmCode: preview.confirmCode })).code, "CONFIRMATION_INVALID", "code bound to the exact arguments");
  assert.equal((await C.runChange({ ...ctx, grantId: String(new ObjectId()) }, tool, { ...args, confirmCode: preview.confirmCode })).code, "CONFIRMATION_INVALID", "code bound to the connection");
  const done = await C.runChange(ctx, tool, { ...args, confirmCode: preview.confirmCode }); assert.ok(done.done, JSON.stringify(done));
  assert.equal((await d.collection("tasks").findOne({ _id: task })).status, "IN_PROGRESS");
  assert.ok(await d.collection("org_activity").findOne({ orgId: ent, action: "AI_CHANGE_MADE" }), "audited");
  assert.equal((await C.undoChange({ orgId: String(ent), membership: { role: "member" }, actorEmail: member, changeId: done.changeId })).status, 403, "members can't undo");
  assert.ok((await C.undoChange({ orgId: String(ent), membership: { role: "owner" }, actorEmail: owner, changeId: done.changeId })).ok);
  assert.equal((await d.collection("tasks").findOne({ _id: task })).status, "TODO", "undone");
  assert.equal((await C.undoChange({ orgId: String(ent), membership: { role: "owner" }, actorEmail: owner, changeId: done.changeId })).status, 409, "not twice");
  const p2 = await C.runChange(ctx, tool, args); const d2 = await C.runChange(ctx, tool, { ...args, confirmCode: p2.confirmCode }); assert.ok(d2.done);
  await d.collection("tasks").updateOne({ _id: task }, { $set: { status: "DONE" } });
  assert.equal((await C.undoChange({ orgId: String(ent), membership: { role: "owner" }, actorEmail: owner, changeId: d2.changeId })).status, 409, "record changed since: no blind undo");
  const now = new Date(); const { slidingWindowCheck } = await import("../src/lib/rateLimit.js"); await slidingWindowCheck({ action: "mcp-change", key: `${ent}:${owner}`, max: C.DAILY_CHANGE_CAP, windowMs: 86400000 }); await d.collection("rate_limit_hits").updateOne({ action: "mcp-change", key: `${ent}:${owner}` }, { $set: { hits: Array.from({ length: C.DAILY_CHANGE_CAP }, () => now) } });
  await d.collection("tasks").updateOne({ _id: task }, { $set: { status: "TODO" } });
  const p3 = await C.runChange(ctx, tool, args); assert.equal((await C.runChange(ctx, tool, { ...args, confirmCode: p3.confirmCode })).code, "CHANGE_LIMIT", "100 a day");
  await d.collection("rate_limit_hits").deleteMany({ key: `${ent}:${owner}` }); await d.collection("tasks").deleteMany({ orgId: ent });
});

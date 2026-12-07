// test/payroll-tax-gateway.test.mjs -- SOW 1 Payroll & Tax Integration Gateway on the TEST database, with provider HTTP
// replaced by a transport that answers in each provider's documented format (Employment Hero swagger-uk, HMRC VAT v1.0).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import * as A from "../src/lib/payrollTax/adapters.js";
import * as G from "../src/lib/payrollTax/gateway.js";
import * as V from "../src/lib/payrollTax/vat.js";
import { encryptIntegrationSecret } from "../src/lib/integrationCrypto.js";

const RUN = randomUUID().slice(0, 8); const orgIds = [];
async function db() { return (await connectToDatabase()).db; }
async function mkOrg(plan = "enterprise", extra = {}) { const _id = new ObjectId(); orgIds.push(_id); await (await db()).collection("orgs").insertOne({ _id, name: `PT ${RUN}`, plan, features: { FEATURE_PAYROLL_TAX_PROVIDERS: true }, createdAt: new Date().toISOString(), ...extra }); return _id; }
const owner = { role: "owner", email: `own-${RUN}@pt.test` }; const fin = { role: "member", financeRole: "controller", email: `fin-${RUN}@pt.test` }; const staff = { role: "member", financeRole: "staff", email: `st-${RUN}@pt.test` };
const res = (status, body, headers = {}) => ({ status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), headers });
after(async () => {
  A.__setTransport(null); const d = await db();
  for (const c of ["calendar_records", "org_activity", "employees", "integration_connections", "integration_sync_runs", "journal_entries", "ledger_accounts", "sales_orders", "invoices", "expenses"]) await d.collection(c).deleteMany({ orgId: { $in: orgIds } });
  await d.collection("orgs").deleteMany({ _id: { $in: orgIds } }); await (await mongoClientPromise).close();
});

test("adapters: Employment Hero normalisation, host allow-list, HMRC validation", async () => {
  assert.ok(A.isEhHost("api.yourpayroll.com.au")); assert.ok(A.isEhHost("api.yourpayroll.co.uk")); assert.ok(!A.isEhHost("evil.example.com")); assert.ok(!A.isEhHost("api.yourpayroll.com.au.evil.io"));
  assert.throws(() => A.employmentHero({ host: "169.254.169.254", apiKey: "k" }), /Employment Hero/);
  A.__setTransport(async ({ url, headers }) => { assert.match(headers.Authorization, /^Basic /); assert.ok(url.startsWith("https://api.yourpayroll.co.uk/api/v2/")); return res(200, { payRunId: 7, payRunTotals: { 11: { grossEarnings: 3000, netEarnings: 2300, payeWithheld: 500, totalEmployerLiabilities: 400 }, 12: { grossEarnings: 2000, netEarnings: 1600, payeWithheld: 300, totalEmployerLiabilities: 250 } } }); });
  const t = await A.employmentHero({ host: "api.yourpayroll.co.uk", apiKey: "k".repeat(20) }).payRunTotals("1", "7");
  assert.deepEqual(t.totals, { gross: 5000, net: 3900, tax: 800, preTaxDeductions: 0, postTaxDeductions: 0, employerLiabilities: 650, employees: 2 });
  A.__setTransport(async () => res(429, {})); await assert.rejects(A.employmentHero({ apiKey: "k".repeat(20) }).listBusinesses(), (e) => e.code === "RATE_LIMITED" && e.retryable);
  assert.throws(() => A.hmrcVat({ accessToken: "x", vrn: "12" }), /9 digits/);
  const h = V.fraudHeaders({ client: { userAgent: "UA", deviceId: "dev", timezone: "UTC+05:00", screen: { width: 1, height: 2 }, window: { width: 3, height: 4 } }, req: { headers: new Headers({ "x-forwarded-for": "203.0.113.9" }) }, email: "a@b.c" });
  for (const k of ["Gov-Client-Connection-Method", "Gov-Client-Browser-JS-User-Agent", "Gov-Client-Device-ID", "Gov-Client-Public-IP", "Gov-Client-Public-IP-Timestamp", "Gov-Client-Screens", "Gov-Client-Timezone", "Gov-Client-Window-Size", "Gov-Client-User-IDs", "Gov-Vendor-Product-Name", "Gov-Vendor-Version", "Gov-Vendor-Forwarded"]) assert.ok(h[k], k);
  assert.equal(h["Gov-Client-Connection-Method"], "WEB_APP_VIA_SERVER"); assert.ok(!h["Gov-Client-User-IDs"].includes("a@b.c"), "no raw email");
});

test("Employment Hero: gate, connect, sync, email-only matching, exceptions, coexistence, reconcile and post once", async () => {
  const off = await mkOrg("enterprise", { features: {} }); assert.equal((await G.entitled(off)).code, "NOT_ENABLED");
  const pro = await mkOrg("professional"); assert.equal((await G.entitled(pro)).code, "PLAN_UPGRADE_REQUIRED");
  const org = await mkOrg(); const o = String(org); const d = await db();
  await d.collection("employees").insertOne({ orgId: org, fullName: "Ayesha", memberEmail: `ayesha-${RUN}@pt.test`, employmentStatus: "ACTIVE", deletedAt: null });
  await d.collection("calendar_records").insertOne({ orgId: org, kind: "p_run", period: "2026-10", status: "PAID" });
  A.__setTransport(async ({ url }) => {
    if (url.endsWith("/business")) return res(200, [{ id: 99, name: "Demo Ltd" }]);
    if (url.endsWith("/employee/details")) return res(200, [{ id: 11, firstName: "Ayesha", surname: "Khan", emailAddress: `Ayesha-${RUN}@pt.test` }, { id: 12, firstName: "Bilal", surname: "Ahmed", emailAddress: null }]);
    if (url.endsWith("/payrun")) return res(200, [{ id: 7, payPeriodStarting: "2026-10-01T00:00:00", payPeriodEnding: "2026-10-31T00:00:00", datePaid: "2026-10-31T00:00:00", isFinalised: true }, { id: 8, payPeriodEnding: "2026-11-30", isFinalised: false }]);
    if (url.endsWith("/payrun/7/totals")) return res(200, { payRunId: 7, payRunTotals: { 11: { grossEarnings: 3000, netEarnings: 2300, payeWithheld: 500, totalEmployerLiabilities: 400 } } });
    return res(404, {});
  });
  assert.equal((await G.connectWithKey({ orgId: o, membership: staff, actorEmail: staff.email, providerId: "employment_hero", input: { apiKey: "k".repeat(24) } })).status, 403, "admins only");
  assert.match((await G.connectWithKey({ orgId: o, membership: owner, actorEmail: owner.email, providerId: "employment_hero", input: { apiKey: "k".repeat(24), host: "evil.test" } })).error, /Employment Hero Payroll API address/);
  assert.equal((await G.connectWithKey({ orgId: o, membership: owner, actorEmail: owner.email, providerId: "deel", input: {} })).error !== undefined, true, "Deel held until March");
  const c = await G.connectWithKey({ orgId: o, membership: owner, actorEmail: owner.email, providerId: "employment_hero", input: { apiKey: "k".repeat(24) } });
  assert.ok(c.ok, JSON.stringify(c)); assert.equal(c.sync.status, "ACTIVE");
  const conn = await G.getConnection(o, "employment_hero"); assert.ok(conn.credentialEnc && !JSON.stringify(conn).includes("kkkkkkkkkkkk"), "key stored encrypted");
  const ex = (await G.exceptions({ orgId: o, membership: owner })).exceptions; assert.ok(ex.some((x) => x.type === "UNMAPPED_EMPLOYEE" && x.ref === "12"), "no email match -> exception, not a guess");
  assert.ok(ex.some((x) => x.type === "DOUBLE_PAYROLL"), "same month paid natively and by the provider is flagged");
  assert.ok(!ex.some((x) => x.ref === "11" && x.type === "UNMAPPED_EMPLOYEE"), "email match (case-insensitive)");
  const again = await G.sync({ orgId: o, providerId: "employment_hero" }); assert.ok(again.ok); const recs = await d.collection("calendar_records").countDocuments({ orgId: org, kind: "pt_rec", resource: "payrun_totals" }); assert.equal(recs, 1, "idempotent re-sync");
  assert.equal((await G.providerPayRuns({ orgId: o, membership: staff })).status, 403, "payroll data for payroll staff only");
  assert.equal((await G.reconcileRun({ orgId: o, membership: owner, providerId: "employment_hero", runId: "7" })).status, "NOT_POSTED");
  assert.equal((await G.postRunToLedger({ orgId: o, membership: staff, actorEmail: staff.email, providerId: "employment_hero", runId: "7" })).status, 403);
  const p1 = await G.postRunToLedger({ orgId: o, membership: fin, actorEmail: fin.email, providerId: "employment_hero", runId: "7" }); assert.ok(p1.ok && p1.created, JSON.stringify(p1));
  const p2 = await G.postRunToLedger({ orgId: o, membership: fin, actorEmail: fin.email, providerId: "employment_hero", runId: "7" }); assert.equal(p2.created, false, "never posted twice");
  assert.equal((await G.reconcileRun({ orgId: o, membership: owner, providerId: "employment_hero", runId: "7" })).status, "MATCHED");
  const emp2 = (await d.collection("employees").insertOne({ orgId: org, fullName: "Bilal", employmentStatus: "ACTIVE", deletedAt: null })).insertedId;
  assert.ok((await G.mapEmployee({ orgId: o, membership: owner, actorEmail: owner.email, providerId: "employment_hero", externalId: "12", employeeId: String(emp2) })).ok);
  assert.ok(!(await G.exceptions({ orgId: o, membership: owner })).exceptions.some((x) => x.ref === "12" && x.type === "UNMAPPED_EMPLOYEE"), "manual mapping resolves it");
  A.__setTransport(async () => res(401, {})); const bad = await G.sync({ orgId: o, providerId: "employment_hero" }); assert.equal(bad.code, "AUTH");
  assert.equal((await G.getConnection(o, "employment_hero")).status, "ERROR");
  assert.ok((await G.disconnect({ orgId: o, membership: owner, actorEmail: owner.email, providerId: "employment_hero" })).ok);
  assert.equal((await G.getConnection(o, "employment_hero")).credentialEnc, null, "credentials deleted; history kept");
});

test("VAT: draft from Inaya records, approval bound to the figures, file once, unknown outcome recovery", async () => {
  const org = await mkOrg(); const o = String(org); const d = await db();
  await d.collection("sales_orders").insertMany([
    { orgId: org, status: "COMPLETED", currency: "GBP", completedAt: "2026-07-10T10:00:00.000Z", lines: [{ netMinor: 10000, taxMinor: 2000 }, { productType: "GIFT_CARD", netMinor: 5000, taxMinor: 0 }] },
    { orgId: org, status: "VOIDED", currency: "GBP", completedAt: "2026-07-11T10:00:00.000Z", lines: [{ netMinor: 99900, taxMinor: 9990 }] },
    { orgId: org, status: "COMPLETED", currency: "GBP", completedAt: "2026-06-20T10:00:00.000Z", lines: [{ netMinor: 5000, taxMinor: 1000 }], refunds: [{ createdAt: "2026-07-05T10:00:00.000Z", lines: [{ netMinor: 5000, taxMinor: 1000 }] }] },
  ]);
  await d.collection("invoices").insertOne({ orgId: org, status: "SENT", currency: "GBP", issueDate: "2026-08-01", subtotal: 1000, total: 1200, deletedAt: null });
  await d.collection("expenses").insertOne({ orgId: org, status: "APPROVED", currency: "GBP", amount: 300, createdAt: "2026-08-15T00:00:00.000Z" });
  assert.equal((await V.prepareVatDraft({ orgId: o, membership: { role: "member" }, actorEmail: "x", from: "2026-07-01", to: "2026-10-01" })).status, 403);
  const { draft } = await V.prepareVatDraft({ orgId: o, membership: staff, actorEmail: staff.email, from: "2026-07-01", to: "2026-10-01", adjustments: { vatReclaimedCurrPeriod: { value: 50, reason: "input VAT from receipts" } } });
  assert.equal(draft.boxes.vatDueSales, 210, "POS 20 - refund 10 (refund dated in period) + invoice 200; voided and gift cards excluded");
  assert.equal(draft.boxes.totalValueSalesExVAT, 1050); assert.equal(draft.boxes.totalValuePurchasesExVAT, 300); assert.equal(draft.boxes.totalVatDue, 210); assert.equal(draft.boxes.netVatDue, 160);
  assert.ok(draft.exceptions.some((e) => /reclaimable VAT/.test(e)) && draft.label.startsWith("DRAFT"));
  const csv = await V.exportDraft({ orgId: o, membership: staff, draftId: draft.id }); assert.match(csv.content, /5 Net VAT",160/);
  assert.equal((await V.requestFilingApproval({ orgId: o, membership: staff, actorEmail: staff.email, draftId: draft.id, periodKey: "26C3" })).status, 409, "connect HMRC first");
  await d.collection("integration_connections").insertOne({ orgId: org, providerId: "hmrc_vat", status: "ACTIVE", credentialEnc: encryptIntegrationSecret(JSON.stringify({ accessToken: "at", refreshToken: "rt", expiresAt: Date.now() + 3600000 })), config: { vrn: "123456789", environment: "sandbox" } });
  await d.collection("calendar_records").insertOne({ orgId: org, kind: "pt_rec", providerId: "hmrc_vat", resource: "obligation", externalId: "26C3", data: { periodKey: "26C3", start: "2026-07-01", end: "2026-09-30", due: "2026-11-07", status: "open" } });
  assert.match((await V.requestFilingApproval({ orgId: o, membership: staff, actorEmail: staff.email, draftId: draft.id, periodKey: "ZZZZ" })).error, /obligations/);
  const { draft: wrong } = await V.prepareVatDraft({ orgId: o, membership: staff, actorEmail: staff.email, from: "2026-01-07", to: "2026-10-01" });
  assert.equal((await V.requestFilingApproval({ orgId: o, membership: staff, actorEmail: staff.email, draftId: wrong.id, periodKey: "26C3" })).code, "PERIOD_MISMATCH", "draft dates must match HMRC's period");
  const rq = await V.requestFilingApproval({ orgId: o, membership: staff, actorEmail: staff.email, draftId: draft.id, periodKey: "26C3" }); assert.ok(rq.ok);
  assert.equal((await V.approveAndFile({ orgId: o, membership: { ...staff }, actorEmail: staff.email, draftId: draft.id })).status, 403, "staff can't approve");
  assert.equal((await V.approveAndFile({ orgId: o, membership: owner, actorEmail: staff.email, draftId: draft.id })).code, "SAME_PERSON", "requester can't approve");
  await d.collection("calendar_records").updateOne({ _id: new ObjectId(draft.id) }, { $set: { "boxes.vatDueSales": 1 } });
  assert.equal((await V.approveAndFile({ orgId: o, membership: owner, actorEmail: owner.email, draftId: draft.id })).code, "CHANGED", "figures changed after approval request");
  await d.collection("calendar_records").updateOne({ _id: new ObjectId(draft.id) }, { $set: { "boxes.vatDueSales": 210 } });
  let posts = 0;
  A.__setTransport(async ({ url, method, headers, body }) => { if (method === "POST") { posts++; assert.ok(url.endsWith("/organisations/vat/123456789/returns")); assert.equal(headers.Accept, "application/vnd.hmrc.1.0+json"); assert.equal(headers["Gov-Client-Connection-Method"], "WEB_APP_VIA_SERVER"); const b = JSON.parse(body); assert.equal(b.periodKey, "26C3"); assert.equal(b.finalised, true); assert.equal(b.netVatDue, 160); return res(201, { processingDate: "2026-11-28T10:00:00Z", formBundleNumber: "123456789012", paymentIndicator: "BANK" }, { "receipt-id": "r-1" }); } return res(404, {}); });
  const filed = await V.approveAndFile({ orgId: o, membership: fin, actorEmail: fin.email, draftId: draft.id, client: { userAgent: "UA" } });
  assert.equal(filed.status, "ACCEPTED", JSON.stringify(filed)); assert.equal(filed.receipt.formBundleNumber, "123456789012"); assert.equal(filed.receipt.receiptId, "r-1");
  assert.equal((await V.approveAndFile({ orgId: o, membership: fin, actorEmail: fin.email, draftId: draft.id })).status, 409); assert.equal(posts, 1, "filed exactly once");
  // unknown outcome: a timeout is never resent; the status check asks HMRC
  const { draft: d2 } = await V.prepareVatDraft({ orgId: o, membership: staff, actorEmail: staff.email, from: "2026-07-01", to: "2026-10-01" });
  await d.collection("calendar_records").updateOne({ orgId: org, kind: "pt_rec", externalId: "26C3" }, { $set: { "data.status": "open" } });
  await V.requestFilingApproval({ orgId: o, membership: staff, actorEmail: staff.email, draftId: d2.id, periodKey: "26C3" });
  A.__setTransport(async () => { throw new Error("socket hang up"); });
  const unk = await V.approveAndFile({ orgId: o, membership: fin, actorEmail: fin.email, draftId: d2.id }); assert.equal(unk.code, "UNKNOWN");
  assert.equal((await V.approveAndFile({ orgId: o, membership: fin, actorEmail: fin.email, draftId: d2.id })).status, 409, "not resent");
  A.__setTransport(async () => res(404, { code: "NOT_FOUND" })); assert.equal((await V.checkFilingStatus({ orgId: o, membership: fin, draftId: d2.id })).status, "NOT_RECEIVED");
  assert.equal(V.payloadHash("123456789", "26C3", draft.boxes), V.payloadHash("123456789", "26C3", { ...draft.boxes }), "stable hash");
});

test("AI tools: payroll/tax tools reach the gateway services, never providers", async () => {
  const { runPayrollTaxTool, PAYROLL_TAX_TOOL_DECLARATIONS } = await import("../src/lib/ai-payroll-tax-tools.js");
  const { allTools } = await import("../src/lib/mcp/catalog.js");
  assert.equal(allTools().find((t) => t.name === "pt_propose_vat_filing").tier, "approval"); assert.equal(allTools().find((t) => t.name === "pt_draft_vat_return").tier, "draft"); assert.equal(allTools().find((t) => t.name === "pt_connections").module, "integrations");
  assert.ok(PAYROLL_TAX_TOOL_DECLARATIONS.length >= 9);
  const org = await mkOrg(); A.__setTransport(async () => { throw new Error("must not call a provider"); });
  const r = await runPayrollTaxTool("connections", {}, { orgId: String(org), membership: owner, email: owner.email }); assert.ok(r.providers?.length === 2, JSON.stringify(r)); // Deel + Avalara hidden until accounts exist (owner, 8 Dec 2026)
  const off = await mkOrg("professional"); assert.match((await runPayrollTaxTool("connections", {}, { orgId: String(off), membership: owner, email: owner.email })).error, /Enterprise/);
});

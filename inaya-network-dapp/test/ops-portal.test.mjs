// test/ops-portal.test.mjs -- Inaya Finance & Sales Operations portal (owner decision 9 Dec 2026) on the TEST database:
// the restricted workspace (access-scope allow-list), the finance preparer (bookkeeping yes, approvals no), the team
// member's own commission (Team Member Agreement clause 4), owner-only payout approval with no self-approval, setup,
// the dashboard, the monthly report, and the reminders.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8); const HOME = new ObjectId(); process.env.SALES_HOME_ORG_ID = String(HOME);
const S = await import("../src/lib/salesPortal/core.js"); const C = await import("../src/lib/salesPortal/commission.js");
const O = await import("../src/lib/opsPortal/core.js"); const A = await import("../src/lib/accessScope.js");
const G = await import("../src/lib/orgGates.js"); const { hashToken, requireMembership } = await import("../src/lib/orgs.js");
const db = async () => (await connectToDatabase()).db;
const customers = [];
const owner = `owner-${RUN}@ops.test`, umer = `lead-${RUN}@ops.test`;
async function sessionReq(email, url = "https://x.test/api/ops", method = "GET") { const tok = randomUUID(); await (await db()).collection("sessions").insertOne({ tokenHash: hashToken(tok), email, expiresAt: new Date(Date.now() + 3600e3).toISOString() }); return { url, method, headers: new Headers({ authorization: `Bearer ${tok}` }), cookies: { get: () => undefined } }; }

after(async () => {
  const d = await db();
  await d.collection("calendar_records").deleteMany({ orgId: HOME });
  await d.collection("org_members").deleteMany({ orgId: HOME });
  await d.collection("departments").deleteMany({ orgId: HOME });
  await d.collection("sessions").deleteMany({ email: { $regex: RUN } });
  await d.collection("org_activity").deleteMany({ orgId: HOME });
  await d.collection("billing_requests").deleteMany({ orgId: { $in: customers } });
  await d.collection("org_subscriptions").deleteMany({ orgId: { $in: customers } });
  await d.collection("orgs").deleteMany({ _id: { $in: [...customers, HOME] } });
  await (await mongoClientPromise).close();
});

// ---------------------------------------------------------------- pure rules
test("access scope: allow-list only, read-only areas stay read-only, unknown scopes allow nothing", () => {
  const s = O.SCOPE;
  assert.equal(A.scopeAllows(s, "POST", "/api/orgs/finance/expenses"), true);
  assert.equal(A.scopeAllows(s, "POST", "/api/orgs/finance/expenses/abc/transition"), true);
  assert.equal(A.scopeAllows(s, "POST", "/api/orgs/finance/bookkeeper/sources/x/import"), true);
  assert.equal(A.scopeAllows(s, "GET", "/api/orgs/finance/invoices"), true);
  assert.equal(A.scopeAllows(s, "POST", "/api/orgs/finance/invoices"), false, "invoices are read-only");
  assert.equal(A.scopeAllows(s, "POST", "/api/orgs/finance/payments/x/approve"), false);
  for (const p of ["/api/orgs/data-rooms", "/api/orgs/private-capital/cap-table/x/approve", "/api/orgs/members", "/api/orgs/settings", "/api/orgs/hr/employees", "/api/orgs/invite", "/api/orgs/documents", "/api/orgs/search", "/api/orgs/financial/investors", "/api/orgs/billing"]) assert.equal(A.scopeAllows(s, "GET", p), false, p);
  assert.equal(A.scopeAllows("nonsense", "GET", "/api/ops"), false);
  assert.equal(A.accessScopeGate({ url: "https://x/api/orgs/members", method: "GET" }, { accessScope: s }).status, 403);
  assert.equal(A.accessScopeGate({ url: "https://x/api/orgs/members", method: "GET" }, { role: "member" }), null, "unscoped members are unaffected");
});

test("finance preparer: bookkeeping yes, approvals no", () => {
  const prep = { role: "member", financeRole: "staff", financePreparer: true };
  assert.equal(G.canPrepareFinance(prep), true); assert.equal(G.canManageFinance(prep), false, "never a finance manager");
  assert.equal(G.canPrepareFinance({ role: "member", financePreparer: true }), false, "needs finance access too");
  assert.equal(G.canPrepareFinance({ role: "member", financeRole: "staff" }), false);
  assert.equal(G.canPrepareFinance({ role: "owner" }), true);
});

test("team member commission rules: new customers only, yearly once, monthly capped, end date", () => {
  const ops = { rate: 0.05, startDate: "2026-12-06", monthlyMonths: 10 };
  const pay = (amount, at, periods = 1) => ({ amount, currency: "USD", confirmedAt: at, periods });
  assert.equal(C.opsLeadDecision({ ops, pkg: "starter", billing: "monthly", pay: pay(20, "2026-12-10"), firstPaidAt: "2026-12-10", annualDone: false, monthsUsed: 0 }), null, "Starter is not commissionable");
  assert.equal(C.opsLeadDecision({ ops, pkg: "business", billing: "monthly", pay: pay(99, "2026-12-10"), firstPaidAt: "2026-11-01", annualDone: false, monthsUsed: 0 }), null, "existing customer: renewal");
  assert.equal(C.opsLeadDecision({ ops, pkg: "business", billing: "monthly", pay: pay(99, "2026-12-10"), firstPaidAt: "2026-12-10", annualDone: false, monthsUsed: 0 }).amount, 4.95);
  assert.equal(C.opsLeadDecision({ ops, pkg: "enterprise", billing: "annual", pay: pay(7990, "2026-12-10"), firstPaidAt: "2026-12-10", annualDone: false, monthsUsed: 0 }).amount, 399.5, "5% of the yearly fee");
  assert.equal(C.opsLeadDecision({ ops, pkg: "enterprise", billing: "annual", pay: pay(7990, "2027-12-10"), firstPaidAt: "2026-12-10", annualDone: true, monthsUsed: 0 }).amount, 0, "yearly paid once");
  const capped = C.opsLeadDecision({ ops, pkg: "business", billing: "monthly", pay: pay(99 * 3, "2027-09-10", 3), firstPaidAt: "2026-12-10", annualDone: false, monthsUsed: 9 });
  assert.equal(capped.months, 1); assert.equal(capped.amount, 4.95, "only the 10th month counts");
  assert.equal(C.opsLeadDecision({ ops, pkg: "business", billing: "monthly", pay: pay(99, "2027-10-10"), firstPaidAt: "2026-12-10", annualDone: false, monthsUsed: 10 }).amount, 0);
  const left = { ...ops, endDate: "2027-03-31", endType: "resigned" };
  assert.equal(C.opsLeadDecision({ ops: left, pkg: "business", billing: "monthly", pay: pay(99, "2027-04-10"), firstPaidAt: "2027-01-10", annualDone: false, monthsUsed: 3 }).amount, 0, "resigned: nothing after the end date");
  assert.equal(C.opsLeadDecision({ ops: { ...left, endType: "without_cause" }, pkg: "business", billing: "monthly", pay: pay(99, "2027-04-10"), firstPaidAt: "2027-01-10", annualDone: false, monthsUsed: 3 }).amount, 4.95, "without cause: monthly continues");
  assert.equal(C.opsLeadDecision({ ops: { ...left, endType: "without_cause" }, pkg: "business", billing: "monthly", pay: pay(99, "2027-05-10"), firstPaidAt: "2027-05-10", annualDone: false, monthsUsed: 0 }), null, "no new customers after the end date");
});

test("deadlines: closing month and the 10th / 15th", () => {
  assert.equal(O.closingPeriod(new Date("2027-01-04T10:00:00Z")), "2026-12");
  const d = O.deadlines(new Date("2027-01-08T10:00:00Z"), { salesActive: true });
  assert.equal(d.find((x) => x.key === "close").daysLeft, 2); assert.equal(d.find((x) => x.key === "payouts").daysLeft, 7);
  assert.equal(O.deadlines(new Date("2027-01-12T00:00:00Z")).find((x) => x.key === "report").daysLeft, -2);
  assert.equal(O.closingPeriod(new Date("2026-12-09T10:00:00Z")), "2026-12", "records start in December: no November close");
  assert.equal(O.deadlines(new Date("2026-12-09T10:00:00Z"))[0].date, "2027-01-10", "first close due 10 Jan");
  assert.equal(O.deadlines(new Date("2027-01-08T10:00:00Z")).some((x) => x.key === "payouts"), false, "no commission deadline before the sales team is hired");
  assert.equal(O.deadlines(new Date("2027-01-08T10:00:00Z"), { salesActive: true }).some((x) => x.key === "payouts"), true);
});

// ---------------------------------------------------------------- on the test database
let ownerCtx, prepCtx;
test("setup: owner only, restricted preset, nothing sent, commission terms saved", async () => {
  const d = await db();
  await d.collection("orgs").insertOne({ _id: HOME, name: `Inaya ${RUN}`, plan: "enterprise" });
  await d.collection("org_members").insertOne({ orgId: HOME, email: owner, role: "owner", status: "active" });
  const dev = (await d.collection("departments").insertOne({ orgId: HOME, name: "Development" })).insertedId;
  ownerCtx = await O.opsContext(await sessionReq(owner)); assert.equal(ownerCtx.role, "owner");
  await assert.rejects(O.setup({ ...ownerCtx, isOwner: false }, { name: "X", email: umer, startDate: "2026-12-06" }), /owner/);
  await assert.rejects(O.setup(ownerCtx, { name: "Me", email: owner, startDate: "2026-12-06" }), /not yours|owner or admin/);
  const r = await O.setup(ownerCtx, { name: "Team Member", email: umer, startDate: "2026-12-06", rate: 0.05 });
  assert.equal(r.status, "invited"); assert.match(r.note, /Nothing was sent/);
  const m = await d.collection("org_members").findOne({ orgId: HOME, email: umer });
  assert.equal(m.accessScope, O.SCOPE); assert.equal(m.role, "member"); assert.equal(m.financeRole, "staff"); assert.equal(m.financePreparer, true); assert.equal(m.salesRole, "manager");
  assert.equal(m.departmentIds.length, 1, "only the finance department");
  assert.ok(!m.departmentIds.some((x) => String(x) === String(dev)), "never the company's other departments");
  assert.equal((await d.collection("departments").findOne({ _id: m.departmentIds[0] })).name, "Finance & Operations");
  assert.equal(await d.collection("magic_links").countDocuments({ email: umer }), 0, "no invite emailed by setup");
  assert.equal((await S.currentPolicy()).opsLead.email, umer);
  // An account an earlier setup filed under another department is moved into Finance & Operations on a re-run.
  const { getBookkeeperCollections } = await import("../src/lib/bookkeeper/db.js"); const bkc = await getBookkeeperCollections();
  await bkc.bkSources.insertOne({ orgId: HOME, type: "BANK_ACCOUNT", name: "NayaPay", departmentId: dev, currency: "PKR", status: "ACTIVE", createdAt: new Date().toISOString() });
  const again = await O.setup(ownerCtx, { name: "Team Member", email: umer, startDate: "2026-12-06", accounts: [{ type: "BANK_ACCOUNT", name: "NayaPay", currency: "PKR" }] });
  assert.equal(again.accounts[0].moved, true);
  assert.equal(String((await bkc.bkSources.findOne({ orgId: HOME, name: "NayaPay" })).departmentId), String(m.departmentIds[0]));
  assert.equal(await bkc.bkSources.countDocuments({ orgId: HOME, name: "NayaPay" }), 1, "not duplicated");
  await bkc.bkSources.deleteMany({ orgId: HOME, name: "NayaPay" });
  await d.collection("org_members").updateOne({ orgId: HOME, email: umer }, { $set: { status: "active" } });
  prepCtx = await O.opsContext(await sessionReq(umer)); assert.equal(prepCtx.role, "preparer");
});

test("restricted workspace: requireMembership refuses everything outside the allow-list", async () => {
  const ok = await requireMembership(await sessionReq(umer, "https://x.test/api/orgs/finance/expenses?orgId=" + HOME), String(HOME));
  assert.ok(!ok.error || ok.code !== "ACCESS_SCOPE", "expenses allowed");
  for (const p of ["/api/orgs/data-rooms", "/api/orgs/private-capital/cap-table", "/api/orgs/members", "/api/orgs/settings", "/api/orgs/hr/employees"]) {
    const r = await requireMembership(await sessionReq(umer, `https://x.test${p}?orgId=${HOME}`), String(HOME));
    assert.equal(r.code, "ACCESS_SCOPE", p);
  }
  const ownerOk = await requireMembership(await sessionReq(owner, `https://x.test/api/orgs/members?orgId=${HOME}`), String(HOME));
  assert.notEqual(ownerOk.code, "ACCESS_SCOPE", "the owner is not restricted");
  const mgr = await S.managerFromRequest(await sessionReq(umer)); assert.deepEqual(mgr.roles.sort(), ["manager", "prep"], "partner console: sales manager + preparer, never finance");
});

async function customer(plan, cycle, name) { const o = new ObjectId(); customers.push(o); const d = await db(); await d.collection("orgs").insertOne({ _id: o, name: `${name} ${RUN}` }); await d.collection("org_subscriptions").insertOne({ orgId: o, licenseId: `L-${RUN}-${customers.length}`, planId: plan, billingCycle: cycle, currency: "USD" }); return o; }
async function payment(orgId, amount, at, periods = 1) { const r = await (await db()).collection("billing_requests").insertOne({ kind: "license_payment", orgId, amount, currency: "USD", periods, paymentStatus: "confirmed", confirmedAt: new Date(at).toISOString(), createdAt: new Date(at).toISOString() }); return r.insertedId; }

test("team member commission from confirmed payments: idempotent, refund reversed, read-only statement", async () => {
  const old = await customer("business", "monthly", "Old Co"); await payment(old, 99, "2026-11-20"); await payment(old, 99, "2026-12-20");
  const em = await customer("enterprise", "monthly", "New Monthly"); await payment(em, 799 * 8, "2026-12-15", 8); await payment(em, 799 * 4, "2027-08-15", 4);
  const ya = await customer("business", "yearly", "New Yearly"); await payment(ya, 990, "2026-12-16");
  const st = await customer("starter", "monthly", "Starter Co"); await payment(st, 20, "2026-12-16");
  await C.syncCommissions(); await C.syncCommissions();
  const s = await C.opsStatement(umer); const earned = s.entries.filter((e) => e.type === "earned");
  assert.equal(earned.filter((e) => e.customer.startsWith("Old Co")).length, 0, "existing customer's renewal: none");
  assert.equal(earned.filter((e) => e.customer.startsWith("Starter")).length, 0);
  const m = earned.filter((e) => e.customer.startsWith("New Monthly")); assert.equal(m.reduce((n, e) => n + e.months, 0), 10, "capped at 10 months");
  assert.equal(m.reduce((n, e) => n + e.amount, 0).toFixed(2), (799 * 10 * 0.05).toFixed(2));
  assert.equal(earned.find((e) => e.customer.startsWith("New Yearly")).amount, 49.5);
  const n = s.entries.length; await C.syncCommissions(); assert.equal((await C.opsStatement(umer)).entries.length, n, "idempotent");
  const refunded = await customer("business", "monthly", "Refunded"); const pid = await payment(refunded, 99, "2026-12-18"); await C.syncCommissions();
  await (await db()).collection("billing_requests").updateOne({ _id: pid }, { $set: { paymentStatus: "reversed", reversedAt: new Date(Date.parse("2026-12-18") + 5 * 864e5).toISOString() } });
  await C.syncCommissions();
  assert.equal((await C.opsStatement(umer)).entries.filter((e) => e.type === "reversal" && e.customer.startsWith("Refunded"))[0].amount, -4.95);
});

test("payouts: the team member prepares his own batch; only the owner approves; nobody approves a payout to themselves", async () => {
  const prep = await S.managerFromRequest(await sessionReq(umer)); const own = await S.managerFromRequest(await sessionReq(owner));
  await assert.rejects(C.approveEntries(prep, ["000000000000000000000000"]), /owner/);
  const b = await C.prepareBatch(prep, { payee: { kind: "ops" }, currency: "USD", note: "December" });
  assert.equal(b.status, "prepared"); assert.ok(b.amount > 0);
  await assert.rejects(C.decideBatch(prep, b.id, { decision: "approve" }), /owner/);
  await assert.rejects(C.decideBatch({ ...own, email: umer }, b.id, { decision: "approve" }), /yourself/, "even an owner can't approve their own payout");
  await assert.rejects(C.decideBatch(own, b.id, { decision: "reject" }), /reason/);
  await C.decideBatch(own, b.id, { decision: "reject", reason: "Check the refund line" });
  const b2 = await C.prepareBatch(prep, { payee: { kind: "ops" }, currency: "USD" }); assert.equal(b2.amount, b.amount, "rejected lines return to the pool");
  await C.decideBatch(own, b2.id, { decision: "approve" }); await C.recordBatchPaid(prep, b2.id, { reference: "NAYAPAY-123" });
  const s = await C.opsStatement(umer); assert.ok(s.entries.filter((e) => e.amount !== 0 && e.currency === "USD" && e.type !== "not_eligible").every((e) => e.status === "paid"));
});

test("dashboard, report and reminders", async () => {
  const d = await O.dashboard(prepCtx, new Date("2027-01-08T06:30:00Z"));
  assert.equal(d.me.role, "preparer"); assert.equal(d.period, "2026-12"); assert.ok(d.todo.every((t) => t.who === "preparer"));
  assert.ok(d.myCommission.entries.length > 0, "his own statement is on his dashboard");
  const od = await O.dashboard(ownerCtx, new Date("2027-01-08T06:30:00Z")); assert.ok(od.todo.every((t) => t.who === "owner")); assert.equal(od.myCommission, null);
  const r = await O.buildReport(prepCtx, "2026-12"); assert.equal(r.period, "2026-12"); assert.ok(r.summary.length >= 8);
  const pdf = await O.reportPdf(r); assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.match(O.reportCsv(r), /Confidential\. Prepared by/);
  await assert.rejects(O.buildReport(prepCtx, "December"), /month/);
  assert.deepEqual(await O.runReminders(new Date("2027-01-07T06:30:00Z")), { skipped: true, day: 7 });
  assert.equal((await O.runReminders(new Date("2026-12-10T06:30:00Z"))).reason, "before the first close");
  assert.equal((await O.runReminders(new Date("2027-01-15T06:30:00Z"))).reason, "no active sales team yet");
  assert.deepEqual(d.departments.map((x) => x.name), ["Finance & Operations"], "he only records into the finance department");
  assert.equal(d.sales.teamActive, false); assert.ok(!d.deadlines.some((x) => x.key === "payouts"));
});

test("receipts follow their account into Finance: the preparer can create the expense (Umer's 'no access to this department', 15 Dec)", async () => {
  const d = await db(); const W = await import("../src/lib/opsPortal/work.js");
  const { getBookkeeperCollections } = await import("../src/lib/bookkeeper/db.js"); const c = await getBookkeeperCollections();
  const fin = prepCtx.membership.departmentIds[0]; const dev = (await d.collection("departments").findOne({ orgId: HOME, name: "Development" }))._id;
  const now = new Date().toISOString(); const f = (v) => ({ value: v, confidence: 0.95, source: "ai" });
  const mkDoc = async (sourceId, departmentId, name) => (await c.bkDocuments.insertOne({ orgId: HOME, departmentId, sourceId, channel: "UPLOAD", filename: name, contentType: "application/pdf", sizeBytes: 10, fingerprint: `${RUN}-${name}`, documentType: "RECEIPT", status: "NEEDS_REVIEW", fields: { vendor: f("Hostinger"), total: f(1200), currency: f("PKR"), invoiceDate: f("2026-12-14") }, lineItems: [], createdAt: now })).insertedId;
  // The receipts account was moved into Finance by an earlier setup, but its waiting receipt stayed in Development (the live data).
  const moved = (await c.bkSources.insertOne({ orgId: HOME, type: "UPLOAD", name: `Receipts ${RUN}`, departmentId: fin, status: "ACTIVE", createdAt: now })).insertedId;
  const left = await mkDoc(moved, dev, "left-behind.pdf");
  await c.bkReviewItems.insertOne({ orgId: HOME, departmentId: dev, type: "LOW_CONFIDENCE_EXTRACTION", reason: "check", recordKind: "DOCUMENT", recordId: left, dedupeKey: `doc:${left}:extract`, severity: "medium", status: "OPEN", createdAt: now });
  // A receipt on an account that really belongs to another department.
  const other = (await c.bkSources.insertOne({ orgId: HOME, type: "UPLOAD", name: `Dev receipts ${RUN}`, departmentId: dev, status: "ACTIVE", createdAt: now })).insertedId;
  const devDoc = await mkDoc(other, dev, "dev-only.pdf");
  await c.bkReviewItems.insertOne({ orgId: HOME, departmentId: dev, type: "LOW_CONFIDENCE_EXTRACTION", reason: "check", recordKind: "DOCUMENT", recordId: devDoc, dedupeKey: `doc:${devDoc}:extract`, severity: "medium", status: "OPEN", createdAt: now });
  try {
    const seen = (await W.listReceipts(prepCtx)).map((r) => r.id);
    assert.ok(seen.includes(String(left)), "his account's receipt is listed"); assert.ok(!seen.includes(String(devDoc)), "receipts he can't act on are not listed");
    assert.ok((await W.listReceipts(ownerCtx)).some((r) => r.id === String(devDoc)), "the owner sees everything");
    let res, error = null; try { res = await W.postReceipt(prepCtx, String(left), { vendor: "Hostinger", total: 1250, currency: "PKR", date: "2026-12-14", category: "Software" }); } catch (e) { error = e; }
    assert.doesNotMatch(String(error?.message || ""), /access to this department/);
    assert.equal(String((await c.bkDocuments.findOne({ _id: left })).departmentId), String(fin), "the receipt moved with its account");
    assert.ok(!error, `posted: ${error?.message}`); assert.equal(res.status, "DRAFT");
    const exp = await d.collection("expenses").findOne({ _id: new ObjectId(res.expenseId) });
    assert.equal(String(exp.departmentId), String(fin)); assert.equal(exp.category, "Software"); assert.equal(exp.status, "DRAFT");
    await assert.rejects(W.postReceipt(prepCtx, String(devDoc), { vendor: "Someone else" }), (e) => /access to this department|not found/i.test(e.message), "another department's receipt stays refused");
    assert.equal(String((await c.bkDocuments.findOne({ _id: devDoc })).departmentId), String(dev), "and is not moved");
  } finally {
    await c.bkSources.deleteMany({ _id: { $in: [moved, other] } }); await c.bkDocuments.deleteMany({ _id: { $in: [left, devDoc] } }); await c.bkReviewItems.deleteMany({ recordId: { $in: [left, devDoc] } });
    await d.collection("expenses").deleteMany({ orgId: HOME });
  }
});

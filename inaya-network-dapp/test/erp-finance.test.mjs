// test/erp-finance.test.mjs -- items 1 budgets, forecasts and cash flow; 2 several companies; 3 income over time; 4 tax; 5 group
// accounts; 6 closing months; 12 credit limits; 39 asset register; 40 depreciation; 63 cash forecast. Every amount is worked out by hand.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { company, wipe, ok, no, day, KIT } from "./_erp.mjs";
import { trialBalance, syncLedger, postEntry, balanceSheet } from "../src/lib/ledger.js";
import { recognitionPlan, depreciationPlan, creditStatus, TAX_RULES } from "../src/lib/erp/finance.js";
import { createSalesOrder, transitionSalesOrder } from "../src/lib/sales-orders.js";
import { runErpDaily } from "../src/lib/erp/index.js";

let A; const Y = Number(day().slice(0, 4)); const M = day().slice(0, 7); const back = (n) => KIT.addMonths(`${M}-01`, -n);
const bal = async (code) => { const t = await trialBalance(A.ORG, {}); const r = (t.rows || t.accounts).find((x) => (x.code || x.accountCode) === code); return r ? KIT.r2((r.debit || 0) - (r.credit || 0)) : 0; };
const balanced = async () => { const t = await trialBalance(A.ORG, {}); assert.ok(Math.abs(t.totalDebit - t.totalCredit) < 0.005, "the books balance"); };
before(async () => { A = await company("erp finance"); }); after(async () => { await wipe(A); });

test("budgets: 12 months add up to the cent, real figures against the plan, one approved budget, warning when over", async () => {
  await A.expense("Landlord", 1500, { expenseDate: day() }); const inv = await A.invoice(await A.contact("Budget Buyer"), 2000);
  const b = await A.add("budget", { name: "Plan", year: Y, currency: "USD", lines: [{ accountCode: "5000", annual: 1000 }, { accountCode: "4000", annual: 12000, months: Array(12).fill(1000).join(",") }] }, "fin"); assert.deepEqual([b.total, b.income, b.costs], [13000, 12000, 1000]); no(await A.api("owner", "POST", "finance/records/budget", {}, { values: { name: "x", year: Y, lines: [{ accountCode: "1000", annual: 5 }] } }), /isn't for income or costs/); assert.ok(!(await A.api("owner", "GET", "finance/lookup/account", {})).items.some((x) => /^[123]/.test(x.id)));
  no(await A.api("owner", "POST", "finance/records/budget", {}, { values: { name: "x", year: Y, lines: [{ accountCode: "5000", annual: 100, months: "1,2,3" }] } }), /12 numbers/); no(await A.api("owner", "POST", "finance/records/budget", {}, { values: { name: "x", year: Y, lines: [{ accountCode: "5000", annual: 100, months: Array(12).fill(10).join(",") }] } }), /add up to 120/);
  no(await A.act("budget", b.id, "approve", {}, "fin"), /manager/i); assert.equal(ok(await A.act("budget", b.id, "approve", {}, "finmgr")).item.status, "APPROVED"); no(await A.api("owner", "PUT", `finance/records/budget/${b.id}`, {}, { values: { name: "sneaky" } }), /can't be changed/);
  const r = ok(await A.rep("finance", "budget", { id: b.id })); const rent = r.rows.find((x) => x.code === "5000"); assert.equal(rent.actualToDate, 1500); assert.equal(KIT.r2(rent.plan.reduce((a, x) => a + x, 0)), 1000); assert.equal(rent.warning, true); assert.equal(r.rows.find((x) => x.code === "4000").actualToDate, 2000);
  const b2 = await A.add("budget", { name: "Plan 2", year: Y, currency: "USD", lines: [{ accountCode: "5000", annual: 1 }] }); no(await A.act("budget", b2.id, "approve"), /already the approved budget/);
  no(await A.rep("finance", "budget", { id: b.id }, "staff"), /role/); await A.c.invoices.updateOne({ _id: inv }, { $set: { status: "CANCELLED" } });
});

test("assets: straight line, reducing balance and use, all to the cent; sale posts the exact gain; books agree with the register", async () => {
  assert.equal(KIT.r2(depreciationPlan({ v: { method: "SL", cost: 1000, salvage: 0, lifeMonths: 7, inUse: "2020-01-15" } }, "2024-01-01").reduce((a, x) => a + x.amount, 0)), 1000); assert.equal(KIT.r2(depreciationPlan({ v: { method: "DB", cost: 1000, salvage: 100, lifeMonths: 60, rate: 25, inUse: "2015-01-01" } }, "2024-01-01").reduce((a, x) => a + x.amount, 0)), 900);
  const a = await A.add("asset", { name: "Press", cost: 1200, purchased: back(3), inUse: back(3), lifeMonths: 12, alreadyBooked: false }); no(await A.act("asset", a.id, "activate", {}, "fin"), /manager/i); let it = ok(await A.act("asset", a.id, "activate")).item; assert.equal(it.costUsd, 1200); assert.equal(it.depreciated, 300, "three full months"); assert.equal(it.bookValue, 900);
  assert.equal(await bal("1500"), 1200); assert.equal(await bal("1590"), -300); assert.equal(ok(await A.run("finance", "depreciate")).posted, 0, "never twice"); await Promise.all([1, 2, 3].map(() => A.run("finance", "depreciate"))); assert.equal(await bal("1590"), -300);
  const u = await A.add("asset", { name: "Van", category: "VEHICLE", cost: 1000, purchased: back(2), inUse: back(2), method: "UNITS", unitsTotal: 1000 }); ok(await A.act("asset", u.id, "activate")); it = ok(await A.act("asset", u.id, "use", { month: back(1).slice(0, 7), units: 100 })).item; assert.equal((await A.read("asset", u.id)).depreciated, 100);
  assert.equal(ok(await A.rep("finance", "assets")).agrees, true); no(await A.act("asset", a.id, "dispose", { date: day(5), proceeds: 1, reason: "x" }), /future/);
  it = ok(await A.act("asset", a.id, "dispose", { date: day(), proceeds: 1000, reason: "Sold" })).item; assert.equal(it.gain, 100); assert.equal(it.bookValue, 0); no(await A.act("asset", a.id, "dispose", { date: day(), proceeds: 1000, reason: "Again" }), /isn't possible/); assert.equal(ok(await A.rep("finance", "assets")).agrees, true); await balanced();
});

test("income over time: an invoice is set aside and released by month, day or milestone; stop gives the rest back", async () => {
  assert.deepEqual(recognitionPlan({ amount: 100, method: "MONTHLY", startDate: "2026-01-01", endDate: "2026-03-31" }).map((x) => x.amount), [33.33, 33.33, 33.34]); assert.equal(KIT.r2(recognitionPlan({ amount: 1000, method: "DAILY", startDate: "2026-01-10", endDate: "2026-04-05" }).reduce((a, x) => a + x.amount, 0)), 1000);
  const who = await A.contact("Year Client"); const inv = await A.invoice(who, 1200, { tax: 120, issueDate: back(2) }); no(await A.api("owner", "POST", "finance/records/revrec", {}, { values: { name: "Too much", invoiceId: String(inv), amount: 1300, startDate: back(2), endDate: day(400) } }), /can't be more/);
  const end = KIT.addDays(KIT.addMonths(back(2), 12), -1); const r = await A.add("revrec", { name: "Support", invoiceId: String(inv), amount: 1200, startDate: back(2), endDate: end }); ok(await A.act("revrec", r.id, "activate")); let it = await A.read("revrec", r.id); assert.equal(it.recognised, 200, "two finished months"); assert.equal(await bal("2400"), -1000);
  ok(await A.run("finance", "recognise")); assert.equal(await bal("2400"), -1000); it = ok(await A.act("revrec", r.id, "stop", { rest: "RELEASE", reason: "Ended" })).item; assert.equal(await bal("2400"), 0); await balanced();
  const m = await A.add("revrec", { name: "Build", amount: 900, method: "MILESTONES", startDate: back(1), endDate: day(90), milestones: [{ name: "Base", date: day(1), amount: 300 }, { name: "Roof", date: day(60), amount: 600 }] }); ok(await A.act("revrec", m.id, "activate")); ok(await A.act("revrec", m.id, "milestone", { index: 1, date: day() })); assert.equal((await A.read("revrec", m.id)).recognised, 300); no(await A.act("revrec", m.id, "milestone", { index: 1, date: day() }), /already/); assert.equal(await bal("1150"), 300);
});

test("group: two companies, sales between them disappear in the group accounts, minority share is worked out", async () => {
  const g = await A.add("company", { code: "MAIN", name: "Main Ltd", main: true }); const s = await A.add("company", { code: "SUB", name: "Sub Ltd", ownership: 80, parentId: g.id, departmentIds: [String(A.dep2)] }); no(await A.api("owner", "PUT", `finance/records/company/${g.id}`, {}, { values: { parentId: s.id } }), /own itself/); no(await A.api("owner", "POST", "finance/records/company", {}, { values: { code: "main", name: "Copy" } }), /already used/);
  await A.invoice(await A.contact("Sub Buyer"), 1000, { departmentId: A.dep2 }); ok(await A.run("finance", "groupEntry", { fromId: g.id, toId: s.id, amount: 200, currency: "USD", date: day(), opId: "group-000001" })); ok(await A.run("finance", "groupEntry", { fromId: g.id, toId: s.id, amount: 200, currency: "USD", date: day(), opId: "group-000001" }));
  const r = ok(await A.rep("finance", "group")); assert.equal(r.companies.find((x) => x.code === "SUB").profit, 800); assert.equal(r.totals.toOthers, 160); const owed = r.rows.find((x) => x.code === "1600"); assert.equal(owed.sum, 200); assert.equal(owed.group, 0); assert.equal(r.agrees, true); assert.equal(r.totals.balanced, true); no(await A.run("finance", "groupEntry", { fromId: g.id, toId: g.id, amount: 1, date: day(), opId: "group-000002" }), /different/); no(await A.run("finance", "groupEntry", { fromId: g.id, toId: s.id, amount: 1, date: day(), opId: "group-000003" }, "fin"), /manager/i);
});

test("tax: the return follows the books, needs a second person, and payment clears the tax account", async () => {
  const start = back(2); await A.invoice(await A.contact("Tax Buyer"), 500, { tax: 100, issueDate: KIT.addDays(start, 3) }); const t = await A.add("taxreturn", { name: "VAT", country: "GB", periodStart: start, periodEnd: KIT.addDays(start, 10), due: day(5) }, "finmgr"); no(await A.act("taxreturn", t.id, "ready", {}, "finmgr"), /Work out/); let it = ok(await A.act("taxreturn", t.id, "calculate", {}, "finmgr")).item; assert.equal(it.net, 220, "100 + the 120 of the support invoice"); no(await A.act("taxreturn", t.id, "ready", {}, "finmgr"), /Someone else/); ok(await A.act("taxreturn", t.id, "ready"));
  const was = await bal("2100"); ok(await A.act("taxreturn", t.id, "filed", { reference: "R1", filedOn: day() })); ok(await A.act("taxreturn", t.id, "paid", { paidOn: day() })); assert.equal(KIT.r2((await bal("2100")) - was), 220); await balanced(); for (const [c2, , every, , due] of TAX_RULES) assert.match(due("2026-03-31"), /^2026-0[45]-\d\d$/, `${c2} ${every}`); assert.ok(ok(await A.rep("finance", "taxCalendar")).rules.length >= 12);
});

test("closing a month: open points are listed, a reason is needed, old dates are kept out, and it can be opened again", async () => {
  const m = back(1).slice(0, 7); const st = ok(await A.rep("finance", "months", { month: m })); assert.equal(st.status.checks.find((c) => c.key === "balance").ok, true); await A.expense("Late one", 77, { status: "PENDING_APPROVAL", expenseDate: `${m}-10` }); no(await A.run("finance", "close", { month: M }), /when it is over/); no(await A.run("finance", "close", { month: m }), /Give a reason/); no(await A.run("finance", "close", { month: m, reason: "All checked" }, "fin"), /manager/i);
  const two = await Promise.all([A.run("finance", "close", { month: m, reason: "All checked" }), A.run("finance", "close", { month: m, reason: "All checked" })]); assert.equal(two.filter((x) => !x.error).length, 1); const p = await postEntry({ orgId: A.ORG, date: `${m}-15`, memo: "Late", lines: [{ accountCode: "5000", debit: 5, credit: 0 }, { accountCode: "1000", debit: 0, credit: 5 }], source: null, actorEmail: "t" }); assert.ok(p.error || (p.entry?.date > `${m}-28`), "nothing lands in a closed month"); ok(await A.run("finance", "reopen", { reason: "Found a bill" })); assert.ok((ok(await A.rep("finance", "months")).closedThrough || "") < `${m}-28`);
});

test("credit limit: an order above it stops, a finance manager can go on with a reason, on hold always stops", async () => {
  const p = await A.product("Pump", { unitPrice: 100 }); await A.stock(p, 100); const who = await A.contact("Credit Co", { creditLimitMinor: 50000 }); await A.invoice(who, 300); const make = async (q) => ok(await createSalesOrder({ orgId: A.ORG, membership: A.M.owner, actorEmail: A.M.owner.email, departmentId: String(A.dep), contactId: String(who), warehouseId: String(A.w1), currency: "USD", lines: [{ productId: String(p), description: "Pump", quantity: q, unitPrice: 100 }] })).order;
  const s = await creditStatus({ orgId: A.ORG, contactId: who }); assert.equal(s.free, 200); const o = await make(3); const go = (x, id = o.id, m = "owner") => transitionSalesOrder({ action: "confirm", orgId: A.ORG, membership: A.M[m], actorEmail: A.M[m].email, orderId: String(id), input: x }); const r = await go({}); assert.equal(r.code, "CREDIT_LIMIT", JSON.stringify(r).slice(0, 200)); no(await go({ creditReason: "Please" }, o.id, "staff"), /Finance Manager|role|permission/i); ok(await go({ creditReason: "Paid by phone" }));
  await A.c.crmContacts.updateOne({ _id: who }, { $set: { accountStatus: "ON_HOLD" } }); const o2 = await make(1); no(await go({}, o2.id), /on hold/); assert.equal(ok(await A.rep("finance", "credit")).rows[0].name, "Credit Co");
});

test("cash flow adds up and the 13 week forecast uses real open invoices and bills", async () => {
  const c = ok(await A.rep("finance", "cashflow", { from: `${Y - 1}-01-01` })); assert.equal(KIT.r2(c.opening + c.change), c.closing); assert.equal(c.closing, await bal("1000")); const f = ok(await A.rep("finance", "forecast")); assert.equal(f.weeks.length, 13); assert.equal(f.opening, await bal("1000")); assert.ok(f.weeks.some((w) => w.customers > 0)); for (const w of f.weeks) assert.ok(w.low <= w.balance && w.balance <= w.high);
});

test("the daily run works through the company once a day", async () => {
  const keep = globalThis.fetch; globalThis.fetch = async () => { throw new Error("no network in tests"); }; try { const r = await runErpDaily({ budgetMs: 30000 }); assert.ok(r.companies >= 1); assert.equal(r.failed, 0); assert.equal((await A.c.orgs.findOne({ _id: A.orgId })).erpDailyOn, day()); } finally { globalThis.fetch = keep; }
  const bs = await balanceSheet(A.ORG); assert.ok(bs); await syncLedger(A.ORG); await balanced();
});

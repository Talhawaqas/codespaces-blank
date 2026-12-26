// test/customer-success.test.mjs -- Customer Success portal (/success), 20 Dec 2026: CSM identity and isolation, assignment,
// deadlines, go-live gating, fee halves (go-live / day 60), owner-only approval, finance payment, closing before go-live,
// and the assistant status carrying no customer details.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8); const HOME = new ObjectId(); process.env.SALES_HOME_ORG_ID = String(HOME);
const S = await import("../src/lib/salesPortal/core.js"); const CS = await import("../src/lib/salesPortal/success.js");
const CA = await import("../src/lib/salesPortal/successAssistant.js");
const { hashToken } = await import("../src/lib/orgs.js");
const db = async () => (await connectToDatabase()).db;
async function sessionReq(email) { const tok = randomUUID(); await (await db()).collection("sessions").insertOne({ tokenHash: hashToken(tok), email, expiresAt: new Date(Date.now() + 3600e3).toISOString() }); return { headers: new Headers({ authorization: `Bearer ${tok}` }), cookies: { get: () => undefined } }; }
const owner = { email: `owner-${RUN}@cs.test`, roles: ["manager", "finance", "prep"], isOwner: true };
const salesMgr = { email: `mgr-${RUN}@cs.test`, roles: ["manager"], isOwner: false };
const finPrep = { email: `fin-${RUN}@cs.test`, roles: ["prep"], isOwner: false };
const simon = `simon-${RUN}@cs.test`, other = `other-${RUN}@cs.test`;
const raw = async (email) => (await db()).collection("calendar_records").findOne({ orgId: HOME, kind: "sp_partner", email });
const code = async (fn, c) => { await assert.rejects(fn, (e) => { assert.equal(e.code, c); return true; }); };

after(async () => {
  const d = await db();
  await d.collection("calendar_records").deleteMany({ orgId: HOME });
  await d.collection("sessions").deleteMany({ email: { $regex: RUN } });
  await (await mongoClientPromise).close();
});

async function activate(email) {
  const p = await raw(email);
  for (const x of p.checklist) if (x.key !== "activation") await S.setChecklistItem(owner, String(p._id), x.key, true);
  await S.setPartnerStatus(owner, String(p._id), { action: "activate" });
  return raw(email);
}

test("business days skip weekends; schedule gives kickoff and go-live targets", () => {
  const fri = Date.parse("2026-12-18T10:00:00Z"); assert.equal(new Date(CS.addBusinessDays(fri, 3)).toISOString().slice(0, 10), "2026-12-23");
  const a = { status: "assigned", package: "enterprise", assignedAt: "2026-12-18T10:00:00.000Z", steps: CS.stepsFor("enterprise") };
  const s = CS.schedule(a, Date.parse("2026-12-24T00:00:00Z"));
  assert.equal(s.kickoffDue.slice(0, 10), "2026-12-23"); assert.equal(s.goLiveTarget.slice(0, 10), "2027-01-22");
  assert.ok(s.due.find((d) => d.key === "kickoff").overdue);
  assert.equal(CS.stepsFor("enterprise").filter((x) => x.key.startsWith("training_")).length, 4);
  assert.ok(CS.stepsFor("enterprise").some((x) => x.key === "migration")); assert.ok(!CS.stepsFor("business").some((x) => x.key === "migration"));
  assert.equal(CS.stepsFor("professional").filter((x) => x.key.startsWith("training_")).length, 2);
});

test("CSM invite, sign-in, portal separation, activation", async () => {
  await CS.inviteCsm(owner, { name: "Svetoslav Simeonov", email: simon }); await CS.inviteCsm(owner, { name: "Other CSM", email: other });
  await code(() => CS.inviteCsm(owner, { name: "x", email: simon }), "EXISTS");
  await code(() => CS.inviteCsm(finPrep, { name: "x", email: `x-${RUN}@cs.test` }), "FORBIDDEN");
  assert.equal(await CS.isSignInCsm(simon), true); assert.equal(await S.isSignInPartner(simon), false);
  assert.ok(!(await S.listPartners(owner)).some((p) => p.email === simon), "CSMs are not listed as Account Managers");
  assert.equal((await CS.listCsms(owner)).length, 2);
  const p = await CS.csmFromRequest(await sessionReq(simon)); assert.equal(p.email, simon);
  await code(async () => S.partnerFromRequest(await sessionReq(simon)), "NOT_PARTNER");
  const before = await raw(simon);
  await code(() => CS.assignCustomer(owner, { partnerId: String(before._id), customerName: "Acme", package: "business" }), "NOT_ACTIVE");
  await code(() => S.setChecklistItem(null, before, "agreement_signed", true), "MANAGEMENT_STEP");
  await activate(simon); await activate(other);
  assert.equal((await raw(simon)).status, "active");
});

let accId, otherAcc;
test("assignment, isolation, steps, go-live gating and first half", async () => {
  const s = await raw(simon), o = await raw(other);
  await code(() => CS.assignCustomer(owner, { partnerId: String(s._id), customerName: "Acme", package: "gold" }), "PACKAGE");
  const a = await CS.assignCustomer(salesMgr, { partnerId: String(s._id), customerName: "Acme Foods", package: "business", contactEmail: "owner@acme.test", amName: "Comfort" });
  accId = a.id; assert.equal(a.fee.total, 150); assert.equal(a.fee.first.amount, 75); assert.equal(a.steps.length, 6);
  otherAcc = (await CS.assignCustomer(owner, { partnerId: String(o._id), customerName: "Beta Retail", package: "enterprise" })).id;
  const mine = await CS.myAccounts(s); assert.deepEqual(mine.map((x) => x.customerName), ["Acme Foods"]);
  await code(() => CS.setStep(s, otherAcc, { key: "kickoff" }), "NOT_FOUND");
  await code(() => CS.confirmGoLive(s, accId), "STEPS_OPEN");
  for (const st of a.steps) await CS.setStep(s, accId, { key: st.key, note: "done on call" });
  await code(() => CS.confirmGoLive(s, accId, { date: "2099-01-01" }), "BAD_DATE");
  const live = await CS.confirmGoLive(s, accId);
  assert.equal(live.status, "live"); assert.equal(live.fee.first.status, "earned"); assert.equal(live.fee.second.status, "not_earned"); assert.ok(live.fee.second.dueAt);
  await code(() => CS.setStep(s, accId, { key: "kickoff", done: false }), "LIVE");
  await code(() => CS.recordCheckin(s, accId, { day: 30, note: "" }), "NOTE");
  assert.ok((await CS.recordCheckin(s, accId, { day: 30, note: "Using POS daily" })).checkins.checkin_30);
  assert.ok((await CS.setRisk(s, accId, { atRisk: true, note: "Owner slow to pay" })).risk);
});

test("fees: owner approves, finance records payment, day-60 rule", async () => {
  await code(() => CS.approveFee(salesMgr, accId, { half: "first" }), "FORBIDDEN");
  await code(() => CS.recordFeePaid(finPrep, accId, { half: "first", reference: "T1" }), "NOT_APPROVED");
  await CS.approveFee(owner, accId, { half: "first" });
  await code(() => CS.recordFeePaid(finPrep, accId, { half: "first", reference: "" }), "REFERENCE");
  const paid = await CS.recordFeePaid(finPrep, accId, { half: "first", reference: "PAYONEER-123" }); assert.equal(paid.fee.first.status, "paid");
  await code(() => CS.decideSecondHalf(owner, accId, { stillPaying: true }), "NOT_DUE");
  await (await db()).collection("calendar_records").updateOne({ _id: new ObjectId(accId) }, { $set: { "fee.second.dueAt": new Date(Date.now() - 1000).toISOString() } });
  const done = await CS.decideSecondHalf(owner, accId, { stillPaying: true });
  assert.equal(done.fee.second.status, "earned"); assert.equal(done.status, "completed");
  await code(() => CS.decideSecondHalf(owner, accId, { stillPaying: true }), "DECIDED");
  const lines = CS.feeLines(await CS.myAccounts(await raw(simon))); assert.equal(lines.length, 2);
  const dash = CS.dashboardFrom(await CS.myAccounts(await raw(simon))); assert.equal(dash.fees.paid, 75); assert.equal(dash.fees.earnedUnpaid, 75);
});

test("closing before go-live means no fee; assistant status has no customer details", async () => {
  await code(() => CS.cancelAccount(owner, otherAcc, {}), "REASON");
  const c = await CS.cancelAccount(owner, otherAcc, { reason: "Customer asked for a refund" });
  assert.equal(c.fee.first.status, "none"); assert.equal(c.fee.second.status, "none");
  const o = await raw(other); assert.equal(CS.feeLines(await CS.myAccounts(o)).length, 0);
  const s = await raw(simon); const text = CA.statusLines({ partner: s, accounts: await CS.myAccounts(s) });
  for (const bad of ["Acme", "owner@acme", "Comfort", "slow to pay", "POS daily", "PAYONEER"]) assert.ok(!text.includes(bad), `leaked ${bad}`);
  assert.match(text, /Fees: earned not yet paid \$75, paid \$75/);
  for (const k of ["3 business days", "Switch to Inaya", "Enterprise $250", "testnet"]) assert.ok(CA.GUIDE.includes(k), k);
});

test("Elite fee: $600 up to 100 users, $1,200 above, half at go-live", () => {
  const org = (extraUsers) => ({ addOns: { elite: true }, extraUsers });
  assert.deepEqual([0, 50, 51, 200].map((n) => CS.FEES[CS.packageFor("enterprise", org(n))]), [600, 600, 1200, 1200]);
  assert.equal(CS.FEES[CS.packageFor("enterprise", {})], 250); assert.equal(CS.packageFor("business", org(0)), "business"); assert.equal(CS.packageFor("old", {}), null);
  assert.ok(CS.stepsFor("elite_large").some((s) => s.key === "migration")); assert.equal(CS.stepsFor("elite").filter((s) => s.key.startsWith("training_")).length, 4);
});

// test/sales-payout.test.mjs -- encrypted payout details on partner records: sealed at rest, masked in lists,
// audited reveal for finance only, payment_details checklist auto-ticked, keep-number-on-edit.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const HOME = new ObjectId(); process.env.SALES_HOME_ORG_ID = String(HOME);
process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY || randomBytes(32).toString("base64");
const PO = await import("../src/lib/salesPortal/payout.js"); const CS = await import("../src/lib/salesPortal/success.js");
const db = async () => (await connectToDatabase()).db;
after(async () => { const d = await db(); await d.collection("calendar_records").deleteMany({ orgId: HOME }); await d.collection("org_activity").deleteMany({ orgId: HOME }); await (await mongoClientPromise).close(); });

const owner = { email: "owner@p.test", roles: ["manager", "finance", "prep"], isOwner: true };
const salesMgr = { email: "sm@p.test", roles: ["manager"], isOwner: false };
const IBAN = "LT00 0000 1111 2222 3333";
let id;
test("save seals the account, masks it, ticks payment_details", async () => {
  const r = await (await db()).collection("calendar_records").insertOne({ orgId: HOME, kind: "sp_partner", type: "csm", email: "csm@p.test", name: "CSM", status: "onboarding", checklist: [{ key: "payment_details", label: "Payment", by: "management", done: false }] });
  id = String(r.insertedId);
  const s = await PO.setPayoutDetails(salesMgr, id, { method: "bank_usd", currency: "USD", beneficiary: "Test Person", swift: "revolt21", account: IBAN });
  assert.equal(s.accountLast4, "3333"); assert.equal(s.swift, "REVOLT21"); assert.equal(s.accountEnc, undefined);
  const raw = await (await db()).collection("calendar_records").findOne({ _id: r.insertedId });
  assert.ok(raw.payout.accountEnc.startsWith("spp1:")); assert.ok(!JSON.stringify(raw).includes("11112222"));
  assert.equal(raw.checklist[0].done, true);
  const listed = (await CS.listCsms(owner)).find((x) => x.id === id);
  assert.equal(listed.payout.accountLast4, "3333"); assert.ok(!JSON.stringify(listed).includes("spp1:"));
});
test("reveal is finance-only and audited", async () => {
  await assert.rejects(PO.revealPayoutAccount(salesMgr, id), /finance|Not allowed|allowed/i);
  assert.equal((await PO.revealPayoutAccount(owner, id)).account, IBAN.replace(/\s/g, ""));
  assert.equal(await (await db()).collection("org_activity").countDocuments({ orgId: HOME, action: "SALES_PAYOUT_DETAILS_REVEALED" }), 1);
});
test("edit without account keeps the number; validation", async () => {
  await PO.setPayoutDetails(owner, id, { method: "bank_usd", currency: "USD", beneficiary: "Test Person", bankName: "Revolut" });
  assert.equal((await PO.revealPayoutAccount(owner, id)).account, IBAN.replace(/\s/g, ""));
  await assert.rejects(PO.setPayoutDetails(owner, id, { method: "bank_usd", currency: "USD", beneficiary: "X", swift: "BAD" }), /SWIFT/);
  await assert.rejects(PO.setPayoutDetails(owner, id, { method: "bank_usd", currency: "USD", beneficiary: "" }), /beneficiary/i);
  await assert.rejects(PO.setPayoutDetails({ email: "x", roles: ["prep"] }, id, { method: "wise", currency: "USD", beneficiary: "X" }), /management or finance/);
});

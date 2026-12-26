// src/lib/eliteQuote.js
//
// Admin only (founder, 26 Dec 2026): switches on Elite at a price agreed with the company, for companies in Pakistan (Elite has no
// rupee price list) and for more than 250 users. A quote becomes an ordinary pending billing request, so the invoice, the payment and
// the activation on /admin/billing work exactly as for every other package. Nothing is emailed and nothing opens until then.

import { getOrgCollections, toObjectId } from "./orgs.js";
import { logOrgActivity } from "./org-activity-log.js";
import { packageIdOf, packageName } from "./orgPlans.js";
import { ELITE } from "./regionalPricing.js";
import { cleanAddOns } from "./addOns.js";

export const QUOTE_CURRENCIES = ["PKR", "USD", "EUR", "GBP"];
const REGION = { PKR: "PK", USD: "INTL", EUR: "EU", GBP: "GB" };
const LIVE = ["active", "trialing", "past_due"];
const bad = (error, status = 400) => ({ error, status });

/** The company behind an id or its owner's email, with what the founder needs to see before quoting. */
export async function findQuoteCompany(search) {
  const q = String(search ?? "").trim(); if (!q) return bad("Enter the owner's email or the company id.");
  const { orgs, orgMembers, db } = await getOrgCollections();
  const found = /^[0-9a-f]{24}$/i.test(q) ? await orgs.find({ _id: toObjectId(q) }).toArray()
    : await orgs.find({ ownerEmail: q.toLowerCase() }).limit(6).toArray();
  if (!found.length) return bad("No company found. Ask the owner to create the company in Inaya first, then use the email they signed in with.", 404);
  const companies = await Promise.all(found.map(async (o) => {
    const [members, sub, pending] = await Promise.all([
      orgMembers.countDocuments({ orgId: o._id, status: "active" }), db.collection("org_subscriptions").findOne({ orgId: o._id }),
      db.collection("billing_requests").findOne({ orgId: o._id, status: { $in: ["pending", "activating"] } }),
    ]);
    return { id: String(o._id), name: o.name || "(no name)", ownerEmail: o.ownerEmail || null, members, package: o.plan ? packageName(o.plan, o.addOns) : null,
      currency: o.plan && LIVE.includes(sub?.status) ? sub.currency || null : null, pending: pending ? packageName(pending.planId, pending.addOns) : null };
  }));
  return { companies };
}

/** Creates (or replaces) the company's pending request with the agreed Elite price. */
export async function createEliteQuote({ orgId, users, currency = "PKR", interval = "month", amount, setupFee = 0, storageTB = 0, tested = false, adminLabel = "admin" }) {
  if (!/^[0-9a-f]{24}$/i.test(String(orgId || ""))) return bad("Choose the company first.");
  const n = Number(users), price = Number(amount), setup = Number(setupFee || 0);
  if (!Number.isInteger(n) || n < ELITE.users || n > ELITE.quoteMaxUsers) return bad(`Elite is for ${ELITE.users} to ${ELITE.quoteMaxUsers} users.`);
  if (n > ELITE.maxUsers && tested !== true) return bad(`Above ${ELITE.maxUsers} users we test the system at that size first. Tick the box once that is done.`);
  if (!QUOTE_CURRENCIES.includes(currency)) return bad("Choose PKR, USD, EUR or GBP.");
  if (!["month", "year"].includes(interval)) return bad("Choose monthly or yearly.");
  const okMoney = (v) => Number.isFinite(v) && v <= 1e9 && (currency === "PKR" ? Number.isInteger(v) : Math.abs(v * 100 - Math.round(v * 100)) < 1e-6);
  if (!(price > 0) || !okMoney(price)) return bad(`Enter the agreed price per ${interval}${currency === "PKR" ? " in whole rupees" : ""}.`);
  if (!(setup >= 0) || !okMoney(setup)) return bad(`Enter the agreed setup fee${currency === "PKR" ? " in whole rupees" : ""}, or 0.`);
  const tb = Number(storageTB || 0); const ao = cleanAddOns({ elite: true, ...(tb ? { eliteStorageTB: tb } : {}) }, "enterprise"); if (ao.error) return bad(ao.error);

  const { orgs, orgMembers, db } = await getOrgCollections(); const _id = toObjectId(orgId);
  const org = await orgs.findOne({ _id }); if (!org) return bad("Company not found.", 404);
  if (!org.ownerEmail) return bad("This company has no owner email, so an invoice can't be sent.", 409);
  const members = await orgMembers.countDocuments({ orgId: _id, status: "active" });
  if (members > n) return bad(`This company already has ${members} active users. Quote at least ${members}.`, 409);
  const sub = await db.collection("org_subscriptions").findOne({ orgId: _id });
  if (org.plan && LIVE.includes(sub?.status) && sub.currency && sub.currency !== currency) return bad(`This company already pays in ${sub.currency}. Quote in ${sub.currency}, or end that license first.`, 409);
  const col = db.collection("billing_requests");
  if (await col.findOne({ orgId: _id, status: "activating" })) return bad("A request of this company is being activated right now. Try again in a minute.", 409);

  const pkr = currency === "PKR"; const now = new Date().toISOString();
  const doc = {
    orgId: _id, orgName: org.name || null, planId: "enterprise", interval, pilot: false, extraUsers: n - ELITE.users, addOns: ao.addOns, quoted: true, quotedBy: adminLabel,
    currency, amount: pkr ? null : price, setupFee: pkr ? null : setup, amountPkr: pkr ? price : null, setupFeePkr: pkr ? setup : 0,
    amountUsd: currency === "USD" ? price : null, setupFeeUsd: currency === "USD" ? setup : 0, setupFeeReason: "quoted", paymentMethod: "bank_transfer", contact: null,
    status: "pending", requestedByEmail: org.ownerEmail, requestedAt: now,
  };
  // An invoice already sent, or its payment link, belongs to the request this one replaces.
  await col.updateOne({ orgId: _id, status: "pending" }, { $set: doc, $unset: { invoices: "", paymentLink: "" } }, { upsert: true });
  await orgs.updateOne({ _id }, { $set: { billingRegion: REGION[currency] } });
  await logOrgActivity({ orgId: String(_id), recordType: "ORGANIZATION", recordId: String(_id), actorEmail: adminLabel, action: "ELITE_QUOTED", previousState: org.plan ? packageIdOf(org.plan, org.addOns) : null, newState: "elite", metadata: { users: n, interval, currency, amount: price, setupFee: setup } }).catch(() => {});
  return { quoted: true, company: org.name || String(_id), users: n, currency, interval, amount: price, setupFee: setup };
}

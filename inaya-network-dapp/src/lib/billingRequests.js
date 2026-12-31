// src/lib/billingRequests.js
//
// PKR packages (src/lib/pkPricing.js) are paid by bank transfer, not card:
// 1. A company owner/admin picks a PKR package -> requestPkPlan() records a
//    pending request, marks the company as a PKR customer, lets it start
//    working only once the package is paid and activated, and emails Inaya and the requester.
// 2. Inaya sends the invoice; once the transfer arrives, an admin activates
//    the request on /admin/billing -> activatePkRequest() sets the plan.

import { eliteSetupFee, INTL_PRICES, formatMoney } from "./regionalPricing.js";
import { getOrgCollections, toObjectId, canManageOrg } from "./orgs.js";
import { PK_PACKAGES, PK_EXTRA_USER_MONTHLY, PK_PILOT, formatPkr, pkPilotPrice, pkSetupFee } from "./pkPricing.js";
import { PLANS, PACKAGES, planChangeError, splitPackage, packageIdOf, packageName, EXTRA_USER_MONTHLY_USD } from "./orgPlans.js";
import { sendEmail } from "./email.js";
import { logOrgActivity } from "./org-activity-log.js";
import { cleanAddOns, addOnsPrice, describeAddOns, addOnForPlan } from "./addOns.js";
import { tooFew } from "./code/private/levels.js";
import { commerceCharge } from "./priceQuote.js";

const sameAddOns = (a, b) => JSON.stringify(Object.entries(a || {}).sort()) === JSON.stringify(Object.entries(b || {}).sort());

// Activation requests (founder decision, 15 Nov 2026): no self-serve card checkout. Every package,
// USD or PKR, is requested through a form; the team contacts the company and activates it on
// /admin/billing. Requests are emailed to this inbox with a fixed subject tag, so a mailbox filter
// can file them (the founder's "Customers" folder).
export const ACTIVATION_INBOX = process.env.ACTIVATION_REQUEST_EMAIL || "contact@inayanetwork.com";
export const ACTIVATION_SUBJECT_TAG = "[Inaya activation request]";
const CONTACT_METHODS = ["email", "phone", "whatsapp"];
const COMPANY_SIZES = ["1-5", "6-20", "21-50", "51-200", "200+"];

/** Cleans the request form's contact details. Name and phone are required. */
export function cleanActivationContact(input = {}) {
  const s = (v, max) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
  const contact = {
    name: s(input.name, 120),
    phone: s(input.phone, 40),
    companySize: COMPANY_SIZES.includes(input.companySize) ? input.companySize : null,
    preferredContact: CONTACT_METHODS.includes(input.preferredContact) ? input.preferredContact : "email",
    message: String(input.message ?? "").trim().slice(0, 2000),
  };
  if (!contact.name) return { error: "Please enter your name." };
  if (!/^[+()\d\s-]{6,40}$/.test(contact.phone)) return { error: "Please enter a phone or WhatsApp number." };
  return { contact };
}

function contactLines(contact, actorEmail) {
  if (!contact) return `Requested by: ${actorEmail}`;
  return [
    `Contact: ${contact.name}`,
    `Email: ${actorEmail}`,
    `Phone / WhatsApp: ${contact.phone}`,
    `Preferred contact: ${contact.preferredContact}`,
    contact.companySize ? `Company size: ${contact.companySize} people` : null,
    contact.message ? `Message: ${contact.message}` : null,
  ].filter(Boolean).join("\n");
}

// The only accepted payment methods, for USD and PKR alike (founder decision, 15 Nov 2026).
export const PAYMENT_METHODS = { nayapay: "NayaPay", bank_transfer: "Bank transfer" };

/** Emails the request to the activation inbox (reply goes to the requester) and confirms it to the requester. */
async function notifyActivationRequest({ org, orgId, plan, what, actorEmail, contact, paymentMethod, currency }) {
  const company = org.name && org.name !== "(Company name not set)" ? org.name : `Company ${orgId}`;
  await Promise.all([
    sendEmail({
      to: ACTIVATION_INBOX,
      replyTo: actorEmail,
      subject: `${ACTIVATION_SUBJECT_TAG} ${company}: ${plan.name} (${currency})`,
      text: `${company} asked for ${what}.\n\n${contactLines(contact, actorEmail)}\nPayment method: ${PAYMENT_METHODS[paymentMethod] || paymentMethod}\nCompany id: ${orgId}\n\nContact them, send the payment details, then activate the package at https://www.inayanetwork.com/admin/billing once payment arrives.`,
    }),
    // Welcome + automatic acknowledgement in one email. Replies go to the activation inbox.
    sendEmail({
      to: actorEmail,
      replyTo: ACTIVATION_INBOX,
      subject: "Welcome to Inaya Business OS: we received your request",
      text: [
        `Hi${contact?.name ? ` ${contact.name}` : ""},`,
        "",
        "Welcome to Inaya Business OS, and thank you for choosing us.",
        "",
        `This is an automatic confirmation that we received your request for ${what}, paid by ${PAYMENT_METHODS[paymentMethod] || paymentMethod}.`,
        "",
        "What happens next:",
        `1. Our team will contact you within one working day${contact?.preferredContact && contact.preferredContact !== "email" ? ` by ${contact.preferredContact === "whatsapp" ? "WhatsApp" : "phone"}` : ""} with the ${PAYMENT_METHODS[paymentMethod] || "payment"} details.`,
        "2. Your package is activated as soon as the payment arrives.",
        "3. Once it is active, sign in at https://www.inayanetwork.com/business and your team can start working.",
        "",
        "Getting started: watch the 4-minute demo at https://www.inayanetwork.com/business/demo",
        "",
        "Questions? Just reply to this email and it reaches our team.",
        "",
        "Inaya Network",
        "contact@inayanetwork.com",
      ].join("\n"),
    }),
  ]).catch(() => {});
}

/** Records a USD, EUR or GBP package request (paid by bank transfer, or NayaPay for USD). Same one-package rules as PKR.
 *  EUR / GBP use the fixed price lists in src/lib/regionalPricing.js and save the company's billing region. */
/** The same request pressed again within 10 minutes (a double click, a retry): it stays one request, so its emails go out once. */
export function isRepeatRequest(before, doc) {
  if (!before?.requestedAt || Date.parse(doc.requestedAt) - Date.parse(before.requestedAt) > 10 * 60 * 1000) return false;
  const key = (d) => JSON.stringify([d.planId, d.interval, !!d.pilot, d.extraUsers || 0, Object.entries(d.addOns || {}).sort(), d.currency || "PKR", d.amount ?? d.amountPkr, d.setupFee ?? d.setupFeePkr ?? null, d.paymentMethod, d.contact || null]);
  return key(before) === key(doc);
}

/** Inaya Code add-ons cover a number of developers: people who left no longer count, everyone else who has the key does. */
async function codeSeats(org, addOns) {
  const ids = (org.code?.vault?.members || []).map((m) => m.memberId); if (!ids.length || !(addOns.codeTeam || addOns.codeDevops)) return null;
  const { orgMembers } = await getOrgCollections(); return tooFew(addOns, await orgMembers.countDocuments({ _id: { $in: ids.map(toObjectId) }, orgId: org._id, status: "active" }));
}

export async function requestUsdPlan({ orgId, planId, interval = "month", extraUsers = 0, addOns: addOnsInput = {}, actorEmail, membership, contact = null, paymentMethod = "bank_transfer", currency = "USD", commerce = null }) {
  ({ planId, addOns: addOnsInput } = splitPackage(planId, addOnsInput));
  if (!["USD", "EUR", "GBP"].includes(currency)) return { error: "Unsupported currency.", status: 400 };
  if (!canManageOrg(membership)) return { error: "Only the owner or an admin can choose the company's package.", status: 403 };
  const plan = PLANS[planId];
  if (!plan || plan.noBilling) return { error: `Unknown package "${planId}".`, status: 400 };
  if (!INTERVALS.includes(interval)) return { error: "interval must be 'month' or 'year'.", status: 400 };

  const { orgs, db } = await getOrgCollections();
  const org = await orgs.findOne({ _id: toObjectId(orgId) });
  if (!org) return { error: "Company not found.", status: 404 };
  const sub = await db.collection("org_subscriptions").findOne({ orgId: toObjectId(orgId) });
  const periodEnd = sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).getTime() : 0;
  const active = !!org.plan && ["active", "trialing", "past_due"].includes(sub?.status) && periodEnd > Date.now();
  const extra = Number(extraUsers) || 0;
  const ao = cleanAddOns(addOnsInput, planId); if (ao.error) return { error: ao.error, status: 400 };
  const few = await codeSeats(org, ao.addOns); if (few) return { error: few, status: 400 };
  const blocked = planChangeError({
    currentPlanId: packageIdOf(org.plan, org.addOns), currentExtraUsers: org.extraUsers || 0, active,
    renewalDue: active && periodEnd - Date.now() <= RENEWAL_WINDOW_DAYS * 86400000, planId: packageIdOf(planId, ao.addOns), extraUsers: extra,
    addOnsChanged: org.plan === planId && !sameAddOns(org.addOns, ao.addOns),
  });
  if (blocked) return { error: blocked, status: 409 };

  // NayaPay is a Pakistani wallet: EUR / GBP are paid by bank transfer to Inaya's EUR / GBP receiving account.
  const method = currency !== "USD" ? "bank_transfer" : PAYMENT_METHODS[paymentMethod] ? paymentMethod : "bank_transfer";
  const intl = currency === "USD" ? null : INTL_PRICES[currency];
  const price = intl ? { monthly: intl.plans[planId].monthly, yearly: intl.plans[planId].yearly, setupFee: intl.plans[planId].setupFee, extraUser: intl.extraUserMonthly, earlier: intl.earlierSetupFee }
    : { monthly: plan.priceMonthly, yearly: plan.priceYearly, setupFee: plan.setupFeeUsd || 0, extraUser: EXTRA_USER_MONTHLY_USD, earlier: { starter: 29, other: 49 } };
  const pkg = PACKAGES[packageIdOf(planId, ao.addOns)]; const elite = pkg.id === "elite";
  // Elite is priced as Enterprise plus the Elite part; its setup fee depends on the number of users.
  if (elite) price.setupFee = eliteSetupFee(currency, pkg.maxUsers + extra, intl ? intl.plans.elite.setupFee : pkg.setupFeeUsd);
  // Inaya Commerce is a priced line (founder, 28 Dec 2026): src/lib/priceQuote.js commerceCharge, the calculator's own rule.
  const cm = commerceCharge(pkg.id, currency, interval, commerce);
  const amountUsd = (interval === "year" ? price.yearly + extra * price.extraUser * 10 : price.monthly + extra * price.extraUser) + addOnsPrice(ao.addOns, { currency, interval }) + cm.amount;
  // One-time USD setup fee with a company's first package only, never on upgrades or renewals (founder decision 1 Dec 2026:
  // Starter $99, Professional $299, Business $599, Enterprise $1,499). Companies our outreach emailed before 1 Dec 2026 keep
  // the lowest setup fee quoted then ($29 Starter, $49 other packages, the Asia pilot terms); companies promised free setup pay nothing.
  let setupFeeUsd = 0, setupFeeReason = null;
  if (!org.plan) {
    const { wasEmailedPilotLead } = await import("./moduleGate.js");
    const promised = await setupPromisedTo([actorEmail, org.ownerEmail]);
    const earlier = !promised && !elite && (await wasEmailedPilotLead(db, org._id));
    setupFeeUsd = promised ? 0 : earlier ? (planId === "starter" ? price.earlier.starter : price.earlier.other) : price.setupFee;
    setupFeeReason = promised ? "promised_in_outreach" : earlier ? "earlier_terms" : "standard";
  }
  const now = new Date().toISOString();
  const doc = {
    orgId: toObjectId(orgId), orgName: org.name || null, planId, interval, pilot: false, extraUsers: extra, addOns: ao.addOns,
    commerce: cm.amount ? { ...cm.selection, amount: cm.amount, summary: cm.summary } : null,
    // `amount` / `setupFee` are in `currency`; amountUsd / setupFeeUsd stay for USD requests (existing readers).
    currency, amount: Math.round(amountUsd * 100) / 100, setupFee: setupFeeUsd,
    ...(currency === "USD" ? { amountUsd: Math.round(amountUsd * 100) / 100, setupFeeUsd } : { amountUsd: null, setupFeeUsd: 0 }), setupFeeReason, paymentMethod: method, contact,
    status: "pending", requestedByEmail: actorEmail, requestedAt: now, quoted: false,
  };
  const col = await requests();
  const before = await col.findOneAndUpdate({ orgId: doc.orgId, status: "pending" }, { $set: doc }, { upsert: true, returnDocument: "before" });
  // A EUR / GBP customer keeps that price list from now on (as PKR companies keep theirs), wherever the owner signs in from.
  if (currency !== "USD") await orgs.updateOne({ _id: doc.orgId }, { $set: { billingRegion: currency === "EUR" ? "EU" : "GB" } });

  // No access before payment (founder decision, 15 Nov 2026): a company without a plan stays at the
  // plan-selection screen until the package is activated on /admin/billing.
  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: orgId, actorEmail, action: "PLAN_ACTIVATION_REQUESTED", previousState: org.plan || null, newState: planId, metadata: { interval, currency, amount: doc.amount, paymentMethod: method } }).catch(() => {});

  const users = extra ? `${pkg.maxUsers} users + ${extra} extra` : `up to ${pkg.maxUsers} users`;
  const extras = describeAddOns(ao.addOns);
  const what = `${packageName(planId, ao.addOns)} (${users})${extras ? ` with add-ons: ${extras}` : ""}${cm.amount ? `, with ${cm.summary}` : ""}, ${formatMoney(currency, doc.amount)} per ${interval}${setupFeeUsd ? `, plus a one-time setup fee of ${formatMoney(currency, setupFeeUsd)}` : ""}`;
  if (!isRepeatRequest(before, doc)) await notifyActivationRequest({ org, orgId, plan: { ...plan, name: packageName(planId, ao.addOns) }, what, actorEmail, contact, paymentMethod: method, currency });
  return { request: { planId, interval, extraUsers: extra, addOns: ao.addOns, currency, amount: doc.amount, setupFee: setupFeeUsd, ...(currency === "USD" ? { amountUsd: doc.amount, setupFeeUsd } : {}), paymentMethod: method, status: "pending" } };
}

const INTERVALS = ["month", "year"];
const MAX_MONTHS = 24;
// The same package can be paid again (a renewal) once its period ends within this many days.
const RENEWAL_WINDOW_DAYS = 7;

async function requests() {
  const { db } = await getOrgCollections();
  return db.collection("billing_requests");
}

// Package plus extra users. A year costs 10 months, as for the package itself.
// The pilot offer is for a first yearly payment: package and extra users 30% off. A monthly price never changes.
export const pkAmountFor = (planId, interval, pilot, extraUsers = 0) => {
  const pk = PK_PACKAGES[planId];
  if (interval !== "year") return pk.monthly + extraUsers * PK_EXTRA_USER_MONTHLY;
  const users = extraUsers * PK_EXTRA_USER_MONTHLY * 10;
  return pilot ? pkPilotPrice(pk.yearly) + (users * (100 - PK_PILOT.discountPercent)) / 100 : pk.yearly + users;
};

/** Companies holding a place in the pilot offer: paid, or already sent an invoice at the pilot price. */
async function pilotCompanies(col) {
  const ids = await col.distinct("orgId", { pilot: true, $or: [{ status: "active" }, { status: { $in: ["pending", "activating"] }, "invoices.0": { $exists: true } }] });
  return ids.map(String);
}

/** Is a place left in the pilot offer? The price pages show the offer only while this is true. */
export async function pkPilotOpen() {
  try { return (await pilotCompanies(await requests())).length < PK_PILOT.maxCompanies; } catch { return false; }
}

/** True when one of `emails` shares a domain with an outreach lead that was promised free setup. */
async function setupPromisedTo(emails) {
  const domains = [...new Set(emails.filter(Boolean).map((e) => String(e).toLowerCase().split("@")[1]).filter(Boolean))];
  if (!domains.length) return false;
  const { db } = await getOrgCollections();
  const leads = await db.collection("sales_leads").find({ setupFeeWaived: true }, { projection: { email: 1 } }).toArray();
  return leads.some((l) => domains.includes(String(l.email).toLowerCase().split("@")[1]));
}

/** Records a PKR package request for a company. One pending request per company; a new one replaces it. */
export async function requestPkPlan({ orgId, planId, interval = "month", pilot = false, extraUsers = 0, addOns: addOnsInput = {}, actorEmail, membership, contact = null, paymentMethod = "bank_transfer", commerce = null }) {
  if (planId === "elite") return { error: "Elite is not offered in Pakistan. Choose Enterprise: it includes 25 users and you can add up to 100 more.", status: 400 };
  ({ planId, addOns: addOnsInput } = splitPackage(planId, addOnsInput));
  if (!canManageOrg(membership)) return { error: "Only the owner or an admin can choose the company's package.", status: 403 };
  if (!PK_PACKAGES[planId]) return { error: `Unknown package "${planId}".`, status: 400 };
  if (!INTERVALS.includes(interval)) return { error: "interval must be 'month' or 'year'.", status: 400 };

  const { orgs } = await getOrgCollections();
  const org = await orgs.findOne({ _id: toObjectId(orgId) });
  if (!org) return { error: "Company not found.", status: 404 };

  // One package per company: while it is paid up, only a larger package or more extra users can be requested.
  const { db } = await getOrgCollections();
  const sub = await db.collection("org_subscriptions").findOne({ orgId: toObjectId(orgId) });
  const periodEnd = sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).getTime() : 0;
  const active = !!org.plan && ["active", "trialing", "past_due"].includes(sub?.status) && periodEnd > Date.now();
  const extra = Number(extraUsers);
  const ao = cleanAddOns(addOnsInput, planId); if (ao.error) return { error: ao.error, status: 400 };
  const few = await codeSeats(org, ao.addOns); if (few) return { error: few, status: 400 };
  const blocked = planChangeError({
    currentPlanId: packageIdOf(org.plan, org.addOns), currentExtraUsers: org.extraUsers || 0, active,
    renewalDue: active && periodEnd - Date.now() <= RENEWAL_WINDOW_DAYS * 86400000, planId: packageIdOf(planId, ao.addOns), extraUsers: extra,
    region: "PK", addOnsChanged: org.plan === planId && !sameAddOns(org.addOns, ao.addOns),
  });
  if (blocked) return { error: blocked, status: 409 };

  // Pilot offer: a company's first yearly payment, while places remain. A company that has already paid for a year
  // (at any price) pays the standard price from then on.
  const col = await requests();
  const paidYear = await col.findOne({ orgId: toObjectId(orgId), interval: "year", status: "active" }, { projection: { _id: 1 } });
  const holders = pilot && interval === PK_PILOT.interval && !paidYear ? await pilotCompanies(col) : [];
  const pilotFull = !holders.includes(String(org._id)) && holders.length >= PK_PILOT.maxCompanies;
  const isPilot = !!pilot && interval === PK_PILOT.interval && !paidYear && sub?.billingCycle !== "yearly" && !pilotFull;
  // The one-time setup fee comes with a company's first package only, never on upgrades or renewals. Free in the pilot
  // offer, and for companies our outreach already promised free setup (sales_leads.setupFeeWaived, matched on email domain).
  let setupFeePkr = 0, setupFeeReason = null;
  if (!org.plan) {
    const promised = await setupPromisedTo([actorEmail, org.ownerEmail]);
    setupFeePkr = promised ? 0 : pkSetupFee(planId, { pilot: isPilot });
    setupFeeReason = promised ? "promised_in_outreach" : isPilot ? "first_five" : "standard";
  }
  const now = new Date().toISOString();
  // Add-ons are charged at the standard PKR price, never pilot-discounted (src/lib/addOns.js).
  // The ERP part of Business ERP is part of a package, so the pilot discount counts for it.
  const erpFull = PK_PACKAGES.business_erp.yearly - PK_PACKAGES.business.yearly;
  const erpOff = isPilot && ao.addOns.erp ? erpFull - (pkPilotPrice(PK_PACKAGES.business_erp.yearly) - pkPilotPrice(PK_PACKAGES.business.yearly)) : 0;
  const cm = commerceCharge(packageIdOf(planId, ao.addOns), "PKR", interval, commerce);
  const extras = addOnsPrice(ao.addOns, { currency: "PKR", interval }) + cm.amount;
  const amount = pkAmountFor(planId, interval, isPilot, extra) + extras - erpOff;
  const standardAmount = pkAmountFor(planId, interval, false, extra) + extras; // what the second year costs
  const doc = {
    orgId: toObjectId(orgId), orgName: org.name || null, planId, interval, pilot: isPilot,
    extraUsers: extra, addOns: ao.addOns, commerce: cm.amount ? { ...cm.selection, amount: cm.amount, summary: cm.summary } : null, amountPkr: amount, renewalAmountPkr: isPilot ? standardAmount : null, setupFeePkr, setupFeeReason, status: "pending", requestedByEmail: actorEmail, requestedAt: now, quoted: false,
    currency: "PKR", paymentMethod: PAYMENT_METHODS[paymentMethod] ? paymentMethod : "bank_transfer", contact,
  };
  const before = await col.findOneAndUpdate({ orgId: doc.orgId, status: "pending" }, { $set: doc }, { upsert: true, returnDocument: "before" });

  // A PKR customer from now on. No access before payment: the plan-selection screen stays until activation.
  const setFields = { billingRegion: "PK" };
  await orgs.updateOne({ _id: doc.orgId }, { $set: setFields });

  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: orgId, actorEmail, action: "PK_PLAN_REQUESTED", previousState: org.plan || null, newState: planId, metadata: { interval, amountPkr: amount, pilot: doc.pilot } }).catch(() => {});

  const plan = PLANS[planId];
  const users = extra ? `${plan.maxUsers} users + ${extra} extra` : `up to ${plan.maxUsers} users`;
  const extrasPk = describeAddOns(ao.addOns);
  const what = `${packageName(planId, ao.addOns)} (${users})${extrasPk ? ` with add-ons: ${extrasPk}` : ""}, ${formatPkr(amount)} per ${interval}${doc.pilot ? ` (pilot offer: 30% off the first year, then ${formatPkr(standardAmount)} per year)` : ""}${setupFeePkr ? `, plus a one-time setup fee of ${formatPkr(setupFeePkr)}` : ""}`;
  if (!isRepeatRequest(before, doc)) await notifyActivationRequest({ org, orgId, plan: { ...plan, name: packageName(planId, ao.addOns) }, what, actorEmail, contact, paymentMethod: doc.paymentMethod, currency: "PKR" });

  return { request: { planId, interval, extraUsers: extra, addOns: ao.addOns, amountPkr: amount, setupFeePkr, pilot: doc.pilot, renewalAmountPkr: doc.renewalAmountPkr, pilotFull: !!pilot && pilotFull, status: "pending" } };
}

/** Pending and recent requests for the admin page, newest first. */
export async function listBillingRequests({ limit = 100 } = {}) {
  const inv = await import("./invoicing.js"); // card minimum per request (lazy: invoicing.js imports this file)
  const col = await requests();
  // Only activation requests: license history rows share this collection with a `kind` (src/lib/licensing/service.js).
  const rows = await col.find({ kind: { $exists: false } }).sort({ requestedAt: -1 }).limit(limit).toArray();
  return rows.map((r) => ({
    id: String(r._id), orgId: String(r.orgId), orgName: r.orgName, planId: r.planId, interval: r.interval, pilot: !!r.pilot,
    extraUsers: r.extraUsers || 0, addOns: r.addOns || {}, amountPkr: r.amountPkr, renewalAmountPkr: r.renewalAmountPkr || null, setupFeePkr: r.setupFeePkr || 0, setupFeeUsd: r.setupFeeUsd || 0, setupFeeReason: r.setupFeeReason || null, status: r.status, requestedByEmail: r.requestedByEmail, requestedAt: r.requestedAt,
    activatedAt: r.activatedAt || null, paidUntil: r.paidUntil || null, paymentReference: r.paymentReference || null,
    quoted: !!r.quoted, currency: r.currency || "PKR", amountUsd: r.amountUsd ?? null, amount: r.amount ?? (r.currency === "USD" ? r.amountUsd : r.amountPkr) ?? null, setupFee: r.setupFee ?? null, paymentMethod: r.paymentMethod || "bank_transfer", paymentLink: r.paymentLink || "", contact: r.contact || null,
    invoices: (r.invoices || []).map((i) => ({ number: i.number, issuedAt: i.issuedAt, total: i.total, currency: i.currency, months: i.months })),
    cardMinMonths: (() => { try { return inv.cardMinMonths({ ...r, currency: r.currency || "PKR" }); } catch { return null; } })(),
  }));
}

/** Activates a pending request after payment: sets the company's plan, paid for `months`. */
export async function activatePkRequest({ requestId, months, paymentReference, adminLabel = "admin" }) {
  const m = Number(months);
  if (!Number.isInteger(m) || m < 1 || m > MAX_MONTHS) return { error: `months must be a whole number from 1 to ${MAX_MONTHS}.`, status: 400 };
  const col = await requests();
  const reqDoc = await col.findOne({ _id: toObjectId(requestId) });
  if (!reqDoc) return { error: "Request not found.", status: 404 };
  if (reqDoc.status !== "pending") return { error: `This request is already ${reqDoc.status}.`, status: 409 };
  if (reqDoc.pilot && reqDoc.interval === "year" && m > 12) return { error: "The pilot price is for the first year only. Activate 12 months, then record the next year at the standard price.", status: 400 };
  const method0 = reqDoc.paymentMethod === "nayapay" ? "nayapay" : "bank_transfer";
  const givenRef = String(paymentReference || "").trim().slice(0, 120);
  // A bank or NayaPay reference can only pay for one package. Checked before anything is written, so a mistyped
  // reference leaves no half-done license or stray payment behind.
  if (givenRef) {
    const { ledger } = await (await import("./licensing/service.js")).licenseCollections();
    const dup = await ledger.findOne({ kind: "license_payment", method: method0, reference: givenRef, paymentStatus: { $in: ["pending", "confirmed"] } }, { projection: { orgId: 1 } });
    if (dup) return { error: `Payment reference ${givenRef} has already been recorded${String(dup.orgId) === String(reqDoc.orgId) ? " for this company" : " for another company"}. Check the reference.`, status: 409, code: "DUPLICATE_REFERENCE" };
  }
  // Claim the request so two clicks (or two admins) cannot activate it twice.
  const claimed = await col.findOneAndUpdate({ _id: reqDoc._id, status: "pending" }, { $set: { status: "activating", activatingAt: new Date().toISOString() } });
  if (!claimed) return { error: "This request is already being activated.", status: 409 };
  const release = () => col.updateOne({ _id: reqDoc._id, status: "activating" }, { $set: { status: "pending" }, $unset: { activatingAt: "" } }).catch(() => {});

  // Since 17 Nov 2026 (License Manager SOW) activation goes through the company license: a license is assigned (or,
  // for a company that already has one, renewed) with this payment recorded and confirmed, so every package has one
  // license, one payment history and one audit trail. `months` is the number of months paid.
  const L = await import("./licensing/service.js");
  const { billingDateOf } = await import("./licensing/dates.js");
  const currency = reqDoc.currency || "PKR";
  const cycle = reqDoc.interval === "year" ? "yearly" : "monthly";
  const periods = cycle === "yearly" ? Math.max(1, Math.round(m / 12)) : m;
  const perPeriod = currency === "PKR" ? Number(reqDoc.amountPkr) : Number(reqDoc.amount ?? reqDoc.amountUsd);
  const method = reqDoc.paymentMethod === "nayapay" ? "nayapay" : "bank_transfer";
  const reference = String(paymentReference || "").slice(0, 120) || `activation-request-${reqDoc._id}`;
  const packageLabel = packageName(reqDoc.planId, reqDoc.addOns);
  let license;
  try {
    const existing = await L.getLicense(String(reqDoc.orgId));
    if (!existing || ["cancelled", "expired"].includes(existing.licenseStatus)) {
      await L.assignLicense({ orgId: String(reqDoc.orgId), planId: reqDoc.planId, packageLabel, billingCycle: cycle, currency, amount: perPeriod, startDate: billingDateOf(new Date()), firstPayment: { status: "awaiting" }, note: `From activation request ${reqDoc._id}`, actor: adminLabel });
    } else if (existing.planId !== reqDoc.planId || existing.billingCycle !== cycle || existing.amount !== perPeriod) {
      await L.changeSubscription({ orgId: String(reqDoc.orgId), planId: reqDoc.planId, packageLabel, billingCycle: cycle, amount: perPeriod, applyAt: "now", reason: `Activation request ${reqDoc._id}`, actor: adminLabel });
    }
    const pay = await L.recordPayment({ orgId: String(reqDoc.orgId), amount: perPeriod * periods, currency, method, reference, periods, note: `Activation request ${reqDoc._id}`, actor: adminLabel });
    try {
      ({ license } = await L.confirmPayment({ orgId: String(reqDoc.orgId), paymentId: pay.paymentId, actor: adminLabel }));
    } catch (err) {
      // Do not leave an unconfirmed payment behind: a retry records a fresh one.
      await L.rejectPayment({ orgId: String(reqDoc.orgId), paymentId: pay.paymentId, reason: `Activation failed: ${err.message}`.slice(0, 200), actor: adminLabel }).catch(() => {});
      throw err;
    }
  } catch (err) {
    await release();
    return { error: err.message, status: err.status || 500 };
  }
  // Pilot offer: the second year is charged at the standard price, so that price is set for the next renewal now.
  if (reqDoc.pilot && reqDoc.interval === "year" && reqDoc.renewalAmountPkr > perPeriod) {
    await L.changeSubscription({ orgId: String(reqDoc.orgId), amount: reqDoc.renewalAmountPkr, applyAt: "next_renewal", reason: "Pilot offer was for the first year; standard price from the second year", actor: adminLabel })
      .catch((err) => console.error("pilot renewal price not set:", String(reqDoc.orgId), err.message));
  }
  const now = new Date();
  const paidUntil = new Date(license.paymentDueAt);
  const { orgs } = await getOrgCollections();
  // Only the add-ons sold on the package that was paid for: moving up clears the ones the larger package includes, and Business keeps its
  // own (Power BI, AI Gateway, quality control), which were paid for with this request.
  await orgs.updateOne({ _id: reqDoc.orgId }, { $set: { extraUsers: reqDoc.extraUsers || 0, addOns: Object.fromEntries(Object.entries(reqDoc.addOns || {}).filter(([k]) => addOnForPlan(k, reqDoc.planId))) } });
  await col.updateOne({ _id: reqDoc._id }, { $set: { status: "active", activatedAt: now.toISOString(), paidUntil: paidUntil.toISOString(), paymentReference: String(paymentReference || "").slice(0, 120) || null, activatedBy: adminLabel, licenseId: license.licenseId } });
  await logOrgActivity({ orgId: String(reqDoc.orgId), recordType: "ORGANIZATION", recordId: String(reqDoc.orgId), actorEmail: adminLabel, action: "PK_PLAN_ACTIVATED", previousState: null, newState: reqDoc.planId, metadata: { months: m, paidUntil: paidUntil.toISOString(), licenseId: license.licenseId } }).catch(() => {});

  if (reqDoc.requestedByEmail) {
    await sendEmail({
      to: reqDoc.requestedByEmail,
      subject: "Your Inaya package is active",
      text: `Thank you for your payment. Your ${packageName(reqDoc.planId, reqDoc.addOns)} package is now active, paid until ${paidUntil.toISOString().slice(0, 10)}.\n\nInaya Network`,
    }).catch(() => {});
  }
  return { activated: true, paidUntil: paidUntil.toISOString() };
}

/** Marks a pending request as declined (for example a duplicate or a mistake). */
export async function declinePkRequest({ requestId }) {
  const col = await requests();
  const r = await col.updateOne({ _id: toObjectId(requestId), status: "pending" }, { $set: { status: "declined", declinedAt: new Date().toISOString() } });
  return r.matchedCount ? { declined: true } : { error: "No pending request with that id.", status: 404 };
}

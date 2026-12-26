// src/lib/orgPlans.js
//
// Single source of truth for the Business Workspace's 4 pricing tiers —
// mirrors the saasRoadmap.js convention of one canonical content file that
// both the pricing page and the in-app Billing view render from, so the
// two surfaces can never drift.
//
// Orgs created before this file existed (and any org that simply hasn't
// picked a plan yet) have no `plan` field at all — getOrgPlan() treats
// that as "legacy/unrestricted" rather than defaulting them into Starter's
// limits, so nothing that already worked for an existing org breaks the
// moment this ships. An org only becomes limited once its owner explicitly
// picks a plan (self-serve checkout) or Enterprise is assigned manually.

import { getOrgCollections, toObjectId, generateToken, hashToken, MAGIC_LINK_TTL_MS } from "./orgs.js";
import { sendNoPlanReminderEmail } from "./email.js";

export const PLANS = {
  starter: {
    id: "starter",
    name: "Starter",
    tagline: "For individuals and small teams getting started.",
    color: "green",
    priceMonthly: 7.99,
    priceYearly: 79,
    setupFeeUsd: 99, // one-time USD setup (founder decision 1 Dec 2026)
    maxUsers: 2,
    maxExtraUsers: 3,
    maxStorageGB: 250,
    maxFileSizeMB: 5 * 1024, // 5 GB (chunked uploads, 16 Nov 2026; was 5 MB while every upload passed through a server function)
    features: [
      "2 Users",
      "250 GB Secure Storage",
      "Client-side Encryption",
      "Passkey Authentication",
      "Secure File Sharing",
      "File Version History",
      "Basic AI Assistant",
      "Mobile & Web Access",
      "5 GB Max File Size",
    ],
  },
  professional: {
    id: "professional",
    name: "Professional",
    tagline: "For growing teams and professional businesses.",
    color: "blue",
    popular: true,
    priceMonthly: 39, // 17 Nov 2026 (was 28)
    priceYearly: 390,
    setupFeeUsd: 299,
    maxUsers: 5,
    maxExtraUsers: 10,
    maxStorageGB: 500, // founder decision 25 Dec 2026 (was 1,000)
    maxFileSizeMB: 10 * 1024, // 10 GB
    features: [
      "5 Users",
      "500 GB Secure Storage",
      "Everything in Starter",
      "Finance & Accounting, Inventory and HR",
      "One Industry Edition of Your Choice",
      "Advanced File Sharing",
      "Team Folders",
      "Role-based Permissions",
      "Advanced Activity Logs",
      "AI Document Assistant",
      "10 GB Max File Size",
      "Priority Support",
      "Optional add-ons: Payroll, Appointments, Email Campaigns, WhatsApp (Inaya Connect), Client Portal, Custom Domain, API, Extra Storage",
    ],
  },
  business: {
    id: "business",
    name: "Business",
    tagline: "For organizations managing sensitive data.",
    color: "purple",
    priceMonthly: 199, // 30 Nov 2026 founder decision (was 99; 49.99 before 17 Nov): priced against Odoo / Zoho One, halves the gap to Enterprise
    priceYearly: 1990,
    setupFeeUsd: 599,
    maxUsers: 10,
    maxExtraUsers: 15,
    maxStorageGB: 5000,
    maxFileSizeMB: 25 * 1024, // 25 GB
    features: [
      "10 Users",
      "5 TB Secure Storage",
      "Everything in Professional",
      "Budgets, Fixed Assets & Month-end Close",
      "Supplier Quotes, Service Contracts & Hiring",
      "Report Builder & Forms",
      "All Industry Editions, Switch When You Need To",
      "Advanced Admin Dashboard",
      "Organization-wide Policies",
      "Advanced Audit Logs",
      "Device & Session Management",
      "Secure Client Portals",
      "Custom Domain",
      "Advanced AI Assistant",
      "Payroll: Payslips, Tax & Bank Files",
      "Appointment Booking & Team Calendars",
      "Email Campaigns (50,000 emails/month)",
      "API Access",
      "25 GB Max File Size",
      "Priority Support",
      "Inaya Code: Private Code Storage (20 GB)",
      "Optional add-ons: Inaya Code Team, DevOps or AI, Microsoft Power BI",
    ],
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    tagline: "For enterprises requiring maximum security, control and support.",
    color: "gold",
    contactSalesOnly: true,
    priceMonthly: 799,
    priceYearly: 7990,
    setupFeeUsd: 1499, // data migration and configuration; dedicated onboarding stays included
    maxUsers: 25,
    maxExtraUsers: 20,
    maxStorageGB: 10000,
    maxFileSizeMB: 100 * 1024, // 100 GB
    features: [
      "Up to 25 Users",
      "10 TB Secure Storage",
      "Everything in Business ERP",
      "Advanced Security & Compliance",
      "SSO & Advanced Admin Controls",
      "Advanced Audit & Activity Logs",
      "Custom Retention Policies",
      "Email Campaigns (250,000 emails/month)",
      "API Access & Integrations",
      "Inaya Code DevOps: Reviews, Builds & Deployments",
      "Microsoft Power BI Integration",
      "Dedicated Onboarding",
      "SLA & Priority Support",
      "Enterprise Security Configuration",
      "More than 45 Users? See Elite",
    ],
  },
};

// Card (USD) price of one extra user; Pakistan's PKR price is in pkPricing.js.
import { USD_EXTRA_USER_MONTHLY, ELITE, eliteTiers } from "./regionalPricing.js";
export { USD_EXTRA_USER_MONTHLY as EXTRA_USER_MONTHLY_USD } from "./regionalPricing.js";

export const PLAN_ORDER = ["starter", "professional", "business", "enterprise"];

// What a customer can choose. Business ERP (founder decision 25 Dec 2026) is Business plus the five big ERP screens. Underneath it is
// the Business plan with the `erp` add-on (src/lib/addOns.js), so everything that asks "is this company on Business?" stays right.
export const PACKAGES = {
  ...PLANS,
  business_erp: {
    ...PLANS.business, id: "business_erp", base: "business", name: "Business ERP", color: "cyan",
    tagline: "For companies that make, move or maintain things.",
    priceMonthly: 299, priceYearly: 2990,
    features: [
      "10 Users",
      "5 TB Secure Storage",
      "Everything in Business",
      "Manufacturing: Recipes, Work Orders & Machines",
      "Quality & Safety",
      "Project Control: Budgets, Hours & Billing",
      "Shipping & Stock Planning",
      "Maintenance, Vehicles & Map",
      "Same Optional Add-ons as Business",
    ],
  },
  // Elite (founder decision 26 Dec 2026): 50 users or more. Underneath it is Enterprise with the `elite` add-on, like Business ERP.
  elite: {
    ...PLANS.enterprise, id: "elite", base: "enterprise", name: "Elite", color: "purple", contactSalesOnly: false,
    tagline: "For companies with 50 users or more.",
    priceMonthly: 1299, priceYearly: 12990, setupFeeUsd: 2999,
    maxUsers: ELITE.users, maxExtraUsers: ELITE.maxUsers - ELITE.users,
    tiers: eliteTiers(1299, USD_EXTRA_USER_MONTHLY),
    features: [
      "50 Users Included, Add More Any Time",
      "10 TB Secure Storage, More if You Need It",
      "Everything in Enterprise, Inaya Commerce Included",
      "Free Custom Demo Built Around Your Process",
      "Data Migration & Configuration",
      "Three Walkthroughs: Managers, Staff, Administrators",
      "A Named Support Contact",
      "More than 250 Users? We Test at Your Size First",
    ],
  },
};
export const PACKAGE_ORDER = ["starter", "professional", "business", "business_erp", "enterprise", "elite"];
/** Pure: the package a customer sees for a plan and its add-ons. */
export const packageIdOf = (planId, addOns) => (planId === "business" && addOns?.erp === true ? "business_erp" : planId === "enterprise" && addOns?.elite === true ? "elite" : planId);
/** Pure: "Business ERP" for Business with the ERP part, "Elite" for Enterprise with the Elite part, else the plan's own name. */
export const packageName = (planId, addOns) => PACKAGES[packageIdOf(planId, addOns)]?.name || planId;
/** Pure: a requested package as the plan and add-ons it is stored as. The ERP and Elite parts are only ever chosen by choosing the package. */
export function splitPackage(packageId, addOns) {
  const { erp, elite, ...rest } = addOns && typeof addOns === "object" ? addOns : {};
  if (packageId === "elite") return { planId: "enterprise", addOns: { ...rest, elite: true } };
  return packageId === "business_erp" ? { planId: "business", addOns: { ...rest, erp: true } } : { planId: packageId, addOns: rest };
}

// Any org with no `plan` field is grandfathered unrestricted — see file
// header. `id: null` deliberately doesn't match any real PLANS key.
export const LEGACY_UNLIMITED = {
  id: null,
  name: "Legacy (Unrestricted)",
  tagline: "Grandfathered — no plan selected yet.",
  color: "cyan",
  maxUsers: Infinity,
  maxStorageGB: Infinity,
  maxFileSizeMB: Infinity,
  features: [],
};

// "Continue without plan" — a new org that explicitly declines checkout
// (see /api/orgs/billing/continue-without-plan) rather than a pre-existing
// org that simply predates plan selection. Distinct from LEGACY_UNLIMITED
// on purpose: the user asked for this to carry Starter's real limits, not
// the unrestricted grandfather treatment — an org that actively chose
// "no plan" is a genuinely different case from one that was never asked.
// Same maxUsers/maxStorageGB/maxFileSizeMB as PLANS.starter so every
// existing enforcement call site (invite, upload) needs zero changes;
// price fields are zeroed and the name says so, so Billing UI never
// implies this org is being charged.
export const NO_PLAN_LIMITED = {
  ...PLANS.starter,
  id: "starter",
  name: "Starter (No Billing)",
  tagline: "Limited features, selected without billing — upgrade anytime.",
  priceMonthly: 0,
  priceYearly: 0,
  noBilling: true,
};

// Pakistan has no Elite package, so its Enterprise takes up to 100 extra users instead of 20 (founder decision 26 Dec 2026).
export const PK_ENTERPRISE_MAX_EXTRA_USERS = 100;
/** Pure: how many extra users a package can add in a pricing region. */
export const maxExtraUsersIn = (region, plan) => (region === "PK" && plan.id === "enterprise" ? PK_ENTERPRISE_MAX_EXTRA_USERS : plan.maxExtraUsers || 0);

// Extra users: a company keeps one package and can add users on top of it,
// up to the package's maxExtraUsers; past that it upgrades. maxUsers on the
// returned plan includes them, so every seat check (invite, SSO
// provisioning) enforces the bought total without changes.
export function withExtraUsers(plan, extraUsers) {
  const extra = Math.min(Math.max(0, Math.floor(Number(extraUsers) || 0)), plan.maxExtraUsers || 0);
  if (!extra) return plan;
  return { ...plan, includedUsers: plan.maxUsers, extraUsers: extra, maxUsers: plan.maxUsers + extra };
}

/**
 * Whether a company may buy `planId` with `extraUsers` given what it already
 * has. One package per company: while the current one is paid up it can move
 * to a larger package or add extra users, but not buy the same package again
 * or move down. `renewalDue` lets the same package be paid again near the end
 * of a bank-transfer period. Returns an error message, or null when allowed.
 */
export function planChangeError({ currentPlanId, currentExtraUsers = 0, active, renewalDue = false, planId, extraUsers = 0, addOnsChanged = false, region = null }) {
  const plan = PACKAGES[planId];
  if (!plan) return `Unknown package "${planId}".`;
  if (!Number.isInteger(extraUsers) || extraUsers < 0) return "Extra users must be a whole number, 0 or more.";
  const most = maxExtraUsersIn(region, plan);
  if (extraUsers > most) {
    return `${plan.name} can add up to ${most} extra users (${plan.maxUsers + most} in total). For more, ${planId === "elite" || (region === "PK" && planId === "enterprise") ? "write to contact@inayanetwork.com: we test the system at your size first" : "choose a larger package"}.`;
  }
  if (!active || !PACKAGES[currentPlanId]) return null;
  const from = PACKAGE_ORDER.indexOf(currentPlanId), to = PACKAGE_ORDER.indexOf(planId);
  if (to > from) return null;
  if (to < from) return `Your company is on ${PACKAGES[currentPlanId].name}. To move to a smaller package, contact us at contact@inayanetwork.com.`;
  if (extraUsers > currentExtraUsers || renewalDue || addOnsChanged) return null;
  return `Your company already has the ${plan.name} package. Choose a larger package, or add extra users${planId === "professional" ? " or add-ons" : ""}.`;
}

export function getOrgPlan(org) {
  if (org?.plan) {
    if (packageIdOf(org.plan, org.addOns) === "elite") {
      // A quote from Admin can go above the self-serve limit (eliteQuote.js); planChangeError keeps customers' own requests at that limit.
      const e = { ...withExtraUsers({ ...PACKAGES.elite, maxExtraUsers: ELITE.quoteMaxUsers - ELITE.users }, org.extraUsers), maxExtraUsers: PACKAGES.elite.maxExtraUsers }; const more = Math.min(Math.max(0, Math.floor(Number(org.addOns?.eliteStorageTB) || 0)), 40);
      return { ...e, id: "enterprise", packageId: "elite", ...(more ? { includedStorageGB: e.maxStorageGB, extraStorageTB: more, maxStorageGB: e.maxStorageGB + more * 1000 } : {}) };
    }
    const own = PLANS[org.plan] || PLANS.starter; const more = maxExtraUsersIn(org.billingRegion, own);
    const p = withExtraUsers(more === own.maxExtraUsers ? own : { ...own, maxExtraUsers: more }, org.extraUsers);
    if (packageIdOf(org.plan, org.addOns) === "business_erp") return { ...p, name: PACKAGES.business_erp.name, packageId: "business_erp" };
    // Extra-storage add-on (src/lib/addOns.js): Professional only, up to 4 TB.
    const tb = org.plan === "professional" ? Math.min(Math.max(0, Math.floor(Number(org.addOns?.storageTB) || 0)), 4) : 0;
    return tb ? { ...p, includedStorageGB: p.maxStorageGB, extraStorageTB: tb, maxStorageGB: p.maxStorageGB + tb * 1000 } : p;
  }
  if (org?.noPlanConfirmedAt) return NO_PLAN_LIMITED;
  return LEGACY_UNLIMITED;
}

// One-shot usage lookup reused by the Billing GET route and both
// enforcement points (invite, document upload) so there's a single place
// that defines what "usage" means for an org.
// Healthcare & Legal Expansion follow-on — nudges an org owner stuck at
// the plan-selection gate (requiresPlanSelection still true, no plan, and
// never explicitly continued for free) toward finishing setup. Cron-
// driven (api/cron/no-plan-reminders), same idempotent-via-marker
// discipline as invoice-workflow.js's markOverdueInvoices and
// health-scheduling.js's appointment reminders: sent exactly once per
// org via a findOneAndUpdate that only succeeds if noPlanReminderSentAt
// isn't already set, so a concurrent/repeated cron run can't double-send.
// Waits 24h past creation first so someone still mid-signup isn't
// immediately emailed.
//
// `orgIds` (optional): scopes the scan to exactly these org IDs instead
// of the whole `orgs` collection. The real cron always omits it (a full
// scan is the entire point). This exists ONLY so automated tests can
// call the real function without touching real user data — this
// function sends actual emails to actual people, unlike e.g.
// markOverdueInvoices()'s plain status flip, so "just run it against the
// shared test database and hope only fixture rows match" is not an
// acceptable testing strategy here. A real incident during this
// implementation (an early test run, before this parameter existed,
// matched ~68 real production orgs and stamped them as reminded even
// though RESEND_API_KEY wasn't configured locally to actually send —
// caught and reverted, but exactly the failure mode this guards against).
export async function sendNoPlanReminders({ orgIds } = {}) {
  const { orgs, magicLinks } = await getOrgCollections();
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const query = { requiresPlanSelection: true, plan: null, noPlanConfirmedAt: { $exists: false }, noPlanReminderSentAt: { $exists: false }, createdAt: { $lt: cutoff } };
  if (orgIds) query._id = { $in: orgIds.map((id) => toObjectId(id)) };
  const stuck = await orgs.find(query).toArray();

  let sent = 0;
  for (const org of stuck) {
    const claimed = await orgs.findOneAndUpdate(
      { _id: org._id, noPlanReminderSentAt: { $exists: false } },
      { $set: { noPlanReminderSentAt: new Date().toISOString() } }
    );
    if (!claimed) continue; // already claimed by a concurrent run

    const token = generateToken();
    await magicLinks.insertOne({
      tokenHash: hashToken(token), email: org.ownerEmail, orgId: null, purpose: "login",
      expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString(), usedAt: null, createdAt: new Date().toISOString(),
    });
    const origin = process.env.NEXT_PUBLIC_APP_URL;
    if (!origin) continue; // can't build a working link without a configured origin
    const url = `${origin}/api/orgs/login/consume?token=${token}`; // this route always redirects into /business on success
    await sendNoPlanReminderEmail({ to: org.ownerEmail, orgName: org.name, url });
    sent += 1;
  }
  return { checked: stuck.length, sent };
}

export async function getOrgUsage(orgId) {
  const { orgMembers, orgDocuments } = await getOrgCollections();
  const orgObjectId = toObjectId(orgId);

  const [activeUsers, storageAgg] = await Promise.all([
    orgMembers.countDocuments({ orgId: orgObjectId, status: "active" }),
    orgDocuments
      .aggregate([
        { $match: { orgId: orgObjectId, deletedAt: null } },
        { $group: { _id: null, totalBytes: { $sum: "$sizeBytes" } } },
      ])
      .toArray(),
  ]);

  return {
    activeUsers,
    storageUsedBytes: storageAgg[0]?.totalBytes || 0,
  };
}

const MB = 1048576;
const GB = 1073741824;
/** "5 GB" / "250 MB": the plan's file-size limit in words. */
export function fileSizeLimitLabel(maxFileSizeMB) {
  return maxFileSizeMB >= 1024 ? `${+(maxFileSizeMB / 1024).toFixed(1)} GB` : `${maxFileSizeMB} MB`;
}

/** The one place a document upload is checked against the plan: per-file size, then remaining storage.
 *  Returns null when allowed, or { error, status }. Used before an upload starts and again when it is saved. */
export async function checkUploadAgainstPlan({ org, orgId, sizeBytes }) {
  const plan = getOrgPlan(org);
  const size = Number(sizeBytes);
  if (plan.maxFileSizeMB !== Infinity && size > plan.maxFileSizeMB * MB) {
    return { status: 413, error: `Your ${plan.name} plan allows files up to ${fileSizeLimitLabel(plan.maxFileSizeMB)}. Upgrade to upload larger files.` };
  }
  if (plan.maxStorageGB !== Infinity) {
    const { storageUsedBytes } = await getOrgUsage(orgId);
    if (storageUsedBytes + size > plan.maxStorageGB * GB) {
      return { status: 403, error: `Your ${plan.name} plan's ${plan.maxStorageGB} GB storage limit is full. Upgrade for more space.` };
    }
  }
  return null;
}

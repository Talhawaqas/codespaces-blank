// src/lib/pkPricing.js
//
// Pakistan pricing. Companies in Pakistan see their own PKR packages, paid
// by bank transfer and activated by Inaya once paid; everyone else sees the
// USD plans in src/lib/orgPlans.js, paid by card through Stripe. The two
// price lists are independent. Each PKR package is a plan tier (same id,
// user and storage limits as orgPlans.js), so enforcement is unchanged.
//
// Region comes from Vercel's x-vercel-ip-country header. A company that has
// asked for a PKR package keeps PKR pricing (org.billingRegion = "PK") even
// when its owner signs in from abroad.

import { maxExtraUsersIn, PACKAGES } from "./orgPlans.js";
import { REGIONS, regionOfCountry } from "./regionalPricing.js";

// pilotSetupFee: pilot companies pay a reduced one-time setup fee (setup,
// data import and two training sessions), set to cover the setup work.
export const PK_PACKAGES = {
  starter: { monthly: 8000, yearly: 80000, setupFee: 10000, pilotSetupFee: 7500 },
  professional: { monthly: 20000, yearly: 200000, setupFee: 25000, pilotSetupFee: 12500 },
  business: { monthly: 30000, yearly: 300000, setupFee: 25000, pilotSetupFee: 12500 },
  business_erp: { monthly: 45000, yearly: 450000, setupFee: 25000, pilotSetupFee: 12500 },
  enterprise: { monthly: 60000, yearly: 600000, setupFee: 25000, pilotSetupFee: 12500 },
};
export const PK_EXTRA_USER_MONTHLY = 2500;
// The pilot is open to 10 companies; the first 5 also get setup free.
export const PK_PILOT = { months: 6, discountPercent: 30, maxCompanies: 10, freeSetupCompanies: 5 };

/** The one-time setup fee for a company's first package, given how many pilot companies have already joined. */
export function pkSetupFee(planId, { pilot, pilotsJoined = 0 } = {}) {
  const pk = PK_PACKAGES[planId];
  if (!pilot) return pk.setupFee;
  return pilotsJoined < PK_PILOT.freeSetupCompanies ? 0 : pk.pilotSetupFee;
}

/** "PK" (PKR), "EU" (EUR), "GB" (GBP) or "INTL" (USD): src/lib/regionalPricing.js. An org's saved region wins over the
 *  visitor's IP country. */
export function pricingRegion({ country, orgRegion } = {}) {
  if (REGIONS.includes(orgRegion)) return orgRegion;
  return regionOfCountry(country);
}

/** A pilot price: the standard price less the pilot discount, rounded to the nearest 100 rupees. */
export function pkPilotPrice(monthly) {
  return Math.round((monthly * (100 - PK_PILOT.discountPercent)) / 100 / 100) * 100;
}

/** `rupees` formatted for display: "PKR 20,000". */
export function formatPkr(rupees) {
  return `PKR ${Math.round(rupees).toLocaleString("en-US")}`;
}

/** A plan (as the plans API returns it) re-priced as a PKR package, paid by bank transfer. */
export function toPkPlan(plan) {
  const pk = PK_PACKAGES[plan.id];
  if (!pk) return null; // Elite is not offered in Pakistan (founder decision 26 Dec 2026)
  const maxExtraUsers = maxExtraUsersIn("PK", PACKAGES[plan.id]);
  return {
    ...plan,
    maxExtraUsers, features: plan.features?.map((f) => (/See Elite$/.test(f) ? `Add up to ${maxExtraUsers} Extra Users` : f)),
    currency: "PKR",
    paymentMethod: "bank_transfer",
    contactSalesOnly: false,
    priceMonthly: pk.monthly,
    priceYearly: pk.yearly,
    setupFee: pk.setupFee,
    pilotSetupFee: pk.pilotSetupFee,
    pilotMonthly: pkPilotPrice(pk.monthly),
    pilotMonths: PK_PILOT.months,
    pilotDiscountPercent: PK_PILOT.discountPercent,
    extraUserMonthly: PK_EXTRA_USER_MONTHLY,
  };
}

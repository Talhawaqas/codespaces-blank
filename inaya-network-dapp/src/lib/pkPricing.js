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

export const PK_PACKAGES = {
  starter: { monthly: 8000, yearly: 80000, setupFee: 10000 },
  professional: { monthly: 20000, yearly: 200000, setupFee: 25000 },
  business: { monthly: 30000, yearly: 300000, setupFee: 25000 },
  business_erp: { monthly: 45000, yearly: 450000, setupFee: 25000 },
  enterprise: { monthly: 60000, yearly: 600000, setupFee: 25000 },
};
export const PK_EXTRA_USER_MONTHLY = 2500;
// Pilot offer (founder decision 31 Dec 2026): the first 5 companies that pay yearly get 30% off the first year and free
// setup. Monthly packages, renewals and add-ons are always at the standard price.
export const PK_PILOT = { interval: "year", discountPercent: 30, maxCompanies: 5 };

/** The one-time setup fee for a company's first package: free in the pilot offer. */
export const pkSetupFee = (planId, { pilot } = {}) => (pilot ? 0 : PK_PACKAGES[planId].setupFee);

/** "PK" (PKR), "EU" (EUR), "GB" (GBP) or "INTL" (USD): src/lib/regionalPricing.js. An org's saved region wins over the
 *  visitor's IP country. */
export function pricingRegion({ country, orgRegion } = {}) {
  if (REGIONS.includes(orgRegion)) return orgRegion;
  return regionOfCountry(country);
}

/** A pilot price: the standard price less the pilot discount, rounded to the nearest 100 rupees. */
export function pkPilotPrice(standard) {
  return Math.round((standard * (100 - PK_PILOT.discountPercent)) / 100 / 100) * 100;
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
    pilotYearly: pkPilotPrice(pk.yearly), // first year only; withoutPilot() removes it once the places are taken
    pilotDiscountPercent: PK_PILOT.discountPercent,
    pilotPlaces: PK_PILOT.maxCompanies,
    extraUserMonthly: PK_EXTRA_USER_MONTHLY,
  };
}

/** The same plan with the pilot offer taken off, for when all places are gone. */
export function withoutPilot(plan) {
  const { pilotYearly, pilotDiscountPercent, pilotPlaces, ...rest } = plan;
  return rest;
}

// src/lib/regionalPricing.js -- Europe (EUR) and UK (GBP) price lists, the same way Pakistan has its own PKR list
// (src/lib/pkPricing.js). Founder request 7 Dec 2026: visitors in Europe see EUR prices, visitors in the UK see GBP prices,
// never the USD list. Fixed price lists (not live exchange rates), so a price never changes between the pricing page, the
// request and the invoice. Each package keeps the same plan tier, user and storage limits as src/lib/orgPlans.js, so
// enforcement is unchanged. Packages are requested and invoiced in EUR / GBP, paid by bank transfer to Inaya's EUR / GBP
// receiving accounts (saved on /admin/billing). Prices exclude VAT.
//
// Client-safe: no server imports (the pricing page and cards import the formatter).

/** EU member states, the EEA and the other countries that use the euro. */
export const EUR_COUNTRIES = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "AD", "MC", "SM", "VA", "ME", "XK"];
/** The UK and the Crown Dependencies (which use sterling). */
export const GBP_COUNTRIES = ["GB", "UK", "JE", "GG", "IM"];

export const REGION_CURRENCY = { PK: "PKR", EU: "EUR", GB: "GBP", INTL: "USD" };
export const REGIONS = Object.keys(REGION_CURRENCY);
export const currencyOfRegion = (region) => REGION_CURRENCY[region] || "USD";

/** One extra user a month in USD (founder decision 1 Jan 2027: back to 3; was 9 from 25 Dec 2026). */
export const USD_EXTRA_USER_MONTHLY = 3;

// Monthly / yearly (= 10 x monthly, two months free) / one-time setup, per package. EUR uses the same numbers as USD;
// GBP is set a little lower to sit at natural sterling price points.
export const INTL_PRICES = {
  EUR: {
    plans: {
      starter: { monthly: 7.99, yearly: 79, setupFee: 99 },
      professional: { monthly: 39, yearly: 390, setupFee: 299 },
      business: { monthly: 199, yearly: 1990, setupFee: 599 },
      business_erp: { monthly: 299, yearly: 2990, setupFee: 599 },
      enterprise: { monthly: 799, yearly: 7990, setupFee: 1499 },
      elite: { monthly: 1299, yearly: 12990, setupFee: 2999 },
    },
    extraUserMonthly: 3,
    earlierSetupFee: { starter: 29, other: 49 },
  },
  GBP: {
    plans: {
      starter: { monthly: 6.99, yearly: 69, setupFee: 89 },
      professional: { monthly: 35, yearly: 350, setupFee: 259 },
      business: { monthly: 169, yearly: 1690, setupFee: 519 },
      business_erp: { monthly: 255, yearly: 2550, setupFee: 519 },
      enterprise: { monthly: 699, yearly: 6990, setupFee: 1299 },
      elite: { monthly: 1129, yearly: 11290, setupFee: 2599 },
    },
    extraUserMonthly: 2.5,
    earlierSetupFee: { starter: 25, other: 42 },
  },
};

// Elite (founder decision 26 Dec 2026): 50 users or more. The price is the package plus the normal extra-user price, so a customer can
// work it out alone. Setup rises above 100 users. Above 250 users we test at that size first, so it is agreed with us, not self-serve.
export const ELITE = { users: 50, maxUsers: 250, quoteMaxUsers: 1000, largeSetupFrom: 101, largeSetup: { USD: 4999, EUR: 4999, GBP: 4349 } };
/** Pure: Elite's one-time setup fee for a number of users, given the package's normal setup fee. */
export const eliteSetupFee = (currency, users, normal) => (users >= ELITE.largeSetupFrom ? ELITE.largeSetup[currency] ?? normal : normal);
/** Pure: the examples shown on the Elite card: [{ users, monthly }]. */
export const eliteTiers = (monthly, extraUser) => [50, 100, 250].map((users) => ({ users, monthly: monthly + (users - ELITE.users) * extraUser }));

const SYMBOL = { USD: "$", EUR: "€", GBP: "£" };
/** "€39", "£6.99", "$1,990", "PKR 20,000". */
export function formatMoney(currency, n) {
  const v = Number(n) || 0;
  if (currency === "PKR") return `PKR ${Math.round(v).toLocaleString("en-US")}`;
  const s = v.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
  return `${SYMBOL[currency] || "$"}${s}`;
}

/** The region for a visitor's country: "PK", "EU", "GB" or "INTL". */
export function regionOfCountry(country) {
  const c = String(country || "").toUpperCase();
  if (c === "PK") return "PK";
  if (EUR_COUNTRIES.includes(c)) return "EU";
  if (GBP_COUNTRIES.includes(c)) return "GB";
  return "INTL";
}

/** A USD plan (as the plans API returns it) re-priced for EUR or GBP. Null for an unknown package or currency. */
export function toIntlPlan(plan, currency) {
  const t = INTL_PRICES[currency]; const p = t?.plans[plan.id];
  if (!p) return null;
  return { ...plan, ...(plan.tiers ? { tiers: eliteTiers(p.monthly, t.extraUserMonthly) } : {}), currency, paymentMethod: "bank_transfer", priceMonthly: p.monthly, priceYearly: p.yearly, setupFee: p.setupFee, setupFeeUsd: undefined, extraUserMonthly: t.extraUserMonthly };
}

/** Price of one priced item (an add-on or a Commerce line with usd / pkr / eur / gbp fields) in a currency. */
export const priceIn = (item, currency) => item?.[String(currency || "USD").toLowerCase()] ?? item?.usd;

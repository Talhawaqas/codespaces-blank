// src/lib/countryPages.js -- Inaya Business OS pages by country (/business/countries/<slug>), founder request 24 Dec 2026:
// every package, in the country's own price list, as plain server-rendered text, so search engines and AI assistants can
// read it. Prices are never typed here: they come from the canonical pricing code. Each page shows ONE price list only.
// ERX is described as an open beta without a price (forSale: false keeps it out of the add-ons).
// Tax wording follows the product guides (payroll.md, payroll-tax-providers.md): never "FBR compliant / integrated".
import { PLANS, PACKAGES, PACKAGE_ORDER, maxExtraUsersIn } from "./orgPlans.js";
import { PK_PACKAGES, PK_EXTRA_USER_MONTHLY } from "./pkPricing.js";
import { INTL_PRICES, USD_EXTRA_USER_MONTHLY, REGION_CURRENCY, formatMoney, priceIn } from "./regionalPricing.js";
import { ADD_ONS } from "./addOns.js";
import { COMMERCE_PRICING as CP } from "./commercePricing.js";
import { DESK_CHANNELS, DESK_HOURS_TEXT } from "./supportHours.js";
import { phoneConfig } from "./supportPhone.js";

const SITE = "https://www.inayanetwork.com";
const NO_FILING = "Inaya calculates pay from rules your team reviews and confirms first. It does not file tax returns or pay tax authorities for you.";
const USD_PAY = "Bank transfer or NayaPay, against an emailed invoice in US dollars.";

export const COUNTRY_PAGES = [
  {
    slug: "pakistan", name: "Pakistan", inName: "in Pakistan", region: "PK", lang: "en-PK",
    lead: "One system for shops, offices, restaurants and distributors in Pakistan: sales, stock, accounts, staff, payroll and documents, priced in rupees.",
    payroll: "Payroll calculates income tax on salaries (tax year 2027 slabs), EOBI, provident fund and provincial social security, then prepares payslips and a bank file.",
    tax: "Invoices can show your NTN and sales tax, and the till calculates sales tax. Inaya is not connected to FBR's digital invoicing or POS systems, so a business that must report sales to FBR in real time still needs an FBR-integrated system for that.",
    pay: "Bank transfer or NayaPay, against an emailed invoice in rupees.",
  },
  {
    slug: "united-states", name: "United States", inName: "in the United States", region: "INTL", lang: "en-US", phone: true,
    lead: "One system for shops, offices, restaurants and distributors in the United States: sales, stock, accounts, staff, payroll and documents, priced in US dollars.",
    payroll: "Payroll calculates federal income tax withholding, Social Security, Medicare and FUTA. State and local tax uses the rate you enter for each employee.",
    tax: "You set your own sales tax rates for each location, and Inaya calculates tax on the sale. It does not look up US tax rates or file returns.",
    pay: USD_PAY,
  },
  {
    slug: "united-kingdom", name: "United Kingdom", inName: "in the United Kingdom", region: "GB", lang: "en-GB",
    lead: "One system for shops, offices, restaurants and distributors in the United Kingdom: sales, stock, accounts, staff and documents, priced in pounds.",
    payroll: "Already use Employment Hero Payroll? Connect it with your own API key and Inaya brings in finished pay runs and compares them with your books. This connection is part of Enterprise, or the AI Gateway add-on for Business. Inaya's own payroll has no built-in UK PAYE rules.",
    tax: "Inaya prepares a VAT return draft from your sales, invoices and expenses, and you can export it for your accountant (Enterprise, or the AI Gateway add-on for Business). Filing to HMRC from Inaya is in testing, with live filing planned from March 2027.",
    pay: "Bank transfer in pounds, against an emailed invoice. Prices exclude VAT.",
  },
  {
    slug: "europe", name: "Europe", inName: "in Europe", region: "EU", lang: "en",
    lead: "One system for shops, offices, restaurants and distributors in Europe: sales, stock, accounts, staff and documents, priced in euros.",
    payroll: "Payroll works with the income tax percentage and contributions you enter yourself. It has no built-in rules for individual European countries yet.",
    tax: "You set your own VAT rates. Inaya prepares a VAT return draft you can export for your accountant (Enterprise, or the AI Gateway add-on for Business), and invoices can be exported as a standard UBL file. It does not file VAT returns in Europe.",
    pay: "Bank transfer in euros, against an emailed invoice. Prices exclude VAT.",
    note: "The euro price list covers the European Union, Norway, Iceland, Liechtenstein and the other countries that use the euro.",
  },
  {
    slug: "united-arab-emirates", name: "United Arab Emirates", inName: "in the UAE", region: "INTL", lang: "en-AE",
    lead: "One system for shops, offices, restaurants and distributors in the UAE: sales, stock, accounts, staff, payroll and documents, priced in US dollars.",
    payroll: "Payroll prepares the WPS salary file (SIF), estimates end-of-service gratuity, and calculates the GPSSA pension for UAE and GCC nationals. You send the WPS file through your bank.",
    tax: "You set your own VAT rate. Inaya prepares figures you can export for your accountant. It does not file VAT returns in the UAE.",
    pay: USD_PAY,
  },
  {
    slug: "saudi-arabia", name: "Saudi Arabia", inName: "in Saudi Arabia", region: "INTL", lang: "en-SA",
    lead: "One system for shops, offices, restaurants and distributors in Saudi Arabia: sales, stock, accounts, staff, payroll and documents, priced in US dollars.",
    payroll: "Payroll calculates GOSI contributions and estimates end-of-service awards. It does not submit to GOSI or Mudad.",
    tax: "You set your own VAT rate and can export the figures for your accountant. Inaya is not connected to ZATCA e-invoicing (Fatoora).",
    pay: USD_PAY,
  },
  {
    slug: "qatar", name: "Qatar", inName: "in Qatar", region: "INTL", lang: "en-QA",
    lead: "One system for shops, offices, restaurants and distributors in Qatar: sales, stock, accounts, staff, payroll and documents, priced in US dollars.",
    payroll: "Payroll calculates social insurance for Qatari nationals and estimates end-of-service gratuity for other staff. It does not submit the WPS file.",
    tax: "You choose the tax settings for your sales and can export the figures for your accountant.",
    pay: USD_PAY,
  },
];

export const countryPage = (slug) => COUNTRY_PAGES.find((c) => c.slug === slug) || null;
export const countryPath = (slug) => `/business/countries/${slug}`;

const size = (gb) => (gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`);
const BEST_FOR = {
  starter: "One or two people who need encrypted documents, customers and file sharing",
  professional: "A small team that also needs accounts, stock, HR or an industry edition",
  business: "A company that needs payroll, client portals, appointments and stronger admin controls",
  business_erp: "A company that manufactures, runs projects, ships goods or looks after machines and vehicles",
  elite: "A company with 50 users or more that wants a demo, setup and walkthroughs built around how it works",
  enterprise: "A larger team that needs single sign-on, Inaya Commerce, Power BI and priority help",
};
// In Pakistan accounts, stock and HR already come with Starter, so its first two packages read differently.
const PK_BEST_FOR = {
  starter: "One or two people starting out, with documents, customers and the everyday business modules",
  professional: "A growing team that needs more users and storage, staff permissions and optional add-ons",
};

/** Every package in one region's own price list. */
export function packagesFor(region) {
  const currency = REGION_CURRENCY[region] || "USD";
  const list = region === "PK" ? PK_PACKAGES : INTL_PRICES[currency]?.plans;
  const extra = region === "PK" ? PK_EXTRA_USER_MONTHLY : INTL_PRICES[currency]?.extraUserMonthly ?? USD_EXTRA_USER_MONTHLY;
  return PACKAGE_ORDER.filter((id) => !list || list[id]).map((id) => { // Elite is not offered in Pakistan
    const p = PACKAGES[id]; const x = list ? list[id] : { monthly: p.priceMonthly, yearly: p.priceYearly, setupFee: p.setupFeeUsd };
    return {
      id, name: p.name, currency, monthly: x.monthly, yearly: x.yearly, setupFee: x.setupFee, extraUser: extra,
      users: p.maxUsers, maxUsers: p.maxUsers + maxExtraUsersIn(region, p), storage: size(p.maxStorageGB), maxFile: `${p.maxFileSizeMB / 1024} GB`,
      bestFor: (region === "PK" && PK_BEST_FOR[id]) || BEST_FOR[id],
      money: { monthly: formatMoney(currency, x.monthly), yearly: formatMoney(currency, x.yearly), setupFee: formatMoney(currency, x.setupFee), extraUser: formatMoney(currency, extra) },
    };
  });
}

/** Add-ons that are on sale, in one region's currency. */
export function addOnsFor(region) {
  const currency = REGION_CURRENCY[region] || "USD";
  const own = Object.values(ADD_ONS).filter((a) => a.forSale && !a.asPackage).map((a) => ({ name: a.name, price: formatMoney(currency, priceIn(a, currency)), plans: a.plans.map((p) => PLANS[p].name).join(" and ") }));
  const m = (x) => formatMoney(currency, priceIn(x, currency));
  return [
    { name: "Commerce Starter: 1 branch, 1 till, your own web store and 1 connected store", price: m(CP.starter), plans: PLANS.professional.name },
    { name: "Commerce add-on: 2 branches, 3 tills, your own web store and 2 connected stores", price: m(CP.addon), plans: PLANS.business.name },
    ...own,
  ];
}

export const USES = [
  { title: "Shops and retail", text: "Sell at the till and in your own web store from one stock count. Connect a Shopify or WooCommerce store you already have, and see stock across branches. The till and web store need Inaya Commerce." },
  { title: "Offices and services", text: "Keep customers, quotes, invoices, expenses, leave and staff records together. Documents are encrypted on your own device before they are uploaded." },
  { title: "Restaurants and cafes", text: "Take reservations, manage tables and the waitlist, show orders on a kitchen screen and track ingredients. Guests can order from a QR code on the table." },
  { title: "Distributors and wholesalers", text: "Track stock across locations, transfers, suppliers, purchase orders and deliveries, with approvals before money is committed." },
];

/** Questions people ask, answered from the same facts as the page. */
export function faqsFor(c) {
  const pk = packagesFor(c.region); const [s, p, b, x, e, el] = pk;
  const phone = c.phone ? phoneConfig() : null;
  return [
    { q: `How much does Inaya Business OS cost ${c.inName}?`, a: `${pk.map((x) => `${x.name} is ${x.money.monthly}`).join(", ")} a month. A year costs the same as 10 months. There is also a one-time setup fee, from ${s.money.setupFee} for Starter.` },
    { q: "How many people can use it?", a: `Starter includes ${s.users} users, Professional ${p.users}, Business and Business ERP ${b.users}, and Enterprise ${e.users}. Each extra user costs ${s.money.extraUser} a month, up to ${s.maxUsers}, ${p.maxUsers}, ${b.maxUsers} and ${e.maxUsers} users in total. ${el ? `Elite starts at ${el.users} users and goes up to ${el.maxUsers}; for more, write to us.` : "For more, write to us."}` },
    { q: `Does it handle payroll ${c.inName}?`, a: `${c.payroll} ${NO_FILING} Payroll is included in Business, ${x.name} and Enterprise, and is an add-on for Professional.` },
    { q: "What about sales tax and invoices?", a: c.tax },
    { q: "How do I pay?", a: `${c.pay} Your workspace opens once the payment arrives.` },
    { q: "Do I need a crypto wallet?", a: "No. You sign in with your email or a passkey and pay in ordinary money." },
    { q: "Can I move my data from another system?", a: "Yes. You can import products, customers, suppliers, opening stock, employees and opening balances from a CSV or Excel file, and download your company's data at any time." },
    { q: "What is ERX?", a: "ERX spots a problem such as a stock shortage, suggests the next step and does it once a manager approves. It is in open beta for Professional, Business and Enterprise, and free during the beta." },
    { q: "How do I get help?", a: `By ${DESK_CHANNELS}: ${DESK_HOURS_TEXT}${phone?.enabled ? ` US customers can also call ${phone.display}: ${phone.hoursText}` : ""}` },
  ];
}

/** Structured data: the product with one offer per package, the questions, and the page's place on the site. */
export function countryJsonLd(c) {
  const url = SITE + countryPath(c.slug);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication", "@id": `${url}#app`, name: "Inaya Business OS", url, description: c.lead,
        applicationCategory: "BusinessApplication", operatingSystem: "Web, Windows, macOS, Linux, Android",
        publisher: { "@type": "Organization", name: "Inaya Network", url: SITE },
        offers: packagesFor(c.region).map((p) => ({
          "@type": "Offer", name: `${p.name}, monthly`, price: String(p.monthly), priceCurrency: p.currency, url,
          priceSpecification: { "@type": "UnitPriceSpecification", price: String(p.monthly), priceCurrency: p.currency, unitText: "MONTH" },
        })),
      },
      { "@type": "FAQPage", "@id": `${url}#faq`, mainEntity: faqsFor(c).map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) },
      { "@type": "BreadcrumbList", itemListElement: [["Inaya Business OS", "/business"], ["Countries", "/business/countries"], [c.name, countryPath(c.slug)]].map(([name, p], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + p })) },
    ],
  };
}

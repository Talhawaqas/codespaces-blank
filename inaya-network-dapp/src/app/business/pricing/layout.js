// app/business/pricing/layout.js — overrides the parent /business layout's
// title/description for this specific page (client component page.js
// can't export metadata itself). See app/business/layout.js for why this
// pattern exists.

export const metadata = {
  title: "Business OS Pricing — Inaya Network",
  description: "Compare Inaya Business OS plans from $7.99 to $799 a month — encrypted documents and CRM from $7.99, with finance, HR, inventory and the industry editions from $39 (in Pakistan, all modules from PKR 8,000) — no egress fees.",
  alternates: { canonical: "/business/pricing" },
  openGraph: {
    title: "Inaya Business OS Pricing",
    description: "Plans from $7.99 to $799 a month. Documents and CRM from $7.99; finance, HR, inventory and the industry editions from $39, in one encrypted workspace, billed in USD.",
    url: "https://www.inayanetwork.com/business/pricing",
    siteName: "Inaya Network",
    images: [{ url: "/og-banner.png", width: 1200, height: 630 }],
    type: "website",
  },
};

export default function BusinessPricingLayout({ children }) {
  return children;
}

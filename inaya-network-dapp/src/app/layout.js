import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { ThemeProvider } from "../components/ThemeProvider";
import "./globals.css";

// SEO note: og:image / twitter:image point at /public/og-banner.png,
// which does NOT exist yet — see the SEO handoff guide for how to create
// it (1200x630). This reference is safe to leave in ahead of time: an
// unresolved static-file path in metadata doesn't fail the build (unlike
// the dynamic next/og generator this project tried first, which crashed
// on a @vercel/og bug in this environment and was removed). The moment
// og-banner.png is added to /public, previews start working with no
// further code changes.
export const metadata = {
  title: "Inaya Network — Sovereign Data Infrastructure",
  description: "Ahead of its time. A decentralized ecosystem for sovereign data storage, business infrastructure, security intelligence, and AI — client-side encrypted, sharded, and anchored on BNB Chain Testnet.",
  metadataBase: new URL("https://www.inayanetwork.com"),
  // SEO TODO (only you can fill this in — see the SEO handoff guide):
  // create a Google Search Console property for inayanetwork.com, choose
  // the "HTML tag" verification method, and paste just the content value
  // (not the whole <meta> tag) below:
  // verification: { google: "PASTE_YOUR_VERIFICATION_CODE_HERE" },
  openGraph: {
    title: "Inaya Network — Ahead of Its Time",
    description: "Sovereign storage, business infrastructure, decentralized security, and AI — built on BNB Chain Testnet.",
    // No og:url here: every page without its own openGraph inherits this block, and a fixed
    // homepage URL made shared links to /about, /faq, /docs... all claim to be the homepage.
    siteName: "Inaya Network",
    images: [{ url: "/og-banner.png", width: 1200, height: 630 }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Inaya Network — Ahead of Its Time",
    description: "Sovereign storage, business infrastructure, decentralized security, and AI — built on BNB Chain Testnet.",
    images: ["/og-banner.png"],
  },
};

// Organization + WebSite structured data (JSON-LD) — read by Google to
// understand what Inaya is, who leads it, and how to contact it. Founder
// names/titles and contact emails match what's already published on the
// site's About Us / Contact Us sections — nothing invented here.
const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Inaya Network",
  url: "https://www.inayanetwork.com",
  logo: "https://www.inayanetwork.com/inaya-logo.png",
  description: "A decentralized ecosystem for sovereign data storage, business infrastructure, security intelligence, and AI, built on BNB Chain.",
  founder: [
    { "@type": "Person", name: "Talha Waqas", jobTitle: "Founder & CTO" },
    { "@type": "Person", name: "Yakub Adnan", jobTitle: "Co-Founder & Growth Lead" },
  ],
  employee: [
    { "@type": "Person", name: "Fibha Urooj", jobTitle: "Chief Financial Officer" },
    { "@type": "Person", name: "Umer Farooq Awan", jobTitle: "Finance & Sales Operations Lead" },
  ],
  sameAs: [
    "https://t.me/inayanetwork",
    "https://youtube.com/@inayanetworkofficial",
    "https://github.com/Talhawaqas/custody-sdk",
  ],
  contactPoint: [
    { "@type": "ContactPoint", email: "contact@inayanetwork.com", contactType: "customer support" },
    { "@type": "ContactPoint", email: "investors@inayanetwork.com", contactType: "investor relations" },
  ],
};

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Inaya Network",
  url: "https://www.inayanetwork.com",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col antialiased">
        <ThemeProvider>{children}</ThemeProvider>
        <Analytics />
        <SpeedInsights />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
        />
      </body>
    </html>
  );
}
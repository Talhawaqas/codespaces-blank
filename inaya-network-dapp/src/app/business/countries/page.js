// app/business/countries/page.js -- list of the country pages. It shows no prices: each country page has its own price list.
import { COUNTRY_PAGES, countryPath } from "../../../lib/countryPages.js";
import { currencyOfRegion } from "../../../lib/regionalPricing.js";

const title = "Inaya Business OS by Country: Packages, Payroll and Tax";
const description = "Choose your country to see Inaya Business OS packages in your currency, what payroll covers there and how to pay.";
export const metadata = {
  title, description, alternates: { canonical: "/business/countries" },
  openGraph: { title, description, url: "https://www.inayanetwork.com/business/countries", siteName: "Inaya Network", images: [{ url: "/og-banner.png", width: 1200, height: 630 }], type: "website" },
  twitter: { card: "summary_large_image", title, description, images: ["/og-banner.png"] },
};

export default function CountriesPage() {
  return (
    <div className="min-h-screen bg-[#060913] text-[#e2e8f0] font-sans px-4 py-10 md:px-10">
      <main className="max-w-5xl mx-auto">
        <a href="/business" className="inline-flex items-center min-h-11 text-[#94a3b8] hover:text-white text-sm">← Inaya Business OS</a>
        <h1 className="text-3xl md:text-4xl font-extrabold text-white mt-2">Inaya Business OS in your country</h1>
        <p className="text-[#cbd5e1] mt-4 max-w-3xl">Choose your country to see every package in your currency, what payroll covers there and how to pay.</p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-8">
          {COUNTRY_PAGES.map((c) => (
            <a key={c.slug} href={countryPath(c.slug)} className="block bg-[#090d16]/80 border border-white/10 hover:border-[#00f2fe]/50 rounded-2xl p-5">
              <h2 className="text-white font-bold text-lg">{c.name}</h2>
              <p className="text-[#94a3b8] text-sm mt-1">Prices in {currencyOfRegion(c.region)}</p>
            </a>
          ))}
        </div>
        <p className="text-[#94a3b8] text-sm mt-6">Is your country missing? Inaya Business OS works in other countries too, priced in US dollars. Payroll there uses the tax percentage and contributions you enter.</p>
      </main>
    </div>
  );
}

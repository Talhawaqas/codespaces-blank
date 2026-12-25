// app/business/countries/[country]/page.js -- every package in one country's own price list, as plain server-rendered HTML
// (no loading state), so people, search engines and AI assistants all read the same page. Content: src/lib/countryPages.js.
import { notFound } from "next/navigation";
import { COUNTRY_PAGES, countryPage, countryPath, packagesFor, addOnsFor, faqsFor, countryJsonLd, USES } from "../../../../lib/countryPages.js";
import { currencyOfRegion } from "../../../../lib/regionalPricing.js";

export const dynamicParams = false;
export function generateStaticParams() { return COUNTRY_PAGES.map((c) => ({ country: c.slug })); }

export async function generateMetadata({ params }) {
  const c = countryPage((await params).country);
  if (!c) return {};
  const p = packagesFor(c.region);
  const title = `Business Software ${c.inName}: Inaya Business OS Prices and Packages`;
  const description = `Inaya Business OS ${c.inName}: sales, stock, accounts, HR and documents in one system. Packages from ${p[0].money.monthly} to ${p[3].money.monthly} a month.`;
  return {
    title, description, alternates: { canonical: countryPath(c.slug) },
    openGraph: { title, description, url: `https://www.inayanetwork.com${countryPath(c.slug)}`, siteName: "Inaya Network", images: [{ url: "/og-banner.png", width: 1200, height: 630 }], type: "website" },
    twitter: { card: "summary_large_image", title, description, images: ["/og-banner.png"] },
  };
}

const H2 = ({ children }) => <h2 className="text-2xl font-extrabold text-white mb-4">{children}</h2>;
const card = "bg-[#090d16]/80 border border-white/10 rounded-2xl p-5";

export default async function CountryPage({ params }) {
  const c = countryPage((await params).country);
  if (!c) notFound();
  const packages = packagesFor(c.region);
  const others = COUNTRY_PAGES.filter((x) => x.slug !== c.slug);
  return (
    <div className="min-h-screen bg-[#060913] text-[#e2e8f0] font-sans px-4 py-10 md:px-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(countryJsonLd(c)).replace(/</g, "\\u003c") }} />
      <main className="max-w-5xl mx-auto space-y-14">
        <header>
          <a href="/business" className="inline-flex items-center min-h-11 text-[#94a3b8] hover:text-white text-sm">← Inaya Business OS</a>
          <h1 className="text-3xl md:text-4xl font-extrabold text-white mt-2">Business software {c.inName}: Inaya Business OS</h1>
          <p className="text-[#cbd5e1] text-base leading-relaxed mt-4 max-w-3xl">{c.lead}</p>
          <div className="flex flex-wrap gap-3 mt-6">
            <a href="/business#workspace-signin" className="inline-flex items-center min-h-11 px-5 rounded-xl text-sm font-bold bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black">Create your company</a>
            <a href="/business/demo" className="inline-flex items-center min-h-11 px-5 rounded-xl text-sm font-bold border border-white/20 text-white hover:border-[#00f2fe]/50">Watch the demo</a>
          </div>
        </header>

        <section id="packages">
          <H2>Packages and prices {c.inName}</H2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
            {packages.map((p) => (
              <article key={p.id} className={card}>
                <h3 className="text-white font-bold text-lg">{p.name}</h3>
                <p className="mt-2"><span className="text-2xl font-extrabold text-white">{p.money.monthly}</span> <span className="text-[#94a3b8] text-sm">a month</span></p>
                <p className="text-[#94a3b8] text-sm mt-1">or {p.money.yearly} a year</p>
                <p className="text-[#cbd5e1] text-sm mt-3">{p.bestFor}.</p>
                <ul className="mt-4 space-y-1.5 text-sm text-[#cbd5e1]">
                  <li>{p.users} users included</li>
                  <li>Up to {p.maxUsers} users, {p.money.extraUser} a month for each extra</li>
                  <li>{p.storage} storage, files up to {p.maxFile}</li>
                  <li>{p.money.setupFee} setup, paid once</li>
                </ul>
              </article>
            ))}
          </div>
          <p className="text-[#94a3b8] text-sm mt-4">You pay the price list of the country your company is in, in {currencyOfRegion(c.region)}. {c.note || ""}</p>
        </section>

        <section>
          <H2>What you can use it for</H2>
          <div className="grid sm:grid-cols-2 gap-4">{USES.map((u) => <div key={u.title} className={card}><h3 className="text-white font-bold">{u.title}</h3><p className="text-[#cbd5e1] text-sm leading-relaxed mt-2">{u.text}</p></div>)}</div>
        </section>

        <section>
          <H2>Payroll and tax {c.inName}</H2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className={card}><h3 className="text-white font-bold">Payroll</h3><p className="text-[#cbd5e1] text-sm leading-relaxed mt-2">{c.payroll}</p></div>
            <div className={card}><h3 className="text-white font-bold">Tax and invoices</h3><p className="text-[#cbd5e1] text-sm leading-relaxed mt-2">{c.tax}</p></div>
          </div>
        </section>

        <section id="add-ons">
          <H2>Add-ons</H2>
          <p className="text-[#94a3b8] text-sm mb-4">Add one feature without moving to a bigger package. Prices are per month.</p>
          <div className="overflow-x-auto border border-white/10 rounded-2xl">
            <table className="w-full text-sm text-left">
              <thead className="bg-white/5 text-white"><tr><th scope="col" className="p-3">Add-on</th><th scope="col" className="p-3">For</th><th scope="col" className="p-3 text-right">Price</th></tr></thead>
              <tbody>{addOnsFor(c.region).map((a) => <tr key={a.name} className="border-t border-white/10 text-[#cbd5e1]"><td className="p-3">{a.name}</td><td className="p-3">{a.plans}</td><td className="p-3 text-right whitespace-nowrap text-white">{a.price}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="text-[#94a3b8] text-sm mt-3">Enterprise includes Inaya Commerce, Power BI and the AI Gateway.</p>
        </section>

        <section id="questions">
          <H2>Common questions</H2>
          <div className="space-y-5">{faqsFor(c).map((f) => <div key={f.q}><h3 className="text-white font-bold">{f.q}</h3><p className="text-[#cbd5e1] text-sm leading-relaxed mt-1 max-w-3xl">{f.a}</p></div>)}</div>
        </section>

        <nav aria-label="Other countries" className="border-t border-white/10 pt-6">
          <p className="text-white font-bold text-sm">Other countries</p>
          <div className="flex flex-wrap gap-x-5">{others.map((x) => <a key={x.slug} href={countryPath(x.slug)} className="inline-flex items-center min-h-11 text-sm text-[#00f2fe] hover:underline">{x.name}</a>)}</div>
        </nav>
      </main>
    </div>
  );
}

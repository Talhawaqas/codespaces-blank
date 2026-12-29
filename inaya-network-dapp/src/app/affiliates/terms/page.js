// /affiliates/terms -- the versioned Affiliate Terms (public).
import Link from "next/link";
import { AFFILIATE_TERMS, AFFILIATE_TERMS_VERSION } from "../../../lib/salesPortal/affiliateTerms.js";
export const metadata = { title: "Affiliate Terms | Inaya Network", description: "Terms of the Inaya Affiliate & Partner Program." };
export default function Page() {
  return (
    <main className="min-h-screen bg-white text-slate-800" style={{ colorScheme: "light" }}>
      <div className="max-w-3xl mx-auto px-5 py-10">
        <Link href="/affiliates" className="text-sm text-slate-500 hover:text-slate-800">← Affiliate & Partner Program</Link>
        <h1 className="text-3xl font-semibold mt-4 text-[#0a0e14]">Affiliate Terms</h1>
        <p className="text-sm text-slate-500 mt-1">Version {AFFILIATE_TERMS_VERSION}</p>
        <div className="mt-8 space-y-6">{AFFILIATE_TERMS.map(([h, p]) => <section key={h}><h2 className="font-semibold text-[#0a0e14]">{h}</h2><p className="mt-1.5 text-[15px] leading-relaxed text-slate-700 whitespace-pre-line">{p}</p></section>)}</div>
        <p className="mt-10 text-sm text-slate-500">Questions: <a className="underline" href="mailto:contact@inayanetwork.com">contact@inayanetwork.com</a> · <Link className="underline" href="/privacy">Privacy notice</Link></p>
      </div>
    </main>
  );
}

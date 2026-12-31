"use client";
// Public Affiliate & Partner Program page (/affiliates): what it is, the rules, FAQs and the application form.
// Copy rules (SOW §4): no earnings promises, no suggestion of employment, certification or guaranteed customers.
import { useState } from "react";
import Link from "next/link";
import TurnstileBox, { turnstileEnabled } from "../TurnstileBox";
import { api, NAVY, GOLD, Btn, Input, Select, Text, Field } from "./ui";

const WHO = ["Accounting and bookkeeping firms", "ERP and business consultants", "IT service providers", "POS distributors and resellers", "Ecommerce and digital agencies", "Independent professionals"];
const STEPS = [["Apply", "Tell us who you are and how you'd refer businesses. It's free."], ["Get approved", "We review every application by hand and email you the result."], ["Share your link", "Accept the Affiliate Terms in your portal and get your own link and code. You can also register a business you introduced."], ["Earn", "When a business you referred pays for its first year, you earn 15% (Business and Business ERP) or 20% (Enterprise or Elite) of the subscription it paid, once. If it pays monthly, you earn 10% or 15% of its first 10 monthly payments."]];
const FAQ = [
  ["How much can I earn?", "A one-time 15% of the first annual Business or Business ERP payment and 20% of the first annual Enterprise or Elite payment that Inaya actually collects. At today's published annual prices that is USD 298.50 for Business (USD 1,990 a year), USD 448.50 for Business ERP (USD 2,990 a year), USD 1,598 for Enterprise (USD 7,990 a year) and USD 2,598 for Elite with 50 users (USD 12,990 a year). In Pakistan, Business is PKR 300,000 a year (you earn PKR 45,000), Business ERP is PKR 450,000 a year (you earn PKR 67,500) and Enterprise is PKR 600,000 a year (you earn PKR 120,000); Elite is not offered there. On monthly plans you earn USD 19.90 a month for Business, USD 29.90 for Business ERP, USD 119.85 for Enterprise and USD 194.85 for Elite with 50 users, for up to 10 paid months; in Pakistan, PKR 3,000 a month for Business, PKR 4,500 for Business ERP and PKR 9,000 for Enterprise. Commission is subject to a successful paid subscription: you earn when a referred business pays."],
  ["Do monthly plans count?", "Yes. You earn 10% (Business and Business ERP) or 15% (Enterprise and Elite) of each of a customer's first 10 monthly payments. If the customer later moves to a yearly plan, you earn the yearly commission less the monthly commission you already earned. Renewals, Starter and Professional packages, add-ons and upgrades earn no commission."],
  ["When am I paid?", "Commission is held for 30 days after the customer's payment is confirmed, then paid by the 15th of the following month by bank transfer, after finance review. Balances under USD 50 carry forward."],
  ["How is a referral tracked?", "Through your link (kept for 90 days in a first-party cookie, only to credit your referral), your code typed at signup, or a business you registered in the portal. If several partners claim the same business, or something looks wrong, Inaya reviews it by hand."],
  ["What if the customer gets a refund?", "Commission on a payment refunded within 90 days is reversed, in full or in proportion."],
  ["Can I offer a discount?", "No. Affiliates cannot offer discounts or special prices, and cannot speak or sign for Inaya."],
  ["Is this a job?", "No. Affiliates are independent. There is no salary, quota, fee or recruitment reward."],
  ["Which countries?", "Businesses and affiliates worldwide can take part, subject to approval and to the law: we can't approve or pay where sanctions or local rules prevent it."],
];

export default function AffiliateLanding({ open }) {
  return (
    <main className="min-h-screen bg-white text-slate-800" style={{ colorScheme: "light" }}>
      <header className="border-b border-slate-200"><div className="max-w-6xl mx-auto px-5 h-14 flex items-center justify-between"><Link href="/business" className="flex items-center gap-2 font-semibold" style={{ color: NAVY }}><span className="inline-block w-2 h-6 rounded-sm" style={{ background: GOLD }} />Inaya Network</Link><Link href="/affiliates/portal" className="text-sm text-slate-600 hover:text-slate-900 underline-offset-4 hover:underline">Partner sign in</Link></div></header>
      <section className="max-w-6xl mx-auto px-5 pt-12 pb-10 md:pt-16 grid md:grid-cols-2 gap-10 items-start">
        <div>
          <p className="text-sm font-medium" style={{ color: GOLD }}>Affiliate & Partner Program</p>
          <h1 className="text-3xl md:text-4xl font-semibold mt-2 leading-tight" style={{ color: NAVY }}>Connect. Refer. Earn.</h1>
          <p className="mt-4 text-[17px] text-slate-600 leading-relaxed">Introduce businesses to Inaya Business OS and earn up to 20% of their first annual subscription, or up to 15% of their first 10 monthly payments. Free to join. Every application is reviewed by hand.</p>
          <div className="mt-6 grid grid-cols-2 gap-3 max-w-md">
            <div className="border border-slate-200 rounded-lg p-4"><p className="text-xs text-slate-500">Business and Business ERP, annual</p><p className="text-2xl font-semibold" style={{ color: NAVY }}>15%</p><p className="text-xs text-slate-500">one time</p></div>
            <div className="border border-slate-200 rounded-lg p-4"><p className="text-xs text-slate-500">Enterprise or Elite, annual</p><p className="text-2xl font-semibold" style={{ color: NAVY }}>20%</p><p className="text-xs text-slate-500">one time</p></div>
          </div>
          <p className="mt-3 text-xs text-slate-500 max-w-md">Monthly plans earn 10% or 15% of the first 10 monthly payments. Paid on the amount Inaya actually collects, after a 30-day hold. Commission is subject to a successful paid subscription. See the <Link href="/affiliates/terms" className="underline">Affiliate Terms</Link>.</p>
        </div>
        <ApplyForm open={open} />
      </section>
      <section className="bg-slate-50 border-y border-slate-200"><div className="max-w-6xl mx-auto px-5 py-12">
        <h2 className="text-xl font-semibold" style={{ color: NAVY }}>How it works</h2>
        <ol className="mt-6 grid md:grid-cols-4 gap-4">{STEPS.map(([h, p], i) => <li key={h} className="bg-white border border-slate-200 rounded-lg p-4"><span className="text-xs font-semibold" style={{ color: GOLD }}>Step {i + 1}</span><p className="font-medium mt-1" style={{ color: NAVY }}>{h}</p><p className="text-sm text-slate-600 mt-1">{p}</p></li>)}</ol>
        <h2 className="text-xl font-semibold mt-12" style={{ color: NAVY }}>Who it's for</h2>
        <ul className="mt-4 flex flex-wrap gap-2">{WHO.map((w) => <li key={w} className="text-sm bg-white border border-slate-200 rounded-full px-3 py-1">{w}</li>)}</ul>
      </div></section>
      <section className="max-w-3xl mx-auto px-5 py-12">
        <h2 className="text-xl font-semibold" style={{ color: NAVY }}>Questions</h2>
        <div className="mt-4 divide-y divide-slate-200 border-y border-slate-200">{FAQ.map(([q, a]) => <details key={q} className="py-3 group"><summary className="cursor-pointer font-medium text-slate-800">{q}</summary><p className="mt-2 text-sm text-slate-600 leading-relaxed">{a}</p></details>)}</div>
        <p className="mt-8 text-sm text-slate-500">Questions about the program: <a href="mailto:contact@inayanetwork.com" className="underline">contact@inayanetwork.com</a> · <Link href="/privacy" className="underline">Privacy notice</Link> · <Link href="/affiliates/terms" className="underline">Affiliate Terms</Link></p>
      </section>
    </main>
  );
}

function ApplyForm({ open }) {
  const [f, setF] = useState({ kind: "individual", name: "", businessName: "", email: "", country: "", website: "", experience: "", markets: "", strategy: "", agree18: false });
  const [state, setState] = useState(null); const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  // The human check answer works once, so a new one is asked for after every failed try.
  const [human, setHuman] = useState(""); const [humanReset, setHumanReset] = useState(0);
  async function submit(e) { e.preventDefault(); setState({ busy: true }); try { const r = await api("/api/affiliates/apply", { method: "POST", body: JSON.stringify({ ...f, turnstileToken: human }) }); setState({ done: r.message }); } catch (x) { setState({ error: x.message }); setHumanReset((n) => n + 1); } }
  if (!open) return <div className="border border-slate-200 rounded-xl p-6 bg-slate-50"><p className="font-medium" style={{ color: NAVY }}>Applications open soon</p><p className="text-sm text-slate-600 mt-2">The program is being prepared. Check back shortly, or write to <a className="underline" href="mailto:contact@inayanetwork.com">contact@inayanetwork.com</a>.</p></div>;
  if (state?.done) return <div className="border border-emerald-200 rounded-xl p-6 bg-emerald-50"><p className="font-medium text-emerald-900">Application sent</p><p className="text-sm text-emerald-800 mt-2">{state.done}</p></div>;
  return (
    <form id="apply" onSubmit={submit} className="border border-slate-200 rounded-xl p-5 md:p-6 shadow-sm space-y-3 bg-white">
      <p className="font-semibold" style={{ color: NAVY }}>Apply to join</p>
      <Field label="I am applying as"><Select value={f.kind} onChange={set("kind")} options={[["individual", "An individual"], ["company", "A company"]]} /></Field>
      <div className="grid sm:grid-cols-2 gap-3"><Field label="Your name *"><Input required maxLength={120} value={f.name} onChange={set("name")} autoComplete="name" /></Field><Field label="Work email *"><Input required type="email" maxLength={200} value={f.email} onChange={set("email")} autoComplete="email" /></Field></div>
      {f.kind === "company" && <Field label="Company name *"><Input required maxLength={160} value={f.businessName} onChange={set("businessName")} autoComplete="organization" /></Field>}
      <div className="grid sm:grid-cols-2 gap-3"><Field label="Country *"><Input required maxLength={60} value={f.country} onChange={set("country")} autoComplete="country-name" /></Field><Field label="Website (optional)"><Input maxLength={200} value={f.website} onChange={set("website")} placeholder="yourcompany.com" /></Field></div>
      <Field label="Relevant experience"><Text maxLength={1500} value={f.experience} onChange={set("experience")} placeholder="e.g. 8 years advising retailers on accounting software" /></Field>
      <Field label="Markets you'd refer from"><Input maxLength={300} value={f.markets} onChange={set("markets")} placeholder="e.g. UK restaurants, UAE retail" /></Field>
      <Field label="How will you refer businesses? *"><Text required maxLength={1500} value={f.strategy} onChange={set("strategy")} placeholder="e.g. recommending it to my bookkeeping clients" /></Field>
      <label className="flex items-start gap-2 text-sm text-slate-600"><input type="checkbox" className="mt-1" checked={f.agree18} onChange={set("agree18")} required /><span>I am at least 18, and I agree that Inaya may use these details to review my application and contact me about it, as described in the <Link href="/privacy" className="underline">privacy notice</Link>.</span></label>
      <TurnstileBox onToken={setHuman} resetKey={humanReset} onError={(m) => setState({ error: m })} />
      <Btn type="submit" className="w-full" disabled={state?.busy || (turnstileEnabled() && !human)}>{state?.busy ? "Sending…" : "Send application"}</Btn>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      <p className="text-xs text-slate-500">We don't ask for bank or tax details here. If you're approved, we ask for them securely when a payment is due.</p>
    </form>
  );
}

// app/code/pricing/page.js -- the public price list of Inaya Code on the dApp. The wording was approved on 29 Dec 2026; don't reword it here.
// Every number comes from the same files the orders use (levels.js, plans.js), so this page can't show another price than the one charged.
import { notFound } from "next/navigation";
import { AI_PACK, DEVELOPERS, PACKS } from "../../../lib/code/private/levels.js";
import { packPrice, priceOf, STORAGE_PLANS } from "../../../lib/code/private/plans.js";
import { AI_QUESTIONS } from "../../../lib/code/private/ai.js";

export const metadata = { title: "Inaya Code pricing", description: "Start free with 1 GB, for you or a team of up to 10 people. Pay only when you need more.", alternates: { canonical: "/code/pricing" } };

const usd = (n) => `$${n.toLocaleString("en-US")}`;
const card = "bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-10)] rounded-2xl";
const ABOUT = {
  team: "Control over who opens which project, protected branches, reviews and issues.",
  devops: "Everything in Team, plus builds and tests on your own Linux machines, deployments with approval, secrets and scanning.",
  ai: "The AI sees only the files a person picks, and nothing changes until that person presses Apply.",
};
const STEPS = ["Open Inaya Code and create your space.", "Choose your storage or package and place the order.", "Pay by card on the Payoneer page. We open your order once we have confirmed the payment, usually within one working day (Monday to Saturday)."];

export default function Page() {
  if (process.env.NEXT_PUBLIC_INAYA_CODE_DAPP !== "on") notFound();
  const rows = [{ name: "1 GB", month: "Free", year: "Free", fee: "None" }, ...STORAGE_PLANS.map((p) => ({ name: p.name, month: usd(p.USD), year: usd(priceOf(p, "year").amount), fee: usd(p.fee) }))];
  const atOnce = STORAGE_PLANS.map((p) => ({ name: p.name, ...priceOf(p, "month") })).filter((p) => p.months > 1);
  const packs = [...PACKS.map((p) => ({ ...p, size: `Up to ${DEVELOPERS} developers. Extra developers are ${usd(p.dev)} a month each.` })), { ...AI_PACK, size: `For your whole space, with ${AI_QUESTIONS.toLocaleString("en-US")} questions a month.` }];
  return (
    <main className="min-h-screen bg-[var(--inaya-bg)] text-[var(--inaya-text-primary)] font-sans px-4 py-8 md:px-10">
      <div className="max-w-5xl mx-auto space-y-10">
        <header>
          <nav className="text-sm flex gap-4"><a href="/" className="underline">Inaya Network</a><a href="/code" className="underline">Inaya Code</a></nav>
          <h1 className="text-3xl md:text-5xl font-black tracking-tight mt-5">Inaya Code pricing</h1>
          <p className="md:text-lg mt-3 max-w-2xl leading-relaxed">Start free with 1 GB, for you or a team of up to 10 people. Pay only when you need more. We never charge automatically.</p>
        </header>

        <section aria-labelledby="storage" className="space-y-4">
          <h2 id="storage" className="text-xl md:text-2xl font-bold">Storage</h2>
          <div className={`${card} overflow-hidden`}>
            <table className="w-full text-[13px] sm:text-base tabular-nums">
              <thead><tr className="text-left align-bottom bg-[var(--inaya-accent-soft)]">{["Size", "Monthly", "Yearly (2 months free)", "Yearly maintenance"].map((h) => <th key={h} scope="col" className="px-3 sm:px-5 py-3 font-semibold">{h}</th>)}</tr></thead>
              <tbody>{rows.map((r) => <tr key={r.name} className="border-t border-[var(--inaya-overlay-10)]"><th scope="row" className="px-3 sm:px-5 py-3 text-left font-bold whitespace-nowrap">{r.name}</th><td className="px-3 sm:px-5 py-3">{r.month}</td><td className="px-3 sm:px-5 py-3">{r.year}</td><td className="px-3 sm:px-5 py-3">{r.fee}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="text-sm leading-relaxed text-[var(--inaya-text-muted)]">Yearly maintenance is added to your first order and then once a year.{atOnce.map((p) => ` The ${p.name} monthly plan is paid ${p.months} months at a time (${usd(p.amount)}), because card payments start at $20.`)}</p>
        </section>

        <section aria-labelledby="packages" className="space-y-4">
          <h2 id="packages" className="text-xl md:text-2xl font-bold">Packages</h2>
          <ul className="grid gap-4 md:grid-cols-3">
            {packs.map((p) => (
              <li key={p.id} className={`${card} p-5 md:p-6 flex flex-col gap-3`}>
                <h3 className="font-bold text-lg">{p.name}</h3>
                <p><span className="text-3xl font-black">{usd(p.USD)}</span> a month<span className="block text-sm mt-1">or {usd(packPrice(p, 0, "year").amount)} a year</span></p>
                {(p.id === "ai" ? [p.size, ABOUT.ai] : [ABOUT[p.id], p.size]).map((t) => <p key={t} className="text-sm leading-relaxed">{t}</p>)}
              </li>
            ))}
          </ul>
          <p className="text-sm text-[var(--inaya-text-muted)]">Storage is separate from packages.</p>
        </section>

        <section aria-labelledby="buy" className="space-y-4">
          <h2 id="buy" className="text-xl md:text-2xl font-bold">How to buy</h2>
          <ol className="grid gap-4 md:grid-cols-3">{STEPS.map((s, i) => <li key={s} className={`${card} p-5 flex gap-3 text-sm leading-relaxed`}><span aria-hidden="true" className="shrink-0 grid place-items-center w-8 h-8 rounded-full font-bold bg-[var(--inaya-accent-soft)] text-[var(--inaya-accent)]">{i + 1}</span><span>{s}</span></li>)}</ol>
          <p className="text-sm leading-relaxed">If a paid period ends, nothing is deleted and you can still read your code.</p>
        </section>

        <footer className="space-y-4 pb-6">
          <a href="/code" className="inline-block rounded-lg px-6 py-3 font-bold text-black bg-gradient-to-r from-[#00f2fe] to-violet-400 hover:brightness-110">Open Inaya Code</a>
          <p className="text-sm text-[var(--inaya-text-muted)]">Using Inaya Business OS? <a href="/business/pricing" className="underline">See Business OS packages.</a></p>
        </footer>
      </div>
    </main>
  );
}

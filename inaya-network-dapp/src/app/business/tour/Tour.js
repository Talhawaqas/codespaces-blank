"use client";

// The five steps of the tour. One thing to do on each screen; the next step opens when it is done.
import { useEffect, useRef, useState } from "react";
import { newShop, money, addToCart, cartTotal, takePayment, reorderPick, runningLow, sendInvoice, today } from "../../../lib/demoTour";
import { useTheme } from "../../../components/ThemeProvider";
import { mainButton, plainButton } from "../../../components/business/ui/Simple";

const box = "rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)]";
const muted = "text-[var(--inaya-text-muted)]"; const ink = "text-[var(--inaya-text-primary)]";
const STEPS = [
  { name: "Sell", title: "A customer walks in", todo: "Tap the coffee beans twice, then take the payment.", solves: "No separate till, and no notebook to copy from later." },
  { name: "Stock", title: "The stock changed by itself", todo: "One product is running low. Ask for more.", solves: "You find out before the shelf is empty, not after." },
  { name: "Get paid", title: "A café owes you money", todo: "The invoice is ready. Send it.", solves: "Nobody has to remember who still has to pay." },
  { name: "Profit", title: "Did today make money?", todo: "Here is today, worked out from the sale you just made.", solves: "You see the profit the same day, not at the end of the month." },
  { name: "Ask", title: "Just ask", todo: "Tap a question. The assistant answers from your own records.", solves: "No report to build, and no one to wait for." },
];

export default function Tour({ currency }) {
  const [shop, setShop] = useState(() => newShop(currency)); const [step, setStep] = useState(0); const [asked, setAsked] = useState([]);
  const { preferDefaultTheme } = useTheme(); useEffect(() => { preferDefaultTheme("white"); }, [preferDefaultTheme]); // the same light look as the product, unless the visitor chose a theme
  const heading = useRef(null); const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } heading.current?.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: "smooth" }); }, [step]);
  const m = (n) => money(n, shop.currency); const sale = shop.sales[shop.sales.length - 1]; const day = today(shop); const pick = reorderPick(shop); const low = runningLow(shop);
  const done = [!!sale, !!shop.reorder, shop.invoice.status === "SENT", true, asked.length > 0][step]; const s = STEPS[step]; const last = step === STEPS.length; const total = cartTotal(shop);
  const again = () => { setShop(newShop(currency)); setAsked([]); setStep(0); };

  return (
    <main data-simple="" className="bw min-h-screen bg-[var(--inaya-bg)] px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-2">
          <a href="/business" className="text-[15px] font-semibold text-[var(--inaya-accent)]">Inaya Business OS</a>
          <p className={`text-[15px] ${muted}`}>{shop.name} is a practice shop with made-up numbers. Nothing is saved, and you don't need an account.</p>
          <ol className="flex gap-1.5 pt-1" aria-label="Steps">{STEPS.map((x, i) => (
            <li key={x.name} aria-current={i === step ? "step" : undefined} className="flex-1 min-w-0"><span className={`block h-1.5 rounded-full ${i <= step ? "bg-[var(--inaya-accent)]" : "bg-[var(--inaya-border)]"}`} /><span className={`mt-1 block text-[14px] font-semibold truncate ${i === step ? ink : muted}`}>{x.name}</span></li>))}</ol>
        </header>

        {last ? (
          <section className={`${box} p-6 sm:p-10 space-y-5`}>
            <h1 ref={heading} tabIndex={-1} className={`text-3xl font-bold outline-none ${ink}`}>That was one morning in Inaya</h1>
            <p className={`text-lg ${ink}`}>You made one sale. The stock, the reorder, the money owed and the profit were all in one place, and you typed nothing twice.</p>
            <div className="flex flex-wrap gap-3"><a href="/business" className={`${mainButton} inline-flex items-center`}>Create your company</a><a href="/business/pricing" className={`${plainButton} inline-flex items-center`}>See packages and prices</a><button type="button" onClick={again} className={plainButton}>Start again</button></div>
            <p className={`text-[15px] ${muted}`}>What is included, such as the till, depends on the package you choose.</p>
          </section>
        ) : (
          <section className="space-y-5">
            <div className="space-y-1">
              <h1 ref={heading} tabIndex={-1} className={`text-3xl font-bold outline-none [text-wrap:balance] ${ink}`}>{s.title}</h1>
              <p className={`text-lg ${muted}`}>{step === 1 && !low.length ? `Nothing is low yet, but the ${pick.name.toLowerCase()} will be first. Ask for more.` : s.todo}</p>
            </div>

            {step === 0 && <div className="grid gap-4 sm:grid-cols-[1fr_17rem]">
              <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3 content-start">{shop.products.map((p) => (
                <button key={p.id} type="button" disabled={!!sale} onClick={() => setShop((x) => addToCart(x, p.id))} className={`${box} p-4 text-left min-h-[96px] enabled:hover:border-[var(--inaya-accent)] disabled:opacity-60 ${p.id === "beans" && !sale && !shop.cart.beans ? "!border-[var(--inaya-accent)] ring-2 ring-[var(--inaya-accent)]" : ""}`}>
                  <span className={`block text-base font-semibold ${ink}`}>{p.name}</span><span className={`block text-base font-bold ${ink}`}>{m(p.price)}</span><span className={`block text-[15px] ${muted}`}>{p.stock} in stock</span>
                </button>))}</div>
              <div className={`${box} p-4 flex flex-col gap-3`} aria-live="polite">
                {sale ? <p className={`text-base font-semibold ${ink}`}>✓ Paid {m(sale.total)}. The receipt is ready.</p> : !total ? <p className={`text-base ${muted}`}>The sale is empty.</p> : shop.products.filter((p) => shop.cart[p.id]).map((p) => (
                  <div key={p.id} className={`flex items-center gap-2 text-base ${ink}`}><span className="flex-1 min-w-0">{shop.cart[p.id]} × {p.name}</span><button type="button" aria-label={`One less ${p.name}`} onClick={() => setShop((x) => addToCart(x, p.id, -1))} className={`${plainButton} !px-3`}>−</button></div>))}
                {!sale && <button type="button" disabled={!total} onClick={() => setShop((x) => takePayment(x))} className={`${mainButton} mt-auto`}>Take payment {total ? m(total) : ""}</button>}
              </div>
            </div>}

            {step === 1 && <>
              <ul className={`${box} divide-y divide-[var(--inaya-border)]`}>{shop.products.map((p) => { const line = sale?.lines.find((l) => l.id === p.id); const isLow = low.includes(p); return (
                <li key={p.id} className="flex items-center gap-4 px-5 py-4"><span className={`flex-1 text-base font-semibold ${ink}`}>{p.name}</span>
                  <span className="text-right"><span className={`block text-lg font-bold tabular-nums ${ink}`}>{line ? <><span className={`font-normal ${muted}`}>{line.before} → </span>{line.after}</> : p.stock}</span>{isLow && <span className="block text-[15px] font-semibold text-[var(--inaya-warning,#d97706)]">Running low</span>}</span></li>); })}</ul>
              {shop.reorder ? <p role="status" className={`text-base font-semibold ${ink}`}>✓ A request for more {pick.name.toLowerCase()} is waiting for your approval. Nothing is bought until you say yes.</p>
                : <button type="button" onClick={() => setShop((x) => ({ ...x, reorder: pick.id }))} className={mainButton}>Ask for more {pick.name.toLowerCase()}</button>}
            </>}

            {step === 2 && <>
              <div className={`${box} p-6 space-y-4`}><div className="flex flex-wrap items-baseline gap-2"><p className={`text-lg font-bold ${ink}`}>Invoice {shop.invoice.number}</p><span className={`ml-auto text-[15px] font-semibold ${shop.invoice.status === "SENT" ? "text-[var(--inaya-accent)]" : muted}`}>{shop.invoice.status === "SENT" ? "Sent" : "Not sent yet"}</span></div>
                <p className={`text-base ${muted}`}>To {shop.invoice.customer}, for the monthly coffee order</p><p className={`text-3xl font-bold tabular-nums ${ink}`}>{m(shop.invoice.amount)}</p></div>
              {shop.invoice.status === "SENT" ? <p role="status" className={`text-base font-semibold ${ink}`}>✓ Sent. It now counts as money owed to you, and it shows on your Home page until it is paid.</p> : <button type="button" onClick={() => setShop(sendInvoice)} className={mainButton}>Send the invoice</button>}
            </>}

            {step === 3 && <div className={`${box} p-6`}><dl className="space-y-3">
              {[["Sales today", day.sales], ["What those goods cost you", -day.cost]].map(([k, v]) => <div key={k} className={`flex justify-between gap-4 text-lg ${ink}`}><dt>{k}</dt><dd className="tabular-nums">{v < 0 ? `− ${m(-v)}` : m(v)}</dd></div>)}
              <div className={`flex justify-between gap-4 border-t border-[var(--inaya-border)] pt-3 text-2xl font-bold ${ink}`}><dt>Profit before other costs</dt><dd className="tabular-nums">{m(day.profit)}</dd></div>
              <div className={`flex justify-between gap-4 text-base ${muted}`}><dt>Still owed to you</dt><dd className="tabular-nums">{m(day.owed)}</dd></div></dl></div>}

            {step === 4 && <div className="space-y-3">
              {[["Who owes me money?", `${shop.invoice.customer} owes you ${m(day.owed)} (invoice ${shop.invoice.number}).`], ["What should I reorder?", `${pick.name}: ${pick.stock} left, and you asked to be warned at ${pick.warnAt}. A request is already waiting for your approval.`], ["How was today?", `You sold ${m(day.sales)} and made ${m(day.profit)} before other costs.`]].map(([q, a]) => (
                <div key={q} className={`${box} p-2`}><button type="button" aria-expanded={asked.includes(q)} onClick={() => setAsked((x) => (x.includes(q) ? x : [...x, q]))} className={`w-full min-h-[48px] px-3 text-left text-base font-semibold ${asked.includes(q) ? ink : "text-[var(--inaya-accent)]"}`}>{q}</button>{asked.includes(q) && <p role="status" className={`px-3 pb-3 text-base ${ink}`}>{a}</p>}</div>))}
              <p className={`text-[15px] ${muted}`}>These are example answers from the practice shop.</p>
            </div>}

            <div className="flex flex-wrap items-center gap-4 border-t border-[var(--inaya-border)] pt-5">
              <p className={`flex-1 min-w-[14rem] text-base ${muted}`}>{done ? <><b className={ink}>What this solves:</b> {s.solves}</> : `Step ${step + 1} of ${STEPS.length}`}</p>
              {step > 0 && <button type="button" onClick={() => setStep(step - 1)} className={plainButton}>Back</button>}
              <button type="button" disabled={!done} onClick={() => setStep(step + 1)} className={done ? mainButton : plainButton}>{step === STEPS.length - 1 ? "Finish" : `Next: ${STEPS[step + 1].name}`}</button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

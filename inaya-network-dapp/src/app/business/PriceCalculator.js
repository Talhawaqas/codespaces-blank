"use client";

// src/app/business/PriceCalculator.js -- "Calculate my price" (Pricing calculator SOW, 28 Dec 2026).
// Opens from a package card with that card's package, currency and interval. Every number comes from the server
// (/api/billing/quote, which runs src/lib/priceQuote.js), so the page, the payment step and Admin agree.
// Buy: the selection is priced again and saved under a reference, then the buyer pays the exact amount on our open
// Payoneer page for that currency (no extra parameters are added to the link). Request / assisted: the selection is kept
// and the activation request form opens with it. Opening Payoneer never marks anything paid.

import { useEffect, useRef, useState } from "react";
import { formatMoney } from "../../lib/regionalPricing";

const PACKAGES = [["starter", "Starter"], ["professional", "Professional"], ["business", "Business"], ["business_erp", "Business ERP"], ["enterprise", "Enterprise"], ["elite", "Elite"]];
const BASE = { business_erp: "business", elite: "enterprise" };
const RANK = ["starter", "professional", "business", "enterprise"];
const SWAP = { codeTeam: ["codeDevops", "codeDevopsDevs"], codeDevops: ["codeTeam", "codeTeamDevs"] };
const field = "w-full bg-[#0b1220] border border-white/15 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#00f2fe]";
export const PENDING_PLAN_KEY = "inaya_pending_plan";

/** Remembers the whole selection for the request form after sign-in (read by BusinessClient's pending-plan handling). */
export function rememberSelection(sel, extra = {}) {
  const name = PACKAGES.find(([id]) => id === sel.packageId)?.[1] || sel.packageId;
  try { localStorage.setItem(PENDING_PLAN_KEY, JSON.stringify({ planId: sel.packageId, planName: name, interval: sel.interval === "year" ? "year" : "month", config: { ...sel, ...extra } })); } catch { /* storage blocked */ }
}

export default function PriceCalculator({ plan, includedUsers, onClose, onRequest }) {
  const currency = plan.currency || "USD";
  const [sel, setSel] = useState({ currency, packageId: plan.id, interval: "month", users: includedUsers || plan.maxUsers || 1, addOns: {}, commerce: null });
  const [catalogue, setCatalogue] = useState([]);
  const [res, setRes] = useState(null); const [err, setErr] = useState("");
  const [handoff, setHandoff] = useState(null); const [busy, setBusy] = useState(false);
  const money = (n) => (n == null ? "" : formatMoney(currency, n));
  const dialog = useRef(null);

  useEffect(() => { fetch(`/api/billing/quote?currency=${currency}`).then((r) => r.json()).then((d) => setCatalogue(d.addOns || [])).catch(() => setCatalogue([])); }, [currency]);
  // Every change is priced again; the newest answer wins.
  useEffect(() => {
    let gone = false; const t = setTimeout(() => {
      fetch("/api/billing/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selection: sel }) })
        .then((r) => r.json()).then((d) => { if (!gone) { if (d.error) setErr(d.error); else { setErr(""); setRes(d); } } }).catch(() => !gone && setErr("Could not reach the price list. Check your connection."));
    }, 120);
    return () => { gone = true; clearTimeout(t); };
  }, [sel]);
  useEffect(() => { dialog.current?.focus(); const k = (e) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);

  const set = (patch) => { setHandoff(null); setSel((s) => ({ ...s, ...patch })); };
  const base = BASE[sel.packageId] || sel.packageId;
  const offered = catalogue.filter((a) => (!a.only || a.only === sel.packageId) && a.plans.includes(base));
  const included = catalogue.filter((a) => !a.only && !a.perUnit && !a.plans.includes(base) && RANK.indexOf(base) > RANK.indexOf(a.plans[a.plans.length - 1]));
  const pick = (id, v) => { const next = { ...sel.addOns, [id]: v }; if (v) for (const k of SWAP[id] || []) delete next[k]; if (!v) { delete next[id]; delete next[`${id}Devs`]; } set({ addOns: next }); };
  const q = res?.quote; const isPkr = currency === "PKR";
  // Pilot offer (src/lib/pkPricing.js): 30% off the package and extra users in the first year, no setup fee.
  const pilotFirstYear = isPkr && plan.pilotYearly && sel.interval === "year" && q?.status === "priced" ? Math.round(q.firstPeriod - (q.lines.filter((l) => l.key === "package" || l.key === "extraUsers").reduce((n, l) => n + l.amount, 0) * plan.pilotDiscountPercent) / 100) : null;
  const canOffer = sel.packageId === "starter" && !isPkr;
  const commerceOk = !["starter"].includes(sel.packageId);

  async function go() {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/billing/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selection: sel, save: true }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || "Could not save your selection.");
      if (d.quote.route === "buy" && d.payLink) setHandoff(d);
      else { rememberSelection(d.quote.selection, { quoteRef: d.ref, amount: d.quote.dueToday, reason: d.quote.reason || null }); onRequest?.({ ...d.quote.selection, quoteRef: d.ref, quote: d.quote }); }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-[9999] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="calc-title">
      <div ref={dialog} tabIndex={-1} className="bg-[#090d16] border border-white/10 w-full sm:max-w-3xl max-h-[95vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5 text-[#e2e8f0] focus:outline-none">
        <div className="flex items-start justify-between gap-3">
          <div><h2 id="calc-title" className="text-xl font-extrabold text-white">Calculate my price</h2><p className="text-xs text-[#94a3b8]">Prices in {currency}{currency === "EUR" || currency === "GBP" ? ", excluding VAT" : ""}. The total updates as you choose.</p></div>
          <button onClick={onClose} className="text-[#94a3b8] hover:text-white text-2xl leading-none px-2" aria-label="Close the calculator">×</button>
        </div>

        <div className="grid sm:grid-cols-2 gap-5 mt-4">
          <div className="space-y-4">
            <label className="block text-sm"><span className="text-[#94a3b8]">Package</span>
              <select className={field} value={sel.packageId} onChange={(e) => { const id = e.target.value; set({ packageId: id, interval: sel.interval === "starter_3m" && id !== "starter" ? "month" : sel.interval, users: Math.max(sel.users, id === "elite" ? 50 : 1), commerce: id === "starter" ? null : sel.commerce }); }}>
                {PACKAGES.filter(([id]) => !(isPkr && id === "elite")).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select></label>
            <fieldset><legend className="text-sm text-[#94a3b8] mb-1">Billing</legend>
              <div className="flex flex-wrap gap-2">
                {[["month", "Monthly"], ["year", "Yearly (2 months free)"], ...(canOffer ? [["starter_3m", "3 months by card"]] : [])].map(([v, l]) => (
                  <label key={v} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm ${sel.interval === v ? "border-[#00f2fe] text-white bg-[#00f2fe]/10" : "border-white/15 text-[#cbd5e1]"}`}>
                    <input type="radio" name="interval" value={v} checked={sel.interval === v} onChange={() => set({ interval: v })} className="sr-only" />{l}</label>))}
              </div></fieldset>
            <label className="block text-sm"><span className="text-[#94a3b8]">Number of users</span>
              <input type="number" inputMode="numeric" min={1} max={1000} className={field} value={sel.users} onChange={(e) => set({ users: Math.max(1, Math.min(1000, Number(e.target.value) || 1)) })} aria-describedby="users-help" />
              <span id="users-help" className="text-xs text-[#94a3b8]">{q?.users ? `${q.users.included} included, up to ${q.users.max} on this package.` : ""}</span></label>

            {sel.interval !== "starter_3m" && offered.length > 0 && (
              <fieldset><legend className="text-sm text-[#94a3b8] mb-1">Add-ons (a month)</legend>
                <ul className="space-y-1.5">
                  {offered.map((a) => { const needsOk = !a.needs || sel.addOns[a.needs]; if (!needsOk) return null; return (
                    <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                      {a.perUnit ? (<label className="flex items-center gap-2 flex-1"><input type="number" min={0} max={a.max || 100} value={sel.addOns[a.id] || 0} onChange={(e) => pick(a.id, Math.max(0, Math.min(a.max || 100, Number(e.target.value) || 0)) || 0)} className="w-16 bg-[#0b1220] border border-white/15 rounded px-2 py-1" aria-label={`${a.name}, number of ${a.unit}s`} /><span>{a.name}</span></label>)
                        : (<label className="flex items-center gap-2 flex-1"><input type="checkbox" checked={!!sel.addOns[a.id]} onChange={(e) => pick(a.id, e.target.checked)} /><span>{a.name}</span></label>)}
                      <span className="text-[#94a3b8] whitespace-nowrap">{money(a.monthly)}{a.perUnit ? ` / ${a.unit}` : ""}</span>
                    </li>); })}
                </ul></fieldset>)}
            {sel.interval !== "starter_3m" && commerceOk && (
              <fieldset><legend className="text-sm text-[#94a3b8] mb-1">Inaya Commerce</legend>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!sel.commerce?.on} onChange={(e) => set({ commerce: e.target.checked ? { on: true, extraBranches: 0, extraTills: 0, orderBlocks: 0 } : null })} disabled={base === "enterprise"} />
                  <span>{base === "enterprise" ? "Included in this package" : "Point of sale, web store, Shopify and WooCommerce"}</span></label>
                {sel.commerce?.on && base !== "enterprise" && (<div className="grid grid-cols-3 gap-2 mt-2 text-xs">
                  {[["extraBranches", "Extra branches", 50], ["extraTills", "Extra tills", 100], ["orderBlocks", "+1,000 orders", 3]].map(([k, l, max]) => (
                    <label key={k}>{l}<input type="number" min={0} max={max} className={field} value={sel.commerce[k] || 0} onChange={(e) => set({ commerce: { ...sel.commerce, [k]: Math.max(0, Math.min(max, Number(e.target.value) || 0)) } })} /></label>))}
                </div>)}
              </fieldset>)}
            {included.length > 0 && <p className="text-xs text-[#94a3b8]">Included in this package: {included.map((a) => a.name.split(" (")[0]).join(", ")}.</p>}
          </div>

          <div aria-live="polite">
            <div className="rounded-xl border border-white/10 bg-[#0b1220] p-4">
              <p className="text-white font-bold">{q?.packageName || "…"}</p>
              {q && q.status !== "priced" ? (<p className={`mt-2 text-sm ${q.status === "invalid" ? "text-amber-300" : "text-[#cbd5e1]"}`}>{q.reason}</p>) : q && (<>
                <table className="w-full text-sm mt-2"><tbody>
                  {q.lines.map((l) => (<tr key={l.key}><td className="py-0.5 pr-2 text-[#cbd5e1]">{l.qty > 1 ? `${l.qty} × ` : ""}{l.label}</td><td className="text-right whitespace-nowrap">{money(l.amount)}</td></tr>))}
                  <tr><td className="py-0.5 pr-2 text-[#cbd5e1]">One-time setup</td><td className="text-right whitespace-nowrap">{q.setup ? money(q.setup) : "Included"}</td></tr>
                </tbody></table>
                <div className="border-t border-white/10 mt-3 pt-3 space-y-1">
                  <p className="flex justify-between text-white font-extrabold text-lg"><span>Due at activation</span><span>{money(q.dueToday)}</span></p>
                  <p className="flex justify-between text-sm text-[#cbd5e1]"><span>Recurring subscription</span><span>{money(q.recurring.amount)} / {q.recurring.per}</span></p>
                  {pilotFirstYear != null && <p className="text-sm text-emerald-300">First {plan.pilotPlaces} yearly customers: {money(pilotFirstYear)} for the first year, free setup. Then {money(q.recurring.amount)} / year.</p>}
                  {q.recurring.note && <p className="text-xs text-[#94a3b8]">{q.recurring.note}</p>}
                </div>
                {q.nowIncluded.length > 0 && <p className="text-xs text-emerald-300 mt-2">Now included, no charge: {q.nowIncluded.join(", ")}.</p>}
                {q.unavailable.length > 0 && <p className="text-xs text-amber-300 mt-1">Not on this package: {q.unavailable.join(", ")}.</p>}
                {q.notes.map((n) => <p key={n} className="text-xs text-[#94a3b8] mt-1">{n}</p>)}
              </>)}
            </div>

            {res?.compare && sel.interval !== "starter_3m" && (<details className="mt-3 text-sm"><summary className="cursor-pointer text-[#00f2fe]">Compare packages for this selection</summary>
              <table className="w-full mt-2 text-xs"><thead><tr className="text-[#94a3b8]"><th className="text-left font-normal">Package</th><th className="text-right font-normal">Due at activation</th><th className="text-right font-normal">Then</th></tr></thead><tbody>
                {res.compare.filter((c) => !(isPkr && c.packageId === "elite")).map((c) => (<tr key={c.packageId} className={c.packageId === sel.packageId ? "text-white font-bold" : "text-[#cbd5e1]"}>
                  <td><button className="underline-offset-2 hover:underline" onClick={() => set({ packageId: c.packageId, commerce: c.packageId === "starter" ? null : sel.commerce })}>{c.name}</button></td>
                  <td className="text-right">{c.status === "priced" ? money(c.dueToday) : c.status === "assisted" ? "Ask us" : "Too small"}</td>
                  <td className="text-right">{c.status === "priced" ? `${money(c.recurring.amount)} / ${c.recurring.per}` : ""}</td></tr>))}
              </tbody></table></details>)}

            {err && <p className="text-sm text-red-300 mt-3" role="alert">{err}</p>}
            {handoff ? (
              <div className="mt-4 rounded-xl border border-[#00f2fe]/40 bg-[#00f2fe]/5 p-4 text-sm space-y-2">
                <p className="text-white font-bold">Your reference: {handoff.ref}</p>
                <ol className="list-decimal pl-5 space-y-1 text-[#cbd5e1]">
                  <li>On the Payoneer page, enter exactly <b className="text-white">{money(handoff.quote.dueToday)}</b>.</li>
                  <li>Write <b className="text-white">{handoff.ref}</b> in the description or note. No invoice is needed.</li>
                  <li>Pay with the email you use for Inaya.</li>
                </ol>
                <a href={handoff.payLink} target="_blank" rel="noopener noreferrer" className="block text-center w-full py-2.5 rounded-xl text-sm font-bold bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black">Open Payoneer to pay {money(handoff.quote.dueToday)}</a>
                <p className="text-xs text-[#94a3b8]">Paying does not switch your package on by itself: we check the payment and activate it within one working day.</p>
              </div>
            ) : q && q.status !== "invalid" && (
              <button onClick={go} disabled={busy} className="mt-4 w-full py-3 rounded-xl text-sm font-bold bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-60">
                {busy ? "Saving…" : q.route === "buy" ? `Pay ${money(q.dueToday)} by card or bank` : q.route === "request" ? "Send as an activation request" : "Send to us for a price"}
              </button>)}
            {q && q.route !== "buy" && q.status !== "invalid" && !handoff && <p className="text-xs text-[#94a3b8] mt-2">{isPkr ? "Paid by NayaPay or bank transfer after we confirm." : q.route === "request" ? "We confirm and send payment details. Your selections are kept." : "We keep your selections and reply with a price."}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

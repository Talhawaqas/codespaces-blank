"use client";

// app/admin/billing/page.js
//
// PKR package requests (companies in Pakistan pay by bank transfer). Send the
// invoice, and once the transfer arrives, activate the request here: the
// company's plan switches on for the months paid and they get an email.

import { ELITE, formatMoney } from "../../../lib/regionalPricing.js";
import { useCallback, useEffect, useState } from "react";

const PLAN_NAMES = { starter: "Starter", professional: "Professional", business: "Business", business_erp: "Business ERP", enterprise: "Enterprise", elite: "Elite" };
const pkr = (n) => `PKR ${Math.round(n || 0).toLocaleString("en-US")}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString() : "—");

function RequestRow({ r, onDone }) {
  const [months, setMonths] = useState(r.interval === "year" ? 12 : (r.currency !== "PKR" && r.cardMinMonths > 1 ? r.cardMinMonths : 1));
  const [reference, setReference] = useState("");
  const [payLink, setPayLink] = useState(r.paymentLink || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  async function emailInvoiceNow() {
    if (!window.confirm(`Email an invoice for ${Number(months) || 1} month(s) to ${r.requestedByEmail}?`)) return;
    setBusy(true);
    setErr("");
    setInfo("");
    try {
      const res = await fetch("/api/admin/billing-invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "email", requestId: r.id, months: Number(months) || 1, paymentLink: payLink }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed.");
      setInfo(`Invoice ${data.invoice.number} emailed to ${data.invoice.emailedTo}.`);
      onDone();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function act(action) {
    if (action === "decline" && !window.confirm(`Decline the request from ${r.orgName || r.orgId}?`)) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/billing-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, requestId: r.id, months: Number(months), paymentReference: reference }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed.");
      onDone();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr className="border-t border-white/5 align-top">
      <td className="py-3 pr-3">
        <p className="text-white font-bold">{r.orgName || "(no name)"}</p>
        <p className="text-[#8a96ab] font-mono text-[11px]">{r.orgId}</p>
        <p className="text-[#8a96ab] text-[11px]">{r.requestedByEmail}</p>
      </td>
      <td className="py-3 pr-3">
        <p className="text-white">{PLAN_NAMES[r.planId === "business" && r.addOns?.erp ? "business_erp" : r.planId === "enterprise" && r.addOns?.elite ? "elite" : r.planId] || r.planId}{r.extraUsers ? ` + ${r.extraUsers} extra users` : ""}</p>
        {Object.keys(r.addOns || {}).some((k) => k !== "elite" && k !== "erp") && <p className="text-[#d4a537] text-[11px]">Add-ons: {Object.entries(r.addOns).filter(([k]) => k !== "elite" && k !== "erp").map(([k, v]) => (k === "eliteStorageTB" ? `${v} TB extra storage` : k === "storageTB" ? `${v} TB storage` : k === "powerBi" ? "Power BI" : k === "payroll" ? "Payroll" : k === "codeTeam" ? "Inaya Code Team" : k === "codeDevops" ? "Inaya Code DevOps" : k === "codeAi" ? "Inaya Code AI" : k === "codeTeamDevs" || k === "codeDevopsDevs" ? `${v} extra ${v === 1 ? "developer" : "developers"}` : k)).join(", ")}</p>}
        {r.contact && <p className="text-[#8a96ab] text-[11px]">{r.contact.name} · {r.contact.phone} · prefers {r.contact.preferredContact}{r.contact.companySize ? ` · ${r.contact.companySize} people` : ""}</p>}
        <p className="text-[#8a96ab] text-[11px]">{r.paymentMethod === "nayapay" ? "NayaPay" : "Payoneer / bank transfer"}</p>
        <p className="text-[#8a96ab] text-[11px]">{r.currency === "PKR" ? pkr(r.amountPkr) : formatMoney(r.currency, r.amount ?? r.amountUsd ?? 0)} per {r.interval}{r.pilot ? ` · pilot offer (30% off the first year${r.renewalAmountPkr ? `, then ${pkr(r.renewalAmountPkr)}` : ""})` : ""}{r.quoted ? " · agreed quote" : ""}{r.setupFeePkr ? ` · setup ${pkr(r.setupFeePkr)} once` : (r.setupFee || r.setupFeeUsd) ? ` · setup ${formatMoney(r.currency, r.setupFee || r.setupFeeUsd)} once${r.setupFeeReason === "earlier_terms" ? " (earlier terms from our emails)" : ""}` : r.setupFeeReason === "promised_in_outreach" ? " · setup free (promised in our first emails)" : r.setupFeeReason === "first_five" ? " · setup free (first 5 pilot companies)" : ""}</p>
      </td>
      <td className="py-3 pr-3 text-[#94a3b8] text-[12px]">{when(r.requestedAt)}</td>
      <td className="py-3">
        {r.status === "pending" ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-[11px] text-[#94a3b8]">Months paid
                <input type="number" min="1" max="24" value={months} onChange={(e) => setMonths(e.target.value)} className="ml-1 w-14 bg-black/30 border border-white/10 rounded px-2 py-1 text-white" />
              </label>
              {r.currency !== "PKR" && r.interval !== "year" && r.cardMinMonths > 1 && <span className="text-[11px] text-amber-300">Card needs {r.cardMinMonths}+ months (Payoneer minimum 20)</span>}
              <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank reference (optional)" className="w-44 bg-black/30 border border-white/10 rounded px-2 py-1 text-white text-[12px]" />
            </div>
            {r.currency !== "PKR" && <label className="block text-[11px] text-[#94a3b8]">Payoneer card link for this invoice (optional; Payoneer app: Create a payment link, "Me", the invoice total{(r.amount ?? r.amountUsd ?? 0) < 20 && r.interval !== "year" ? "; under 20 card is not possible" : ""})
              <input value={payLink} onChange={(e) => setPayLink(e.target.value)} placeholder="https://link.payoneer.com/…" className="mt-1 w-full bg-black/30 border border-white/10 rounded px-2 py-1 text-white text-[12px]" />
            </label>}
            <div className="flex flex-wrap gap-2">
              <a href={`/api/admin/billing-invoices?preview=${r.id}&months=${Number(months) || 1}${payLink ? `&link=${encodeURIComponent(payLink)}` : ""}`} target="_blank" rel="noreferrer" className="text-[11px] font-bold uppercase bg-white/5 border border-white/10 text-[#e2e8f0] px-3 py-1.5 rounded">Preview invoice</a>
              <button onClick={emailInvoiceNow} disabled={busy} className="text-[11px] font-bold uppercase bg-[#00f2fe] text-black px-3 py-1.5 rounded disabled:opacity-50">{busy ? "Working…" : r.invoices?.length ? "Email invoice again" : "Email invoice"}</button>
            </div>
            {r.invoices?.length > 0 && (
              <p className="text-[#8a96ab] text-[11px]">Invoiced: {r.invoices.map((i) => `${i.number} (${i.issuedAt.slice(0, 10)})`).join(", ")}</p>
            )}
            <div className="flex gap-2">
              <button onClick={() => act("activate")} disabled={busy} className="text-[11px] font-bold uppercase bg-emerald-500 text-black px-3 py-1.5 rounded disabled:opacity-50">{busy ? "Working…" : "Payment received: activate"}</button>
              <button onClick={() => act("decline")} disabled={busy} className="text-[11px] font-bold uppercase bg-white/5 border border-white/10 text-[#94a3b8] px-3 py-1.5 rounded">Decline</button>
            </div>
            {info && <p className="text-emerald-400 text-[11px]">{info}</p>}
            {err && <p className="text-red-400 text-[11px]">{err}</p>}
          </div>
        ) : (
          <div className="text-[12px]">
            <p className={r.status === "active" ? "text-emerald-400 font-bold" : "text-[#94a3b8]"}>{r.status}</p>
            {r.paidUntil && <p className="text-[#8a96ab]">paid until {r.paidUntil.slice(0, 10)}</p>}
            {r.paymentReference && <p className="text-[#8a96ab]">ref {r.paymentReference}</p>}
          </div>
        )}
      </td>
    </tr>
  );
}

const CHANNEL_FIELDS = {
  issuer: [["name", "Your business name (on the invoice)"], ["address", "Address"], ["email", "Email for questions"], ["phone", "Phone"]],
  bank: [["bankName", "Bank name"], ["accountTitle", "Account title"], ["accountNumber", "Account number"], ["iban", "IBAN"], ["swift", "SWIFT / BIC (for payments from abroad)"], ["branch", "Branch"]],
  nayapay: [["accountName", "NayaPay account name"], ["nayapayId", "NayaPay ID or number"], ["iban", "NayaPay IBAN"]],
};
// Receiving accounts (e.g. Payoneer) printed on USD / EUR / GBP invoices. Empty USD = the bank above.
const INTL_BANK_FIELDS = [["bankName", "Bank name"], ["accountTitle", "Account holder"], ["accountNumber", "Account number"], ["iban", "IBAN"], ["swift", "SWIFT / BIC"], ["routingNumber", "Routing number (USD, ABA)"], ["sortCode", "Sort code (GBP)"], ["bankAddress", "Bank address"]];
// The open-amount links. Invoices don't use them (each has its own link); the "Buy now" buttons on the package
// cards (USD / EUR / GBP) and Inaya Code storage orders (USD) do.
CHANNEL_FIELDS.payoneer = [["link", "Open-amount link in US dollars (https://…payoneer.com/…)"], ["linkEur", "Open-amount link in euros"], ["linkGbp", "Open-amount link in pounds"]];
CHANNEL_FIELDS.bankUsd = INTL_BANK_FIELDS; CHANNEL_FIELDS.bankEur = INTL_BANK_FIELDS; CHANNEL_FIELDS.bankGbp = INTL_BANK_FIELDS;

function PaymentDetails() {
  const [channels, setChannels] = useState(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    fetch("/api/admin/billing-invoices").then((r) => r.json()).then((d) => { if (d.channels) { setChannels(d.channels); if (!d.channels.updatedAt) setOpen(true); } }).catch(() => {});
  }, []);

  if (!channels) return null;
  const set = (group, key) => (e) => setChannels((c) => ({ ...c, [group]: { ...c[group], [key]: e.target.value } }));

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setMsg("");
    try {
      const res = await fetch("/api/admin/billing-invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "saveChannels", channels }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save.");
      setChannels(d.channels);
      setMsg("Saved. New invoices and storage orders use these details.");
    } catch (err) {
      setMsg(err.message);
    } finally {
      setSaving(false);
    }
  }

  const input = "w-full bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[12px]";
  return (
    <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 mb-6">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
        <span className="text-white text-sm font-bold">Payment details for invoices</span>
        <span className="text-[#94a3b8] text-[11px]">{channels.updatedAt ? `saved ${channels.updatedAt.slice(0, 10)}` : "not set yet"} · {open ? "hide" : "edit"}</span>
      </button>
      {open && (
        <form onSubmit={save} className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
          {[["payoneer", "Payoneer \"Buy now\" links (package cards and Inaya Code storage orders)"], ["issuer", "On every invoice"], ["bankUsd", "Payoneer account (shown to every customer and on every invoice)"], ["nayapay", "NayaPay"], ["bank", "Local bank (only used while no Payoneer account is saved)"], ["bankEur", "Separate EUR account (optional)"], ["bankGbp", "Separate GBP account (optional)"]].map(([group, title]) => (
            <div key={group} className="space-y-2">
              <p className="text-[#00f2fe] text-[11px] font-bold uppercase tracking-wide">{title}</p>
              {CHANNEL_FIELDS[group].map(([key, label]) => (
                <label key={key} className="block text-[11px] text-[#94a3b8]">{label}
                  <input value={channels[group]?.[key] || ""} onChange={set(group, key)} className={input} />
                </label>
              ))}
            </div>
          ))}
          <label className="md:col-span-3 block text-[11px] text-[#94a3b8]">Note printed under the payment details (optional)
            <input value={channels.note} onChange={(e) => setChannels((c) => ({ ...c, note: e.target.value }))} className={input} />
          </label>
          <div className="md:col-span-3 flex items-center gap-3">
            <button disabled={saving} className="text-[11px] font-bold uppercase bg-[#00f2fe] text-black px-4 py-2 rounded disabled:opacity-50">{saving ? "Saving…" : "Save payment details"}</button>
            {msg && <span className="text-[11px] text-[#94a3b8]">{msg}</span>}
            <span className="text-[11px] text-[#94a3b8] ml-auto">Preview sample invoice (saved details):</span>
            {["USD", "EUR", "GBP", "PKR"].map((c) => <a key={c} href={`/api/admin/billing-invoices?sample=${c}`} target="_blank" rel="noreferrer" className="text-[11px] font-bold uppercase bg-white/5 border border-white/10 text-[#e2e8f0] px-3 py-1.5 rounded">{c}</a>)}
          </div>
        </form>
      )}
    </div>
  );
}

/** Sets up and tests the two storage spaces of Inaya Code with a throwaway file. The website also does this by itself every week. */
function CodeStorage() {
  const [days, setDays] = useState([]);
  const [results, setResults] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { fetch("/api/admin/code-storage").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.results?.length) setResults(d.results); setDays(d?.days || []); }).catch(() => {}); }, []);
  async function run() { setBusy(true); setError(""); setResults(null); try { const r = await fetch("/api/admin/code-storage", { method: "POST" }); const d = await r.json(); if (!r.ok) throw new Error(d.error || "Failed."); setResults(d.results); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  return (
    <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 mb-6">
      <div className="flex flex-wrap items-center gap-3 justify-between"><p className="text-white text-sm font-bold">Inaya Code storage spaces</p><button disabled={busy} onClick={run} className="px-3 py-2 min-h-[40px] rounded border border-white/10 text-white text-[12px] disabled:opacity-50">{busy ? "Testing..." : "Set up and test"}</button></div>
      {error && <p className="text-rose-300 text-xs mt-2" role="alert">{error}</p>}
      {results?.map((x) => <div key={x.kind} className="mt-3 text-[12px]" role="status"><p className="text-white font-bold">{x.kind === "dapp" ? "dApp (IPFS)" : "Business (private)"}: {x.ok ? "ready" : "not ready"}{x.at ? `, tested ${new Date(x.at).toLocaleString()}` : ""}</p><ul className="text-[#94a3b8]">{x.steps.map((s) => <li key={s.name}>{s.ok ? "✓" : "✗"} {s.name}{s.note ? `. ${s.note}` : ""}</li>)}</ul></div>)}
      {days.length > 0 && <details className="mt-3 text-[12px] text-[#94a3b8]"><summary className="cursor-pointer text-white font-bold">Inaya Code health, last {days.length} days: {days.some((d) => d.bad) ? `${days.reduce((n, d) => n + d.bad, 0)} requests failed on our side` : "nothing failed on our side"}</summary><p className="mt-1">Counts only. They never say which company, person or project.</p><ul>{days.map((d) => <li key={d.day}>{d.day}: {d.ok} worked, {d.no} refused{d.codes.length ? ` (${d.codes.map(([c, n]) => `${c} ${n}`).join(", ")})` : ""}, {d.bad} failed{d.failing.length ? ` (${d.failing.join(", ")})` : ""}{d.slow ? `, ${d.slow} took over 10 seconds` : ""}</li>)}</ul></details>}
    </div>
  );
}

/** Inaya Code storage and packages, ordered by companies and on the dApp. Hidden until there is an order. */
function CodeOrders() {
  const [orders, setOrders] = useState([]); const [refs, setRefs] = useState({}); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const load = useCallback(async () => { try { const r = await fetch("/api/admin/code-orders"); if (r.ok) setOrders((await r.json()).orders); } catch { /* the next refresh shows them */ } }, []);
  useEffect(() => { load(); }, [load]);
  async function close(o, paid) {
    if (!window.confirm(paid ? `Is $${o.amount} for ${o.number} in Payoneer? This opens the ${o.pack ? "package" : "storage"}.` : `Cancel order ${o.number}?`)) return;
    setBusy(o.number); setMsg("");
    try { const r = await fetch("/api/admin/code-orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ number: o.number, paid, reference: refs[o.number] || "" }) }); const d = await r.json(); if (!r.ok) throw new Error(d.error || "Failed."); setMsg(paid ? `${o.number} (${d.planName}) is open until ${d.paidUntil.slice(0, 10)}.` : `${o.number} was cancelled.`); await load(); } catch (e) { setMsg(e.message); } finally { setBusy(""); }
  }
  if (!orders.length) return null;
  return (
    <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 mb-6">
      <p className="text-white text-sm font-bold">Inaya Code orders: {orders.filter((o) => o.status === "waiting").length} waiting for payment</p>
      {msg && <p className="text-[#94a3b8] text-xs mt-2" role="status">{msg}</p>}
      <ul className="divide-y divide-white/5 mt-2">{orders.map((o) => (
        <li key={o.number} className="py-3 flex flex-wrap items-center gap-3 justify-between text-[12px]">
          <div className="min-w-0"><p className="text-white font-bold">{o.number}: {o.planName}, {o.interval === "year" ? "1 year" : `${o.months} month${o.months > 1 ? "s" : ""}`}, ${o.amount}{o.fee ? ` (with $${o.fee} yearly maintenance)` : ""}</p><p className="text-[#94a3b8] break-all">{o.by} ({o.buyer}, {o.kind === "dapp" ? "dApp" : "Business OS"}), ordered {when(o.at)}{o.status === "paid" ? `, paid ${when(o.paidAt)}${o.reference ? ` (${o.reference})` : ""}` : o.status === "cancelled" ? ", cancelled" : ""}</p></div>
          {o.status === "waiting" && <div className="flex flex-wrap gap-2"><input aria-label={`Payoneer reference for ${o.number}`} placeholder="Payoneer reference (optional)" value={refs[o.number] || ""} onChange={(e) => setRefs({ ...refs, [o.number]: e.target.value })} className="bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white" /><button disabled={!!busy} onClick={() => close(o, true)} className="font-bold uppercase text-[11px] bg-[#00f2fe] text-black px-3 py-1.5 rounded disabled:opacity-50">Payment received</button><button disabled={!!busy} onClick={() => close(o, false)} className="text-[11px] underline text-[#94a3b8]">Cancel</button></div>}
        </li>))}</ul>
    </div>
  );
}

/** Quotes saved by the pricing calculator (src/lib/priceQuotes.js): what a buyer chose and the exact amount, to match a
 *  Payoneer payment by its IQ- reference. Read only: a package is still switched on from the request list or Elite above. */
function PriceQuotes() {
  const [quotes, setQuotes] = useState(null); const [q, setQ] = useState("");
  useEffect(() => { fetch("/api/admin/price-quotes").then((r) => (r.ok ? r.json() : null)).then((d) => setQuotes(d?.quotes || [])).catch(() => setQuotes([])); }, []);
  if (!quotes?.length) return null;
  const shown = quotes.filter((x) => !q || `${x.ref} ${x.email || ""} ${x.packageName}`.toLowerCase().includes(q.toLowerCase()));
  const money = (cur, n) => (n == null ? "" : `${cur} ${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
  return (
    <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 mb-6">
      <div className="flex flex-wrap items-center gap-3 justify-between"><p className="text-white text-sm font-bold">Price calculator quotes ({quotes.length})</p>
        <input aria-label="Find a quote by reference, email or package" placeholder="IQ- reference, email or package" value={q} onChange={(e) => setQ(e.target.value)} className="bg-[#0b1220] border border-white/10 rounded px-2 py-1.5 text-xs text-white min-w-[220px]" /></div>
      <p className="text-[#94a3b8] text-[11px] mt-1">A quote is never a payment. Match the IQ- reference and the exact amount in Payoneer, then activate the company as usual.</p>
      <ul className="divide-y divide-white/5 mt-2">{shown.slice(0, 50).map((x) => (
        <li key={x.ref} className="py-2 text-[12px]">
          <p className="text-white font-bold">{x.ref}: {x.packageName}, {x.selection?.users} users, {x.selection?.interval === "year" ? "yearly" : x.selection?.interval === "starter_3m" ? "3 months by card" : "monthly"} · {x.dueToday != null ? `${money(x.currency, x.dueToday)} due` : "price to agree"} · {x.route === "buy" ? "Payoneer" : x.route === "request" ? "request" : "assisted"} · {x.status}</p>
          <p className="text-[#94a3b8]">{new Date(x.createdAt).toLocaleString()}{x.email ? ` · ${x.email}` : ""}{x.lines?.length ? ` · ${x.lines.map((l) => `${l.qty > 1 ? `${l.qty} x ` : ""}${l.label} ${money(x.currency, l.amount)}`).join("; ")}` : ""}{x.setup ? ` · setup ${money(x.currency, x.setup)}` : ""}{x.reason ? ` · ${x.reason}` : ""}</p>
          {x.priceChanged && <p className="text-amber-300">Prices changed since this quote: check the amount before activating.</p>}
        </li>))}</ul>
    </div>
  );
}

/** Elite at an agreed price, mostly for more than 250 users (src/lib/eliteQuote.js). It joins the list below as a normal request. */
function EliteQuote({ onDone }) {
  const blank = { users: "50", currency: "USD", interval: "month", amount: "", setupFee: "", storageTB: "0", tested: false };
  const [open, setOpen] = useState(false); const [search, setSearch] = useState(""); const [companies, setCompanies] = useState(null); const [company, setCompany] = useState(null);
  const [f, setF] = useState(blank); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState("");
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const show = (n) => formatMoney(f.currency, n);
  async function send(body) {
    setBusy(true); setError(""); setDone("");
    try {
      const r = await fetch("/api/admin/billing-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Failed."); return d;
    } catch (e) { setError(e.message); return null; } finally { setBusy(false); }
  }
  async function find(e) { e.preventDefault(); setCompany(null); setCompanies(null); const d = await send({ action: "findCompany", search }); if (d) { setCompanies(d.companies); if (d.companies.length === 1) pick(d.companies[0]); } }
  function pick(c) { setCompany(c); setF({ ...blank, currency: ["EUR", "GBP"].includes(c.currency) ? c.currency : "USD", users: String(Math.max(50, c.members)) }); }
  async function save(e) {
    e.preventDefault();
    if (!window.confirm(`Quote ${company.name}: Elite for ${f.users} users, ${show(Number(f.amount))} per ${f.interval}, setup ${show(Number(f.setupFee) || 0)} once?${company.pending ? ` This replaces their waiting ${company.pending} request.` : ""}`)) return;
    const d = await send({ action: "eliteQuote", orgId: company.id, users: Number(f.users), currency: f.currency, interval: f.interval, amount: Number(f.amount), setupFee: Number(f.setupFee) || 0, storageTB: Number(f.storageTB) || 0, tested: f.tested });
    if (d) { setDone(`Saved. ${d.company} is in the list below. Email the invoice there, then activate when the payment arrives.`); setCompany(null); setCompanies(null); setSearch(""); onDone(); }
  }
  const input = "mt-1 w-full bg-black/30 border border-white/10 rounded px-2 py-2 text-white text-[13px]"; const label = "block text-[12px] text-[#94a3b8]";
  return (
    <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 mb-6">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
        <span className="text-white text-sm font-bold">Elite quote: more than {ELITE.maxUsers} users, or an agreed price</span><span className="text-[#94a3b8] text-[11px]">{open ? "hide" : "open"}</span>
      </button>
      {done && <p className="text-emerald-400 text-[12px] mt-3" role="status">{done}</p>}
      {open && (
        <div className="mt-4 space-y-4">
          <form onSubmit={find} className="flex flex-wrap items-end gap-2">
            <label className={`${label} flex-1 min-w-[220px]`}>Owner&apos;s email or company id<input required value={search} onChange={(e) => setSearch(e.target.value)} className={input} /></label>
            <button disabled={busy} className="min-h-[40px] text-[12px] font-bold bg-white/5 border border-white/10 text-white px-4 rounded disabled:opacity-50">Find company</button>
          </form>
          {companies?.length > 1 && !company && <ul className="space-y-1">{companies.map((c) => <li key={c.id}><button type="button" onClick={() => pick(c)} className="min-h-[40px] text-left text-[13px] text-[#00f2fe] underline">{c.name} ({c.package || "no package yet"})</button></li>)}</ul>}
          {company && (
            <form onSubmit={save} className="space-y-3">
              <p className="text-[13px] text-white"><b>{company.name}</b> <span className="text-[#94a3b8]">{company.ownerEmail} · {company.package || "no package yet"} · {company.members} active {company.members === 1 ? "user" : "users"}{company.pending ? ` · waiting request: ${company.pending}` : ""}</span></p>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                <label className={label}>Users<input required type="number" min={ELITE.users} max={ELITE.quoteMaxUsers} value={f.users} onChange={set("users")} className={input} /></label>
                <label className={label}>Currency<select value={f.currency} onChange={set("currency")} disabled={!!company.currency} className={input}>{["USD", "EUR", "GBP"].map((c) => <option key={c}>{c}</option>)}</select></label>
                <label className={label}>Paid<select value={f.interval} onChange={set("interval")} className={input}><option value="month">Monthly</option><option value="year">Yearly</option></select></label>
                <label className={label}>Agreed price per {f.interval} ({f.currency})<input required type="number" min="1" step="0.01" value={f.amount} onChange={set("amount")} className={input} /></label>
                <label className={label}>Setup fee, once ({f.currency})<input type="number" min="0" step="0.01" value={f.setupFee} onChange={set("setupFee")} placeholder="0" className={input} /></label>
                <label className={label}>Extra storage in TB (10 included)<input type="number" min="0" max="40" value={f.storageTB} onChange={set("storageTB")} className={input} /></label>
              </div>
              {Number(f.users) > ELITE.maxUsers && <label className="flex items-center gap-2 text-[13px] text-amber-300"><input type="checkbox" checked={f.tested} onChange={set("tested")} />We tested the system with {f.users} users and shared the results</label>}
              <p className="text-[12px] text-[#94a3b8]">The price is for everything together: all users and any extra storage. Nothing is emailed yet.</p>
              <button disabled={busy} className="min-h-[40px] text-[12px] font-bold bg-[#00f2fe] text-black px-4 rounded disabled:opacity-50">{busy ? "Saving…" : "Save quote"}</button>
            </form>
          )}
          {error && <p className="text-red-400 text-[12px]" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}

export default function BillingRequestsAdminPage() {
  const [passphrase, setPassphrase] = useState("");
  // The admin layout (app/admin/layout.js) only renders this page once the session is valid.
  const [authed, setAuthed] = useState(true);
  const [loginError, setLoginError] = useState("");
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState(null);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const res = await fetch("/api/admin/billing-requests");
      if (res.status === 401) { setAuthed(false); return; }
      if (!res.ok) throw new Error("Could not load requests.");
      setRows((await res.json()).requests);
      setAuthed(true);
    } catch (e) {
      setLoadError(e.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleLogin(e) {
    e.preventDefault();
    setLoginError("");
    setLoading(true);
    try {
      const res = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passphrase }) });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setLoginError(data.error || "Login failed.");
        return;
      }
      setPassphrase("");
      await load();
    } catch {
      setLoginError("Login failed.");
    } finally {
      setLoading(false);
    }
  }

  if (!authed) {
    return (
      <div className="min-h-screen bg-[#060913] text-[#e2e8f0] font-sans flex items-center justify-center px-4">
        <form onSubmit={handleLogin} className="bg-[#090d16]/80 border border-white/5 rounded-xl p-8 w-full max-w-sm">
          <h1 className="text-lg font-extrabold text-white mb-1">Billing requests</h1>
          <p className="text-[#94a3b8] text-xs mb-5">Enterprise Dashboard passphrase</p>
          <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} className="w-full bg-black/30 border border-white/10 focus:border-[#00f2fe]/40 rounded-lg px-3 py-2.5 text-sm text-white outline-none mb-3" placeholder="Passphrase" autoFocus />
          {loginError && <p className="text-red-400 text-xs mb-3">{loginError}</p>}
          <button type="submit" disabled={loading} className="w-full bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black font-bold text-sm rounded-xl px-4 py-2.5 disabled:opacity-50">{loading ? "Checking…" : "Sign in"}</button>
        </form>
      </div>
    );
  }

  const pending = (rows || []).filter((r) => r.status === "pending");
  return (
    <div className="min-h-screen bg-[#060913] text-[#e2e8f0] font-sans px-4 py-10 md:px-10">
      <div className="max-w-5xl mx-auto">
        <a href="/admin" className="text-[#94a3b8] hover:text-slate-300 text-xs font-mono">← Admin</a>
        <h1 className="text-2xl font-extrabold text-white mt-2">Billing requests and invoices</h1>
        <p className="text-[#94a3b8] text-sm mt-1 mb-6">
          Companies (USD and PKR) pay by NayaPay or bank transfer. Save your payment details once, then press Email invoice: the invoice is numbered, generated as a PDF with the details for the customer&apos;s payment method, and emailed to them. When the payment arrives, enter the months paid and activate; the company is emailed when its package is active.
        </p>
        <PaymentDetails />
        <EliteQuote onDone={load} />
        <PriceQuotes />
        <CodeOrders />
        <CodeStorage />
        {loadError && <p className="text-red-400 text-sm mb-4">{loadError}</p>}
        <p className="text-white text-sm font-bold mb-2">{pending.length} waiting for payment</p>
        <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 overflow-x-auto">
          {!rows ? <p className="text-[#94a3b8] text-sm">Loading…</p> : rows.length === 0 ? <p className="text-[#94a3b8] text-sm">No requests yet.</p> : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-[#8a96ab]">
                  <th className="pb-2 pr-3">Company</th><th className="pb-2 pr-3">Package</th><th className="pb-2 pr-3">Requested</th><th className="pb-2">Status</th>
                </tr>
              </thead>
              <tbody>{rows.map((r) => <RequestRow key={r.id} r={r} onDone={load} />)}</tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

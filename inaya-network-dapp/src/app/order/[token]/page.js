"use client";

// /order/{token} -- order from your table (QR code). Pick dishes and options, send the order to the kitchen, pay at the
// till or with your server. No sign-in and no online payment; prices are confirmed by the server.

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json" } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}
const btn = "bg-teal-700 text-white font-semibold rounded-lg px-4 py-2.5 disabled:opacity-50";
const ghost = "border border-slate-300 text-slate-700 rounded-lg px-3 py-1.5 text-sm";
const money = (m, cur) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: cur || "USD" }).format((m || 0) / 100); } catch { return `${cur || ""} ${((m || 0) / 100).toFixed(2)}`; } };
const newKey = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export default function TableOrderPage() {
  const { token } = useParams();
  const [menu, setMenu] = useState(null);
  const [error, setError] = useState("");
  const [cart, setCart] = useState([]);
  const [pick, setPick] = useState(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [key, setKey] = useState(newKey);
  const [hp, setHp] = useState("");

  useEffect(() => { api(`/api/table-order/${token}`).then(setMenu).catch((e) => setError(e.message)); }, [token]);
  const byId = useMemo(() => new Map((menu?.items || []).map((i) => [i.id, i])), [menu]);
  const lineTotal = (l) => { const i = byId.get(l.itemId); if (!i) return 0; let u = i.priceMinor; for (const o of l.options) { const g = i.modifiers.find((x) => x.name === o.group); const p = g?.options.find((x) => x.name === o.option); if (p) u += p.priceDeltaMinor; } return u * l.quantity; };
  const total = cart.reduce((n, l) => n + lineTotal(l), 0);

  const send = async () => {
    setBusy(true); setError("");
    try { setDone(await api(`/api/table-order/${token}`, { method: "POST", body: JSON.stringify({ lines: cart, name, note, idempotencyKey: key, website: hp }) })); setCart([]); setKey(newKey()); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (!menu) return <main className="min-h-screen bg-slate-50 p-6 text-slate-800">{error ? <p role="alert">{error}</p> : <p>Loading the menu…</p>}</main>;
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 pb-32">
      <header className="bg-white border-b border-slate-200 p-4">
        <h1 className="text-xl font-bold">{menu.business}</h1>
        <p className="text-slate-600 text-sm">{menu.location} · Table {menu.table}</p>
      </header>
      {done && (
        <div className="m-4 p-4 rounded-lg bg-teal-50 border border-teal-200" role="status">
          <p className="font-semibold">Order #{done.number} sent to the kitchen.</p>
          <p className="text-sm text-slate-700">{done.payNote}</p>
          <button className={`${ghost} mt-2`} onClick={() => setDone(null)}>Order something else</button>
        </div>
      )}
      <div className="p-4 space-y-6">
        {menu.categories.concat(menu.items.some((i) => !menu.categories.find((c) => c.id === i.categoryId)) ? [{ id: null, name: "More" }] : []).map((c) => (
          <section key={c.id || "more"}>
            <h2 className="font-bold text-lg mb-2">{c.name}</h2>
            <ul className="space-y-2">
              {menu.items.filter((i) => (c.id ? i.categoryId === c.id : !menu.categories.find((x) => x.id === i.categoryId))).map((i) => (
                <li key={i.id} className="bg-white rounded-lg border border-slate-200 p-3 flex justify-between gap-3">
                  <div>
                    <p className="font-semibold">{i.name}</p>
                    {i.description && <p className="text-sm text-slate-600">{i.description}</p>}
                    {(i.allergens.length > 0 || i.dietary.length > 0) && <p className="text-xs text-slate-500 mt-1">{i.allergens.length ? `Contains: ${i.allergens.join(", ").replace(/_/g, " ")}` : ""}{i.dietary.length ? ` · ${i.dietary.join(", ").replace(/_/g, " ")}` : ""}</p>}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-semibold">{money(i.priceMinor, i.currency)}</p>
                    <button className={`${ghost} mt-1`} onClick={() => setPick({ itemId: i.id, quantity: 1, options: [], note: "" })}>Add</button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="text-xs text-slate-500">{menu.disclaimer}</p>
      </div>

      {pick && (() => { const i = byId.get(pick.itemId); const has = (g, o) => pick.options.some((x) => x.group === g && x.option === o);
        const toggle = (g, o) => setPick((p) => ({ ...p, options: g.multiple ? (has(g.name, o) ? p.options.filter((x) => !(x.group === g.name && x.option === o)) : [...p.options, { group: g.name, option: o }]) : [...p.options.filter((x) => x.group !== g.name), { group: g.name, option: o }] }));
        const missing = i.modifiers.filter((g) => g.required && !pick.options.some((x) => x.group === g.name));
        return (
          <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-20" role="dialog" aria-modal="true" aria-label={i.name} onClick={() => setPick(null)}>
            <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-4 space-y-3 max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <h3 className="font-bold text-lg">{i.name}</h3>
              {i.modifiers.map((g) => (
                <fieldset key={g.name}><legend className="font-semibold text-sm">{g.name}{g.required ? " (choose one)" : g.multiple ? " (optional, any)" : " (optional)"}</legend>
                  {g.options.map((o) => <label key={o.name} className="flex items-center gap-2 py-1"><input type={g.multiple ? "checkbox" : "radio"} name={g.name} checked={has(g.name, o.name)} onChange={() => toggle(g, o.name)} />{o.name}{o.priceDeltaMinor ? ` (${o.priceDeltaMinor > 0 ? "+" : ""}${money(o.priceDeltaMinor, i.currency)})` : ""}</label>)}
                </fieldset>
              ))}
              <label className="block text-sm">Note for the kitchen<input className="w-full border border-slate-300 rounded-lg px-3 py-2 mt-1" maxLength={140} value={pick.note} onChange={(e) => setPick({ ...pick, note: e.target.value })} /></label>
              <div className="flex items-center gap-3"><button className={ghost} onClick={() => setPick({ ...pick, quantity: Math.max(1, pick.quantity - 1) })} aria-label="One fewer">−</button><span>{pick.quantity}</span><button className={ghost} onClick={() => setPick({ ...pick, quantity: Math.min(20, pick.quantity + 1) })} aria-label="One more">+</button></div>
              <button className={`${btn} w-full`} disabled={missing.length > 0} onClick={() => { setCart([...cart, pick]); setPick(null); }}>{missing.length ? `Choose a ${missing[0].name.toLowerCase()}` : `Add · ${money(lineTotal(pick), i.currency)}`}</button>
            </div>
          </div>
        ); })()}

      {cart.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 p-4 space-y-2">
          <ul className="text-sm max-h-32 overflow-y-auto">{cart.map((l, k) => <li key={k} className="flex justify-between"><span>{l.quantity} × {byId.get(l.itemId)?.name}{l.options.length ? ` (${l.options.map((o) => o.option).join(", ")})` : ""}</span><button className="text-slate-500" onClick={() => setCart(cart.filter((_, j) => j !== k))} aria-label="Remove">✕</button></li>)}</ul>
          <div className="flex gap-2"><input className="flex-1 border border-slate-300 rounded-lg px-3 py-2" placeholder="Your name (optional)" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /><input className="flex-1 border border-slate-300 rounded-lg px-3 py-2" placeholder="Note (optional)" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <input type="text" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" value={hp} onChange={(e) => setHp(e.target.value)} name="website" />
          {error && <p className="text-red-700 text-sm" role="alert">{error}</p>}
          <button className={`${btn} w-full`} disabled={busy} onClick={send}>{busy ? "Sending…" : `Send order · ${money(total, menu.currency)}`}</button>
          <p className="text-xs text-slate-500 text-center">{menu.payNote}</p>
        </div>
      )}
    </main>
  );
}

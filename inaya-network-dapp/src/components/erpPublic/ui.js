"use client";

// Shared pieces of the ERP pages people open without an account: supplier page, parcel tracking, web forms and job pages.
// Data comes from /api/public/erp/{kind}/{token}. Everything is shown as text: nothing a company typed can run here.

import { useCallback, useEffect, useState } from "react";

export const input = "w-full bg-white border border-slate-300 rounded-lg px-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600";
export const btn = "bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg px-4 py-2.5 disabled:opacity-50";
export const ghost = "border border-slate-300 bg-white text-slate-700 text-sm font-semibold rounded-lg px-4 py-2.5";
export const day = (v) => { if (!v) return "–"; const s = String(v); const d = new Date(s.length === 10 ? `${s}T12:00:00` : s); return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); };
export const moment = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? "–" : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
export const money = (n, cur) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: cur || "USD" }).format(n || 0); } catch { return `${cur || ""} ${Number(n || 0).toFixed(2)}`; } };
export const newKey = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2)}`);

export async function call(kind, token, path = "", body) {
  let r; try { r = await fetch(`/api/public/erp/${kind}/${encodeURIComponent(token)}${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" }); } catch { throw new Error("No connection. Check your internet and try again."); }
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Something went wrong. Please try again."); return d;
}
export function usePage(kind, token) {
  const [data, setData] = useState(null); const [error, setError] = useState("");
  const load = useCallback(async () => { try { setData(await call(kind, token)); setError(""); } catch (e) { setError(e.message); } }, [kind, token]);
  useEffect(() => { load(); }, [load]); return { data, error, load };
}
/** One form: busy state, error text, no double sending. */
export function useSend() {
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState("");
  const send = async (fn, ok) => { if (busy) return; setBusy(true); setError(""); setDone(""); try { const r = await fn(); setDone(ok || "Sent."); return r; } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return { busy, error, done, send };
}
export function Shell({ company, title, sub, children, bare = false, wide = false }) {
  return (
    <main className={bare ? "bg-white text-slate-900 p-4" : "min-h-screen bg-slate-100 text-slate-900 px-4 py-8"} style={{ colorScheme: "light" }}>
      <div className={`mx-auto ${wide ? "max-w-4xl" : "max-w-xl"} space-y-4`}>
        <header>{company && <p className="text-sm font-semibold text-teal-800">{company}</p>}<h1 className="text-2xl font-bold break-words">{title}</h1>{sub && <p className="text-sm text-slate-600 mt-1">{sub}</p>}</header>
        {children}
        <footer className="pt-4 text-xs text-slate-500">Sent with Inaya Business OS. Never enter a password on this page.</footer>
      </div>
    </main>);
}
export const Card = ({ title, side, children }) => <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">{title && <div className="flex items-start justify-between gap-3"><h2 className="font-semibold break-words min-w-0">{title}</h2>{side}</div>}{children}</section>;
export const Field = ({ label, required, children }) => <label className="block text-sm font-medium text-slate-700"><span className="block mb-1">{label}{required && <span className="text-red-700"> *</span>}</span>{children}</label>;
const TONE = { good: "bg-emerald-50 text-emerald-800 border-emerald-300", warn: "bg-amber-50 text-amber-900 border-amber-300", bad: "bg-red-50 text-red-800 border-red-300", plain: "bg-slate-50 text-slate-700 border-slate-300" };
export const Tag = ({ tone = "plain", children }) => <span className={`shrink-0 text-xs font-semibold border rounded-full px-2.5 py-1 ${TONE[tone]}`}>{children}</span>;
export const Note = ({ error, done }) => (error ? <p role="alert" className="text-sm text-red-700">{error}</p> : done ? <p role="status" className="text-sm text-emerald-800 font-medium">{done}</p> : null);
export const Waiting = ({ error, retry }) => <Shell title={error ? "This page can't be opened" : "Loading…"} sub={error || undefined}>{error && retry && <button className={ghost} onClick={retry}>Try again</button>}</Shell>;
export function Table({ head, rows }) {
  return <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{head.map((h, i) => <th key={h} className={`py-2 pr-3 font-medium text-slate-500 ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead><tbody>{rows.map((r, n) => <tr key={n} className="border-t border-slate-200">{r.map((c, i) => <td key={i} className={`py-2 pr-3 ${i ? "text-right tabular-nums whitespace-nowrap" : ""}`}>{c}</td>)}</tr>)}</tbody></table></div>;
}

"use client";
// Shared light, professional UI for the Inaya Sales Partner Portal (/sales) and management console (/partners).
// Palette: white and slate surfaces, navy (#0a0e14) text and primary actions, gold (#b8862f) as a restrained accent.
import { useState } from "react";

export const NAVY = "#0a0e14", GOLD = "#b8862f";
export async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) }, credentials: "include" });
  const d = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(d.error || "Request failed."); e.status = r.status; e.code = d.code; throw e; } return d;
}
export const money = (n, cur) => (n === null || n === undefined ? "–" : `${cur === "PKR" ? "PKR " : "$"}${Number(n).toLocaleString(undefined, cur === "PKR" ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const date = (v) => (v ? new Date(v).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "–");
export const label = (s) => String(s || "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function Shell({ title, subtitle, nav, tab, setTab, user, onSignOut, children }) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-800" style={{ colorScheme: "light" }}>
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0"><span className="inline-block w-2 h-6 rounded-sm" style={{ background: GOLD }} /><span className="font-semibold truncate" style={{ color: NAVY }}>{title}</span><span className="hidden sm:inline text-xs text-slate-500 truncate">{subtitle}</span></div>
          {user && <div className="flex items-center gap-3 text-sm"><span className="hidden sm:inline text-slate-600 truncate max-w-[220px]">{user}</span>{onSignOut && <button onClick={onSignOut} className="text-slate-600 hover:text-slate-900 underline-offset-2 hover:underline">Sign out</button>}</div>}
        </div>
      </header>
      <div className="max-w-7xl mx-auto px-4 py-4 md:py-6 md:flex gap-6">
        {nav && <nav className="md:w-52 shrink-0 mb-4 md:mb-0"><ul className="flex md:flex-col gap-1 overflow-x-auto pb-1">{nav.map(([k, l, n]) => <li key={k}><button onClick={() => setTab(k)} className={`w-full text-left whitespace-nowrap px-3 py-2 rounded-md text-sm ${tab === k ? "bg-white shadow-sm border border-slate-200 font-semibold" : "text-slate-600 hover:bg-white"}`} style={tab === k ? { color: NAVY, borderLeft: `3px solid ${GOLD}` } : undefined}>{l}{n ? <span className="ml-2 text-xs rounded-full bg-amber-100 text-amber-800 px-1.5">{n}</span> : null}</button></li>)}</ul></nav>}
        <main className="flex-1 min-w-0 space-y-4">{children}</main>
      </div>
    </div>
  );
}
export const Card = ({ title, action, children, className = "" }) => (<section className={`bg-white border border-slate-200 rounded-lg shadow-sm ${className}`}>{(title || action) && <div className="flex items-center justify-between gap-2 px-4 pt-4"><h2 className="font-semibold text-[15px]" style={{ color: NAVY }}>{title}</h2>{action}</div>}<div className="p-4">{children}</div></section>);
export const Btn = ({ kind = "primary", className = "", ...p }) => <button {...p} className={`px-3 py-1.5 rounded-md text-sm font-medium disabled:opacity-50 ${kind === "primary" ? "text-white hover:opacity-90" : kind === "danger" ? "border border-red-300 text-red-700 hover:bg-red-50" : "border border-slate-300 text-slate-700 hover:bg-slate-50"} ${className}`} style={kind === "primary" ? { background: NAVY } : undefined} />;
export const Input = (p) => <input {...p} className={`w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-200 ${p.className || ""}`} />;
export const Select = ({ options, ...p }) => <select {...p} className="w-full border border-slate-300 rounded-md px-2 py-1.5 text-sm bg-white">{options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{label(o)}</option>))}</select>;
export const Text = (p) => <textarea {...p} className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-sm bg-white min-h-[70px]" />;
export const Field = ({ label: l, children, hint }) => <label className="block text-xs font-medium text-slate-600 space-y-1"><span>{l}</span>{children}{hint && <span className="block font-normal text-slate-400">{hint}</span>}</label>;
export const Badge = ({ children, tone = "slate" }) => { const t = { slate: "bg-slate-100 text-slate-700", green: "bg-emerald-50 text-emerald-700", amber: "bg-amber-50 text-amber-800", red: "bg-red-50 text-red-700", blue: "bg-sky-50 text-sky-700" }[tone]; return <span className={`inline-block text-xs rounded-full px-2 py-0.5 ${t}`}>{children}</span>; };
export const tone = (s) => (["approved", "active", "won", "paid", "completed", "resolved", "earned"].includes(s) ? "green" : ["rejected", "lost", "suspended", "offboarded", "reversal", "disqualified", "expired", "closed_lost"].includes(s) ? "red" : ["duplicate_review", "clarification", "submitted", "under_review", "onboarding", "invited", "approved_pending"].includes(s) ? "amber" : "slate");
export const Empty = ({ children }) => <p className="text-sm text-slate-500 py-6 text-center">{children}</p>;
export const Stat = ({ k, v, sub }) => <div className="bg-white border border-slate-200 rounded-lg p-3"><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold mt-0.5" style={{ color: NAVY }}>{v}</p>{sub && <p className="text-[11px] text-slate-400 mt-0.5">{sub}</p>}</div>;
export function Table({ cols, rows, empty }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return <div className="overflow-x-auto -mx-4"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500 border-b border-slate-200">{cols.map((c) => <th key={c} className="px-4 py-2 font-medium whitespace-nowrap">{c}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i} className="border-b border-slate-100 align-top">{r.map((c, j) => <td key={j} className="px-4 py-2">{c}</td>)}</tr>)}</tbody></table></div>;
}
export function useMsg() { const [m, set] = useState(null); return [m, (text, isErr) => { set({ text, isErr }); setTimeout(() => set(null), 6000); }]; }
export const Msg = ({ m }) => (m ? <div className={`fixed bottom-4 right-4 left-4 sm:left-auto max-w-md rounded-md px-4 py-2.5 text-sm shadow-lg z-50 ${m.isErr ? "bg-red-50 text-red-800 border border-red-200" : "bg-white text-slate-800 border border-slate-200"}`}>{m.text}</div> : null);

export function SignIn({ title, returnTo, note }) {
  const [email, setEmail] = useState(""); const [state, setState] = useState(null);
  async function send(e) { e.preventDefault(); setState("sending"); try { await api("/api/orgs/login/request", { method: "POST", body: JSON.stringify({ email, returnTo }) }); setState("sent"); } catch (x) { setState(x.message); } }
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4" style={{ colorScheme: "light" }}>
      <form onSubmit={send} className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 w-full max-w-sm space-y-4">
        <div className="flex items-center gap-2"><span className="inline-block w-2 h-7 rounded-sm" style={{ background: GOLD }} /><h1 className="text-lg font-semibold" style={{ color: NAVY }}>{title}</h1></div>
        <p className="text-sm text-slate-600">{note}</p>
        {state === "sent" ? <p className="text-sm text-emerald-700 bg-emerald-50 rounded-md p-3">If this email has access, a secure sign-in link is on its way. It expires in 30 minutes.</p> : <>
          <Field label="Work email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" /></Field>
          <Btn type="submit" className="w-full" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Email me a sign-in link"}</Btn>
          {state && state !== "sending" && <p className="text-sm text-red-700">{state}</p>}
        </>}
      </form>
    </div>
  );
}

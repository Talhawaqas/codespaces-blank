"use client";
// src/components/business/admin/OwnEmail.js -- send customer and supplier emails from the company's own address (lib/ownEmail.js).
import { useCallback, useEffect, useState } from "react";
const muted = "text-[var(--inaya-text-muted)]"; const label = `text-[11px] font-bold uppercase ${muted}`;
const field = "w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-[12px] text-[var(--inaya-text-primary)]";
const btn = "text-[11px] font-bold uppercase bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] px-2.5 py-1.5 rounded-lg text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)] disabled:opacity-40";
const HOSTS = { google: ["Google (Gmail, Workspace)", "smtp.gmail.com", "Turn on 2-step verification in the Google account, then make an app password and paste it here."], microsoft: ["Microsoft 365", "smtp.office365.com", "Works only if your Microsoft 365 administrator allows \"Authenticated SMTP\" for this mailbox. Many companies have it switched off."], hostinger: ["Hostinger", "smtp.hostinger.com", "Use the password of the mailbox."], zoho: ["Zoho Mail", "smtp.zoho.com", "Make an app password in your Zoho account."], other: ["Another provider", "", "Your provider's help page lists its outgoing (SMTP) server."] };
export default function OwnEmail({ orgId }) {
  const [o, setO] = useState(null); const [edit, setEdit] = useState(false); const [kind, setKind] = useState("google"); const [f, setF] = useState({ address: "", name: "", host: HOSTS.google[1], port: 587, user: "", password: "" }); const [code, setCode] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const call = useCallback(async (action, more = {}, ok = "") => { setBusy(true); setErr(""); setMsg(""); try { const r = await fetch("/api/orgs/branding", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, action, ...more }) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`); setO(d.ownEmail); setMsg(ok); return true; } catch (e) { setErr(e.message); return false; } finally { setBusy(false); } }, [orgId]);
  useEffect(() => { call("ownEmail"); }, [call]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value }); const row = (id, text, k, extra = {}) => <div><label className={label} htmlFor={id}>{text}</label><input id={id} className={field} value={f[k]} onChange={set(k)} {...extra} /></div>;
  return (
    <div className="border-t border-[var(--inaya-overlay-10)] pt-3 space-y-2">
      <p className="text-[12px] font-bold">Send from your own address</p>
      <p className={`text-[12px] ${muted}`}>Customers and suppliers then get invoices, orders, bookings and support emails from your address instead of ours. Sign-in links and alerts to your own team still come from Inaya. Your mail provider&apos;s daily limits apply.</p>
      {err && <p className="text-red-400 text-[12px]" role="alert">{err}</p>}{msg && <p className="text-emerald-400 text-[12px]" role="status">{msg}</p>}
      {o?.on && <div className="text-[12px] flex flex-wrap items-center gap-2"><span>On: <b>{o.name}</b> &lt;{o.address}&gt;</span><button type="button" className={btn} disabled={busy} onClick={() => call("ownEmailOff", {}, "Off. Emails come from Inaya again.")}>Turn off</button></div>}
      {o?.problem && <p className="text-[12px] text-amber-300" role="alert">Your mailbox had a problem, so emails go out from Inaya&apos;s address and we try yours again every 10 minutes. {o.problem}</p>}
      {o?.waiting && !edit && <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await call("ownEmailConfirm", { code }, "Done. Your emails now come from your own address.")) setCode(""); }}><label className="text-[12px]" htmlFor="oe-code">We sent a 6-digit code to <b>{o.waiting}</b>. Type it here:</label><div className="flex gap-2"><input id="oe-code" className={`${field} max-w-[140px]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.trim())} /><button className={btn} disabled={busy || code.length !== 6}>Confirm</button></div></form>}
      {o && !edit && <button type="button" className={btn} onClick={() => setEdit(true)}>{o.on ? "Change" : o.waiting ? "Start again" : "Set up"}</button>}
      {edit && <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); const ok = await call("ownEmailSet", { input: { ...f, port: Number(f.port) } }); setF((x) => ({ ...x, password: "" })); if (ok) setEdit(false); }}>
        <div className="grid sm:grid-cols-2 gap-2">
          <div><label className={label} htmlFor="oe-kind">Your mail provider</label><select id="oe-kind" className={field} value={kind} onChange={(e) => { setKind(e.target.value); setF({ ...f, host: HOSTS[e.target.value][1], port: 587 }); }}>{Object.entries(HOSTS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></div>
          {row("oe-address", "Email address", "address", { type: "email", required: true, placeholder: "sales@yourcompany.com" })}{row("oe-name", "Name people see", "name", { required: true, maxLength: 60, placeholder: "Your Company" })}
          {row("oe-pass", "App password", "password", { type: "password", required: true, autoComplete: "new-password" })}
          {row("oe-host", "Outgoing server", "host", { required: true, placeholder: "smtp.yourprovider.com" })}<div><label className={label} htmlFor="oe-port">Port</label><select id="oe-port" className={field} value={f.port} onChange={set("port")}><option value={587}>587</option><option value={465}>465</option></select></div>
          {row("oe-user", "User name, if it isn't the address", "user", { autoComplete: "off" })}
        </div>
        <p className={`text-[12px] ${muted}`}>{HOSTS[kind][2]} We store the password encrypted and never show it again.</p>
        <div className="flex gap-2"><button className={btn} disabled={busy}>{busy ? "Trying your mailbox…" : "Try it"}</button><button type="button" className={btn} disabled={busy} onClick={() => setEdit(false)}>Cancel</button></div>
      </form>}
    </div>
  );
}

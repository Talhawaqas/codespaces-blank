"use client";

// src/components/business/CompanyMfa.js -- the company's rule about authenticator apps (src/lib/companyMfa.js).
//   MfaDutyScreen  the only thing a member sees once the day has come and they aren't ready
//   MfaDutyBanner  before that day
//   CompanyMfa     the owner's switch, who is ready, a reminder, and a reset for a colleague who lost their phone

import { useCallback, useEffect, useState } from "react";
import MfaSettings from "./MfaSettings";
import { fetchWithStepUp } from "../StepUpPrompt";

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const small = "min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold border border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)] disabled:opacity-40";
const main = "min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold bg-[#00f2fe]/10 text-[#00f2fe] border border-[#00f2fe]/30 disabled:opacity-40";
const muted = "text-xs text-[var(--inaya-text-muted)]";

export function MfaDutyScreen({ orgName, orgs, orgId, onSwitchOrg, onReady, onLogout }) {
  const [ready, setReady] = useState(false);
  return (
    <div className="max-w-lg mx-auto w-full px-4 py-10 space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-[var(--inaya-text-primary)]">Set up your authenticator app</h1>
        <p className="text-sm text-[var(--inaya-text-muted)] mt-1">{orgName} asks everyone to use one. It takes about two minutes, and you only do it once.</p>
      </div>
      <MfaSettings onChange={(s) => setReady(s.totpEnabled || s.smsEnabled)} appFirst />
      {ready && <button type="button" onClick={onReady} className="w-full min-h-[44px] rounded-xl text-sm font-bold bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black">I saved my recovery codes. Open {orgName}</button>}
      <div className="flex flex-wrap items-center gap-3">
        {orgs.length > 1 && <label className={muted}>Another company: <select value={orgId} onChange={(e) => onSwitchOrg(e.target.value)} className="ml-1 rounded-lg border border-[var(--inaya-overlay-15)] bg-transparent px-2 py-1">{orgs.map((o) => <option key={o.orgId} value={o.orgId}>{o.orgName}</option>)}</select></label>}
        <button type="button" onClick={onLogout} className={small}>Sign out</button>
      </div>
    </div>
  );
}

export function MfaDutyBanner({ from, onOpen }) {
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-[var(--inaya-text-primary)]">
      <span className="flex-1 min-w-[200px]">From {day(from)} your company asks everyone to use an authenticator app. It takes two minutes.</span>
      <button type="button" onClick={onOpen} className={small}>Set it up now</button>
    </div>
  );
}

export default function CompanyMfa({ orgId }) {
  const [s, setS] = useState(null); const [error, setError] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState(""); const [days, setDays] = useState(7);
  const load = useCallback(async () => { const r = await fetch(`/api/orgs/mfa/company?orgId=${orgId}`); const d = await r.json().catch(() => ({})); if (r.ok) setS(d); else setError(d.error || "Couldn't load this."); }, [orgId]);
  useEffect(() => { load(); }, [load]);
  async function act(key, body, done) {
    setBusy(key); setError(""); setNote("");
    try {
      const r = await fetchWithStepUp("/api/orgs/mfa/company", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) }); const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "That didn't work."); setNote(done(d)); await load();
    } catch (e) { setError(e.message); } finally { setBusy(""); }
  }
  if (!s) return error ? <p className="text-red-400 text-xs" role="alert">{error}</p> : <p className={muted}>Loading…</p>;
  const waiting = s.members.filter((m) => !m.ready); const started = s.required && new Date(s.from) <= new Date();
  return (
    <section className="space-y-4 max-w-2xl" aria-label="Authenticator app for everyone">
      <div>
        <h3 className="text-[var(--inaya-text-primary)] font-bold text-sm">Authenticator app for everyone</h3>
        <p className={`${muted} mt-0.5`}>{s.required ? (started ? `On since ${day(s.from)}. A member who hasn't set one up can't open the company until they do.` : `Starts on ${day(s.from)}. Until then everyone can still work as usual.`) : "Off. Each person decides for themselves."}</p>
      </div>
      {error && <p className="text-red-400 text-xs" role="alert">{error}</p>}
      {note && <p className="text-emerald-400 text-xs" role="status">{note}</p>}
      {s.isOwner ? (s.required
        ? <button type="button" disabled={!!busy} onClick={() => window.confirm("Switch this off? Nobody has to use an authenticator app any more. Those who have one keep it.") && act("off", { action: "set", on: false }, () => "Switched off.")} className={small}>Switch off</button>
        : <div className="flex flex-wrap items-center gap-2">
            <label className={muted}>Give people <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="mx-1 rounded-lg border border-[var(--inaya-overlay-15)] bg-transparent px-2 py-1.5">{s.noticeDays.map((n) => <option key={n} value={n}>{n === 0 ? "no time, start now" : `${n} days`}</option>)}</select></label>
            <button type="button" disabled={!!busy} onClick={() => act("on", { action: "set", on: true, days }, (d) => { const n = d.members.filter((m) => !m.ready).length; return n ? `Switched on. We told ${n} ${n === 1 ? "person" : "people"} how to set it up.` : "Switched on. Everyone is ready."; })} className={main}>Ask everyone</button>
          </div>) : <p className={muted}>Only the owner can change this.</p>}
      <div>
        <div className="flex flex-wrap items-center gap-3 mb-2"><p className="text-xs text-[var(--inaya-text-primary)]">{s.members.length - waiting.length} of {s.members.length} ready</p>
          {s.required && waiting.length > 0 && <button type="button" disabled={!!busy} onClick={() => act("remind", { action: "remind" }, (d) => `Reminder sent to ${d.people} ${d.people === 1 ? "person" : "people"}.`)} className={small}>Remind the others</button>}</div>
        <ul className="divide-y divide-[var(--inaya-overlay-10)] border border-[var(--inaya-overlay-10)] rounded-lg max-h-96 overflow-y-auto">
          {s.members.map((m) => (
            <li key={m.email} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
              <span className="min-w-0 break-all text-[var(--inaya-text-primary)]">{m.name || m.email}{m.name && <span className="text-[var(--inaya-text-muted)]"> {m.email}</span>}</span>
              <span className="flex items-center gap-3">
                <span className={m.ready ? "text-emerald-400" : "text-amber-400"}>{m.app ? "Authenticator app" : m.text ? "Text message code" : m.passkey ? "Passkey only" : "Not set up"}</span>
                {m.ready && m.role !== "owner" && (s.isOwner || m.role !== "admin") && <button type="button" disabled={!!busy} onClick={() => window.confirm(`Reset the two-step verification of ${m.email}? Do this only when they told you themselves that they lost their phone. They are signed out everywhere and set it up again.`) && act("reset", { action: "reset", email: m.email }, () => `Done. ${m.email} can sign in and set up a new app.`)} className="text-[var(--inaya-text-muted)] underline disabled:opacity-40">Lost phone</button>}
              </span>
            </li>))}
        </ul>
      </div>
    </section>
  );
}

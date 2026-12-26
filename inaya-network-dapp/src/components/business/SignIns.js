"use client";

// src/components/business/SignIns.js -- where you are signed in, and for the owner and admins who signed in (src/lib/signIns.js).
import { useCallback, useEffect, useState } from "react";

const small = "min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold border border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)] disabled:opacity-40";
const muted = "text-xs text-[var(--inaya-text-muted)]";
const row = "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--inaya-overlay-10)] px-3 py-2 text-sm text-[var(--inaya-text-primary)]";
const when = (iso) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const WORDS = { SIGNED_IN: "Signed in", SIGNED_IN_NEW_DEVICE: "Signed in from a new device", SIGNED_OUT_EVERYWHERE: "Signed out a colleague" };
const every = (d) => (d === 1 ? "Every day" : `Every ${d} days`);

export default function SignIns({ orgId }) {
  const [d, setD] = useState(null); const [error, setError] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [sure, setSure] = useState(null);
  const load = useCallback(async () => { const r = await fetch(`/api/orgs/sign-ins?orgId=${orgId}`); const x = await r.json().catch(() => ({})); if (r.ok) setD(x); else setError(x.error || "Couldn't load this."); }, [orgId]);
  useEffect(() => { load(); }, [load]);
  async function act(body, done) {
    setBusy(true); setError(""); setNote(""); setSure(null);
    try { const r = await fetch("/api/orgs/sign-ins", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) }); const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.error || "That didn't work."); setNote(done(x)); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  if (!d) return error ? <p className="text-red-400 text-xs" role="alert">{error}</p> : <p className={muted}>Loading…</p>;
  const c = d.company; const people = c ? [...new Set(c.log.filter((l) => l.action !== "SIGNED_OUT_EVERYWHERE").map((l) => l.who))] : [];
  return (
    <section className="space-y-4 max-w-2xl" aria-label="Sign-ins">
      <div>
        <h3 className="text-[var(--inaya-text-primary)] font-bold text-sm">Where you are signed in</h3>
        <p className={`${muted} mt-1`}>We email you when someone signs in to your account from a new device or a new country.</p>
      </div>
      {error && <p className="text-red-400 text-xs" role="alert">{error}</p>}{note && <p className="text-emerald-400 text-xs" role="status">{note}</p>}
      <div className="space-y-2">
        {d.signIns.map((s) => <div key={s.id} className={row}><span>{s.device}{s.country ? `, ${s.country}` : ""}<span className={`block ${muted}`}>{s.current ? "This device" : `Since ${when(s.at)}`}</span></span>{!s.current && <button type="button" disabled={busy} className={small} onClick={() => act({ action: "end", id: s.id }, () => "Signed out there.")}>Sign out</button>}</div>)}
      </div>
      {d.signIns.length > 1 && <button type="button" disabled={busy} className={small} onClick={() => act({ action: "end-others" }, () => "You are signed out everywhere else.")}>Sign out everywhere else</button>}
      {c && <div className="space-y-3 pt-4 border-t border-[var(--inaya-overlay-10)]">
        <h3 className="text-[var(--inaya-text-primary)] font-bold text-sm">Sign-ins in your company</h3>
        <label className={`${muted} block`}>Everyone signs in again <select disabled={!c.isOwner || busy} value={c.days} onChange={(e) => act({ action: "set-days", days: Number(e.target.value) }, () => "Saved.")} className="ml-1 rounded-lg border border-[var(--inaya-overlay-15)] bg-transparent px-2 py-1 text-[var(--inaya-text-primary)]">{c.dayChoices.map((n) => <option key={n} value={n}>{every(n)}</option>)}</select>{!c.isOwner && " (only the owner can change this)"}</label>
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {c.log.length === 0 && <p className={muted}>New sign-ins will appear here.</p>}
          {c.log.map((l, i) => <div key={i} className={row}><span className="min-w-0 break-words">{l.who}<span className={`block ${l.action === "SIGNED_IN_NEW_DEVICE" ? "text-xs text-amber-400" : muted}`}>{WORDS[l.action] || l.action}{l.member ? `: ${l.member}` : ""}{l.device ? `: ${l.device}` : ""}{l.country ? `, ${l.country}` : ""}</span></span><span className={muted}>{when(l.at)}</span></div>)}
        </div>
        {people.length > 0 && <div className="flex flex-wrap items-center gap-2"><label className={muted}>Lost phone or laptop? <select value={sure || ""} onChange={(e) => setSure(e.target.value || null)} className="ml-1 rounded-lg border border-[var(--inaya-overlay-15)] bg-transparent px-2 py-1 text-[var(--inaya-text-primary)]"><option value="">Choose a person…</option>{people.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>{sure && <button type="button" disabled={busy} className={small} onClick={() => act({ action: "sign-out-colleague", email: sure }, (x) => `Signed out on ${x.ended} device${x.ended === 1 ? "" : "s"}.`)}>Sign this person out everywhere</button>}</div>}
      </div>}
    </section>
  );
}

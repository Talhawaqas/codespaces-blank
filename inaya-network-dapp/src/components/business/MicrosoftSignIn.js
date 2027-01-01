"use client";

// src/components/business/MicrosoftSignIn.js -- "Continue with Microsoft" (src/lib/microsoftAuth.js). Shown only where it is set up.
// The first time, Microsoft sends the browser back with ?msLink= and a code goes to the person's email.

import { useEffect, useState } from "react";

export const microsoftShown = !!process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID;
async function call(body) { const r = await fetch("/api/orgs/login/microsoft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Microsoft sign-in failed. Please try again."); return d; }

export default function MicrosoftSignIn({ onAuthed, onMfaRequired }) {
  const [link, setLink] = useState(null); const [code, setCode] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { const q = new URLSearchParams(window.location.search); const token = q.get("msLink"); if (token) { setLink({ token, email: q.get("msEmail") || "your email address" }); window.history.replaceState({}, "", window.location.pathname); } }, []);
  if (!microsoftShown) return null;
  async function go() { setBusy(true); setError(""); try { window.location.assign((await call({})).url); } catch (e) { setError(e.message); setBusy(false); } }
  async function confirm(e) { e.preventDefault(); setBusy(true); setError(""); try { const d = await call({ token: link.token, code: code.trim() }); if (d.mfaRequired) onMfaRequired(d.mfaPendingToken); else onAuthed(); } catch (x) { setError(x.message); setBusy(false); } }
  return (
    <div className="mb-3">
      {link ? (
        <form onSubmit={confirm} className="rounded-xl border border-[#00f2fe]/30 p-4 space-y-3">
          <p className="text-sm text-[var(--inaya-text-primary)]">We sent a 6-digit code to <b className="break-all">{link.email}</b>. You only need it the first time.</p>
          <p className="text-xs text-[var(--inaya-text-muted)]">Search your mailbox for &quot;Inaya&quot;. It may be under Junk or Other. The code works for 10 minutes. If your company added you with a different email address, press Cancel and sign in with that one.</p>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Code from the email</span><input autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} maxLength={6} inputMode="numeric" autoComplete="one-time-code" aria-label="Code from the email" placeholder="000000" className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-3 text-center text-lg tracking-[0.3em] text-[var(--inaya-text-primary)]" /></label>
          <div className="flex gap-2"><button type="button" onClick={() => { setLink(null); setError(""); }} className="flex-1 min-h-[44px] rounded-xl text-xs font-bold border border-[var(--inaya-overlay-15)]">Cancel</button><button disabled={busy || code.length !== 6} className="flex-1 min-h-[44px] rounded-xl text-xs font-bold bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">Sign in</button></div>
        </form>
      ) : (
        <button type="button" onClick={go} disabled={busy} className="mx-auto flex items-center justify-center gap-3 w-full max-w-[336px] h-10 rounded bg-[#2f2f2f] text-white text-sm font-medium disabled:opacity-50">
          <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><path fill="#f25022" d="M0 0h10v10H0z" /><path fill="#7fba00" d="M11 0h10v10H11z" /><path fill="#00a4ef" d="M0 11h10v10H0z" /><path fill="#ffb900" d="M11 11h10v10H11z" /></svg>
          {busy ? "Opening Microsoft…" : "Continue with Microsoft"}
        </button>
      )}
      {error && <p className="text-red-400 text-xs text-center mt-2" role="alert">{error}</p>}
    </div>
  );
}

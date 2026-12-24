"use client";
// app/code-private/PrivateClient.js -- Inaya Code at its own address. People arrive from the main site with a one-use ticket behind
// the #. The screen itself is the same InayaCodeView as everywhere else.
import { useCallback, useEffect, useRef, useState } from "react";
import InayaCodeView from "../../components/business/InayaCodeView";
import { btn, danger, ghost, muted, panel } from "../../components/business/inayaCodeStyles";
const post = async (url, body) => { let r; try { r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); } catch { throw new Error("No connection. Check your internet and try again."); } const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || `Request failed (${r.status}).`), { code: d.code }); return d; };
const HERE = "inaya_code_here"; const read = () => { try { return JSON.parse(localStorage.getItem(HERE)); } catch { return null; } };
const MAIN = "https://www.inayanetwork.com";

export default function PrivateClient() {
  const [at, setAt] = useState(null); const [ask, setAsk] = useState(null); const [error, setError] = useState(""); const once = useRef(false);
  const settle = (v) => { localStorage.setItem(HERE, JSON.stringify(v)); setAsk(null); setAt(v); };
  const leave = useCallback(async () => { await post("/api/orgs/code/enter", { leave: true }).catch(() => {}); setAsk(null); setAt({ out: true }); }, []);
  useEffect(() => {
    if (once.current) return; once.current = true;
    (async () => {
      const m = location.hash.match(/^#(org|space)\.([\w-]{43})$/); if (location.hash) history.replaceState(null, "", "/"); const was = read(); if (!m) return setAt(was || { out: true });
      try { const s = await post("/api/orgs/code/enter", { ticket: m[2], kind: m[1] }); const now = { kind: m[1], id: s.place, who: s.who }; if (was?.who === s.who) settle(now); else setAsk(now); } // somebody else's link must not sign you in to their account unnoticed
      catch (e) { setError(e.message); setAt({ out: true }); }
    })();
  }, []);
  return (
    <main className="min-h-screen bg-[var(--inaya-bg)] text-[var(--inaya-text-primary)] font-sans px-4 py-6 md:px-10"><div className="max-w-5xl mx-auto space-y-5">
      <header className="flex flex-wrap items-start gap-3 justify-between"><div><h1 className="text-2xl font-bold">Inaya Code</h1><p className="text-sm">Your code is encrypted on your own device before it reaches us.</p></div>
        {at?.who && <div className="text-sm sm:text-right"><p className="break-all">{at.who}</p><button type="button" className="underline" onClick={leave}>Leave</button></div>}</header>
      {error && <p className={danger} role="alert">{error}</p>}
      {ask ? <section className={panel}><h2 className="font-semibold">Is this you?</h2><p className="text-sm">You are opening Inaya Code as <strong className="break-all">{ask.who}</strong>. If you don&apos;t know this account, press No.</p><div className="flex gap-2"><button type="button" className={btn} onClick={() => settle(ask)}>Yes, continue</button><button type="button" className={ghost} onClick={leave}>No</button></div></section>
        : !at ? <p className={muted}>Loading...</p>
          : at.out ? <section className={panel}><h2 className="font-semibold">Open Inaya Code from your account</h2><p className="text-sm">For your safety this page has no sign-in form. Sign in at Inaya first, then press Open Inaya Code there.</p><p className="text-sm flex flex-wrap gap-4"><a className="underline" href={`${MAIN}/business?view=inayaCode`}>Business OS</a><a className="underline" href={`${MAIN}/code`}>Personal and small teams</a></p></section>
            : at.kind === "space" ? <InayaCodeView orgId={at.id} endpoint="/api/code" idField="spaceId" word="team" onSignedOut={leave} />
              : <InayaCodeView orgId={at.id} onSignedOut={leave} />}
      <footer className={muted}>Check the address above starts with https://code.inayanetwork.com before you open a backup file. Help: support@inayanetwork.com</footer>
    </div></main>
  );
}

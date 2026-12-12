"use client";

// Tablet/PWA SOW, Phase C (update lifecycle). An installed tablet app can stay open for days. When a new release is live, this
// offers "Reload" instead of reloading on its own, and while a sale is in progress or offline sales are still waiting it asks
// staff to finish first. A screen that fails to load because its files belong to an older release (stale chunk) shows the
// same notice instead of a blank screen. Never deletes anything and never forces a reload.
import { useEffect, useState } from "react";

const busy = new Set();
/** Screens mark themselves busy (a cart with items, a form being filled) so the update notice waits for them. */
export function setAppBusy(key, on) { if (on) busy.add(key); else busy.delete(key); if (typeof window !== "undefined") window.dispatchEvent(new Event("inaya-busy")); }

async function serverVersion() {
  try { const r = await fetch("/api/health?v=1", { cache: "no-store" }); if (!r.ok) return null; return (await r.json()).version || null; } catch { return null; }
}

export default function AppUpdateNotice() {
  const [ready, setReady] = useState(false); const [, tick] = useState(0);
  useEffect(() => {
    let first = null; let stop = false;
    const check = async () => { const v = await serverVersion(); if (stop || !v || v === "dev") return; if (!first) first = v; else if (v !== first) setReady(true); };
    check();
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    const t = setInterval(check, 30 * 60 * 1000);
    const stale = (e) => { const m = String(e?.reason?.message || e?.message || ""); if (/ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(m)) setReady(true); };
    const onBusy = () => tick((n) => n + 1);
    document.addEventListener("visibilitychange", onVis); window.addEventListener("error", stale); window.addEventListener("unhandledrejection", stale); window.addEventListener("inaya-busy", onBusy);
    return () => { stop = true; clearInterval(t); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("error", stale); window.removeEventListener("unhandledrejection", stale); window.removeEventListener("inaya-busy", onBusy); };
  }, []);
  if (!ready) return null;
  const waiting = busy.size > 0;
  return (
    <div role="status" className="fixed z-[60] left-1/2 -translate-x-1/2 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] max-w-[92vw] flex flex-wrap items-center gap-3 rounded-xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] shadow-lg px-4 py-3 text-sm">
      <span>{waiting ? "A new version of Inaya is ready. Finish the current sale or form, then reload." : "A new version of Inaya is ready."}</span>
      <button type="button" disabled={waiting} onClick={() => window.location.reload()} className="min-h-[40px] px-4 rounded-lg font-semibold bg-[#00f2fe]/20 text-[#00a7b0] disabled:opacity-40">Reload</button>
      <button type="button" onClick={() => setReady(false)} className="min-h-[40px] px-3 rounded-lg text-[var(--inaya-text-muted)]">Later</button>
    </div>
  );
}

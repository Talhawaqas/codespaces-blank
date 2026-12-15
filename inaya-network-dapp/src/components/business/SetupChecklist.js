"use client";

// src/components/business/SetupChecklist.js -- "Set up your company" (Launch Readiness SOW 1.3). Owner/admin only.
// Every tick comes from the company's real data (src/lib/setupChecklist.js); this panel only shows it, saves the time
// zone, and lets the owner mark optional steps "not needed".

import { useEffect, useMemo, useState } from "react";

const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

export default function SetupChecklist({ orgId, onNavigate }) {
  const [data, setData] = useState(null); const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const [tz, setTz] = useState(browserTz());
  const zones = useMemo(() => { try { return Intl.supportedValuesOf("timeZone"); } catch { return ["UTC", "America/New_York", "Europe/London", "Asia/Dubai", "Asia/Karachi"]; } }, []);
  const load = () => fetch(`/api/orgs/setup-checklist?orgId=${orgId}`).then((r) => r.json()).then((d) => { if (d.error) setError(d.error); else { setData(d); if (d.timeZone) setTz(d.timeZone); } }).catch(() => setError("Could not load the setup checklist."));
  useEffect(() => { load(); }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(action, key) {
    setBusy(key || action); setError("");
    const r = await fetch("/api/orgs/setup-checklist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, action, key }) }).then((x) => x.json()).catch(() => ({ error: "Could not save." }));
    if (r.error) setError(r.error); else setData(r);
    setBusy("");
  }
  async function saveTz() {
    setBusy("timeZone"); setError("");
    const r = await fetch("/api/orgs/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, timeZone: tz }) }).then((x) => x.json()).catch(() => ({ error: "Could not save." }));
    if (r.error) setError(r.error); else await load();
    setBusy("");
  }

  if (!data) return error ? <p className="text-sm text-red-400" role="alert">{error}</p> : null;
  if (data.hidden) return <button type="button" className="text-xs underline text-[var(--inaya-text-muted)]" onClick={() => act("show")}>Show the setup checklist ({data.finished} of {data.total} done)</button>;

  return (
    <section aria-labelledby="setup-title" className="rounded-xl border border-[var(--inaya-overlay-10)] bg-[var(--inaya-overlay-5)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="setup-title" className="font-bold">{data.complete ? "Your company is set up" : "Set up your company"}</h3>
          <p className="text-[13px] text-[var(--inaya-text-muted)]">{data.finished} of {data.total} done. Ticks update by themselves as you work.</p>
        </div>
        <button type="button" className="text-xs underline text-[var(--inaya-text-muted)]" onClick={() => act("hide")} disabled={!!busy}>Hide</button>
      </div>
      <div className="h-1.5 rounded bg-[var(--inaya-overlay-10)]" aria-hidden="true"><div className="h-1.5 rounded bg-[var(--inaya-accent,#00f2fe)]" style={{ width: `${Math.round((data.finished / data.total) * 100)}%` }} /></div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <ol className="space-y-2">
        {data.steps.map((s) => (
          <li key={s.key} className="flex flex-wrap items-start gap-2 text-sm">
            <span aria-hidden="true" className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs ${s.done ? "border-emerald-500 bg-emerald-500 text-white" : s.skipped ? "border-[var(--inaya-overlay-10)] text-[var(--inaya-text-muted)]" : "border-[var(--inaya-overlay-10)]"}`}>{s.done ? "✓" : s.skipped ? "–" : ""}</span>
            <div className="min-w-0 flex-1">
              <p className={s.done || s.skipped ? "text-[var(--inaya-text-muted)]" : "font-medium"}>{s.label}<span className="sr-only">{s.done ? " (done)" : s.skipped ? " (not needed)" : " (to do)"}</span></p>
              {!s.done && !s.skipped && <p className="text-xs text-[var(--inaya-text-muted)]">{s.why}</p>}
              {s.key === "timeZone" && !s.done && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor="setup-tz">Time zone</label>
                  <select id="setup-tz" value={tz} onChange={(e) => setTz(e.target.value)} className="rounded border border-[var(--inaya-overlay-10)] bg-transparent px-2 py-1 text-sm max-w-[16rem]">
                    {zones.map((z) => <option key={z} value={z}>{z}</option>)}
                  </select>
                  <button type="button" onClick={saveTz} disabled={!!busy} className="rounded border border-[var(--inaya-overlay-10)] px-2 py-1 text-xs font-semibold">{busy === "timeZone" ? "Saving…" : "Save time zone"}</button>
                </div>
              )}
            </div>
            {!s.done && !s.skipped && s.key !== "timeZone" && onNavigate && <button type="button" className="rounded border border-[var(--inaya-overlay-10)] px-2 py-1 text-xs font-semibold" onClick={() => onNavigate(s.view)}>Open</button>}
            {!s.done && s.skippable && <button type="button" className="text-xs underline text-[var(--inaya-text-muted)]" disabled={!!busy} onClick={() => act(s.skipped ? "unskip" : "skip", s.key)}>{s.skipped ? "Undo" : "Not needed"}</button>}
          </li>
        ))}
      </ol>
    </section>
  );
}

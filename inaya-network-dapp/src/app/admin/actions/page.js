"use client";

// app/admin/actions/page.js -- Action Inbox pilots: who takes part, what needs attention, and one action by its number.
import { useCallback, useEffect, useState } from "react";

const input = "bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[12px] w-full"; const btn = "px-3 py-1.5 rounded text-[12px] font-bold disabled:opacity-40"; const primary = `${btn} bg-[#22d3ee] text-black`; const ghost = `${btn} border border-white/15 text-[#cbd5e1] hover:bg-white/5`;
const card = "bg-[#090d16]/80 border border-white/5 rounded-xl p-4 space-y-3"; const mu = "text-[12px] text-[#94a3b8]"; const when = (s) => (s ? new Date(s).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
const MODES = { OBSERVE: "observe", RECOMMEND: "recommend", APPROVE: "approve", POLICY: "by a rule" };
async function api(query, body) { const res = await fetch(`/api/admin/actions${query || ""}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" }); const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || `Request failed (${res.status}).`); return d; }

export default function AdminActionsPage() {
  const [s, setS] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); const [n, setN] = useState({ company: "", agreedBy: "" }); const [look, setLook] = useState({ company: "", q: "" }); const [found, setFound] = useState(null); const [open, setOpen] = useState(null);
  const load = useCallback(async () => { try { setS(await api()); } catch (e) { setErr(e.message); } }, []); useEffect(() => { load(); }, [load]);
  const act = async (fn, done) => { setErr(""); setMsg(""); setBusy(true); try { const r = await fn(); if (done) setMsg(done(r)); await load(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return (
    <div className="space-y-6 max-w-4xl">
      <div><h1 className="text-xl font-black text-white">Action Inbox pilots</h1><p className={`${mu} mt-1`}>Starting a pilot only makes the Action Inbox appear for that company. Every workflow stays off until its owner turns it on. You see counts and states here, never the company&apos;s records.</p></div>
      {err && <p className="text-red-300 text-[12px]" role="alert">{err}</p>}{msg && <p className="text-emerald-300 text-[12px]" role="status">{msg}</p>}
      <form className={card} onSubmit={(e) => { e.preventDefault(); act(() => api("", { ...n, enabled: true }), (r) => { setN({ company: "", agreedBy: "" }); return `${r.company.name} takes part now.`; }); }}>
        <h2 className="text-white font-bold text-sm">Start a pilot</h2>
        <div className="grid sm:grid-cols-2 gap-3"><label className={mu}>Company id or owner email<input className={`${input} mt-1`} required value={n.company} onChange={(e) => setN({ ...n, company: e.target.value })} /></label><label className={mu}>Who at the company agreed<input className={`${input} mt-1`} required value={n.agreedBy} onChange={(e) => setN({ ...n, agreedBy: e.target.value })} /></label></div>
        <button className={primary} disabled={busy}>Start the pilot</button>
      </form>
      <section className={card}>
        <h2 className="text-white font-bold text-sm">Companies ({s?.companies.length ?? "…"})</h2>{s && <p className={mu}>{s.demoCopies} demo {s.demoCopies === 1 ? "copy has" : "copies have"} it too.</p>}
        {s && !s.companies.length ? <p className={mu}>No company takes part yet.</p> : <ul className="divide-y divide-white/5">{(s?.companies || []).map((x) => <li key={x.orgId} className="py-3 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2"><b className="text-white text-[13px] flex-1 min-w-[180px]">{x.name}</b><span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${!x.on ? "text-[#94a3b8] border-white/15" : x.attention ? "text-red-300 border-red-400/40" : "text-emerald-300 border-emerald-400/40"}`}>{!x.on ? "Off" : x.attention ? "Needs attention" : x.stopped ? "Stopped by the company" : "Running"}</span>
            <button type="button" className={ghost} onClick={() => setOpen(open === x.orgId ? null : x.orgId)} aria-expanded={open === x.orgId}>{open === x.orgId ? "Less" : "Results"}</button>{x.how === "pilot" && <button type="button" className={ghost} disabled={busy} onClick={() => { if (x.on ? window.confirm(`End the pilot for ${x.name}? New work stops at once. Their records stay.`) : true) act(() => api("", { company: x.orgId, enabled: !x.on, agreedBy: x.agreedBy || "" }), () => (x.on ? "Pilot ended." : "Pilot started again.")); }}>{x.on ? "End pilot" : "Start again"}</button>}</div>
          <p className={mu}>{x.level}{x.how === "pilot" && x.agreedBy ? ` · agreed by ${x.agreedBy}, ${when(x.since)}` : ""} · {Object.keys(x.modes).length ? Object.entries(x.modes).map(([k, v]) => `${v} ${MODES[k]}`).join(", ") : "every workflow off"} · {x.modules.on} of {x.modules.of} modules on · checked {when(x.lastCheckedAt)}</p>
          <p className={mu}>{x.health.waiting} waiting{x.health.oldestWaitingHours !== null ? ` (oldest ${x.health.oldestWaitingHours} h)` : ""} · {x.health.uncertain + x.health.stuck} to reconcile · {x.health.failed} failed · {x.duplicates} duplicates · {x.volume.scans} checks and {x.volume.recordsChecked} records in 30 days · AI {x.volume.aiCalls} requests, {x.volume.aiTokensIn + x.volume.aiTokensOut} tokens</p>
          {open === x.orgId && (!x.workflows.length ? <p className={mu}>Nothing found yet.</p> : <div className="overflow-x-auto"><table className="w-full text-[12px] text-[#cbd5e1]"><thead><tr className="text-left text-[#64748b]">{["Workflow", "Found", "Observed", "Approved", "By a rule", "Dismissed", "Accepted", "Done well", "Not fixed"].map((h) => <th key={h} className="py-1 pr-2">{h}</th>)}</tr></thead><tbody>{x.workflows.map((w) => <tr key={w.workflow} className="border-t border-white/5"><td className="py-1 pr-2">{w.label}{Object.keys(w.reasons).length ? <span className="block text-[#94a3b8]">{Object.entries(w.reasons).map(([r, c]) => `${r} (${c})`).join(", ")}</span> : null}</td><td>{w.found}</td><td>{w.observed}</td><td>{w.approved}</td><td>{w.automatic}</td><td>{w.dismissed}</td><td>{w.acceptance === null ? "–" : `${w.acceptance}%`}</td><td>{w.achieved}</td><td>{w.notAchieved}</td></tr>)}</tbody></table></div>)}
        </li>)}</ul>}
      </section>
      <form className={card} onSubmit={(e) => { e.preventDefault(); setFound(null); act(async () => setFound(await api(`?company=${encodeURIComponent(look.company)}&q=${encodeURIComponent(look.q)}`))); }}>
        <h2 className="text-white font-bold text-sm">Look up one action</h2>
        <div className="grid sm:grid-cols-2 gap-3"><label className={mu}>Company id or owner email<input className={`${input} mt-1`} required value={look.company} onChange={(e) => setLook({ ...look, company: e.target.value })} /></label><label className={mu}>Action, transfer or request number<input className={`${input} mt-1`} required value={look.q} onChange={(e) => setLook({ ...look, q: e.target.value })} /></label></div>
        <button className={primary} disabled={busy}>Look up</button>
        {found && (!found.items.length ? <p className={mu}>Nothing with that number at {found.company}.</p> : found.items.map((a) => <div key={`${a.number}-${a.version}`} className="border-t border-white/5 pt-2 space-y-1"><p className="text-white text-[13px] font-bold">{a.number} version {a.version}: {a.workflow}</p><p className={mu}>{a.state.toLowerCase()}{a.outcome ? ` · ${a.outcome}` : ""}{a.receipt ? ` · made ${a.receipt.number}` : " · made no record"}{a.error ? ` · ${a.error.code}` : ""} · {a.attempts} {a.attempts === 1 ? "attempt" : "attempts"}{a.operationId ? ` · operation ${a.operationId}` : ""}</p><ul className={mu}>{a.history.map((h, i) => <li key={i}>{when(h.at)} · {h.event.toLowerCase().replace(/_/g, " ")} · {h.by}</li>)}</ul></div>))}
      </form>
    </div>
  );
}

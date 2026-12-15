"use client";

// app/admin/status/page.js -- founder controls for the public /status page: set each area's state, post and resolve
// incident / maintenance notes. Everything written here is public; never paste hosts, error text or customer names.
import { useCallback, useEffect, useState } from "react";

const input = "bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[12px]";
const btn = "px-3 py-1.5 rounded text-[12px] font-bold disabled:opacity-40";
const ghost = `${btn} border border-white/15 text-[#cbd5e1] hover:bg-white/5`;
const STATES = [["operational", "Working normally"], ["degraded", "Slower / partly unavailable"], ["outage", "Not available"]];

async function api(body) {
  const res = await fetch("/api/admin/status", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

export default function AdminStatusPage() {
  const [s, setS] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState("incident"); const [title, setTitle] = useState(""); const [body, setBody] = useState(""); const [areas, setAreas] = useState([]);
  const load = useCallback(async () => { setErr(""); try { setS(await api()); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (payload, done) => { setErr(""); setMsg(""); setBusy(true); try { await api(payload); setMsg(done); await load(); return true; } catch (e) { setErr(e.message); return false; } finally { setBusy(false); } };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-xl font-black text-white">Public status page</h1>
        <p className="text-[12px] text-[#94a3b8] mt-1">Everything here is shown to anyone on <a className="underline" href="/status" target="_blank">/status</a>. Write plain words for customers. Never include hosts, error messages or customer names. If the database stops answering, Business OS and POS sync show &quot;slower&quot; automatically.</p>
      </div>
      {err ? <p className="text-red-300 text-[12px]" role="alert">{err}</p> : null}
      {msg ? <p className="text-emerald-300 text-[12px]" role="status">{msg}</p> : null}
      <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4">
        <h2 className="text-white font-bold text-sm mb-3">Areas</h2>
        {(s?.areas || []).map((a) => (
          <div key={a.key} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-white/5 last:border-0">
            <span className="text-[13px] text-[#e2e8f0]">{a.label}{s.stored?.[a.key]?.at ? <span className="text-[11px] text-[#64748b]"> · set {new Date(s.stored[a.key].at).toLocaleString()}</span> : null}</span>
            <select aria-label={`State for ${a.label}`} className={input} disabled={busy} value={s.stored?.[a.key]?.state || "operational"} onChange={(e) => run({ action: "set_area", area: a.key, state: e.target.value }, "Saved.")}>
              {STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        ))}
      </section>
      <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 space-y-2">
        <h2 className="text-white font-bold text-sm">Post a note</h2>
        <div className="flex gap-2 flex-wrap">
          <select aria-label="Kind" className={input} value={kind} onChange={(e) => setKind(e.target.value)}><option value="incident">Incident</option><option value="maintenance">Planned maintenance</option></select>
          <input aria-label="Title" className={`${input} flex-1 min-w-[200px]`} maxLength={120} placeholder="Short title, e.g. Slow invoice loading" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <textarea aria-label="Details" className={`${input} w-full h-20`} maxLength={1500} placeholder="What customers notice and what we're doing about it" value={body} onChange={(e) => setBody(e.target.value)} />
        <div className="flex flex-wrap gap-3 text-[12px] text-[#cbd5e1]">
          {(s?.areas || []).map((a) => (
            <label key={a.key} className="flex items-center gap-1"><input type="checkbox" checked={areas.includes(a.key)} onChange={(e) => setAreas((p) => (e.target.checked ? [...p, a.key] : p.filter((x) => x !== a.key)))} />{a.label.split(" (")[0]}</label>
          ))}
        </div>
        <button className={`${btn} bg-[#00f2fe] text-black`} disabled={busy || !title.trim()} onClick={async () => { if (await run({ action: "add_note", kind, title, body, areas }, "Posted. It's now public.")) { setTitle(""); setBody(""); setAreas([]); } }}>Post publicly</button>
      </section>
      <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4">
        <h2 className="text-white font-bold text-sm mb-3">Notes ({s?.allNotes?.length || 0})</h2>
        {(s?.allNotes || []).map((n) => (
          <div key={n.id} className="py-2 border-b border-white/5 last:border-0">
            <p className="text-[13px] text-white font-bold">{n.title} <span className="text-[11px] font-normal text-[#94a3b8]">{n.kind} · {n.resolvedAt ? "resolved" : "ongoing"} · {new Date(n.startedAt).toLocaleString()}</span></p>
            {n.body ? <p className="text-[12px] text-[#cbd5e1]">{n.body}</p> : null}
            <div className="flex gap-2 mt-1">
              <button className={ghost} disabled={busy} onClick={() => run({ action: "update_note", id: n.id, resolve: !n.resolvedAt }, n.resolvedAt ? "Reopened." : "Marked resolved.")}>{n.resolvedAt ? "Reopen" : "Mark resolved"}</button>
              <button className={ghost} disabled={busy} onClick={() => { if (window.confirm("Delete this note from the public page?")) run({ action: "delete_note", id: n.id }, "Deleted."); }}>Delete</button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

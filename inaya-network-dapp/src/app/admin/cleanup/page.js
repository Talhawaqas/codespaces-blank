"use client";

// app/admin/cleanup/page.js -- Founder cleanup tools (13 Dec 2026): free Filebase space by deleting files nothing uses,
// and delete internal / test companies. Every delete needs the exact count or the exact company name typed in.
// Everything goes through /api/admin/cleanup; the server re-checks each file and company before deleting.

import { useCallback, useEffect, useMemo, useState } from "react";

const input = "bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[12px]";
const btn = "px-3 py-1.5 rounded text-[12px] font-bold disabled:opacity-40";
const ghost = `${btn} border border-white/15 text-[#cbd5e1] hover:bg-white/5`;
const danger = `${btn} border border-red-400/40 text-red-300 hover:bg-red-500/10`;
const TONE = { unused: "text-amber-300", in_use: "text-emerald-300", recent: "text-sky-300", unchecked: "text-[#94a3b8]" };
const SHORT = { unused: "No longer used", in_use: "In use", recent: "Added today", unchecked: "Not checked" };
const mb = (b) => `${(b / 1048576).toFixed(b < 1048576 ? 2 : 1)} MB`;

async function api(url, body) {
  const res = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}
const Card = ({ label, value, tone = "text-white" }) => <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-3"><p className="text-[#94a3b8] text-[11px]">{label}</p><p className={`text-xl font-bold ${tone}`}>{value}</p></div>;

function StorageSection() {
  const [rep, setRep] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("unused"); const [picked, setPicked] = useState(() => new Set()); const [confirm, setConfirm] = useState("");
  const load = useCallback(async () => { setErr(""); setBusy(true); try { setRep(await api("/api/admin/cleanup?view=storage")); setPicked(new Set()); setConfirm(""); } catch (e) { setErr(e.message); } finally { setBusy(false); } }, []);
  useEffect(() => { load(); }, [load]);
  const rows = useMemo(() => (rep?.rows || []).filter((r) => !filter || r.status === filter).sort((a, b) => String(a.lastModified).localeCompare(String(b.lastModified))), [rep, filter]);
  const toggle = (k) => setPicked((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const unusedKeys = (rep?.rows || []).filter((r) => r.status === "unused").map((r) => r.key);

  async function remove() {
    setErr(""); setMsg(""); setBusy(true);
    try {
      const r = await api("/api/admin/cleanup", { action: "delete_unused", keys: [...picked], confirmCount: Number(confirm) });
      setMsg(`Deleted ${r.deleted} file${r.deleted === 1 ? "" : "s"}.${r.skipped ? ` Kept ${r.skipped}: ${r.skippedReason}` : ""}${r.failed ? ` ${r.failed} could not be deleted; try again.` : ""}`);
      await load();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  const s = rep?.summary;
  return (
    <section className="space-y-3">
      <h2 className="text-white text-lg font-bold">Filebase space</h2>
      <p className="text-[#94a3b8] text-[13px]">{rep?.limit ? `The Filebase plan holds ${rep.limit} files. When it is full, every upload in the app fails.` : "Filebase is on a paid plan, so there is no file-count cap. Deleting unused files only saves storage cost."} Only files that nothing in Inaya uses can be deleted. Files this page cannot check are always kept.</p>
      {err && <p className="text-red-300 text-[13px]" role="alert">{err}</p>}
      {msg && <p className="text-emerald-300 text-[13px]" role="status">{msg}</p>}
      {s && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <Card label={rep.limit ? `Files used of ${rep.limit}` : `Files stored${rep.totalBytes ? ` (${(rep.totalBytes / 1048576).toFixed(1)} MB)` : ""}`} value={rep.total} tone={rep.limit && rep.total >= rep.limit ? "text-red-300" : "text-white"} />
          <Card label="No longer used" value={s.unused} tone={TONE.unused} /><Card label="In use" value={s.in_use} tone={TONE.in_use} />
          <Card label="Added today" value={s.recent} tone={TONE.recent} /><Card label="Not checked" value={s.unchecked} />
        </div>
      )}
      {rep?.buckets?.length > 0 && (
        <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-3 text-[13px] text-[#cbd5e1] space-y-1">
          <p className="text-white font-bold">Every bucket on this Filebase account{rep.accountFiles != null ? `: ${rep.accountFiles} files in total` : ""}</p>
          {rep.buckets.map((b) => <p key={b.name}>{b.name}{b.current ? " (the app's bucket)" : ""}: {b.files == null ? "could not be read" : `${b.files} files`}</p>)}
          <p className="text-[#94a3b8] text-[12px]">Filebase counts every file in every bucket towards the 500. Files in other buckets are not used by the app and are not deleted from this page.</p>
        </div>
      )}
      {rep?.groups?.length > 0 && (
        <div className="overflow-x-auto bg-[#090d16]/80 border border-white/5 rounded-xl">
          <table className="w-full text-[12px] text-[#cbd5e1]">
            <thead className="text-[#94a3b8] text-left"><tr>{["What the files are", "Files", "Size", "Status"].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
            <tbody>{rep.groups.map((g) => <tr key={g.group} className="border-t border-white/5"><td className="p-2 text-white">{g.group}{g.examples?.length > 0 && <span className="block font-mono text-[10px] text-[#94a3b8] break-all">{g.examples.join(" · ")}</span>}</td><td className="p-2">{g.files}</td><td className="p-2 whitespace-nowrap">{mb(g.bytes)}</td><td className="p-2">{Object.entries(g.statuses).map(([k, v]) => `${SHORT[k]} ${v}`).join(" · ")}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-[11px] text-[#94a3b8]">Show<br /><select className={input} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">All</option>{Object.entries(SHORT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button className={ghost} onClick={load} disabled={busy}>Refresh</button>
        <button className={ghost} onClick={() => setPicked(new Set(unusedKeys))} disabled={!unusedKeys.length}>Tick all no longer used ({unusedKeys.length})</button>
        <button className={ghost} onClick={() => setPicked(new Set())} disabled={!picked.size}>Clear ticks</button>
      </div>
      {picked.size > 0 && (
        <div className="flex flex-wrap gap-2 items-end bg-red-500/5 border border-red-400/20 rounded-xl p-3">
          <p className="text-[#cbd5e1] text-[13px] w-full">You ticked <b className="text-white">{picked.size}</b> file{picked.size === 1 ? "" : "s"} ({mb((rep?.rows || []).filter((r) => picked.has(r.key)).reduce((a, r) => a + r.size, 0))}). Deleting cannot be undone. Type {picked.size} to confirm.</p>
          <input className={input} inputMode="numeric" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={String(picked.size)} aria-label="Number of files to delete" />
          <button className={danger} onClick={remove} disabled={busy || Number(confirm) !== picked.size}>Delete {picked.size} file{picked.size === 1 ? "" : "s"}</button>
        </div>
      )}
      <div className="overflow-x-auto bg-[#090d16]/80 border border-white/5 rounded-xl">
        <table className="w-full text-[12px] text-[#cbd5e1]">
          <thead className="text-[#94a3b8] text-left"><tr>{["", "File", "What", "Status", "Size", "Added"].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
          <tbody>{rows.slice(0, 1000).map((r) => (
            <tr key={r.key} className="border-t border-white/5">
              <td className="p-2">{r.status === "unused" && <input type="checkbox" checked={picked.has(r.key)} onChange={() => toggle(r.key)} aria-label={`Tick ${r.key}`} />}</td>
              <td className="p-2 font-mono text-[11px] break-all max-w-[420px]">{r.key}</td>
              <td className="p-2 text-[#94a3b8]">{r.group}</td>
              <td className={`p-2 ${TONE[r.status]}`} title={rep.statusLabels[r.status]}>{SHORT[r.status]}{r.deletedRecords ? " (file deleted)" : ""}</td>
              <td className="p-2 whitespace-nowrap">{mb(r.size)}</td>
              <td className="p-2 whitespace-nowrap">{String(r.lastModified || "").slice(0, 10)}</td>
            </tr>
          ))}</tbody>
        </table>
        {rep && !rows.length && <p className="p-3 text-[#94a3b8] text-[13px]">Nothing to show.</p>}
      </div>
    </section>
  );
}

function CompaniesSection() {
  const [list, setList] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState(null); const [confirm, setConfirm] = useState(""); const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState(() => new Set()); const [bulkConfirm, setBulkConfirm] = useState("");
  const load = useCallback(async () => { setErr(""); try { setList((await api("/api/admin/cleanup?view=companies")).companies); setPicked(new Set()); setBulkConfirm(""); } catch (e) { setErr(e.message); } }, []);
  const toggle = (id) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  async function removeMany() {
    setErr(""); setMsg(""); setBusy(true);
    try { const r = await api("/api/admin/cleanup", { action: "delete_companies", orgIds: [...picked], confirmCount: Number(bulkConfirm) }); setMsg(`Deleted ${r.deleted} compan${r.deleted === 1 ? "y" : "ies"} (${r.records} records).${r.skipped ? ` Kept ${r.skipped} that are not test companies.` : ""} ${r.note || ""}`); setPreview(null); await load(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { load(); }, [load]);
  async function open(c) { setErr(""); setMsg(""); setConfirm(""); try { setPreview(await api(`/api/admin/cleanup?view=company&orgId=${c.orgId}`)); } catch (e) { setErr(e.message); } }
  async function remove() {
    setErr(""); setBusy(true);
    try { const r = await api("/api/admin/cleanup", { action: "delete_company", orgId: preview.orgId, confirmName: confirm }); setMsg(`Deleted "${preview.name}": ${r.records} records. ${r.note}`); setPreview(null); await load(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <section className="space-y-3">
      <h2 className="text-white text-lg font-bold">Test companies</h2>
      <p className="text-[#94a3b8] text-[13px]">Only companies whose owner uses inayanetwork.com or a reserved test domain are listed. Inaya&apos;s support desk is never listed. Deleting removes the company and every record that carries its id.</p>
      {err && <p className="text-red-300 text-[13px]" role="alert">{err}</p>}
      {msg && <p className="text-emerald-300 text-[13px]" role="status">{msg}</p>}
      {list?.length > 0 && (
        <div className="flex flex-wrap gap-2 items-end">
          <span className="text-[13px] text-[#cbd5e1]">{list.length} test compan{list.length === 1 ? "y" : "ies"}</span>
          <button className={ghost} onClick={() => setPicked(new Set(list.map((c) => c.orgId)))}>Tick all ({list.length})</button>
          <button className={ghost} onClick={() => setPicked(new Set())} disabled={!picked.size}>Clear ticks</button>
        </div>
      )}
      {picked.size > 0 && (
        <div className="flex flex-wrap gap-2 items-end bg-red-500/5 border border-red-400/20 rounded-xl p-3">
          <p className="text-[#cbd5e1] text-[13px] w-full">You ticked <b className="text-white">{picked.size}</b> compan{picked.size === 1 ? "y" : "ies"}. Each is checked again before deleting. This cannot be undone. Type {picked.size} to confirm.</p>
          <input className={input} inputMode="numeric" value={bulkConfirm} onChange={(e) => setBulkConfirm(e.target.value)} placeholder={String(picked.size)} aria-label="Number of companies to delete" />
          <button className={danger} onClick={removeMany} disabled={busy || Number(bulkConfirm) !== picked.size}>Delete {picked.size} compan{picked.size === 1 ? "y" : "ies"}</button>
        </div>
      )}
      <div className="bg-[#090d16]/80 border border-white/5 rounded-xl divide-y divide-white/5">
        {(list || []).map((c) => (
          <div key={c.orgId} className="p-3 flex flex-wrap items-center gap-2 text-[13px] text-[#cbd5e1]">
            <input type="checkbox" className="h-5 w-5" checked={picked.has(c.orgId)} onChange={() => toggle(c.orgId)} aria-label={`Tick ${c.name} ${c.ownerEmail}`} />
            <span className="text-white font-bold">{c.name}</span><span className="text-[#94a3b8]">{c.ownerEmail}</span><span className="text-[#94a3b8]">{String(c.createdAt || "").slice(0, 10)}</span>
            <button className={`${ghost} ml-auto`} onClick={() => open(c)}>Review delete</button>
          </div>
        ))}
        {list && !list.length && <p className="p-3 text-[#94a3b8] text-[13px]">No test companies.</p>}
      </div>
      {preview && (
        <div className="bg-red-500/5 border border-red-400/20 rounded-xl p-3 space-y-2 text-[13px] text-[#cbd5e1]">
          <p>Deleting <b className="text-white">{preview.name}</b> ({preview.ownerEmail}) removes <b className="text-white">{preview.records}</b> records: {preview.collections.map((c) => `${c.name} ${c.count}`).join(", ") || "none besides the company itself"}. This cannot be undone.</p>
          <p>Type the company name exactly to confirm.</p>
          <div className="flex flex-wrap gap-2">
            <input className={`${input} min-w-[260px]`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={preview.name} aria-label="Company name" />
            <button className={danger} onClick={remove} disabled={busy || confirm.trim() !== preview.name.trim()}>Delete company</button>
            <button className={ghost} onClick={() => setPreview(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

export default function CleanupPage() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-white text-2xl font-bold">Cleanup</h1>
        <p className="text-[#94a3b8] text-[13px]">Free storage space and remove test companies. Nothing is deleted until you confirm.</p>
      </div>
      <StorageSection />
      <CompaniesSection />
    </div>
  );
}

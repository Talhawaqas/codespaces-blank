"use client";
// src/components/business/ui/PickDialog.js -- choose something from a list instead of typing its ID. Opens with the newest documents,
// and searches by name. It reads the company's own search, which only returns documents the signed-in person can already open.
// `load(q)` may be given to list something else: it returns [{ id, name, note }].

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Modal from "./Modal";

async function findDocuments(orgId, q) {
  const r = await fetch(`/api/orgs/search?orgId=${encodeURIComponent(orgId)}&recent=1&q=${encodeURIComponent(q.length >= 2 ? q : "")}`, { credentials: "include" });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Search failed.");
  return (j.results || []).filter((x) => x.entityType === "document").map((x) => ({ id: x.id, name: x.title, size: x.sizeBytes || 0 }));
}

export default function PickDialog({ orgId, onPick, onClose, title = "Choose a document", placeholder = "Search your documents by name", empty = "No documents here yet. Upload one in Documents first.", note = null, chosen = [], load = null }) {
  const [q, setQ] = useState(""); const [rows, setRows] = useState(null); const [err, setErr] = useState(""); const reader = useRef(load); reader.current = load;
  useEffect(() => {
    let live = true; const t = setTimeout(async () => {
      setErr("");
      try { const got = await (reader.current ? reader.current(q.trim()) : findDocuments(orgId, q.trim())); if (live) setRows(got); } catch (e) { if (live) { setErr(e.message); setRows([]); } }
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, orgId]);
  const box = (
    <div className="bw relative z-[95]" onClick={(e) => e.stopPropagation()}><Modal title={title} onClose={onClose}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} placeholder={placeholder} aria-label={placeholder} className="w-full bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)]" />
      <div className="mt-2 max-h-72 overflow-auto">
        {err && <p className="text-xs text-red-400 p-2" role="alert">{err}</p>}
        {rows === null && !err && <p className="text-xs text-[var(--inaya-text-muted)] p-2">Loading…</p>}
        {rows?.length === 0 && !err && <p className="text-xs text-[var(--inaya-text-muted)] p-2">{q.trim().length >= 2 ? "Nothing matches." : empty}</p>}
        {(rows || []).map((r) => { const has = chosen.includes(r.id); return <button type="button" key={r.id} disabled={has} className="block w-full text-left px-2 py-2.5 rounded-lg hover:bg-[var(--inaya-overlay-5)] text-sm text-[var(--inaya-text-primary)] break-words disabled:opacity-50" onClick={() => onPick(r)}>{r.name}{(r.note || has) && <span className="block text-[11px] text-[var(--inaya-text-muted)]">{has ? "Already chosen" : r.note}</span>}</button>; })}
      </div>
      {note && <p className="text-[11px] text-[var(--inaya-text-muted)] mt-2">{note}</p>}
    </Modal></div>
  );
  return typeof document === "undefined" ? null : createPortal(box, document.body);
}

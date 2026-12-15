"use client";

// app/admin/founders-journey/page.js -- The Founder's Journey: a private, evidence-backed history of building Inaya.
// Founders only (curator + readers granted by the curator); every call goes through /api/admin/founders-journey,
// which checks the personal sign-in, MFA and grant on the server. Nothing here invents dates, dialogue or feelings:
// every milestone shows its evidence, and "As of a date" shows only what existed by then.

import { useCallback, useEffect, useState } from "react";

const API = "/api/admin/founders-journey";
const input = "bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[13px]";
const btn = "px-3 py-2 rounded text-[13px] font-bold disabled:opacity-40 min-h-[40px]";
const primary = `${btn} bg-[#7c3aed] text-white hover:bg-[#6d28d9]`;
const ghost = `${btn} border border-white/15 text-[#cbd5e1] hover:bg-white/5`;
const danger = `${btn} border border-red-400/40 text-red-300 hover:bg-red-500/10`;
const panel = "bg-[#090d16]/80 border border-white/5 rounded-xl p-4";
const muted = "text-[#94a3b8] text-[13px]";
const EVIDENCE = { contemporaneous: "Written at the time", recollection: "Founder recollection", inferred: "Inferred order", unverified: "Not verified", conflicting: "Sources disagree" };
const PRECISION = { day: "", month: " (month only)", year: " (year only)", range: " (date range)", unknown: "Date unknown" };

async function api(params, body) {
  const url = body ? API : `${API}?${new URLSearchParams(params)}`;
  const res = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status}).`), { status: res.status });
  return data;
}
const fmtDate = (d, precision = "day") => {
  if (!d) return "Date unknown";
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  if (precision === "year") return String(y);
  if (precision === "month") return dt.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const Label = ({ children, tone = "text-[#cbd5e1]" }) => <span className={`inline-block text-[11px] px-2 py-0.5 rounded border border-white/10 ${tone}`}>{children}</span>;

// ------------------------------------------------------------------ reader
function ViewControls({ view, setView }) {
  return (
    <div className="flex flex-wrap gap-2 items-end" role="group" aria-label="How to read the history">
      <button className={view.mode === "archive" ? primary : ghost} aria-pressed={view.mode === "archive"} onClick={() => setView({ mode: "archive", cutoff: null })}>Everything</button>
      <button className={view.mode === "chronological" ? primary : ghost} aria-pressed={view.mode === "chronological"} onClick={() => setView({ mode: "chronological", cutoff: view.cutoff || "2026-07-31" })}>As of a date</button>
      {view.mode === "chronological" && (
        <label className={muted}>Show only what existed by
          <input type="date" className={`${input} ml-2`} value={view.cutoff || ""} min="2026-07-01" onChange={(e) => e.target.value && setView({ mode: "chronological", cutoff: e.target.value })} />
        </label>
      )}
    </div>
  );
}

function Evidence({ ev, onOpenSource }) {
  return (
    <li className="border-t border-white/5 pt-3">
      <div className="flex flex-wrap gap-2 items-center mb-1">
        <Label tone={ev.relation === "conflicts" ? "text-amber-300" : ev.relation === "supports" ? "text-emerald-300" : "text-[#cbd5e1]"}>{ev.relation === "supports" ? "Supports" : ev.relation === "conflicts" ? "Conflicts" : "Context"}</Label>
        <Label>{EVIDENCE[ev.evidenceClass] || ev.evidenceClass}</Label>
        {ev.branch === "alternate" && <Label tone="text-amber-300">Edited or regenerated reply</Label>}
        <span className={muted}>{ev.localDate ? fmtDate(ev.localDate) : "Date unknown"} · {ev.sourceTitle} · version {ev.sourceVersion} · {ev.locator}</span>
      </div>
      {ev.note && <p className="text-[#cbd5e1] text-[13px] italic mb-1">Curator note: {ev.note}</p>}
      <blockquote className="whitespace-pre-wrap text-white text-[14px] bg-black/20 border-l-2 border-[#7c3aed] px-3 py-2 rounded">{ev.body}</blockquote>
      <p className={`${muted} mt-1`}>Original wording after redaction. <button className="underline" onClick={() => onOpenSource(ev.sourceId)}>Open the whole source</button></p>
    </li>
  );
}

function SourceViewer({ id, view, onClose }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(""); const [showAlt, setShowAlt] = useState(false);
  useEffect(() => { setData(null); setErr(""); api({ view: "source", id, mode: view.mode, ...(view.cutoff ? { cutoff: view.cutoff } : {}) }).then(setData, (e) => setErr(e.message)); }, [id, view]);
  if (err) return <div className={panel}><p className="text-red-300 text-[13px]">{err}</p><button className={ghost} onClick={onClose}>Back</button></div>;
  if (!data) return <div className={panel}><p className={muted}>Loading…</p></div>;
  const shown = data.excerpts.filter((e) => showAlt || e.branch === "canonical");
  return (
    <section className={panel} aria-label="Source">
      <div className="flex flex-wrap justify-between gap-2 mb-3">
        <div><h2 className="text-white text-lg font-bold">{data.source.title}</h2><p className={muted}>{fmtDate(data.source.sourceDate)} · version {data.source.version} · {data.excerpts.length} entries{view.mode === "chronological" ? ` up to ${fmtDate(view.cutoff)}` : ""}</p></div>
        <div className="flex gap-2"><label className={muted}><input type="checkbox" checked={showAlt} onChange={(e) => setShowAlt(e.target.checked)} /> Show edited or regenerated replies</label><button className={ghost} onClick={onClose}>Back</button></div>
      </div>
      {!shown.length && <p className={muted}>Nothing in this source is dated on or before this point.</p>}
      <ol className="space-y-2">
        {shown.map((e) => (
          <li key={e.id} className={`rounded p-2 ${e.branch === "alternate" ? "bg-amber-500/5 border border-amber-400/20" : "bg-black/20"}`}>
            <p className={muted}>{e.role} · {e.localDate ? fmtDate(e.localDate) : "Date unknown"} · {e.locator}{e.branch === "alternate" ? " · edited or regenerated" : ""}</p>
            <p className="whitespace-pre-wrap text-white text-[14px]">{e.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Reader({ view, setView, openSource }) {
  const [tl, setTl] = useState(null); const [err, setErr] = useState(""); const [sel, setSel] = useState(null); const [detail, setDetail] = useState(null); const [marks, setMarks] = useState([]);
  const load = useCallback(async () => {
    setErr("");
    try { setTl(await api({ view: "timeline", mode: view.mode, ...(view.cutoff ? { cutoff: view.cutoff } : {}) })); } catch (e) { setErr(e.message); }
    try { setMarks((await api({ view: "progress" })).items || []); } catch { /* bookmarks are optional */ }
  }, [view]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!sel) { setDetail(null); return; }
    setDetail(null);
    api({ view: "milestone", id: sel, mode: view.mode, ...(view.cutoff ? { cutoff: view.cutoff } : {}) }).then(setDetail, (e) => setDetail({ error: e.status === 404 ? "This milestone is after the date you chose." : e.message }));
    api(null, { action: "progress", itemType: "milestone", itemId: sel, position: "opened" }).catch(() => {});
  }, [sel, view]);
  const bookmarked = new Set(marks.filter((m) => m.bookmark && m.item_type === "milestone").map((m) => m.item_id));
  const toggleMark = async (id) => { await api(null, { action: "progress", itemType: "milestone", itemId: id, bookmark: !bookmarked.has(id) }).catch(() => {}); load(); };
  const all = tl ? [...tl.chapters.flatMap((c) => c.milestones), ...tl.unassigned] : [];
  const idx = all.findIndex((m) => m.id === sel);
  const lastOpened = marks.find((m) => m.item_type === "milestone");

  if (err) return <p className="text-red-300 text-[13px]">{err}</p>;
  if (!tl) return <p className={muted}>Loading the history…</p>;
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-4">
      <section aria-label="Timeline" className="space-y-3">
        {lastOpened && !sel && all.some((m) => m.id === lastOpened.item_id) && <button className={ghost} onClick={() => setSel(lastOpened.item_id)}>Resume where you left off</button>}
        {view.mode === "chronological" && (tl.hiddenLater > 0 || tl.hiddenUndated > 0) && (
          <div className="bg-sky-500/5 border border-sky-400/20 rounded-xl p-3 text-[13px] text-[#cbd5e1]">
            {tl.hiddenLater > 0 && <p>{tl.hiddenLater} later milestone{tl.hiddenLater === 1 ? " is" : "s are"} hidden because they happened after {fmtDate(view.cutoff)}.</p>}
            {tl.hiddenUndated > 0 && <p>{tl.hiddenUndated} milestone{tl.hiddenUndated === 1 ? " has" : "s have"} no date, so {tl.hiddenUndated === 1 ? "it is" : "they are"} not shown in this mode.</p>}
            <button className={`${ghost} mt-2`} onClick={() => setView({ mode: "archive", cutoff: null })}>Reveal what happened later</button>
          </div>
        )}
        {!tl.chapters.length && !tl.unassigned.length && <div className={panel}><p className="text-white font-bold">Nothing published yet.</p><p className={muted}>The curator publishes chapters and milestones once each has its evidence.</p></div>}
        {tl.chapters.map((c) => (
          <div key={c.id} className={panel}>
            <h2 className="text-white font-bold">Chapter {c.number}: {c.title}</h2>
            {c.summary && <p className={`${muted} mt-1`}>{c.summary}</p>}
            {!c.milestones.length && <p className={`${muted} mt-2`}>{view.mode === "chronological" ? "Nothing from this chapter yet at this date." : "No published milestones yet."}</p>}
            <ol className="mt-2 space-y-1">
              {c.milestones.map((m) => (
                <li key={m.id}>
                  <button className={`w-full text-left rounded px-2 py-2 min-h-[40px] ${sel === m.id ? "bg-[#7c3aed]/20" : "hover:bg-white/5"}`} onClick={() => setSel(m.id)} aria-current={sel === m.id}>
                    <span className="text-[#94a3b8] text-[12px] mr-2">{m.event_start ? fmtDate(m.event_start, m.date_precision) : "Date unknown"}</span>
                    <span className="text-white text-[14px]">{m.title}</span>{bookmarked.has(m.id) && <span className="ml-2 text-amber-300 text-[12px]">Bookmarked</span>}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </section>
      <section aria-label="Milestone" aria-live="polite">
        {!sel && <div className={panel}><p className={muted}>Pick a milestone to read it with its evidence.</p></div>}
        {sel && !detail && <div className={panel}><p className={muted}>Loading…</p></div>}
        {detail?.error && <div className={panel}><p className="text-amber-300 text-[13px]">{detail.error}</p></div>}
        {detail?.milestone && (
          <article className={panel}>
            <div className="flex flex-wrap gap-2 justify-between">
              <button className={ghost} disabled={idx <= 0} onClick={() => setSel(all[idx - 1].id)}>Previous</button>
              <button className={ghost} onClick={() => toggleMark(sel)}>{bookmarked.has(sel) ? "Remove bookmark" : "Bookmark"}</button>
              <button className={ghost} disabled={idx < 0 || idx >= all.length - 1} onClick={() => setSel(all[idx + 1].id)}>Next</button>
            </div>
            <h2 className="text-white text-xl font-bold mt-3">{detail.milestone.title}</h2>
            <p className={muted}>{detail.milestone.event_start ? `${fmtDate(detail.milestone.event_start, detail.milestone.date_precision)}${detail.milestone.event_end ? ` to ${fmtDate(detail.milestone.event_end, detail.milestone.date_precision)}` : ""}` : "Date unknown"} · <Label>{EVIDENCE[detail.milestone.evidence_status]}</Label></p>
            {[["summary", "What happened"], ["context", "Context"], ["decision", "Decision"], ["alternatives", "Alternatives considered"], ["challenge", "Challenge or setback"], ["outcome", "Outcome"]].map(([k, label]) => detail.milestone[k] ? <div key={k} className="mt-3"><h3 className="text-[#cbd5e1] text-[12px] font-bold uppercase tracking-wide">{label}</h3><p className="text-white text-[14px] whitespace-pre-wrap">{detail.milestone[k]}</p></div> : null)}
            <h3 className="text-[#cbd5e1] text-[12px] font-bold uppercase tracking-wide mt-4">Evidence</h3>
            {!detail.evidence.length && <p className={muted}>No evidence dated on or before this point.</p>}
            <ul className="space-y-3 mt-2">{detail.evidence.map((ev) => <Evidence key={ev.excerptId} ev={ev} onOpenSource={openSource} />)}</ul>
          </article>
        )}
      </section>
    </div>
  );
}

function Search({ view, openSource }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState(null); const [err, setErr] = useState("");
  const go = async (e) => { e.preventDefault(); setErr(""); try { setRes(await api({ view: "search", q, mode: view.mode, ...(view.cutoff ? { cutoff: view.cutoff } : {}) })); } catch (x) { setErr(x.message); } };
  return (
    <section className={panel} aria-label="Search">
      <form onSubmit={go} className="flex gap-2"><label className="sr-only" htmlFor="fj-q">Search</label><input id="fj-q" className={`${input} flex-1`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. sharding, testnet, pricing" /><button className={primary}>Search</button></form>
      {err && <p className="text-red-300 text-[13px] mt-2">{err}</p>}
      {res && (
        <div className="mt-3 space-y-2">
          <p className={muted}>{res.milestones.length} milestones, {res.excerpts.length} passages{view.mode === "chronological" ? ` up to ${fmtDate(view.cutoff)}` : ""}.</p>
          {res.excerpts.map((e) => (
            <div key={e.id} className="bg-black/20 rounded p-2"><p className={muted}>{e.localDate ? fmtDate(e.localDate) : "Date unknown"} · {e.sourceTitle} · {e.locator}</p><p className="text-white text-[13px] whitespace-pre-wrap">{e.body}</p><button className="underline text-[12px] text-[#cbd5e1]" onClick={() => openSource(e.sourceId)}>Open source</button></div>
          ))}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ curator
function Curate() {
  const [o, setO] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [browse, setBrowse] = useState(null); const [linkTo, setLinkTo] = useState("");
  const [doc, setDoc] = useState({ path: "", title: "", sourceDate: "", text: "" });
  const [ms, setMs] = useState({ title: "", chapter_id: "", event_start: "", event_end: "", date_precision: "day", evidence_status: "contemporaneous", summary: "", decision: "", challenge: "", outcome: "" });
  const load = useCallback(async () => { setErr(""); try { setO(await api({ view: "overview" })); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (body, done) => { setBusy(true); setErr(""); setMsg(""); try { const r = await api(null, body); setMsg(done ? done(r) : "Done."); await load(); return r; } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const openExcerpts = async (s, offset = 0) => { try { setBrowse(await api({ view: "excerpts", sourceId: s.id, offset })); } catch (e) { setErr(e.message); } };
  const onFile = async (f) => { if (!f) return; try { const payload = JSON.parse(await f.text()); const list = Array.isArray(payload) ? payload : [payload]; for (const p of list) await act({ action: "import", payload: p }, (r) => `${p.title}: ${r.status}${r.redactions ? `, ${r.redactions.count} redactions to review` : ""}.`); } catch (e) { setErr(`Could not read that file: ${e.message}`); } };
  if (!o) return err ? <p className="text-red-300 text-[13px]">{err}</p> : <p className={muted}>Loading…</p>;
  const c = o.coverage;
  return (
    <div className="space-y-4">
      {msg && <p className="text-emerald-300 text-[13px]" role="status">{msg}</p>}
      {err && <p className="text-red-300 text-[13px]" role="alert">{err}</p>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {[["Sources to review", c.sourcesNeedingReview], ["Milestones without evidence", c.milestonesWithoutEvidence], ["Milestones without a date", c.milestonesWithoutDate], ["Milestones with conflicts", c.milestonesWithConflicts]].map(([l, v]) => <div key={l} className={panel}><p className={muted}>{l}</p><p className="text-white text-xl font-bold">{v}</p></div>)}
      </div>

      <section className={panel}>
        <h2 className="text-white font-bold mb-2">Sources</h2>
        <p className={`${muted} mb-2`}>Nothing is visible to readers until you review the redaction and publish. Withdrawing hides a source at once; it is permanently deleted 90 days later unless restored.</p>
        <div className="overflow-x-auto"><table className="w-full text-[13px] text-[#cbd5e1]"><thead><tr className="text-left text-[#94a3b8]"><th className="p-2">Source</th><th className="p-2">Date</th><th className="p-2">Status</th><th className="p-2">Redactions</th><th className="p-2">Actions</th></tr></thead><tbody>
          {o.sources.map((s) => (
            <tr key={s.id} className="border-t border-white/5 align-top">
              <td className="p-2 text-white">{s.title}<br /><span className={muted}>{s.kind} · version {s.currentVersion}{s.publishedVersion ? ` (readers see ${s.publishedVersion})` : ""}</span></td>
              <td className="p-2 whitespace-nowrap">{fmtDate(s.sourceDate)}</td>
              <td className="p-2">{s.status === "withdrawn" ? <span className="text-red-300">Withdrawn, deleted {fmtDate(s.purgeAfter?.slice(0, 10))}</span> : <>{s.status === "published" ? "Published" : "Draft"}<br /><span className={s.reviewStatus === "reviewed" ? "text-emerald-300" : "text-amber-300"}>{s.reviewStatus === "reviewed" ? "Redaction reviewed" : "Needs review"}</span></>}</td>
              <td className="p-2">{s.redactions ?? 0}{Object.keys(s.redactionKinds || {}).length ? <span className={muted}><br />{Object.entries(s.redactionKinds).map(([k, n]) => `${k.replace(/_/g, " ")} ${n}`).join(", ")}</span> : null}</td>
              <td className="p-2"><div className="flex flex-wrap gap-1">
                <button className={ghost} onClick={() => openExcerpts(s)}>Read</button>
                {s.status !== "withdrawn" && s.reviewStatus !== "reviewed" && <button className={ghost} disabled={busy} onClick={() => act({ action: "curate_source", sourceId: s.id, op: "review", note: "Redaction reviewed" }, () => "Marked as reviewed.")}>Mark redaction reviewed</button>}
                {s.status !== "withdrawn" && s.reviewStatus === "reviewed" && s.publishedVersion !== s.currentVersion && <button className={primary} disabled={busy} onClick={() => act({ action: "curate_source", sourceId: s.id, op: "publish" }, () => "Published.")}>Publish</button>}
                {s.status !== "withdrawn" && <button className={danger} disabled={busy} onClick={() => window.confirm("Withdraw this source? Readers lose it now and it is permanently deleted in 90 days.") && act({ action: "curate_source", sourceId: s.id, op: "withdraw" }, () => "Withdrawn.")}>Withdraw</button>}
                {s.status === "withdrawn" && <button className={ghost} disabled={busy} onClick={() => act({ action: "curate_source", sourceId: s.id, op: "restore" }, () => "Restored as a draft.")}>Restore</button>}
              </div></td>
            </tr>
          ))}
          {!o.sources.length && <tr><td className="p-2" colSpan={5}>No sources yet. Import one below.</td></tr>}
        </tbody></table></div>
      </section>

      {browse && (
        <section className={panel}>
          <div className="flex flex-wrap justify-between gap-2"><h2 className="text-white font-bold">{browse.source.title} · version {browse.version} · {browse.total} entries</h2><button className={ghost} onClick={() => setBrowse(null)}>Close</button></div>
          <label className={`${muted} block mt-2`}>Link entries to milestone <select className={`${input} ml-2`} value={linkTo} onChange={(e) => setLinkTo(e.target.value)}><option value="">(choose)</option>{o.milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
          <ol className="space-y-1 mt-2 max-h-[480px] overflow-y-auto">{browse.excerpts.map((e) => (
            <li key={e.id} className="bg-black/20 rounded p-2"><p className={muted}>{e.local_date ? fmtDate(e.local_date) : "Date unknown"} · {e.locator}{e.branch === "alternate" ? " · alternate" : ""}</p><p className="text-white text-[13px] whitespace-pre-wrap">{e.body}</p>
              {linkTo && <div className="flex gap-1 mt-1">{["supports", "context", "conflicts"].map((rel) => <button key={rel} className={ghost} disabled={busy} onClick={() => act({ action: "link_evidence", milestoneId: linkTo, excerptId: e.id, relation: rel }, () => `Linked as ${rel}.`)}>{rel}</button>)}</div>}</li>
          ))}</ol>
          <div className="flex gap-2 mt-2"><button className={ghost} disabled={browse.excerpts.length < 200} onClick={() => openExcerpts(browse.source, (browse.offset || 0) + 200)}>Next 200</button></div>
        </section>
      )}

      <section className={panel}>
        <h2 className="text-white font-bold mb-2">Import</h2>
        <p className={`${muted} mb-2`}>Upload a file made by the import tool (git history, ChatGPT conversations you selected), or paste a document. Everything is redacted again on the server before it is stored; originals are not kept.</p>
        <input type="file" accept="application/json,.json" aria-label="Import file" onChange={(e) => onFile(e.target.files?.[0])} className="text-[13px] text-[#cbd5e1]" />
        <div className="grid md:grid-cols-3 gap-2 mt-3">
          <input className={input} placeholder="Document name or path" value={doc.path} onChange={(e) => setDoc({ ...doc, path: e.target.value })} />
          <input className={input} placeholder="Title" value={doc.title} onChange={(e) => setDoc({ ...doc, title: e.target.value })} />
          <label className={muted}>Written on <input type="date" className={input} value={doc.sourceDate} onChange={(e) => setDoc({ ...doc, sourceDate: e.target.value })} /></label>
        </div>
        <textarea className={`${input} w-full mt-2 h-28`} placeholder="Paste Markdown or text" value={doc.text} onChange={(e) => setDoc({ ...doc, text: e.target.value })} />
        <button className={primary} disabled={busy || !doc.path || !doc.text} onClick={() => act({ action: "import_document", ...doc }, (r) => `Document ${r.status}, ${r.redactions?.count ?? 0} redactions to review.`)}>Import document</button>
      </section>

      <section className={panel}>
        <h2 className="text-white font-bold mb-2">Chapters</h2>
        {!o.chapters.length && <button className={primary} disabled={busy} onClick={() => act({ action: "seed_chapters" }, () => "Provisional chapters created as drafts.")}>Create the provisional chapter outline</button>}
        <ol className="space-y-1">{o.chapters.map((ch) => (
          <li key={ch.id} className="flex flex-wrap gap-2 items-center"><span className="text-[#94a3b8] w-6">{ch.number}</span>
            <input className={`${input} flex-1 min-w-[200px]`} defaultValue={ch.title} onBlur={(e) => e.target.value !== ch.title && act({ action: "update_chapter", chapterId: ch.id, patch: { title: e.target.value } }, () => "Chapter renamed.")} aria-label={`Chapter ${ch.number} title`} />
            {ch.provisional && <Label tone="text-amber-300">Provisional</Label>}
            <button className={ch.status === "published" ? ghost : primary} disabled={busy} onClick={() => act({ action: "update_chapter", chapterId: ch.id, patch: { status: ch.status === "published" ? "draft" : "published" } }, () => "Saved.")}>{ch.status === "published" ? "Unpublish" : "Publish"}</button></li>
        ))}</ol>
      </section>

      <section className={panel}>
        <h2 className="text-white font-bold mb-2">Milestones</h2>
        <div className="grid md:grid-cols-3 gap-2">
          <input className={input} placeholder="Title" value={ms.title} onChange={(e) => setMs({ ...ms, title: e.target.value })} />
          <select className={input} value={ms.chapter_id} onChange={(e) => setMs({ ...ms, chapter_id: e.target.value })} aria-label="Chapter"><option value="">(no chapter)</option>{o.chapters.map((ch) => <option key={ch.id} value={ch.id}>{ch.number}. {ch.title}</option>)}</select>
          <select className={input} value={ms.evidence_status} onChange={(e) => setMs({ ...ms, evidence_status: e.target.value })} aria-label="Evidence">{Object.entries(EVIDENCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <label className={muted}>From <input type="date" className={input} value={ms.event_start} onChange={(e) => setMs({ ...ms, event_start: e.target.value })} /></label>
          <label className={muted}>To <input type="date" className={input} value={ms.event_end} onChange={(e) => setMs({ ...ms, event_end: e.target.value })} /></label>
          <select className={input} value={ms.date_precision} onChange={(e) => setMs({ ...ms, date_precision: e.target.value })} aria-label="Date precision">{["day", "month", "year", "range", "unknown"].map((p) => <option key={p} value={p}>{p === "unknown" ? "Date unknown" : `Exact to the ${p}`}</option>)}</select>
        </div>
        {["summary", "decision", "challenge", "outcome"].map((k) => <textarea key={k} className={`${input} w-full mt-2 h-14`} placeholder={k[0].toUpperCase() + k.slice(1)} value={ms[k]} onChange={(e) => setMs({ ...ms, [k]: e.target.value })} />)}
        <button className={primary} disabled={busy || !ms.title} onClick={() => act({ action: "create_milestone", input: { ...ms, chapter_id: ms.chapter_id || null } }, () => "Milestone saved as a draft. Link evidence, then publish.")}>Save milestone</button>
        <ul className="mt-3 space-y-1">{o.milestones.map((m) => (
          <li key={m.id} className="flex flex-wrap gap-2 items-center border-t border-white/5 pt-2"><span className="text-[#94a3b8] text-[12px] w-28">{m.event_start ? fmtDate(m.event_start, m.date_precision) : "Date unknown"}</span><span className="text-white text-[13px] flex-1">{m.title}</span>
            {!m.hasEvidence && <Label tone="text-amber-300">No evidence</Label>}{m.hasConflict && <Label tone="text-amber-300">Conflict</Label>}<Label>{m.status === "published" ? "Published" : "Draft"}</Label>
            <button className={m.status === "published" ? ghost : primary} disabled={busy} onClick={() => act({ action: "curate_milestone", milestoneId: m.id, op: m.status === "published" ? "unpublish" : "publish" }, () => "Saved.")}>{m.status === "published" ? "Unpublish" : "Publish"}</button></li>
        ))}</ul>
      </section>

      <section className={panel}>
        <h2 className="text-white font-bold mb-2">Backup</h2>
        <p className={`${muted} mb-2`}>An encrypted backup runs every night. Run one now before big changes.</p>
        <button className={ghost} disabled={busy} onClick={() => act({ action: "backup" }, (r) => `Backup saved (${Math.round(r.bytes / 1024)} KB).`)}>Back up now</button>
        <p className={`${muted} mt-3`}>Last imports: {o.jobs.length ? o.jobs.slice(0, 3).map((j) => `${j.kind} ${j.status} ${j.report?.status || ""}`).join(" · ") : "none"}</p>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ page
export default function FoundersJourneyPage() {
  const [me, setMe] = useState(null); const [err, setErr] = useState(""); const [tab, setTab] = useState("read");
  const [view, setView] = useState({ mode: "archive", cutoff: null }); const [source, setSource] = useState(null);
  useEffect(() => { api({ view: "me" }).then(setMe, (e) => setErr(e.status === 404 ? "This area is not switched on." : e.message)); }, []);
  if (err) return <main className="p-6 max-w-2xl"><h1 className="text-white text-2xl font-bold">The Founder&apos;s Journey</h1><p className="text-amber-300 text-[14px] mt-3" role="alert">{err}</p></main>;
  if (!me) return <main className="p-6"><p className={muted}>Checking access…</p></main>;
  const tabs = [["read", "Timeline"], ["search", "Search"], ...(me.role === "curator" ? [["curate", "Curate"]] : [])];
  return (
    <main className="p-4 md:p-6 max-w-7xl mx-auto space-y-4">
      <header>
        <h1 className="text-white text-2xl font-bold">The Founder&apos;s Journey</h1>
        <p className={muted}>The history of building Inaya from July 2026, told only through the records of the time. Dates are shown in Pakistan time. Private to the founders.</p>
      </header>
      <div className="flex flex-wrap gap-2 justify-between items-end">
        <nav className="flex gap-2" aria-label="Sections">{tabs.map(([id, label]) => <button key={id} className={tab === id ? primary : ghost} aria-pressed={tab === id} onClick={() => { setTab(id); setSource(null); }}>{label}</button>)}</nav>
        {tab !== "curate" && <ViewControls view={view} setView={setView} />}
      </div>
      {source && tab !== "curate" ? <SourceViewer id={source} view={view} onClose={() => setSource(null)} /> : tab === "read" ? <Reader view={view} setView={setView} openSource={setSource} /> : tab === "search" ? <Search view={view} openSource={setSource} /> : <Curate />}
    </main>
  );
}

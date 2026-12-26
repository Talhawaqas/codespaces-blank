"use client";

// src/components/business/AttendanceImport.js -- bring the times of a fingerprint, face or card machine into the time clock:
// choose the file, say who each number is (once), look at what will happen, import. An import can be taken back.
import { useCallback, useEffect, useState } from "react";
import { f, pb, gb, card, mu, L, H, Hint, Msg, Tiles, Warn, Sure, Tbl, useAction, day } from "./suite/ui";

const HOW = [["AUTO", "Find out from the file"], ["FIRST_LAST", "First scan in, last scan out"], ["MARKED", "As the machine marked it (in, out, break)"]];
async function call(path, orgId, body) {
  const r = await fetch(`/api/orgs/workforce/${path}${body ? "" : `${path.includes("?") ? "&" : "?"}orgId=${orgId}`}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) } : undefined); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Something went wrong. Please try again."); return d;
}
const zones = () => { const mine = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; let all = []; try { all = Intl.supportedValuesOf("timeZone"); } catch { all = []; } return { mine, all: [...new Set([mine, "UTC", ...all])] }; };

export default function AttendanceImport({ orgId, me, branch }) {
  const z = zones(); const [at, setAt] = useState(branch || me.locations[0]?.id || ""); const [file, setFile] = useState(null); const [o, setO] = useState({ timeZone: z.mine, mode: "AUTO", dayStart: "04:00", order: "" }); const [p, setP] = useState(null); const [who, setWho] = useState({}); const [people, setPeople] = useState([]); const [list, setList] = useState([]); const [fileKey, setFileKey] = useState(0); const a = useAction(); const u = useAction();
  const load = useCallback(() => call("time/imports", orgId).then((d) => setList(d.imports)).catch(() => null), [orgId]); useEffect(() => { load(); }, [load]); useEffect(() => { if (branch) { setAt(branch); setP(null); } }, [branch]);
  useEffect(() => { let on = true; setPeople([]); if (at) call(`time/import/people?locationId=${at}`, orgId).then((d) => { if (on) setPeople(d.people); }).catch(() => null); return () => { on = false; }; }, [orgId, at]);
  const body = (x = {}) => ({ locationId: at, text: file?.text, file: file?.name, timeZone: o.timeZone, mode: o.mode, dayStart: o.dayStart, order: o.order || null, ...x });
  const look = async (x) => { const d = await call("time/import/preview", orgId, body(x)); setP(d); setWho(Object.fromEntries((d.people || []).filter((q) => !q.email && q.suggest).map((q) => [q.no, q.suggest]))); return d; };
  const pick = async (e) => { const x = e.target.files?.[0]; setP(null); setFile(null); if (!x) return; if (x.size > 2_000_000) { a.setErr("The file is too large. Save one month at a time."); return; } a.setErr(""); setFile({ name: x.name, text: await x.text() }); };
  const change = (k) => (e) => { setO({ ...o, [k]: e.target.value }); setP(null); }; const open = (p?.people || []).filter((q) => !q.email); const ready = p && !p.needOrder; const nameOf = (e) => people.find((x) => x.email === e)?.name || e;
  return <div className="space-y-3">
    <div className={`${card} space-y-3`}><H>Import from an attendance machine</H><Hint>Save the attendance list on the machine or in its program (for example &quot;attlog.dat&quot;, or a CSV file) and choose that file here. You see everything before it is saved.</Hint>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <L t="File" req><input key={fileKey} type="file" accept=".dat,.txt,.csv,.tsv,.log,text/plain,text/csv" className={f} onChange={pick} /></L>
        <L t="Branch" req><select className={f} value={at} onChange={(e) => { setAt(e.target.value); setP(null); }}>{me.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></L>
        <L t="Time zone of the machine" req><select className={f} value={o.timeZone} onChange={change("timeZone")}>{z.all.map((x) => <option key={x} value={x}>{x.replace(/_/g, " ")}</option>)}</select></L>
        <L t="In and out"><select className={f} value={o.mode} onChange={change("mode")}>{HOW.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></L>
        <L t="A new day starts at" h="Scans before this time belong to the evening before."><input type="time" className={f} value={o.dayStart} onChange={change("dayStart")} /></L>
        {(p?.needOrder || o.order) && <L t="How are the dates written?" req><select className={f} value={o.order} onChange={(e) => { const order = e.target.value; setO({ ...o, order }); setP(null); if (order) a.run(() => look({ order })); }}><option value="">Choose…</option><option value="DMY">Day first (31/12/2026)</option><option value="MDY">Month first (12/31/2026)</option></select></L>}
      </div>
      {p?.needOrder && <Warn>The dates in this file can be read in two ways. Choose how they are written.</Warn>}
      <button className={pb} disabled={a.busy || !file || !at} onClick={() => a.run(() => look())}>Check the file</button><Msg ok={a.ok} err={a.err} /></div>
    {ready && <div className={`${card} space-y-3`}><H>{file?.name}</H>
      <Tiles list={[["Lines read", p.rows], ["Days", p.from ? `${day(p.from)} – ${day(p.to)}` : "–"], ["New times", p.add], ["Already here", p.already]]} />
      <Hint>{p.how === "MARKED" ? "In, out and break are used as the machine marked them." : "The first scan of a day counts as clock-in, the last one as clock-out. Scans in between are not used."}</Hint>
      {p.before && <Warn>{`This file was already imported by ${p.before.by}. Only times that aren't here yet are added.`}</Warn>}
      {open.length > 0 && <div className="space-y-2"><p className="text-sm font-semibold">Who is who? You only answer this once.</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{open.map((q) => <L key={q.no} t={`${q.name ? `${q.name} · ` : ""}Number ${q.no}`} h={`${q.scans} scan${q.scans > 1 ? "s" : ""}`}><select className={f} value={who[q.no] || ""} onChange={(e) => setWho({ ...who, [q.no]: e.target.value })}><option value="">Leave out</option>{people.map((x) => <option key={x.email} value={x.email}>{x.name}</option>)}</select></L>)}</div>
        <button className={gb} disabled={a.busy || !Object.values(who).some(Boolean)} onClick={() => a.run(async () => { await call("time/import/numbers", orgId, { locationId: at, numbers: Object.entries(who).filter(([, e]) => e).map(([no, email]) => ({ no, email })) }); await look(); }, "Saved.")}>Save and check again</button></div>}
      {p.people.some((q) => q.email) && <Tbl rows={p.people.filter((q) => q.email).map((q) => ({ ...q, id: undefined, key: q.no }))} cols={[["email", "Person", (v, q) => <><span className="font-semibold">{nameOf(v)}</span> <span className={`text-xs ${mu}`}>Number {q.no}</span></>], ["add", "New", (v) => v, true], ["already", "Already here", (v) => v, true], ["notes", "To know", (v, q) => (q.skip ? q.skip : v.length ? <details><summary className="cursor-pointer min-h-[32px]">{v.length === 1 ? `${day(v[0].day)}: ${v[0].text}` : `${v.length} remarks`}</summary>{v.length > 1 && <ul className="list-disc pl-4">{v.map((n, i) => <li key={i}>{`${day(n.day)}: ${n.text}`}</li>)}</ul>}</details> : "–")], ["no", "", (v, q) => <button className={`${gb} !min-h-[32px] text-xs`} disabled={a.busy} onClick={() => a.run(async () => { await call("time/import/numbers", orgId, { locationId: at, numbers: [{ no: q.no, email: "" }] }); await look(); })}>Not this person</button>]]} />}
      {p.problemCount > 0 && <details><summary className="text-sm font-semibold cursor-pointer min-h-[32px]">{`${p.problemCount} line${p.problemCount > 1 ? "s" : ""} couldn't be read`}</summary><ul className="list-disc pl-5 text-sm">{p.problems.map((x, i) => <li key={i}>{`Line ${x.line}: ${x.text}`}</li>)}</ul></details>}
      <button className={pb} disabled={a.busy || !p.add} onClick={() => a.run(async () => { const r = await call("time/import", orgId, body()); setP(null); setFile(null); setFileKey((n) => n + 1); load(); return r; }, (r) => `${r.imported} times are imported.`)}>{p.add ? `Import ${p.add} times` : "Nothing new to import"}</button></div>}
    <div className={`${card} space-y-2`}><H>Earlier imports</H><Msg ok={u.ok} err={u.err} /><Tbl rows={list} empty="No imports yet." cols={[["file", "File"], ["from", "Days", (v, x) => `${day(v)} – ${day(x.to)}`], ["added", "Times", (v) => v, true], ["people", "People", (v) => v, true], ["by", "By"], ["undoneAt", "", (v, x) => (v ? <span className={`text-xs ${mu}`}>Taken back</span> : <Sure className={`${gb} !min-h-[32px] text-xs`} ask="Remove these times?" onYes={() => u.run(async () => { const r = await call(`time/imports/${x.id}/undo`, orgId, {}); load(); setP(null); return r; }, (r) => `${r.removed} times are removed.`)}>Take back</Sure>)]]} /></div>
  </div>;
}

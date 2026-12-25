"use client";

// src/components/business/suite/Records.js -- list, form and detail page of any ERP record type, drawn from src/lib/erp/defs.js.
// The buttons come from the server (item.actions), so nobody sees a button that would be refused.
import { useEffect, useRef, useState } from "react";
import { TYPES } from "../../../lib/erp/defs.js";
import { useErpCreate } from "../erp/ErpNavContext";
import { f, pb, gb, card, mu, H, L, Msg, Hint, Chip, Tbl, Val, FieldVal, Form, Loading, Sure, Warn, human, low, word, cash, time, useAction, useLoad, useSuite, opId } from "./ui";
import { EXTRA, HIDE, HIDE_ACT } from "./details";

/** Kept by the system for itself; the screen shows the result of it instead. */
const INSIDE = new Set(["token", "n", "po", "rate", "seq", "booked", "heavy", "salvageUsd", "totalUsd", "stopCount", "stepCount", "tokenHash", "hash", "key", "steps", "sentIds"]);
const RISKY = /^(cancel|terminate|dispose|reject|refuse|block|retire|archive|stop|close|decide|finish|drop|noReport|leave)$/;
const isMoney = (k) => /(total|value|price|cost|amount|net|spent|agreed|budget|estimate|toPay|heldBack|recognised|billed)$/i.test(k);
export const canMake = (type, lv) => { const d = TYPES[type]; return !d.system && (d.self && d.need !== "edit" ? lv.view || d.area === "people" || d.area === "reports" : lv[d.need || "edit"]); };

export function RecordList({ type, open, section, intro, status: fixed, make: allowMake = true }) {
  const d = TYPES[type]; const { api, levels } = useSuite(); const [q, setQ] = useState(""); const [find, setFind] = useState(""); const [status, setStatus] = useState(fixed || ""); const [n, setN] = useState(50); const [making, setMaking] = useState(false); const a = useAction(); const may = allowMake && canMake(type, levels);
  useEffect(() => { const t = setTimeout(() => setFind(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { d: r, err, load } = useLoad(() => api.get(`records/${type}`, { q: find, status, limit: n }), [type, find, status, n]);
  const all = useRef({}); if (r && !status && !find) all.current = r.counts; const counts = Object.entries(all.current); useErpCreate(section || type, () => may && setMaking(true));
  const cols = [["no", "No.", (v) => <span className="whitespace-nowrap">{v}</span>], ...d.list.filter((k) => k !== "currency" || !d.f.some((x) => x.t === "money" && d.list.includes(x.k))).map((k) => { const x = d.f.find((y) => y.k === k); return [k, x?.l || word(k), (v, row) => (x && x.t !== "lines" ? <FieldVal d={x} v={v} names={r?.names} item={row} /> : isMoney(k) && typeof v === "number" ? cash(v, row.currency) : <Val v={v} k={k} names={r?.names} />), x ? (["int", "num", "money", "pct"].includes(x.t) ? "r" : "") : typeof r?.items?.find((i) => i[k] != null)?.[k] === "number" ? "r" : ""]; }), ["status", "State", (v) => <Chip s={v} />]];
  return <div className={`${card} space-y-3`}><H right={<><a className={`${gb} inline-flex items-center`} href={api.csv(type)}>Download (Excel)</a>{may && <button className={pb} onClick={() => { a.setOk(""); setMaking((x) => !x); }}>{making ? "Close" : `New ${low(d.label)}`}</button>}</>}>{d.plural}</H>
    <Hint>{intro}</Hint><Msg ok={a.ok} />
    {making && <div className="rounded-lg border border-[var(--inaya-accent)] p-3"><Form fields={d.f} button={`Save ${d.label.toLowerCase()}`} cancel={() => setMaking(false)} submit={async (values, id) => { const x = await api.post(`records/${type}`, { values, opId: id }); api.forget(); setMaking(false); load(); if (x.warning) a.setErr(x.warning); else a.setOk(`${x.item.no} is saved.`); open(type, x.item.id, x.warning); return x; }} /></div>}
    <div className="flex flex-wrap gap-2 items-end"><div className="grow max-w-xs"><L t="Search"><input className={f} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number or name…" /></L></div>{!fixed && counts.length > 1 && <L t="State"><select className={f} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All ({counts.reduce((x, [, y]) => x + y, 0)})</option>{counts.map(([k, c]) => <option key={k} value={k}>{human(k)} ({c})</option>)}</select></L>}</div>
    <Msg err={err} />{!r ? (err ? null : <Loading />) : <><Tbl rows={r.items} cols={cols} max={5000} onRow={(x) => open(type, x.id)} empty={find || status ? "Nothing found." : `No ${d.plural.toLowerCase()} yet.`} />{r.total > r.items.length && n < 200 && <button className={gb} onClick={() => setN(200)}>Show more ({r.items.length} of {r.total})</button>}{r.total > 200 && n >= 200 && <Hint>The newest 200 of {r.total} are shown. Search to find an older one, or download the whole list.</Hint>}</>}</div>;
}

export function RecordDetail({ type, id, close, open, first }) {
  const d = TYPES[type]; const { api, levels } = useSuite(); const [mode, setMode] = useState(null); const a = useAction(); const [give, setGive] = useState(null); const once = useRef({});
  const { d: r, err, load } = useLoad(() => api.get(`records/${type}/${id}`), [type, id]); const top = useRef(null); useEffect(() => { top.current?.scrollIntoView?.({ block: "nearest" }); }, [id]);
  if (!r) return <div className={card}><button className={gb} onClick={close}>‹ Back</button><div className="mt-3"><Loading err={err} /></div></div>;
  const it = r.item; const names = r.names || {}; const X = EXTRA[type];
  const act = async (k, values = {}, key) => { const id2 = key || (once.current[k] ||= opId()); const x = await api.post(`records/${type}/${id}/${k}`, { values, opId: id2 }); delete once.current[k]; api.forget(); setMode(null); const { item, names: _n, duplicate: _d, warning, ...more } = x; setGive(Object.keys(more).length ? more : null); a.setOk(warning ? "" : `${d.a[k].label}: done.`); await load(); return x; }; act.reload = load;
  const fields = d.f.filter((x) => x.t !== "json"); const known = new Set([...d.f.map((x) => x.k), "id", "no", "status", "log", "createdBy", "createdAt", "updatedAt", "rev", "actions", "canEdit", "saved", ...(HIDE[type] || [])]); const extra = Object.entries(it).filter(([k, v]) => !known.has(k) && !INSIDE.has(k) && !/Ids?$/.test(k) && v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length) && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length)); const flat = extra.filter(([, v]) => typeof v !== "object"); const deep = extra.filter(([, v]) => typeof v === "object");
  const acts = it.actions.filter((k) => !HIDE_ACT[type]?.includes(k)); const asked = mode && mode !== "edit" ? d.a[mode] : null; const mayDelete = it.canEdit && it.status === d.start && !(it.log || []).some((x) => x.act);
  return <div className="space-y-3" ref={top} data-record={it.id}>
    <div className={`${card} space-y-3`}><div className="flex flex-wrap items-center gap-2"><button className={gb} onClick={close}>‹ {d.plural}</button><h3 className="font-bold text-[var(--inaya-text-primary)]">{it.name || it.title || it.productName || names[it.productId] || names[it.projectId] || it.no}</h3>{(it.name || it.title || it.productName || names[it.productId] || names[it.projectId]) && <span className={`text-xs ${mu}`}>{it.no}</span>}<Chip s={it.status} /><span className="grow" />
      {it.canEdit && <button className={gb} onClick={() => setMode(mode === "edit" ? null : "edit")}>{mode === "edit" ? "Close" : "Change"}</button>}{mayDelete && <Sure ask="Delete this?" onYes={() => a.run(async () => { await api.del(`records/${type}/${id}`); api.forget(); close(); })}>Delete</Sure>}</div>
      {acts.length > 0 && <div className="flex flex-wrap gap-2">{acts.map((k) => { const x = d.a[k]; const risky = RISKY.test(k); if (x.ask) return <button key={k} className={mode === k ? pb : gb} onClick={() => { a.setErr(""); setMode(mode === k ? null : k); }}>{x.label}</button>; return risky ? <Sure key={k} className={gb} disabled={a.busy} ask={`${x.label}?`} onYes={() => a.run(() => act(k))}>{x.label}</Sure> : <button key={k} className={pb} disabled={a.busy} onClick={() => a.run(() => act(k))}>{x.label}</button>; })}</div>}
      <Msg ok={a.ok} err={a.err} /><Warn>{first}</Warn>
      {give && <div className="rounded-lg border border-emerald-500 p-2 text-sm"><Val v={give} names={names} /></div>}
      {mode === "edit" && <div className="rounded-lg border border-[var(--inaya-accent)] p-3"><Form key={it.rev} fields={d.f.filter((x) => x.k !== d.unique)} start={it} names={names} item={it} button="Save changes" cancel={() => setMode(null)} submit={async (values) => { const x = await api.put(`records/${type}/${id}`, { values, rev: it.rev }); api.forget(); setMode(null); a.setOk("Saved."); await load(); return x; }} /></div>}
      {asked && <div className="rounded-lg border border-[var(--inaya-accent)] p-3"><Form key={mode} fields={asked.ask} names={names} item={it} button={asked.label} cancel={() => setMode(null)} danger={RISKY.test(mode)} submit={(values, key) => act(mode, values, key)} /></div>}
    </div>
    {X && <X item={it} names={names} api={api} levels={levels} reload={load} act={act} open={open} />}
    <div className={`${card} space-y-3`}><H>Details</H><dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2 text-sm">{fields.filter((x) => !["lines", "long"].includes(x.t) && x.k in it && (x.t === "secret" || !(it[x.k] === null || it[x.k] === undefined || it[x.k] === "" || (Array.isArray(it[x.k]) && !it[x.k].length)))).map((x) => <div key={x.k}><dt className={`text-xs ${mu}`}>{x.l}</dt><dd className="break-words"><FieldVal d={x} v={it[x.k]} names={names} item={it} /></dd></div>)}{flat.map(([k, v]) => <div key={k} className={String(v).length > 60 ? "sm:col-span-2 lg:col-span-3" : ""}><dt className={`text-xs ${mu}`}>{word(k)}</dt><dd className="break-words">{isMoney(k) && typeof v === "number" ? cash(v, k === "costUsd" ? "USD" : it.currency) : <Val v={v} k={k} names={names} />}</dd></div>)}</dl>
      {fields.filter((x) => ["lines", "long"].includes(x.t) && it[x.k] && it[x.k].length).map((x) => <div key={x.k} className="text-sm"><div className={`text-xs ${mu} mb-1`}>{x.l}</div><FieldVal d={x} v={it[x.k]} names={names} item={it} /></div>)}
      {deep.map(([k, v]) => <div key={k} className="text-sm"><div className={`text-xs ${mu} mb-1`}>{word(k)}</div><Val v={v} k={k} names={names} /></div>)}</div>
    <details className={card}><summary className="cursor-pointer text-sm font-semibold">History ({(it.log || []).length})</summary><ul className="mt-2 text-sm space-y-1">{[...(it.log || [])].reverse().map((x, i) => <li key={i}>{time(x.at)} · {x.by} · {x.what}{x.note ? `: ${x.note}` : ""}</li>)}</ul></details>
  </div>;
}

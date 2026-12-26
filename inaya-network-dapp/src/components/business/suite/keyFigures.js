"use client";

// src/components/business/suite/keyFigures.js -- the numbers that show how the company is doing: each with its formula, what it was the
// period before, and the company's own target. The server works them out and only sends the ones this person may see.
import { useState } from "react";
import { f, pb, gb, card, mu, L, Msg, Hint, Loading, cash, n2, useAction, useLoad, useSuite } from "./ui";

const show = (x, v) => (v === null || v === undefined ? "–" : x.unit === "usd" ? cash(v, "USD") : x.unit === "pct" ? `${n2(v)}%` : x.unit === "days" ? `${n2(v)} ${v === 1 ? "day" : "days"}` : x.unit === "times" ? `${n2(v)} times a year` : n2(v));
function Figure({ x, api, load }) {
  const [on, setOn] = useState(false); const [t, setT] = useState(x.target ?? ""); const [warn, setWarn] = useState(x.warn); const a = useAction(); const save = async () => { const r = await a.run(() => api.run("target", { figure: x.key, target: t, warn })); if (!r.__error) { setOn(false); load(); } };
  const diff = x.before !== null && x.value !== null ? Math.round((x.value - x.before) * 100) / 100 : null; const better = diff && x.good ? (diff > 0) === (x.good === "up") : null;
  return <div className={`${card} space-y-1`} data-figure={x.key}><div className="flex items-start justify-between gap-2"><b className="text-sm">{x.name}</b>{x.target !== null && x.value !== null && <span className={`text-xs font-semibold whitespace-nowrap ${x.off ? "text-[var(--inaya-danger)]" : "text-[var(--inaya-success)]"}`}>{x.off ? "Misses the target" : "On target"}</span>}</div>
    <div className="text-2xl font-bold break-words">{show(x, x.value)}</div>{x.value === null ? <Hint>Not enough records yet.</Hint> : <Hint>{x.base}</Hint>}
    {diff !== null && <p className="text-xs"><span className={better === null ? mu : better ? "text-[var(--inaya-success)]" : "text-[var(--inaya-danger)]"}>{diff === 0 ? "The same as before" : `${diff > 0 ? "▲" : "▼"} ${better === null ? "" : better ? "better" : "worse"}`}</span>{diff !== 0 && <span className={mu}> (it was {show(x, x.before)})</span>}</p>}
    <p className={`text-xs ${mu}`}>{x.formula}</p>{x.good && <div className="flex flex-wrap items-center gap-2 text-xs"><span className={mu}>{x.target === null ? "No target" : `Target: ${x.good === "up" ? "at least" : "at most"} ${show(x, x.target)}${x.warn ? ", with a warning" : ""}`}</span>{x.mayEdit && !on && <button className={`${gb} !min-h-[32px] text-xs`} onClick={() => setOn(true)}>{x.target === null ? "Set a target" : "Change"}</button>}</div>}
    {on && <div className="space-y-2 pt-1"><L t={x.good === "up" ? "At least" : "At most"}><input className={f} inputMode="decimal" value={t} onChange={(e) => setT(e.target.value)} /></L><label className="text-xs flex items-center gap-2"><input type="checkbox" checked={warn} onChange={(e) => setWarn(e.target.checked)} />Tell the owner and admins when it is missed</label><div className="flex gap-2"><button className={pb} disabled={a.busy} onClick={save}>Save</button><button className={gb} onClick={() => setOn(false)}>Back</button></div><Msg err={a.err} /></div>}</div>;
}
export function KeyFigures() {
  const { api } = useSuite(); const [days, setDays] = useState(90); const { d, err, load } = useLoad(() => api.report("figures", { days }), [days]);
  return <div className="space-y-4"><div className="flex flex-wrap items-end gap-3"><L t="Period"><select className={f} value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 12 months</option></select></L><Hint>Worked out from your records just now. Money is in US dollars.</Hint></div>
    {!d ? <Loading err={err} /> : [...new Set(d.figures.map((x) => x.group))].map((g) => <section key={g} className="space-y-2"><h3 className="font-bold">{g}</h3><div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{d.figures.filter((x) => x.group === g).map((x) => <Figure key={`${x.key}${x.target}${x.warn}`} x={x} api={api} load={load} />)}</div></section>)}<Msg err={d ? err : ""} /></div>;
}

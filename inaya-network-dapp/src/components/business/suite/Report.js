"use client";

// src/components/business/suite/Report.js -- any answer of a report, shown readably: single numbers as tiles, lists as tables.
import { useState } from "react";
import { f, card, mu, H, L, Hint, Msg, Tbl, Tiles, Val, Loading, word, n2, cash, day, monthName, localDay, useLoad, useSuite } from "./ui";
import { ChartColours } from "./charts";

const MONEY = /(amount|total|value|price|cost|spent|budget|net|balance|limit|free|billed|toBill|profit|owed|paid|sum|usd|saved)/i; const NOTES = ["note", "tip", "basis", "tips"];
const show = (k, v, cur) => (typeof v === "number" && MONEY.test(k) && !/pct|share|days|count/i.test(k) ? cash(v, cur) : typeof v === "string" && /^\d{4}-\d{2}$/.test(v) ? monthName(v) : typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? day(v) : null);
export function Auto({ d, skip = [], names }) {
  if (!d) return null; const cur = d.currency; const e = Object.entries(d).filter(([k, v]) => !skip.includes(k) && !NOTES.includes(k) && v !== null && v !== undefined && !/Id$|^id$/.test(k)); const flat = e.filter(([k, v]) => typeof v !== "object" && k !== "currency"); const deep = e.filter(([, v]) => typeof v === "object");
  return <div className="space-y-4">{flat.length > 0 && <Tiles list={flat.map(([k, v]) => [word(k), show(k, v, cur) ?? <Val v={v} k={k} names={names} />])} />}{[].concat(d.tips || [], d.tip || [], d.note || [], d.basis || []).map((n) => <Hint key={n}>{n}</Hint>)}{deep.map(([k, v]) => <div key={k} className="space-y-1"><b className="text-sm">{word(k)}</b><div className="text-sm"><Val v={v} k={k} names={names} /></div></div>)}</div>;
}
/** One report with its own choices on top. params: [{ k, l, t: "date"|"month"|"int"|"sel", d, o }] */
export function ReportCard({ name, title, hint, params = [], children, skip, right }) {
  const { api } = useSuite(); const [q, setQ] = useState(() => Object.fromEntries(params.map((p) => [p.k, p.d ?? ""]))); const { d, err, load } = useLoad(() => api.report(name, q), [name, JSON.stringify(q)]);
  return <div className={`${card} space-y-3 sv`}><ChartColours /><H right={right?.(d, load)}>{title}</H><Hint>{hint}</Hint>{params.length > 0 && <div className="flex flex-wrap gap-2 items-end">{params.map((p) => <L key={p.k} t={p.l}>{p.t === "sel" ? <select className={f} value={q[p.k]} onChange={(e) => setQ({ ...q, [p.k]: e.target.value })}>{p.o.map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select> : <input className={`${f} !w-40`} type={p.t === "int" ? "number" : p.t} value={q[p.k]} onChange={(e) => setQ({ ...q, [p.k]: e.target.value })} />}</L>)}</div>}
    {d && err && <Msg err={err} />}{!d ? <Loading err={err} /> : children ? children(d, load, q, setQ) : <Auto d={d} skip={skip} />}</div>;
}
export const yearStart = () => `${localDay().slice(0, 4)}-01-01`; export { n2, mu, Tbl };

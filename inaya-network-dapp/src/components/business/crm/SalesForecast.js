"use client";

// src/components/business/crm/SalesForecast.js -- what will probably be sold: by month, person and area, next to the targets.
import { useEffect, useState } from "react";
import { f, pb, gb, card, mu, L, H, Hint, Msg, Tiles, Tbl as Table, Warn, Loading, Sure, useAction, useLoad, cash, day, monthName, localDay } from "../suite/ui";
import { ChartColours, Columns } from "../suite/charts";

export async function salesApi(orgId, path, body) {
  const url = `/api/orgs/crm/sales/${path}`; const res = await fetch(body ? url : `${url}${path.includes("?") ? "&" : "?"}orgId=${orgId}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) } : undefined);
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || "Something went wrong. Please try again."); return d;
}
const usd = (n) => (n === null || n === undefined ? "–" : cash(n, "$").replace("$ ", "$")); const pct = (r) => (r.reached === null || r.reached === undefined ? "–" : `${r.reached}%`);
/** The shared table with columns written as [title, what to show, on the right?]. */
export const Tbl = ({ cols, ...p }) => <Table {...p} cols={cols.map(([l, show, right], i) => [`c${i}`, l, (_, r) => show(r), right])} />;
const shift = (m, n) => { const [y, mm] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const COLS = (first, target) => [first, ["Won", (r) => usd(r.won), 1], ["Open deals", (r) => usd(r.open), 1], ["Likely", (r) => usd(r.weighted), 1], ["Won + likely", (r) => usd(r.expected), 1], ...(target ? [["Target", (r) => usd(r.target), 1], ["Reached", pct, 1]] : [])];

export default function SalesForecast({ orgId, onOpenDeal }) {
  const now = localDay().slice(0, 7); const [start, setStart] = useState(now); const [months, setMonths] = useState(6); const [by, setBy] = useState("owner"); const [n, setN] = useState(0);
  const { d, err } = useLoad(() => salesApi(orgId, `forecast?start=${start}&months=${months}`), [orgId, start, months, n]); if (!d) return <Loading err={err} />;
  const t = d.total; const rows = d.groups[by]; const has = by !== "campaign" && rows.some((r) => r.target !== null); const none = { owner: "No owner", area: "No area yet", campaign: "No campaign" }[by]; const reload = () => setN((x) => x + 1);
  return <div className="sv space-y-3"><ChartColours />
    <div className="flex flex-wrap items-end gap-2">
      <L t="From month"><input type="month" className={f} value={start} onChange={(e) => e.target.value && setStart(e.target.value)} /></L>
      <L t="Show"><select className={f} value={months} onChange={(e) => setMonths(Number(e.target.value))}><option value={3}>3 months</option><option value={6}>6 months</option><option value={12}>12 months</option></select></L>
      <button className={gb} onClick={() => setStart(shift(start, -months))}>Earlier</button><button className={gb} onClick={() => setStart(shift(start, months))}>Later</button>{start !== now && <button className={gb} onClick={() => setStart(now)}>This month</button>}
    </div><Msg err={err} />
    <Tiles list={[["Won", usd(t.won)], ["Likely to come", usd(t.weighted)], ["Won + likely", usd(t.expected)], t.target !== null ? ["Target", `${usd(t.target)} (${pct(t)} won)`] : ["Open deals", usd(t.open)]]} />
    {d.late.count > 0 && <Warn>{`${d.late.count} open deal${d.late.count > 1 ? "s" : ""} worth ${usd(d.late.value)} passed the expected close date. They are not in any month below. Give them a new date, or close them.`}</Warn>}
    <div className={`${card} space-y-3`}><H>By month</H>
      <Columns rows={d.months} x="month" label={monthName} fmt={usd} series={[{ key: "won", label: "Won", colour: "var(--c3)" }, { key: "weighted", label: "Likely", colour: "var(--c1)" }, ...(t.target !== null ? [{ key: "target", label: "Target", colour: "var(--c4)" }] : [])]} />
      <Tbl rows={d.months.map((r) => ({ ...r, id: r.month }))} cols={COLS(["Month", (r) => monthName(r.month)], t.target !== null)} />
      <Hint>{`Likely = the value of each open deal × its chance. Without your own chance, the stage decides: ${Object.entries(d.stageChance).map(([k, v]) => `${k.charAt(0) + k.slice(1).toLowerCase()} ${v}%`).join(", ")}. All amounts are in US dollars, and only deals you may see are counted.`}</Hint></div>
    <div className={`${card} space-y-3`}><H right={<div className="flex gap-1" role="group" aria-label="Group by">{[["owner", "By person"], ["area", "By area"], ["campaign", "By campaign"]].map(([k, l]) => <button key={k} aria-pressed={by === k} className={by === k ? pb : gb} onClick={() => setBy(k)}>{l}</button>)}</div>}>Who and where</H>
      <Tbl rows={rows.map((r) => ({ ...r, id: r.id || "none" }))} cols={COLS([{ owner: "Person", area: "Area", campaign: "Campaign" }[by], (r) => r.name || none], has)} empty="No deals in these months." /></div>
    {[["Passed their date", d.late], ["No expected close date", d.undated], ["After these months", d.later]].map(([title, p]) => p.count > 0 && <details key={title} className={card} open={title === "Passed their date"}><summary className="text-sm font-bold cursor-pointer min-h-[32px]">{`${title}: ${p.count} (${usd(p.value)})`}</summary>
      <Tbl rows={p.deals} onRow={(r) => onOpenDeal(r.id)} cols={[["Deal", (r) => r.title], ["Value", (r) => usd(r.value)], ["Chance", (r) => `${r.chance}%`], ["Expected close", (r) => day(r.expectedClose)], ["Owner", (r) => r.ownerEmail || "–"]]} />{p.count > p.deals.length && <Hint>{`The first ${p.deals.length} are shown.`}</Hint>}</details>)}
    {d.noValue > 0 && <Hint>{`${d.noValue} open deal${d.noValue > 1 ? "s have" : " has"} no value and count${d.noValue > 1 ? "" : "s"} as zero.`}</Hint>}
    {d.can.targets && <Manage orgId={orgId} d={d} start={start} done={reload} />}
  </div>;
}

function Manage({ orgId, d, start, done }) {
  const { d: o, err } = useLoad(() => salesApi(orgId, "options"), [orgId, d]); const [t, setT] = useState({ scope: d.can.all ? "company" : "person", ref: "", month: start, repeat: 1, amount: "" }); const [ar, setAr] = useState({ name: "", leadEmail: "" }); const a = useAction(); const b = useAction();
  useEffect(() => { setT((x) => ({ ...x, month: start })); }, [start]); if (!o) return <Loading err={err} />; const people = o.people.filter((p) => p.target); const nameOf = (x) => (x.scope === "company" ? "Whole company" : x.scope === "person" ? o.people.find((p) => p.email === x.ref)?.name || x.ref : o.areas.find((q) => q.id === x.ref)?.name || "Old area");
  const send = () => a.run(async () => { if (String(t.amount).trim() === "") throw new Error("Type the target. 0 removes it."); await salesApi(orgId, "targets", { ...t, amount: Number(t.amount), repeat: Number(t.repeat) }); setT({ ...t, amount: "" }); done(); }, "The target is saved.");
  return <div className="grid gap-3 lg:grid-cols-2 items-start">
    <div className={`${card} space-y-3`}><H>Set a target</H><div className="grid gap-2 sm:grid-cols-2">
      <L t="For"><select className={f} value={t.scope} onChange={(e) => setT({ ...t, scope: e.target.value, ref: "" })}>{d.can.all && <option value="company">Whole company</option>}<option value="person">A person</option>{d.can.all && <option value="area">An area</option>}</select></L>
      {t.scope === "person" && <L t="Person" req><select className={f} value={t.ref} onChange={(e) => setT({ ...t, ref: e.target.value })}><option value="">Choose…</option>{people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</select></L>}
      {t.scope === "area" && <L t="Area" req><select className={f} value={t.ref} onChange={(e) => setT({ ...t, ref: e.target.value })}><option value="">Choose…</option>{o.areas.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></L>}
      <L t="Month" req><input type="month" className={f} value={t.month} onChange={(e) => setT({ ...t, month: e.target.value })} /></L>
      <L t="Same for"><select className={f} value={t.repeat} onChange={(e) => setT({ ...t, repeat: e.target.value })}>{[[1, "only this month"], [3, "3 months"], [6, "6 months"], [12, "12 months"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></L>
      <L t="Target each month (US dollars)" req h="0 removes the target."><input className={f} inputMode="decimal" value={t.amount} onChange={(e) => setT({ ...t, amount: e.target.value })} /></L></div>
      <button className={pb} disabled={a.busy} onClick={send}>Save target</button><Msg ok={a.ok} err={a.err} />
      {d.targets.length > 0 && <Tbl rows={[...d.targets].sort((x, y) => (x.month + x.scope + x.ref < y.month + y.scope + y.ref ? -1 : 1)).map((x) => ({ ...x, id: x.month + x.scope + x.ref }))} cols={[["Month", (r) => monthName(r.month)], ["For", nameOf], ["Target", (r) => usd(r.amount)]]} />}</div>
    <div className={`${card} space-y-3`}><H>Sales areas</H><Hint>An area can be a city, a region or a group of customers. Choose it on the deal.</Hint>
      <Tbl rows={o.areas} empty="No areas yet." cols={[["Area", (r) => r.name], ["Led by", (r) => o.people.find((p) => p.email === r.leadEmail)?.name || r.leadEmail || "–"], ["", (r) => <Sure className={`${gb} !min-h-[32px] text-xs`} ask="Deals keep this area." onYes={() => b.run(async () => { await salesApi(orgId, "areas", { id: r.id, archived: true }); done(); }, "The area is archived.")}>Archive</Sure>]]} />
      <div className="grid gap-2 sm:grid-cols-2"><L t="New area" req><input className={f} value={ar.name} placeholder="For example North" onChange={(e) => setAr({ ...ar, name: e.target.value })} /></L><L t="Led by"><select className={f} value={ar.leadEmail} onChange={(e) => setAr({ ...ar, leadEmail: e.target.value })}><option value="">Nobody</option>{o.people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</select></L></div>
      <button className={pb} disabled={b.busy || !ar.name.trim()} onClick={() => b.run(async () => { await salesApi(orgId, "areas", ar); setAr({ name: "", leadEmail: "" }); done(); }, "The area is added.")}>Add area</button><Msg ok={b.ok} err={b.err} /></div>
  </div>;
}

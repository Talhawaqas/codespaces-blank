"use client";

// The supplier's own page: quote requests, orders, invoices and (when the customer shares it) what will probably be needed.

import { useState } from "react";
import { Card, Field, Note, Shell, Table, Tag, Waiting, btn, call, day, ghost, input, money, usePage, useSend } from "./ui.js";

const RFQ = { OPEN: ["Waiting for your quote", "warn"], CLOSED: ["Closed", "plain"], WON: ["You won", "good"], LOST: ["Given to another supplier", "plain"], CANCELLED: ["Cancelled", "plain"] };
const PO = { APPROVED: ["New order", "warn"], ORDERED: ["Ordered", "warn"], PARTIALLY_RECEIVED: ["Partly delivered", "warn"], RECEIVED: ["Delivered", "good"] };

function Quote({ r, token, reload }) {
  const q = r.quote; const [open, setOpen] = useState(!q); const s = useSend();
  const [f, setF] = useState({ prices: r.lines.map((_, i) => (q ? String(q.prices[i]) : "")), leadDays: String(q?.leadDays ?? 7), shipping: String(q?.shipping ?? 0), validUntil: q?.validUntil || "", note: q?.note || "" });
  const total = r.lines.reduce((a, l, i) => a + l.quantity * (Number(f.prices[i]) || 0), 0) + (Number(f.shipping) || 0); const [label, tone] = RFQ[r.status] || [r.status, "plain"]; const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Card title={`${r.no}: ${r.title}`} side={<Tag tone={r.status === "OPEN" && q ? "good" : tone}>{r.status === "OPEN" && q ? "Quote sent" : label}</Tag>}>
      <p className="text-sm text-slate-600">Answer by {day(r.due)}{r.deliverBy ? `. Delivery needed by ${day(r.deliverBy)}` : ""}.</p>{r.terms && <p className="text-sm whitespace-pre-wrap break-words">{r.terms}</p>}
      {!open || r.status !== "OPEN" ? <><Table head={["Item", "Quantity", ...(q ? ["Your price"] : [])]} rows={r.lines.map((l, i) => [l.description, `${l.quantity} ${l.unit || ""}`, ...(q ? [money(q.prices[i], r.currency)] : [])])} />{q && r.status === "OPEN" && <button className={ghost} onClick={() => setOpen(true)}>Change my quote</button>}</> :
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); s.send(async () => { await call("supplier", token, `/quote/${r.id}`, { prices: f.prices.map(Number), leadDays: Number(f.leadDays), shipping: Number(f.shipping) || 0, validUntil: f.validUntil || null, note: f.note || null }); await reload(); setOpen(false); }, "Your quote was sent."); }}>
          {r.lines.map((l, i) => <Field key={i} label={`${l.description} (${l.quantity} ${l.unit || "pieces"}): price for one, ${r.currency}`} required><input className={input} required type="number" min="0" step="any" inputMode="decimal" value={f.prices[i]} onChange={(e) => setF({ ...f, prices: f.prices.map((x, n) => (n === i ? e.target.value : x)) })} /></Field>)}
          <div className="grid sm:grid-cols-3 gap-3"><Field label="Delivery in days" required><input className={input} required type="number" min="0" step="1" value={f.leadDays} onChange={set("leadDays")} /></Field><Field label={`Delivery cost, ${r.currency}`}><input className={input} type="number" min="0" step="any" value={f.shipping} onChange={set("shipping")} /></Field><Field label="Quote valid until"><input className={input} type="date" value={f.validUntil} onChange={set("validUntil")} /></Field></div>
          <Field label="Note"><input className={input} maxLength={500} value={f.note} onChange={set("note")} /></Field>
          <div className="flex items-center justify-between gap-3 flex-wrap"><p className="font-semibold">Total {money(total, r.currency)}</p><button className={btn} disabled={s.busy}>{s.busy ? "Sending…" : q ? "Send new quote" : "Send quote"}</button></div>
        </form>}<Note {...s} />
    </Card>);
}
function Order({ o, token, reload, today }) {
  const a = useSend(); const b = useSend(); const [f, setF] = useState({ date: o.supplier?.date || o.expected || "", trackingNumber: o.supplier?.trackingNumber || "", note: "" }); const [v, setV] = useState({ number: "", amount: "", date: today }); const [bill, setBill] = useState(false);
  const total = o.items.reduce((s, i) => s + i.quantity * (i.unitPrice || 0), 0); const [label, tone] = PO[o.status] || [o.status, "plain"]; const done = o.status === "RECEIVED";
  return (
    <Card title={o.no} side={<Tag tone={tone}>{label}</Tag>}>
      <p className="text-sm text-slate-600">Ordered {day(o.createdAt)}{o.expected ? `. Expected ${day(o.expected)}` : ""}. Items {money(total, o.currency)}.</p>{o.notes && <p className="text-sm whitespace-pre-wrap break-words">{o.notes}</p>}
      <Table head={["Item", "Ordered", "Received", "Price"]} rows={o.items.map((i) => [i.description || i.sku, i.quantity, i.received, money(i.unitPrice, o.currency)])} />
      {o.supplier && <p className="text-sm text-slate-700">Your last answer: {[o.supplier.date && `delivery ${day(o.supplier.date)}`, o.supplier.trackingNumber && `tracking ${o.supplier.trackingNumber}`, o.supplier.note].filter(Boolean).join(", ")}</p>}
      {!done && <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); a.send(async () => { await call("supplier", token, `/order/${o.id}`, { date: f.date || null, trackingNumber: f.trackingNumber || null, note: f.note || null }); await reload(); }, "Your customer sees this now."); }}>
        <div className="grid sm:grid-cols-3 gap-3"><Field label="You deliver on"><input className={input} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field><Field label="Tracking number"><input className={input} maxLength={80} value={f.trackingNumber} onChange={(e) => setF({ ...f, trackingNumber: e.target.value })} /></Field><Field label="Note"><input className={input} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field></div>
        <button className={btn} disabled={a.busy}>{a.busy ? "Sending…" : "Confirm delivery"}</button></form>}<Note {...a} />
      {!bill ? <button className={ghost} onClick={() => setBill(true)}>Send an invoice</button> : <form className="space-y-3 border-t border-slate-200 pt-3" onSubmit={(e) => { e.preventDefault(); b.send(() => call("supplier", token, `/invoice/${o.id}`, { number: v.number, amount: Number(v.amount), date: v.date || null }), "Your invoice was sent. Your customer checks it before paying."); }}>
        <div className="grid sm:grid-cols-3 gap-3"><Field label="Invoice number" required><input className={input} required maxLength={60} value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} /></Field><Field label={`Amount, ${o.currency}`} required><input className={input} required type="number" min="0.01" step="any" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></Field><Field label="Invoice date"><input className={input} type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field></div>
        <button className={btn} disabled={b.busy}>{b.busy ? "Sending…" : "Send invoice"}</button></form>}<Note {...b} />
    </Card>);
}
export default function SupplierPage({ token }) {
  const { data: d, error, load } = usePage("supplier", token); if (!d) return <Waiting error={error} retry={load} />;
  return (
    <Shell wide company={d.company} title={`Hello ${d.supplier}`} sub="Your orders and quote requests. This link is only for you: don't share it.">
      {d.rfqs.length > 0 && <h2 className="text-lg font-bold pt-2">Quote requests</h2>}{d.rfqs.map((r) => <Quote key={r.id} r={r} token={token} reload={load} />)}
      <h2 className="text-lg font-bold pt-2">Orders</h2>{d.orders.length ? d.orders.map((o) => <Order key={o.id} o={o} token={token} reload={load} today={d.today} />) : <Card><p className="text-sm text-slate-600">No orders yet.</p></Card>}
      {d.needs && <Card title={`What ${d.company} will probably need`}>{d.needs.length ? <Table head={["Product", "A week", "Next 12 weeks"]} rows={d.needs.map((n) => [n.name, n.perWeek, n.next12Weeks])} /> : <p className="text-sm text-slate-600">Nothing to show yet.</p>}<p className="text-xs text-slate-500">An estimate from the last 12 weeks. It is not an order.</p></Card>}
    </Shell>);
}

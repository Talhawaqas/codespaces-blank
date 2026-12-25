"use client";

// src/components/business/InayaCodeStorage.js -- buying more Inaya Code storage (lib/code/private/plans.js).
import { useState } from "react";
import ConfirmButton from "./ConfirmButton";
import { btn, field, ghost, muted, panel, sizeText } from "./inayaCodeStyles";
export const longDay = (d) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }); export const usd = (n) => `$${n.toLocaleString("en-US")}`;

/** An order that waits for its payment. */
export function OrderBox({ order, name, what, call, run, load }) {
  return (
    <div className="rounded-lg border border-amber-400 bg-amber-400/10 p-3 text-sm space-y-2">
      <p className="font-medium">Order {order.number}: {name}, {order.interval === "year" ? "1 year" : `${order.months} month${order.months > 1 ? "s" : ""}`}</p>
      {order.payLink ? <ol className="list-decimal pl-5 space-y-1"><li>Open the <a className="underline font-medium" href={order.payLink} target="_blank" rel="noopener noreferrer">card payment page (Payoneer)</a>.</li><li>Type the amount: <b>{usd(order.amount)}</b>{order.fee ? ` (with ${usd(order.fee)} yearly maintenance)` : ""}</li><li>Type the invoice number: <b>{order.number}</b></li></ol> : <p>Amount: <b>{usd(order.amount)}</b>. We will send you a payment link.</p>}
      <p>Your {what} opens when we have confirmed the payment, usually within one working day (Monday to Saturday).</p>
      <ConfirmButton className="text-sm underline" onConfirm={() => run(async () => { await call("plan.cancel", { number: order.number }); await load(); })}>Cancel this order</ConfirmButton>
    </div>
  );
}

export default function InayaCodeStorage({ status, call, run, busy, load }) {
  const { plan, order, prices, storage } = status; const [size, setSize] = useState(plan?.id || prices[0].id); const [interval, setInterval] = useState("year"); const [open, setOpen] = useState(false);
  const p = prices.find((x) => x.id === size); const price = p[interval];
  return (
    <section className={panel} id="inaya-code-storage">
      <h2 className="font-semibold">Storage</h2>
      <p className="text-sm">{plan?.active ? `${plan.name}, paid until ${longDay(plan.paidUntil)}.` : `${sizeText(storage.limitBytes)} free.`}{plan && !plan.active ? ` Your ${plan.name} plan ended on ${longDay(plan.paidUntil)}. Nothing was deleted and you can still read your code.` : ""}</p>
      {order ? (
        <OrderBox order={order} name={prices.find((x) => x.id === order.plan)?.name} what="storage" call={call} run={run} load={load} />
      ) : !open ? <button type="button" className={ghost} onClick={() => setOpen(true)}>{plan?.active ? "Extend or change" : "Get more storage"}</button> : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2"><select className={field} aria-label="Storage size" value={size} onChange={(e) => setSize(e.target.value)}>{prices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><select className={field} aria-label="Pay for" value={interval} onChange={(e) => setInterval(e.target.value)}><option value="year">1 year (2 months free)</option><option value="month">Month by month</option></select></div>
          <p className="text-sm"><b>{usd(price.storage)}</b> for {interval === "year" ? "1 year" : `${price.months} month${price.months > 1 ? "s" : ""}`}{interval === "month" && price.months > 1 ? ` (${usd(price.storage / price.months)} a month, paid ${price.months} months at a time because card payments start at $20)` : ""}. {price.fee > 0 ? <>Plus {usd(price.fee)} yearly maintenance. </> : null}<b>To pay: {usd(price.amount)}.</b> We never charge automatically.</p>
          {plan?.active && plan.id !== size && <p className={muted}>A different size starts on the day we confirm your payment and replaces your current plan.</p>}
          <button type="button" className={btn} disabled={busy} onClick={() => run(async () => { await call("plan.order", { plan: size, interval }); setOpen(false); await load(); })}>Order {p.name}</button>
        </div>
      )}
    </section>
  );
}

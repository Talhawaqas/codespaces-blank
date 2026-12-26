// src/components/business/InayaCodeAi.js -- Inaya Code AI on the website: the owner's switch, what is kept away, and the count.
// Asking happens in the Inaya Code app, because only there the code is readable (inaya-code-app/src/aiDesk.js).
import { useState } from "react";
import { btn, field, ghost, muted, panel } from "./inayaCodeStyles";
import { longDay, OrderBox, usd } from "./InayaCodeStorage";

export default function InayaCodeAi({ status, call, run, busy, load, projects }) {
  const { ai, space, canManage, aiOrder, aiPack } = status; const [form, setForm] = useState(null); if (!ai) return null; const now = form || { on: ai.switchedOn, own: ai.own, off: ai.off }; const set = (x) => setForm({ ...now, ...x });
  const many = (n) => n.toLocaleString("en-US"); const people = Object.entries(ai.people || {}).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]); const name = (id) => { const m = (status.people || []).find((x) => x.memberId === id); return m ? m.name || m.email : "Someone who left"; };
  return (
    <section className={panel} id="inaya-code-ai"><h2 className="font-semibold">Inaya Code AI</h2>
      <p className="text-sm">Ask questions about your code and get suggested changes, in the Inaya Code app. The AI sees only the files a person picks, the app shows the exact text first, and nothing changes until that person presses Apply.</p>
      {!ai.paid && <p className="text-sm">{usd(ai.price)} a month for {space ? "your whole space" : "the whole company"}, with {many(ai.limit)} questions a month. After that you can use your own AI account.{!space && canManage ? " Add it in Billing > Add-ons." : ""}{!canManage ? ` Ask the owner ${space ? "of this space" : "of your company"} to add it.` : ""}</p>}
      {space && canManage && "aiOrder" in status && <Order {...{ ai, aiOrder, aiPack, call, run, busy, load }} />}
      {ai.paid && <>
        <p className="text-sm"><b>{ai.on ? "AI is on." : "AI is off."}</b> {many(ai.used)} of {many(ai.limit)} questions used this month.</p>
        {people.length > 0 && <ul className="text-sm">{people.map(([id, n]) => <li key={id} className="break-all">{name(id)}: {many(n)}</li>)}</ul>}
        {ai.owner ? (
          <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); run(async () => { await call("ai.set", now); await load(); setForm(null); }); }}>
            <label className="flex gap-2 items-start"><input type="checkbox" className="mt-1" checked={now.on} onChange={(e) => set({ on: e.target.checked })} /><span>Allow AI help in Inaya Code. Files that people pick leave your encrypted storage in readable form and go to the AI they choose.</span></label>
            <label className="flex gap-2 items-start"><input type="checkbox" className="mt-1" checked={now.own} disabled={!now.on} onChange={(e) => set({ own: e.target.checked })} /><span>People may also use their own AI accounts and AI tools, such as Claude or ChatGPT. That text goes straight from their computer to that company, so we can&apos;t count it.</span></label>
            {projects.length > 0 && <fieldset disabled={!now.on}><legend className="font-medium">Keep these projects away from AI</legend>{projects.map((p) => <label key={p.id} className="flex gap-2 items-start mt-1"><input type="checkbox" className="mt-1" checked={now.off.includes(p.id)} onChange={(e) => set({ off: e.target.checked ? [...now.off, p.id] : now.off.filter((x) => x !== p.id) })} /><span className="break-all">{p.name}</span></label>)}</fieldset>}
            <button className={btn} disabled={busy || !form}>Save AI settings</button>
          </form>) : <p className={muted}>Only the owner can change this.{ai.off.length ? ` ${ai.off.length === 1 ? "1 project is" : `${ai.off.length} projects are`} kept away from AI.` : ""}</p>}
      </>}
      <p className={muted}>With Inaya&apos;s AI, the text goes through our server to Google. We don&apos;t keep it. An AI makes mistakes, so every change should be read and tested.</p>
    </section>
  );
}

function Order({ ai, aiOrder, aiPack, call, run, busy, load }) {
  const [interval, setInterval] = useState("month");
  if (aiOrder) return <OrderBox order={aiOrder} name={aiOrder.name || "Inaya Code AI"} what="package" call={call} run={run} load={load} />;
  return (<div className="space-y-2">{aiPack && <p className="text-sm">{ai.paid ? "Paid until" : "Ended on"} {longDay(aiPack.paidUntil)}.{ai.paid ? "" : " Only the AI help stopped. Your code and everything else work as before."}</p>}
    <div className="flex flex-wrap gap-2 items-center"><select className={field} aria-label="Pay AI for" value={interval} onChange={(e) => setInterval(e.target.value)}><option value="month">1 month: {usd(ai.price)}</option><option value="year">1 year: {usd(ai.price * 10)} (2 months free)</option></select>
      <button type="button" className={ghost} disabled={busy} onClick={() => run(async () => { await call("ai.order", { interval }); await load(); })}>{ai.paid ? "Extend Inaya Code AI" : "Order Inaya Code AI"}</button></div><p className={muted}>We never charge automatically.</p></div>);
}

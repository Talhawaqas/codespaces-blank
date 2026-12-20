"use client";
// Inaya Customer Success portal (/success): assigned customers, onboarding checklist and deadlines, check-ins, at-risk
// flag, fees, library, support, own onboarding, profile and an AI assistant. Each Customer Success Manager sees only
// the customers Inaya assigned to them (the API resolves the manager from the session).
import { useCallback, useEffect, useState } from "react";
import { api, money, date, label, Shell, Card, Btn, Input, Text, Field, Badge, tone, Empty, Stat, Table, useMsg, Msg, SignIn } from "./ui";
import { Library, Support, Onboarding, Profile, Assistant } from "./SalesPortal";

const B = "/api/success";
const STARTERS = ["What should I do first today?", "Give me a kickoff call agenda", "How do I import a customer's products from Shopify?", "Plan 3 training sessions for a Business customer", "Draft a message to book the kickoff call", "When do I earn the second half of my fee?"];

export default function SuccessPortal() {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [tab, setTab] = useState("home"); const [open, setOpen] = useState(null); const [m, say] = useMsg();
  const load = useCallback(async () => { try { setD(await api(B)); setErr(null); } catch (e) { setErr(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (url, body, okText) => { try { const r = await api(url, { method: "POST", body: JSON.stringify(body || {}) }); if (okText) say(okText); await load(); return r; } catch (e) { say(e.message, true); return null; } };
  if (err?.status === 401) return <SignIn title="Inaya Customer Success" returnTo="/success" note="Sign in with the email Inaya invited. We'll email you a secure, one-time sign-in link." />;
  if (err) return <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6"><Card title="Access not available"><p className="text-sm text-slate-600">{err.message}</p></Card></div>;
  if (!d) return <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">Loading…</div>;
  const active = d.partner.status === "active"; const left = d.checklist.filter((c) => !c.done).length;
  const nav = [["home", "Home", d.dashboard.counts.overdue || null], ["customers", "My customers", d.dashboard.counts.active || null], ["fees", "My fees"], ["library", "Library"], ["support", "Support"], ["onboarding", "My Onboarding", left || null], ["profile", "Profile"], ["assistant", "Assistant"]];
  const signOut = async () => { await fetch("/api/orgs/logout", { method: "POST", credentials: "include" }).catch(() => {}); location.reload(); };
  const goTo = (id) => { setOpen(id); setTab("customers"); };
  const P = { d, act, say, setTab, base: B };
  return (
    <Shell title="Inaya Customer Success" subtitle="Customer Success Manager workspace" nav={nav} tab={tab} setTab={(t) => { setTab(t); if (t !== "customers") setOpen(null); }} user={`${d.partner.name} · ${label(d.partner.status)}`} onSignOut={signOut}>
      {!active && !["onboarding", "profile", "library", "assistant"].includes(tab) && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Your account is <b>{label(d.partner.status)}</b>. Finish <button className="underline" onClick={() => setTab("onboarding")}>My Onboarding</button>; Inaya activates you before customers are assigned.</div>}
      {tab === "home" && <Home d={d} goTo={goTo} />}
      {tab === "customers" && (open ? <Account a={d.accounts.find((x) => x.id === open)} act={act} back={() => setOpen(null)} active={active} /> : <Customers d={d} goTo={goTo} />)}
      {tab === "fees" && <Fees d={d} />}
      {tab === "library" && <Library {...P} emptyTitle="Library" />}
      {tab === "support" && <Support {...P} categories={["Customer setup help", "Data import", "Product question", "Fees", "Account", "Other"]} />}
      {tab === "onboarding" && <Onboarding {...P} libraryKeys={[]} />}
      {tab === "profile" && <Profile {...P} />}
      {tab === "assistant" && <Assistant base={B} starters={STARTERS} title="Assistant" intro="Ask how to onboard a customer: kickoff, workspace setup, data import, training plans, check-ins, your fees, or how to use this portal. It can draft messages for you to edit and send. It knows your deadlines and counts only; it can't see customer details or change anything." placeholder="e.g. How do I set up branches and user roles?" footer="AI answers can be wrong. Check the user guide, and ask Inaya through Support before promising anything to a customer." />}
      <Msg m={m} />
    </Shell>
  );
}

function Home({ d, goTo }) {
  const { counts, fees, todo } = d.dashboard;
  return (<>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Stat k="Being onboarded" v={counts.active} /><Stat k="Live customers" v={counts.live} sub={`${counts.atRisk} at risk`} />
      <Stat k="Overdue" v={counts.overdue} /><Stat k="Fees earned, unpaid" v={money(fees.earnedUnpaid, "USD")} sub={`${money(fees.paid, "USD")} paid`} />
    </div>
    <Card title="To do">{todo.length ? todo.map((x, i) => <div key={i} className="flex items-center justify-between gap-2 py-2 border-b border-slate-100 last:border-0 text-sm"><span><b>{x.customerName}</b> · {x.label} {x.overdue && <Badge tone="red">Overdue</Badge>}</span><span className="flex items-center gap-3 text-slate-500">{date(x.date)}<Btn kind="secondary" onClick={() => goTo(x.accountId)}>Open</Btn></span></div>) : <Empty>Nothing due. New customers appear here when Inaya assigns them.</Empty>}</Card>
    <Card title="Announcements">{d.announcements.length ? d.announcements.slice(0, 5).map((a) => <div key={a.id} className="border-b border-slate-100 last:border-0 py-2"><p className="text-sm font-medium">{a.title} <span className="text-xs text-slate-400">· {date(a.publishedAt)}</span></p><p className="text-sm text-slate-600 whitespace-pre-line">{a.body}</p></div>) : <Empty>No announcements yet.</Empty>}</Card>
    <Card title="How you're paid"><Table cols={["Package", "Fee", "Trainings", "Target go-live"]} rows={Object.entries(d.rates).filter(([, v]) => v).map(([k, v]) => [label(k), money(v, "USD"), d.trainings[k], `${d.goLiveDays[k]} days from kickoff`])} /><p className="text-xs text-slate-500 mt-2">Half is earned at go-live; the other half 60 days later if the customer is still active and paying. Statement by the 5th, payment by the 15th.</p></Card>
  </>);
}

function Customers({ d, goTo }) {
  const groups = [["Being onboarded", d.accounts.filter((a) => ["assigned", "in_progress"].includes(a.status))], ["Live (first 60 days)", d.accounts.filter((a) => a.status === "live")], ["Completed or closed", d.accounts.filter((a) => ["completed", "cancelled"].includes(a.status))]];
  if (!d.accounts.length) return <Card title="My customers"><Empty>No customers assigned yet.</Empty></Card>;
  return groups.filter(([, l]) => l.length).map(([g, list]) => <Card key={g} title={`${g} (${list.length})`}><Table cols={["Customer", "Package", "Status", "Steps", "Next", ""]} rows={list.map((a) => [<span key="n">{a.customerName} {a.risk && <Badge tone="red">At risk</Badge>}</span>, label(a.package), <Badge key="s" tone={tone(a.status)}>{label(a.status)}</Badge>, `${a.steps.filter((s) => s.done).length}/${a.steps.length}`, a.due[0] ? `${a.due[0].label} ${date(a.due[0].date)}` : "–", <Btn key="o" kind="secondary" onClick={() => goTo(a.id)}>Open</Btn>])} /></Card>);
}

function Account({ a, act, back, active }) {
  const [note, setNote] = useState(""); const [ci, setCi] = useState({ day: "30", note: "" }); const [risk, setRisk] = useState(""); const [goLive, setGoLive] = useState(new Date().toISOString().slice(0, 10));
  if (!a) return <Card title="Customer"><Empty>Not found.</Empty><Btn kind="secondary" onClick={back}>Back</Btn></Card>;
  const u = (s) => `${B}/accounts/${a.id}/${s}`; const allDone = a.steps.every((s) => s.done); const closed = ["completed", "cancelled"].includes(a.status);
  return (<>
    <div className="flex items-center justify-between"><button className="text-sm underline" onClick={back}>← My customers</button>{a.risk && <Badge tone="red">At risk</Badge>}</div>
    <Card title={`${a.customerName} · ${label(a.package)}`}>
      <div className="grid sm:grid-cols-3 gap-2 text-sm">
        <p><span className="text-slate-500">Status:</span> {label(a.status)}</p><p><span className="text-slate-500">Account Manager:</span> {a.amName || "–"}</p><p><span className="text-slate-500">Assigned:</span> {date(a.assignedAt)}</p>
        <p><span className="text-slate-500">Contact:</span> {a.contactName || "–"}</p><p><span className="text-slate-500">Email:</span> {a.contactEmail ? <a className="underline" href={`mailto:${a.contactEmail}`}>{a.contactEmail}</a> : "–"}</p><p><span className="text-slate-500">Phone:</span> {a.contactPhone || "–"}</p>
        <p><span className="text-slate-500">Time zone:</span> {a.timeZone || "–"}</p><p><span className="text-slate-500">Meetings:</span> {a.meetingTool ? label(a.meetingTool) : "Ask the customer"}</p><p><span className="text-slate-500">Billing:</span> {a.billing ? label(a.billing) : "–"}</p>
        <p><span className="text-slate-500">Kickoff due:</span> {a.kickoffAt ? `done ${date(a.kickoffAt)}` : date(a.kickoffDue)}</p><p><span className="text-slate-500">Target go-live:</span> {a.goLiveAt ? `live ${date(a.goLiveAt)}` : date(a.goLiveTarget)}</p><p><span className="text-slate-500">Fee:</span> {money(a.fee.total, "USD")}</p>
      </div>
      {a.handoverNotes && <p className="text-sm mt-3 p-2 bg-slate-50 rounded whitespace-pre-line"><span className="text-xs text-slate-500">Handover from Inaya</span><br />{a.handoverNotes}</p>}
    </Card>
    <Card title="Onboarding checklist">
      <ul className="space-y-2">{a.steps.map((s) => <li key={s.key} className="flex items-center justify-between gap-2 text-sm border-b border-slate-100 pb-2"><span className="flex items-center gap-2"><span className={`w-4 h-4 rounded-full border ${s.done ? "bg-emerald-500 border-emerald-500" : "border-slate-300"}`} />{s.label}{s.done && <span className="text-xs text-slate-400">· {date(s.doneAt)}{s.note ? ` · ${s.note}` : ""}</span>}</span>
        {active && !closed && !a.goLiveAt && <Btn kind="secondary" onClick={() => { const n = s.done ? "" : window.prompt(`Note for "${s.label}" (optional, e.g. the date or what was covered)`, "") ?? null; if (n === null) return; act(u("step"), { key: s.key, done: !s.done, note: n }, s.done ? "Step reopened." : "Step done."); }}>{s.done ? "Undo" : "Mark done"}</Btn>}</li>)}</ul>
      {active && !a.goLiveAt && !closed && <div className="flex items-end gap-2 mt-3"><Field label="Go-live date"><Input type="date" value={goLive} onChange={(e) => setGoLive(e.target.value)} /></Field><Btn disabled={!allDone} onClick={() => act(u("golive"), { date: goLive }, "Go-live confirmed. The first half of your fee is earned.")}>Confirm go-live</Btn>{!allDone && <span className="text-xs text-slate-500">Finish every step first.</span>}</div>}
    </Card>
    {a.goLiveAt && <Card title="Check-ins (first 60 days)">
      {["checkin_30", "checkin_60"].map((k) => <p key={k} className="text-sm py-1">{label(k.replace("_", " day-"))}: {a.checkins[k] ? <>done {date(a.checkins[k].at)} · {a.checkins[k].note}</> : <span className="text-slate-500">due {date(new Date(Date.parse(a.goLiveAt) + (k === "checkin_30" ? 30 : 60) * 864e5))}</span>}</p>)}
      {active && <form className="grid sm:grid-cols-4 gap-2 mt-2" onSubmit={async (e) => { e.preventDefault(); if (await act(u("checkin"), ci, "Check-in recorded.")) setCi({ ...ci, note: "" }); }}><Field label="Check-in"><select className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" value={ci.day} onChange={(e) => setCi({ ...ci, day: e.target.value })}><option value="30">Day 30</option><option value="60">Day 60</option></select></Field><div className="sm:col-span-2"><Field label="How is the customer doing?"><Input required value={ci.note} onChange={(e) => setCi({ ...ci, note: e.target.value })} /></Field></div><div className="flex items-end"><Btn type="submit">Save</Btn></div></form>}
    </Card>}
    {active && !closed && <Card title="Risk of cancelling">{a.risk ? <div className="text-sm"><p>Marked at risk {date(a.risk.at)}: {a.risk.note}</p><Btn kind="secondary" onClick={() => act(u("risk"), { atRisk: false }, "Risk cleared.")}>Clear</Btn></div> : <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act(u("risk"), { atRisk: true, note: risk }, "Inaya can now see this customer is at risk."); setRisk(""); }}><Input required value={risk} placeholder="What's the problem? e.g. owner hasn't logged in for 2 weeks" onChange={(e) => setRisk(e.target.value)} /><Btn type="submit">Mark at risk</Btn></form>}</Card>}
    <Card title="Notes">
      {a.notes.length ? a.notes.slice().reverse().map((n, i) => <p key={i} className="text-sm py-1 border-b border-slate-100 last:border-0"><span className="text-xs text-slate-500">{date(n.at)}</span> {n.text}</p>) : <Empty>No notes yet.</Empty>}
      {active && <form className="flex gap-2 mt-2" onSubmit={async (e) => { e.preventDefault(); if (await act(u("note"), { text: note }, "Note added.")) setNote(""); }}><Text value={note} onChange={(e) => setNote(e.target.value)} placeholder="Calls, decisions, what the customer asked for…" /><Btn type="submit" disabled={!note.trim()}>Add note</Btn></form>}
    </Card>
  </>);
}

function Fees({ d }) {
  const rows = []; for (const a of d.accounts) for (const h of ["first", "second"]) { const f = a.fee[h]; if (!f || f.status === "none") continue; rows.push([a.customerName, label(a.package), h === "first" ? "At go-live" : "Day 60", money(f.amount, "USD"), <Badge key="s" tone={tone(f.status)}>{label(f.status === "not_earned" ? (h === "second" && f.dueAt ? "due " + date(f.dueAt) : "not earned yet") : f.status)}</Badge>, f.earnedAt ? date(f.earnedAt) : "–", f.paidAt ? `${date(f.paidAt)}${f.reference ? ` · ${f.reference}` : ""}` : "–"]); }
  return (<>
    <div className="grid grid-cols-3 gap-3"><Stat k="Earned, unpaid" v={money(d.dashboard.fees.earnedUnpaid, "USD")} /><Stat k="Paid" v={money(d.dashboard.fees.paid, "USD")} /><Stat k="Not yet earned" v={money(d.dashboard.fees.pending, "USD")} /></div>
    <Card title="My fees">{rows.length ? <Table cols={["Customer", "Package", "Half", "Amount", "Status", "Earned", "Paid"]} rows={rows} /> : <Empty>No fees yet. The first half is earned when you confirm go-live.</Empty>}
      <p className="text-xs text-slate-500 mt-2">Inaya confirms the second half once the customer is still active and paying 60 days after go-live. Earned fees are approved by Inaya, then paid by the 15th of the next month in USD or PKR.</p></Card>
  </>);
}

"use client";
// Inaya Sales Partner Portal (/sales): onboarding, leads, pipeline, tasks, commissions, library, support, profile.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, money, date, label, Shell, Card, Btn, Input, Select, Text, Field, Badge, tone, Empty, Stat, Table, useMsg, Msg, SignIn } from "./ui";

const COUNTRY_HINT = "e.g. United States";
export default function SalesPortal() {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [tab, setTab] = useState("overview"); const [m, say] = useMsg();
  const load = useCallback(async () => { try { setD(await api("/api/sales")); setErr(null); } catch (e) { setErr(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (url, body, okText) => { try { const r = await api(url, { method: "POST", body: JSON.stringify(body || {}) }); if (okText || r.notice) say(r.notice || okText); await load(); return r; } catch (e) { say(e.message, true); return null; } };
  if (err?.status === 401) return <SignIn title="Inaya Sales Partner Portal" returnTo="/sales" note="Sign in with the email Inaya invited. We'll email you a secure, one-time sign-in link." />;
  if (err) return <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6"><Card title="Access not available"><p className="text-sm text-slate-600">{err.message}</p></Card></div>;
  if (!d) return <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">Loading…</div>;
  const active = d.partner.status === "active"; const openTasks = d.tasks.filter((t) => t.status === "open");
  const overdue = openTasks.filter((t) => new Date(t.dueAt) < new Date()).length; const onboardingLeft = d.checklist.filter((c) => !c.done).length;
  const nav = [["overview", "Overview"], ["leads", "My Leads"], ["pipeline", "Pipeline"], ["tasks", "Tasks & Follow-ups", overdue || null], ["commissions", "Commissions"], ["library", "Sales Library"], ["support", "Support"], ["onboarding", "My Onboarding", onboardingLeft || null], ["profile", "Profile & Settings"], ["assistant", "Sales assistant"]];
  const signOut = async () => { await fetch("/api/orgs/logout", { method: "POST", credentials: "include" }).catch(() => {}); location.reload(); };
  const P = { d, act, say, active, setTab };
  return (
    <Shell title="Inaya Sales Partner Portal" subtitle="Account Manager workspace" nav={nav} tab={tab} setTab={setTab} user={`${d.partner.name} · ${label(d.partner.status)}`} onSignOut={signOut}>
      {!active && tab !== "onboarding" && tab !== "profile" && tab !== "library" && tab !== "assistant" && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Your account is <b>{label(d.partner.status)}</b>. Finish <button className="underline" onClick={() => setTab("onboarding")}>My Onboarding</button>; Inaya activates you before you can register leads.</div>}
      {tab === "overview" && <Overview {...P} overdue={overdue} />}
      {tab === "leads" && <Leads {...P} />}
      {tab === "pipeline" && <Pipeline {...P} />}
      {tab === "tasks" && <Tasks {...P} />}
      {tab === "commissions" && <Commissions {...P} />}
      {tab === "library" && <Library {...P} />}
      {tab === "support" && <Support {...P} />}
      {tab === "onboarding" && <Onboarding {...P} />}
      {tab === "profile" && <Profile {...P} />}
      {tab === "assistant" && <Assistant />}
      <Msg m={m} />
    </Shell>
  );
}

function Overview({ d, setTab, overdue }) {
  const openOpps = d.opps.filter((o) => !["won", "lost", "disqualified"].includes(o.stage));
  return (<>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Stat k="Leads approved" v={d.leads.filter((l) => ["approved", "converted"].includes(l.status)).length} sub={`${d.leads.filter((l) => ["submitted", "duplicate_review", "clarification"].includes(l.status)).length} awaiting review`} />
      <Stat k="Open opportunities" v={openOpps.length} sub="Estimated value is not commission" />
      <Stat k="Won customers" v={d.opps.filter((o) => o.stage === "won").length} />
      <Stat k="Follow-ups overdue" v={overdue} sub={`${d.tasks.filter((t) => t.status === "open").length} open tasks`} />
    </div>
    <Card title="Announcements">{d.announcements.length ? d.announcements.slice(0, 5).map((a) => <div key={a.id} className="border-b border-slate-100 last:border-0 py-2"><p className="text-sm font-medium">{a.title} <span className="text-xs text-slate-400">· {date(a.publishedAt)}</span></p><p className="text-sm text-slate-600 whitespace-pre-line">{a.body}</p></div>) : <Empty>No announcements yet.</Empty>}</Card>
    <Card title="Your commission plan"><Table cols={["Package", "Annual plan", "Monthly plan"]} rows={Object.entries(d.policy.rates).map(([k, r]) => [label(k), `${Math.round(r.annual * 100)}% once`, `${Math.round(r.monthly * 100)}% of each paid month, up to ${d.policy.monthlyMonths} months`])} />
      <p className="text-xs text-slate-500 mt-2">Commission is earned only on payments Inaya has received. Leads are protected for {d.policy.protectionDays} days from approval, plus {d.policy.extensionDays} days if a demo or proposal happens in that time. <button className="underline" onClick={() => setTab("commissions")}>See my statement</button></p></Card>
  </>);
}

const blankLead = { company: "", website: "", country: "", industry: "", contactName: "", contactEmail: "", contactRole: "", contactPhone: "", companySize: "", interest: "unsure", source: "", need: "", nextAction: "" };
function Leads({ d, act, active }) {
  const [f, setF] = useState(blankLead); const [open, setOpen] = useState(false); const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (<>
    {active && <Card title="Register a lead" action={<Btn kind="secondary" onClick={() => setOpen(!open)}>{open ? "Close" : "New lead"}</Btn>}>
      {open ? <form className="grid sm:grid-cols-2 gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/sales/leads", f)) { setF(blankLead); setOpen(false); } }}>
        <Field label="Company name *"><Input required value={f.company} onChange={set("company")} /></Field>
        <Field label="Website" hint="Website or business email is needed for the duplicate check"><Input value={f.website} onChange={set("website")} placeholder="company.com" /></Field>
        <Field label="Country *"><Input required value={f.country} onChange={set("country")} placeholder={COUNTRY_HINT} /></Field>
        <Field label="Industry"><Input value={f.industry} onChange={set("industry")} /></Field>
        <Field label="Contact name"><Input value={f.contactName} onChange={set("contactName")} /></Field>
        <Field label="Business email"><Input type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field>
        <Field label="Job title"><Input value={f.contactRole} onChange={set("contactRole")} /></Field>
        <Field label="Business phone"><Input value={f.contactPhone} onChange={set("contactPhone")} /></Field>
        <Field label="Company size"><Select value={f.companySize} onChange={set("companySize")} options={[["", "Unknown"], ["1-10", "1-10"], ["11-50", "11-50"], ["51-200", "51-200"], ["201+", "201+"]]} /></Field>
        <Field label="Interest"><Select value={f.interest} onChange={set("interest")} options={[["unsure", "Not sure yet"], ["business", "Business"], ["enterprise", "Enterprise"]]} /></Field>
        <Field label="Lead source"><Input value={f.source} onChange={set("source")} placeholder="LinkedIn, referral, event…" /></Field>
        <Field label="Next planned action"><Input value={f.nextAction} onChange={set("nextAction")} /></Field>
        <div className="sm:col-span-2"><Field label="Business need" hint="Business information only; no personal or sensitive data."><Text value={f.need} onChange={set("need")} /></Field></div>
        <div className="sm:col-span-2"><Btn type="submit">Submit for review</Btn></div>
      </form> : <p className="text-sm text-slate-600">Register a prospect before your first demo. Inaya checks for duplicates and approves it; approved leads are protected for you.</p>}
    </Card>}
    <Card title={`My leads (${d.leads.length})`}><Table empty="No leads yet." cols={["Company", "Country", "Status", "Protected until", "Next action"]} rows={d.leads.map((l) => [<span key="c" className="font-medium">{l.company}</span>, l.country, <span key="s"><Badge tone={tone(l.status)}>{label(l.status)}</Badge>{l.reviewNote && <span className="block text-xs text-slate-500 mt-1">{l.reviewNote}</span>}</span>, l.protectedUntil ? <span key="p">{date(l.protectedUntil)}{l.extended && <span className="block text-xs text-emerald-700">extended</span>}</span> : "–", l.nextAction || "–"])} /></Card>
  </>);
}

function Pipeline({ d, act, active }) {
  const approved = d.leads.filter((l) => l.status === "approved" && l.active); const [f, setF] = useState({ leadId: "", package: "business", billing: "monthly", currency: "USD", expectedClose: "", nextAction: "" });
  const stages = d.stages; const byStage = useMemo(() => Object.fromEntries(stages.map(([s]) => [s, d.opps.filter((o) => o.stage === s)])), [d.opps, stages]);
  return (<>
    {active && <Card title="New opportunity">{approved.length ? <form className="grid sm:grid-cols-3 gap-3" onSubmit={async (e) => { e.preventDefault(); await act("/api/sales/opps", f, "Opportunity created."); }}>
      <Field label="Approved lead"><Select value={f.leadId} onChange={(e) => setF({ ...f, leadId: e.target.value })} options={[["", "Choose…"], ...approved.map((l) => [l.id, l.company])]} /></Field>
      <Field label="Package"><Select value={f.package} onChange={(e) => setF({ ...f, package: e.target.value })} options={[["business", "Business"], ["enterprise", "Enterprise"]]} /></Field>
      <Field label="Billing"><Select value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value })} options={[["monthly", "Monthly"], ["annual", "Annual"]]} /></Field>
      <Field label="Currency"><Input value="USD" disabled /></Field>
      <Field label="Expected close"><Input type="date" value={f.expectedClose} onChange={(e) => setF({ ...f, expectedClose: e.target.value })} /></Field>
      <Field label="Next action"><Input value={f.nextAction} onChange={(e) => setF({ ...f, nextAction: e.target.value })} /></Field>
      <div><Btn type="submit" disabled={!f.leadId}>Create</Btn></div>
    </form> : <p className="text-sm text-slate-600">Opportunities start from an approved, protected lead.</p>}</Card>}
    <Card title="Pipeline">{d.opps.length ? <div className="space-y-2">{d.opps.map((o) => <Opp key={o.id} o={o} stages={stages} act={act} />)}</div> : <Empty>No opportunities yet.</Empty>}
      {d.opps.length > 0 && <p className="text-xs text-slate-500 mt-3">{stages.filter(([s]) => byStage[s].length).map(([s, l]) => `${l}: ${byStage[s].length}`).join(" · ")}. Prices are the published list price; any discount needs Inaya's written approval.</p>}</Card>
  </>);
}
function Opp({ o, stages, act }) {
  const [stage, setStage] = useState(o.stage); const [loss, setLoss] = useState(""); const closed = ["won", "lost", "disqualified"].includes(o.stage);
  return (<div className="border border-slate-200 rounded-md p-3 flex flex-col md:flex-row md:items-center gap-2 justify-between">
    <div><p className="font-medium text-sm">{o.name} <Badge tone={tone(o.stage)}>{label(stages.find(([s]) => s === o.stage)?.[1] || o.stage)}</Badge></p><p className="text-xs text-slate-500">{label(o.package)} · {o.billing} · list {money(o.listPrice, o.currency)} · close {date(o.expectedClose)}{o.customer ? ` · customer: ${o.customer.name}` : ""}</p></div>
    {!closed && <div className="flex gap-2 items-center flex-wrap"><div className="w-48"><Select value={stage} onChange={(e) => setStage(e.target.value)} options={stages} /></div>{stage === "lost" && <Input value={loss} onChange={(e) => setLoss(e.target.value)} placeholder="Loss reason" className="w-40" />}<Btn kind="secondary" disabled={stage === o.stage} onClick={() => act(`/api/sales/opps/${o.id}`, { stage, lossReason: loss }, "Stage updated.")}>Update</Btn></div>}
  </div>);
}

function Tasks({ d, act }) {
  const [f, setF] = useState({ title: "", type: "follow_up", dueAt: "", priority: "normal", oppId: "" }); const [log, setLog] = useState({ type: "call", summary: "", oppId: "" });
  const now = new Date(); const open = d.tasks.filter((t) => t.status === "open"); const today = (t) => new Date(t.dueAt).toDateString() === now.toDateString();
  const groups = [["Overdue", open.filter((t) => new Date(t.dueAt) < now && !today(t))], ["Due today", open.filter(today)], ["Upcoming", open.filter((t) => new Date(t.dueAt) > now && !today(t))]];
  const opps = [["", "No opportunity"], ...d.opps.map((o) => [o.id, o.name])];
  return (<>
    <Card title="New task"><form className="grid sm:grid-cols-5 gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/sales/tasks", { ...f, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, "Task added.")) setF({ ...f, title: "" }); }}>
      <Field label="Task"><Input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} options={d.taskTypes} /></Field>
      <Field label="Due"><Input type="datetime-local" required value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
      <Field label="Opportunity"><Select value={f.oppId} onChange={(e) => setF({ ...f, oppId: e.target.value })} options={opps} /></Field>
      <div className="flex items-end"><Btn type="submit">Add</Btn></div></form></Card>
    {groups.map(([g, list]) => <Card key={g} title={`${g} (${list.length})`}>{list.length ? list.map((t) => <div key={t.id} className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0 text-sm"><span>{t.title} <span className="text-xs text-slate-500">· {label(t.type)} · {new Date(t.dueAt).toLocaleString()}</span></span><span className="flex gap-2"><Btn kind="secondary" onClick={() => act(`/api/sales/tasks/${t.id}`, { status: "completed" })}>Done</Btn><Btn kind="secondary" onClick={() => act(`/api/sales/tasks/${t.id}`, { status: "cancelled" })}>Cancel</Btn></span></div>) : <Empty>Nothing here.</Empty>}</Card>)}
    <Card title="Log an activity"><form className="grid sm:grid-cols-4 gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/sales/activities", log, "Activity logged.")) setLog({ ...log, summary: "" }); }}>
      <Field label="Type"><Select value={log.type} onChange={(e) => setLog({ ...log, type: e.target.value })} options={d.activityTypes} /></Field>
      <Field label="Opportunity"><Select value={log.oppId} onChange={(e) => setLog({ ...log, oppId: e.target.value })} options={opps} /></Field>
      <div className="sm:col-span-2"><Field label="What happened and next step"><Input required value={log.summary} onChange={(e) => setLog({ ...log, summary: e.target.value })} /></Field></div>
      <div><Btn type="submit">Log</Btn></div></form>
      <div className="mt-3"><Table empty="No activity yet." cols={["When", "Type", "Summary", "Source"]} rows={d.activities.slice(0, 30).map((a) => [date(a.at), label(a.type), a.summary, a.verified ? "Verified" : `Manual${a.edits ? ` (edited ${a.edits}×)` : ""}`])} /></div></Card>
  </>);
}

function Commissions() {
  const [s, setS] = useState(null); const [e, setE] = useState(null);
  useEffect(() => { api("/api/sales/statement").then(setS).catch(setE); }, []);
  if (e) return <Card title="Commissions"><p className="text-sm text-red-700">{e.message}</p></Card>; if (!s) return <Card title="Commissions"><Empty>Loading statement…</Empty></Card>;
  const fmt = (o) => Object.entries(o).map(([c, v]) => money(v, c)).join(" · ") || "–";
  return (<>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat k="Earned (not yet approved)" v={fmt(s.totals.earned)} /><Stat k="Approved for payment" v={fmt(s.totals.approved)} /><Stat k="Paid" v={fmt(s.totals.paid)} /><Stat k="Reversed" v={fmt(s.totals.reversed)} /></div>
    <Card title="Commission lines"><Table empty="No commission yet. Lines appear when a customer you won pays Inaya." cols={["Earned", "Customer", "Plan", "Rule", "Amount", "Status", "Pay date"]} rows={s.entries.map((x) => [date(x.earnedAt), x.customer, `${label(x.package)} · ${x.billing}`, <span key="r" className="text-xs">{x.explanation}</span>, money(x.amount, x.currency), <Badge key="b" tone={tone(x.type === "reversal" ? "reversal" : x.status)}>{label(x.type === "earned" ? x.status : x.type)}</Badge>, date(x.expectedPayDate)])} /></Card>
    <Card title="Payouts"><Table empty="No payouts yet." cols={["Paid", "Amount", "Reference", "Lines"]} rows={s.payouts.map((p) => [date(p.paidAt), money(p.amount, p.currency), p.reference, p.entries])} /></Card>
  </>);
}

export function Library({ d, act, base = "/api/sales", emptyTitle = "Sales Library" }) {
  const cats = [...new Set(d.materials.map((m) => m.category))];
  return cats.length ? cats.map((c) => <Card key={c} title={c}>{d.materials.filter((m) => m.category === c).map((m) => { const acked = d.acks.includes(`${m.id}:${m.version}`); return <div key={m.id} className="py-2 border-b border-slate-100 last:border-0"><div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">{m.title} <span className="text-xs text-slate-400">v{m.version}</span> {m.required && <Badge tone={acked ? "green" : "amber"}>{acked ? "Acknowledged" : "Required"}</Badge>}</p><span className="flex gap-2">{m.url && <a href={m.url} target="_blank" rel="noreferrer" className="text-sm underline">Open</a>}{m.required && !acked && <Btn kind="secondary" onClick={() => act(`${base}/ack`, { materialId: m.id }, "Acknowledged.")}>I've read this</Btn>}</span></div>{m.description && <p className="text-sm text-slate-600 mt-1">{m.description}</p>}{m.body && <p className="text-sm text-slate-700 mt-1 whitespace-pre-line">{m.body}</p>}</div>; })}</Card>) : <Card title={emptyTitle}><Empty>Inaya hasn't published materials yet.</Empty></Card>;
}

export function Support({ d, act, base = "/api/sales", categories = ["Product question", "Pricing or exception", "Lead dispute", "Commission", "Demo help", "Account", "Other"] }) {
  const [f, setF] = useState({ category: categories[0], subject: "", description: "", priority: "normal" });
  return (<>
    <Card title="Ask Inaya"><form className="grid sm:grid-cols-3 gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act(`${base}/support`, f, "Request sent.")) setF({ ...f, subject: "", description: "" }); }}>
      <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={categories} /></Field>
      <Field label="Subject"><Input required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
      <Field label="Priority"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} options={["low", "normal", "high"]} /></Field>
      <div className="sm:col-span-3"><Field label="Details"><Text required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
      <div><Btn type="submit">Send</Btn></div></form></Card>
    <Card title="My requests">{d.support.length ? d.support.map((s) => <div key={s.id} className="py-2 border-b border-slate-100 last:border-0"><p className="text-sm font-medium">{s.subject} <Badge tone={tone(s.status)}>{label(s.status)}</Badge></p><p className="text-sm text-slate-600">{s.description}</p>{s.replies.map((r, i) => <p key={i} className="text-sm mt-1 pl-3 border-l-2 border-amber-300"><span className="text-xs text-slate-500">{r.by} · {date(r.at)}</span><br />{r.text}</p>)}</div>) : <Empty>No requests.</Empty>}</Card>
  </>);
}

export function Onboarding({ d, act, setTab, base = "/api/sales", libraryKeys = ["commission_ack", "conduct_ack", "lead_policy_ack"] }) {
  const done = d.checklist.filter((c) => c.done).length;
  return <Card title={`My onboarding: ${done} of ${d.checklist.length} done`}>
    <div className="h-2 bg-slate-100 rounded-full mb-4"><div className="h-2 rounded-full" style={{ width: `${(done / Math.max(1, d.checklist.length)) * 100}%`, background: "#b8862f" }} /></div>
    <ul className="space-y-2">{d.checklist.map((c) => <li key={c.key} className="flex items-center justify-between gap-2 text-sm border-b border-slate-100 pb-2"><span className="flex items-center gap-2"><span className={`w-4 h-4 rounded-full border ${c.done ? "bg-emerald-500 border-emerald-500" : "border-slate-300"}`} />{c.label}{c.by === "management" && <span className="text-xs text-slate-400">· done by Inaya</span>}</span>
      {!c.done && c.by === "partner" && (libraryKeys.includes(c.key) ? <Btn kind="secondary" onClick={() => setTab("library")}>Read in library</Btn> : c.key === "profile" ? <Btn kind="secondary" onClick={() => setTab("profile")}>Complete profile</Btn> : <Btn kind="secondary" onClick={() => act(`${base}/checklist`, { key: c.key, done: true }, "Marked complete.")}>Mark complete</Btn>)}</li>)}</ul>
    <p className="text-xs text-slate-500 mt-3">Agreement signing is recorded by Inaya after you sign the agreement it sends you; a checkbox here is not a signature.</p>
  </Card>;
}

export function Profile({ d, act, base = "/api/sales" }) {
  const [f, setF] = useState({ name: d.partner.name || "", title: d.partner.title || "", phone: d.partner.phone || "", country: d.partner.country || "", timeZone: d.partner.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone });
  return <Card title="Profile & Settings"><form className="grid sm:grid-cols-2 gap-3 max-w-2xl" onSubmit={(e) => { e.preventDefault(); act(`${base}/profile`, f, "Profile saved."); }}>
    {[["name", "Full name"], ["title", "Professional title"], ["phone", "Phone / WhatsApp"], ["country", "Country"], ["timeZone", "Time zone"]].map(([k, l]) => <Field key={k} label={l}><Input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}
    <Field label="Sign-in email"><Input value={d.partner.email} disabled /></Field>
    <div><Btn type="submit">Save</Btn></div></form></Card>;
}

const STARTERS = ["How do I register a lead so it's protected?", "Give me a 30-second pitch for a restaurant owner", "What discovery questions should I ask on a first call?", "How much do I earn on an Enterprise customer paying yearly?", "Draft a follow-up email after a demo", "What should I do next today?"];
export function Assistant({ base = "/api/sales", starters = STARTERS, title = "Sales assistant", intro = "Ask about the product, prices, your commission, how to use this portal, or get help preparing a call or a follow-up message. It knows your own leads, pipeline and tasks as counts only. It can't see customer details or change anything.", placeholder = "e.g. How do I answer 'we already use Excel'?", footer = "AI answers can be wrong. Check prices and terms in the Sales Library, and ask Inaya through Support before promising anything." }) {
  const [msgs, setMsgs] = useState([]); const [q, setQ] = useState(""); const [busy, setBusy] = useState(false);
  const send = async (text) => { const t = String(text || "").trim(); if (!t || busy) return; const next = [...msgs, { role: "user", text: t }]; setMsgs(next); setQ(""); setBusy(true);
    try { const r = await api(`${base}/assistant`, { method: "POST", body: JSON.stringify({ question: t, history: msgs.slice(-6) }) }); setMsgs([...next, { role: "assistant", text: r.answer }]); }
    catch (e) { setMsgs([...next, { role: "assistant", text: e.message, error: true }]); } setBusy(false); };
  return <Card title={title}>
    <p className="text-sm text-slate-600 mb-3">{intro}</p>
    {!msgs.length && <div className="flex flex-wrap gap-2 mb-3">{starters.map((s) => <button key={s} className="text-xs rounded-full border border-slate-300 px-3 py-1 hover:bg-slate-50 text-left" onClick={() => send(s)}>{s}</button>)}</div>}
    <div className="space-y-2 mb-3">{msgs.map((m, i) => <div key={i} className={`rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${m.role === "user" ? "bg-slate-900 text-white ml-8" : m.error ? "bg-red-50 text-red-800 mr-8" : "bg-slate-100 mr-8"}`}>{m.text}</div>)}{busy && <div className="text-sm text-slate-500">Thinking…</div>}</div>
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(q); }}><Input value={q} maxLength={1000} placeholder={placeholder} onChange={(e) => setQ(e.target.value)} /><Btn type="submit" disabled={busy || !q.trim()}>Ask</Btn></form>
    <p className="text-xs text-slate-500 mt-2">{footer}</p></Card>;
}

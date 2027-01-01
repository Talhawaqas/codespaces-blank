"use client";
// Inaya Sales Partner management console (/partners): partners, onboarding, lead review, pipeline, commission, library.
import { useCallback, useEffect, useState } from "react";
import { api, money, date, label, Shell, Card, Btn, Input, Select, Text, Field, Badge, tone, Empty, Stat, Table, useMsg, Msg, SignIn } from "./ui";

export default function PartnersConsole() {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [tab, setTab] = useState("overview"); const [m, say] = useMsg();
  const load = useCallback(async () => { try { setD(await api("/api/partners")); setErr(null); } catch (e) { setErr(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (url, body, okText, confirmText) => { if (confirmText && !window.confirm(confirmText)) return null; try { const r = await api(url, { method: "POST", body: JSON.stringify(body || {}) }); if (okText) say(okText); await load(); return r; } catch (e) { say(e.message, true); return null; } };
  if (err?.status === 401) return <SignIn title="Inaya Partner Console" returnTo="/partners" note="For Inaya management. Sign in with your Inaya Network company email." />;
  if (err) return <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6"><Card title="Access not available"><p className="text-sm text-slate-600">{err.message}</p></Card></div>;
  if (!d) return <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">Loading…</div>;
  const mgr = d.me.roles.includes("manager"), fin = d.me.roles.includes("prep");
  const pendingLeads = (d.leads || []).filter((l) => ["submitted", "duplicate_review", "under_review"].includes(l.status)).length;
  const nav = [["overview", "Sales Overview"], ...(mgr ? [["partners", "Sales Partners"], ["leads", "Lead Management", pendingLeads || null], ["pipeline", "Pipeline"], ["success", "Customer Success", ((d.csAccounts || []).filter((x) => x.risk || (x.fee?.second?.status === "not_earned" && x.fee?.second?.dueAt && Date.parse(x.fee.second.dueAt) <= Date.now())).length) || null], ["affiliates", "Affiliates", ((d.affiliates || []).filter((a) => a.status === "applied").length + (d.affiliateQueue || []).filter((l) => ["duplicate_review", "submitted"].includes(l.status)).length) || null], ["library", "Sales Library"], ["announce", "Announcements & Support"]] : []), ...(fin ? [["commission", "Commission Review"], ...(mgr ? [] : [["success", "Customer Success fees"]])] : []), ...(d.me.isOwner ? [["settings", "Policy & Settings"]] : [])];
  const P = { d, act, say, pName: (id) => d.partners.find((p) => p.id === id)?.name || "–", payeeName: (e) => (e.earner === "ops" || e.kind === "ops" ? `${d.opsLead?.name || d.opsLead?.email || "Director, Sales and Finance"} (team member)` : d.partners.find((p) => p.id === e.partnerId)?.name || "–") };
  const signOut = async () => { await fetch("/api/orgs/logout", { method: "POST", credentials: "include" }).catch(() => {}); location.reload(); };
  return (
    <Shell title="Inaya Partner Console" subtitle="Sales partner management" nav={nav} tab={tab} setTab={setTab} user={`${d.me.email} · ${d.me.roles.map((r) => ({ manager: "sales manager", finance: "finance", prep: "finance preparer" }[r] || r)).join(", ")}`} onSignOut={signOut}>
      {tab === "overview" && <Overview {...P} />}
      {tab === "partners" && <Partners {...P} />}
      {tab === "leads" && <LeadReview {...P} />}
      {tab === "pipeline" && <Pipeline {...P} />}
      {tab === "affiliates" && <Affiliates {...P} />}
      {tab === "success" && <CustomerSuccess {...P} />}
      {tab === "library" && <Library {...P} />}
      {tab === "announce" && <Announce {...P} />}
      {tab === "commission" && <Commission {...P} />}
      {tab === "settings" && <Settings {...P} />}
      <Msg m={m} />
    </Shell>
  );
}

// Per-Account-Manager performance and commission by customer (Director, Sales and Finance's request, 19 Dec 2026). Built from the
// console's own data (leads, opportunities, ledger); downloads are plain CSV made in the browser.
const inMonth = (v, m) => !m || String(v || "").slice(0, 7) === m;
const csvDownload = (name, head, rows) => { const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`; const blob = new Blob(["\ufeff" + [head, ...rows].map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
const sumBy = (rows, f) => { const o = {}; rows.forEach((e) => { o[e.currency] = Math.round(((o[e.currency] || 0) + f(e)) * 100) / 100; }); return o; };
const curText = (o) => Object.entries(o).filter(([, v]) => v).map(([c, v]) => money(v, c)).join(" · ") || "–";
export function performanceRows(d, m) {
  const leads = d.leads || [], opps = d.opps || [], L = d.ledger || [];
  return d.partners.map((p) => {
    const pl = leads.filter((l) => l.partnerId === p.id && inMonth(l.submittedAt, m)); const po = opps.filter((o) => o.partnerId === p.id);
    const won = po.filter((o) => o.stage === "won" && inMonth(o.wonAt, m)); const lost = po.filter((o) => ["lost", "disqualified"].includes(o.stage));
    const led = L.filter((e) => e.partnerId === p.id && e.earner !== "ops" && inMonth(e.earnedAt, m));
    return { id: p.id, name: p.name, status: p.status, leads: pl.length, approved: pl.filter((l) => ["approved", "converted"].includes(l.status)).length, rejected: pl.filter((l) => l.status === "rejected").length, open: po.filter((o) => !["won", "lost", "disqualified"].includes(o.stage)).length, won: won.length, lost: lost.length, sales: sumBy(led.filter((e) => e.type === "earned"), (e) => e.eligibleAmount || 0), commission: sumBy(led, (e) => e.amount), paid: sumBy(led.filter((e) => e.status === "paid"), (e) => e.amount) };
  });
}
function Performance({ d }) {
  const months = [...new Set([...(d.leads || []).map((l) => l.submittedAt), ...(d.ledger || []).map((e) => e.earnedAt)].map((v) => String(v || "").slice(0, 7)).filter(Boolean))].sort().reverse();
  const [m, setM] = useState(""); const rows = performanceRows(d, m);
  const csv = () => csvDownload(`inaya-am-performance-${m || "all"}.csv`, ["Account Manager", "Status", "Leads registered", "Leads approved", "Leads rejected", "Open opportunities", "Won", "Lost", "Sales (paid, eligible)", "Commission", "Commission paid"], rows.map((r) => [r.name, r.status, r.leads, r.approved, r.rejected, r.open, r.won, r.lost, curText(r.sales), curText(r.commission), curText(r.paid)]));
  return <Card title="Performance by Account Manager" action={<div className="flex gap-2 items-center"><div className="w-36"><Select value={m} onChange={(e) => setM(e.target.value)} options={[["", "All time"], ...months.map((x) => [x, x])]} /></div><Btn kind="secondary" onClick={csv}>Download CSV</Btn></div>}>
    <Table empty="No Account Managers yet." cols={["Account Manager", "Leads", "Approved", "Open opps", "Won", "Lost", "Sales", "Commission", "Paid"]} rows={rows.map((r) => [r.name, r.leads, r.approved, r.open, r.won, r.lost, curText(r.sales), d.ledger ? curText(r.commission) : "–", d.ledger ? curText(r.paid) : "–"])} />
    <p className="text-xs text-slate-500 mt-2">Leads count by the month they were registered, wins by the month they closed, sales and commission by the month the customer's payment was confirmed. Open opportunities are as of today.</p></Card>;
}

function Overview({ d, pName }) {
  const leads = d.leads || [], opps = d.opps || [], ledger = d.ledger || []; const sum = (f) => { const o = {}; ledger.filter(f).forEach((e) => (o[e.currency] = (o[e.currency] || 0) + e.amount)); return Object.entries(o).map(([c, v]) => money(v, c)).join(" · ") || "–"; };
  const open = opps.filter((o) => !["won", "lost", "disqualified"].includes(o.stage));
  return (<>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Stat k="Active partners" v={d.partners.filter((p) => p.status === "active").length} sub={`${d.partners.filter((p) => ["invited", "onboarding"].includes(p.status)).length} onboarding`} />
      <Stat k="Leads awaiting review" v={leads.filter((l) => ["submitted", "duplicate_review", "under_review"].includes(l.status)).length} sub={`${leads.filter((l) => l.status === "approved").length} approved`} />
      <Stat k="Open opportunities" v={open.length} sub="Estimated pipeline is not revenue" />
      <Stat k="Won customers" v={opps.filter((o) => o.stage === "won").length} sub={`${opps.filter((o) => o.customer).length} linked to a paying company`} />
    </div>
    {d.ledger && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat k="Commission earned (to approve)" v={sum((e) => e.status === "earned")} /><Stat k="Approved, unpaid" v={sum((e) => e.status === "approved")} /><Stat k="Paid" v={sum((e) => e.status === "paid")} /><Stat k="Reversed" v={sum((e) => e.amount < 0)} /></div>}
    <Card title="By partner"><Table empty="No partners yet." cols={["Partner", "Status", "Onboarding", "Leads", "Opportunities", "Won", "Last sign-in"]} rows={d.partners.map((p) => [p.name, <Badge key="s" tone={tone(p.status)}>{label(p.status)}</Badge>, `${p.checklistDone}/${p.checklistTotal}`, leads.filter((l) => l.partnerId === p.id).length, opps.filter((o) => o.partnerId === p.id && !["won", "lost", "disqualified"].includes(o.stage)).length, opps.filter((o) => o.partnerId === p.id && o.stage === "won").length, date(p.lastLoginAt)])} />
      <p className="text-xs text-slate-500 mt-2">Counts cover all time. Conversion rates are shown once enough deals have closed to be meaningful.</p></Card>
    <Performance d={d} />
  </>);
}

function Partners({ d, act }) {
  const [f, setF] = useState({ name: "", email: "" }); const [sel, setSel] = useState(null); const p = d.partners.find((x) => x.id === sel);
  return (<>
    <Card title="Invite a sales partner"><form className="grid sm:grid-cols-3 gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/partners/partners", f, "Invitation sent.")) setF({ name: "", email: "" }); }}>
      <Field label="Full name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Email"><Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <div className="flex items-end"><Btn type="submit">Invite</Btn></div></form>
      <p className="text-xs text-slate-500 mt-2">Partners sign in at inayanetwork.com/sales with this email. They get no access to Business OS.</p></Card>
    <Card title="Partners"><Table empty="No partners yet." cols={["Name", "Email", "Status", "Onboarding", "Agreement", ""]} rows={d.partners.map((x) => [x.name, x.email, <Badge key="s" tone={tone(x.status)}>{label(x.status)}</Badge>, `${x.checklistDone}/${x.checklistTotal}`, x.agreement ? date(x.agreement.signedAt) : "–", <Btn key="o" kind="secondary" onClick={() => setSel(x.id)}>Manage</Btn>])} /></Card>
    {p && <PartnerDetail key={p.id} p={p} act={act} canReveal={d.me.roles.includes("finance")} canSetRates={d.me.isOwner} />}
  </>);
}
/** One partner's own rate, agreed with them, that replaces the standard rate. Owner only. */
function AgreedRate({ id, current, name, act }) {
  const [f, setF] = useState({ enterpriseAnnual: "", eliteAnnual: "", businessAnnual: "", effectiveFrom: "", reason: "" });
  const pct = (v) => (v === undefined || v === null ? "standard" : `${Math.round(v * 1000) / 10}%`);
  const send = () => {
    const rates = {};
    const add = (pk, v) => { if (String(v).trim() !== "") rates[pk] = { annual: Number(v) / 100 }; };
    add("business", f.businessAnnual); add("enterprise", f.enterpriseAnnual); add("elite", f.eliteAnnual);
    return act(`/api/partners/partners/${id}/rates`, { rates, reason: f.reason, effectiveFrom: f.effectiveFrom || undefined }, "Agreed rate saved.", `Pay ${name} these rates instead of the standard ones? They will see them in their own portal.`);
  };
  return <div className="space-y-2">
    {current ? <p className="text-sm text-slate-600">Agreed from {date(current.effectiveFrom)}: Business {pct(current.rates.business?.annual)} · Enterprise {pct(current.rates.enterprise?.annual)} · Elite {pct(current.rates.elite?.annual)} on yearly plans. Reason: {current.reason}</p>
      : <p className="text-xs text-slate-500">This partner is on the standard commission plan.</p>}
    <div className="grid grid-cols-3 gap-2">
      <Field label="Business % (yearly)"><Input inputMode="decimal" placeholder="blank = standard" value={f.businessAnnual} onChange={(e) => setF({ ...f, businessAnnual: e.target.value })} /></Field>
      <Field label="Enterprise % (yearly)"><Input inputMode="decimal" placeholder="e.g. 25" value={f.enterpriseAnnual} onChange={(e) => setF({ ...f, enterpriseAnnual: e.target.value })} /></Field>
      <Field label="Elite % (yearly)"><Input inputMode="decimal" placeholder="blank = standard" value={f.eliteAnnual} onChange={(e) => setF({ ...f, eliteAnnual: e.target.value })} /></Field>
    </div>
    <Input type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} />
    <Input placeholder="Why this rate was agreed (kept on the record)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
    <p className="text-xs text-slate-500">Only the owner can set this. Leave a box empty to keep the standard rate for that package. It applies to payments received on or after the date.</p>
    <div className="flex gap-2"><Btn kind="secondary" onClick={send}>Save agreed rate</Btn>
      {current && <Btn kind="danger" onClick={() => act(`/api/partners/partners/${id}/rates`, { clear: true }, "Back on the standard plan.", `Put ${name} back on the standard commission plan?`)}>Remove</Btn>}</div>
  </div>;
}
function PartnerDetail({ p, act, canReveal, canSetRates }) {
  const [full, setFull] = useState(null); const [ag, setAg] = useState({ signedAt: "", reference: "", documentUrl: "" }); const [off, setOff] = useState({ terminationType: "resigned", endDate: "", reason: "" }); const [why, setWhy] = useState("");
  useEffect(() => { api("/api/partners").then((r) => setFull(r.partners.find((x) => x.id === p.id))); }, [p.id, p.status, p.checklistDone]);
  const reload = async (...a) => { const r = await act(...a); const fresh = await api("/api/partners"); setFull(fresh.partners.find((x) => x.id === p.id)); return r; };
  const checklist = full ? (full.checklist || []) : [];
  return <Card title={`Manage ${p.name}`}>
    <div className="grid lg:grid-cols-2 gap-6">
      <div><p className="text-xs font-semibold text-slate-500 mb-2">ONBOARDING CHECKLIST</p>
        {checklist.length === 0 && <ChecklistLoader id={p.id} />}
        <ul className="space-y-1.5">{checklist.map((c) => <li key={c.key} className="flex items-center justify-between text-sm gap-2"><span className="flex items-center gap-2"><span className={`w-3.5 h-3.5 rounded-full ${c.done ? "bg-emerald-500" : "border border-slate-300"}`} />{c.label}</span>{c.by === "management" && c.key !== "activation" && c.key !== "agreement_signed" && <Btn kind="secondary" onClick={() => reload(`/api/partners/partners/${p.id}/checklist`, { key: c.key, done: !c.done })}>{c.done ? "Undo" : "Done"}</Btn>}</li>)}</ul>
        <p className="text-xs font-semibold text-slate-500 mt-4 mb-2">RECORD SIGNED AGREEMENT</p>
        <div className="grid grid-cols-2 gap-2"><Input type="date" value={ag.signedAt} onChange={(e) => setAg({ ...ag, signedAt: e.target.value })} /><Input placeholder="Reference (e.g. e-signature id)" value={ag.reference} onChange={(e) => setAg({ ...ag, reference: e.target.value })} /><Input className="col-span-2" placeholder="Secure link to the signed copy (https://…)" value={ag.documentUrl} onChange={(e) => setAg({ ...ag, documentUrl: e.target.value })} /></div>
        <Btn className="mt-2" kind="secondary" onClick={() => reload(`/api/partners/partners/${p.id}/agreement`, ag, "Agreement recorded.")}>Record agreement</Btn>
        {canSetRates && <><p className="text-xs font-semibold text-slate-500 mt-4 mb-2">AGREED COMMISSION RATE (OWNER ONLY)</p>
          <AgreedRate id={p.id} current={full?.rateOverride} name={p.name} act={reload} /></>}
        <p className="text-xs font-semibold text-slate-500 mt-4 mb-2">PAYOUT DETAILS</p>
        <PayoutDetails id={p.id} payout={full?.payout} act={reload} canReveal={canReveal} />
      </div>
      <div className="space-y-4"><p className="text-xs font-semibold text-slate-500">ACCOUNT</p>
        <p className="text-sm">Status: <Badge tone={tone(p.status)}>{label(p.status)}</Badge> · last sign-in {date(p.lastLoginAt)}</p>
        <div className="flex flex-wrap gap-2">
          {p.status !== "active" && p.status !== "offboarded" && <Btn onClick={() => reload(`/api/partners/partners/${p.id}/status`, { action: "activate" }, "Partner activated.", `Activate ${p.name}? They can then register leads.`)}>Activate</Btn>}
          {p.status === "active" && <><Input placeholder="Reason for suspension" value={why} onChange={(e) => setWhy(e.target.value)} /><Btn kind="danger" onClick={() => reload(`/api/partners/partners/${p.id}/status`, { action: "suspend", reason: why }, "Suspended; sessions revoked.", `Suspend ${p.name} now? Their access ends immediately.`)}>Suspend</Btn></>}
        </div>
        {p.status !== "offboarded" && <div className="border border-slate-200 rounded-md p-3 space-y-2"><p className="text-sm font-medium">Offboard (records how the engagement ended)</p>
          <Select value={off.terminationType} onChange={(e) => setOff({ ...off, terminationType: e.target.value })} options={[["resigned", "Partner resigned"], ["without_cause", "Inaya ended it without cause"], ["for_cause", "Inaya ended it for cause"]]} />
          <Input type="date" value={off.endDate} onChange={(e) => setOff({ ...off, endDate: e.target.value })} /><Input placeholder="Reason" value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })} />
          <p className="text-xs text-slate-500">Without cause: monthly commission continues for the remaining months. Resigned: commission on payments up to 30 days after the end date. For cause: none after the end date.</p>
          <Btn kind="danger" onClick={() => reload(`/api/partners/partners/${p.id}/status`, { action: "offboard", ...off }, "Partner offboarded.", `Offboard ${p.name}? Access ends and the commission rule for "${label(off.terminationType)}" applies.`)}>Offboard</Btn></div>}
      </div>
    </div>
  </Card>;
}
const PAY_METHODS = [["bank_usd", "Bank transfer (USD)"], ["bank_pkr", "Bank transfer (PKR)"], ["bank_other", "Bank transfer (other currency)"], ["wise", "Wise"], ["payoneer", "Payoneer"], ["upwork", "Upwork"], ["other", "Other"]];
/** Payout details: masked on screen; the account number is sealed server-side and shown only on an audited Reveal (finance). */
export function PayoutDetails({ id, payout, act, canReveal }) {
  const blank = { method: "bank_usd", currency: "USD", beneficiary: "", beneficiaryAddress: "", bankName: "", bankAddress: "", swift: "", correspondentSwift: "", routing: "", account: "", notes: "" };
  const [edit, setEdit] = useState(false); const [f, setF] = useState(blank); const [shown, setShown] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const open = () => { const x = payout || {}; setF({ ...blank, ...Object.fromEntries(Object.entries(x).filter(([k, v]) => k in blank && v)), account: "" }); setEdit(true); };
  const reveal = async () => { try { const r = await api(`/api/partners/partners/${id}/payout-reveal`, { method: "POST", body: "{}" }); setShown(r.account); setTimeout(() => setShown(null), 60000); } catch (e) { alert(e.message); } };
  const save = async (e) => { e.preventDefault(); if (await act(`/api/partners/partners/${id}/payout`, f, "Payout details saved (account number encrypted).")) { setEdit(false); setShown(null); } };
  if (edit) return <form onSubmit={save} className="border border-slate-200 rounded-md p-3 space-y-2">
    <div className="grid grid-cols-2 gap-2"><Select value={f.method} onChange={set("method")} options={PAY_METHODS} /><Select value={f.currency} onChange={set("currency")} options={["USD", "PKR", "EUR", "GBP"].map((c) => [c, c])} /></div>
    <Input required placeholder="Beneficiary (account holder) name *" value={f.beneficiary} onChange={set("beneficiary")} />
    <Input placeholder="Beneficiary address" value={f.beneficiaryAddress} onChange={set("beneficiaryAddress")} />
    <Input autoComplete="off" placeholder={payout?.hasAccount ? `Account / IBAN (leave blank to keep ••••${payout.accountLast4})` : "Account number / IBAN"} value={f.account} onChange={set("account")} />
    <div className="grid grid-cols-2 gap-2"><Input placeholder="Bank name" value={f.bankName} onChange={set("bankName")} /><Input placeholder="SWIFT / BIC" value={f.swift} onChange={set("swift")} /></div>
    <div className="grid grid-cols-2 gap-2"><Input placeholder="Correspondent SWIFT (if any)" value={f.correspondentSwift} onChange={set("correspondentSwift")} /><Input placeholder="Routing / sort code (if any)" value={f.routing} onChange={set("routing")} /></div>
    <Input placeholder="Bank address" value={f.bankAddress} onChange={set("bankAddress")} /><Input placeholder="Notes (e.g. Wise email, reference to quote)" value={f.notes} onChange={set("notes")} />
    <div className="flex gap-2"><Btn type="submit">Save</Btn><Btn kind="secondary" type="button" onClick={() => setEdit(false)}>Cancel</Btn></div></form>;
  if (!payout) return <div className="text-sm text-slate-500">No payout details yet. <button className="underline" onClick={open}>Add</button></div>;
  const m = PAY_METHODS.find(([k]) => k === payout.method)?.[1] || payout.method;
  return <div className="text-sm space-y-0.5">
    <p><b>{payout.beneficiary}</b> · {m} · {payout.currency}</p>
    {payout.hasAccount && <p>Account: <span className="font-mono">{shown || `••••${payout.accountLast4}`}</span> {canReveal && !shown && <button className="underline text-xs" onClick={reveal}>Reveal</button>}</p>}
    {(payout.bankName || payout.swift) && <p className="text-slate-600">{[payout.bankName, payout.swift && `SWIFT ${payout.swift}`, payout.correspondentSwift && `via ${payout.correspondentSwift}`].filter(Boolean).join(" · ")}</p>}
    {payout.notes && <p className="text-xs text-slate-500">{payout.notes}</p>}
    <p className="text-xs text-slate-400">Updated {date(payout.updatedAt)} by {payout.updatedBy} · <button className="underline" onClick={open}>Edit</button></p></div>;
}
function ChecklistLoader() { return <p className="text-xs text-slate-400">Loading…</p>; }

function LeadReview({ d, act, pName }) {
  const [filter, setFilter] = useState("pending"); const [notes, setNotes] = useState({}); const [re, setRe] = useState({});
  const list = (d.leads || []).filter((l) => (filter === "pending" ? ["submitted", "duplicate_review", "under_review", "clarification"].includes(l.status) : filter === "all" ? true : l.status === filter));
  const go = (l, decision) => act(`/api/partners/leads/${l.id}/review`, { decision, note: notes[l.id] || "", newPartnerId: re[l.id] }, `Lead ${decision === "approve" ? "approved" : decision === "reject" ? "rejected" : decision === "clarify" ? "sent back" : "reassigned"}.`);
  return <Card title="Lead management" action={<div className="w-48"><Select value={filter} onChange={(e) => setFilter(e.target.value)} options={[["pending", "Awaiting review"], ["approved", "Approved"], ["rejected", "Rejected"], ["converted", "Converted"], ["all", "All"]]} /></div>}>
    {list.length ? list.map((l) => <div key={l.id} className="border border-slate-200 rounded-md p-3 mb-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium text-sm">{l.company} <span className="text-xs text-slate-500">· {l.country} · {l.website || l.contactEmail || ""}</span></p><span className="text-xs">by <b>{pName(l.partnerId)}</b> · {date(l.submittedAt)} <Badge tone={tone(l.status)}>{label(l.status)}</Badge></span></div>
      {l.dupReason && <p className="text-xs text-amber-800 bg-amber-50 rounded px-2 py-1 mt-2">Duplicate check: {l.dupReason === "inaya_contact" ? "Inaya is already in contact with this company (outreach list)." : l.dupReason === "another_partner" ? "Another partner has an active registration for this company." : l.dupReason}</p>}
      {l.need && <p className="text-sm text-slate-600 mt-1">{l.need}</p>}
      {l.disputes?.length > 0 && <p className="text-xs text-slate-600 mt-1">Dispute: {l.disputes.map((x) => x.text).join(" | ")}</p>}
      {l.status === "approved" && <p className="text-xs text-slate-500 mt-1">Protected until {date(l.protectedUntil)}{l.extended ? " (extended)" : ""}</p>}
      <div className="flex flex-wrap gap-2 mt-2 items-center"><Input className="max-w-sm" placeholder="Note / reason (required to reject, clarify, reassign or approve a duplicate)" value={notes[l.id] || ""} onChange={(e) => setNotes({ ...notes, [l.id]: e.target.value })} />
        {l.status !== "approved" && l.status !== "converted" && <><Btn onClick={() => go(l, "approve")}>Approve</Btn><Btn kind="secondary" onClick={() => go(l, "clarify")}>Ask to clarify</Btn><Btn kind="danger" onClick={() => go(l, "reject")}>Reject</Btn></>}
        <div className="w-44"><Select value={re[l.id] || ""} onChange={(e) => setRe({ ...re, [l.id]: e.target.value })} options={[["", "Reassign to…"], ...d.partners.filter((p) => p.id !== l.partnerId && p.status === "active").map((p) => [p.id, p.name])]} /></div>{re[l.id] && <Btn kind="secondary" onClick={() => go(l, "reassign")}>Reassign</Btn>}</div>
    </div>) : <Empty>Nothing here.</Empty>}
  </Card>;
}

function Pipeline({ d, act, pName }) {
  const [link, setLink] = useState({});
  return <Card title="Team pipeline"><Table empty="No opportunities yet." cols={["Opportunity", "Partner", "Stage", "Plan", "List price", "Expected close", "Customer link"]} rows={(d.opps || []).map((o) => [o.name, pName(o.partnerId), <Badge key="s" tone={tone(o.stage)}>{label(d.stages.find(([s]) => s === o.stage)?.[1] || o.stage)}</Badge>, `${label(o.package)} · ${o.billing}`, money(o.listPrice, o.currency), date(o.expectedClose),
    o.customer ? o.customer.name : o.stage === "won" ? <span key="l" className="flex gap-1"><select className="border border-slate-300 rounded px-1 py-1 text-xs max-w-[160px]" value={link[o.id] || ""} onChange={(e) => setLink({ ...link, [o.id]: e.target.value })}><option value="">Choose customer…</option>{(d.customers || []).map((c) => <option key={c.orgId} value={c.orgId}>{c.name} ({c.plan}, {c.billing})</option>)}</select><Btn kind="secondary" disabled={!link[o.id]} onClick={() => act(`/api/partners/opps/${o.id}/link`, { customerOrgId: link[o.id] }, "Customer linked; its confirmed payments now drive commission.", "Link this won deal to the selected paying company? Commission will follow that company's confirmed payments.")}>Link</Btn></span> : "–"])} />
    <p className="text-xs text-slate-500 mt-2">Commission starts only after a won deal is linked to the real customer company and that company's payment is confirmed in the License Manager.</p></Card>;
}

function Library({ d, act }) {
  const blank = { id: null, title: "", category: "Product", description: "", body: "", url: "", required: false, ackKey: "", audience: "am" }; const [f, setF] = useState(blank);
  return (<>
    <Card title={f.id ? "Publish a new version" : "Publish material"}><form className="grid sm:grid-cols-2 gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/partners/materials", f, f.id ? "New version published." : "Published.")) setF(blank); }}>
      <Field label="Title"><Input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={["Product", "Pricing", "Industry", "Demo", "Presentations", "Scripts", "Objections", "Competitive", "Policy", "Brand"]} /></Field>
      <Field label="Link (https)"><Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
      <Field label="Who sees it"><Select value={f.audience || "am"} onChange={(e) => setF({ ...f, audience: e.target.value })} options={[["am", "Account Managers"], ["affiliate", "Affiliates"], ["csm", "Customer Success"], ["all", "Everyone"]]} /></Field>
      <Field label="Counts as acknowledgement of"><Select value={f.ackKey} onChange={(e) => setF({ ...f, ackKey: e.target.value })} options={[["", "Nothing"], ["commission_ack", "Commission plan"], ["conduct_ack", "Sales conduct rules"], ["lead_policy_ack", "Lead registration policy"]]} /></Field>
      <div className="sm:col-span-2"><Field label="Short description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
      <div className="sm:col-span-2"><Field label="Content (optional)"><Text value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field></div>
      <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} /> Required reading (partners must acknowledge)</label>
      <div className="flex gap-2"><Btn type="submit">{f.id ? "Publish version" : "Publish"}</Btn>{f.id && <Btn kind="secondary" type="button" onClick={() => setF(blank)}>Cancel</Btn>}</div></form></Card>
    <Card title="Library"><Table empty="Nothing published yet." cols={["Title", "Category", "Version", "Status", "Required", ""]} rows={(d.materials || []).map((x) => [x.title, x.category, `v${x.version}`, <Badge key="s" tone={x.status === "current" ? "green" : "slate"}>{label(x.status)}</Badge>, x.required ? "Yes" : "No", x.status === "current" ? <span key="a" className="flex gap-1"><Btn kind="secondary" onClick={() => setF({ ...x, ackKey: x.ackKey || "", url: x.url || "" })}>New version</Btn><Btn kind="secondary" onClick={() => act(`/api/partners/materials/${x.id}/archive`, {}, "Archived.")}>Archive</Btn></span> : ""])} /></Card>
  </>);
}

function Announce({ d, act, pName }) {
  const [f, setF] = useState({ title: "", body: "", category: "Update", requireAck: false }); const [rep, setRep] = useState({});
  return (<>
    <Card title="Publish an announcement"><form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/partners/announcements", f, "Published.")) setF({ ...f, title: "", body: "" }); }}>
      <div className="grid sm:grid-cols-3 gap-3"><Field label="Title"><Input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field><Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={["Update", "Product", "Pricing", "Policy", "Training", "Launch"]} /></Field><label className="text-sm flex items-end gap-2 pb-2"><input type="checkbox" checked={f.requireAck} onChange={(e) => setF({ ...f, requireAck: e.target.checked })} /> Ask partners to acknowledge</label></div>
      <Text required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /><Btn type="submit">Publish</Btn></form>
      <div className="mt-3"><Table empty="None yet." cols={["Published", "Title", "Category", "Acknowledged"]} rows={(d.announcements || []).map((a) => [date(a.publishedAt), a.title, a.category, a.requireAck ? a.ackCount : "–"])} /></div></Card>
    <Card title="Support requests">{(d.support || []).length ? d.support.map((s) => <div key={s.id} className="border border-slate-200 rounded-md p-3 mb-2"><p className="text-sm font-medium">{s.subject} <span className="text-xs text-slate-500">· {pName(s.partnerId)} · {s.category} · {date(s.createdAt)}</span> <Badge tone={tone(s.status)}>{label(s.status)}</Badge></p><p className="text-sm text-slate-600">{s.description}</p>{s.replies.map((r, i) => <p key={i} className="text-xs mt-1 text-slate-600">{r.by}: {r.text}</p>)}
      <div className="flex gap-2 mt-2"><Input placeholder="Reply" value={rep[s.id] || ""} onChange={(e) => setRep({ ...rep, [s.id]: e.target.value })} /><Btn kind="secondary" onClick={() => act(`/api/partners/support/${s.id}`, { text: rep[s.id], status: "waiting" }, "Reply sent.")}>Reply</Btn><Btn kind="secondary" onClick={() => act(`/api/partners/support/${s.id}`, { status: "resolved" }, "Resolved.")}>Resolve</Btn></div></div>) : <Empty>No requests.</Empty>}</Card>
  </>);
}

function Commission({ d, act, payeeName }) {
  const owner = d.me.isOwner; const L = d.ledger || []; const B = d.batches || []; const [ref, setRef] = useState({}); const [why, setWhy] = useState({}); const [pay, setPay] = useState({}); const [f, setF] = useState({ payee: "", currency: "USD", note: "" });
  const payees = [...(d.opsLead ? [["ops", payeeName({ earner: "ops" })]] : []), ...d.partners.map((p) => [`p:${p.id}`, p.name])];
  const open = L.filter((e) => e.status === "earned" && e.amount !== 0 && !e.batchId);
  const toPayee = (v) => (v === "ops" ? { kind: "ops" } : { kind: "partner", partnerId: v.slice(2) });
  const tot = (rows) => { const o = {}; rows.forEach((e) => (o[e.currency] = (o[e.currency] || 0) + e.amount)); return Object.entries(o).map(([c, v]) => money(v, c)).join(" · ") || "–"; };
  return (<>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat k="Earned, not in a batch" v={tot(open)} /><Stat k="Batches awaiting approval" v={B.filter((x) => x.status === "prepared").length} sub="Approved by the owner only" /><Stat k="Approved, to pay" v={B.filter((x) => x.status === "approved").length} /><Stat k="Paid batches" v={B.filter((x) => x.status === "paid").length} /></div>
    <Card title="1. Prepare a payout batch"><div className="grid sm:grid-cols-4 gap-3">
      <Field label="Pay to"><Select value={f.payee} onChange={(e) => setF({ ...f, payee: e.target.value })} options={[["", "Choose…"], ...payees]} /></Field>
      <Field label="Currency"><Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} options={["USD", "PKR", "EUR", "GBP"]} /></Field>
      <Field label="Note for the owner (optional)"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div className="flex items-end"><Btn disabled={!f.payee} onClick={async () => { if (await act("/api/partners/batches", { payee: toPayee(f.payee), currency: f.currency, note: f.note }, "Batch prepared and sent for the owner's approval.")) setF({ ...f, note: "" }); }}>Prepare batch</Btn></div></div>
      <p className="text-xs text-slate-500 mt-2">A batch takes every earned line for that person in that currency, refunds included. Pay by the 15th of the month after the customer paid. Finance prepares; only the owner approves; nobody approves their own payout.</p></Card>
    <Card title="2. Payout batches"><Table empty="No batches yet." cols={["Prepared", "Pay to", "Amount", "Lines", "Status", ""]} rows={B.map((x) => [date(x.preparedAt), payeeName(x.payee), money(x.amount, x.currency), x.entries, <span key="s"><Badge tone={tone(x.status === "prepared" ? "submitted" : x.status === "rejected" ? "rejected" : x.status === "approved" ? "approved" : "paid")}>{x.status === "prepared" ? "Awaiting owner" : label(x.status)}</Badge>{x.rejectedReason && <span className="block text-xs text-red-700">{x.rejectedReason}</span>}{x.reference && <span className="block text-xs text-slate-500">Ref {x.reference}</span>}</span>,
      x.status === "prepared" && owner && !(x.payee.kind === "ops" && x.payee.email === d.me.email) ? <span key="a" className="flex flex-wrap gap-1"><Btn onClick={() => act(`/api/partners/batches/${x.id}/decide`, { decision: "approve" }, "Approved. Make the payment, then record the reference.", `Approve paying ${payeeName(x.payee)} ${money(x.amount, x.currency)}?`)}>Approve</Btn><Input className="max-w-[140px]" placeholder="Reason to reject" value={why[x.id] || ""} onChange={(e) => setWhy({ ...why, [x.id]: e.target.value })} /><Btn kind="danger" onClick={() => act(`/api/partners/batches/${x.id}/decide`, { decision: "reject", reason: why[x.id] }, "Sent back for correction.")}>Reject</Btn></span>
      : x.status === "approved" ? <span key="p" className="flex flex-wrap gap-1"><Input className="max-w-[150px]" placeholder="Transfer reference" value={pay[x.id] || ""} onChange={(e) => setPay({ ...pay, [x.id]: e.target.value })} /><Btn kind="secondary" disabled={!pay[x.id]} onClick={() => act(`/api/partners/batches/${x.id}/paid`, { reference: pay[x.id] }, "Recorded as paid.")}>Record paid</Btn></span> : ""])} /></Card>
    <ByCustomer L={L} payeeName={payeeName} />
    <Card title="Commission ledger" action={<Btn kind="secondary" onClick={() => act("/api/partners/commission/sync", {}, "Synced with confirmed payments.")}>Sync payments</Btn>}>
      <Table empty="No commission yet. Lines appear when a customer's payment is confirmed in the License Manager." cols={["Earned", "To", "Customer", "Rule", "Amount", "Status", "Pay by"]} rows={L.map((e) => [date(e.earnedAt), payeeName(e), e.customer, <span key="r" className="text-xs">{e.explanation}{e.type === "earned" && e.status === "earned" && !e.batchId && <span className="flex gap-1 mt-1"><input className="border border-slate-300 rounded px-1 w-24 text-xs" placeholder="refund amt" value={ref[e.id] || ""} onChange={(x) => setRef({ ...ref, [e.id]: x.target.value })} /><button className="text-xs underline" onClick={() => { const reason = window.prompt("Reason for the partial refund adjustment?"); if (reason) act(`/api/partners/commission/${e.id}/partial-refund`, { refundAmount: ref[e.id], reason }, "Adjustment recorded."); }}>partial refund</button></span>}{e.type === "earned" && e.earnerEmail !== d.me.email && <button className="block text-xs underline mt-1" onClick={() => { const amount = window.prompt(`Manual adjustment for ${e.customer} (${e.currency}). Positive adds, negative takes away:`); if (!amount) return; const reason = window.prompt("Reason (shown to the owner and on the statement):"); if (reason) act(`/api/partners/commission/${e.id}/adjust`, { amount: Number(amount), reason }, "Adjustment recorded. It goes into the next batch for the owner to approve."); }}>manual adjustment</button>}</span>, money(e.amount, e.currency), <Badge key="s" tone={tone(e.type === "earned" ? e.status : e.type)}>{e.batchId && e.status === "earned" ? "In a batch" : label(e.type === "earned" ? e.status : e.type)}</Badge>, date(e.expectedPayDate)])} /></Card>
  </>);
}

function ByCustomer({ L, payeeName }) {
  const by = new Map(); for (const e of L) { const k = `${e.customer}|${e.partnerId || e.earnerEmail || ""}`; if (!by.has(k)) by.set(k, { customer: e.customer, who: payeeName(e), pkg: e.package, billing: e.billing, rows: [] }); by.get(k).rows.push(e); }
  const rows = [...by.values()].map((g) => ({ ...g, sales: sumBy(g.rows.filter((e) => e.type === "earned"), (e) => e.eligibleAmount || 0), earned: sumBy(g.rows, (e) => e.amount), adjustments: sumBy(g.rows.filter((e) => e.type !== "earned"), (e) => e.amount), paid: sumBy(g.rows.filter((e) => e.status === "paid"), (e) => e.amount), last: g.rows.map((e) => e.earnedAt).sort().reverse()[0] })).sort((a, b) => String(b.last).localeCompare(String(a.last)));
  const csv = () => csvDownload("inaya-commission-by-customer.csv", ["Customer", "Paid to", "Package", "Billing", "Sales (eligible)", "Commission (net)", "Refunds and adjustments", "Paid", "Last entry"], rows.map((r) => [r.customer, r.who, r.pkg, r.billing, curText(r.sales), curText(r.earned), curText(r.adjustments), curText(r.paid), String(r.last || "").slice(0, 10)]));
  return <Card title="Commission by customer" action={<Btn kind="secondary" onClick={csv}>Download CSV</Btn>}><Table empty="No commission yet." cols={["Customer", "Paid to", "Package", "Sales", "Commission (net)", "Refunds & adjustments", "Paid"]} rows={rows.map((r) => [r.customer, r.who, `${label(r.pkg || "")} ${r.billing ? `(${r.billing})` : ""}`, curText(r.sales), curText(r.earned), curText(r.adjustments), curText(r.paid)])} /></Card>;
}

function Settings({ d, act }) {
  const p = d.policy; const [r, setR] = useState(JSON.parse(JSON.stringify(p.rates)));
  return <Card title={`Commission policy v${p.version}`}><p className="text-sm text-slate-600 mb-3">Source: {p.source}. Changes create a new version from the effective date; earlier commission keeps the version it was calculated with. Only the owner can change this.</p>
    <Table cols={["Package", "Annual (once)", "Monthly (each paid month)"]} rows={Object.keys(r).map((k) => [label(k), <Input key="a" type="number" step="0.01" value={r[k].annual} onChange={(e) => setR({ ...r, [k]: { ...r[k], annual: Number(e.target.value) } })} />, <Input key="m" type="number" step="0.01" value={r[k].monthly} onChange={(e) => setR({ ...r, [k]: { ...r[k], monthly: Number(e.target.value) } })} />])} />
    <p className="text-xs text-slate-500 mt-2">Lead protection {p.protectionDays} days (+{p.extensionDays} after a demo or proposal) · monthly commission for {p.monthlyMonths} paid months · refunds within {p.refundWindowDays} days reverse commission ({p.partialRefund} for partial refunds).</p>
    <Btn className="mt-3" onClick={() => act("/api/partners/policy", { rates: r }, "New policy version saved.", "Save a new commission policy version? It must match the signed agreements.")}>Save new version</Btn>
    <OpsLeadSettings p={p} act={act} /></Card>;
}

function OpsLeadSettings({ p, act }) {
  const o = p.opsLead || {}; const [f, setF] = useState({ name: o.name || "", email: o.email || "", rate: o.rate ?? 0.05, startDate: o.startDate || "", monthlyMonths: o.monthlyMonths || 10, endDate: o.endDate || "", endType: o.endType || "resigned" });
  return <div className="border-t border-slate-200 mt-6 pt-4"><p className="text-sm font-medium">Finance &amp; Sales Operations Lead commission</p>
    <p className="text-xs text-slate-500 mb-3">From the Team Member Agreement: a share of every Business and Enterprise subscription sold, yearly plans once and monthly plans for up to the set number of paid months per new customer. Shown to finance; approved by the owner only.</p>
    <div className="grid sm:grid-cols-3 gap-3"><Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Sign-in email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field><Field label="Rate (0.05 = 5%)"><Input type="number" step="0.01" value={f.rate} onChange={(e) => setF({ ...f, rate: Number(e.target.value) })} /></Field>
      <Field label="Start date"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field><Field label="Monthly plans: paid months"><Input type="number" value={f.monthlyMonths} onChange={(e) => setF({ ...f, monthlyMonths: Number(e.target.value) })} /></Field><Field label="End date (only if they leave)"><Input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
      {f.endDate && <Field label="How it ended"><Select value={f.endType} onChange={(e) => setF({ ...f, endType: e.target.value })} options={[["resigned", "Resigned"], ["without_cause", "Ended without cause"], ["for_cause", "Ended for cause"]]} /></Field>}</div>
    <Btn className="mt-3" kind="secondary" onClick={() => act("/api/partners/policy", { opsLead: { ...f, endDate: f.endDate || null } }, "Saved as a new policy version.", "Save the team member's commission terms? They must match the signed agreement.")}>Save team member commission</Btn></div>;
}

// ---------------------------------------------------------------- Affiliate & Partner Program (SOW 16 Dec 2026)
const DUP = { self_referral: "Self-referral", existing_customer: "Existing customer", another_partner: "Another partner's protected lead", inaya_contact: "Inaya's own pipeline", two_codes: "Two different codes", added_after_signup: "Code added after signup (check with the customer)", another_partner_name: "Another partner" };
function Affiliates({ d, act, say }) {
  const [view, setView] = useState("applications"); const affs = d.affiliates || [], q = d.affiliateQueue || [];
  const ask = (msg) => { const r = window.prompt(msg); return r === null ? null : r.trim(); };
  const review = async (a, decision) => { const reason = decision === "approve" ? ask(`Approve ${a.name} as an affiliate? Press OK to approve. You can add a note for the record, or leave it empty.`) : ask(`Reason to ${decision} ${a.name} (recorded):`); if (reason === null && decision === "approve") say(`Not approved. ${a.name} is still waiting for a decision.`, true); if (reason === null || (decision !== "approve" && !reason)) return; await act(`/api/partners/affiliates/${a.id}/review`, { decision, reason }, "Saved."); };
  const decide = async (l, decision) => { const note = ask(`Reason to ${decision} this referral (recorded):`); if (!note) return; let customerOrgId; if (decision === "approve" && !l.customerOrg) { customerOrgId = ask("Customer company id to credit (leave empty to approve the lead only):") || undefined; } await act(`/api/partners/referrals/${l.id}/decide`, { decision, note, customerOrgId }, "Saved."); };
  const apps = affs.filter((a) => a.status === "applied"), members = affs.filter((a) => a.status !== "applied"); const open = q.filter((l) => ["duplicate_review", "submitted"].includes(l.status));
  return (<>
    {!d.affiliateProgramOn && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">The program is switched <b>off</b> (AFFILIATE_PROGRAM). The public form, links and new referrals are closed; existing records and commission are kept.</div>}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat k="Applications waiting" v={apps.length} /><Stat k="Active affiliates" v={affs.filter((a) => a.status === "active").length} sub={`${affs.filter((a) => a.status === "approved").length} yet to accept terms`} /><Stat k="Referrals to review" v={open.length} /><Stat k="Customers credited" v={q.filter((l) => l.status === "converted").length} /></div>
    <div className="flex gap-2">{[["applications", "Applications"], ["affiliates", "Affiliates"], ["referrals", "Referrals"]].map(([k, l]) => <Btn key={k} kind={view === k ? "primary" : "secondary"} onClick={() => setView(k)}>{l}</Btn>)}</div>
    {view === "applications" && <Card title="Applications"><Table empty="No applications waiting." cols={["Applicant", "Country", "Type", "Experience and plan", "Applied", ""]} rows={apps.map((a) => [<span key="n"><b>{a.name}</b><br /><span className="text-xs text-slate-500">{a.email}{a.application?.businessName ? ` · ${a.application.businessName}` : ""}{a.application?.website ? ` · ${a.application.website}` : ""}</span></span>, a.country, label(a.application?.kind), <span key="e" className="text-xs block max-w-md whitespace-pre-wrap">{[a.application?.experience, a.application?.markets && `Markets: ${a.application.markets}`, a.application?.strategy && `Plan: ${a.application.strategy}`].filter(Boolean).join("\n")}</span>, date(a.application?.appliedAt), <span key="b" className="flex gap-1"><Btn onClick={() => review(a, "approve")}>Approve</Btn><Btn kind="danger" onClick={() => review(a, "reject")}>Reject</Btn></span>])} /></Card>}
    {view === "affiliates" && <Card title="Affiliates"><Table empty="No affiliates yet." cols={["Affiliate", "Status", "Code", "Clicks", "Terms", ""]} rows={members.map((a) => [<span key="n"><b>{a.name}</b><br /><span className="text-xs text-slate-500">{a.email} · {a.country}</span></span>, <Badge key="s" tone={tone(a.status)}>{label(a.status)}</Badge>, <span key="c" className="font-mono">{a.code || "–"}</span>, a.clicks, a.agreement ? `v${a.agreement.version}, ${date(a.agreement.acceptedAt)}` : "Not accepted", <span key="b" className="flex gap-1">{["approved", "active"].includes(a.status) && <Btn kind="secondary" onClick={() => review(a, "suspend")}>Suspend</Btn>}{a.status === "suspended" && <Btn kind="secondary" onClick={() => review(a, "reinstate")}>Reinstate</Btn>}{!["rejected", "offboarded"].includes(a.status) && <Btn kind="danger" onClick={() => review(a, "offboard")}>End</Btn>}</span>])} /></Card>}
    {view === "referrals" && <Card title="Referrals"><p className="text-xs text-slate-500 mb-2">Doubtful referrals are never credited automatically. Approving credits the affiliate for that customer (one partner commission per customer); every decision needs a reason.</p><Table empty="No referrals yet." cols={["Business", "Affiliate", "Source", "Status", "Why review", "Customer company", ""]} rows={q.map((l) => [<span key="n">{l.company}<br /><span className="text-xs text-slate-500">{l.contactEmail || l.website || ""}</span></span>, l.affiliate?.name || "–", l.referral?.source ? label(l.referral.source) : "Registered", <Badge key="s" tone={tone(l.status)}>{label(l.status)}</Badge>, l.dupReason ? DUP[l.dupReason] || label(l.dupReason) : "–", l.customerOrg?.name || "–", ["duplicate_review", "submitted", "approved"].includes(l.status) && !(l.status === "approved" && !l.customerOrg) ? <span key="b" className="flex gap-1"><Btn onClick={() => decide(l, "approve")}>Approve</Btn><Btn kind="danger" onClick={() => decide(l, "reject")}>Reject</Btn></span> : l.status === "approved" ? <Btn key="b" kind="secondary" onClick={() => decide(l, "approve")}>Credit a customer</Btn> : null])} /></Card>}
  </>);
}

// Customer Success (owner request 20 Dec 2026): invite and activate Customer Success Managers, assign won customers to
// them, see onboarding progress and risk, decide the day-60 second half, approve fees (owner) and record payments (finance).
const blankAssign = { partnerId: "", customerName: "", customerOrgId: "", package: "business", billing: "annual", amName: "", contactName: "", contactEmail: "", contactPhone: "", timeZone: "", meetingTool: "", handoverNotes: "" };
function CustomerSuccess({ d, act }) {
  const mgr = d.me.roles.includes("manager"), fin = d.me.roles.includes("prep"); const csms = d.csms || []; const accounts = d.csAccounts || [];
  const [inv, setInv] = useState({ name: "", email: "" }); const [f, setF] = useState(blankAssign); const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const csmName = (id) => csms.find((c) => c.id === id)?.name || "–"; const U = "/api/partners/success";
  const pickCustomer = (orgId) => { const c = (d.customers || []).find((x) => x.orgId === orgId); setF({ ...f, customerOrgId: orgId, ...(c ? { customerName: f.customerName || c.name, package: c.csPackage || f.package, billing: c.billing || f.billing } : {}) }); };
  const feeRows = []; for (const a of accounts) for (const h of ["first", "second"]) { const x = a.fee?.[h]; if (!x || x.status === "none") continue; feeRows.push({ a, h, x }); }
  return (<>
    {mgr && <Card title="Customer Success Managers">
      {csms.length ? <Table cols={["Name", "Email", "Status", "Onboarding", "Payout", ""]} rows={csms.map((c) => [c.name, c.email, <Badge key="s" tone={tone(c.status)}>{label(c.status)}</Badge>, <details key="o"><summary className="cursor-pointer text-sm">{c.checklistDone}/{c.checklistTotal}</summary><ul className="mt-1 space-y-1">{c.checklist.map((x) => <li key={x.key} className="text-xs flex items-center gap-2">{x.done ? "✓" : "○"} {x.label}{!x.done && x.by === "management" && x.key !== "activation" && <button className="underline" onClick={() => act(`/api/partners/partners/${c.id}/checklist`, { key: x.key, done: true }, "Done.")}>mark done</button>}</li>)}</ul></details>, <details key="pay"><summary className="cursor-pointer text-sm">{c.payout ? `${c.payout.currency}${c.payout.accountLast4 ? ` ••••${c.payout.accountLast4}` : ""}` : "Add"}</summary><div className="mt-1 min-w-[18rem]"><PayoutDetails id={c.id} payout={c.payout} act={act} canReveal={d.me.roles.includes("finance")} /></div></details>,
        <span key="a" className="flex gap-2">{c.status !== "active" && c.status !== "offboarded" && <Btn kind="secondary" onClick={() => act(`/api/partners/partners/${c.id}/status`, { action: "activate" }, "Activated.")}>Activate</Btn>}{c.status === "active" && <Btn kind="secondary" onClick={() => { const r = window.prompt("Reason for suspending"); if (r) act(`/api/partners/partners/${c.id}/status`, { action: "suspend", reason: r }, "Suspended."); }}>Suspend</Btn>}</span>])} /> : <Empty>No Customer Success Managers yet.</Empty>}
      <form className="grid sm:grid-cols-3 gap-3 mt-3" onSubmit={async (e) => { e.preventDefault(); if (await act(`${U}/csms`, inv, "Invitation sent. They sign in at inayanetwork.com/success.")) setInv({ name: "", email: "" }); }}>
        <Field label="Name"><Input required value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></Field><Field label="Email"><Input required type="email" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></Field><div className="flex items-end"><Btn type="submit">Invite to /success</Btn></div></form>
    </Card>}
    {mgr && <Card title="Assign a customer">{csms.some((c) => c.status === "active") ? <form className="grid sm:grid-cols-3 gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act(`${U}/accounts`, f, "Assigned. They've been emailed to hold kickoff within 3 business days.")) setF(blankAssign); }}>
      <Field label="Customer Success Manager *"><Select required value={f.partnerId} onChange={set("partnerId")} options={[["", "Choose"], ...csms.filter((c) => c.status === "active").map((c) => [c.id, c.name])]} /></Field>
      <Field label="Paying company (optional)"><Select value={f.customerOrgId} onChange={(e) => pickCustomer(e.target.value)} options={[["", "Not linked"], ...(d.customers || []).map((c) => [c.orgId, `${c.name} (${c.plan})`])]} /></Field>
      <Field label="Customer company name *"><Input required value={f.customerName} onChange={set("customerName")} /></Field>
      <Field label="Package *"><Select value={f.package} onChange={set("package")} options={[["professional", "Professional ($100 fee)"], ["business", "Business ($150 fee)"], ["enterprise", "Enterprise ($250 fee)"], ["elite", "Elite up to 100 users ($600 fee)"], ["elite_large", "Elite 101 users or more ($1,200 fee)"], ["starter", "Starter (no fee)"]]} /></Field>
      <Field label="Billing"><Select value={f.billing} onChange={set("billing")} options={[["annual", "Annual"], ["monthly", "Monthly"]]} /></Field>
      <Field label="Account Manager"><Input value={f.amName} onChange={set("amName")} /></Field>
      <Field label="Customer contact"><Input value={f.contactName} onChange={set("contactName")} /></Field><Field label="Contact email"><Input type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field><Field label="Contact phone"><Input value={f.contactPhone} onChange={set("contactPhone")} /></Field>
      <Field label="Customer time zone"><Input value={f.timeZone} onChange={set("timeZone")} placeholder="e.g. America/New_York" /></Field>
      <Field label="Meetings by"><Select value={f.meetingTool} onChange={set("meetingTool")} options={[["", "Ask the customer"], ["google_meet", "Google Meet"], ["zoom", "Zoom"]]} /></Field>
      <div className="sm:col-span-3"><Field label="Handover notes (what was sold, modules, old system, anything promised)"><Text value={f.handoverNotes} onChange={set("handoverNotes")} /></Field></div>
      <div><Btn type="submit">Assign</Btn></div></form> : <Empty>Activate a Customer Success Manager first.</Empty>}</Card>}
    <Card title={`Customers in onboarding (${accounts.length})`}>{accounts.length ? <Table cols={["Customer", "Manager", "Package", "Status", "Steps", "Next", ""]} rows={accounts.map((a) => [<span key="c">{a.customerName} {a.risk && <Badge tone="red" >At risk</Badge>}{a.risk && <span className="block text-xs text-slate-500">{a.risk.note}</span>}</span>, csmName(a.partnerId), label(a.package), <Badge key="s" tone={tone(a.status)}>{label(a.status)}</Badge>, `${a.steps.filter((s) => s.done).length}/${a.steps.length}`, a.due?.[0] ? `${a.due[0].label} ${date(a.due[0].date)}${a.due[0].overdue ? " (overdue)" : ""}` : "–",
      mgr && !["cancelled", "completed"].includes(a.status) ? <Btn key="x" kind="secondary" onClick={() => { const r = window.prompt("Why is this customer closed? (before go-live no fee is due)"); if (r) act(`${U}/accounts/${a.id}/cancel`, { reason: r }, "Closed."); }}>Close</Btn> : ""])} /> : <Empty>No customers assigned yet.</Empty>}</Card>
    <Card title="Fees">{feeRows.length ? <Table cols={["Customer", "Manager", "Half", "Amount", "Status", ""]} rows={feeRows.map(({ a, h, x }) => [a.customerName, csmName(a.partnerId), h === "first" ? "At go-live" : "Day 60", money(x.amount, "USD"), <Badge key="s" tone={tone(x.status)}>{label(x.status)}{x.status === "not_earned" && x.dueAt ? ` · due ${date(x.dueAt)}` : ""}</Badge>,
      <span key="a" className="flex gap-2 flex-wrap">
        {mgr && h === "second" && x.status === "not_earned" && x.dueAt && Date.parse(x.dueAt) <= Date.now() && <><Btn kind="secondary" onClick={() => act(`${U}/accounts/${a.id}/second-half`, { stillPaying: true }, "Second half earned.", "Confirm the customer is still active and paying?")}>Still paying</Btn><Btn kind="secondary" onClick={() => { const r = window.prompt("Why is the second half not due? (customer cancelled or not paying)"); if (r) act(`${U}/accounts/${a.id}/second-half`, { stillPaying: false, note: r }, "Recorded: second half not due."); }}>Not paying</Btn></>}
        {d.me.isOwner && x.status === "earned" && <Btn kind="secondary" onClick={() => act(`${U}/accounts/${a.id}/approve`, { half: h }, "Approved for payment.")}>Approve</Btn>}
        {fin && x.status === "approved" && <Btn kind="secondary" onClick={() => { const r = window.prompt("Transfer reference"); if (r) act(`${U}/accounts/${a.id}/paid`, { half: h, reference: r }, "Payment recorded."); }}>Record paid</Btn>}
        {x.status === "paid" && <span className="text-xs text-slate-500">{date(x.paidAt)} · {x.reference}</span>}</span>])} /> : <Empty>No fees yet. The first half is earned when the manager confirms go-live.</Empty>}
      <p className="text-xs text-slate-500 mt-2">Statement to each Customer Success Manager by the 5th; payment by the 15th. The owner approves every fee; finance records the transfer reference.</p></Card>
  </>);
}

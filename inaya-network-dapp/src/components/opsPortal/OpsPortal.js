"use client";
// Inaya Finance & Sales Operations portal (/ops). The preparer records, imports, matches and prepares; the owner approves.
import { useCallback, useEffect, useState } from "react";
import { api, money, date, label, Shell, Card, Btn, Input, Select, Text, Field, Badge, Empty, Stat, Table, useMsg, Msg, SignIn } from "../salesPortal/ui";

const CATEGORIES = ["Software & hosting", "Marketing & ads", "Contractors & services", "Bank & payment fees", "Legal & registration", "Travel", "Equipment", "Office & internet", "Domains & email", "Other"];
const CURRENCIES = ["PKR", "USD", "EUR", "GBP"];
const MAX_FILE = 3 * 1024 * 1024;
const statusTone = (s) => ({ APPROVED: "green", PENDING_APPROVAL: "amber", DRAFT: "slate", REJECTED: "red", CANCELLED: "slate" }[s] || "slate");
const statusText = (s) => ({ PENDING_APPROVAL: "Waiting for approval" }[s] || label(String(s || "").toLowerCase()));
const fileB64 = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = rej; r.readAsDataURL(f); });
const fileText = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsText(f); });

export default function OpsPortal() {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [tab, setTab] = useState("home"); const [m, say] = useMsg();
  const load = useCallback(async () => { try { setD(await api("/api/ops")); setErr(null); } catch (e) { setErr(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (url, body, okText, confirmText) => { if (confirmText && !window.confirm(confirmText)) return null; try { const r = await api(url, { method: "POST", body: JSON.stringify(body || {}) }); if (okText) say(okText); await load(); return r || {}; } catch (e) { say(e.message, true); return null; } };
  if (err?.status === 401) return <SignIn title="Inaya Finance & Sales" returnTo="/ops" note="For Inaya's finance team. Sign in with the email Inaya invited." />;
  if (err) return <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6"><Card title="Access not available"><p className="text-sm text-slate-600">{err.message}</p></Card></div>;
  if (!d) return <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">Loading…</div>;
  const owner = d.me.role === "owner"; const open = (k) => d.todo.find((t) => t.key === k)?.count || null;
  const nav = owner
    ? [["home", "Home"], ["approvals", "Approvals", (open("approve_expenses") || 0) + (open("approve_batches") || 0) || null], ["expenses", "Expenses"], ["close", "Month close & reports"], ["setup", "Team member setup"]]
    : [["home", "Home"], ["expenses", "Expenses", open("drafts")], ["receipts", "Receipts", open("receipts")], ["bank", "Bank statements", open("unmatched")], ["close", "Month close & report"], ["sales", "Sales team"], ["mine", "My commission"], ["help", "How it works"]];
  const signOut = async () => { await fetch("/api/orgs/logout", { method: "POST", credentials: "include" }).catch(() => {}); location.reload(); };
  const P = { d, act, say, load, setTab, owner };
  return (
    <Shell title="Inaya Finance & Sales" subtitle={owner ? "Owner: approvals" : "Finance & Sales Operations"} nav={nav} tab={tab} setTab={setTab} user={d.me.email} onSignOut={signOut}>
      {tab === "home" && <Home {...P} />}
      {tab === "approvals" && owner && <Approvals {...P} />}
      {tab === "expenses" && <Expenses {...P} />}
      {tab === "receipts" && <Receipts {...P} />}
      {tab === "bank" && <Bank {...P} />}
      {tab === "close" && <Close {...P} />}
      {tab === "sales" && <Sales {...P} />}
      {tab === "mine" && <Mine {...P} />}
      {tab === "setup" && owner && <Setup {...P} />}
      {tab === "help" && <Help />}
      <Msg m={m} />
    </Shell>
  );
}

const sumText = (o) => Object.entries(o || {}).map(([c, v]) => money(v, c)).join(" · ") || "–";

function Home({ d, setTab, owner }) {
  const items = d.todo.filter((t) => t.count);
  return (<>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">{d.deadlines.map((x) => <div key={x.key} className={`rounded-lg border p-3 ${x.daysLeft < 0 ? "border-red-200 bg-red-50" : x.daysLeft <= 3 ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"}`}><p className="text-xs text-slate-500">{date(x.date)}</p><p className="text-sm font-medium mt-0.5">{x.label}</p><p className="text-xs mt-1 font-semibold">{x.daysLeft > 0 ? `${x.daysLeft} day${x.daysLeft === 1 ? "" : "s"} left` : x.daysLeft === 0 ? "Due today" : `${-x.daysLeft} day${x.daysLeft === -1 ? "" : "s"} ago`}</p></div>)}</div>
    <Card title={owner ? "Waiting for you" : "Your to-do list"}>{items.length ? <ul className="divide-y divide-slate-100">{items.map((t) => <li key={t.key} className="py-2.5 flex items-center justify-between gap-3"><span className="text-sm">{t.label}</span><span className="flex items-center gap-2 shrink-0"><span className="text-sm font-semibold rounded-full bg-amber-100 text-amber-800 px-2">{t.count}</span>{t.href ? <a className="text-sm underline" href={t.href}>Open</a> : <Btn kind="secondary" onClick={() => setTab(t.tab)}>Open</Btn>}</span></li>)}</ul> : <Empty>Nothing waiting. All clear.</Empty>}</Card>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat k={`Expenses in ${d.period}`} v={d.periodSummary.count} sub={`${d.periodSummary.noReceipt} without a receipt`} /><Stat k={`Spent in ${d.period} (approved + waiting)`} v={sumText(d.periodSummary.total)} /><Stat k="Bank lines to match" v={d.bank.unmatched} /><Stat k="Commission not yet in a batch" v={sumText(d.sales.earnedUnbatched)} /></div>
  </>);
}

function Expenses({ d, act, owner }) {
  const blank = { expenseDate: new Date().toISOString().slice(0, 10), vendor: "", category: CATEGORIES[0], amount: "", currency: "PKR", departmentId: d.departments[0]?.id || "", description: "", paidFrom: "" };
  const [f, setF] = useState(blank); const [filter, setFilter] = useState("open");
  const list = d.expenses.filter((e) => (filter === "open" ? ["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(e.status) : filter === "all" ? true : e.status === filter));
  const tr = (e, action, okText, confirmText) => act(`/api/orgs/finance/expenses/${e.id}/transition`, { orgId: d.orgId, action }, okText, confirmText);
  const create = async (body) => act("/api/orgs/finance/expenses", { orgId: d.orgId, ...body }, "Saved as a draft. Add the receipt, then submit it.");
  return (<>
    {!owner && <Card title="Record an expense"><form className="grid sm:grid-cols-3 gap-3" onSubmit={async (e) => { e.preventDefault(); const desc = [f.description, f.paidFrom ? `Paid from: ${f.paidFrom}` : ""].filter(Boolean).join(" · "); if (await create({ departmentId: f.departmentId, vendor: f.vendor, category: f.category, amount: Number(f.amount), currency: f.currency, expenseDate: f.expenseDate, description: desc })) setF(blank); }}>
      <Field label="Date"><Input type="date" required value={f.expenseDate} onChange={(e) => setF({ ...f, expenseDate: e.target.value })} /></Field>
      <Field label="Paid to (vendor)"><Input required value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
      <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={CATEGORIES.map((c) => [c, c])} /></Field>
      <Field label="Amount"><Input type="number" step="0.01" min="0.01" required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
      <Field label="Currency"><Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} options={CURRENCIES.map((c) => [c, c])} /></Field>
      <Field label="Paid from" hint="Which account the money left"><Input placeholder="e.g. NayaPay, bank, Payoneer card" value={f.paidFrom} onChange={(e) => setF({ ...f, paidFrom: e.target.value })} /></Field>
      {d.departments.length > 1 && <Field label="Department"><Select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })} options={d.departments.map((x) => [x.id, x.name])} /></Field>}
      <div className="sm:col-span-2"><Field label="What it was for"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
      <div className="flex items-end"><Btn type="submit" disabled={!f.departmentId}>Save draft</Btn></div></form>
      <p className="text-xs text-slate-500 mt-2">Have the receipt? Use <b>Receipts</b> instead: upload it and the expense is filled in for you, with the receipt attached.</p></Card>}
    <Card title="Expenses" action={<div className="w-44"><Select value={filter} onChange={(e) => setFilter(e.target.value)} options={[["open", "Open"], ["APPROVED", "Approved"], ["all", "All"]]} /></div>}>
      <Table empty="No expenses here." cols={["Date", "Vendor", "Category", "Amount", "Receipt", "Status", ""]} rows={list.map((e) => [date(e.expenseDate), <span key="v">{e.vendor}{e.description && <span className="block text-xs text-slate-500 max-w-[240px]">{e.description}</span>}</span>, e.category, money(e.amount, e.currency), e.receipt ? <Badge key="r" tone="green">Yes</Badge> : <Badge key="r" tone="amber">Missing</Badge>, <span key="s"><Badge tone={statusTone(e.status)}>{statusText(e.status)}</Badge>{e.note && <span className="block text-xs text-slate-600 mt-0.5">“{e.note}”</span>}</span>,
        owner ? "" : <span key="a" className="flex flex-wrap gap-1">{e.status === "DRAFT" && <Btn onClick={() => tr(e, "submit", "Sent to the owner for approval.", e.receipt ? null : "This expense has no receipt. Submit anyway? Add a note in the description saying why.")}>Submit</Btn>}{["DRAFT", "PENDING_APPROVAL"].includes(e.status) && <Btn kind="secondary" onClick={() => tr(e, "cancel", "Cancelled.", "Cancel this expense? It stays in the record as cancelled.")}>Cancel</Btn>}{e.status === "REJECTED" && <Btn kind="secondary" onClick={() => create({ departmentId: e.departmentId, vendor: e.vendor, category: e.category, amount: e.amount, currency: e.currency, expenseDate: String(e.expenseDate).slice(0, 10), description: `Corrected copy. ${e.description || ""}`.trim() })}>Record corrected copy</Btn>}</span>])} />
      <p className="text-xs text-slate-500 mt-2">Nothing is deleted. Cancelled and rejected expenses stay in the record (agreement clause 3.4).</p></Card>
  </>);
}

function Receipts({ d, act, say }) {
  const [rows, setRows] = useState(null); const [busy, setBusy] = useState(false); const [edit, setEdit] = useState({});
  const reload = useCallback(async () => { try { setRows((await api("/api/ops/receipts")).receipts); } catch (e) { say(e.message, true); } }, [say]);
  useEffect(() => { reload(); }, [reload]);
  const upload = async (files) => { setBusy(true); for (const f of [...files]) { if (f.size > MAX_FILE) { say(`${f.name} is larger than 3 MB. Take a smaller photo or a PDF.`, true); continue; } const r = await act("/api/ops/receipts", { filename: f.name, contentType: f.type || "application/pdf", contentBase64: await fileB64(f) }, null); if (r?.duplicate) say(`${f.name} was uploaded before.`, true); } setBusy(false); await reload(); say("Uploaded. Check what was read, then create the expense."); };
  const v = (r, k) => (edit[r.id]?.[k] ?? r[k] ?? "");
  const set = (r, k, val) => setEdit({ ...edit, [r.id]: { ...(edit[r.id] || {}), [k]: val } });
  return (<>
    <Card title="Upload receipts"><label className={`block border-2 border-dashed rounded-lg p-6 text-center text-sm cursor-pointer ${busy ? "opacity-50" : "hover:bg-slate-50"} border-slate-300`}><input type="file" accept="application/pdf,image/jpeg,image/png" multiple className="hidden" disabled={busy || !d.sources.some((s) => s.type === "UPLOAD")} onChange={(e) => upload(e.target.files)} />{busy ? "Uploading…" : d.sources.some((s) => s.type === "UPLOAD") ? "Tap to take a photo or choose PDFs / images (up to 3 MB each)" : "The receipts account isn't set up yet. Ask the owner to finish setup."}</label>
      <p className="text-xs text-slate-500 mt-2">The Bookkeeper reads the vendor, amount and date. You check them, then create the expense: it starts as a draft with the receipt attached.</p></Card>
    <Card title="Receipts to check">{rows === null ? <Empty>Loading…</Empty> : <Table empty="No receipts waiting." cols={["Uploaded", "File", "Vendor", "Amount", "Currency", "Date", "Category", ""]} rows={rows.map((r) => [date(r.createdAt), <span key="f" className="text-xs">{r.filename}{r.status === "DUPLICATE" && <Badge tone="amber">Duplicate</Badge>}{r.reason && <span className="block text-amber-700">{r.reason}</span>}</span>,
      <Input key="v" value={v(r, "vendor")} onChange={(e) => set(r, "vendor", e.target.value)} />, <Input key="t" type="number" step="0.01" value={v(r, "total")} onChange={(e) => set(r, "total", e.target.value)} />, <Select key="c" value={v(r, "currency") || "PKR"} onChange={(e) => set(r, "currency", e.target.value)} options={CURRENCIES.map((c) => [c, c])} />, <Input key="d" type="date" value={String(v(r, "date")).slice(0, 10)} onChange={(e) => set(r, "date", e.target.value)} />, <Select key="g" value={edit[r.id]?.category || CATEGORIES[0]} onChange={(e) => set(r, "category", e.target.value)} options={CATEGORIES.map((c) => [c, c])} />,
      <Btn key="p" disabled={r.status === "DUPLICATE"} onClick={async () => { if (await act(`/api/ops/receipts/${r.id}/post`, { vendor: v(r, "vendor"), total: v(r, "total"), currency: v(r, "currency") || "PKR", date: String(v(r, "date")).slice(0, 10), category: edit[r.id]?.category || CATEGORIES[0] }, "Expense created as a draft. Submit it from Expenses.")) reload(); }}>Create expense</Btn>])} />}</Card>
  </>);
}

function Bank({ d, act, say }) {
  const banks = d.sources.filter((s) => s.type === "BANK_ACCOUNT"); const [src, setSrc] = useState(banks[0]?.id || ""); const [busy, setBusy] = useState(false); const [lines, setLines] = useState(null); const [ex, setEx] = useState({});
  const reload = useCallback(async () => { try { setLines((await api("/api/ops/bank")).lines); } catch (e) { say(e.message, true); } }, [say]);
  useEffect(() => { reload(); }, [reload]);
  const importFile = async (f) => { if (!f) return; if (f.size > MAX_FILE) return say("The statement is larger than 3 MB. Export a shorter date range.", true); setBusy(true); const r = await act("/api/ops/statements", { sourceId: src, text: await fileText(f), format: /\.(ofx|qfx)$/i.test(f.name) ? "ofx" : null }, null); setBusy(false); if (r) say(`Imported ${r.imported} new line(s)${r.duplicates ? `, ${r.duplicates} already imported` : ""}${r.invalid ? `, ${r.invalid} unreadable` : ""}. ${r.matched ?? 0} matched automatically.`); reload(); };
  return (<>
    <Card title="Import a statement">{banks.length ? <div className="grid sm:grid-cols-3 gap-3 items-end">
      <Field label="Account"><Select value={src} onChange={(e) => setSrc(e.target.value)} options={banks.map((s) => [s.id, `${s.name}${s.currency ? ` (${s.currency})` : ""}`])} /></Field>
      <label className={`sm:col-span-2 block border-2 border-dashed rounded-lg p-4 text-center text-sm cursor-pointer border-slate-300 ${busy ? "opacity-50" : "hover:bg-slate-50"}`}><input type="file" accept=".csv,.ofx,.qfx,text/csv" className="hidden" disabled={busy || !src} onChange={(e) => importFile(e.target.files?.[0])} />{busy ? "Importing and matching…" : "Choose the statement file (CSV or OFX)"}</label></div> : <Empty>No bank accounts are set up yet. Ask the owner to finish setup.</Empty>}
      <p className="text-xs text-slate-500 mt-2">Ask for the <b>CSV</b> download from the bank, NayaPay or Payoneer. A PDF statement can't be read automatically: record those lines as expenses by hand. Importing the same file twice is safe; repeated lines are skipped.</p></Card>
    <Card title="Lines to match" action={<Btn kind="secondary" onClick={reload}>Refresh</Btn>}>{lines === null ? <Empty>Loading…</Empty> : <Table empty="Every imported line is matched." cols={["Date", "Account", "Description", "Amount", "Suggestion", ""]} rows={lines.map((l) => [date(l.date), l.account, <span key="d" className="text-xs">{l.description}{l.counterparty && <span className="block text-slate-500">{l.counterparty}</span>}</span>, <span key="a" className={l.direction === "CREDIT" ? "text-emerald-700" : ""}>{l.direction === "CREDIT" ? "+" : "−"}{money(Math.abs(l.amount), l.currency)}</span>,
      l.suggestion ? <span key="s" className="text-xs">{label(String(l.suggestion.kind).toLowerCase())} {l.suggestion.number || ""} {l.suggestion.party || ""} <Badge tone="blue">{Math.round((l.suggestion.confidence || 0) * 100)}%</Badge></span> : <span key="s" className="text-xs text-slate-400">None</span>,
      <span key="x" className="flex flex-wrap gap-1">{l.suggestion && <Btn onClick={async () => { if (await act(`/api/ops/bank/${l.id}/confirm`, {}, "Matched.")) reload(); }}>Confirm match</Btn>}{l.direction === "DEBIT" && <><Select value={ex[l.id] || CATEGORIES[0]} onChange={(e) => setEx({ ...ex, [l.id]: e.target.value })} options={CATEGORIES.map((c) => [c, c])} /><Btn kind="secondary" onClick={async () => { const r = await act(`/api/ops/bank/${l.id}/expense`, { category: ex[l.id] || CATEGORIES[0] }, null); if (r) { say(r.matched ? "Expense created as a draft and matched. Add the receipt, then submit it." : "Expense created as a draft. Add the receipt, then submit it."); reload(); } }}>Record as expense</Btn></>}</span>])} />}
      <p className="text-xs text-slate-500 mt-2">Money in (customer payments) is matched to invoices. Marking an invoice paid always waits for the owner.</p></Card>
  </>);
}

function Close({ d, act, owner }) {
  const prev = d.period; const [period, setPeriod] = useState(prev); const scan = period === prev ? d.bank.scan : null;
  const months = Array.from({ length: 12 }, (_, i) => { const dt = new Date(Date.UTC(Number(prev.slice(0, 4)), Number(prev.slice(5, 7)) - 1 - i, 1)); return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`; }).filter((x) => x >= "2026-12"); // records start 1 Dec 2026
  const sent = d.reports.filter((r) => r.period === period);
  return (<>
    <Card title="Month" action={<div className="w-40"><Select value={period} onChange={(e) => setPeriod(e.target.value)} options={months.map((x) => [x, x])} /></div>}>
      {scan ? <><p className="text-sm mb-2">{scan.ready ? <Badge tone="green">Ready: nothing blocking</Badge> : <Badge tone="amber">{scan.blocking} item(s) blocking</Badge>}</p>
        <Table cols={["Check", "Count", "Status"]} rows={scan.checklist.map((k) => [k.label, k.count, <Badge key="s" tone={k.status === "OK" ? "green" : k.status === "BLOCKING" ? "red" : "amber"}>{label(k.status.toLowerCase())}</Badge>])} empty="" />
        {!owner && <div className="flex flex-wrap gap-2 mt-3"><Btn kind="secondary" onClick={() => act("/api/orgs/finance/bookkeeper/periods/" + period + "/start", { orgId: d.orgId }, "Month-close started.")}>Start month close</Btn><Btn kind="secondary" onClick={() => act("/api/orgs/finance/bookkeeper/periods/" + period + "/close", { orgId: d.orgId }, "Month marked as reviewed.", "Mark this month as reviewed? Do this once everything is matched.")}>Mark month reviewed</Btn></div>}
        <p className="text-xs text-slate-500 mt-2">{scan.note}</p></> : <p className="text-sm text-slate-600">The checklist shows the month being closed ({prev}). Reports are available for any month.</p>}
    </Card>
    <Card title={`Report for ${period}`}>
      <div className="flex flex-wrap gap-2"><a className="px-3 py-1.5 rounded-md text-sm border border-slate-300" href={`/api/ops/report?period=${period}&format=pdf`}>Download PDF</a><a className="px-3 py-1.5 rounded-md text-sm border border-slate-300" href={`/api/ops/report?period=${period}&format=csv`}>Download spreadsheet</a>
        {!owner && <Btn onClick={() => act("/api/ops/report/send", { period }, "Report emailed to the owner.", `Email the ${period} report to the owner now?`)}>Send to the owner</Btn>}</div>
      <p className="text-xs text-slate-500 mt-2">{sent.length ? `Sent ${sent.map((r) => date(r.sentAt)).join(", ")}.` : "Not sent yet."} Due by the 10th of the next month. Every download is logged and marked confidential.</p></Card>
  </>);
}

function Sales({ d }) {
  const b = d.sales.batches;
  return (<>
    {!d.sales.teamActive && <Card title="Sales team: not started yet"><p className="text-sm text-slate-600">There are no active Account Managers yet, so there is no commission to prepare and no payout deadline. Once the first Account Manager is activated, commission is prepared and paid by the 15th of each month.</p></Card>}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat k="Leads waiting for review" v={d.sales.leadsWaiting} /><Stat k="Commission not yet in a batch" v={sumText(d.sales.earnedUnbatched)} /><Stat k="Batches waiting for the owner" v={b.filter((x) => x.status === "prepared").length} /><Stat k="Approved, to record as paid" v={b.filter((x) => x.status === "approved").length} /></div>
    <Card title="Sales team console"><p className="text-sm text-slate-600">Account Managers, onboarding, lead review, pipeline, support, announcements and commission batches are in the Partner Console.</p><a href="/partners" className="inline-block mt-3 px-3 py-1.5 rounded-md text-sm text-white" style={{ background: "#0a0e14" }}>Open the Partner Console</a></Card>
  </>);
}

function Mine({ d }) {
  const s = d.myCommission;
  if (!s) return <Card title="My commission"><Empty>Your commission isn't set up yet.</Empty></Card>;
  return (<>
    <div className="grid grid-cols-3 gap-3"><Stat k="Earned, not yet approved" v={sumText(s.totals.earned)} /><Stat k="Approved, to be paid" v={sumText(s.totals.approved)} /><Stat k="Paid" v={sumText(s.totals.paid)} /></div>
    <Card title="My commission lines"><Table empty="No commission yet. Lines appear when a new Business or Enterprise customer's payment is confirmed." cols={["Earned", "Customer", "Rule", "Amount", "Status"]} rows={s.entries.map((e) => [date(e.earnedAt), e.customer, <span key="r" className="text-xs">{e.explanation}</span>, money(e.amount, e.currency), <Badge key="s" tone={e.status === "paid" ? "green" : e.status === "approved" ? "blue" : e.amount < 0 ? "red" : "slate"}>{e.batchId && e.status === "earned" ? "In a batch" : label(e.type === "earned" ? e.status : e.type)}</Badge>])} />
      <p className="text-xs text-slate-500 mt-2">You prepare your own payout batch like any other; only the owner can approve it (agreement clause 3.3).</p></Card>
  </>);
}

function Approvals({ d, act }) {
  const pend = d.expenses.filter((e) => e.status === "PENDING_APPROVAL"); const [note, setNote] = useState({}); const B = d.sales.batches;
  const tr = (e, action, okText) => act(`/api/orgs/finance/expenses/${e.id}/transition`, { orgId: d.orgId, action, note: note[e.id] || undefined }, okText);
  return (<>
    <Card title="Expenses waiting for your approval"><Table empty="Nothing waiting." cols={["Date", "Vendor", "Category", "Amount", "Receipt", "Recorded by", ""]} rows={pend.map((e) => [date(e.expenseDate), <span key="v">{e.vendor}{e.description && <span className="block text-xs text-slate-500 max-w-[240px]">{e.description}</span>}</span>, e.category, money(e.amount, e.currency), e.receipt ? <Badge key="r" tone="green">Yes</Badge> : <Badge key="r" tone="amber">Missing</Badge>, <span key="b" className="text-xs">{e.createdBy}</span>,
      <span key="a" className="flex flex-wrap gap-1"><Btn onClick={() => tr(e, "approve", "Approved.")}>Approve</Btn><Input className="max-w-[150px]" placeholder="Reason (to reject)" value={note[e.id] || ""} onChange={(x) => setNote({ ...note, [e.id]: x.target.value })} /><Btn kind="danger" disabled={!note[e.id]} onClick={() => tr(e, "reject", "Rejected with your note.")}>Reject</Btn></span>])} /></Card>
    <Card title="Commission payout batches"><Table empty="No batches." cols={["Prepared", "Pay to", "Amount", "Lines", "Status", ""]} rows={B.filter((x) => ["prepared", "approved"].includes(x.status)).map((x) => [date(x.preparedAt), x.payee.kind === "ops" ? "Finance & Sales Ops Lead (team member)" : "Account Manager", money(x.amount, x.currency), x.entries, <Badge key="s" tone={x.status === "approved" ? "blue" : "amber"}>{x.status === "approved" ? "Approved: pay it" : "Waiting for you"}</Badge>,
      x.status === "prepared" ? <span key="a" className="flex flex-wrap gap-1"><Btn onClick={() => act(`/api/ops/batches/${x.id}/decide`, { decision: "approve" }, "Approved. Pay it, then the team records the reference.", `Approve this payout of ${money(x.amount, x.currency)}?`)}>Approve</Btn><Input className="max-w-[150px]" placeholder="Reason (to reject)" value={note[x.id] || ""} onChange={(e) => setNote({ ...note, [x.id]: e.target.value })} /><Btn kind="danger" disabled={!note[x.id]} onClick={() => act(`/api/ops/batches/${x.id}/decide`, { decision: "reject", reason: note[x.id] }, "Sent back.")}>Reject</Btn></span> : <span key="p" className="text-xs text-slate-500">After paying, send the reference to the team</span>])} />
      <p className="text-xs text-slate-500 mt-2">Full details for each batch are in the <a className="underline" href="/partners">Partner Console</a> under Commission Review.</p></Card>
  </>);
}

function Setup({ d, act }) {
  const [f, setF] = useState({ name: "", email: "", startDate: "2026-12-06", rate: 0.05 });
  const [acc, setAcc] = useState([{ on: true, type: "UPLOAD", name: "Receipts", currency: "" }, { on: true, type: "BANK_ACCOUNT", name: "Bank account (owner)", currency: "PKR" }, { on: true, type: "BANK_ACCOUNT", name: "NayaPay", currency: "PKR" }, { on: true, type: "BANK_ACCOUNT", name: "Payoneer", currency: "USD" }]);
  return (<>
    <Card title="1. Set up the team member's workspace"><p className="text-sm text-slate-600 mb-3">Gives the email a restricted workspace: expenses, receipts, bank matching, month close, the sales team and commission batches. They can't approve anything, and they can't see the data room, cap table, investor or founder records, settings, members or HR. <b>Nothing is emailed in this step.</b></p>
      <div className="grid sm:grid-cols-2 gap-3"><Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Sign-in email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field><Field label="Start date (commission from)"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field><Field label="Commission rate (0.05 = 5%)"><Input type="number" step="0.01" value={f.rate} onChange={(e) => setF({ ...f, rate: Number(e.target.value) })} /></Field></div>
      <p className="text-xs font-semibold text-slate-500 mt-4 mb-1">ACCOUNTS TO MATCH STATEMENTS AGAINST</p>
      {acc.map((a, i) => <div key={i} className="flex flex-wrap items-center gap-2 py-1"><input type="checkbox" checked={a.on} onChange={(e) => setAcc(acc.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} /><Input className="max-w-[220px]" value={a.name} onChange={(e) => setAcc(acc.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />{a.type === "BANK_ACCOUNT" ? <div className="w-24"><Select value={a.currency} onChange={(e) => setAcc(acc.map((x, j) => (j === i ? { ...x, currency: e.target.value } : x)))} options={CURRENCIES.map((c) => [c, c])} /></div> : <span className="text-xs text-slate-500">receipt uploads</span>}</div>)}
      <Btn className="mt-3" disabled={!f.email || !f.name} onClick={() => act("/api/ops/setup", { ...f, accounts: acc.filter((a) => a.on) }, "Saved. Nothing was sent.", `Set up ${f.email} with the restricted finance & sales workspace?`)}>Save setup</Btn></Card>
    <Card title="2. Send the sign-in invite"><p className="text-sm text-slate-600">Emails a one-time sign-in link (valid 30 minutes). After that, they sign in at inayanetwork.com/ops with their email. Send it when you're ready, for example after the signed agreement arrives.</p>
      <Btn className="mt-3" disabled={!f.email} onClick={() => act("/api/ops/invite", { email: f.email }, "Invite sent.", `Email the sign-in invite to ${f.email} now?`)}>Send invite</Btn></Card>
  </>);
}

function Help() {
  const steps = [
    ["Every expense", "Upload the receipt under Receipts, check the vendor, amount and date, and create the expense. No receipt? Record it under Expenses and say why. Then submit it: the owner approves or rejects."],
    ["Once a month", "The owner sends the statement files (CSV) for each account. Import each under Bank statements. Most lines match automatically. Confirm the suggestions, and record unexplained payments as expenses."],
    ["By the 10th", "Clear the month-close checklist, mark the month reviewed, and send the report to the owner from Month close & report."],
    ["By the 15th", "In the Partner Console, prepare a payout batch for each Account Manager, and for your own commission. The owner approves and pays; you record the transfer reference."],
    ["Every day", "Review Account Manager leads and keep an eye on their pipeline in the Partner Console."],
  ];
  return <Card title="How it works"><ol className="space-y-3">{steps.map(([t, x], i) => <li key={t} className="flex gap-3"><span className="w-6 h-6 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold flex items-center justify-center shrink-0">{i + 1}</span><div><p className="text-sm font-medium">{t}</p><p className="text-sm text-slate-600">{x}</p></div></li>)}</ol>
    <p className="text-xs text-slate-500 mt-4">You prepare; the owner approves every payment. Nothing is ever deleted; changes keep a note. Keep company data in this workspace, not on personal devices or accounts.</p></Card>;
}

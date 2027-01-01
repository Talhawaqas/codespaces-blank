"use client";

// src/components/business/SwitchToInayaView.js
//
// "Switch to Inaya": drop every export file from the old system at once (or read a connected Shopify/WooCommerce store),
// see what was recognised and what will be set up, then move everything with one button. Used in two places:
//   - Business OS > Settings > Switch to Inaya (owner/admin), with "Let Inaya set this up for me",
//   - /admin/switchover (Inaya success manager), only for companies that turned that on.
// Files are read in this browser; only the needed columns are sent. The server re-checks every row (lib/switchover.js).

import { useCallback, useEffect, useRef, useState } from "react";
import { Card, Note, Err, Btn, fmtTime } from "./nas/ui";
import { parseCsv } from "../../lib/csvParse.js";
import { convertFile, EXPORT_HELP, splitForSwitch } from "../../lib/switchoverFormats.js";
import { uploadDocumentFile, abandonChunkedUpload } from "../viewer/documentFiles";

// Attached documents from the old system (PDF invoices, scanned receipts, contracts) go to Documents,
// encrypted on this device with a passkey the customer chooses -- the same upload as Documents itself.
export const DOC_RE = /\.(pdf|jpe?g|png|webp|gif|heic|heif|tiff?|docx?|txt|zip)$/i;

const LABEL = { supplier: "Suppliers", customer: "Customers", product: "Products", stock: "Opening stock", employee: "Employees", opening_balance: "Opening balances", open_invoice: "Open customer invoices", open_bill: "Open supplier bills", sales_history: "Sales history" };
const STATUS = { PLANNED: "Checked, not moved yet", RUNNING: "Moving…", COMPLETED: "Done", PARTIAL: "Done with some rows left out", FAILED: "Not moved" };

function Table({ columns, rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead><tr className="text-xs text-[var(--inaya-text-muted)]">{columns.map((c) => <th key={c} className="py-1 pr-3 font-medium">{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-white/5">{r.map((v, j) => <td key={j} className="py-1.5 pr-3 align-top">{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

async function readTable(file) {
  if (/\.xlsx$/i.test(file.name)) {
    const m = await import("read-excel-file/universal");
    const sheets = await m.default(file);
    const data = (Array.isArray(sheets) ? sheets[0]?.data : null) || [];
    return data.filter((r) => r.some((c) => c !== null && String(c).trim() !== "")).map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c === null ? "" : String(c))));
  }
  if (/\.xls$/i.test(file.name)) throw new Error(`${file.name}: old .xls files can't be read. Save it as .xlsx or CSV.`);
  return parseCsv(await file.text());
}

export default function SwitchToInayaView({ orgId, admin = false }) {
  const base = admin ? "/api/admin/switchover" : "/api/orgs/switchover";
  const [info, setInfo] = useState(null); const [channels, setChannels] = useState([]); const [useStore, setUseStore] = useState([]);
  const [source, setSource] = useState(""); const [converted, setConverted] = useState([]); const [plan, setPlan] = useState(null); const raw = useRef([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [msg, setMsg] = useState("");

  const load = useCallback(() => fetch(`${base}?orgId=${orgId}`, { cache: "no-store" }).then((r) => r.json()).then((d) => (d.error ? setError(d.error) : setInfo(d))).catch(() => setError("Could not load this page.")), [base, orgId]);
  useEffect(() => { load(); if (!admin) fetch(`/api/orgs/online/channels?orgId=${orgId}`).then((r) => r.json()).then((d) => setChannels((d.channels || []).filter((c) => c.status !== "DISCONNECTED"))).catch(() => {}); }, [load, admin, orgId]);

  const [docs, setDocs] = useState([]); const [passkey, setPasskey] = useState(""); const [docResult, setDocResult] = useState(null);
  async function pick(e) {
    setError(""); setPlan(null); setDocResult(null); const all = [...(e.target.files || [])].slice(0, 300); const out = [];
    setDocs(all.filter((f) => DOC_RE.test(f.name))); const files = all.filter((f) => !DOC_RE.test(f.name));
    for (const f of files) {
      try { const rows = await readTable(f); raw.current[out.length] = { name: f.name, headers: rows[0] || [], rows: rows.slice(1) }; out.push(convertFile(raw.current[out.length])); }
      catch (err) { raw.current[out.length] = null; out.push({ name: f.name, unknown: true, message: err.message, records: {} }); }
    }
    setConverted(out);
  }
  // A customised export Inaya did not recognise: the customer says what it holds and it is read again on this device.
  function choose(i, as) {
    const r = raw.current[i]; if (!r) return; setPlan(null);
    setConverted((list) => list.map((f, k) => (k === i ? (as ? convertFile({ ...r, as }) : convertFile(r)) : f)));
  }

  async function post(body) {
    const r = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) });
    const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw new Error(d.error || `Request failed (${r.status}).`); return d;
  }
  const act = async (fn) => { setBusy(true); setError(""); setMsg(""); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  // Big moves run in parts (lib/switchoverFormats.js splitForSwitch): part 1 is checked here; "Move" runs each part,
  // checking the next one only after the previous has finished, so its customers and products already exist.
  const parts = useRef([]); const [part, setPart] = useState(null);
  const depts = info?.departments || []; const [deptId, setDeptId] = useState("");
  const departmentId = depts.length > 1 ? (depts.some((d) => d.id === deptId) ? deptId : depts[0].id) : null;
  const planPart = async (i) => (await post({ action: "plan", converted: parts.current[i], departmentId, source: source || null, storeChannelIds: i === 0 ? useStore : [] })).plan;
  const check = () => act(async () => { parts.current = splitForSwitch(converted.filter((f) => !f.unknown)); setPart(parts.current.length > 1 ? { i: 0, n: parts.current.length } : null); setPlan(await planPart(0)); });
  const run = () => act(async () => {
    const n = parts.current.length || 1; let current = plan; const done = [];
    for (let i = part?.i || 0; i < n; i++) {
      if (i > (part?.i || 0)) {
        current = await planPart(i);
        if ((current.steps || []).some((x) => x.check === "problem")) { setPart({ i, n }); setPlan(current); setMsg(`Parts 1 to ${i} are in Inaya. Part ${i + 1} of ${n} needs fixes before it can move.`); load(); return; }
      }
      const d = await post({ action: "run", planId: current.id }); done.push(d.plan);
      if (d.plan.status !== "COMPLETED") { current = d.plan; break; }
      current = d.plan;
    }
    const merged = done.length > 1 ? { ...current, status: done.every((p) => p.status === "COMPLETED") ? "COMPLETED" : "PARTIAL", results: Object.values(done.flatMap((p) => p.results || []).reduce((m, r) => {
      const k = m[r.type] || (m[r.type] = { ...r, created: 0, duplicates: 0, rowErrors: 0, failed: 0, problems: [] });
      k.created += r.created || 0; k.duplicates += r.duplicates || 0; k.rowErrors += r.rowErrors || 0; k.failed += r.failed || 0; k.problems.push(...(r.problems || []).slice(0, 10)); if (r.status !== "COMPLETED") k.status = r.status; return m; }, {})) } : current;
    setPart(null); setPlan(merged);
    if (docs.length && !admin) await moveDocs(merged.departmentId || current.departmentId || null);
    setMsg(merged.status === "COMPLETED" ? `Everything has been moved into Inaya${done.length > 1 ? ` (in ${done.length} parts)` : ""}.` : "Finished. Some rows were left out; see below."); load();
  });
  // Documents: into Documents > (the switch's department, else the first one, else "Main") > "Moved from <old system>".
  async function moveDocs(departmentId) {
    if (!docs.length) return null;
    const j = async (url, body) => { const r = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) } : { cache: "no-store" }); const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw Object.assign(new Error(d.error || `Request failed (${r.status}).`), { status: r.status }); return d; };
    let dept = departmentId;
    if (!dept) { const list = (await j(`/api/orgs/departments?orgId=${orgId}`)).departments || []; dept = list[0]?.id || (await j("/api/orgs/departments", { name: "Main" })).id; }
    const name = `Moved from ${(source || "old system").trim().slice(0, 60)}`;
    const proj = ((await j(`/api/orgs/projects?orgId=${orgId}&departmentId=${dept}`)).projects || []).find((p) => p.name === name) || (await j("/api/orgs/projects", { departmentId: dept, name }));
    const res = { moved: 0, already: 0, failed: [], folder: name };
    for (const f of docs) {
      try {
        const u = await uploadDocumentFile(f, passkey, { orgId });
        try { await j("/api/orgs/documents", { departmentId: dept, projectId: proj.id, filename: f.name, fileHash: u.fileHash, sizeBytes: u.sizeBytes, cidAlpha: u.cidAlpha, cidBeta: u.cidBeta, chunkedUploadToken: u.chunkedUploadToken }); res.moved++; }
        catch (err) { abandonChunkedUpload(orgId, u.chunkedUploadToken); if (err.status === 409) res.already++; else throw err; }
      } catch (err) { res.failed.push(`${f.name}: ${err.message}`); }
    }
    setDocResult(res); return res;
  }
  const docsOnly = () => act(async () => { const r = await moveDocs(null); setMsg(`${r.moved} document${r.moved === 1 ? "" : "s"} moved into Documents.`); });
  const assist = (allow) => act(async () => { await post({ action: "assist", allow }); setMsg(allow ? `Inaya can set this up for you for the next 7 days.` : "Permission withdrawn."); load(); });

  const recognised = converted.filter((f) => !f.unknown);
  const canPlan = recognised.length > 0 || useStore.length > 0;
  const steps = plan?.results || plan?.steps || [];

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold">Switch to Inaya{admin ? " (for this company)" : ""}</h2>
        <p className="text-sm text-[var(--inaya-text-muted)]">Moving from another system? Export your data there, drop all the files here at once, and Inaya sets everything up: the department, warehouse, suppliers, customers, products and opening stock. Nothing already in Inaya is changed, and running it twice never adds anything twice.</p>
      </header>
      <Err error={error} />
      {msg && <p className="text-sm text-emerald-400" role="status">{msg}</p>}

      {!admin && info && (
        <Card title="Let Inaya set this up for me">
          <Note>Prefer that we do it? Turn this on and send your export files to your Inaya success manager (or contact@inayanetwork.com). For 7 days they can check and move your data, and nothing else. You can withdraw this at any time, and every step shows in your activity log.</Note>
          {info.assist?.active
            ? <div className="flex flex-wrap items-center gap-3 text-sm"><span className="text-emerald-400">On until {fmtTime(info.assist.expiresAt)}</span><Btn small busy={busy} onClick={() => assist(false)}>Withdraw</Btn></div>
            : <Btn small busy={busy} onClick={() => assist(true)}>Let Inaya set this up for me</Btn>}
        </Card>
      )}

      <Card title="1. Export from your old system">
        <p className="text-xs text-[var(--inaya-text-muted)]">Step-by-step: <a href="/docs/products/switch-to-inaya" target="_blank" rel="noopener" className="text-[var(--inaya-accent)] hover:underline">migration guide</a>.</p>
        <details className="text-xs text-[var(--inaya-text-muted)]"><summary className="cursor-pointer">How to export from Shopify, WooCommerce, QuickBooks, Xero, Zoho, Square, Loyverse, Odoo or a spreadsheet</summary>
          <ul className="mt-2 space-y-2">{Object.entries(info?.help || EXPORT_HELP).map(([sys, lines]) => <li key={sys}><b>{sys}:</b> {lines.join(" ")}</li>)}</ul>
        </details>
        <label className="block text-xs"><span className="text-[var(--inaya-text-muted)]">Old system (optional, for your records)</span>
          <input value={source} onChange={(e) => setSource(e.target.value)} maxLength={80} placeholder="e.g. Shopify and QuickBooks" className="mt-1 w-full max-w-sm rounded border border-white/10 bg-transparent px-2 py-1.5 text-sm" /></label>
      </Card>

      <Card title="2. Add the files">
        <input type="file" multiple accept=".csv,.xlsx,.xls,text/csv,.pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.tif,.tiff,.doc,.docx,.txt,.zip,image/*,application/pdf" onChange={pick} aria-label="Export files" className="text-sm" />
        {channels.length > 0 && (
          <div className="space-y-1 text-sm">{channels.map((ch) => (
            <label key={ch.id} className="flex items-center gap-2"><input type="checkbox" checked={useStore.includes(ch.id)} onChange={(e) => setUseStore((p) => (e.target.checked ? [...p, ch.id] : p.filter((x) => x !== ch.id)))} />Also read products from my connected store: {ch.name || ch.address} ({ch.platform === "SHOPIFY" ? "Shopify" : "WooCommerce"})</label>
          ))}</div>
        )}
        {converted.length > 0 && (
          <Table columns={["File", "Recognised as", "Records"]} rows={converted.map((f, i) => [f.name, <span key="a">{f.unknown ? <span className="text-amber-300">{f.message}</span> : `${f.system}: ${f.what}`}
            {raw.current[i] && (f.unknown || f.system === "Chosen by you") && <select aria-label={`What ${f.name} holds`} className="ml-2 text-xs bg-transparent border border-[var(--inaya-border)] rounded px-1" value={f.system === "Chosen by you" ? Object.keys(f.records || {})[0] || "" : ""} onChange={(e) => choose(i, e.target.value)}>
              <option value="">This file is...</option>{Object.entries(LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</span>,
            f.unknown ? "-" : Object.entries(f.records || {}).map(([k, v]) => `${LABEL[k]} ${v.length}`).join(", ")])} />
        )}
        {docs.length > 0 && (admin
          ? <Note tone="warn">{docs.length} document{docs.length === 1 ? "" : "s"} (PDFs, scans) left out: documents are encrypted with the company&apos;s own passkey, so the company uploads them itself.</Note>
          : <div className="space-y-1 text-sm">
            <p><b>Documents:</b> {docs.length} file{docs.length === 1 ? "" : "s"} (PDFs, scans, images) will go to Documents, in a folder called &quot;Moved from {source || "old system"}&quot;. They are encrypted on this device first.</p>
            <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Passkey for the documents</span><input aria-label="Passkey for the documents" type="password" value={passkey} onChange={(e) => setPasskey(e.target.value)} placeholder="Passkey for the documents (you need it to open them)" className="w-full max-w-sm rounded border border-white/10 bg-transparent px-2 py-1.5 text-sm" /></label>
            {!canPlan && <Btn small busy={busy} disabled={!passkey} onClick={docsOnly}>Move the documents</Btn>}
          </div>)}
        {depts.length > 1 && (
          <label className="block text-xs"><span className="text-[var(--inaya-text-muted)]">Department the records go into</span>
            <select aria-label="Department the records go into" value={departmentId || ""} onChange={(e) => { setDeptId(e.target.value); setPlan(null); }} className="mt-1 block w-full max-w-sm rounded border border-white/10 bg-transparent px-2 py-1.5 text-sm">
              {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select></label>
        )}
        <Btn busy={busy} disabled={!canPlan} onClick={check}>Check everything (nothing is saved)</Btn>
      </Card>

      {plan && (
        <Card title={`3. ${plan.status === "PLANNED" ? `Check the plan, then move${part ? ` (part ${part.i + 1} of ${part.n}; the other parts are checked and moved one after another)` : ""}` : "Result"}`} right={<span className="text-xs text-[var(--inaya-text-muted)]">{STATUS[plan.status] || plan.status}</span>}>
          {plan.setup?.length > 0 && <Note>{plan.status === "PLANNED" ? "Inaya will first create" : "Inaya created"} {plan.setup.join(" and ")}.</Note>}
          <Table columns={plan.results ? ["Step", "Added", "Already there", "Rows with problems", "Status"] : ["Step", "Rows", "Check"]}
            rows={steps.map((s) => plan.results
              ? [s.label, s.created ?? 0, s.duplicates ?? 0, (s.rowErrors ?? 0) + (s.failed ?? 0), s.error || s.note || (s.status === "COMPLETED" ? "Done" : s.status)]
              : [s.label, s.rows, s.check === "ok" ? `${s.summary.ready} ready, ${s.summary.duplicates} already there, ${s.summary.errors} with problems` : s.check === "problem" ? <span className="text-amber-300">{s.problem}</span> : s.note])} />
          {steps.some((s) => (s.sampleProblems || s.problems || []).length) && (
            <details className="text-xs"><summary className="cursor-pointer">Rows left out and why</summary>
              <ul className="mt-2 space-y-1">{steps.flatMap((s) => (s.sampleProblems || s.problems || []).map((p, i) => <li key={`${s.type}-${i}`}>{s.label}, row {p.row}: {[...(p.errors || []), p.duplicate, p.error].filter(Boolean).join(" ")}</li>))}</ul>
            </details>
          )}
          {plan.status === "PLANNED" && <Btn busy={busy} disabled={steps.some((s) => s.check === "problem") || (docs.length > 0 && !admin && !passkey)} onClick={run}>Move everything into Inaya</Btn>}
          {plan.status === "PLANNED" && steps.some((s) => s.check === "problem") && <Note tone="warn">Fix the files marked above and check again. Nothing has been saved.</Note>}
        </Card>
      )}

      {docResult && (
        <Card title="Documents">
          <p className="text-sm">{docResult.moved} moved into Documents &gt; {docResult.folder}{docResult.already ? `, ${docResult.already} already there` : ""}{docResult.failed.length ? `, ${docResult.failed.length} not moved` : ""}.</p>
          {docResult.failed.length > 0 && <ul className="text-xs text-amber-300 space-y-1">{docResult.failed.map((x) => <li key={x}>{x}</li>)}</ul>}
        </Card>
      )}

      {info?.plans?.length > 0 && (
        <Card title="Earlier switches">
          <Table columns={["When", "From", "Status", "By"]} rows={info.plans.map((p) => [fmtTime(p.createdAt), p.source || "-", STATUS[p.status] || p.status, p.runBy || p.createdByEmail])} />
        </Card>
      )}
    </div>
  );
}

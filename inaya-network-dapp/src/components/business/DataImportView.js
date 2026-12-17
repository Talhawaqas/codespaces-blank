"use client";

// src/components/business/DataImportView.js
//
// Settings > Import data (owner/admin). Bring existing records in from CSV or Excel: pick what to import, download the
// template if wanted, choose the file, check which column is which, preview (nothing is saved), then import.
// The server (src/lib/businessImport.js) re-checks everything; this screen only reads the file and shows results.

import { useEffect, useMemo, useState } from "react";
import { Card, Note, Err, Btn, Select, Table, fmtTime } from "./nas/ui";
import { parseCsv } from "../../lib/csvParse.js";

const ORDER = ["product", "customer", "supplier", "stock", "employee", "opening_balance", "open_invoice", "open_bill", "sales_history"];
const HINT = {
  product: "Products first, so opening stock can find them by SKU.",
  stock: "Import products and create your warehouses first. Every row must be right: opening stock is saved all rows or none.",
  opening_balance: "One row per account. Debits must equal credits. Saved as one journal entry, all rows or none. Use account codes from Finance → Chart of accounts (e.g. 1000 Cash, 1100 Receivables, 2000 Payables, 3000 Owner's equity), or your old system's account names with an Account type column: missing accounts are created.",
  open_invoice: "Invoices your customers still owe. Import customers first. They show as unpaid and can be marked paid; they don't post to the books again because the total is already in your opening balances.",
  open_bill: "Bills you still owe suppliers. Import suppliers first. Paying one later records the payment; the bill itself isn't posted again (it's in your opening balances).",
  sales_history: "Past sales, for reference and reports. They are shown as paid and never posted to the books.",
  employee: "Employees start as Onboarding. To give someone a sign-in, invite them under Members.",
};

async function readFile(file) {
  if (/\.(xlsx)$/i.test(file.name)) {
    const m = await import("read-excel-file/universal");
    const sheets = await m.default(file);
    const data = Array.isArray(sheets) ? (sheets[0]?.data || []) : [];
    return data.filter((r) => r.some((c) => c !== null && String(c).trim() !== ""));
  }
  if (/\.(xls)$/i.test(file.name)) throw new Error("Old .xls files can't be read. Save as .xlsx or CSV.");
  return parseCsv(await file.text());
}

export default function DataImportView({ orgId }) {
  const [meta, setMeta] = useState(null); const [depts, setDepts] = useState([]); const [history, setHistory] = useState([]);
  const [type, setType] = useState("product"); const [dept, setDept] = useState("");
  const [file, setFile] = useState(null); const [table, setTable] = useState(null); const [mapping, setMapping] = useState({});
  const [preview, setPreview] = useState(null); const [result, setResult] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const loadHistory = () => fetch(`/api/orgs/imports?orgId=${orgId}`).then((r) => r.json()).then((d) => setHistory(d.imports || [])).catch(() => {});
  useEffect(() => {
    fetch("/api/orgs/imports").then((r) => r.json()).then((d) => setMeta(d.types)).catch(() => setError("Could not load the import options."));
    fetch(`/api/orgs/departments?orgId=${orgId}`).then((r) => r.json()).then((d) => { setDepts(d.departments || []); if (d.departments?.length === 1) setDept(d.departments[0].id); }).catch(() => {});
    loadHistory();
  }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = meta?.[type];
  const reset = () => { setPreview(null); setResult(null); setError(""); };

  async function choose(f) {
    reset(); setFile(f); setTable(null); setMapping({});
    if (!f) return;
    try {
      if (f.size > 10 * 1024 * 1024) throw new Error("Files up to 10 MB. Split bigger files.");
      const rows = await readFile(f);
      if (rows.length < 2) throw new Error("The file needs a header row and at least one data row.");
      setTable({ headers: rows[0].map((h) => String(h ?? "")), rows: rows.slice(1).map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c === null || c === undefined ? "" : String(c)))) });
    } catch (e) { setError(e.message || "The file could not be read."); }
  }

  async function send(action) {
    setBusy(true); setError(""); if (action === "preview") setResult(null);
    try {
      const res = await fetch("/api/orgs/imports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, action, type, table, mapping: Object.keys(mapping).length ? mapping : undefined, departmentId: t?.needsDepartment ? dept : undefined, fileName: file?.name }) });
      const d = await res.json();
      if (action === "preview") { if (d.mapping) setMapping(d.mapping); else if (d.suggestedMapping) setMapping(d.suggestedMapping); }
      if (!res.ok) { setError(d.error || "Something went wrong."); if (d.summary) setPreview(d); }
      else if (action === "preview") setPreview(d); else { setResult(d); setPreview(null); loadHistory(); }
    } catch { setError("Could not reach the server. Nothing was saved."); }
    setBusy(false);
  }

  const columnOptions = useMemo(() => [{ value: "", label: "— not in file —" }, ...(table?.headers || []).map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }))], [table]);
  const problemRows = (preview?.rows || []).filter((r) => r.errors.length || r.duplicate);

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold">Import data</h2>
        <p className="text-sm text-[var(--inaya-text-muted)]">Bring in your existing records from a CSV or Excel (.xlsx) file. You'll see a preview first; nothing is saved until you press Import. Existing records are never changed: matching rows are skipped.</p>
      </header>
      <Card title="1. What are you importing?">
        <div className="grid gap-2 sm:grid-cols-2">
          <Select id="imp-type" label="Type" value={type} onChange={(v) => { setType(v); setMapping({}); reset(); }} options={ORDER.filter((k) => meta?.[k]).map((k) => ({ value: k, label: meta[k].label }))} />
          {t?.needsDepartment && <Select id="imp-dept" label="Department" value={dept} onChange={(v) => { setDept(v); reset(); }} options={[{ value: "", label: "Choose…" }, ...depts.map((d) => ({ value: d.id, label: d.name }))]} />}
        </div>
        {HINT[type] && <Note>{HINT[type]}</Note>}
        <a className="mt-2 inline-block text-sm underline" href={`/api/orgs/imports?template=${type}`} download>Download the {t?.label || ""} template (CSV)</a>
      </Card>
      <Card title="2. Choose your file">
        <input aria-label="File to import" type="file" accept=".csv,.xlsx,text/csv" onChange={(e) => choose(e.target.files?.[0] || null)} className="text-sm" />
        {table && <p className="mt-1 text-xs text-[var(--inaya-text-muted)]">{table.rows.length} data row(s) found in {file?.name}.</p>}
      </Card>
      {table && t && (
        <Card title="3. Check the columns">
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(t.fields).map(([f, info]) => (
              <Select key={f} id={`map-${f}`} label={`${info.label}${info.required ? " (required)" : ""}`} value={Number.isInteger(mapping[f]) ? String(mapping[f]) : ""}
                onChange={(v) => { reset(); setMapping((m) => { const n = { ...m }; if (v === "") delete n[f]; else n[f] = Number(v); return n; }); }} options={columnOptions} />
            ))}
          </div>
          <p className="mt-1 text-xs text-[var(--inaya-text-muted)]">Columns are matched automatically when you preview; change any that are wrong.</p>
          <Btn busy={busy} disabled={t.needsDepartment && !dept} onClick={() => send("preview")}>Preview (nothing is saved)</Btn>
        </Card>
      )}
      <Err error={error} />
      {preview?.summary && (
        <Card title="4. Preview">
          <p className="text-sm" role="status">{preview.summary.rows} rows: <b>{preview.summary.ready} ready</b>, {preview.summary.errors} with errors, {preview.summary.duplicates} already exist or repeat (skipped).
            {preview.summary.totals?.quantity !== undefined && <> Total quantity: <b>{preview.summary.totals.quantity}</b>.</>}
            {preview.summary.totals?.debit !== undefined && <> Debits <b>{preview.summary.totals.debit.toFixed(2)}</b>, credits <b>{preview.summary.totals.credit.toFixed(2)}</b>.</>}
          </p>
          {preview.summary.blocking && <Note tone="warn">{preview.summary.blocking}</Note>}
          {problemRows.length > 0 && <Table columns={[{ key: "row", label: "Row" }, { key: "msg", label: "Problem" }]} rows={problemRows.slice(0, 200).map((r) => ({ row: r.row, msg: r.errors.length ? r.errors.join(" ") : `Skipped: ${r.duplicate}` }))} />}
          {problemRows.length > 200 && <p className="text-xs">Showing the first 200 problems.</p>}
          {!preview.summary.blocking && preview.summary.ready > 0 && <Btn busy={busy} onClick={() => send("commit")}>Import {preview.summary.ready} row(s)</Btn>}
        </Card>
      )}
      {result?.run && (
        <Note tone={result.run.status === "COMPLETED" ? undefined : "warn"}>
          {result.alreadyImported ? "This exact file was already imported; nothing new was added." : `Import ${result.run.status.toLowerCase()}: ${result.run.counts?.created ?? 0} created, ${result.run.counts?.skippedDuplicates ?? 0} skipped as existing, ${result.run.counts?.rowErrors ?? 0} with errors${result.run.counts?.failed ? `, ${result.run.counts.failed} could not be saved (import the same file again to retry them)` : ""}.`}
        </Note>
      )}
      <Card title="Import history">
        {history.length === 0 ? <p className="text-sm text-[var(--inaya-text-muted)]">No imports yet.</p> : (
          <Table columns={[{ key: "when", label: "When" }, { key: "label", label: "Type" }, { key: "file", label: "File" }, { key: "status", label: "Result" }, { key: "by", label: "By" }]}
            rows={history.map((h) => ({ when: fmtTime(h.createdAt), label: h.label, file: h.fileName || "—", by: h.createdByEmail,
              status: `${h.status}${h.counts ? ` · ${h.counts.created} created, ${h.counts.skippedDuplicates} skipped, ${h.counts.rowErrors} errors` : ""}${h.reconciliation?.quantityInFile !== undefined ? ` · qty ${h.reconciliation.quantityImported}/${h.reconciliation.quantityInFile}` : ""}${h.error ? ` · ${h.error}` : ""}` }))} />
        )}
      </Card>
    </div>
  );
}

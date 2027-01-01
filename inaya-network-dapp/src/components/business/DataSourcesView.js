"use client";

// src/components/business/DataSourcesView.js
//
// Mainframe & Legacy Data Access + Real-Time SQL Virtualization SOW,
// Section 23 -- Connector Administration UI. Same self-contained-view
// pattern as CloudBackupSchedulerView.js (provider-specific credential
// form) and IntegrationsView.js (catalog + explicit status states) --
// all thin, real calls against the real API routes, no client-side
// simulation of a connection test or metadata import.

import { useState, useEffect, useCallback } from "react";
import EmptyState from "../EmptyState";

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

// Every connector offered here is real and was tested against the real
// system (or, for mainframe files, real COBOL/EBCDIC data). Live VSAM/IMS
// access is not offered: it needs a z/OS system to test against. See
// docs/MAINFRAME_DATA_ACCESS_CAPABILITY_AUDIT.md.
// Field options: optional (not required), secret (password input), multiline (textarea), choices (select).
const CONNECTOR_FIELDS = {
  relational: [
    { key: "filePath", label: "SQLite file path" },
  ],
  rmsOpenVms: [
    { key: "host", label: "OpenVMS host" },
    { key: "username", label: "Username" },
    { key: "password", label: "Password", secret: true },
    { key: "filePath", label: "File (e.g. DKA0:[DATA]CUSTOMERS.DAT)" },
  ],
  adabas: [
    { key: "host", label: "Adabas host" },
    { key: "port", label: "ADATCP port (default 60001)", optional: true },
    { key: "dbid", label: "Database ID (DBID)" },
    { key: "fileNumber", label: "File number" },
    { key: "tableName", label: "Table name (optional)", optional: true },
    { key: "fieldNames", label: 'Column names, JSON (optional), e.g. {"AA":"PERSONNEL_ID"}', optional: true, multiline: true },
  ],
  mainframeFile: [
    { key: "transport", label: "Transport", choices: ["sftp", "ftps", "ftp"] },
    { key: "host", label: "Host" },
    { key: "port", label: "Port (optional)", optional: true },
    { key: "username", label: "Username" },
    { key: "password", label: "Password (or private key below)", secret: true, optional: true },
    { key: "privateKey", label: "SSH private key (optional)", optional: true, multiline: true, secret: true },
    { key: "path", label: "File path, or z/OS dataset in quotes: 'PROD.CUST.UNLOAD'" },
    { key: "copybook", label: "COBOL copybook", multiline: true },
    { key: "recordFormat", label: "Record format", choices: ["F", "V", "VB"] },
    { key: "recordLength", label: "Record length (optional, fixed files)", optional: true },
    { key: "codepage", label: "Code page", choices: ["cp037", "cp1140", "cp500", "cp273", "ascii", "latin1"] },
    { key: "segmentField", label: "IMS: segment code field (optional)", optional: true },
    { key: "segments", label: 'IMS: segments JSON (optional), e.g. {"CUST":"CUSTOMER-SEG"}', optional: true, multiline: true },
    { key: "parents", label: 'IMS: parents JSON (optional), e.g. {"ORDER-SEG":"CUSTOMER-SEG"}', optional: true, multiline: true },
  ],
};

const CONNECTOR_LABELS = {
  relational: "Relational (SQLite reference connector)",
  rmsOpenVms: "OpenVMS RMS (SSH)",
  adabas: "Adabas (ADATCP)",
  mainframeFile: "Mainframe file: VSAM / IMS unload, sequential (copybook)",
};

const STATUS_STYLES = {
  CONNECTED: "bg-emerald-400/10 text-emerald-400 border-emerald-400/30",
  DEGRADED: "bg-amber-400/10 text-amber-400 border-amber-400/30",
  AUTHENTICATION_FAILED: "bg-red-400/10 text-red-400 border-red-400/30",
  SOURCE_UNAVAILABLE: "bg-red-400/10 text-red-400 border-red-400/30",
  SCHEMA_ERROR: "bg-amber-400/10 text-amber-400 border-amber-400/30",
  DISABLED: "border-white/10 text-[var(--inaya-text-muted)]",
  UNKNOWN: "border-white/10 text-[var(--inaya-text-muted)]",
};

function RegisterForm({ orgId, onChanged }) {
  const [name, setName] = useState("");
  const [connectorType, setConnectorType] = useState("relational");
  const [fields, setFields] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const defaults = Object.fromEntries(CONNECTOR_FIELDS[connectorType].filter((f) => f.choices).map((f) => [f.key, f.choices[0]]));
      const credentials = Object.fromEntries(Object.entries({ ...defaults, ...fields }).filter(([, v]) => v !== ""));
      await api("/api/orgs/data-sources", { method: "POST", body: JSON.stringify({ orgId, name: name.trim(), connectorType, credentials }) });
      setName("");
      setFields({});
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-white/10 p-4 space-y-3">
      <div className="text-sm font-semibold">Register a data source</div>
      <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Name <span className="text-red-400">*</span></span><input
        type="text" value={name} onChange={(e) => setName(e.target.value)} required
        className="w-full rounded border border-white/10 bg-transparent px-3 py-2 text-sm"
      /></label>
      <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Type</span><select value={connectorType} onChange={(e) => { setConnectorType(e.target.value); setFields({}); }} className="w-full rounded border border-white/10 bg-transparent px-3 py-2 text-sm">
        {Object.keys(CONNECTOR_FIELDS).map((type) => (
          <option key={type} value={type}>{CONNECTOR_LABELS[type]}</option>
        ))}
      </select></label>
      {CONNECTOR_FIELDS[connectorType].map((f) => {
        const common = {
          key: f.key, value: fields[f.key] ?? (f.choices ? f.choices[0] : ""), required: !f.optional, "aria-label": f.label,
          onChange: (e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value })),
          className: "w-full rounded border border-white/10 bg-transparent px-3 py-2 text-sm",
        };
        if (f.choices) return <select {...common}>{f.choices.map((c) => <option key={c} value={c}>{f.label}: {c}</option>)}</select>;
        if (f.multiline) return <textarea {...common} rows={f.key === "copybook" ? 8 : 3} placeholder={f.label} spellCheck={false} style={f.secret ? { WebkitTextSecurity: "disc" } : undefined} className={`${common.className} font-mono`} />;
        return <input {...common} type={f.secret ? "password" : "text"} placeholder={f.label} autoComplete="off" />;
      })}
      {error && <div className="text-sm text-red-400">{error}</div>}
      <button type="submit" disabled={busy} className="rounded bg-[var(--inaya-accent)] px-4 py-2 text-sm font-medium disabled:opacity-50">
        {busy ? "Registering…" : "Register & Test Connection"}
      </button>
      <p className="text-xs text-[var(--inaya-text-muted)]">
        VSAM and IMS are read from unloaded files with your copybook. Live VSAM/IMS access (CICS, IMS Connect)
        isn&apos;t offered: it needs a z/OS system to test against.
      </p>
    </form>
  );
}

function DataSourceRow({ orgId, dataSource, onChanged }) {
  const [expanded, setExpanded] = useState(false);
  const [tables, setTables] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function test() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/orgs/data-sources/${dataSource._id}`, { method: "PATCH", body: JSON.stringify({ orgId, action: "test" }) });
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function importSchema() {
    setBusy(true);
    setError("");
    try {
      const result = await api(`/api/orgs/data-sources/${dataSource._id}/metadata`, { method: "POST", body: JSON.stringify({ orgId }) });
      setTables(result.tables);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadTables() {
    setExpanded((prev) => !prev);
    if (!tables) {
      try {
        const result = await api(`/api/orgs/data-sources/${dataSource._id}/metadata?orgId=${orgId}`);
        setTables(result.tables);
      } catch (err) {
        setError(err.message);
      }
    }
  }

  async function remove() {
    if (!confirm(`Delete data source "${dataSource.name}"? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await api(`/api/orgs/data-sources/${dataSource._id}`, { method: "DELETE", body: JSON.stringify({ orgId }) });
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-white/10 p-4 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="font-medium">{dataSource.name}</div>
          <div className="text-xs text-[var(--inaya-text-muted)]">{CONNECTOR_LABELS[dataSource.connectorType] || dataSource.connectorType}</div>
        </div>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs ${STATUS_STYLES[dataSource.status] || STATUS_STYLES.UNKNOWN}`}>{dataSource.status}</span>
      </div>
      {dataSource.lastHealthDetail && <div className="text-xs text-[var(--inaya-text-muted)]">{dataSource.lastHealthDetail}</div>}
      {error && <div className="text-sm text-red-400">{error}</div>}
      <div className="flex flex-wrap gap-2 pt-1">
        <button onClick={test} disabled={busy} className="rounded border border-white/10 px-3 py-1.5 text-xs">Test Connection</button>
        <button onClick={importSchema} disabled={busy} className="rounded border border-white/10 px-3 py-1.5 text-xs">Import &amp; Publish Schema</button>
        <button onClick={loadTables} className="rounded border border-white/10 px-3 py-1.5 text-xs">{expanded ? "Hide" : "Show"} Virtual Tables</button>
        <button onClick={remove} disabled={busy} className="rounded border border-red-400/30 text-red-400 px-3 py-1.5 text-xs">Delete</button>
      </div>
      {expanded && (
        <div className="pt-2 space-y-1">
          {tables === null && <div className="text-xs text-[var(--inaya-text-muted)]">Loading…</div>}
          {tables?.length === 0 && <div className="text-xs text-[var(--inaya-text-muted)]">No virtual tables published yet — import the schema first.</div>}
          {tables?.map((t) => (
            <div key={t.name} className="rounded border border-white/10 px-3 py-2 text-xs">
              <div className="font-mono font-medium">{t.name}</div>
              <div className="text-[var(--inaya-text-muted)]">{t.columns.map((c) => `${c.name}: ${c.sqlType}`).join(", ")}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function DataSourcesView({ orgId }) {
  const [dataSources, setDataSources] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await api(`/api/orgs/data-sources?orgId=${orgId}`);
      setDataSources(result.dataSources);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-6">
      <RegisterForm orgId={orgId} onChanged={load} />
      {error && <div className="text-sm text-red-400">{error}</div>}
      {dataSources === null && <div className="text-sm text-[var(--inaya-text-muted)]">Loading…</div>}
      {dataSources?.length === 0 && (
        <EmptyState title="No data sources yet" description="Register a data source above to start virtualizing it as live SQL." />
      )}
      <div className="space-y-3">
        {dataSources?.map((ds) => (
          <DataSourceRow key={ds._id} orgId={orgId} dataSource={ds} onChanged={load} />
        ))}
      </div>
    </div>
  );
}

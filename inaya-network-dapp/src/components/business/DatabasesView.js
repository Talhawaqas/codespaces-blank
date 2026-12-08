"use client";

// src/components/business/DatabasesView.js
//
// Business Workspace > Databases: provision and manage a real managed-Postgres instance through a configured
// provider (currently Supabase). Owner/admin only -- a real, potentially billable external resource.
// RDS/SageMaker/Document Intelligence Gap Expansion SOW, Workstream A.

import { useEffect, useState, useCallback } from "react";
import { Note } from "./nas/ui";

const field = "w-full rounded border border-white/10 bg-transparent px-3 py-2 text-sm";
const label = "mb-1 block text-xs font-medium text-[var(--inaya-text-muted)]";
const btn = "rounded border border-[var(--inaya-accent)] px-3 py-1.5 text-xs font-medium text-[var(--inaya-accent)] disabled:opacity-50";

export default function DatabasesView({ orgId }) {
  const [instances, setInstances] = useState([]);
  const [providers, setProviders] = useState([]);
  const [form, setForm] = useState({ providerName: "", name: "", organizationSlug: "", region: "us-east-1", dbPassword: "", highAvailability: false });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/orgs/rds/instances?orgId=${orgId}`).then((x) => x.json()).catch(() => ({ instances: [], availableProviders: [] }));
    setInstances(r.instances || []); setProviders(r.availableProviders || []);
    if (!form.providerName && r.availableProviders?.length) setForm((f) => ({ ...f, providerName: r.availableProviders[0] }));
  }, [orgId, form.providerName]);
  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function provision(e) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    const res = await fetch("/api/orgs/rds/instances", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...form }) });
    const body = await res.json();
    if (!res.ok) setError(body.error || "Could not provision this instance.");
    else { setNotice(`Provisioning "${form.name}" -- this can take a minute.`); setForm((f) => ({ ...f, name: "", dbPassword: "" })); load(); }
    setBusy(false);
  }

  async function lifecycle(instanceId, action) {
    setBusy(true);
    const res = await fetch(`/api/orgs/rds/instances/${instanceId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, action }) });
    const body = await res.json();
    if (!res.ok) setError(body.error || "Could not do that.");
    setBusy(false); load();
  }

  async function remove(instanceId, name) {
    const confirmName = window.prompt(`Type "${name}" to permanently delete this instance. This cannot be undone.`);
    if (confirmName !== name) return;
    setBusy(true);
    const res = await fetch(`/api/orgs/rds/instances/${instanceId}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, confirmName }) });
    const body = await res.json();
    if (!res.ok) setError(body.error || "Could not delete this instance.");
    setBusy(false); load();
  }

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-lg font-semibold">Databases</h2>
        <p className="text-sm text-[var(--inaya-text-muted)]">A real, managed PostgreSQL instance, hosted by a configured external provider (Vercel serverless cannot itself run a database engine, so this always provisions a real instance elsewhere on your behalf).</p>
      </header>

      {!providers.length && <Note>No database provider is configured on this server yet. Ask your operator to set SUPABASE_ACCESS_TOKEN.</Note>}

      {!!providers.length && (
        <form onSubmit={provision} className="max-w-xl space-y-3 rounded border border-white/10 p-4">
          <div>
            <label htmlFor="rds-provider" className={label}>Provider</label>
            <select id="rds-provider" className={field} value={form.providerName} onChange={set("providerName")}>{providers.map((p) => <option key={p} value={p}>{p}</option>)}</select>
          </div>
          <div><label htmlFor="rds-name" className={label}>Instance name</label><input id="rds-name" className={field} value={form.name} onChange={set("name")} required maxLength={63} placeholder="e.g. inaya-analytics" /></div>
          <div><label htmlFor="rds-org-slug" className={label}>Provider organization slug</label><input id="rds-org-slug" className={field} value={form.organizationSlug} onChange={set("organizationSlug")} required placeholder="Find this in your Supabase account settings" /></div>
          <div><label htmlFor="rds-region" className={label}>Region</label><input id="rds-region" className={field} value={form.region} onChange={set("region")} placeholder="us-east-1" /></div>
          <div><label htmlFor="rds-password" className={label}>Database password</label><input id="rds-password" type="password" className={field} value={form.dbPassword} onChange={set("dbPassword")} required minLength={12} placeholder="At least 12 characters -- stored encrypted, never shown again" /></div>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.highAvailability} onChange={set("highAvailability")} /> Request High Availability (paid add-on)</label>
          {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
          {notice && <p className="text-sm text-emerald-400" role="status">{notice}</p>}
          <button type="submit" disabled={busy} className={btn}>{busy ? "Provisioning..." : "Provision instance"}</button>
        </form>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Instances</h3>
        {!instances.length && <Note>No database instances yet.</Note>}
        <div className="space-y-2">
          {instances.map((i) => (
            <div key={i.instanceId} className="rounded border border-white/10 p-3 text-sm">
              <div className="flex items-center justify-between"><span className="font-medium">{i.name}</span><span className="text-xs uppercase text-[var(--inaya-text-muted)]">{i.status}</span></div>
              <div className="mt-1 text-xs text-[var(--inaya-text-muted)]">{i.provider} &middot; {i.engine} &middot; {i.region || "region unknown"}{i.highAvailability ? " · HA" : ""}</div>
              <div className="mt-2 flex gap-2">
                <button type="button" className={btn} disabled={busy} onClick={() => lifecycle(i.instanceId, "start")}>Start</button>
                <button type="button" className={btn} disabled={busy} onClick={() => lifecycle(i.instanceId, "stop")}>Stop</button>
                <button type="button" className={btn} disabled={busy} onClick={() => remove(i.instanceId, i.name)}>Delete</button>
                <button type="button" className={btn} onClick={() => setOpen(open === i.instanceId ? null : i.instanceId)} aria-expanded={open === i.instanceId}>Replicas &amp; health</button>
              </div>
              {i.readTarget && <p className="mt-2 text-xs text-amber-400">Reads are failed over to {i.readTarget.host}:{i.readTarget.port} since {String(i.readTarget.since).slice(0, 16).replace("T", " ")}.</p>}
              {open === i.instanceId && <ReplicaPanel orgId={orgId} instance={i} onChanged={load} />}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

const pct = (v) => (v === null || v === undefined ? "n/a" : `${v}%`);
const size = (b) => (b === null || b === undefined ? "n/a" : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(1)} MB`);

/** Read replicas, read failover and live metrics for one instance. Read failover moves READS to a replica
 *  while the primary is down; the provider fails the primary itself over (High Availability). */
function ReplicaPanel({ orgId, instance, onChanged }) {
  const base = `/api/orgs/rds/instances/${instance.instanceId}/replicas`;
  const [data, setData] = useState(null); const [m, setM] = useState(null);
  const [region, setRegion] = useState(""); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await fetch(`${base}?orgId=${orgId}`).then(async (x) => ({ ok: x.ok, body: await x.json() })).catch(() => ({ ok: false, body: { error: "Network error." } }));
    if (r.ok) { setData(r.body); setRegion((v) => v || r.body.regions?.[0] || ""); } else setMsg(r.body.error);
  }, [base, orgId]);
  useEffect(() => { load(); }, [load]);
  async function act(body, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setMsg("");
    const res = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) });
    const r = await res.json();
    setMsg(res.ok ? "Done." : r.error || "Could not do that.");
    setBusy(false); load(); onChanged();
  }
  async function loadMetrics() {
    setM({ loading: true });
    const res = await fetch(`${base}?orgId=${orgId}&view=metrics`); const r = await res.json();
    setM(res.ok ? r.metrics : { error: r.error });
  }
  return (
    <div className="mt-3 space-y-3 border-t border-white/10 pt-3 text-xs">
      {!data && !msg && <p className="text-[var(--inaya-text-muted)]">Loading…</p>}
      {data && (
        <>
          <div>
            <div className="font-medium">Read replicas</div>
            {!data.replicas.length && <p className="text-[var(--inaya-text-muted)]">None yet. Replicas serve reads from another region and are billed by the provider (Supabase Pro plan or higher).</p>}
            <ul className="mt-1 space-y-1">
              {data.replicas.map((r) => (
                <li key={r.identifier} className="flex items-center justify-between gap-2">
                  <span className="font-mono">{r.host}:{r.port}{data.readTarget?.identifier === r.identifier ? " (serving reads)" : ""}</span>
                  <button type="button" className={btn} disabled={busy} onClick={() => act({ action: "remove", identifier: r.identifier }, `Remove replica ${r.host}?`)}>Remove</button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex gap-2">
              <select aria-label="Replica region" className={field} value={region} onChange={(e) => setRegion(e.target.value)}>{data.regions.map((r) => <option key={r} value={r}>{r}</option>)}</select>
              <button type="button" className={btn} disabled={busy || !region} onClick={() => act({ action: "create", region }, `Add a billed read replica in ${region}?`)}>Add replica</button>
            </div>
          </div>
          <div>
            <div className="font-medium">Read failover</div>
            <p className="text-[var(--inaya-text-muted)]">If the primary is down, move reads to a replica. Writes wait for the primary, which the provider recovers itself (High Availability).</p>
            <div className="mt-1 flex gap-2">
              {!data.readTarget && <button type="button" className={btn} disabled={busy || !data.replicas.length} onClick={() => act({ action: "failover" })}>Fail over reads</button>}
              {!data.readTarget && <button type="button" className={btn} disabled={busy || !data.replicas.length} onClick={() => act({ action: "failover", force: true }, "The primary may be healthy. Move reads to a replica anyway?")}>Force</button>}
              {data.readTarget && <button type="button" className={btn} disabled={busy} onClick={() => act({ action: "failback" })}>Move reads back to primary</button>}
            </div>
          </div>
        </>
      )}
      <div>
        <div className="flex items-center justify-between"><span className="font-medium">Metrics</span><button type="button" className={btn} onClick={loadMetrics}>{m ? "Refresh" : "Load metrics"}</button></div>
        {m?.loading && <p className="text-[var(--inaya-text-muted)]">Loading…</p>}
        {m?.error && <p className="text-red-400">{m.error}</p>}
        {m && !m.loading && !m.error && (
          <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1">
            <dt>Connections</dt><dd>{m.connections ?? "n/a"}</dd>
            <dt>Database size</dt><dd>{size(m.databaseSizeBytes)}</dd>
            <dt>Memory used</dt><dd>{pct(m.memoryUsedPercent)}</dd>
            <dt>Disk used</dt><dd>{pct(m.diskUsedPercent)}</dd>
            <dt>CPU busy (since boot)</dt><dd>{pct(m.cpuBusyPercentSinceBoot)}</dd>
            <dt>Replica lag</dt><dd>{m.replicationLagSeconds === null ? "n/a" : `${m.replicationLagSeconds}s`}</dd>
          </dl>
        )}
      </div>
      {msg && <p role="status" className={msg === "Done." ? "text-emerald-400" : "text-red-400"}>{msg}</p>}
    </div>
  );
}

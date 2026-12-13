"use client";

// src/components/business/CustomFields.js -- custom fields (Customization Studio SOW phase D).
//   <CustomFieldsEditor orgId />                       Studio > Fields: define fields per record type (owner/admin)
//   <CustomFieldsSection orgId entity recordId />      the "More details" block on a customer, supplier, product, employee or order
// All checks happen on the server (src/lib/customization/fields.js); values are shown as text, never as HTML.
import { useCallback, useEffect, useState } from "react";

const muted = "text-[var(--inaya-text-muted)]";
const input = "w-full bg-[var(--inaya-input)] border border-[var(--inaya-overlay-15)] rounded-lg px-2.5 py-2 text-[13px] text-[var(--inaya-text-primary)] min-h-[40px]";
const btn = "min-h-[40px] text-[12px] font-bold bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] px-3 py-2 rounded-lg text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)] disabled:opacity-40";
const primaryBtn = "min-h-[40px] text-[12px] font-bold px-3 py-2 rounded-lg bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] disabled:opacity-40";
const lbl = `block text-[11px] font-bold uppercase tracking-wide mb-1 ${muted}`;
export const ENTITY_LABELS = { customer: "Customers", supplier: "Suppliers", product: "Products", employee: "Employees", order: "Orders" };
const TYPE_LABELS = { text: "Text", number: "Number", date: "Date", boolean: "Yes / no", select: "Choice list", ref: "Link to a record" };
const API = "/api/orgs/customization/fields";
const j = async (path, opts = {}) => { const r = await fetch(path, { credentials: "include", headers: { "Content-Type": "application/json" }, ...opts }); const d = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(d.error || `Request failed (${r.status})`); e.code = d.code; throw e; } return d; };

export function CustomFieldsEditor({ orgId }) {
  const [entity, setEntity] = useState("customer");
  const [data, setData] = useState(null); const [list, setList] = useState([]); const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { const d = await j(`${API}?orgId=${orgId}`); setData(d); setList(d.entities[entity] || []); setDirty(false); setErr(""); } catch (e) { setErr(e.message); }
  }, [orgId, entity]);
  useEffect(() => { load(); }, [load]);
  const edit = (i, patch) => { setDirty(true); setMsg(""); setList((l) => l.map((f, k) => (k === i ? { ...f, ...patch } : f))); };
  const move = (i, d) => { setDirty(true); setList((l) => { const n = [...l]; const t = n[i + d]; if (!t) return l; n[i + d] = n[i]; n[i] = t; return n; }); };
  const add = () => { setDirty(true); setList((l) => [...l, { label: "", type: "text", visibility: "all", isNew: true }]); };
  const save = async () => {
    setBusy(true); setErr(""); setMsg("");
    try {
      const fields = list.map(({ isNew, optionsText, ...f }) => ({ ...f, options: f.type === "select" ? (optionsText != null ? optionsText.split("\n").map((s) => s.trim()).filter(Boolean).map((l) => (f.options || []).find((o) => o.label === l) || l) : f.options) : undefined }));
      await j(API, { method: "POST", body: JSON.stringify({ orgId, action: "define", entity, fields, version: data?.version || 0 }) });
      setMsg("Saved. The fields show on every record straight away."); await load();
    } catch (e) { setErr(e.code === "CONFLICT" ? `${e.message}` : e.message); } finally { setBusy(false); }
  };
  if (!data && !err) return <p className={`text-[13px] ${muted}`}>Loading…</p>;
  return (
    <div className="space-y-3">
      <p className={`text-[13px] ${muted}`}>Add your own fields to records (for example “Loyalty tier” on customers). A field can be renamed or archived, but not deleted, so information already entered is never lost. Custom fields never change tax, stock, accounts or payroll.</p>
      <div role="tablist" aria-label="Record type" className="flex flex-wrap gap-1">
        {Object.entries(ENTITY_LABELS).map(([k, l]) => <button key={k} role="tab" aria-selected={entity === k} disabled={busy} onClick={() => { if (dirty && !window.confirm("Leave without saving these field changes?")) return; setEntity(k); }} className={`${btn} ${entity === k ? "!bg-[var(--inaya-accent-soft)] !text-[var(--inaya-accent)]" : ""}`}>{l}</button>)}
      </div>
      {err && <p role="alert" className="text-[13px] text-red-500">{err}</p>}
      {msg && <p role="status" className="text-[13px] text-emerald-600">{msg}</p>}
      {list.length === 0 && <p className={`text-[13px] ${muted}`}>No custom fields on {ENTITY_LABELS[entity].toLowerCase()} yet.</p>}
      <ol className="space-y-2">
        {list.map((f, i) => (
          <li key={f.key || `new-${i}`} className={`border border-[var(--inaya-overlay-10)] rounded-lg p-3 grid gap-2 sm:grid-cols-[1fr_10rem] ${f.archived ? "opacity-60" : ""}`}>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><label className={lbl} htmlFor={`cf-l-${i}`}>Name</label><input id={`cf-l-${i}`} className={input} maxLength={40} value={f.label} onChange={(e) => edit(i, { label: e.target.value })} /></div>
              <div><label className={lbl} htmlFor={`cf-t-${i}`}>Type</label>
                <select id={`cf-t-${i}`} className={input} value={f.type} disabled={!f.isNew} onChange={(e) => edit(i, { type: e.target.value })}>{Object.entries(TYPE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                {!f.isNew && <p className={`text-[11px] mt-1 ${muted}`}>The type is fixed once a field exists.</p>}
              </div>
              {f.type === "select" && <div className="sm:col-span-2"><label className={lbl} htmlFor={`cf-o-${i}`}>Choices (one per line)</label><textarea id={`cf-o-${i}`} className={`${input} min-h-[80px]`} value={f.optionsText ?? (f.options || []).map((o) => o.label).join("\n")} onChange={(e) => edit(i, { optionsText: e.target.value })} />{!f.isNew && <p className={`text-[11px] mt-1 ${muted}`}>Choices already in use can be renamed in place but not removed.</p>}</div>}
              {f.type === "ref" && <div><label className={lbl} htmlFor={`cf-r-${i}`}>Links to</label><select id={`cf-r-${i}`} className={input} value={f.refEntity || ""} disabled={!f.isNew} onChange={(e) => edit(i, { refEntity: e.target.value })}><option value="">Choose…</option>{Object.entries(ENTITY_LABELS).filter(([k]) => k !== "order").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>}
              <div className="sm:col-span-2"><label className={lbl} htmlFor={`cf-h-${i}`}>Help text (optional)</label><input id={`cf-h-${i}`} className={input} maxLength={160} value={f.help || ""} onChange={(e) => edit(i, { help: e.target.value })} /></div>
            </div>
            <div className="space-y-1 text-[13px]">
              <label className="flex items-center gap-2 min-h-[32px]"><input type="checkbox" className="w-5 h-5" checked={!!f.required} onChange={(e) => edit(i, { required: e.target.checked })} />Required</label>
              <label className="flex items-center gap-2 min-h-[32px]"><input type="checkbox" className="w-5 h-5" checked={f.visibility === "managers"} onChange={(e) => edit(i, { visibility: e.target.checked ? "managers" : "all" })} />Managers only</label>
              {["text", "select", "number"].includes(f.type) && <label className="flex items-center gap-2 min-h-[32px]"><input type="checkbox" className="w-5 h-5" checked={!!f.searchable} onChange={(e) => edit(i, { searchable: e.target.checked })} />Searchable</label>}
              <div className="flex flex-wrap gap-1 pt-1">
                <button type="button" className={btn} aria-label={`Move ${f.label || "field"} up`} onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                <button type="button" className={btn} aria-label={`Move ${f.label || "field"} down`} onClick={() => move(i, 1)} disabled={i === list.length - 1}>↓</button>
                {f.isNew ? <button type="button" className={btn} onClick={() => { setList((l) => l.filter((_, k) => k !== i)); }}>Remove</button>
                  : <button type="button" className={btn} onClick={() => edit(i, { archived: !f.archived })}>{f.archived ? "Restore" : "Archive"}</button>}
              </div>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--inaya-overlay-10)] pt-3">
        <button type="button" className={btn} onClick={add} disabled={busy}>+ Add field</button>
        <button type="button" className={primaryBtn} onClick={save} disabled={busy || !dirty}>Save fields</button>
        <a className={btn} href={`${API}?orgId=${orgId}&entity=${entity}&format=csv`}>Export values (CSV)</a>
        {dirty && <span className={`text-[12px] ${muted}`}>Unsaved changes</span>}
      </div>
    </div>
  );
}

function RefPicker({ orgId, def, value, label, onChange, id }) {
  const [opts, setOpts] = useState(null);
  useEffect(() => {
    const paths = { customer: `/api/orgs/crm/contacts?orgId=${orgId}`, supplier: `/api/orgs/procurement/suppliers?orgId=${orgId}`, product: `/api/orgs/inventory/products?orgId=${orgId}`, employee: `/api/orgs/hr/employees?orgId=${orgId}` };
    if (!paths[def.refEntity]) { setOpts([]); return; }
    j(paths[def.refEntity]).then((d) => { const arr = d.contacts || d.suppliers || d.products || d.employees || d.items || []; setOpts(arr.slice(0, 500).map((r) => ({ id: r.id || r._id, name: r.name || r.fullName || r.sku || r.id }))); }).catch(() => setOpts([]));
  }, [orgId, def.refEntity]);
  const list = opts || [];
  return (
    <select id={id} className={input} value={value || ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{opts ? "—" : "Loading…"}</option>
      {value && !list.some((o) => o.id === value) && <option value={value}>{label || "Linked record"}</option>}
      {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
}

const show = (f, v, labels) => {
  if (v == null || v === "") return "—";
  if (f.type === "boolean") return v ? "Yes" : "No";
  if (f.type === "select") return f.options?.find((o) => o.value === v)?.label || String(v);
  if (f.type === "ref") return labels?.[f.key] || "Linked record";
  if (f.type === "number") return Number(v).toLocaleString();
  return String(v);
};

/** "More details" on one record. Hidden entirely when the company has no custom fields for this record type. */
export function CustomFieldsSection({ orgId, entity, recordId, canEdit = true }) {
  const [d, setD] = useState(null); const [vals, setVals] = useState({}); const [editing, setEditing] = useState(false);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!orgId || !recordId) return;
    try { const r = await j(`${API}?orgId=${orgId}&entity=${entity}&recordId=${recordId}`); setD(r); setVals(r.values || {}); setErr(""); } catch (e) { setD({ fields: [], values: {} }); if (e.message && !/access|HR managers/.test(e.message)) setErr(e.message); }
  }, [orgId, entity, recordId]);
  useEffect(() => { load(); }, [load]);
  if (!d || (!d.fields.length && !err)) return null;
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const values = {}; for (const f of d.fields) if (!f.archived && (vals[f.key] ?? null) !== (d.values[f.key] ?? null)) values[f.key] = vals[f.key] ?? null;
      if (Object.keys(values).length) await j(API, { method: "POST", body: JSON.stringify({ orgId, action: "set", entity, recordId, values }) });
      setEditing(false); await load();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const startEdit = () => { const v = { ...d.values }; for (const f of d.fields) if (v[f.key] == null && f.defaultValue != null) v[f.key] = f.defaultValue; setVals(v); setEditing(true); };
  return (
    <section aria-label="More details" className="border border-[var(--inaya-overlay-10)] rounded-lg p-3 space-y-2">
      <div className="flex items-center justify-between gap-2"><h4 className="text-[13px] font-bold">More details</h4>
        {canEdit && !editing && d.fields.some((f) => !f.archived) && <button type="button" className={btn} onClick={startEdit}>Edit</button>}</div>
      {err && <p role="alert" className="text-[12px] text-red-500">{err}</p>}
      <dl className="grid gap-2 sm:grid-cols-2">
        {d.fields.map((f) => {
          const id = `cfv-${entity}-${f.key}`;
          return (
            <div key={f.key}>
              <dt><label htmlFor={editing && !f.archived ? id : undefined} className={lbl}>{f.label}{f.required && editing ? " *" : ""}{f.archived ? " (archived)" : ""}</label></dt>
              <dd className="text-[13px] break-words">
                {!editing || f.archived ? show(f, d.values[f.key], d.labels) : (
                  f.type === "boolean" ? <select id={id} className={input} value={vals[f.key] == null ? "" : String(vals[f.key])} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value === "" ? null : e.target.value === "true" }))}><option value="">—</option><option value="true">Yes</option><option value="false">No</option></select>
                  : f.type === "select" ? <select id={id} className={input} value={vals[f.key] || ""} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value || null }))}><option value="">—</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : f.type === "ref" ? <RefPicker id={id} orgId={orgId} def={f} value={vals[f.key]} label={d.labels?.[f.key]} onChange={(x) => setVals((v) => ({ ...v, [f.key]: x }))} />
                  : <input id={id} className={input} type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"} maxLength={f.type === "text" ? 500 : undefined} value={vals[f.key] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value === "" ? null : e.target.value }))} />
                )}
                {editing && f.help && !f.archived && <p className={`text-[11px] mt-0.5 ${muted}`}>{f.help}</p>}
              </dd>
            </div>
          );
        })}
      </dl>
      {editing && <div className="flex gap-2"><button type="button" className={primaryBtn} onClick={save} disabled={busy}>Save</button><button type="button" className={btn} onClick={() => { setEditing(false); setVals(d.values); setErr(""); }} disabled={busy}>Cancel</button></div>}
    </section>
  );
}

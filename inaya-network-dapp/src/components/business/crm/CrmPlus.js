"use client";

// src/components/business/crm/CrmPlus.js -- screens for the CRM gap closure (29 Dec 2026), backed by
// /api/orgs/crm/plus/*: one timeline per customer, the learned lead score, upsell and repeat suggestions, duplicates and
// merge, enrichment (company website or the customer's own lead tool), complaints, and CRM setup (website lead forms,
// lead tool connection, social inbox key).

import { useState, useEffect, useCallback } from "react";

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status}).`); e.data = data; e.status = res.status; throw e; }
  return data;
}
const P = "/api/orgs/crm/plus";
const post = (path, body) => api(`${P}/${path}`, { method: "POST", body: JSON.stringify(body) });
const btn = "text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10 disabled:opacity-40";
const inputCls = "bg-white/5 border border-white/10 rounded-md px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]";
const muted = "text-[11px] text-[var(--inaya-text-muted)]";
const REASON = { "same email": "same email", "same phone": "same phone", "same name and company": "same name and company" };
const CHANNEL_ICON = { email: "✉️", phone: "📞", website: "🌐", meeting: "📅", note: "📝", sales: "🧾", "online store": "🛒", support: "🎧", "marketing email": "📣" };
const SENTIMENT = { NEGATIVE: "text-red-400", POSITIVE: "text-emerald-400", NEUTRAL: "text-[var(--inaya-text-muted)]" };

/** Shown in the New contact form when the server finds a possible duplicate (409 POSSIBLE_DUPLICATE). */
export function DuplicateWarning({ matches, onOpen, onSaveAnyway, busy }) {
  return (
    <div className="rounded-md border border-amber-400/40 bg-amber-400/10 p-2 space-y-1.5">
      <p className="text-xs font-bold text-amber-400">This looks like a contact you already have.</p>
      <ul className="space-y-1">
        {matches.map((m) => (
          <li key={m.id} className="text-xs text-[var(--inaya-text-primary)] flex items-center justify-between gap-2">
            <span>{m.name}{m.company ? ` · ${m.company}` : ""} <span className={muted}>({m.reasons.map((r) => REASON[r] || r).join(", ")})</span></span>
            {onOpen && <button type="button" className={btn} onClick={() => onOpen(m.id)}>Open</button>}
          </li>
        ))}
      </ul>
      <button type="button" disabled={busy} onClick={onSaveAnyway} className={btn}>Save as a new contact anyway</button>
    </div>
  );
}

/** Extra sections in the contact window. */
export function ContactPlusPanel({ orgId, contact, onChanged }) {
  const [view, setView] = useState("timeline");
  const tabs = [["timeline", "Timeline"], ["insights", "Score & suggestions"], ["duplicates", "Duplicates"], ["enrich", "Enrich"]];
  return (
    <div className="space-y-2 border-t border-white/10 pt-3">
      <div className="flex flex-wrap gap-1">
        {tabs.map(([k, l]) => <button key={k} onClick={() => setView(k)} className={`text-[11px] font-bold uppercase px-2.5 py-1 rounded-md ${view === k ? "bg-[#00f2fe]/15 text-[#00f2fe]" : "text-[var(--inaya-text-muted)]"}`}>{l}</button>)}
      </div>
      {view === "timeline" && <Timeline orgId={orgId} contactId={contact.id} />}
      {view === "insights" && <Insights orgId={orgId} contactId={contact.id} />}
      {view === "duplicates" && <Duplicates orgId={orgId} contact={contact} onChanged={onChanged} />}
      {view === "enrich" && <Enrich orgId={orgId} contact={contact} onChanged={onChanged} />}
    </div>
  );
}

function useLoad(url) {
  const [data, setData] = useState(null); const [error, setError] = useState("");
  const load = useCallback(async () => { setError(""); try { setData(await api(url)); } catch (e) { setError(e.message); } }, [url]);
  useEffect(() => { load(); }, [load]);
  return { data, error, load };
}

function Timeline({ orgId, contactId }) {
  const { data, error } = useLoad(`${P}/timeline?orgId=${orgId}&contactId=${contactId}`);
  if (error) return <p className="text-red-400 text-xs">{error}</p>;
  if (!data) return <p className={muted}>Loading…</p>;
  return (
    <div className="space-y-2">
      {Object.keys(data.channels).length > 0 && <p className={muted}>{Object.entries(data.channels).map(([c, n]) => `${c}: ${n}`).join(" · ")}</p>}
      {data.items.length === 0 ? <p className={muted}>Nothing yet across email, phone, website, orders, support or social.</p> : (
        <ul className="space-y-2 max-h-72 overflow-y-auto">
          {data.items.map((i, n) => (
            <li key={`${i.ref}-${n}`} className="text-xs">
              <p className="text-[var(--inaya-text-primary)]">{CHANNEL_ICON[i.channel] || "💬"} <span className="font-bold">{i.title}</span>
                {i.kind === "COMPLAINT" && <span className="text-red-400"> · complaint</span>}
                {i.sentiment && <span className={SENTIMENT[i.sentiment]}> · {i.sentiment.toLowerCase()}</span>}
                {i.opened && <span className="text-emerald-400"> · opened</span>}
              </p>
              <p className="text-[10px] font-mono text-[var(--inaya-text-muted)]">{i.at ? new Date(i.at).toLocaleString() : ""} · {i.channel}</p>
              {i.text && <p className="text-[11px] text-[var(--inaya-text-muted)] whitespace-pre-wrap">{i.text}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Insights({ orgId, contactId }) {
  const score = useLoad(`${P}/score?orgId=${orgId}&contactId=${contactId}`);
  const sug = useLoad(`${P}/suggestions?orgId=${orgId}&contactId=${contactId}`);
  const l = score.data?.learned;
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-[10px] uppercase font-bold text-[var(--inaya-text-muted)]">Learned score (from your own won and lost deals)</p>
        {score.error ? <p className="text-red-400 text-xs">{score.error}</p> : !score.data ? <p className={muted}>Loading…</p> : l?.learned ? (
          <>
            <p className="text-xs text-[var(--inaya-text-primary)]"><span className="font-bold">{l.band} · {l.score}% chance to win</span> <span className={muted}>(learned from {l.basedOn.won} won, {l.basedOn.lost} lost)</span></p>
            {l.reasons?.length > 0 && <p className={muted}>{l.reasons.map((r) => `${r.effect === "raises" ? "▲" : "▼"} ${r.label}`).join(" · ")}</p>}
          </>
        ) : <p className={muted}>{l?.why}</p>}
      </div>
      <div className="space-y-1">
        <p className="text-[10px] uppercase font-bold text-[var(--inaya-text-muted)]">Suggestions</p>
        {sug.error ? <p className="text-red-400 text-xs">{sug.error}</p> : !sug.data ? <p className={muted}>Loading…</p> : (
          <>
            {sug.data.note && <p className={muted}>{sug.data.note}</p>}
            {sug.data.repeat?.map((r) => <p key={`r${r.productId}`} className="text-xs text-[var(--inaya-text-primary)]">🔁 <span className="font-bold">{r.name || r.productId}</span> <span className={muted}>is usually bought every {r.everyDays} days. Last bought {r.lastBought}, due about {r.dueOn}.</span></p>)}
            {sug.data.upsell?.map((u) => <p key={`u${u.productId}`} className="text-xs text-[var(--inaya-text-primary)]">➕ <span className="font-bold">{u.name || u.productId}</span> <span className={muted}>{u.reason}.</span></p>)}
            {!sug.data.note && !sug.data.repeat?.length && !sug.data.upsell?.length && <p className={muted}>No suggestions yet. They appear once there are enough orders.</p>}
          </>
        )}
      </div>
    </div>
  );
}

function Duplicates({ orgId, contact, onChanged }) {
  const { data, error, load } = useLoad(`${P}/duplicates?orgId=${orgId}&contactId=${contact.id}`);
  const [busy, setBusy] = useState(""); const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  async function merge(m) {
    if (!window.confirm(`Merge "${m.name}" into "${contact.name}"? Its history, deals and orders move here and the other record is removed.`)) return;
    setBusy(m.id); setErr(""); setMsg("");
    try {
      const r = await post("merge", { orgId, keepId: contact.id, mergeId: m.id });
      setMsg(`Merged. Moved ${r.moved.activities} activities, ${r.moved.deals} deals, ${r.moved.orders} orders${r.filled.length ? `; filled ${r.filled.join(", ")}` : ""}.`);
      await load(); onChanged?.();
    } catch (e) { setErr(e.message); } finally { setBusy(""); }
  }
  if (error) return <p className="text-red-400 text-xs">{error}</p>;
  if (!data) return <p className={muted}>Loading…</p>;
  return (
    <div className="space-y-1.5">
      {data.matches.length === 0 ? <p className={muted}>No likely duplicates.</p> : data.matches.map((m) => (
        <div key={m.id} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-[var(--inaya-text-primary)]">{m.name}{m.company ? ` · ${m.company}` : ""} <span className={muted}>({m.reasons.join(", ")})</span></span>
          <button disabled={!!busy} onClick={() => merge(m)} className={btn}>{busy === m.id ? "…" : "Merge into this"}</button>
        </div>
      ))}
      {msg && <p className="text-emerald-400 text-xs">{msg}</p>}
      {err && <p className="text-red-400 text-xs">{err}</p>}
    </div>
  );
}

function Enrich({ orgId, contact, onChanged }) {
  const [busy, setBusy] = useState(""); const [out, setOut] = useState(null); const [err, setErr] = useState("");
  async function run(kind) {
    setBusy(kind); setErr(""); setOut(null);
    try { const r = await post(kind, { orgId, contactId: contact.id }); setOut({ kind, r }); onChanged?.(); } catch (e) { setErr(e.message); } finally { setBusy(""); }
  }
  const e = out?.r?.enrichment;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <button disabled={!!busy} onClick={() => run("enrich")} className={btn}>{busy === "enrich" ? "…" : "From company website (free)"}</button>
        <button disabled={!!busy} onClick={() => run("enrich-tool")} className={btn}>{busy === "enrich-tool" ? "…" : "From your lead tool"}</button>
      </div>
      <p className={muted}>Empty fields are filled; nothing you typed is replaced. Your lead tool is connected under CRM → Setup.</p>
      {out?.kind === "enrich" && e && <p className="text-xs text-[var(--inaya-text-primary)]">{e.name || e.domain}{e.description ? ` · ${e.description}` : ""}{out.r.filled.length ? <span className="text-emerald-400"> · filled {out.r.filled.join(", ")}</span> : ""}</p>}
      {out?.kind === "enrich-tool" && <p className="text-xs text-[var(--inaya-text-primary)]">{out.r.source}: {Object.entries(out.r.found || {}).map(([k, v]) => `${k}: ${v}`).join(" · ") || "nothing found"}{out.r.filled?.length ? <span className="text-emerald-400"> · filled {out.r.filled.join(", ")}</span> : ""}</p>}
      {err && <p className="text-red-400 text-xs">{err}</p>}
    </div>
  );
}

/** CRM → Complaints tab. */
export function ComplaintsTab({ orgId }) {
  const [status, setStatus] = useState("OPEN");
  const { data, error, load } = useLoad(`${P}/complaints?orgId=${orgId}&status=${status}`);
  const [closing, setClosing] = useState(null); const [form, setForm] = useState({}); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function close() {
    setBusy(true); setErr("");
    try { await post("complaints/close", { orgId, ticketId: closing, rootCause: form.rootCause, resolution: form.resolution }); setClosing(null); setForm({}); await load(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  const s = data?.summary;
  return (
    <div className="space-y-3">
      <p className={muted}>A support ticket becomes a complaint when it is raised with the type “Complaint” or marked as one. Deadlines: high 24 h, medium 72 h, low 5 days. Managers are alerted once when one is late.</p>
      {s && <div className="flex flex-wrap gap-3 text-xs text-[var(--inaya-text-primary)]"><span>Open: <b>{s.open}</b></span><span className={s.overdue ? "text-red-400" : ""}>Late: <b>{s.overdue}</b></span><span>Closed: <b>{s.closed}</b></span>{s.closedOnTime != null && <span>Closed on time: <b>{s.closedOnTime}%</b></span>}{s.averageHoursToClose != null && <span>Average to close: <b>{s.averageHoursToClose} h</b></span>}</div>}
      <div className="flex gap-1">{["OPEN", "CLOSED", "ALL"].map((k) => <button key={k} onClick={() => setStatus(k)} className={`text-[11px] font-bold uppercase px-2.5 py-1 rounded-md ${status === k ? "bg-[#00f2fe]/15 text-[#00f2fe]" : "text-[var(--inaya-text-muted)]"}`}>{k.toLowerCase()}</button>)}</div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      {!data ? <p className={muted}>Loading…</p> : data.complaints.length === 0 ? <p className={muted}>No complaints here.</p> : (
        <ul className="space-y-2">
          {data.complaints.map((c) => (
            <li key={c.id} className="text-xs border border-white/10 rounded-md p-2 space-y-1">
              <p className="text-[var(--inaya-text-primary)]"><b>{c.number}</b> · {c.subject} <span className={c.overdue ? "text-red-400" : muted}>· {c.severity.toLowerCase()} · {c.closedAt ? `closed ${new Date(c.closedAt).toLocaleDateString()}` : `due ${new Date(c.dueAt).toLocaleString()}`}{c.overdue ? " · LATE" : ""}</span></p>
              <p className={muted}>{c.customer || "—"}{c.assignee ? ` · ${c.assignee}` : ""}{c.category ? ` · ${c.category}` : ""}</p>
              {c.rootCause && <p className={muted}>Root cause: {c.rootCause} · Done: {c.resolution}</p>}
              {!c.closedAt && (closing === c.id ? (
                <div className="space-y-1">
                  <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Root cause</span><input value={form.rootCause || ""} onChange={(e) => setForm((f) => ({ ...f, rootCause: e.target.value }))} className={`${inputCls} w-full`} /></label>
                  <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">What was done</span><input value={form.resolution || ""} onChange={(e) => setForm((f) => ({ ...f, resolution: e.target.value }))} className={`${inputCls} w-full`} /></label>
                  <button disabled={busy} onClick={close} className={btn}>{busy ? "…" : "Close complaint"}</button>
                </div>
              ) : <button onClick={() => { setClosing(c.id); setForm({}); }} className={btn}>Close…</button>)}
            </li>
          ))}
        </ul>
      )}
      {err && <p className="text-red-400 text-xs">{err}</p>}
    </div>
  );
}

/** Button for a support ticket: mark it as a complaint. */
export function MarkComplaintButton({ orgId, ticketId, onDone }) {
  const [sev, setSev] = useState("MEDIUM"); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function mark() { setBusy(true); setErr(""); try { await post("complaints/mark", { orgId, ticketId, severity: sev }); onDone?.(); } catch (e) { setErr(e.message); } finally { setBusy(false); } }
  return (
    <span className="inline-flex items-center gap-1">
      <select aria-label="Complaint severity" value={sev} onChange={(e) => setSev(e.target.value)} className={inputCls}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option></select>
      <button disabled={busy} onClick={mark} className={btn}>{busy ? "…" : "Mark as complaint"}</button>
      {err && <span className="text-red-400 text-xs">{err}</span>}
    </span>
  );
}

/** CRM → Setup tab (owners and admins). */
export function CrmSetupTab({ orgId, departments, canManage }) {
  const { data, error, load } = useLoad(`${P}/settings?orgId=${orgId}`);
  if (error) return <p className="text-red-400 text-xs">{error}</p>;
  if (!data) return <p className={muted}>Loading…</p>;
  return (
    <div className="space-y-6">
      {!canManage && <p className={muted}>Only an owner or admin can change these settings.</p>}
      <LeadForms orgId={orgId} departments={departments} forms={data.leadForms} canManage={canManage} onSaved={load} />
      <LeadTool orgId={orgId} connector={data.enrichConnector} canManage={canManage} onSaved={load} />
      <SocialKey orgId={orgId} social={data.social} canManage={canManage} onSaved={load} />
    </div>
  );
}

function Section({ title, children }) { return <section className="space-y-2"><h3 className="text-xs font-bold uppercase text-[var(--inaya-text-primary)]">{title}</h3>{children}</section>; }

function embedCode(form) {
  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.inayanetwork.com";
  const label = { name: "Name", email: "Email", phone: "Phone", company: "Company", message: "Message" };
  const inputs = form.fields.map((f) => f === "message" ? `  <textarea name="message" placeholder="Message"></textarea>` : `  <input name="${f}" placeholder="${label[f]}"${f === "name" ? " required" : ""}>`).join("\n");
  return `<form method="POST" action="${origin}/api/public/crm/form/${form.key}">\n${inputs}\n  <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">\n  <button type="submit">Send</button>\n</form>`;
}

function LeadForms({ orgId, departments, forms, canManage, onSaved }) {
  const [form, setForm] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [show, setShow] = useState(null);
  const FIELDS = ["name", "email", "phone", "company", "message"];
  async function save() { setBusy(true); setErr(""); try { await post("lead-forms", { orgId, form }); setForm(null); onSaved(); } catch (e) { setErr(e.message); } finally { setBusy(false); } }
  return (
    <Section title="Website lead forms">
      <p className={muted}>Put a form on your website. Each person who fills it in becomes a lead here, with the page and campaign they came from. Someone who is already a contact is added to their record, not duplicated.</p>
      {forms.length === 0 && <p className={muted}>No forms yet.</p>}
      {forms.map((f) => (
        <div key={f.key} className="text-xs border border-white/10 rounded-md p-2 space-y-1">
          <p className="text-[var(--inaya-text-primary)]"><b>{f.name}</b> <span className={muted}>· {f.fields.join(", ")}{f.enabled ? "" : " · switched off"}</span></p>
          <div className="flex gap-1.5">
            <button onClick={() => setShow(show === f.key ? null : f.key)} className={btn}>{show === f.key ? "Hide code" : "Get website code"}</button>
            {canManage && <button onClick={() => setForm({ ...f })} className={btn}>Edit</button>}
          </div>
          {show === f.key && <textarea readOnly rows={8} value={embedCode(f)} onFocus={(e) => e.target.select()} className={`${inputCls} w-full font-mono`} />}
        </div>
      ))}
      {canManage && !form && <button disabled={forms.length >= 20} onClick={() => setForm({ name: "", departmentId: departments[0]?.id || "", fields: ["name", "email", "phone", "message"], thanks: "", enabled: true })} className={btn}>New form</button>}
      {form && (
        <div className="space-y-1.5 border border-white/10 rounded-md p-2">
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Form name</span><input placeholder="Form name (e.g. Contact us)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${inputCls} w-full`} /></label>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Department that receives the leads</span><select aria-label="Department that receives the leads" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className={`${inputCls} w-full`}>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></label>
          <div className="flex flex-wrap gap-2 text-xs text-[var(--inaya-text-primary)]">
            {FIELDS.map((f) => <label key={f} className="inline-flex items-center gap-1"><input type="checkbox" checked={form.fields.includes(f)} onChange={(e) => setForm({ ...form, fields: e.target.checked ? [...form.fields, f] : form.fields.filter((x) => x !== f) })} />{f}</label>)}
          </div>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Thank-you message (optional)</span><input value={form.thanks || ""} onChange={(e) => setForm({ ...form, thanks: e.target.value })} className={`${inputCls} w-full`} /></label>
          <label className="inline-flex items-center gap-1 text-xs text-[var(--inaya-text-primary)]"><input type="checkbox" checked={form.enabled !== false} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />Form is on</label>
          <div className="flex gap-1.5"><button disabled={busy} onClick={save} className={btn}>{busy ? "…" : "Save form"}</button><button onClick={() => setForm(null)} className={btn}>Cancel</button></div>
        </div>
      )}
      {err && <p className="text-red-400 text-xs">{err}</p>}
    </Section>
  );
}

const TARGETS = ["company", "title", "phone", "website", "linkedin", "industry", "employees", "country", "city"];

function LeadTool({ orgId, connector, canManage, onSaved }) {
  const [c, setC] = useState(null); const [keys, setKeys] = useState([]); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (c) api(`/api/orgs/workflows/credentials?orgId=${orgId}`).then((d) => setKeys((d.credentials || []).filter((k) => ["http_bearer", "http_header", "http_basic"].includes(k.provider)))).catch(() => setKeys([])); }, [c, orgId]);
  async function save(value) { setBusy(true); setErr(""); try { await post("settings", { orgId, enrichConnector: value }); setC(null); onSaved(); } catch (e) { setErr(e.message); } finally { setBusy(false); } }
  return (
    <Section title="Your lead generation tool">
      <p className={muted}>Already pay for a lead or data tool? Connect it here and use “From your lead tool” on any contact. Inaya sends the contact’s email, name, company, website and phone to the address you give, and copies the answer fields you choose into the contact. Your key is stored encrypted under Automations → Saved keys.</p>
      {connector ? <p className="text-xs text-[var(--inaya-text-primary)]"><b>{connector.name}</b> <span className={muted}>· {connector.method} {connector.url} · fills {Object.keys(connector.map).join(", ")}</span></p> : <p className={muted}>No tool connected.</p>}
      {canManage && !c && (
        <div className="flex gap-1.5">
          <button onClick={() => setC(connector ? { ...connector, map: { ...connector.map } } : { name: "", url: "", method: "POST", credentialId: "", map: {}, overwrite: false })} className={btn}>{connector ? "Edit" : "Connect a tool"}</button>
          {connector && <button disabled={busy} onClick={() => save(null)} className={btn}>Disconnect</button>}
        </div>
      )}
      {c && (
        <div className="space-y-1.5 border border-white/10 rounded-md p-2">
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Tool name</span><input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} className={`${inputCls} w-full`} /></label>
          <div className="flex gap-1.5">
            <select aria-label="Method" value={c.method} onChange={(e) => setC({ ...c, method: e.target.value })} className={inputCls}><option>POST</option><option>GET</option></select>
            <input placeholder="https://api.yourtool.com/enrich" value={c.url} onChange={(e) => setC({ ...c, url: e.target.value })} className={`${inputCls} flex-1`} />
          </div>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Saved key</span><select aria-label="Saved key" value={c.credentialId || ""} onChange={(e) => setC({ ...c, credentialId: e.target.value || null })} className={`${inputCls} w-full`}>
            <option value="">No key</option>
            {keys.map((k) => <option key={k.credentialId} value={k.credentialId}>{k.label}</option>)}
          </select></label>
          <p className={muted}>Where each answer is found in the tool’s reply, for example <code>person.title</code> or <code>data.phones[0]</code>. Leave blank to skip.</p>
          <div className="grid grid-cols-2 gap-1.5">
            {TARGETS.map((t) => <input key={t} placeholder={t} aria-label={`Answer field for ${t}`} value={c.map[t] || ""} onChange={(e) => setC({ ...c, map: { ...c.map, [t]: e.target.value } })} className={inputCls} />)}
          </div>
          <label className="inline-flex items-center gap-1 text-xs text-[var(--inaya-text-primary)]"><input type="checkbox" checked={!!c.overwrite} onChange={(e) => setC({ ...c, overwrite: e.target.checked })} />Replace fields that already have a value</label>
          <div className="flex gap-1.5"><button disabled={busy} onClick={() => save({ ...c, map: Object.fromEntries(Object.entries(c.map).filter(([, v]) => v && v.trim())) })} className={btn}>{busy ? "…" : "Save"}</button><button onClick={() => setC(null)} className={btn}>Cancel</button></div>
        </div>
      )}
      {err && <p className="text-red-400 text-xs">{err}</p>}
    </Section>
  );
}

function SocialKey({ orgId, social, canManage, onSaved }) {
  const [secret, setSecret] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  async function rotate() {
    if (social.configured && !window.confirm("Make a new key? Anything using the old key stops working until it is updated.")) return;
    setBusy(true); setErr(""); try { const r = await post("settings", { orgId, rotateSocialSecret: true }); setSecret(r.socialSecret); onSaved(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Section title="Social messages inbox">
      <p className={muted}>Messages and mentions from Facebook, Instagram, LinkedIn and other channels can land on the customer’s record, flagged when the tone is angry or happy. Send them from your social tool or automation (for example Zapier or Make) to this address, signed with the key below.</p>
      <p className="text-xs font-mono text-[var(--inaya-text-primary)] break-all">{origin}{social.webhookPath}</p>
      <p className={muted}>Key: {social.configured ? "set" : "not set yet"}.</p>
      {secret && <p className="text-xs text-amber-400 break-all">New key (copy it now, it is shown only once): <span className="font-mono">{secret}</span></p>}
      {canManage && <button disabled={busy} onClick={rotate} className={btn}>{busy ? "…" : social.configured ? "Make a new key" : "Make a key"}</button>}
      {err && <p className="text-red-400 text-xs">{err}</p>}
    </Section>
  );
}

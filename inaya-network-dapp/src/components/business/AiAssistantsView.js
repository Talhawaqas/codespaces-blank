"use client";

// src/components/business/AiAssistantsView.js -- Admin > Integrations > AI Assistants (Inaya AI Gateway, src/lib/mcp/*).
// How to connect Claude or ChatGPT, every connected assistant (all for owners/admins, your own otherwise), disconnect one or
// all, the company policy (Enterprise: members, approval requests, modules), usage limits and recent activity.
import { useCallback, useEffect, useState } from "react";

async function api(path, options) {
  const res = await fetch(path, { credentials: "include", ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}
const card = "bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-10)] rounded-2xl p-5";
const btn = "px-3 py-1.5 rounded-lg text-sm font-bold disabled:opacity-40";
const when = (iso) => (iso ? new Date(iso).toLocaleString() : "never");
const MODULE_LABELS = { osHome: "Home and attention", documents: "Documents", departments: "Departments", projects: "Projects", tasks: "Tasks", crm: "CRM", procurement: "Procurement", inventory: "Inventory and stock", finance: "Finance", documentAutomation: "Document Automation", hr: "HR", activity: "Activity", insights: "Insights", bookkeeper: "AI Bookkeeper", appointments: "Appointments and campaigns", brief: "Business brief", pos: "Point of Sale", manageOrders: "Manage Orders", payroll: "Payroll", security: "Security", health: "Health OS", legal: "Legal OS", regulated: "Regulated OS", financial: "Financial OS", government: "Government OS", resilience: "Resilience", governance: "Governance", education: "Education OS", hospitality: "Hospitality OS" };

export default function AiAssistantsView({ orgId }) {
  const [d, setD] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(""); const [copied, setCopied] = useState(false);
  const load = useCallback(async () => { try { setD(await api(`/api/orgs/ai-gateway?orgId=${orgId}`)); } catch (e) { setErr(e.message); } }, [orgId]);
  useEffect(() => { load(); }, [load]);
  async function revoke(id) { if (!window.confirm("Disconnect this AI assistant? Its next request will fail.")) return; setBusy(id); try { await api("/api/orgs/ai-gateway", { method: "POST", body: JSON.stringify({ orgId, action: "revoke", connectionId: id }) }); await load(); } catch (e) { setErr(e.message); } finally { setBusy(""); } }
  async function revokeAll(scope) { if (!window.confirm(scope === "company" ? "Disconnect EVERY AI assistant in this company?" : "Disconnect all your AI assistants?")) return; setBusy("all"); try { await api("/api/orgs/ai-gateway", { method: "POST", body: JSON.stringify({ orgId, action: "revokeAll", scope }) }); await load(); } catch (e) { setErr(e.message); } finally { setBusy(""); } }
  async function patch(p) { setBusy("policy"); setErr(""); try { await api("/api/orgs/ai-gateway", { method: "PATCH", body: JSON.stringify({ orgId, ...p }) }); await load(); } catch (e) { setErr(e.message); } finally { setBusy(""); } }

  if (!d) return <p className="text-sm text-[var(--inaya-text-muted)]">{err || "Loading…"}</p>;
  const active = d.connections.filter((c) => c.status === "active"); const ent = d.tier === "enterprise";
  return (
    <div className="space-y-4 max-w-4xl">
      <div className={card}>
        <p className="font-bold text-[var(--inaya-text-primary)]">Connect your AI assistant to Inaya</p>
        <p className="text-sm text-[var(--inaya-text-muted)] mt-1">Use Claude or ChatGPT with your live Inaya data. The assistant sees only what you can see, and can never pay, refund, change people or permissions, or approve anything.</p>
        {!d.entitled ? <p className="text-sm text-amber-500 mt-3">The AI Gateway is included in Enterprise, and is a $99 / PKR 12,000 a month add-on for Business (Billing &gt; Add-ons).</p>
        : !d.switchedOn ? <p className="text-sm text-amber-500 mt-3">The AI Gateway isn&apos;t switched on for your company yet. Contact Inaya support to enable it.</p>
        : (<div className="mt-3 space-y-3 text-sm text-[var(--inaya-text-primary)]">
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-[var(--inaya-text-muted)]">Connector URL</span><code className="px-2 py-1 rounded bg-black/30 text-xs">{d.endpoint}</code><button className={`${btn} border border-[var(--inaya-border)]`} onClick={() => { navigator.clipboard?.writeText(d.endpoint); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy"}</button></div>
          <div className="grid md:grid-cols-2 gap-3">
            <div className="border border-[var(--inaya-overlay-10)] rounded-xl p-3"><p className="font-bold">Claude (web, desktop; then mobile)</p><ol className="list-decimal pl-4 text-xs text-[var(--inaya-text-muted)] space-y-0.5 mt-1"><li>claude.ai → Customize → Connectors → Add custom connector.</li><li>Name it <b>Inaya</b> and paste the connector URL. Keep &quot;Use Claude&apos;s published identity&quot;.</li><li>Click Connect, sign in to Inaya, choose the company and Allow.</li><li>It then works in Claude Desktop, and in the iPhone/Android app next time you sign in.</li></ol><p className="text-[11px] text-[var(--inaya-text-muted)] mt-1">Team/Enterprise: an Owner adds the connector once; each person then connects.</p></div>
            <div className="border border-[var(--inaya-overlay-10)] rounded-xl p-3"><p className="font-bold">ChatGPT (web)</p><ol className="list-decimal pl-4 text-xs text-[var(--inaya-text-muted)] space-y-0.5 mt-1"><li>chatgpt.com → Plugins → Add → Add custom MCP server.</li><li>Name it, paste the connector URL, keep OAuth, tick &ldquo;I understand&rdquo; and Create.</li><li>Sign in to Inaya, choose the company and Allow. Then turn the Inaya plugin on in a chat.</li></ol><p className="text-[11px] text-[var(--inaya-text-muted)] mt-1">Web only (not the ChatGPT phone app). Works on ChatGPT Free for reading; which plans may make changes is set by OpenAI.</p></div>
          </div>
          <p className="text-[11px] text-[var(--inaya-text-muted)]">Limit: {d.limits.callsPerUserPerDay.toLocaleString()} tool calls per person per day, {d.limits.callsPerMinute} per minute ({ent ? "Enterprise" : "Business add-on"}).</p>
        </div>)}
      </div>

      {d.entitled && d.admin && (<div className={card}>
        <p className="font-bold text-[var(--inaya-text-primary)]">Company policy</p>
        <div className="mt-2 space-y-2 text-sm text-[var(--inaya-text-primary)]">
          <label className="flex items-center gap-2"><input type="checkbox" checked={d.policy.enabled} disabled={!!busy} onChange={(e) => (e.target.checked || window.confirm("Switch AI assistants off? Every connection is disconnected now.")) && patch({ enabled: e.target.checked })} /> AI assistants may connect to this company</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={d.policy.membersMayConnect} disabled={!!busy} onChange={(e) => patch({ membersMayConnect: e.target.checked })} /> Members may connect (owners and admins always can)</label>
          {ent ? (<>
            <label className="flex items-center gap-2"><input type="checkbox" checked={d.policy.changeTools} disabled={!!busy} onChange={(e) => (!e.target.checked || window.confirm("Let assistants make changes? Only owners, admins, Finance Controllers and the area's managers can use this; each change is previewed and confirmed, capped at 100 per person per day, and can be undone here.")) && patch({ changeTools: e.target.checked })} /> Assistants may make changes for owners, admins, controllers and managers (confirmed in the chat, undoable here)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={d.policy.approvalTools} disabled={!!busy} onChange={(e) => patch({ approvalTools: e.target.checked })} /> Assistants may submit approval requests (a person still approves each one in Inaya)</label>
            <details className="text-xs"><summary className="cursor-pointer text-[var(--inaya-text-muted)]">Modules assistants may use</summary>
              <div className="grid sm:grid-cols-2 gap-1 mt-2">{Object.keys(d.toolsByModule).sort().map((m) => <label key={m} className="flex items-center gap-2"><input type="checkbox" checked={!d.policy.disabledModules.includes(m)} disabled={!!busy} onChange={(e) => patch({ disabledModules: e.target.checked ? d.policy.disabledModules.filter((x) => x !== m) : [...d.policy.disabledModules, m] })} />{MODULE_LABELS[m] || m} <span className="text-[var(--inaya-text-muted)]">({d.toolsByModule[m].read} read{d.toolsByModule[m].draft ? `, ${d.toolsByModule[m].draft} draft` : ""}{d.toolsByModule[m].approval ? `, ${d.toolsByModule[m].approval} approval` : ""})</span></label>)}</div>
            </details>
          </>) : <p className="text-xs text-[var(--inaya-text-muted)]">Business add-on: assistants can read and prepare drafts. Approval requests, module controls and higher limits are part of Enterprise.</p>}
        </div>
      </div>)}

      <div className={card}>
        <div className="flex flex-wrap justify-between gap-2"><p className="font-bold text-[var(--inaya-text-primary)]">Connected assistants ({active.length} active)</p>
          <div className="flex gap-2">{active.length > 0 && <button className={`${btn} border border-[var(--inaya-border)] text-[var(--inaya-text-primary)]`} disabled={!!busy} onClick={() => revokeAll("mine")}>Disconnect mine</button>}{d.admin && active.length > 0 && <button className={`${btn} border border-red-400 text-red-400`} disabled={!!busy} onClick={() => revokeAll("company")}>Disconnect everyone</button>}</div></div>
        {d.connections.length === 0 ? <p className="text-sm text-[var(--inaya-text-muted)] mt-2">No AI assistant has been connected yet.</p> : (
          <table className="w-full text-sm mt-2"><thead><tr className="text-left text-xs text-[var(--inaya-text-muted)]"><th>Assistant</th><th>Person</th><th>Can</th><th>Connected</th><th>Last used</th><th>Status</th><th /></tr></thead><tbody>
            {d.connections.map((c) => <tr key={c.id} className="border-t border-[var(--inaya-overlay-10)]"><td className="py-2 font-bold">{c.client}</td><td>{c.person}</td><td className="text-xs">{c.scopes.map((s) => s.replace("inaya.", "")).join(", ")}</td><td className="text-xs">{when(c.createdAt)}</td><td className="text-xs">{when(c.lastUsedAt)}</td><td className="text-xs">{c.status}</td><td>{c.status === "active" && <button className="text-xs text-red-400 hover:underline" disabled={busy === c.id} onClick={() => revoke(c.id)}>Disconnect</button>}</td></tr>)}
          </tbody></table>)}
      </div>

      {d.changes?.length > 0 && (<div className={card}><p className="font-bold text-[var(--inaya-text-primary)]">AI changes</p>
        <table className="w-full text-xs mt-2"><thead><tr className="text-left text-[var(--inaya-text-muted)]"><th>When</th><th>Person</th><th>Change</th><th>Record</th><th>Status change</th><th /></tr></thead><tbody>{d.changes.map((c) => <tr key={c.id} className="border-t border-[var(--inaya-overlay-10)]"><td className="py-1">{when(c.at)}</td><td>{c.by}</td><td>{c.tool.replace(/_/g, " ")}</td><td className="font-mono">{c.recordId ? String(c.recordId).slice(-6) : ""}</td><td>{c.before?.status || ""}{c.after?.status ? ` → ${c.after.status}` : ""}</td><td>{c.undoneAt ? <span className="text-[var(--inaya-text-muted)]">undone by {c.undoneBy}</span> : c.canUndo ? <button className="text-red-400 hover:underline" disabled={!!busy} onClick={async () => { if (!window.confirm("Undo this AI change?")) return; setBusy(c.id); try { await api("/api/orgs/ai-gateway", { method: "POST", body: JSON.stringify({ orgId, action: "undo", changeId: c.id }) }); await load(); } catch (e) { setErr(e.message); } finally { setBusy(""); } }}>Undo</button> : null}</td></tr>)}</tbody></table>
        <p className="text-[11px] text-[var(--inaya-text-muted)] mt-1">Only owners, admins and the area&apos;s manager can undo. A change can&apos;t be undone automatically if someone has changed the record since.</p></div>)}
      {d.recent?.length > 0 && (<div className={card}><p className="font-bold text-[var(--inaya-text-primary)]">Recent activity</p>
        <table className="w-full text-xs mt-2"><tbody>{d.recent.slice(0, 30).map((r, i) => <tr key={i} className="border-t border-[var(--inaya-overlay-10)]"><td className="py-1">{when(r.at)}</td><td>{r.person}</td><td>{r.client || ""}</td><td>{r.action === "AI_TOOL_CALL" ? r.tool : r.action.replace(/_/g, " ").toLowerCase()}</td><td>{r.outcome || ""}</td></tr>)}</tbody></table>
        <p className="text-[11px] text-[var(--inaya-text-muted)] mt-1">Every request is also in the tamper-evident Audit Trail. Inaya never stores what the assistant asked or what it was told, only which tool ran.</p></div>)}
      {err && <p className="text-sm text-red-400">{err}</p>}
    </div>
  );
}

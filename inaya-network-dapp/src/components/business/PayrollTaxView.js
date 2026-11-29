"use client";

// src/components/business/PayrollTaxView.js -- Admin > Integrations > Payroll & tax providers (src/lib/payrollTax/*).
// Connect Employment Hero (API key) or HMRC VAT (sign in with HMRC); sync, map employees, reconcile provider pay runs with the
// books and post them once; prepare a UK VAT return draft, export it, request approval, and approve-and-file (second person).
import { useCallback, useEffect, useState } from "react";

async function api(path, options) {
  const res = await fetch(path, { credentials: "include", ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}
const card = "bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-10)] rounded-2xl p-5";
const input = "bg-transparent border border-[var(--inaya-overlay-15)] rounded-lg px-2.5 py-1.5 text-sm text-[var(--inaya-text-primary)]";
const btn = "px-3 py-1.5 rounded-lg text-sm font-bold disabled:opacity-40";
const primary = `${btn} bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]`;
const ghost = `${btn} border border-[var(--inaya-border)] text-[var(--inaya-text-primary)]`;
const when = (iso) => (iso ? new Date(iso).toLocaleString() : "never");
const money = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const BOX = { vatDueSales: "1 VAT due on sales", vatDueAcquisitions: "2 VAT due on EU acquisitions", totalVatDue: "3 Total VAT due", vatReclaimedCurrPeriod: "4 VAT reclaimed on purchases", netVatDue: "5 Net VAT to pay or reclaim", totalValueSalesExVAT: "6 Total sales ex VAT", totalValuePurchasesExVAT: "7 Total purchases ex VAT", totalValueGoodsSuppliedExVAT: "8 Goods supplied to EU ex VAT", totalAcquisitionsExVAT: "9 EU acquisitions ex VAT" };
function clientInfo() {
  let deviceId = ""; try { deviceId = localStorage.getItem("inaya-device-id") || ""; if (!deviceId) { deviceId = crypto.randomUUID(); localStorage.setItem("inaya-device-id", deviceId); } } catch { /* private mode */ }
  return { userAgent: navigator.userAgent, deviceId, timezone: (() => { const o = -new Date().getTimezoneOffset(); const s = o >= 0 ? "+" : "-"; return `UTC${s}${String(Math.floor(Math.abs(o) / 60)).padStart(2, "0")}:${String(Math.abs(o) % 60).padStart(2, "0")}`; })(), screen: { width: screen.width, height: screen.height, scale: window.devicePixelRatio || 1, depth: screen.colorDepth }, window: { width: window.innerWidth, height: window.innerHeight } };
}

export default function PayrollTaxView({ orgId }) {
  const [d, setD] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const [eh, setEh] = useState({ host: "api.yourpayroll.com.au", apiKey: "", businessId: "", legalEntity: "" }); const [biz, setBiz] = useState(null); const [vrn, setVrn] = useState("");
  const [runs, setRuns] = useState([]); const [recon, setRecon] = useState(null); const [exc, setExc] = useState([]); const [drafts, setDrafts] = useState([]); const [vat, setVat] = useState({ from: "", to: "", periodKey: "" });
  const load = useCallback(async () => {
    try { const o = await api(`/api/orgs/payroll-tax/overview?orgId=${orgId}`); setD(o);
      api(`/api/orgs/payroll-tax/runs?orgId=${orgId}`).then((r) => setRuns(r.runs)).catch(() => setRuns([]));
      api(`/api/orgs/payroll-tax/exceptions?orgId=${orgId}`).then((r) => setExc(r.exceptions)).catch(() => setExc([]));
      api(`/api/orgs/payroll-tax/vat/drafts?orgId=${orgId}`).then((r) => setDrafts(r.drafts)).catch(() => setDrafts([]));
    } catch (e) { setErr(e.message); }
  }, [orgId]);
  useEffect(() => { load(); const q = new URLSearchParams(window.location.search).get("hmrc"); if (q) setMsg(q === "connected" ? "HMRC connected." : q); }, [load]);
  const run = async (key, fn, ok) => { setBusy(key); setErr(""); setMsg(""); try { const r = await fn(); if (ok) setMsg(typeof ok === "function" ? ok(r) : ok); await load(); return r; } catch (e) { setErr(e.message); } finally { setBusy(""); } };
  const post = (path, body) => api(`/api/orgs/payroll-tax/${path}`, { method: "POST", body: JSON.stringify({ orgId, ...body }) });

  if (!d) return <p className="text-sm text-[var(--inaya-text-muted)]">{err || "Loading…"}</p>;
  const conn = (id) => d.providers.find((p) => p.id === id);
  const ehc = conn("employment_hero"), hm = conn("hmrc_vat");
  return (
    <div className="space-y-4 max-w-5xl">
      <div className={card}>
        <p className="font-bold text-[var(--inaya-text-primary)]">Payroll &amp; tax providers</p>
        <p className="text-sm text-[var(--inaya-text-muted)] mt-1">Keep using the payroll and tax services you already have. Inaya brings in their data, checks it against your books and prepares returns; filing always needs a second person&apos;s approval in Inaya. Inaya&apos;s own Payroll keeps working alongside.</p>
        <div className="grid md:grid-cols-2 gap-2 mt-3">{d.providers.map((p) => <div key={p.id} className="border border-[var(--inaya-overlay-10)] rounded-xl p-3 text-xs"><p className="font-bold text-sm text-[var(--inaya-text-primary)]">{p.name}</p><p className="text-[var(--inaya-text-muted)]">{p.jurisdictions.join(", ")}</p><p className="mt-1">{p.connection ? <b>{p.connection.status.replace(/_/g, " ").toLowerCase()}</b> : p.available ? "Not connected" : "Coming after March 2027"} · last sync {when(p.connection?.lastSyncAt)}</p>{p.connection?.lastError && <p className="text-red-400">{p.connection.lastError.message}</p>}<p className="text-[var(--inaya-text-muted)] mt-1">{p.status}</p></div>)}</div>
      </div>

      <div className={`${card} space-y-2`}>
        <p className="font-bold text-[var(--inaya-text-primary)]">Employment Hero Payroll</p>
        {ehc?.connection && ehc.connection.status !== "DISABLED" ? (
          <div className="flex flex-wrap gap-2"><button className={primary} disabled={!!busy} onClick={() => run("ehsync", () => post("sync", { providerId: "employment_hero" }), (r) => `Synced: ${r.updatedCount || 0} records, ${r.conflicts || 0} to map.`)}>{busy === "ehsync" ? "Syncing…" : "Sync now"}</button><button className={ghost} disabled={!!busy} onClick={() => window.confirm("Disconnect Employment Hero? Its key is deleted; synced history stays.") && run("ehoff", () => post("disconnect", { providerId: "employment_hero" }), "Disconnected.")}>Disconnect</button></div>
        ) : (<div className="flex flex-wrap gap-2 items-end text-xs text-[var(--inaya-text-muted)]">
          <label>API address<br /><input className={input} value={eh.host} onChange={(e) => setEh({ ...eh, host: e.target.value })} /></label>
          <label>API key (Employment Hero: My Account → Generate API Key)<br /><input className={input} type="password" autoComplete="off" value={eh.apiKey} onChange={(e) => setEh({ ...eh, apiKey: e.target.value })} /></label>
          {biz && <label>Business<br /><select className={input} value={eh.businessId} onChange={(e) => setEh({ ...eh, businessId: e.target.value })}><option value="">Choose…</option>{biz.map((b) => <option key={b.externalId} value={b.externalId}>{b.name}</option>)}</select></label>}
          <button className={primary} disabled={!!busy || !eh.apiKey} onClick={async () => { const r = await run("ehcon", () => post("connect", { providerId: "employment_hero", ...eh })); if (r?.chooseBusiness) { setBiz(r.chooseBusiness); setMsg("Choose which business to connect, then click Connect again."); } else if (r?.ok) { setEh({ ...eh, apiKey: "" }); setMsg("Connected and synced."); } }}>{busy === "ehcon" ? "Connecting…" : "Connect"}</button>
          <p className="w-full text-[11px]">The key is stored encrypted and never shown again. Use a key from an Employment Hero user with payroll access.</p>
        </div>)}
        {runs.length > 0 && <table className="w-full text-xs mt-2"><thead><tr className="text-left text-[var(--inaya-text-muted)]"><th>Pay period</th><th>Paid</th><th>Gross</th><th>Tax</th><th>Net</th><th>Employer</th><th /></tr></thead><tbody>{runs.map((r) => <tr key={r.runId} className="border-t border-[var(--inaya-overlay-10)]"><td className="py-1">{String(r.periodStart || "").slice(0, 10)} → {String(r.periodEnd || "").slice(0, 10)}</td><td>{String(r.datePaid || "").slice(0, 10)}</td><td>{money(r.totals.gross)}</td><td>{money(r.totals.tax)}</td><td>{money(r.totals.net)}</td><td>{money(r.totals.employerLiabilities)}</td><td className="whitespace-nowrap"><button className="text-[var(--inaya-accent)] hover:underline mr-2" onClick={() => run("rec", async () => setRecon(await api(`/api/orgs/payroll-tax/runs/${r.providerId}/${r.runId}/reconcile?orgId=${orgId}`)))}>Check vs books</button><button className="text-[var(--inaya-accent)] hover:underline" disabled={!!busy} onClick={() => window.confirm("Post this pay run to the books (once)?") && run("postrun", () => post(`runs/${r.providerId}/${r.runId}/post`, {}), (x) => x.note)}>Post to books</button></td></tr>)}</tbody></table>}
        {recon && <div className="text-xs border border-[var(--inaya-overlay-10)] rounded-xl p-3"><p className="font-bold">Reconciliation: {recon.status.replace(/_/g, " ").toLowerCase()}</p><p>Provider: gross {money(recon.providerTotals.gross)}, net {money(recon.providerTotals.net)}, employer {money(recon.providerTotals.employerLiabilities)}</p>{recon.postedInInaya ? <p>Books: gross {money(recon.postedInInaya.gross)}, net {money(recon.postedInInaya.net)}, employer {money(recon.postedInInaya.employer)} · differences {JSON.stringify(recon.differences)}</p> : <p>Not posted to the books yet.</p>}</div>}
        {exc.length > 0 && <div className="text-xs"><p className="font-bold text-amber-500 mt-2">{exc.length} thing(s) to check</p><ul className="list-disc pl-4">{exc.slice(0, 20).map((x) => <li key={x.id}>{x.message}</li>)}</ul></div>}
      </div>

      <div className={`${card} space-y-2`}>
        <p className="font-bold text-[var(--inaya-text-primary)]">UK VAT (HMRC Making Tax Digital)</p>
        {hm?.connection && hm.connection.status !== "DISABLED" ? <div className="flex flex-wrap gap-2 items-center text-xs"><span>VAT number {hm.connection.config?.vrn} · {hm.connection.config?.environment === "production" ? "live" : "HMRC sandbox (test)"}</span><button className={ghost} disabled={!!busy} onClick={() => run("hsync", () => post("sync", { providerId: "hmrc_vat" }), "Synced with HMRC.")}>Sync with HMRC</button></div>
        : <div className="flex flex-wrap gap-2 items-end text-xs text-[var(--inaya-text-muted)]"><label>VAT registration number<br /><input className={input} value={vrn} onChange={(e) => setVrn(e.target.value.replace(/\D/g, "").slice(0, 9))} placeholder="9 digits" /></label><button className={primary} disabled={!!busy || vrn.length !== 9} onClick={async () => { const r = await run("hmrc", () => post("hmrc/start", { vrn })); if (r?.url) window.location.assign(r.url); }}>Sign in with HMRC</button></div>}
        <div className="flex flex-wrap gap-2 items-end text-xs text-[var(--inaya-text-muted)] pt-2 border-t border-[var(--inaya-overlay-10)]">
          <label>Period start<br /><input className={input} type="date" value={vat.from} onChange={(e) => setVat({ ...vat, from: e.target.value })} /></label>
          <label>Period end (day after)<br /><input className={input} type="date" value={vat.to} onChange={(e) => setVat({ ...vat, to: e.target.value })} /></label>
          <label>HMRC period key<br /><input className={input} value={vat.periodKey} onChange={(e) => setVat({ ...vat, periodKey: e.target.value })} size={6} /></label>
          <button className={primary} disabled={!!busy || !vat.from || !vat.to} onClick={() => run("draft", () => post("vat/drafts", vat), "Draft prepared.")}>Prepare VAT return draft</button>
        </div>
        {drafts.map((x) => <div key={x.id} className="border border-[var(--inaya-overlay-10)] rounded-xl p-3 text-xs space-y-1">
          <p className="font-bold text-sm text-[var(--inaya-text-primary)]">{x.from} → {x.to} {x.periodKey ? `(${x.periodKey})` : ""} · <span className={x.status === "FILED" ? "text-green-500" : "text-amber-500"}>{x.status === "DRAFT" ? "DRAFT: not filed" : x.status.replace(/_/g, " ").toLowerCase()}</span></p>
          <table className="w-full"><tbody>{Object.entries(BOX).map(([k, l]) => <tr key={k}><td>{l}</td><td className="text-right">{money(x.boxes[k])}{x.adjustments?.[k] ? " (adjusted)" : ""}</td></tr>)}</tbody></table>
          {x.exceptions?.length > 0 && <ul className="list-disc pl-4 text-amber-500">{x.exceptions.map((e) => <li key={e}>{e}</li>)}</ul>}
          {x.submission?.receipt && <p className="text-green-500">Filed: HMRC form bundle {x.submission.receipt.formBundleNumber}, processed {x.submission.receipt.processingDate}{x.submission.environment !== "production" ? " (sandbox)" : ""}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <a className={ghost} href={`/api/orgs/payroll-tax/vat/drafts/${x.id}/export?orgId=${orgId}&format=csv`}>Export CSV</a><a className={ghost} href={`/api/orgs/payroll-tax/vat/drafts/${x.id}/export?orgId=${orgId}&format=json`}>Export JSON</a>
            {x.status === "DRAFT" && hm?.connection && <button className={primary} disabled={!!busy} onClick={() => { const pk = x.periodKey || window.prompt("HMRC period key for this return?"); if (pk) run("req", () => post(`vat/drafts/${x.id}/request-approval`, { periodKey: pk }), (r) => r.message); }}>Request filing approval</button>}
            {x.approval?.status === "PENDING" && <><button className={primary} disabled={!!busy} onClick={() => window.confirm(`File this VAT return to HMRC${x.submission?.environment === "production" || hm?.connection?.config?.environment === "production" ? "" : " (SANDBOX)"}?\nVAT number ${x.approval.vrn}, period ${x.approval.periodKey}, net VAT ${money(x.boxes.netVatDue)}.\nThis can't be undone.`) && run("file", () => post(`vat/drafts/${x.id}/approve-and-file`, { client: clientInfo() }), "Filed with HMRC.")}>Approve and file</button><button className={ghost} disabled={!!busy} onClick={() => { const reason = window.prompt("Why reject?"); if (reason !== null) run("rej", () => post(`vat/drafts/${x.id}/reject`, { reason }), "Rejected."); }}>Reject</button></>}
            {["UNKNOWN", "ALREADY_FILED_AT_HMRC"].includes(x.submission?.status) && <button className={primary} disabled={!!busy} onClick={() => run("chk", () => post(`vat/drafts/${x.id}/check-status`, {}), (r) => r.message || `HMRC says: ${r.status}`)}>Check status with HMRC</button>}
          </div>
          {x.approval?.status === "PENDING" && <p className="text-[11px] text-[var(--inaya-text-muted)]">Requested by {x.approval.requestedBy}. Someone else (owner, admin, Finance Controller or Finance manager) must approve.</p>}
        </div>)}
      </div>
      {msg && <p className="text-sm text-green-500">{msg}</p>}{err && <p className="text-sm text-red-400">{err}</p>}
    </div>
  );
}

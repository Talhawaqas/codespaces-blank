"use client";

// src/components/business/StockControlViews.js -- Inaya Commerce Phase 3 (Advanced Inventory Intelligence) screens, used
// as tabs of the Inventory view and inside the product and purchase-order details:
//   AvailabilityTab  on hand / reserved / available / in transit / incoming / backordered / available-to-promise
//   TransfersTab     request -> approve -> dispatch -> receive (partial, short, damaged) -> cancel / reverse
//   CountsTab        full / cycle / blind counts, scanning, CSV import/export, variance review and approval
//   ReplenishTab     explained reorder suggestions, overrides, purchase requests, forecast accuracy, valuation
//   SuppliersCatalogTab  supplier SKUs, prices, lead times, MOQ, returns to suppliers, invoice proposals
//   ProductStockSettings / PoControls  small sections embedded in existing detail screens
// Every action is checked again on the server (src/lib/stock-control/*); these screens only offer what makes sense.

import { useState, useEffect, useCallback, useRef } from "react";
import { useNavRecord } from "./erp/ErpNavContext";
import Shown from "./Shown";
import BaseModal from "./ui/Modal";
import PickField from "./ui/PickField";

const f = "w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]";
const pbtn = "py-2 px-3 rounded-xl text-[11px] font-bold uppercase bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40";
const gbtn = "py-2 px-3 rounded-xl text-[11px] font-bold uppercase bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40";
const box = "bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-4";
const muted = "text-[var(--inaya-text-muted)]";
const n = (v) => (v === null || v === undefined ? "–" : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }));
async function api(path, { orgId, method = "GET", body } = {}) {
  const url = `/api/orgs/stock/${path}${method === "GET" ? `${path.includes("?") ? "&" : "?"}orgId=${orgId}` : ""}`;
  const r = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify({ orgId, ...body }) } : {}) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || `Request failed (${r.status})`), { code: d.code, data: d }); return d;
}
const get = (url) => fetch(url, { credentials: "include" }).then((r) => r.json());
function useLists(orgId) {
  const [products, setProducts] = useState([]); const [warehouses, setWarehouses] = useState([]); const [suppliers, setSuppliers] = useState([]);
  useEffect(() => {
    get(`/api/orgs/inventory/products?orgId=${orgId}`).then((d) => setProducts(d.products || [])).catch(() => {});
    get(`/api/orgs/inventory/warehouses?orgId=${orgId}`).then((d) => setWarehouses(d.warehouses || [])).catch(() => {});
    get(`/api/orgs/procurement/suppliers?orgId=${orgId}`).then((d) => setSuppliers(d.suppliers || [])).catch(() => {});
  }, [orgId]);
  return { products, warehouses, suppliers };
}
function Modal(p) { return <BaseModal {...p} wide="max-w-2xl" />; }
const Msg = ({ ok, err }) => <>{ok && <p className="text-emerald-400 text-xs">{ok}</p>}{err && <p className="text-red-400 text-xs" role="alert">{err}</p>}</>;
const STATUS_TONE = { OUT: "text-red-400", BELOW_SAFETY: "text-red-400", REORDER: "text-amber-400", OVER_MAX: "text-amber-400", QUARANTINE: "text-[#a78bfa]", OK: "text-emerald-400" };

// ================================================================ Availability (ATP SOW 4.8: explainable, per location)
const HOLD_LABEL = { INSPECTION: "Awaiting inspection", RETURN_INSPECTION: "Return inspection", QUALITY_HOLD: "Quality hold", QUARANTINED: "Quarantined", DAMAGED: "Damaged", REJECTED: "Rejected", EXPIRED: "Expired" };
const holdText = (r) => [...Object.entries(r.holds || {}).filter(([, v]) => v > 0).map(([k, v]) => `${HOLD_LABEL[k] || k}: ${n(v)}`), ...(r.expiredUnheld > 0 ? [`Expired batches: ${n(r.expiredUnheld)}`] : [])].join(" · ");
export function AvailabilityTab({ orgId }) {
  const { warehouses } = useLists(orgId); const [wh, setWh] = useState(""); const [d, setD] = useState(null); const [q, setQ] = useState(""); const [err, setErr] = useState(""); const [open, setOpen] = useState(null);
  useEffect(() => { setD(null); setErr(""); api(`availability${wh ? `?warehouseId=${wh}` : ""}`, { orgId }).then(setD).catch((e) => setErr(e.message)); }, [orgId, wh]);
  const rows = (d?.rows || []).filter((r) => !q || `${r.name} ${r.sku}`.toLowerCase().includes(q.toLowerCase()));
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2"><select aria-label="Location" className={`${f} !w-auto`} value={wh} onChange={(e) => setWh(e.target.value)}><option value="">All my locations</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      <input aria-label="Search products" className={`${f} !w-60`} placeholder="Search name or SKU" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <p className={`text-[11px] ${muted}`}>On hand is everything at the location. Restricted stock (awaiting inspection, on hold, quarantined, damaged, rejected or expired) is on hand but can't be sold. Usable = on hand − restricted. <b>Available to promise (ATP) = usable − reserved</b>: the only quantity the till, orders, the online store and channels may promise. In transit and incoming are expected supply (projected), never ATP. Each row is one location.</p>
    <Msg err={err} />
    <div className={`${box} overflow-x-auto`}>{!d ? <p className={`${muted} text-sm`}>{err ? "" : "Loading…"}</p> : !rows.length ? <p className={`${muted} text-sm`}>No stock yet.</p> :
      <table className="w-full text-xs"><caption className="sr-only">Stock availability by product and location</caption><thead><tr className={`text-left ${muted}`}><th scope="col" className="py-1">Product</th><th scope="col">Location</th><th scope="col" className="text-right">On hand</th><th scope="col" className="text-right">Restricted</th><th scope="col" className="text-right">Usable</th><th scope="col" className="text-right">Reserved</th><th scope="col" className="text-right">ATP</th><th scope="col" className="text-right">At risk</th><th scope="col" className="text-right">In transit</th><th scope="col" className="text-right">Incoming</th><th scope="col" className="text-right">Backordered</th><th scope="col" className="text-right">Projected</th><th scope="col">Status</th></tr></thead>
        <tbody><Shown table rows={rows}>{(r) => { const key = `${r.productId}${r.warehouseId}`; const why = holdText(r); return <tr key={key} className="border-t border-white/5 text-[var(--inaya-text-primary)] align-top"><td className="py-1.5">{r.name} <span className={muted}>{r.sku}{r.bin ? ` · bin ${r.bin}` : ""}</span>{open === key && why && <div className={`text-[10px] ${muted} mt-0.5`}>{why}</div>}</td><td>{r.warehouse}</td>
          <td className="text-right font-mono">{n(r.onHand)}</td>
          <td className="text-right font-mono">{r.restricted > 0 ? <button className="underline decoration-dotted text-amber-400" aria-expanded={open === key} aria-label={`Restricted ${n(r.restricted)}: ${why}`} title={why} onClick={() => setOpen(open === key ? null : key)}>{n(r.restricted)}</button> : n(r.restricted || 0)}</td>
          <td className="text-right font-mono">{n(r.usable)}</td><td className="text-right font-mono">{n(r.reserved)}</td><td className="text-right font-mono font-bold">{n(r.atp)}</td>
          <td className={`text-right font-mono ${r.atRisk > 0 ? "text-red-400 font-bold" : ""}`}>{r.atRisk > 0 ? n(r.atRisk) : "–"}</td>
          <td className="text-right font-mono">{n(r.inTransit)}</td><td className="text-right font-mono">{n(r.incoming)}{r.nextExpected ? <span className={muted}> ({r.nextExpected})</span> : null}</td><td className="text-right font-mono">{n(r.backordered)}</td><td className={`text-right font-mono ${muted}`}>{n(r.projected)}</td>
          <td className={STATUS_TONE[r.status] || muted}>{r.kit ? "kit" : (r.status || "").toLowerCase().replaceAll("_", " ")}</td></tr>; }}</Shown></tbody></table>}</div>
    {!wh && d?.companyWide?.rows?.length > 0 && <details className={box}><summary className="text-xs font-bold text-[var(--inaya-text-primary)] cursor-pointer">Company-wide totals (reporting only)</summary><p className={`text-[11px] ${muted} my-1`}>{d.companyWide.note}</p>
      <table className="w-full text-xs"><caption className="sr-only">Company-wide totals</caption><thead><tr className={`text-left ${muted}`}><th scope="col">Product</th><th scope="col" className="text-right">Locations</th><th scope="col" className="text-right">On hand</th><th scope="col" className="text-right">Restricted</th><th scope="col" className="text-right">Reserved</th><th scope="col" className="text-right">ATP (sum)</th></tr></thead>
        <tbody>{d.companyWide.rows.filter((r) => !q || `${r.name} ${r.sku}`.toLowerCase().includes(q.toLowerCase())).map((r) => <tr key={r.productId} className="border-t border-white/5 text-[var(--inaya-text-primary)]"><td className="py-1">{r.name}</td><td className="text-right font-mono">{r.locations}</td><td className="text-right font-mono">{n(r.onHand)}</td><td className="text-right font-mono">{n(r.restricted)}</td><td className="text-right font-mono">{n(r.reserved)}</td><td className="text-right font-mono">{n(r.atp)}</td></tr>)}</tbody></table></details>}
  </div>;
}

// ================================================================ Quality (ATP SOW 4.1-4.4, 4.10-4.11)
const QS = ["INSPECTION", "RETURN_INSPECTION", "QUALITY_HOLD", "QUARANTINED", "DAMAGED", "REJECTED", "EXPIRED"];
const REPORTS = [["summary", "Stock by status"], ["inspections", "Inspections & workload"], ["holds", "Holds by age"], ["restricted", "Rejected / damaged / expired"], ["suppliers", "Supplier quality"], ["blocked", "Blocked & at-risk orders"], ["incoming", "Incoming supply"], ["branches", "Branch comparison"], ["history", "Quality history"]];
const lab = (s) => HOLD_LABEL[s] || String(s || "").toLowerCase().replaceAll("_", " ");
export function QualityTab({ orgId }) {
  const [me, setMe] = useState(null); const [sub, setSub] = useState("inspections");
  useEffect(() => { api("quality/me", { orgId }).then(setMe).catch(() => setMe({ enabled: false })); }, [orgId]);
  if (!me) return <p className={`${muted} text-sm`}>Loading…</p>;
  return <div className="space-y-3">
    {!me.enabled && <p className={`${box} text-xs ${muted}`}>Quality-controlled inventory isn't switched on for this company. You can see the reports; inspections and holds start once Inaya enables it.</p>}
    <div role="tablist" aria-label="Quality sections" className="flex flex-wrap gap-1">{[["inspections", "Inspections"], ["holds", "Holds"], ["reports", "Reports"], ...(me.role === "manager" ? [["setup", "Policies & settings"], ["reconcile", "Reconciliation"]] : [])].map(([k, l]) => <button key={k} role="tab" aria-selected={sub === k} className={sub === k ? pbtn : gbtn} onClick={() => setSub(k)}>{l}</button>)}</div>
    {sub === "inspections" && <Inspections orgId={orgId} me={me} />}
    {sub === "holds" && <Holds orgId={orgId} me={me} />}
    {sub === "reports" && <QualityReports orgId={orgId} />}
    {sub === "setup" && <QualitySetup orgId={orgId} />}
    {sub === "reconcile" && <Reconcile orgId={orgId} />}
  </div>;
}
function Inspections({ orgId, me }) {
  const { warehouses, products } = useLists(orgId); const [status, setStatus] = useState("OPEN,PARTIAL,AWAITING_APPROVAL"); const [wh, setWh] = useState(""); const [page, setPage] = useState(1); const [d, setD] = useState(null); const [err, setErr] = useState(""); const [sel, setSel] = useState(null);
  const load = useCallback(() => { setErr(""); api(`quality/inspections?page=${page}${status ? `&status=${status}` : ""}${wh ? `&warehouseId=${wh}` : ""}`, { orgId }).then(setD).catch((e) => setErr(e.message)); }, [orgId, status, wh, page]);
  useEffect(() => { load(); }, [load]);
  const pname = (id, x) => x.product || products.find((p) => p.id === id)?.name || "Product";
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2"><select aria-label="Inspection status" className={`${f} !w-auto`} value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}><option value="OPEN,PARTIAL,AWAITING_APPROVAL">Waiting</option><option value="AWAITING_APPROVAL">Awaiting approval</option><option value="COMPLETED">Completed</option><option value="">All</option></select>
      <select aria-label="Location" className={`${f} !w-auto`} value={wh} onChange={(e) => { setPage(1); setWh(e.target.value); }}><option value="">All my locations</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
    <Msg err={err} />
    <div className={`${box} overflow-x-auto`}>{!d ? <p className={`${muted} text-sm`}>Loading…</p> : !d.inspections.length ? <p className={`${muted} text-sm`}>No inspections here.</p> :
      <table className="w-full text-xs"><caption className="sr-only">Inspections</caption><thead><tr className={`text-left ${muted}`}><th scope="col">No.</th><th scope="col">Source</th><th scope="col">Product</th><th scope="col">Location</th><th scope="col" className="text-right">Received</th><th scope="col" className="text-right">Waiting</th><th scope="col" className="text-right">Accepted</th><th scope="col" className="text-right">Rejected / held</th><th scope="col">Status</th><th scope="col"></th></tr></thead>
        <tbody>{d.inspections.map((x) => <tr key={x.id} className="border-t border-white/5 text-[var(--inaya-text-primary)]"><td className="py-1.5 font-mono">{x.number}</td><td>{lab(x.source)}{x.poNumber ? ` · ${x.poNumber}` : ""}{x.returnRef ? ` · ${x.returnRef}` : ""}</td><td>{pname(x.productId, x)}</td><td>{x.warehouse}</td>
          <td className="text-right font-mono">{n(x.quantity)}</td><td className="text-right font-mono">{n(x.pending + x.pendingApproval)}</td><td className="text-right font-mono">{n(x.accepted)}</td><td className="text-right font-mono">{n(x.rejected + x.held + x.damaged + x.quarantined)}</td><td>{lab(x.status)}</td>
          <td><button className={gbtn} onClick={() => setSel(x)}>{x.pending > 0 || x.pendingApproval > 0 ? "Inspect" : "View"}</button></td></tr>)}</tbody></table>}
      {d && d.pages > 1 && <div className="flex gap-2 mt-2 items-center"><button className={gbtn} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className={`text-xs ${muted}`}>Page {d.page} of {d.pages}</span><button className={gbtn} disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Next</button></div>}</div>
    {sel && <InspectionDetail orgId={orgId} me={me} x={sel} name={pname(sel.productId, sel)} onClose={() => setSel(null)} onChanged={() => { setSel(null); load(); }} />}
  </div>;
}
function InspectionDetail({ orgId, me, x, name, onClose, onChanged }) {
  const [v, setV] = useState({ accept: "", reject: "", hold: "", damaged: "", quarantine: "", reasonCode: "OK", notes: "", sampleSize: x.sampleRequired || "", evidence: [] }); const [chk, setChk] = useState(() => Object.fromEntries((x.policy?.checklist || []).map((i) => [i, null])));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [declineWhy, setDeclineWhy] = useState(""); const idem = useRef(`ui-${x.id}-${Date.now()}`);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const can = me.enabled && (me.role === "manager" || (me.role === "inspector" && x.policy?.inspectorRole !== "manager"));
  const decide = async () => { setBusy(true); setErr(""); try {
    await api(`quality/inspections/${x.id}/decide`, { orgId, method: "POST", body: { ...Object.fromEntries(["accept", "reject", "hold", "damaged", "quarantine"].filter((k) => v[k] !== "").map((k) => [k, Number(v[k])])), reasonCode: v.reasonCode, notes: v.notes, sampleSize: v.sampleSize === "" ? null : Number(v.sampleSize), checklist: Object.entries(chk).filter(([, p]) => p !== null).map(([item, pass]) => ({ item, pass })), evidenceDocumentIds: v.evidence.map((d) => d.id), idempotencyKey: idem.current } });
    onChanged(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const approve = async (decisionId, action) => { setBusy(true); setErr(""); try { await api(`quality/inspections/${x.id}/${action}`, { orgId, method: "POST", body: { decisionId, reason: declineWhy } }); onChanged(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return <Modal title={`${x.number} · ${name}`} onClose={onClose}>
    <div className="space-y-3 text-xs text-[var(--inaya-text-primary)]">
      <p className={muted}>{lab(x.source)} at {x.warehouse} · received {n(x.quantity)} by {x.receivedBy} on {String(x.receivedAt).slice(0, 16).replace("T", " ")}{x.supplier ? ` · supplier ${x.supplier}` : ""}{x.blocking ? " · not sellable until released" : " · received usable (non-blocking policy)"}{x.policy ? ` · policy ${x.policy.name} (${x.policy.mode.toLowerCase()}${x.sampleRequired ? `, sample ${x.sampleRequired}` : ""})` : ""}</p>
      {x.lots?.length ? <p className={muted}>Batches: {x.lots.map((l) => `${l.lotNumber}${l.expiryDate ? ` (exp ${l.expiryDate})` : ""} × ${n(l.quantity)}`).join(", ")}</p> : null}
      <p>Waiting for a decision: <b>{n(x.pending)}</b>{x.pendingApproval ? <> · awaiting second approval: <b>{n(x.pendingApproval)}</b></> : null}</p>
      {x.pending > 0 && can && <fieldset className="space-y-2"><legend className="font-bold">Decision (any mix; a passed sample never releases the rest automatically)</legend>
        <div className="grid grid-cols-5 gap-2">{[["accept", "Accept"], ["reject", "Reject"], ["hold", "Hold"], ["damaged", "Damaged"], ["quarantine", "Quarantine"]].map(([k, l]) => <label key={k} className="space-y-1"><span className={muted}>{l}</span><input className={f} inputMode="decimal" value={v[k]} onChange={set(k)} /></label>)}</div>
        <div className="grid grid-cols-2 gap-2"><label className="space-y-1"><span className={muted}>Reason / defect code</span><select className={f} value={v.reasonCode} onChange={set("reasonCode")}>{(me.reasonCodes || ["OK"]).map((c) => <option key={c} value={c}>{lab(c)}</option>)}</select></label>
          <label className="space-y-1"><span className={muted}>Units sampled</span><input className={f} inputMode="numeric" value={v.sampleSize} onChange={set("sampleSize")} /></label></div>
        {Object.keys(chk).length > 0 && <div className="space-y-1"><span className={muted}>Checklist</span>{Object.keys(chk).map((i) => <div key={i} className="flex items-center gap-2"><span className="flex-1">{i}</span>{[[true, "Pass"], [false, "Fail"]].map(([val, l]) => <label key={l} className="flex items-center gap-1"><input type="radio" name={`chk-${i}`} checked={chk[i] === val} onChange={() => setChk({ ...chk, [i]: val })} />{l}</label>)}</div>)}</div>}
        <label className="block space-y-1"><span className={muted}>Notes</span><textarea className={f} rows={2} value={v.notes} onChange={set("notes")} /></label>
        <div className="space-y-1"><span className={muted}>Evidence from Documents (photos or certificates)</span><PickField orgId={orgId} multiple value={v.evidence} onChange={(evidence) => setV({ ...v, evidence })} /></div>
        <button className={pbtn} disabled={busy} onClick={decide}>Record decision</button></fieldset>}
      {!can && x.pending > 0 && <p className={muted}>{me.enabled ? "This needs a quality inspector or manager." : "Quality control isn't switched on."}</p>}
      {(x.decisions || []).length > 0 && <div className="space-y-1"><p className="font-bold">History</p>{x.decisions.map((dd) => <div key={dd.id} className="border-t border-white/5 pt-1"><p>{String(dd.at).slice(0, 16).replace("T", " ")} · {dd.by} · {dd.reversal ? `reversed ${n(dd.quantity)} (${lab(dd.from)} → ${lab(dd.to)})` : ["accept", "reject", "hold", "damaged", "quarantine"].filter((k) => dd[k]).map((k) => `${k} ${n(dd[k])}`).join(", ")} {dd.reasonCode && dd.reasonCode !== "OK" ? `· ${lab(dd.reasonCode)}` : ""} · <span className={dd.status === "PENDING_APPROVAL" ? "text-amber-400" : muted}>{lab(dd.status)}</span>{dd.approvedBy ? ` by ${dd.approvedBy}` : ""}</p>{dd.notes && <p className={muted}>{dd.notes}</p>}
        {dd.status === "PENDING_APPROVAL" && me.role === "manager" && <div className="flex flex-wrap gap-2 mt-1"><button className={pbtn} disabled={busy} onClick={() => approve(dd.id, "approve")}>Approve release</button><input aria-label="Reason for declining" className={`${f} !w-48`} placeholder="Reason to decline" value={declineWhy} onChange={(e) => setDeclineWhy(e.target.value)} /><button className={gbtn} disabled={busy} onClick={() => approve(dd.id, "decline")}>Decline</button></div>}</div>)}</div>}
      <Msg err={err} />
    </div></Modal>;
}
function Holds({ orgId, me }) {
  const { warehouses, products, suppliers } = useLists(orgId); const [d, setD] = useState(null); const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const [busy, setBusy] = useState(false); const [risk, setRisk] = useState(null);
  const [v, setV] = useState({ productId: "", warehouseId: "", quantity: "", fromStatus: "AVAILABLE", toStatus: "QUALITY_HOLD", reason: "", lotNumber: "", method: "WRITE_OFF", supplierId: "" }); const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const load = useCallback(() => { api("quality/reports/holds", { orgId }).then(setD).catch((e) => setErr(e.message)); api("quality/at-risk", { orgId }).then(setRisk).catch(() => {}); }, [orgId]);
  useEffect(() => { load(); }, [load]);
  const run = async (path, body, msg) => { setBusy(true); setErr(""); setOk(""); try { const r = await api(path, { orgId, method: "POST", body }); setOk(`${msg}${r.atRisk > 0 ? ` ${n(r.atRisk)} reserved unit(s) are now at risk: see the orders below.` : ""}`); load(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const isMgr = me.enabled && me.role === "manager";
  return <div className="space-y-3">
    {(risk?.atRisk || []).length > 0 && <div className={`${box} border-red-500/30`} role="status"><p className="text-xs font-bold text-red-400">Orders at risk</p>{risk.atRisk.map((r) => <p key={`${r.productId}${r.warehouseId}`} className="text-xs text-[var(--inaya-text-primary)]">{products.find((p) => p.id === r.productId)?.name || r.productId} at {warehouses.find((w) => w.id === r.warehouseId)?.name || r.warehouseId}: {n(r.reserved)} reserved, {n(r.usable)} usable (short {n(r.shortBy)}) · {r.orders.map((o) => o.orderNumber).join(", ") || "transfers / jobs"}</p>)}<p className={`text-[11px] ${muted}`}>Nothing is cancelled automatically. Release the hold, transfer stock in, or change the orders.</p></div>}
    <div className={`${box} overflow-x-auto`}>{!d ? <p className={`${muted} text-sm`}>Loading…</p> : !d.rows?.length ? <p className={`${muted} text-sm`}>No stock is on hold.</p> :
      <table className="w-full text-xs"><caption className="sr-only">Stock on hold by age</caption><thead><tr className={`text-left ${muted}`}><th scope="col">Product</th><th scope="col">Location</th><th scope="col">Status</th><th scope="col" className="text-right">Quantity</th><th scope="col" className="text-right">Days</th></tr></thead>
        <tbody>{d.rows.map((r) => <tr key={`${r.productId}${r.warehouseId}${r.status}`} className="border-t border-white/5 text-[var(--inaya-text-primary)]"><td className="py-1.5">{r.name} <span className={muted}>{r.sku}</span></td><td>{r.warehouse}</td><td>{lab(r.status)}</td><td className="text-right font-mono">{n(r.quantity)}</td><td className="text-right font-mono">{r.ageDays ?? "–"}</td></tr>)}</tbody></table>}</div>
    {isMgr && <div className={`${box} space-y-2`}><p className="text-xs font-bold text-[var(--inaya-text-primary)]">Place, release or reclassify a hold</p>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <select aria-label="Product" className={f} value={v.productId} onChange={set("productId")}><option value="">Product…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select aria-label="Location" className={f} value={v.warehouseId} onChange={set("warehouseId")}><option value="">Location…</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        <input aria-label="Quantity" className={f} placeholder="Quantity" inputMode="decimal" value={v.quantity} onChange={set("quantity")} />
        <select aria-label="From status" className={f} value={v.fromStatus} onChange={set("fromStatus")}><option value="AVAILABLE">Usable</option>{QS.map((s) => <option key={s} value={s}>{lab(s)}</option>)}</select>
        <select aria-label="To status" className={f} value={v.toStatus} onChange={set("toStatus")}><option value="AVAILABLE">Usable (release)</option>{QS.filter((s) => s !== "EXPIRED" && s !== "INSPECTION" && s !== "RETURN_INSPECTION").map((s) => <option key={s} value={s}>{lab(s)}</option>)}</select>
        <input aria-label="Batch (optional)" className={f} placeholder="Batch (optional)" value={v.lotNumber} onChange={set("lotNumber")} /></div>
      <input aria-label="Reason" className={f} placeholder="Reason (required)" value={v.reason} onChange={set("reason")} />
      <div className="flex flex-wrap gap-2"><button className={pbtn} disabled={busy} onClick={() => run("quality/status", { productId: v.productId, warehouseId: v.warehouseId, quantity: Number(v.quantity), fromStatus: v.fromStatus, toStatus: v.toStatus, reason: v.reason, lotNumber: v.lotNumber || null }, "Status changed.")}>Change status</button>
        <select aria-label="Disposal method" className={`${f} !w-auto`} value={v.method} onChange={set("method")}><option value="WRITE_OFF">Write off</option><option value="SUPPLIER_RETURN">Return to supplier</option></select>
        {v.method === "SUPPLIER_RETURN" && <select aria-label="Supplier" className={`${f} !w-auto`} value={v.supplierId} onChange={set("supplierId")}><option value="">Supplier…</option>{suppliers.map((s) => <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>)}</select>}
        <button className={gbtn} disabled={busy || v.fromStatus === "AVAILABLE"} onClick={() => run("quality/dispose", { productId: v.productId, warehouseId: v.warehouseId, quantity: Number(v.quantity), fromStatus: v.fromStatus, method: v.method, supplierId: v.supplierId, reason: v.reason, lotNumber: v.lotNumber || null }, v.method === "WRITE_OFF" ? "Written off." : "Supplier return drafted: send it from Supplier catalogue → Returns.")}>Dispose of held stock</button></div>
      <p className={`text-[11px] ${muted}`}>Disposal is never automatic. Every change is recorded with your name and reason and can be reversed from Reports → Quality history.</p></div>}
    <Msg ok={ok} err={err} />
  </div>;
}
function QualityReports({ orgId }) {
  const { warehouses, suppliers } = useLists(orgId); const [type, setType] = useState("summary"); const [fl, setFl] = useState({ warehouseId: "", supplierId: "", status: "", from: "", to: "" }); const [page, setPage] = useState(1); const [d, setD] = useState(null); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const load = useCallback(() => { setD(null); setErr(""); const q = Object.entries({ ...fl, page }).filter(([, x]) => x).map(([k, x]) => `${k}=${encodeURIComponent(x)}`).join("&"); api(`quality/reports/${type}${q ? `?${q}` : ""}`, { orgId }).then(setD).catch((e) => setErr(e.message)); }, [orgId, type, fl, page]);
  useEffect(() => { load(); }, [load]);
  const reverse = async (id) => { const reason = window.prompt("Why are you reversing this decision?"); if (!reason) return; try { await api(`quality/movements/${id}/reverse`, { orgId, method: "POST", body: { reason } }); setOk("Reversed with a compensating movement."); load(); } catch (e) { setErr(e.message); } };
  const rows = d?.rows || []; const cols = rows.length ? Object.keys(rows[0]).filter((k) => !["productId", "warehouseId", "supplierId", "holds", "decisions", "lots", "policy", "orderId", "id", "inspectionId", "reversesMovementId", "idempotencyKey", "approvalRef", "short", "override", "transferId", "poId"].includes(k)) : [];
  const cell = (v) => v === null || v === undefined ? "–" : typeof v === "number" ? n(v) : typeof v === "boolean" ? (v ? "yes" : "") : typeof v === "object" ? JSON.stringify(v) : String(v);
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2"><select aria-label="Report" className={`${f} !w-auto`} value={type} onChange={(e) => { setPage(1); setType(e.target.value); }}>{REPORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <select aria-label="Location" className={`${f} !w-auto`} value={fl.warehouseId} onChange={(e) => setFl({ ...fl, warehouseId: e.target.value })}><option value="">All my locations</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      {["suppliers", "inspections"].includes(type) && <select aria-label="Supplier" className={`${f} !w-auto`} value={fl.supplierId} onChange={(e) => setFl({ ...fl, supplierId: e.target.value })}><option value="">All suppliers</option>{suppliers.map((s) => <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>)}</select>}
      {type === "summary" && <select aria-label="Status" className={`${f} !w-auto`} value={fl.status} onChange={(e) => setFl({ ...fl, status: e.target.value })}><option value="">Any status</option><option value="RESTRICTED">Any restricted</option><option value="AT_RISK">At risk</option>{QS.map((s) => <option key={s} value={s}>{lab(s)}</option>)}</select>}
      {["inspections", "suppliers", "history"].includes(type) && <><input aria-label="From date" type="date" className={`${f} !w-auto`} value={fl.from} onChange={(e) => setFl({ ...fl, from: e.target.value })} /><input aria-label="To date" type="date" className={`${f} !w-auto`} value={fl.to} onChange={(e) => setFl({ ...fl, to: e.target.value })} /></>}</div>
    {d?.note && <p className={`text-[11px] ${muted}`}>{d.note}</p>}
    {d?.workload && <p className="text-xs text-[var(--inaya-text-primary)]">Open inspections {d.workload.open} · units waiting {n(d.workload.unitsPending)} · awaiting approval {n(d.workload.unitsAwaitingApproval)} · value waiting {n(d.workload.valuePending)}</p>}
    <Msg ok={ok} err={err} />
    <div className={`${box} overflow-x-auto`}>{!d ? <p className={`${muted} text-sm`}>{err ? "" : "Loading…"}</p> : !rows.length ? <p className={`${muted} text-sm`}>Nothing to show for these filters.</p> :
      <table className="w-full text-xs"><caption className="sr-only">{REPORTS.find(([k]) => k === type)?.[1]}</caption><thead><tr className={`text-left ${muted}`}>{cols.map((c) => <th scope="col" key={c} className="py-1 pr-2">{c.replace(/([A-Z])/g, " $1").toLowerCase()}</th>)}{type === "history" && <th scope="col"></th>}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-white/5 text-[var(--inaya-text-primary)]">{cols.map((c) => <td key={c} className="py-1 pr-2">{cell(r[c])}</td>)}{type === "history" && <td>{r.type === "STATUS_CHANGE" && !r.reversed && !r.reversesMovementId && <button className={gbtn} onClick={() => reverse(r.id)}>Reverse</button>}</td>}</tr>)}</tbody></table>}
      {d?.pages > 1 && <div className="flex gap-2 mt-2 items-center"><button className={gbtn} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className={`text-xs ${muted}`}>Page {d.page} of {d.pages}</span><button className={gbtn} disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Next</button></div>}</div>
  </div>;
}
function QualitySetup({ orgId }) {
  const { products, suppliers } = useLists(orgId); const [pol, setPol] = useState(null); const [st, setSt] = useState(null); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const blank = { name: "", scope: "ALL", productId: "", supplierId: "", category: "", blocking: true, mode: "FULL", samplePercent: "", checklist: "", inspectorRole: "inspector", secondApproval: "NEVER", secondApprovalAboveValue: "", appliesTo: ["PURCHASE"] };
  const [v, setV] = useState(blank); const [editing, setEditing] = useState(null);
  const load = useCallback(() => { api("quality/policies", { orgId }).then((d) => setPol(d.policies)).catch((e) => setErr(e.message)); api("quality/settings", { orgId }).then((d) => setSt(d.settings)).catch(() => {}); }, [orgId]);
  useEffect(() => { load(); }, [load]);
  const save = async () => { setErr(""); setOk(""); try { const body = { ...v, samplePercent: v.samplePercent === "" ? null : Number(v.samplePercent), secondApprovalAboveValue: v.secondApprovalAboveValue === "" ? null : Number(v.secondApprovalAboveValue), checklist: v.checklist.split("\n").map((x) => x.trim()).filter(Boolean) };
    await api(editing ? `quality/policies/${editing}` : "quality/policies", { orgId, method: editing ? "PUT" : "POST", body }); setOk("Policy saved."); setV(blank); setEditing(null); load(); } catch (e) { setErr(e.message); } };
  const saveSettings = async () => { setErr(""); setOk(""); try { await api("quality/settings", { orgId, method: "PUT", body: st }); setOk("Settings saved."); } catch (e) { setErr(e.message); } };
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return <div className="space-y-3">
    <div className={`${box} space-y-2`}><p className="text-xs font-bold text-[var(--inaya-text-primary)]">Inspection policies</p><p className={`text-[11px] ${muted}`}>The most specific policy applies: product, then supplier, then category, then all products. Stock under a blocking policy is not sellable until released.</p>
      {(pol || []).map((p) => <div key={p.id} className="flex flex-wrap items-center gap-2 text-xs text-[var(--inaya-text-primary)] border-t border-white/5 pt-1"><span className="flex-1">{p.name} · {lab(p.scope)} · {p.mode.toLowerCase()}{p.samplePercent ? ` ${p.samplePercent}%` : ""} · {p.blocking ? "blocking" : "non-blocking"} · second approval {lab(p.secondApproval)} · {p.appliesTo.map(lab).join(", ")}</span>
        <button className={gbtn} onClick={() => { setEditing(p.id); setV({ ...blank, ...p, productId: p.productId || "", supplierId: p.supplierId || "", category: p.category || "", samplePercent: p.samplePercent ?? "", secondApprovalAboveValue: p.secondApprovalAboveValue ?? "", checklist: (p.checklist || []).join("\n") }); }}>Edit</button>
        <button className={gbtn} onClick={() => api(`quality/policies/${p.id}/deactivate`, { orgId, method: "POST", body: {} }).then(load).catch((e) => setErr(e.message))}>Remove</button></div>)}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2">
        <input aria-label="Policy name" className={f} placeholder="Policy name" value={v.name} onChange={set("name")} />
        <select aria-label="Applies to" className={f} value={v.scope} onChange={set("scope")}><option value="ALL">All products</option><option value="CATEGORY">A category</option><option value="SUPPLIER">A supplier</option><option value="PRODUCT">A product</option></select>
        {v.scope === "PRODUCT" && <select aria-label="Product" className={f} value={v.productId} onChange={set("productId")}><option value="">Product…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        {v.scope === "SUPPLIER" && <select aria-label="Supplier" className={f} value={v.supplierId} onChange={set("supplierId")}><option value="">Supplier…</option>{suppliers.map((s) => <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>)}</select>}
        {v.scope === "CATEGORY" && <input aria-label="Category" className={f} placeholder="Category" value={v.category} onChange={set("category")} />}
        <select aria-label="Inspection mode" className={f} value={v.mode} onChange={set("mode")}><option value="FULL">Inspect every unit</option><option value="SAMPLE">Sample</option></select>
        {v.mode === "SAMPLE" && <input aria-label="Sample percent" className={f} placeholder="Sample %" inputMode="decimal" value={v.samplePercent} onChange={set("samplePercent")} />}
        <select aria-label="Who inspects" className={f} value={v.inspectorRole} onChange={set("inspectorRole")}><option value="inspector">Inspector or manager</option><option value="manager">Quality manager only</option></select>
        <select aria-label="Second approval" className={f} value={v.secondApproval} onChange={set("secondApproval")}><option value="NEVER">No second approval</option><option value="ALWAYS">Second approval always</option><option value="ABOVE_VALUE">Second approval above a value</option></select>
        {v.secondApproval === "ABOVE_VALUE" && <input aria-label="Value threshold" className={f} placeholder="Stock value" inputMode="decimal" value={v.secondApprovalAboveValue} onChange={set("secondApprovalAboveValue")} />}
        <label className="flex items-center gap-1 text-xs text-[var(--inaya-text-primary)]"><input type="checkbox" checked={v.blocking} onChange={set("blocking")} />Blocking (not sellable until released)</label>
        <fieldset className="flex flex-wrap gap-2 text-xs text-[var(--inaya-text-primary)]"><legend className="sr-only">Receipts covered</legend>{["PURCHASE", "RETURN", "TRANSFER"].map((k) => <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={v.appliesTo.includes(k)} onChange={(e) => setV({ ...v, appliesTo: e.target.checked ? [...v.appliesTo, k] : v.appliesTo.filter((x) => x !== k) })} />{lab(k)}</label>)}</fieldset></div>
      <label className="block space-y-1"><span className={`text-xs ${muted}`}>Checklist (one item per line)</span><textarea className={f} rows={3} value={v.checklist} onChange={set("checklist")} /></label>
      <div className="flex gap-2"><button className={pbtn} onClick={save}>{editing ? "Save policy" : "Add policy"}</button>{editing && <button className={gbtn} onClick={() => { setEditing(null); setV(blank); }}>Cancel</button>}</div></div>
    {st && <div className={`${box} space-y-2`}><p className="text-xs font-bold text-[var(--inaya-text-primary)]">Settings and alerts</p>
      {[["returnsRequireInspection", "Customer returns go to inspection instead of straight back on the shelf"], ["inspectTransfers", "Inspect stock arriving by transfer"]].map(([k, l]) => <label key={k} className="flex items-center gap-2 text-xs text-[var(--inaya-text-primary)]"><input type="checkbox" checked={!!st[k]} onChange={(e) => setSt({ ...st, [k]: e.target.checked })} />{l}</label>)}
      <div className="grid grid-cols-2 gap-2">{[["inspectionAlertHours", "Alert when an inspection waits longer than (hours)"], ["highValueHoldThreshold", "Alert when stock on hold is worth at least"], ["supplierRejectAlertPercent", "Alert when a supplier's rejection rate reaches (%)"], ["reservationAlertDays", "Alert when an order holds stock longer than (days)"]].map(([k, l]) => <label key={k} className="space-y-1"><span className={`text-[11px] ${muted}`}>{l}</span><input className={f} inputMode="decimal" value={st[k]} onChange={(e) => setSt({ ...st, [k]: e.target.value })} /></label>)}</div>
      <button className={pbtn} onClick={saveSettings}>Save settings</button></div>}
    <Msg ok={ok} err={err} />
  </div>;
}
function Reconcile({ orgId }) {
  const [d, setD] = useState(null); const [err, setErr] = useState("");
  const run = () => { setErr(""); setD(null); api("quality/reconcile", { orgId }).then(setD).catch((e) => setErr(e.message)); };
  const list = (title, arr) => <div><p className="text-xs font-bold text-[var(--inaya-text-primary)]">{title}: {arr?.length ? arr.length : "none"}</p>{(arr || []).slice(0, 50).map((x, i) => <p key={i} className={`text-[11px] ${muted} font-mono`}>{JSON.stringify(x)}</p>)}</div>;
  return <div className={`${box} space-y-2`}><p className={`text-[11px] ${muted}`}>Read-only check: ledger against balances, quality holds against the ledger, inspections against their stock movements, and what Inaya would send to each connected channel against what was last sent.</p>
    <button className={pbtn} onClick={run}>Run reconciliation</button><Msg err={err} />
    {d && <>{list("Balance differences", d.mismatches)}{list("Batch differences", d.lotIssues)}{list("Reservation differences", d.reservationIssues)}{list("Hold differences", d.holdIssues)}{list("Inspection differences", d.inspectionIssues)}{list("Channel differences", d.channelIssues)}<p className={`text-[11px] ${muted}`}>{d.repairNote}</p></>}</div>;
}

// ================================================================ Transfers
const TR_TONE = { REQUESTED: "text-amber-400", APPROVED: "text-[#00f2fe]", DISPATCHED: "text-[#00f2fe]", PARTIALLY_RECEIVED: "text-amber-400", RECEIVED: "text-emerald-400", RECEIVED_WITH_DISCREPANCY: "text-amber-400", CANCELLED: muted, REVERSED: muted };
export function TransfersTab({ orgId }) {
  const lists = useLists(orgId); const [rows, setRows] = useState(null); const [open, setOpen] = useState(null); const [create, setCreate] = useState(false); const [err, setErr] = useState("");
  const load = useCallback(() => api("transfers", { orgId }).then((d) => setRows(d.transfers)).catch((e) => setErr(e.message)), [orgId]);
  useEffect(() => { load(); }, [load]);
  // a link to one transfer (?record=) opens it once the list is there
  const linked = useNavRecord(); useEffect(() => { const t = linked && rows?.find((x) => x.id === linked); if (t) setOpen(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [linked, !!rows]);
  return <div className="space-y-3">
    <div className="flex"><button className={`${pbtn} ml-auto`} onClick={() => setCreate(true)}>+ Request transfer</button></div><Msg err={err} />
    <div className={`${box} space-y-2`}>{!rows ? <p className={`${muted} text-sm`}>Loading…</p> : !rows.length ? <p className={`${muted} text-sm`}>No transfers yet. A transfer is requested, approved (stock is held at the source), dispatched (in transit) and received.</p> :
      <Shown rows={rows}>{(t) => <button key={t.id} data-record={t.id} onClick={() => setOpen(t)} className="w-full text-left bg-black/20 border border-white/5 rounded-lg p-3 hover:bg-white/5 flex items-center gap-2"><span className="flex-1 text-sm text-[var(--inaya-text-primary)]">{t.number} · {t.from} → {t.to}<span className={`block text-[11px] ${muted}`}>{t.lines.length} product(s) · requested by {t.requestedBy}</span></span><span className={`text-[11px] font-bold uppercase ${TR_TONE[t.status] || ""}`}>{t.status.toLowerCase().replaceAll("_", " ")}</span></button>}</Shown>}</div>
    {create && <CreateTransfer orgId={orgId} {...lists} onClose={() => setCreate(false)} onDone={() => { setCreate(false); load(); }} />}
    {open && <TransferDetail orgId={orgId} t={open} onClose={() => setOpen(null)} onChanged={(t) => { setOpen(t); load(); }} />}
  </div>;
}
function CreateTransfer({ orgId, products, warehouses, onClose, onDone }) {
  const [x, setX] = useState({ fromWarehouseId: "", toWarehouseId: "", note: "", lines: [{ productId: "", quantity: "" }] }); const [err, setErr] = useState("");
  const stocked = products.filter((p) => !["SERVICE", "NON_STOCK", "KIT"].includes(p.productType));
  return <Modal title="Request a transfer" onClose={onClose}><div className="space-y-2">
    <div className="grid grid-cols-2 gap-2"><select aria-label="From" className={f} value={x.fromWarehouseId} onChange={(e) => setX({ ...x, fromWarehouseId: e.target.value })}><option value="">From…</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      <select aria-label="To" className={f} value={x.toWarehouseId} onChange={(e) => setX({ ...x, toWarehouseId: e.target.value })}><option value="">To…</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
    {x.lines.map((l, i) => <div key={i} className="grid grid-cols-[1fr_90px] gap-2"><select aria-label="Product" className={f} value={l.productId} onChange={(e) => setX({ ...x, lines: x.lines.map((y, k) => (k === i ? { ...y, productId: e.target.value } : y)) })}><option value="">Product…</option>{stocked.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}</select>
      <input aria-label="Quantity" type="number" min="0" className={f} value={l.quantity} onChange={(e) => setX({ ...x, lines: x.lines.map((y, k) => (k === i ? { ...y, quantity: e.target.value } : y)) })} placeholder="Qty" /></div>)}
    <button className={gbtn} onClick={() => setX({ ...x, lines: [...x.lines, { productId: "", quantity: "" }] })}>+ Add product</button>
    <input aria-label="Note" className={f} placeholder="Note (optional)" value={x.note} onChange={(e) => setX({ ...x, note: e.target.value })} /><Msg err={err} />
    <button className={`${pbtn} w-full`} onClick={async () => { try { await api("transfers", { orgId, method: "POST", body: { ...x, lines: x.lines.filter((l) => l.productId && Number(l.quantity) > 0).map((l) => ({ productId: l.productId, quantity: Number(l.quantity) })) } }); onDone(); } catch (e) { setErr(e.message); } }}>Request</button>
  </div></Modal>;
}
function TransferDetail({ orgId, t, onClose, onChanged }) {
  const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const [rx, setRx] = useState(() => t.lines.map((l) => ({ received: String(l.open || ""), short: "", damaged: "", reason: "" }))); const [busy, setBusy] = useState(false);
  useEffect(() => { setRx(t.lines.map((l) => ({ received: String(l.open || ""), short: "", damaged: "", reason: "" }))); }, [t]);
  const act = async (action, body = {}) => { setBusy(true); setErr(""); setOk(""); try { const d = await api(`transfers/${t.id}/${action}`, { orgId, method: "POST", body }); onChanged(d.transfer); setOk("Saved."); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return <Modal title={`${t.number} · ${t.from} → ${t.to}`} onClose={onClose}><div className="space-y-3 text-xs text-[var(--inaya-text-primary)]">
    <p className={muted}>Status: <b className={TR_TONE[t.status]}>{t.status.toLowerCase().replaceAll("_", " ")}</b> · requested by {t.requestedBy}{t.approvedBy ? ` · approved by ${t.approvedBy}` : ""}{t.note ? ` · ${t.note}` : ""}</p>
    {t.origin && <p className={muted}>Created by ERX ({t.origin.actionNumber || "action"}){t.origin.rule ? `, allowed by rule ${t.origin.rule}` : t.origin.authorizedBy ? `, approved by ${t.origin.authorizedBy}` : ""}.</p>}
    <table className="w-full"><thead><tr className={`text-left ${muted}`}><th>Product</th><th className="text-right">Asked</th><th className="text-right">Sent</th><th className="text-right">Received</th><th className="text-right">Short</th><th className="text-right">Damaged</th>{["DISPATCHED", "PARTIALLY_RECEIVED"].includes(t.status) && <th>Arrived now</th>}</tr></thead>
      <tbody>{t.lines.map((l, i) => <tr key={i} className="border-t border-white/5"><td className="py-1">{l.name}</td><td className="text-right">{n(l.quantity)}</td><td className="text-right">{n(l.dispatchedQty)}</td><td className="text-right">{n(l.receivedQty)}</td><td className="text-right">{n(l.shortQty)}</td><td className="text-right">{n(l.damagedQty)}</td>
        {["DISPATCHED", "PARTIALLY_RECEIVED"].includes(t.status) && <td>{l.open > 0 ? <div className="grid grid-cols-3 gap-1 min-w-[180px]">
          <input aria-label={`Received ${l.name}`} className={f} type="number" min="0" value={rx[i]?.received || ""} onChange={(e) => setRx(rx.map((y, k) => (k === i ? { ...y, received: e.target.value } : y)))} placeholder="ok" />
          <input aria-label={`Short ${l.name}`} className={f} type="number" min="0" value={rx[i]?.short || ""} onChange={(e) => setRx(rx.map((y, k) => (k === i ? { ...y, short: e.target.value } : y)))} placeholder="short" />
          <input aria-label={`Damaged ${l.name}`} className={f} type="number" min="0" value={rx[i]?.damaged || ""} onChange={(e) => setRx(rx.map((y, k) => (k === i ? { ...y, damaged: e.target.value } : y)))} placeholder="damaged" />
          {(Number(rx[i]?.short) > 0 || Number(rx[i]?.damaged) > 0) && <input aria-label={`Reason ${l.name}`} className={`${f} col-span-3`} value={rx[i]?.reason || ""} onChange={(e) => setRx(rx.map((y, k) => (k === i ? { ...y, reason: e.target.value } : y)))} placeholder="What happened?" />}</div> : <span className={muted}>done</span>}</td>}</tr>)}</tbody></table>
    {t.lines.some((l) => l.discrepancies.length) && <div className={muted}>{t.lines.flatMap((l) => l.discrepancies.map((d, k) => <p key={`${l.productId}${k}`}>{l.name}: {d.short ? `${d.short} short` : ""}{d.short && d.damaged ? ", " : ""}{d.damaged ? `${d.damaged} damaged` : ""} · {d.reason} · {d.by}</p>))}</div>}
    <Msg ok={ok} err={err} />
    <div className="flex flex-wrap gap-2">
      {t.status === "REQUESTED" && <button className={pbtn} disabled={busy} onClick={() => act("approve")}>Approve (hold stock)</button>}
      {t.status === "APPROVED" && <button className={pbtn} disabled={busy} onClick={() => act("dispatch")}>Dispatch everything</button>}
      {["DISPATCHED", "PARTIALLY_RECEIVED"].includes(t.status) && <button className={pbtn} disabled={busy} onClick={() => act("receive", { lines: rx.map((r, i) => ({ lineIndex: i, received: Number(r.received) || 0, short: Number(r.short) || 0, damaged: Number(r.damaged) || 0, reason: r.reason })).filter((r) => r.received + r.short + r.damaged > 0) })}>Record what arrived</button>}
      {["REQUESTED", "APPROVED"].includes(t.status) && <button className={gbtn} disabled={busy} onClick={() => { const reason = window.prompt("Why cancel?") ?? ""; act("cancel", { reason }); }}>Cancel</button>}
      {t.status === "DISPATCHED" && <button className={gbtn} disabled={busy} onClick={() => { const reason = window.prompt("Why reverse (stock goes back to the source)?"); if (reason) act("reverse", { reason }); }}>Reverse</button>}
    </div>
    {t.history?.length > 0 && <details className={muted}><summary className="cursor-pointer">History</summary>{t.history.map((h, i) => <p key={i}>{new Date(h.at).toLocaleString()} · {h.to.toLowerCase().replaceAll("_", " ")} · {h.by}</p>)}</details>}
  </div></Modal>;
}

// ================================================================ Stock counts
export function CountsTab({ orgId }) {
  const { warehouses, products } = useLists(orgId); const [rows, setRows] = useState(null); const [open, setOpen] = useState(null); const [create, setCreate] = useState(false); const [err, setErr] = useState("");
  const load = useCallback(() => api("counts", { orgId }).then((d) => setRows(d.counts)).catch((e) => setErr(e.message)), [orgId]);
  useEffect(() => { load(); }, [load]);
  const categories = [...new Set(products.map((p) => p.category).filter(Boolean))];
  return <div className="space-y-3">
    <div className="flex"><button className={`${pbtn} ml-auto`} onClick={() => setCreate(true)}>+ Start a count</button></div><Msg err={err} />
    <div className={`${box} space-y-2`}>{!rows ? <p className={`${muted} text-sm`}>Loading…</p> : !rows.length ? <p className={`${muted} text-sm`}>No counts yet. Counts are saved as you go, so an interrupted count carries on where it stopped.</p> :
      <Shown rows={rows}>{(x) => <button key={x.id} onClick={() => setOpen(x.id)} className="w-full text-left bg-black/20 border border-white/5 rounded-lg p-3 hover:bg-white/5 flex items-center gap-2"><span className="flex-1 text-sm text-[var(--inaya-text-primary)]">{x.number} · {x.warehouse} · {x.scope.toLowerCase()}{x.blind ? " · blind" : ""}<span className={`block text-[11px] ${muted}`}>{x.progress.counted}/{x.progress.total} counted · {x.startedBy}</span></span><span className="text-[11px] font-bold uppercase text-[#00f2fe]">{x.status.toLowerCase().replaceAll("_", " ")}</span></button>}</Shown>}</div>
    {create && <CreateCount orgId={orgId} warehouses={warehouses} categories={categories} onClose={() => setCreate(false)} onDone={(c) => { setCreate(false); load(); setOpen(c.id); }} />}
    {open && <CountDetail orgId={orgId} countId={open} onClose={() => { setOpen(null); load(); }} />}
  </div>;
}
function CreateCount({ orgId, warehouses, categories, onClose, onDone }) {
  const [x, setX] = useState({ warehouseId: "", scope: "FULL", category: "", blind: false }); const [err, setErr] = useState("");
  return <Modal title="Start a stock count" onClose={onClose}><div className="space-y-2">
    <select aria-label="Location" className={f} value={x.warehouseId} onChange={(e) => setX({ ...x, warehouseId: e.target.value })}><option value="">Location…</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
    <div className="flex gap-2">{[["FULL", "Full stocktake"], ["CYCLE", "Cycle count (one category)"]].map(([k, l]) => <button key={k} className={x.scope === k ? pbtn : gbtn} onClick={() => setX({ ...x, scope: k })}>{l}</button>)}</div>
    {x.scope === "CYCLE" && <select aria-label="Category" className={f} value={x.category} onChange={(e) => setX({ ...x, category: e.target.value })}><option value="">Category…</option>{categories.map((c) => <option key={c}>{c}</option>)}</select>}
    <label className={`text-xs ${muted} flex items-center gap-2`}><input type="checkbox" checked={x.blind} onChange={(e) => setX({ ...x, blind: e.target.checked })} /> Blind count (counters don't see the expected quantity)</label><Msg err={err} />
    <button className={`${pbtn} w-full`} onClick={async () => { try { const d = await api("counts", { orgId, method: "POST", body: x }); onDone(d.count); } catch (e) { setErr(e.message); } }}>Start</button>
  </div></Modal>;
}
function CountDetail({ orgId, countId, onClose }) {
  const [x, setX] = useState(null); const [code, setCode] = useState(""); const [qty, setQty] = useState("1"); const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const inRef = useRef(null);
  const load = useCallback(() => api(`counts/${countId}`, { orgId }).then((d) => setX(d.count)).catch((e) => setErr(e.message)), [orgId, countId]);
  useEffect(() => { load(); }, [load]);
  const scan = async () => { if (!code.trim()) return; setErr(""); setOk(""); try { const d = await api(`counts/${countId}/scan`, { orgId, method: "POST", body: { scanId: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, barcode: code.trim(), quantity: Number(qty) || 1 } }); setOk(d.duplicate ? "Already counted (repeat scan ignored)." : `${d.line.name}: ${d.line.counted}`); setCode(""); setQty("1"); load(); } catch (e) { setErr(e.message); } inRef.current?.focus(); };
  const act = async (a, body = {}) => { setErr(""); setOk(""); try { const d = await api(`counts/${countId}/${a}`, { orgId, method: "POST", body }); setX(d.count); setOk("Saved."); } catch (e) { if (e.code === "UNCOUNTED" && window.confirm(`${e.message}\n\nSubmit and treat the uncounted products as zero?`)) act(a, { uncountedAsZero: true }); else setErr(e.message); } };
  if (!x) return <Modal title="Stock count" onClose={onClose}><Msg err={err} /><p className={muted}>Loading…</p></Modal>;
  const counting = x.status === "IN_PROGRESS";
  return <Modal title={`${x.number} · ${x.warehouse}`} onClose={onClose}><div className="space-y-3 text-xs text-[var(--inaya-text-primary)]">
    <p className={muted}>{x.scope.toLowerCase()} count{x.blind ? " · blind" : ""} · {x.status.toLowerCase().replaceAll("_", " ")} · {x.progress.counted}/{x.progress.total} counted</p>
    {counting && <div className="grid grid-cols-[1fr_70px_auto] gap-2"><input ref={inRef} autoFocus aria-label="Scan barcode or SKU" className={f} placeholder="Scan a barcode or type a SKU, then Enter" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && scan()} />
      <input aria-label="Quantity per scan" className={f} type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} /><button className={pbtn} onClick={scan}>Add</button></div>}
    <Msg ok={ok} err={err} />
    <div className="max-h-[45vh] overflow-auto"><table className="w-full"><thead><tr className={`text-left ${muted}`}><th>Product</th>{!x.blind || !counting ? <th className="text-right">Expected</th> : null}<th className="text-right">Counted</th>{!counting && <><th className="text-right">Variance</th><th className="text-right">Value</th></>}</tr></thead>
      <tbody>{x.lines.map((l) => <tr key={l.productId} className="border-t border-white/5"><td className="py-1">{l.name} <span className={muted}>{l.sku}</span></td>{l.expected !== undefined && <td className="text-right font-mono">{n(l.expected)}</td>}
        <td className="text-right">{counting ? <input key={`${l.productId}:${l.counted}`} aria-label={`Counted ${l.name}`} className={`${f} !w-20 text-right`} type="number" min="0" defaultValue={l.counted ?? ""} onBlur={async (e) => { if (e.target.value === "" || Number(e.target.value) === l.counted) return; try { await api(`counts/${countId}/set`, { orgId, method: "POST", body: { productId: l.productId, counted: Number(e.target.value) } }); load(); } catch (er) { setErr(er.message); } }} /> : n(l.counted)}</td>
        {!counting && <><td className={`text-right font-mono ${l.variance < 0 ? "text-red-400" : l.variance > 0 ? "text-amber-400" : ""}`}>{n(l.variance)}</td><td className="text-right font-mono">{n(l.varianceValue)}</td></>}</tr>)}</tbody></table></div>
    {!counting && <p className={muted}>Net variance value: <b>{n(x.lines.reduce((s, l) => s + (l.varianceValue || 0), 0))}</b> (at average cost). Expected allows for sales and receipts made while the count ran.</p>}
    <div className="flex flex-wrap gap-2">
      <a className={gbtn} href={`/api/orgs/stock/counts/${countId}/export?orgId=${orgId}`} download>Export sheet (CSV)</a>
      {counting && <label className={`${gbtn} cursor-pointer`}>Import sheet<input type="file" accept=".csv,text/csv" className="hidden" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { const d = await api(`counts/${countId}/import`, { orgId, method: "POST", body: { csv: await file.text() } }); setOk(`${d.applied} line(s) imported${d.problems.length ? `; ${d.problems.length} problem(s): ${d.problems.slice(0, 3).join("; ")}` : ""}.`); load(); } catch (er) { setErr(er.message); } e.target.value = ""; }} /></label>}
      {counting && <button className={pbtn} onClick={() => act("submit")}>Submit for review</button>}
      {x.status === "SUBMITTED" && <><button className={pbtn} onClick={() => { const reason = window.prompt("Reason for the adjustment (shown in the stock history)", "Stock count"); if (reason) act("approve", { reason }); }}>Approve adjustments</button><button className={gbtn} onClick={() => act("reject", { reason: window.prompt("What needs recounting?") ?? "" })}>Send back for recount</button></>}
      {["IN_PROGRESS", "SUBMITTED"].includes(x.status) && <button className={gbtn} onClick={() => window.confirm("Cancel this count? Nothing is adjusted.") && act("cancel")}>Cancel count</button>}
    </div>
  </div></Modal>;
}

// ================================================================ Replenishment
const FLAG_TONE = { STOCKOUT_RISK: "text-red-400", DEAD_STOCK: "text-amber-400", OVERSTOCK: "text-amber-400", SLOW_MOVING: "text-amber-400", ABOVE_MAX: "text-amber-400", MARGIN_EROSION: "text-red-400", LEAD_TIME_VARIANCE: "text-amber-400", BACKORDERS: "text-amber-400", TOO_NEW: "text-[var(--inaya-text-muted)]" };
export function ReplenishTab({ orgId }) {
  const { warehouses } = useLists(orgId); const [wh, setWh] = useState(""); const [win, setWin] = useState(90); const [d, setD] = useState(null); const [acc, setAcc] = useState(null); const [val, setVal] = useState(null); const [only, setOnly] = useState(true); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const load = useCallback(() => { setD(null); api(`replenishment?windowDays=${win}${wh ? `&warehouseId=${wh}` : ""}`, { orgId }).then(setD).catch((e) => setErr(e.message)); api("replenishment/accuracy", { orgId }).then(setAcc).catch(() => {}); api("valuation", { orgId }).then(setVal).catch(() => {}); }, [orgId, win, wh]);
  useEffect(() => { load(); }, [load]);
  const rows = (d?.rows || []).filter((r) => !only || r.suggestedQty > 0 || r.flags.length);
  const request = async (r, qty) => { setErr(""); setOk(""); try { const x = await api("replenishment/request", { orgId, method: "POST", body: { productId: r.productId, warehouseId: r.warehouseId, quantity: qty, supplierId: r.supplier?.id, unitPrice: r.supplier?.price, explanation: r.explanation } }); setOk(x.created ? `Draft purchase request created for ${r.name}. Review it in Purchasing.` : `${r.name} already has an open purchase request.`); } catch (e) { setErr(e.message); } };
  const override = async (r) => { const v = window.prompt(`Order how many ${r.name}? (suggested ${r.suggestedQty})`, String(r.suggestedQty)); if (v === null) return; const reason = window.prompt("Reason for changing the suggestion"); if (!reason) return; try { await api("replenishment/override", { orgId, method: "POST", body: { productId: r.productId, warehouseId: r.warehouseId, quantity: Number(v), suggested: r.suggestedQty, reason } }); load(); } catch (e) { setErr(e.message); } };
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2 items-center"><select aria-label="Location" className={`${f} !w-auto`} value={wh} onChange={(e) => setWh(e.target.value)}><option value="">All locations</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      <select aria-label="Data window" className={`${f} !w-auto`} value={win} onChange={(e) => setWin(Number(e.target.value))}>{[30, 60, 90, 180, 365].map((x) => <option key={x} value={x}>Last {x} days</option>)}</select>
      <label className={`text-xs ${muted} flex items-center gap-1`}><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Only items needing attention</label></div>
    <p className={`text-[11px] ${muted}`}>Suggestions are estimates from your sales history, not certainties. Each row explains its data, lead time and safety stock. Change a suggestion and give a reason; it is kept next to the original.</p>
    <Msg ok={ok} err={err} />
    <div className={`${box} space-y-2`}>{!d ? <p className={`${muted} text-sm`}>Working it out…</p> : !rows.length ? <p className={`${muted} text-sm`}>Nothing needs reordering right now.</p> : <Shown rows={rows}>{(r) => <div key={`${r.productId}${r.warehouseId}`} className="bg-black/20 border border-white/5 rounded-lg p-3 text-xs text-[var(--inaya-text-primary)] space-y-1">
      <div className="flex flex-wrap items-center gap-2"><b className="text-sm">{r.name}</b><span className={muted}>{r.sku} · {r.warehouse}</span><span className="ml-auto text-[11px] font-bold uppercase">{r.confidence.toLowerCase()} confidence</span></div>
      <p className={muted}>Available {n(r.available)} · ATP {n(r.atp)} · {n(r.dailyDemand)}/day · {r.daysOfCover === null ? "no recent sales" : `${n(r.daysOfCover)} days of cover`} · lead time {n(r.leadTimeDays)} days · reorder point {n(r.reorderPoint)}</p>
      {r.flags.map((fl, i) => <p key={i} className={FLAG_TONE[fl.kind] || ""}>• {fl.text}</p>)}
      <details><summary className={`cursor-pointer ${muted}`}>Why?</summary><p className={muted}>{r.explanation} Data: {r.dataWindow.historyDays} days of history in a {r.dataWindow.days}-day window; seasonality {String(r.dataWindow.seasonality)}.</p></details>
      {r.transferSuggestion && <p className="text-[#00f2fe]">↔ {r.transferSuggestion.text}</p>}
      {(r.suggestedQty > 0 || r.override) && <div className="flex flex-wrap gap-2 items-center pt-1">
        <span>{r.override ? <>Order <b>{n(r.override.quantity)}</b> <span className={muted}>(changed from {n(r.suggestedQty)}: {r.override.reason})</span></> : <>Suggest ordering <b>{n(r.suggestedQty)}</b>{r.supplier ? ` from ${r.supplier.name}` : ""}</>}</span>
        <button className={pbtn} onClick={() => request(r, r.override?.quantity ?? r.suggestedQty)}>Create purchase request</button><button className={gbtn} onClick={() => override(r)}>Change quantity</button></div>}
    </div>}</Shown>}</div>
    <div className="grid md:grid-cols-2 gap-3">
      <div className={box}><h4 className="text-sm font-bold text-[var(--inaya-text-primary)] mb-1">Forecast accuracy</h4><p className={`text-xs ${muted}`}>{acc ? (acc.mape === null ? acc.note : `Average error ${acc.mape}% over ${acc.evaluated} past 30-day forecasts.`) : "…"}</p></div>
      <div className={box}><h4 className="text-sm font-bold text-[var(--inaya-text-primary)] mb-1">Stock value by branch</h4>{val ? <><table className="w-full text-xs text-[var(--inaya-text-primary)]"><tbody>{val.branches.map((b) => <tr key={b.warehouseId}><td>{b.warehouse}{b.estimate ? <span className="text-amber-400"> (estimate)</span> : null}</td><td className="text-right font-mono">{n(b.value)}</td></tr>)}<tr className="border-t border-white/10 font-bold"><td>Total</td><td className="text-right font-mono">{n(val.total)}</td></tr></tbody></table><p className={`text-[11px] ${muted} mt-1`}>{val.note}</p></> : <p className={`text-xs ${muted}`}>…</p>}</div>
    </div>
  </div>;
}

// ================================================================ Supplier catalogue, returns and invoice proposals
const supplierBills = (orgId) => async (q) => {
  const r = await fetch(`/api/orgs/finance/bookkeeper/documents?orgId=${encodeURIComponent(orgId)}&limit=100`, { credentials: "include" }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Could not load the supplier invoices.");
  const rows = (j.documents || []).map((d) => ({ id: d.documentId, name: [d.vendor, d.invoiceNumber].filter(Boolean).join(" · ") || d.filename || "Supplier document", note: [d.total !== null ? `${d.currency || ""} ${Number(d.total).toFixed(2)}`.trim() : null, d.filename].filter(Boolean).join(" · ") }));
  const k = q.toLowerCase(); return k ? rows.filter((x) => `${x.name} ${x.note}`.toLowerCase().includes(k)) : rows;
};
export function SuppliersCatalogTab({ orgId }) {
  const { suppliers, products, warehouses } = useLists(orgId); const [sup, setSup] = useState(""); const [items, setItems] = useState([]); const [rets, setRets] = useState(null); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const [form, setForm] = useState({ productId: "", supplierSku: "", price: "", currency: "", leadTimeDays: "", moq: "", orderMultiple: "", preferred: false });
  const [ret, setRet] = useState(null); const [bill, setBill] = useState([]); const [prop, setProp] = useState(null);
  const load = useCallback(() => { if (sup) api(`supplier-items?supplierId=${sup}`, { orgId }).then((d) => setItems(d.items)).catch((e) => setErr(e.message)); api(`supplier-returns${sup ? `?supplierId=${sup}` : ""}`, { orgId }).then(setRets).catch(() => {}); }, [orgId, sup]);
  useEffect(() => { load(); }, [load]);
  const pname = (id) => products.find((p) => p.id === id)?.name || id;
  return <div className="space-y-3">
    <select aria-label="Supplier" className={`${f} !w-72`} value={sup} onChange={(e) => setSup(e.target.value)}><option value="">Choose a supplier…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
    <Msg ok={ok} err={err} />
    {sup && <div className={`${box} space-y-2`}><h4 className="text-sm font-bold text-[var(--inaya-text-primary)]">Catalogue</h4>
      <table className="w-full text-xs text-[var(--inaya-text-primary)]"><thead><tr className={`text-left ${muted}`}><th>Product</th><th>Their SKU</th><th className="text-right">Price</th><th className="text-right">Lead time</th><th className="text-right">Measured</th><th className="text-right">MOQ</th><th className="text-right">Multiple</th><th /></tr></thead>
        <tbody>{items.map((x) => <tr key={x.id} className="border-t border-white/5"><td className="py-1">{pname(x.productId)}{x.preferred ? <span className="text-emerald-400"> ★ preferred</span> : null}</td><td>{x.supplierSku || "–"}</td><td className="text-right">{n(x.price)} {x.currency || ""}{x.priceHistory.length > 1 ? <span className={muted}> ({x.priceHistory.length} prices)</span> : null}</td><td className="text-right">{n(x.leadTimeDays)}d</td><td className="text-right">{x.avgLeadTimeDays === null ? "–" : `${n(x.avgLeadTimeDays)}d`}</td><td className="text-right">{n(x.moq)}</td><td className="text-right">{n(x.orderMultiple)}</td>
          <td className="text-right"><button className={gbtn} onClick={() => setForm({ productId: x.productId, supplierSku: x.supplierSku || "", price: x.price ?? "", currency: x.currency || "", leadTimeDays: x.leadTimeDays ?? "", moq: x.moq ?? "", orderMultiple: x.orderMultiple ?? "", preferred: x.preferred })}>Edit</button></td></tr>)}</tbody></table>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2"><select aria-label="Catalogue product" className={f} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}><option value="">Product…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {[["supplierSku", "Their SKU"], ["price", "Price"], ["currency", "Currency"], ["leadTimeDays", "Lead time (days)"], ["moq", "Minimum order"], ["orderMultiple", "Order multiple"]].map(([k, l]) => <input key={k} aria-label={l} className={f} placeholder={l} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />)}
        <label className={`text-xs ${muted} flex items-center gap-1`}><input type="checkbox" checked={form.preferred} onChange={(e) => setForm({ ...form, preferred: e.target.checked })} /> preferred supplier</label></div>
      <button className={pbtn} disabled={!form.productId} onClick={async () => { setErr(""); try { await api("supplier-items", { orgId, method: "PUT", body: { ...form, supplierId: sup } }); setOk("Catalogue saved."); load(); } catch (e) { setErr(e.message); } }}>Save catalogue line</button>
    </div>}
    <div className={`${box} space-y-2`}><div className="flex items-center"><h4 className="text-sm font-bold text-[var(--inaya-text-primary)] flex-1">Returns to suppliers</h4>{sup && <button className={gbtn} onClick={() => setRet({ warehouseId: "", reason: "", lines: [{ productId: "", quantity: "" }] })}>+ New return</button>}</div>
      {rets && <p className={`text-[11px] ${muted}`}>Awaiting credit: {n(rets.outstandingValue)} · credited: {n(rets.creditedValue)}</p>}
      {(rets?.returns || []).map((r) => <div key={r.id} className="flex flex-wrap items-center gap-2 text-xs text-[var(--inaya-text-primary)] border-t border-white/5 pt-1"><span className="flex-1">{r.number} · {r.supplierName} · {r.lines.length} item(s) · {n(r.value)} · {r.reason}</span><span className="text-[11px] font-bold uppercase text-[#00f2fe]">{r.status.toLowerCase()}</span>
        {r.status === "DRAFT" && <button className={pbtn} onClick={async () => { try { await api(`supplier-returns/${r.id}/send`, { orgId, method: "POST", body: {} }); load(); } catch (e) { setErr(e.message); } }}>Send (stock leaves)</button>}
        {r.status === "SENT" && <button className={gbtn} onClick={async () => { const amount = window.prompt("Credit received (amount)"); if (amount === null) return; const settlement = (window.prompt("Settlement: CREDIT_NOTE, REFUND or REPLACEMENT", "CREDIT_NOTE") || "").toUpperCase(); const reference = window.prompt("Reference (credit note number)") || ""; try { await api(`supplier-returns/${r.id}/credit`, { orgId, method: "POST", body: { amount: Number(amount), settlement, reference } }); load(); } catch (e) { setErr(e.message); } }}>Record credit</button>}</div>)}
    </div>
    <div className={`${box} space-y-2`}><h4 className="text-sm font-bold text-[var(--inaya-text-primary)]">Supplier invoice → purchase order proposal</h4>
      <p className={`text-[11px] ${muted}`}>Choose a supplier invoice that the AI Bookkeeper has read. Inaya proposes which of your products each line is. Nothing is created until you approve the lines, and then only as a draft purchase order.</p>
      <div className="flex gap-2"><PickField className="flex-1" orgId={orgId} value={bill} onChange={setBill} title="Choose a supplier invoice" button={bill.length ? "Choose a different invoice" : "Choose a supplier invoice"} placeholder="Search by supplier, invoice number or file name" empty="The AI Bookkeeper has no supplier documents yet." load={supplierBills(orgId)} /><button className={gbtn} disabled={!bill.length} onClick={async () => { setErr(""); try { setProp(await api(`supplier-documents/${bill[0].id}/proposal`, { orgId, method: "POST", body: { supplierId: sup || undefined } })); } catch (e) { setErr(e.message); } }}>Propose</button></div>
      {prop && <ProposalReview orgId={orgId} prop={prop} warehouses={warehouses} supplierId={sup || prop.supplier?.id} onDone={(m) => { setOk(m); setProp(null); }} setErr={setErr} />}
    </div>
    {ret && <Modal title="Return to supplier" onClose={() => setRet(null)}><div className="space-y-2">
      <select aria-label="From location" className={f} value={ret.warehouseId} onChange={(e) => setRet({ ...ret, warehouseId: e.target.value })}><option value="">From location…</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      {ret.lines.map((l, i) => <div key={i} className="grid grid-cols-[1fr_90px] gap-2"><select aria-label="Return product" className={f} value={l.productId} onChange={(e) => setRet({ ...ret, lines: ret.lines.map((y, k) => (k === i ? { ...y, productId: e.target.value } : y)) })}><option value="">Product…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select><input aria-label="Return quantity" className={f} type="number" min="0" value={l.quantity} onChange={(e) => setRet({ ...ret, lines: ret.lines.map((y, k) => (k === i ? { ...y, quantity: e.target.value } : y)) })} /></div>)}
      <input aria-label="Return reason" className={f} placeholder="Reason (e.g. faulty batch)" value={ret.reason} onChange={(e) => setRet({ ...ret, reason: e.target.value })} />
      <button className={`${pbtn} w-full`} onClick={async () => { try { await api("supplier-returns", { orgId, method: "POST", body: { ...ret, supplierId: sup, lines: ret.lines.filter((l) => l.productId && Number(l.quantity) > 0).map((l) => ({ productId: l.productId, quantity: Number(l.quantity) })) } }); setRet(null); load(); } catch (e) { setErr(e.message); } }}>Create draft return</button>
    </div></Modal>}
  </div>;
}
function ProposalReview({ orgId, prop, warehouses, supplierId, onDone, setErr }) {
  const [pick, setPick] = useState(() => prop.lines.map((l) => ({ use: !!l.match, quantity: l.quantity ?? "", unitPrice: l.unitPrice ?? "" }))); const [wh, setWh] = useState("");
  return <div className="space-y-2 text-xs text-[var(--inaya-text-primary)]">
    <p className={muted}>Invoice {prop.invoiceNumber || "(no number)"} · {prop.supplier?.name || "supplier not identified"} · {prop.unmatched} unmatched line(s)</p>
    {prop.lines.map((l, i) => <div key={i} className="grid grid-cols-[auto_1fr_70px_80px] gap-2 items-center border-t border-white/5 pt-1"><input type="checkbox" aria-label={`Use line ${i + 1}`} disabled={!l.match} checked={pick[i].use} onChange={(e) => setPick(pick.map((p, k) => (k === i ? { ...p, use: e.target.checked } : p)))} />
      <span>{l.description}<span className={`block ${l.match ? "text-emerald-400" : "text-amber-400"}`}>{l.match ? `→ ${l.match.name} (${l.match.how}, ${Math.round(l.match.confidence * 100)}%)` : "no match: add it to the catalogue first"}</span></span>
      <input aria-label={`Quantity line ${i + 1}`} className={f} value={pick[i].quantity} onChange={(e) => setPick(pick.map((p, k) => (k === i ? { ...p, quantity: e.target.value } : p)))} /><input aria-label={`Price line ${i + 1}`} className={f} value={pick[i].unitPrice} onChange={(e) => setPick(pick.map((p, k) => (k === i ? { ...p, unitPrice: e.target.value } : p)))} /></div>)}
    <select aria-label="Receiving location" className={f} value={wh} onChange={(e) => setWh(e.target.value)}><option value="">Receiving location…</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
    <button className={pbtn} disabled={!wh || !supplierId || !pick.some((p) => p.use)} onClick={async () => { try { const d = await api(`supplier-documents/${prop.documentId}/draft-po`, { orgId, method: "POST", body: { supplierId, warehouseId: wh, currency: prop.currency || "USD", lines: prop.lines.map((l, i) => ({ ...pick[i], productId: l.match?.productId })).filter((x) => x.use).map((x) => ({ productId: x.productId, quantity: Number(x.quantity), unitPrice: Number(x.unitPrice) })) } }); onDone(`Draft purchase order created from the invoice (it still needs approval). Id ${d.poId}.`); } catch (e) { setErr(e.message); } }}>Create draft purchase order</button>
  </div>;
}

// ================================================================ embedded sections
export function ProductStockSettings({ orgId, product, onChanged }) {
  const { warehouses, products, suppliers } = useLists(orgId);
  const [x, setX] = useState(() => ({ minStock: product.minStock ?? "", maxStock: product.maxStock ?? "", safetyStock: product.safetyStock ?? "", leadTimeDays: product.leadTimeDays ?? "", preferredSupplierId: product.preferredSupplierId || "", trackSerials: !!product.trackSerials, locationRules: product.locationRules || [], kitComponents: product.kitComponents || [] }));
  const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const kit = product.productType === "KIT";
  const num = (v) => (v === "" || v === null ? null : Number(v));
  const save = async () => { setErr(""); setOk(""); try {
    const r = await fetch(`/api/orgs/inventory/products/${product.id}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, minStock: num(x.minStock), maxStock: num(x.maxStock), safetyStock: num(x.safetyStock), leadTimeDays: num(x.leadTimeDays), preferredSupplierId: x.preferredSupplierId || null, ...(kit ? { kitComponents: x.kitComponents.filter((c) => c.productId && Number(c.quantity) > 0).map((c) => ({ productId: c.productId, quantity: Number(c.quantity) })) } : { trackSerials: x.trackSerials }), locationRules: x.locationRules.map((r) => ({ warehouseId: r.warehouseId, ...(r.reorderThreshold !== "" && r.reorderThreshold != null ? { reorderThreshold: Number(r.reorderThreshold) } : {}), ...(r.minStock !== "" && r.minStock != null ? { minStock: Number(r.minStock) } : {}), ...(r.maxStock !== "" && r.maxStock != null ? { maxStock: Number(r.maxStock) } : {}), bin: r.bin || null })) }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || "Could not save."); setOk("Stock settings saved."); onChanged?.(); } catch (e) { setErr(e.message); } };
  const rule = (w) => x.locationRules.find((r) => r.warehouseId === w) || {};
  const setRule = (w, k, v) => setX({ ...x, locationRules: [...x.locationRules.filter((r) => r.warehouseId !== w), { ...rule(w), warehouseId: w, [k]: v }] });
  return <details className="border-t border-white/5 pt-3"><summary className="cursor-pointer text-xs font-bold uppercase text-[var(--inaya-text-muted)]">Stock control settings</summary><div className="space-y-2 mt-2 text-xs">
    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">{[["minStock", "Min stock"], ["maxStock", "Max stock"], ["safetyStock", "Safety stock"], ["leadTimeDays", "Lead time (days)"]].map(([k, l]) => <label key={k} className={muted}>{l}<input aria-label={l} className={f} type="number" min="0" value={x[k]} onChange={(e) => setX({ ...x, [k]: e.target.value })} /></label>)}</div>
    <label className={`${muted} block`}>Preferred supplier<select aria-label="Preferred supplier" className={f} value={x.preferredSupplierId} onChange={(e) => setX({ ...x, preferredSupplierId: e.target.value })}><option value="">none</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    {!kit && <label className={`${muted} flex items-center gap-2`}><input type="checkbox" checked={x.trackSerials} onChange={(e) => setX({ ...x, trackSerials: e.target.checked })} /> Track serial numbers (one unique serial per unit; turns on batch tracking)</label>}
    {kit && <div className="space-y-1"><p className={muted}>Kit contents (selling one kit takes these from stock)</p>{x.kitComponents.map((c, i) => <div key={i} className="grid grid-cols-[1fr_80px] gap-2"><select aria-label="Kit component" className={f} value={c.productId} onChange={(e) => setX({ ...x, kitComponents: x.kitComponents.map((y, k) => (k === i ? { ...y, productId: e.target.value } : y)) })}><option value="">Product…</option>{products.filter((p) => p.id !== product.id && p.productType !== "KIT").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select><input aria-label="Component quantity" className={f} type="number" min="0" value={c.quantity} onChange={(e) => setX({ ...x, kitComponents: x.kitComponents.map((y, k) => (k === i ? { ...y, quantity: e.target.value } : y)) })} /></div>)}<button className={gbtn} onClick={() => setX({ ...x, kitComponents: [...x.kitComponents, { productId: "", quantity: 1 }] })}>+ Component</button></div>}
    {warehouses.length > 0 && <div><p className={muted}>Per location (overrides the product's own settings there)</p><table className="w-full"><thead><tr className={`text-left ${muted}`}><th>Location</th><th>Reorder at</th><th>Min</th><th>Max</th><th>Bin / shelf</th></tr></thead><tbody>{warehouses.map((w) => <tr key={w.id}><td className="text-[var(--inaya-text-primary)]">{w.name}</td>{["reorderThreshold", "minStock", "maxStock", "bin"].map((k) => <td key={k}><input aria-label={`${k} at ${w.name}`} className={f} value={rule(w.id)[k] ?? ""} onChange={(e) => setRule(w.id, k, e.target.value)} /></td>)}</tr>)}</tbody></table></div>}
    <Msg ok={ok} err={err} /><button className={pbtn} onClick={save}>Save stock settings</button>
  </div></details>;
}
export function PoControls({ orgId, po, onChanged }) {
  const [charges, setCharges] = useState(po.landedCharges || []); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const locked = (po.items || []).some((i) => (i.receivedQuantity || 0) > 0) || ["CANCELLED", "REJECTED", "RECEIVED"].includes(po.status);
  const call = async (path, body, msg) => { setErr(""); setOk(""); try { await api(`purchase-orders/${po.id}/${path}`, { orgId, method: "POST", body }); setOk(msg); onChanged?.(); } catch (e) { setErr(e.message); } };
  return <div className="space-y-2 border-t border-white/5 pt-3 text-xs">
    {po.approvals?.length > 0 && <p className={muted}>Approvals: {po.approvals.map((a) => `level ${a.level} by ${a.by}${a.own ? " (the owner's own order)" : ""}`).join(" · ")}</p>}
    <p className="font-bold uppercase text-[11px] text-[var(--inaya-text-muted)]">Landed costs (freight, insurance, duty, handling)</p>
    {charges.map((c, i) => <div key={i} className="grid grid-cols-[110px_90px_110px_1fr_auto] gap-1.5"><select aria-label="Charge type" disabled={locked} className={f} value={c.type} onChange={(e) => setCharges(charges.map((y, k) => (k === i ? { ...y, type: e.target.value } : y)))}>{["FREIGHT", "INSURANCE", "DUTY", "HANDLING", "OTHER"].map((t) => <option key={t}>{t}</option>)}</select>
      <input aria-label="Charge amount" disabled={locked} className={f} type="number" min="0" value={c.amount} onChange={(e) => setCharges(charges.map((y, k) => (k === i ? { ...y, amount: e.target.value } : y)))} />
      <select aria-label="Allocate by" disabled={locked} className={f} value={c.allocation || "VALUE"} onChange={(e) => setCharges(charges.map((y, k) => (k === i ? { ...y, allocation: e.target.value } : y)))}><option value="VALUE">by value</option><option value="QUANTITY">by quantity</option></select>
      <input aria-label="Charge note" disabled={locked} className={f} value={c.note || ""} onChange={(e) => setCharges(charges.map((y, k) => (k === i ? { ...y, note: e.target.value } : y)))} placeholder="note" />
      {!locked && <button className={gbtn} onClick={() => setCharges(charges.filter((_, k) => k !== i))}>✕</button>}</div>)}
    {locked ? <p className={muted}>{(po.landedCharges || []).length ? "Locked: goods have been received, so costs already booked are never rewritten." : "No landed charges."}</p> : <div className="flex gap-2"><button className={gbtn} onClick={() => setCharges([...charges, { type: "FREIGHT", amount: "", allocation: "VALUE" }])}>+ Charge</button><button className={pbtn} onClick={() => call("landed-charges", { charges: charges.map((c) => ({ ...c, amount: Number(c.amount) })) }, "Landed costs saved: they are added to each unit's cost when received.")}>Save landed costs</button></div>}
    {["APPROVED", "ORDERED", "PARTIALLY_RECEIVED"].includes(po.status) && <button className={gbtn} onClick={() => { const date = window.prompt("New expected delivery date (YYYY-MM-DD), or leave empty", po.expectedDeliveryDate || ""); if (date === null) return; const reason = window.prompt("Reason for the amendment (kept on the order)"); if (!reason) return; call("amend", { expectedDeliveryDate: date || null, reason }, "Amendment recorded."); }}>Amend delivery date</button>}
    {po.amendments?.length > 0 && <details className={muted}><summary className="cursor-pointer">Amendments ({po.amendments.length})</summary>{po.amendments.map((a) => <p key={a.no}>#{a.no} {new Date(a.at).toLocaleString()} · {a.by} · {a.reason} · {a.changes.map((c) => `${c.field}${c.line !== undefined ? ` (line ${c.line + 1})` : ""}: ${c.from ?? "–"} → ${c.to ?? "–"}`).join("; ")}</p>)}</details>}
    {po.receipts?.length > 0 && <details className={muted}><summary className="cursor-pointer">Receipts ({po.receipts.length})</summary>{po.receipts.map((r) => <p key={r.no}>#{r.no} {new Date(r.at).toLocaleString()} · {r.by} · {r.lines.map((l) => `line ${l.itemIndex + 1}: ${l.received}${l.damaged ? ` (+${l.damaged} damaged${l.toQuarantine ? ", quarantined" : ""})` : ""}`).join("; ")}{r.discrepancies.length ? ` · ${r.discrepancies.map((d) => `${d.type.toLowerCase()}: ${d.note}`).join("; ")}` : ""}</p>)}</details>}
    <Msg ok={ok} err={err} />
  </div>;
}

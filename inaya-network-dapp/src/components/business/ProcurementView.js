"use client";

// src/components/business/ProcurementView.js
//
// Procurement tab (Phase 3) — Suppliers, Purchase Requests, and Purchase
// Orders, backed by /api/orgs/procurement/*. Same self-contained-view
// pattern as TasksView/CRMView. Approve/reject on both requests and
// orders are shown to everyone but will 403 server-side for a non-
// manager — same "buttons are UX only, the server is the real gate"
// relationship every workflow view in this app has.

import { useState, useEffect, useCallback } from "react";
import EmptyState from "../EmptyState";
import { WordCopyLink } from "./documents/WordDesigns";
import ConfirmButton from "./ConfirmButton";
import { SUPPORTED_CURRENCIES } from "../../lib/currency.js";
import { computePoTotals } from "../../lib/purchase-order-totals.js";
import { useErpSection, useErpTabsHidden, useErpCreate, useNavRecord } from "./erp/ErpNavContext";
import SectionTabs from "./ui/SectionTabs";
import { PoControls } from "./StockControlViews";
import { CustomFieldsSection } from "./CustomFields";
import { useTerms } from "../../lib/customization/client";
import Shown from "./Shown";
import Modal from "./ui/Modal.js";
import PickField from "./ui/PickField";

const DESTRUCTIVE_ACTIONS = new Set(["cancel", "reject"]);

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

const PR_STATUS_STYLES = {
  DRAFT: "bg-white/5 text-[var(--inaya-text-muted)] border-white/10",
  PENDING_APPROVAL: "bg-amber-400/10 text-amber-400 border-amber-400/30",
  APPROVED: "bg-emerald-400/10 text-emerald-400 border-emerald-400/30",
  REJECTED: "bg-red-400/10 text-red-400 border-red-400/30",
  CANCELLED: "bg-violet-400/10 text-violet-300 border-violet-400/30",
};
const PO_STATUS_STYLES = {
  ...PR_STATUS_STYLES,
  ORDERED: "bg-[#00f2fe]/10 text-[#00f2fe] border-[#00f2fe]/30",
  PARTIALLY_RECEIVED: "bg-amber-400/10 text-amber-400 border-amber-400/30",
  RECEIVED: "bg-emerald-400/10 text-emerald-400 border-emerald-400/30",
};
const PR_ACTIONS = { DRAFT: [["submit", "Submit"], ["cancel", "Cancel"]], PENDING_APPROVAL: [["approve", "Approve"], ["reject", "Reject"], ["cancel", "Cancel"]] };
const PO_ACTIONS = {
  DRAFT: [["submit", "Submit"], ["cancel", "Cancel"]],
  PENDING_APPROVAL: [["approve", "Approve"], ["reject", "Reject"], ["cancel", "Cancel"]],
  APPROVED: [["order", "Mark ordered"], ["cancel", "Cancel"]],
  ORDERED: [["cancel", "Cancel"]],
};

export default function ProcurementView({ orgId, canManage }) {
  const tw = useTerms(); // Customization Studio: the company's own words
  const [tab, setTab] = useErpSection("suppliers", ["suppliers", "requests", "orders", "reports"]);
  const tabsHidden = useErpTabsHidden();
  const [departments, setDepartments] = useState([]);
  const [departmentsError, setDepartmentsError] = useState("");

  useEffect(() => {
    api(`/api/orgs/departments?orgId=${orgId}`).then((d) => { setDepartments(d.departments); setDepartmentsError(""); }).catch((err) => setDepartmentsError(`Couldn't load departments: ${err.message}`));
  }, [orgId]);

  return (
    <div className="space-y-5">
      {!tabsHidden && (
        <SectionTabs tabs={[["suppliers", tw("supplier", "Suppliers", { plural: true })], ["requests", "Requests"], ["orders", "Orders"], ["reports", "Reports"]]} main={["orders", "suppliers"]} value={tab} onChange={setTab} guidePrefix="procurement-tab-" />
      )}
      {departmentsError && <p className="text-red-400 text-xs">{departmentsError}</p>}
      {tab === "suppliers" && <SuppliersTab orgId={orgId} departments={departments} />}
      {tab === "requests" && <RequestsTab orgId={orgId} departments={departments} />}
      {tab === "orders" && <OrdersTab orgId={orgId} departments={departments} />}
      {tab === "reports" && <PoReportsTab orgId={orgId} />}
    </div>
  );
}

// ============================================================
// SUPPLIERS
// ============================================================
function SuppliersTab({ orgId, departments }) {
  const [suppliers, setSuppliers] = useState(null);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useErpCreate("suppliers", () => setShowCreate(true));
  const [search, setSearch] = useState("");
  const [selectedSupplier, setSelectedSupplier] = useState(null);

  const load = useCallback(async () => {
    try {
      setSuppliers((await api(`/api/orgs/procurement/suppliers?orgId=${orgId}`)).suppliers);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  const filtered = (suppliers || []).filter((s) => !search.trim() || s.name.toLowerCase().includes(search.trim().toLowerCase()) || (s.contactEmail || "").toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input aria-label="Search suppliers" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search suppliers…" className="bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab] w-56" />
        <button onClick={() => setShowCreate(true)} className="ml-auto text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg">+ New supplier</button>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!suppliers ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : suppliers.length === 0 ? (
          <EmptyState compact icon="🏭" description="No suppliers yet." ctaLabel="Create one" onCta={() => setShowCreate(true)} />
        ) : filtered.length === 0 ? (
          <p className="text-[var(--inaya-text-muted)] text-xs">No suppliers match "{search}".</p>
        ) : (
          <div className="space-y-2">
            <Shown rows={filtered}>{(s) => (
              <button key={s.id} type="button" onClick={() => setSelectedSupplier(s)} className="w-full flex items-center justify-between gap-3 bg-black/20 border border-white/5 rounded-lg p-3 text-left hover:bg-white/5">
                <div className="min-w-0">
                  <span className="text-[var(--inaya-text-primary)] text-sm">{s.name}</span>
                  <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono mt-0.5">{s.contactEmail || "No contact email"}</p>
                </div>
                <span className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-full border shrink-0 ${s.status === "ACTIVE" ? "bg-emerald-400/10 text-emerald-400 border-emerald-400/30" : "bg-white/5 text-[var(--inaya-text-muted)] border-white/10"}`}>{s.status}</span>
              </button>
            )}</Shown>
          </div>
        )}
      </div>
      {showCreate && <CreateSupplierModal orgId={orgId} departments={departments} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
      {selectedSupplier && <SupplierScorecardModal orgId={orgId} supplier={selectedSupplier} onClose={() => setSelectedSupplier(null)} />}
    </div>
  );
}

function ScoreTile({ label, value, sample, unit = "%", note }) {
  return (
    <div className="bg-black/20 border border-white/5 rounded-lg p-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--inaya-text-muted)]">{label}</p>
      <p className="text-xl font-mono tabular-nums text-[var(--inaya-text-primary)] mt-1">{value === null ? "—" : `${value}${unit}`}</p>
      <p className="text-[10px] font-mono text-[#8a96ab] mt-0.5">{value === null ? "Not enough data yet" : `Based on ${sample} order${sample === 1 ? "" : "s"}`}{note ? ` · ${note}` : ""}</p>
    </div>
  );
}

function SupplierScorecardModal({ orgId, supplier, onClose }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/procurement/suppliers/${supplier.id}/scorecard?orgId=${orgId}`).then(setCard).catch((err) => setError(err.message));
  }, [orgId, supplier.id]);

  return (
    <Modal title={supplier.name} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-[12px] font-mono text-[var(--inaya-text-muted)]">{supplier.contactEmail || "No contact email"}{supplier.phone ? ` · ${supplier.phone}` : ""}</p>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        {!card && !error && <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading scorecard…</p>}
        {card && (
          <>
            <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Scorecard · {card.totalOrders} purchase order{card.totalOrders === 1 ? "" : "s"}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <ScoreTile label="Fill rate" value={card.fillRate.percent} sample={card.fillRate.sample} note={card.fillRate.percent === null ? null : `${card.fillRate.unitsReceived}/${card.fillRate.unitsOrdered} units`} />
              <ScoreTile label="On time" value={card.onTimeRate.percent} sample={card.onTimeRate.sample} />
              <ScoreTile label="Avg. lead time" value={card.averageLeadTimeDays.days} sample={card.averageLeadTimeDays.sample} unit=" days" />
              <ScoreTile label="Cancelled / rejected" value={card.cancellationRate.percent} sample={card.cancellationRate.sample} />
            </div>
            <p className="text-[11px] text-[#8a96ab]">Computed only from this supplier&apos;s real purchase orders in departments you can access. On-time needs an expected delivery date on the order.</p>
          </>
        )}
        <CustomFieldsSection orgId={orgId} entity="supplier" recordId={supplier.id} />
      </div>
    </Modal>
  );
}

function CreateSupplierModal({ orgId, departments, onClose, onCreated }) {
  const [departmentId, setDepartmentId] = useState("");
  const [name, setName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!departmentId || !name.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/procurement/suppliers", { method: "POST", body: JSON.stringify({ orgId, departmentId, name: name.trim(), contactEmail: contactEmail.trim() || undefined }) });
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="New supplier" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Department <span className="text-red-400">*</span></span><select aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">Department…</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Supplier name <span className="text-red-400">*</span></span><input aria-label="Supplier name" value={name} onChange={(e) => setName(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Contact email (optional)</span><input aria-label="Contact email (optional)" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} type="email" className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        <button disabled={submitting || !departmentId || !name.trim()} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Creating…" : "Create supplier"}</button>
      </form>
    </Modal>
  );
}

// ============================================================
// PURCHASE REQUESTS
// ============================================================
function RequestsTab({ orgId, departments }) {
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useErpCreate("requests", () => setShowCreate(true));
  const [acting, setActing] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      setRequests((await api(`/api/orgs/procurement/requests?orgId=${orgId}`)).requests);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function handleAction(id, action) {
    setActing(id + action);
    setError("");
    try {
      await api(`/api/orgs/procurement/requests/${id}/transition`, { method: "POST", body: JSON.stringify({ orgId, action }) });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing("");
    }
  }

  const linked = useNavRecord(); // a link to one request (?record=) shows it first, marked
  const filtered = (requests || []).slice().sort((a, b) => (b.id === linked) - (a.id === linked)).filter((r) => !search.trim() || r.title.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input aria-label="Search requests" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search requests…" className="bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab] w-56" />
        <button onClick={() => setShowCreate(true)} className="ml-auto text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg">+ New request</button>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!requests ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : requests.length === 0 ? (
          <EmptyState compact icon="📝" description="No purchase requests yet." ctaLabel="Create one" onCta={() => setShowCreate(true)} />
        ) : filtered.length === 0 ? (
          <p className="text-[var(--inaya-text-muted)] text-xs">No requests match "{search}".</p>
        ) : (
          <div className="space-y-2">
            <Shown rows={filtered}>{(r) => (
              <div key={r.id} data-record={r.id} aria-current={r.id === linked || undefined} className={`flex items-center justify-between gap-3 bg-black/20 border rounded-lg p-3 ${r.id === linked ? "border-[#00f2fe]/50" : "border-white/5"}`}>
                <div className="min-w-0">
                  <span className="text-[var(--inaya-text-primary)] text-sm">{r.title}</span>
                  <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono mt-0.5">{r.estimatedCost ? `$${r.estimatedCost.toLocaleString()}` : "No estimate"}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-full border ${PR_STATUS_STYLES[r.status]}`}>{r.status.replace("_", " ")}</span>
                  {r.selfApproved && <span className="text-[11px] text-amber-300" title={`Approved by ${r.decidedBy}, who also made the request.`}>Owner's own</span>}
                  {(PR_ACTIONS[r.status] || []).map(([action, label]) =>
                    DESTRUCTIVE_ACTIONS.has(action) ? (
                      <ConfirmButton key={action} onConfirm={() => handleAction(r.id, action)} disabled={!!acting} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10 disabled:opacity-40">
                        {acting === r.id + action ? "…" : label}
                      </ConfirmButton>
                    ) : (
                      <button key={action} onClick={() => handleAction(r.id, action)} disabled={!!acting} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10 disabled:opacity-40">
                        {acting === r.id + action ? "…" : label}
                      </button>
                    )
                  )}
                </div>
              </div>
            )}</Shown>
          </div>
        )}
      </div>
      {showCreate && <CreateRequestModal orgId={orgId} departments={departments} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
    </div>
  );
}

function CreateRequestModal({ orgId, departments, onClose, onCreated }) {
  const [departmentId, setDepartmentId] = useState("");
  const [title, setTitle] = useState("");
  const [estimatedCost, setEstimatedCost] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!departmentId || !title.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/procurement/requests", { method: "POST", body: JSON.stringify({ orgId, departmentId, title: title.trim(), estimatedCost: estimatedCost ? Number(estimatedCost) : undefined }) });
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="New purchase request" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Department <span className="text-red-400">*</span></span><select aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">Department…</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">What do you need to buy? <span className="text-red-400">*</span></span><input aria-label="What do you need to buy?" value={title} onChange={(e) => setTitle(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Estimated cost in USD (optional)</span><input aria-label="Estimated cost in USD (optional)" value={estimatedCost} onChange={(e) => setEstimatedCost(e.target.value)} type="number" min="0" className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        <button disabled={submitting || !departmentId || !title.trim()} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Creating…" : "Create request"}</button>
      </form>
    </Modal>
  );
}

// ============================================================
// PURCHASE ORDERS
// ============================================================
const OPEN_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ORDERED", "PARTIALLY_RECEIVED"];
const CLOSED_STATUSES = ["RECEIVED", "REJECTED", "CANCELLED"];
const LAST_N_DAYS_OPTIONS = [["", "Any time"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]];

function OrdersTab({ orgId, departments }) {
  const [orders, setOrders] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useErpCreate("orders", () => setShowCreate(true));
  const [selectedId, setSelectedId] = useState(null);
  const [supplierFilter, setSupplierFilter] = useState("");
  const [openClosedFilter, setOpenClosedFilter] = useState("all");
  const [lastNDays, setLastNDays] = useState("");

  const load = useCallback(async () => {
    try {
      const [ordersRes, suppliersRes] = await Promise.all([
        api(`/api/orgs/procurement/orders?orgId=${orgId}`),
        api(`/api/orgs/procurement/suppliers?orgId=${orgId}`),
      ]);
      setOrders(ordersRes.orders);
      setSuppliers(suppliersRes.suppliers);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  const supplierNameById = new Map(suppliers.map((s) => [s.id, s.name]));
  const filtered = (orders || []).filter((po) => {
    if (supplierFilter && po.supplierId !== supplierFilter) return false;
    if (openClosedFilter === "open" && !OPEN_STATUSES.includes(po.status)) return false;
    if (openClosedFilter === "closed" && !CLOSED_STATUSES.includes(po.status)) return false;
    if (lastNDays) {
      const cutoff = Date.now() - Number(lastNDays) * 24 * 60 * 60 * 1000;
      if (new Date(po.createdAt).getTime() < cutoff) return false;
    }
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <select aria-label="Filter by supplier" value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)} className="bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">All suppliers</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <div className="flex bg-[var(--inaya-surface)] border border-white/5 rounded-xl p-1">
          {[["all", "All"], ["open", "Open"], ["closed", "Closed"]].map(([value, label]) => (
            <button key={value} onClick={() => setOpenClosedFilter(value)} className={`px-3 py-1.5 text-xs font-bold rounded-lg ${openClosedFilter === value ? "bg-[#00f2fe]/15 text-[#00f2fe]" : "text-[var(--inaya-text-muted)]"}`}>{label}</button>
          ))}
        </div>
        <select value={lastNDays} onChange={(e) => setLastNDays(e.target.value)} className="bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          {LAST_N_DAYS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button onClick={() => setShowCreate(true)} className="ml-auto text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg">+ New PO</button>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!orders ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : orders.length === 0 ? (
          <EmptyState compact icon="📦" description="No purchase orders yet." ctaLabel="Create one" onCta={() => setShowCreate(true)} />
        ) : filtered.length === 0 ? (
          <p className="text-[var(--inaya-text-muted)] text-xs">No purchase orders match these filters.</p>
        ) : (
          <div className="space-y-2">
            <Shown rows={filtered}>{(po) => (
              <button key={po.id} data-record={po.id} onClick={() => setSelectedId(po.id)} className="w-full flex items-center justify-between gap-3 bg-black/20 border border-white/5 rounded-lg p-3 text-left hover:bg-white/5">
                <div className="min-w-0">
                  <span className="text-[var(--inaya-text-primary)] text-sm">{supplierNameById.get(po.supplierId) || "Unknown supplier"} · {po.items.length} item{po.items.length === 1 ? "" : "s"}</span>
                  <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono mt-0.5">{po.currency} · {new Date(po.createdAt).toLocaleDateString()}</p>
                </div>
                <span className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-full border shrink-0 ${PO_STATUS_STYLES[po.status]}`}>{po.status.replace("_", " ")}</span>
              </button>
            )}</Shown>
          </div>
        )}
      </div>
      {showCreate && <CreateOrderModal orgId={orgId} departments={departments} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
      {selectedId && <OrderDetailModal orgId={orgId} orderId={selectedId} onClose={() => setSelectedId(null)} onChanged={load} />}
    </div>
  );
}

function CreateOrderModal({ orgId, departments, onClose, onCreated }) {
  const tw = useTerms(); // Customization Studio: the company's own words
  const [departmentId, setDepartmentId] = useState("");
  const [suppliers, setSuppliers] = useState([]);
  const [supplierId, setSupplierId] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [items, setItems] = useState([{ description: "", quantity: 1, unitPrice: "" }]);
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [shippingCost, setShippingCost] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!departmentId) { setSuppliers([]); setSupplierId(""); return; }
    api(`/api/orgs/procurement/suppliers?orgId=${orgId}&departmentId=${departmentId}`).then((d) => { setSuppliers(d.suppliers); setError(""); }).catch((err) => { setSuppliers([]); setError(`Couldn't load suppliers: ${err.message}`); });
    setSupplierId("");
  }, [orgId, departmentId]);

  function updateItem(i, field, value) {
    setItems((prev) => prev.map((item, idx) => (idx === i ? { ...item, [field]: value } : item)));
  }

  const validItems = items.filter((it) => it.description.trim() && Number(it.quantity) > 0);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!departmentId || !supplierId || validItems.length === 0) return;
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/procurement/orders", {
        method: "POST",
        body: JSON.stringify({
          orgId, departmentId, supplierId, currency,
          items: validItems.map((it) => ({ description: it.description.trim(), quantity: Number(it.quantity), unitPrice: it.unitPrice ? Number(it.unitPrice) : undefined })),
          expectedDeliveryDate: expectedDeliveryDate || undefined,
          taxRate: taxRate !== "" ? Number(taxRate) : undefined,
          shippingCost: shippingCost !== "" ? Number(shippingCost) : undefined,
        }),
      });
      window.dispatchEvent(new CustomEvent("inaya:guided-po-created"));
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="New purchase order" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Department <span className="text-red-400">*</span></span><select aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">Department…</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">{tw("supplier", "Supplier")} <span className="text-red-400">*</span></span><select aria-label={tw("supplier", "Supplier")} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required disabled={!departmentId} className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)] disabled:opacity-40">
          <option value="">Supplier…</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Currency</span><select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          {SUPPORTED_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select></label>

        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Line items</p>
          {items.map((item, i) => (
            <div key={i} className="grid grid-cols-[1fr_60px_70px] gap-1.5">
              <input aria-label="Description" value={item.description} onChange={(e) => updateItem(i, "description", e.target.value)} placeholder="Description" className="bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" />
              <input aria-label="Qty" value={item.quantity} onChange={(e) => updateItem(i, "quantity", e.target.value)} type="number" min="1" placeholder="Qty" className="bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" />
              <input aria-label="$/unit" value={item.unitPrice} onChange={(e) => updateItem(i, "unitPrice", e.target.value)} type="number" min="0" placeholder="$/unit" className="bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" />
            </div>
          ))}
          <button type="button" onClick={() => setItems((prev) => [...prev, { description: "", quantity: 1, unitPrice: "" }])} className="text-[11px] font-bold text-[#00f2fe]">+ Add item</button>
        </div>

        <PoExtrasFields
          idPrefix="po-create" currency={currency}
          expectedDeliveryDate={expectedDeliveryDate} onExpectedDeliveryDate={setExpectedDeliveryDate}
          taxRate={taxRate} onTaxRate={setTaxRate} shippingCost={shippingCost} onShippingCost={setShippingCost}
        />
        <PoTotalsBreakdown currency={currency} totals={computePoTotals({
          items: validItems.map((it) => ({ quantity: Number(it.quantity), unitPrice: it.unitPrice ? Number(it.unitPrice) : null })),
          taxRate: taxRate !== "" ? Number(taxRate) : null, shippingCost: shippingCost !== "" ? Number(shippingCost) : null,
        })} />

        {error && <p className="text-red-400 text-xs">{error}</p>}
        <button disabled={submitting || !departmentId || !supplierId || validItems.length === 0} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Creating…" : "Create purchase order"}</button>
      </form>
    </Modal>
  );
}

function OrderDetailModal({ orgId, orderId, onClose, onChanged }) {
  const [po, setPo] = useState(null);
  const [acting, setActing] = useState("");
  const [error, setError] = useState("");
  const [receiveQty, setReceiveQty] = useState({});
  const [emailStatus, setEmailStatus] = useState("");
  const [editingItems, setEditingItems] = useState(false);
  const [draftItems, setDraftItems] = useState([]);

  const load = useCallback(async () => {
    try {
      setPo(await api(`/api/orgs/procurement/orders/${orderId}?orgId=${orgId}`));
    } catch (err) {
      setError(err.message);
    }
  }, [orgId, orderId]);

  useEffect(() => { load(); }, [load]);

  async function handleAction(action) {
    setActing(action);
    setError("");
    try {
      await api(`/api/orgs/procurement/orders/${orderId}/transition`, { method: "POST", body: JSON.stringify({ orgId, action }) });
      await load();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing("");
    }
  }

  async function handleReceive(itemIndex) {
    const quantity = Number(receiveQty[itemIndex]);
    if (!quantity || quantity <= 0) return;
    setActing(`receive-${itemIndex}`);
    setError("");
    try {
      await api(`/api/orgs/procurement/orders/${orderId}/receive`, { method: "POST", body: JSON.stringify({ orgId, receipts: [{ itemIndex, quantity }] }) });
      setReceiveQty((prev) => ({ ...prev, [itemIndex]: "" }));
      await load();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing("");
    }
  }

  async function handleEmail() {
    setActing("email");
    setError("");
    setEmailStatus("");
    try {
      const result = await api(`/api/orgs/procurement/orders/${orderId}/email`, { method: "POST", body: JSON.stringify({ orgId }) });
      setEmailStatus(result.sent ? `Sent to ${result.to}.` : `Not sent: ${result.reason || "email isn't set up yet"}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setActing("");
    }
  }

  function startEditingItems() {
    setDraftItems(po.items.map((it) => ({ ...it })));
    setEditingItems(true);
  }
  function updateDraftItem(i, field, value) {
    setDraftItems((prev) => prev.map((item, idx) => (idx === i ? { ...item, [field]: value } : item)));
  }
  const validDraftItems = draftItems.filter((it) => it.description.trim() && Number(it.quantity) > 0);

  async function handleSaveItems() {
    setActing("save-items");
    setError("");
    try {
      await api(`/api/orgs/procurement/orders/${orderId}/items`, {
        method: "PATCH",
        body: JSON.stringify({
          orgId,
          items: validDraftItems.map((it) => ({
            description: it.description.trim(), sku: it.sku || undefined,
            productId: it.productId || undefined, warehouseId: it.warehouseId || undefined,
            quantity: Number(it.quantity), unitPrice: it.unitPrice ? Number(it.unitPrice) : undefined,
          })),
        }),
      });
      setEditingItems(false);
      await load();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing("");
    }
  }

  if (!po) return <Modal title="Purchase order" onClose={onClose}>{error ? <p className="text-red-400 text-xs">{error}</p> : <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p>}</Modal>;

  const canReceive = ["ORDERED", "PARTIALLY_RECEIVED"].includes(po.status);
  const canEditItems = po.status === "DRAFT";

  return (
    <Modal title="Purchase order" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className={`inline-block text-[11px] font-bold uppercase px-2 py-0.5 rounded-full border ${PO_STATUS_STYLES[po.status]}`}>{po.status.replace("_", " ")}</span>
          <span className="text-[var(--inaya-text-muted)] text-[11px] font-mono">{po.currency}</span>
        </div>

        {editingItems ? (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Edit line items</p>
            {draftItems.map((item, i) => (
              <div key={i} className="grid grid-cols-[1fr_60px_70px] gap-1.5">
                <input aria-label="Description" value={item.description} onChange={(e) => updateDraftItem(i, "description", e.target.value)} placeholder="Description" className="bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" />
                <input aria-label="Qty" value={item.quantity} onChange={(e) => updateDraftItem(i, "quantity", e.target.value)} type="number" min="1" placeholder="Qty" className="bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" />
                <input aria-label="$/unit" value={item.unitPrice ?? ""} onChange={(e) => updateDraftItem(i, "unitPrice", e.target.value)} type="number" min="0" placeholder="$/unit" className="bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" />
              </div>
            ))}
            <button type="button" onClick={() => setDraftItems((prev) => [...prev, { description: "", quantity: 1, unitPrice: "" }])} className="text-[11px] font-bold text-[#00f2fe]">+ Add item</button>
            <div className="flex gap-1.5">
              <button onClick={handleSaveItems} disabled={!!acting || validDraftItems.length === 0} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-emerald-400/10 text-emerald-400 border border-emerald-400/30 disabled:opacity-40">{acting === "save-items" ? "…" : "Save items"}</button>
              <button onClick={() => setEditingItems(false)} disabled={!!acting} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)]">Cancel</button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {po.items.map((item, i) => (
              <div key={i} className="bg-black/20 border border-white/5 rounded-lg p-2.5">
                <p className="text-[var(--inaya-text-primary)] text-xs">{item.description}</p>
                <p className="text-[var(--inaya-text-muted)] text-[11px] font-mono mt-0.5">Qty {item.quantity}{item.unitPrice ? ` · $${item.unitPrice}/unit` : ""} · Received {item.receivedQuantity}/{item.quantity}</p>
                {canReceive && item.receivedQuantity < item.quantity && (
                  <div className="flex items-center gap-1.5 mt-1.5">
                    <input aria-label="Qty received" value={receiveQty[i] || ""} onChange={(e) => setReceiveQty((prev) => ({ ...prev, [i]: e.target.value }))} type="number" min="1" max={item.quantity - item.receivedQuantity} placeholder="Qty received" className="bg-black/45 border border-white/15 rounded-lg px-2 py-1 text-xs text-[var(--inaya-text-primary)] w-28" />
                    <button onClick={() => handleReceive(i)} disabled={!!acting} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-emerald-400/10 text-emerald-400 border border-emerald-400/30 disabled:opacity-40">
                      {acting === `receive-${i}` ? "…" : "Receive"}
                    </button>
                  </div>
                )}
              </div>
            ))}
            {canEditItems && <button onClick={startEditingItems} className="text-[11px] font-bold text-[#00f2fe]">Edit line items</button>}
          </div>
        )}

        <PoTotalsBreakdown currency={po.currency} totals={po} />
        <PoDetailsEditor orgId={orgId} po={po} onSaved={async () => { await load(); onChanged(); }} />
        <PoControls orgId={orgId} po={po} onChanged={async () => { await load(); onChanged(); }} />
        {["ORDERED", "PARTIALLY_RECEIVED"].includes(po.status) && <ReceiveWithProblems orgId={orgId} po={po} onDone={async () => { await load(); onChanged(); }} />}

        <div className="flex flex-wrap gap-1.5">
          {(PO_ACTIONS[po.status] || []).map(([action, label]) =>
            DESTRUCTIVE_ACTIONS.has(action) ? (
              <ConfirmButton key={action} onConfirm={() => handleAction(action)} disabled={!!acting} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10 disabled:opacity-40">
                {acting === action ? "…" : label}
              </ConfirmButton>
            ) : (
              <button key={action} onClick={() => handleAction(action)} disabled={!!acting} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10 disabled:opacity-40">
                {acting === action ? "…" : label}
              </button>
            )
          )}
          <button onClick={handleEmail} disabled={!!acting} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10 disabled:opacity-40">
            {acting === "email" ? "…" : "Email PO"}
          </button>
          <a href={`/api/orgs/procurement/orders/${orderId}/print?orgId=${orgId}`} target="_blank" rel="noreferrer" className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10">
            Print / Save as PDF
          </a>
          <WordCopyLink orgId={orgId} documentType="purchase_order" sourceId={orderId} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] hover:bg-white/10" />
        </div>
        {emailStatus && <p className="text-[#00f2fe] text-[11px] font-semibold">{emailStatus}</p>}
        {error && <p className="text-red-400 text-xs">{error}</p>}
      </div>
    </Modal>
  );
}

const fieldClass = "w-full bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab] disabled:opacity-40";

function PoExtrasFields({ idPrefix, currency, expectedDeliveryDate, onExpectedDeliveryDate, taxRate, onTaxRate, shippingCost, onShippingCost, moneyLocked = false, dateLocked = false }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
      <label htmlFor={`${idPrefix}-delivery`} className="text-[10px] text-[var(--inaya-text-muted)]">
        Expected delivery
        <input id={`${idPrefix}-delivery`} type="date" value={expectedDeliveryDate} disabled={dateLocked} onChange={(e) => onExpectedDeliveryDate(e.target.value)} className={`mt-1 ${fieldClass}`} />
      </label>
      <label htmlFor={`${idPrefix}-tax`} className="text-[10px] text-[var(--inaya-text-muted)]">
        Tax %
        <input aria-label="0" id={`${idPrefix}-tax`} type="number" min="0" max="100" step="0.01" value={taxRate} disabled={moneyLocked} onChange={(e) => onTaxRate(e.target.value)} placeholder="0" className={`mt-1 ${fieldClass}`} />
      </label>
      <label htmlFor={`${idPrefix}-shipping`} className="text-[10px] text-[var(--inaya-text-muted)]">
        Shipping ({currency})
        <input aria-label="0" id={`${idPrefix}-shipping`} type="number" min="0" step="0.01" value={shippingCost} disabled={moneyLocked} onChange={(e) => onShippingCost(e.target.value)} placeholder="0" className={`mt-1 ${fieldClass}`} />
      </label>
    </div>
  );
}

function PoTotalsBreakdown({ currency, totals }) {
  const money = (n) => `${currency} ${Number(n || 0).toFixed(2)}`;
  const hasExtras = totals.taxAmount > 0 || totals.shippingCost > 0;
  return (
    <div className="bg-black/20 border border-white/5 rounded-lg p-2.5 text-[11px] font-mono space-y-0.5">
      {hasExtras && (
        <>
          <div className="flex justify-between text-[var(--inaya-text-muted)]"><span>Subtotal</span><span className="tabular-nums">{money(totals.subtotal)}</span></div>
          {totals.taxAmount > 0 && <div className="flex justify-between text-[var(--inaya-text-muted)]"><span>Tax ({totals.taxRate}%)</span><span className="tabular-nums">{money(totals.taxAmount)}</span></div>}
          {totals.shippingCost > 0 && <div className="flex justify-between text-[var(--inaya-text-muted)]"><span>Shipping</span><span className="tabular-nums">{money(totals.shippingCost)}</span></div>}
        </>
      )}
      <div className="flex justify-between text-[var(--inaya-text-primary)] font-bold"><span>Total</span><span className="tabular-nums">{money(totals.total)}</span></div>
    </div>
  );
}

// Mirrors the server rule: tax/shipping change the approved total, so they
// are editable only while DRAFT; the delivery date until the PO is closed.
function PoDetailsEditor({ orgId, po, onSaved }) {
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState(po.expectedDeliveryDate || "");
  const [taxRate, setTaxRate] = useState(po.taxRate ? String(po.taxRate) : "");
  const [shippingCost, setShippingCost] = useState(po.shippingCost ? String(po.shippingCost) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setExpectedDeliveryDate(po.expectedDeliveryDate || "");
    setTaxRate(po.taxRate ? String(po.taxRate) : "");
    setShippingCost(po.shippingCost ? String(po.shippingCost) : "");
  }, [po]);

  const moneyLocked = po.status !== "DRAFT";
  const dateLocked = ["RECEIVED", "REJECTED", "CANCELLED"].includes(po.status);
  if (moneyLocked && dateLocked && !po.expectedDeliveryDate) return null;

  const changes = {};
  if (!dateLocked && expectedDeliveryDate !== (po.expectedDeliveryDate || "")) changes.expectedDeliveryDate = expectedDeliveryDate || null;
  if (!moneyLocked && taxRate !== (po.taxRate ? String(po.taxRate) : "")) changes.taxRate = taxRate === "" ? null : Number(taxRate);
  if (!moneyLocked && shippingCost !== (po.shippingCost ? String(po.shippingCost) : "")) changes.shippingCost = shippingCost === "" ? null : Number(shippingCost);
  const dirty = Object.keys(changes).length > 0;

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api(`/api/orgs/procurement/orders/${po.id}`, { method: "PATCH", body: JSON.stringify({ orgId, ...changes }) });
      await onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <PoExtrasFields
        idPrefix={`po-${po.id}`} currency={po.currency} moneyLocked={moneyLocked} dateLocked={dateLocked}
        expectedDeliveryDate={expectedDeliveryDate} onExpectedDeliveryDate={setExpectedDeliveryDate}
        taxRate={taxRate} onTaxRate={setTaxRate} shippingCost={shippingCost} onShippingCost={setShippingCost}
      />
      {moneyLocked && !dateLocked && <p className="text-[10px] text-[#8a96ab]">Tax and shipping are locked after submission because they change the approved total.</p>}
      {dirty && <button type="button" onClick={save} disabled={saving} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-emerald-400/10 text-emerald-400 border border-emerald-400/30 disabled:opacity-40">{saving ? "…" : "Save details"}</button>}
      {error && <p className="text-red-400 text-xs">{error}</p>}
    </div>
  );
}

// ============================================================
// PO / AR REPORTS
// ============================================================
const PO_REPORT_TYPES = [
  ["open-pos", "Open POs"], ["closed-pos", "Closed POs"],
  ["po-by-vendor", "POs by vendor"], ["po-by-department", "POs by department"],
  ["ar-payment-history", "AR payment history"],
];

function PoReportsTab({ orgId }) {
  const [type, setType] = useState("open-pos");
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/procurement/reports?orgId=${orgId}&type=${type}&format=json`).then(setReport).catch((err) => setError(err.message));
  }, [orgId, type]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <select value={type} onChange={(e) => setType(e.target.value)} className="bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          {PO_REPORT_TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <a
          href={`/api/orgs/procurement/reports?orgId=${orgId}&type=${type}&format=csv`}
          download
          className="text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg"
        >↓ Download CSV</a>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!report ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : report.rows.length === 0 ? (
          <EmptyState compact icon="📊" description="No data for this report yet." />
        ) : (
          <div className="space-y-3">
            <p className="text-[var(--inaya-text-primary)] text-sm font-mono tabular-nums">{report.count} record{report.count === 1 ? "" : "s"}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-[var(--inaya-text-muted)] uppercase text-[10px]">{Object.keys(report.rows[0]).map((k) => <th key={k} className="text-left py-1.5 pr-4 font-bold">{k}</th>)}</tr></thead>
                <tbody>
                  {report.rows.map((row, i) => (
                    <tr key={i} className="border-t border-white/5">
                      {Object.values(row).map((v, j) => <td key={j} className="py-1.5 pr-4 text-[var(--inaya-text-primary)] font-mono">{String(v)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


// Receiving with problems (Inaya Commerce Phase 3, Master SOW 7.9): damaged units (optionally held in the quarantine
// location for a supplier return), discrepancy notes and the supplier's packing slip, on top of the normal receipt.
function ReceiveWithProblems({ orgId, po, onDone }) {
  const [open, setOpen] = useState(false); const [rows, setRows] = useState(() => po.items.map(() => ({ received: "", damaged: "", toQuarantine: true }))); const [note, setNote] = useState(""); const [type, setType] = useState("DAMAGED"); const [slip, setSlip] = useState([]); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const fld = "w-full bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]";
  if (!open) return <button onClick={() => setOpen(true)} className="py-2 px-3 rounded-xl text-[11px] font-bold uppercase bg-white/5 border border-white/10 text-[var(--inaya-text-muted)]">Receive with problems (damaged / wrong / short)</button>;
  return <div className="space-y-2 border-t border-white/5 pt-3 text-xs">
    {po.items.map((it, i) => <div key={i} className="grid grid-cols-[1fr_70px_70px_auto] gap-1.5 items-center"><span className="text-[var(--inaya-text-primary)]">{it.description} <span className="text-[var(--inaya-text-muted)]">({(it.receivedQuantity || 0)}/{it.quantity})</span></span>
      <input aria-label={`Good units ${it.description}`} className={fld} type="number" min="0" placeholder="good" value={rows[i].received} onChange={(e) => setRows(rows.map((r, k) => (k === i ? { ...r, received: e.target.value } : r)))} />
      <input aria-label={`Damaged units ${it.description}`} className={fld} type="number" min="0" placeholder="damaged" value={rows[i].damaged} onChange={(e) => setRows(rows.map((r, k) => (k === i ? { ...r, damaged: e.target.value } : r)))} />
      <label className="text-[var(--inaya-text-muted)] flex items-center gap-1"><input type="checkbox" checked={rows[i].toQuarantine} onChange={(e) => setRows(rows.map((r, k) => (k === i ? { ...r, toQuarantine: e.target.checked } : r)))} />quarantine</label></div>)}
    <div className="grid grid-cols-[130px_1fr] gap-1.5"><select aria-label="Problem type" className={fld} value={type} onChange={(e) => setType(e.target.value)}><option value="DAMAGED">Damaged</option><option value="WRONG_ITEM">Wrong item</option><option value="SHORT">Short</option><option value="OTHER">Other</option></select><input aria-label="Problem note" className={fld} placeholder="What was wrong?" value={note} onChange={(e) => setNote(e.target.value)} /></div>
    <PickField label="Packing slip (optional)" orgId={orgId} value={slip} onChange={setSlip} />
    {err && <p className="text-red-400">{err}</p>}
    <button disabled={busy} className="py-2 px-3 rounded-xl text-[11px] font-bold uppercase bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40" onClick={async () => {
      setBusy(true); setErr("");
      try {
        const receipts = rows.map((r, i) => ({ itemIndex: i, quantity: Number(r.received) || 0, damaged: Number(r.damaged) || 0, toQuarantine: r.toQuarantine })).filter((r) => r.quantity > 0 || r.damaged > 0);
        const res = await fetch(`/api/orgs/procurement/orders/${po.id}/receive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, receipts, discrepancies: note ? [{ type, note }] : [], packingSlipDocumentId: slip[0]?.id || null }) });
        const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || "Could not receive.");
        setOpen(false); onDone();
      } catch (e) { setErr(e.message); } finally { setBusy(false); }
    }}>Record receipt</button>
  </div>;
}

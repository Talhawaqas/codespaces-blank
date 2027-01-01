"use client";

// src/components/business/HRView.js
//
// HR tab (Phase 5) — Employees / Leave / Department Managers, backed by
// /api/orgs/hr/*. Same self-contained-view pattern as FinanceView. Any
// member can see their OWN employee record and their own leave requests
// (self-service, the SOW's "Employee" role) even with no HR access — the
// server enforces this via getAccessibleScope()/isSelfEmployeeRecord(),
// this view just renders whatever the API returns.
//
// Carries the same "Testnet / Beta" badge FinanceView does (SOW §8).

import { useState, useEffect, useCallback } from "react";
import EmptyState from "../EmptyState";
import { uploadDocumentFile, abandonChunkedUpload } from "../viewer/documentFiles";
import ConfirmButton from "./ConfirmButton";
import { useErpSection, useErpTabsHidden, useErpCreate } from "./erp/ErpNavContext";
import SectionTabs from "./ui/SectionTabs";
import { CustomFieldsSection } from "./CustomFields";
import { useTerms } from "../../lib/customization/client";
import { showDay } from "../../lib/calendar-day.js";
import Shown from "./Shown";
import Modal from "./ui/Modal.js";

const DESTRUCTIVE_ACTIONS = new Set(["terminate", "reject", "cancel"]);

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

const STATUS_COLORS = {
  ONBOARDING: "bg-[#00f2fe]/10 text-[#00f2fe] border-[#00f2fe]/30",
  ACTIVE: "bg-emerald-400/10 text-emerald-400 border-emerald-400/30",
  ON_LEAVE: "bg-amber-400/10 text-amber-400 border-amber-400/30",
  TERMINATED: "bg-white/5 text-[var(--inaya-text-muted)] border-white/10",
  PENDING: "bg-amber-400/10 text-amber-400 border-amber-400/30",
  APPROVED: "bg-emerald-400/10 text-emerald-400 border-emerald-400/30",
  REJECTED: "bg-red-400/10 text-red-400 border-red-400/30",
  CANCELLED: "bg-white/5 text-[var(--inaya-text-muted)] border-white/10",
};
function StatusBadge({ status }) {
  return <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${STATUS_COLORS[status] || "bg-white/10 text-[var(--inaya-text-primary)] border-white/15"}`}>{status?.replace(/_/g, " ")}</span>;
}

export default function HRView({ orgId, email }) {
  const tw = useTerms(); // Customization Studio: the company's own words
  const [tab, setTab] = useErpSection("employees", ["employees", "leave", "managers", "orgChart", "onboarding"]);
  const tabsHidden = useErpTabsHidden();
  const [departments, setDepartments] = useState([]);
  const [departmentsError, setDepartmentsError] = useState("");

  useEffect(() => {
    api(`/api/orgs/departments?orgId=${orgId}`).then((d) => { setDepartments(d.departments); setDepartmentsError(""); }).catch((err) => setDepartmentsError(`Couldn't load departments: ${err.message}`));
  }, [orgId]);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 flex-wrap">
        {!tabsHidden && (
          <SectionTabs tabs={[["employees", tw("employee", "Employees", { plural: true })], ["leave", "Leave"], ["managers", "Department Managers"], ["orgChart", "Org Chart"], ["onboarding", "Onboarding"]]} main={["employees", "leave"]} value={tab} onChange={setTab} />
        )}
        <span className="text-[10px] font-bold uppercase px-2.5 py-1 rounded-full border bg-amber-400/10 text-amber-400 border-amber-400/30">Testnet / Beta</span>
      </div>
      {departmentsError && <p className="text-red-400 text-xs">{departmentsError}</p>}
      {tab === "employees" && <EmployeesTab orgId={orgId} email={email} departments={departments} />}
      {tab === "leave" && <LeaveTab orgId={orgId} email={email} />}
      {tab === "managers" && <ManagersTab orgId={orgId} departments={departments} />}
      {tab === "orgChart" && <OrgChartTab orgId={orgId} departments={departments} />}
      {tab === "onboarding" && <OnboardingTemplateTab orgId={orgId} />}
    </div>
  );
}

// ============================================================
// EMPLOYEES
// ============================================================
function EmployeesTab({ orgId, email, departments }) {
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useErpCreate("employees", () => setShowCreate(true));
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      setEmployees((await api(`/api/orgs/hr/employees?orgId=${orgId}`)).employees);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  const filtered = (employees || []).filter((emp) => !search.trim() || emp.fullName.toLowerCase().includes(search.trim().toLowerCase()) || (emp.jobTitle || "").toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input aria-label="Search employees" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employees…" className="bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab] w-56" />
        <button onClick={() => setShowCreate(true)} className="ml-auto text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg">+ New employee</button>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!employees ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : employees.length === 0 ? (
          <EmptyState compact icon="🧑‍💼" description="No employee records visible yet." ctaLabel="Create one" onCta={() => setShowCreate(true)} />
        ) : filtered.length === 0 ? (
          <p className="text-[var(--inaya-text-muted)] text-xs">No employees match "{search}".</p>
        ) : (
          <div className="space-y-2">
            <Shown rows={filtered}>{(emp) => (
              <button key={emp.id} onClick={() => setSelected(emp)} className="w-full flex items-center justify-between gap-3 bg-black/20 border border-white/5 rounded-lg p-3 text-left hover:bg-white/5">
                <div className="min-w-0">
                  <span className="text-[var(--inaya-text-primary)] text-sm">{emp.fullName}</span>
                  {emp.jobTitle && <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono mt-0.5">{emp.jobTitle}</p>}
                </div>
                <StatusBadge status={emp.employmentStatus} />
              </button>
            )}</Shown>
          </div>
        )}
      </div>
      {showCreate && <CreateEmployeeModal orgId={orgId} departments={departments} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
      {selected && <EmployeeDetailModal orgId={orgId} email={email} employee={selected} employees={employees || []} onClose={() => setSelected(null)} onChanged={() => { load(); setSelected(null); }} onRefresh={load} />}
    </div>
  );
}

function CreateEmployeeModal({ orgId, departments, onClose, onCreated }) {
  const [departmentId, setDepartmentId] = useState("");
  const [fullName, setFullName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [joiningDate, setJoiningDate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!departmentId || !fullName.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/hr/employees", {
        method: "POST",
        body: JSON.stringify({ orgId, departmentId, fullName: fullName.trim(), jobTitle: jobTitle.trim() || undefined, memberEmail: memberEmail.trim() || undefined, joiningDate: joiningDate || undefined }),
      });
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="New employee" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Department <span className="text-red-400">*</span></span><select aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">Department…</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Full name <span className="text-red-400">*</span></span><input aria-label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Job title (optional)</span><input aria-label="Job title (optional)" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Linked workspace login (optional)</span><input aria-label="Linked workspace login (optional)" value={memberEmail} onChange={(e) => setMemberEmail(e.target.value)} type="email" className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Joining date</span><input value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} type="date" className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)]" /></label>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        <button disabled={submitting || !departmentId || !fullName.trim()} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Creating…" : "Create employee"}</button>
      </form>
    </Modal>
  );
}

const EMPLOYEE_ACTIONS = {
  ONBOARDING: [["activate", "Activate"]],
  ACTIVE: [["placeOnLeave", "Place on leave"], ["terminate", "Terminate"]],
  ON_LEAVE: [["returnFromLeave", "Return from leave"], ["terminate", "Terminate"]],
};

function EmployeeDetailModal({ orgId, email, employee, employees = [], onClose, onChanged, onRefresh }) {
  const [balance, setBalance] = useState(null);
  const [attachments, setAttachments] = useState(null);
  const [submitting, setSubmitting] = useState(null);
  const [error, setError] = useState("");
  const [file, setFile] = useState(null);
  const [passkey, setPasskey] = useState("");
  const [uploading, setUploading] = useState(false);

  const isSelf = employee.memberEmail === email;

  const loadExtras = useCallback(async () => {
    try {
      setBalance(await api(`/api/orgs/hr/employees/${employee.id}/leave-balance?orgId=${orgId}`));
    } catch { setBalance(null); }
    try {
      setAttachments((await api(`/api/orgs/hr/employees/${employee.id}/attachments?orgId=${orgId}`)).attachments);
    } catch { setAttachments([]); }
  }, [orgId, employee.id]);

  useEffect(() => { loadExtras(); }, [loadExtras]);

  async function handleAction(action) {
    setSubmitting(action);
    setError("");
    try {
      await api(`/api/orgs/hr/employees/${employee.id}/transition`, { method: "POST", body: JSON.stringify({ orgId, action }) });
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(null);
    }
  }

  async function handleUploadDoc(e) {
    e.preventDefault();
    if (!file || !passkey) return;
    setUploading(true);
    setError("");
    try {
      // Same encrypted upload as Documents (chunked format; documentFiles.js). If recording it fails, the stored pieces are removed.
      const { fileHash, sizeBytes, cidAlpha, cidBeta, chunkedUploadToken } = await uploadDocumentFile(file, passkey, { orgId });
      try {
        await api(`/api/orgs/hr/employees/${employee.id}/attachments`, { method: "POST", body: JSON.stringify({ orgId, filename: file.name, fileHash, sizeBytes, cidAlpha, cidBeta, chunkedUploadToken }) });
      } catch (err) { abandonChunkedUpload(orgId, chunkedUploadToken); throw err; }
      setFile(null);
      setPasskey("");
      await loadExtras();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <Modal title={employee.fullName} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <StatusBadge status={employee.employmentStatus} />
          {isSelf && <span className="text-[10px] font-bold uppercase text-[#00f2fe]">You</span>}
        </div>
        {employee.jobTitle && <p className="text-[var(--inaya-text-primary)] text-sm">{employee.jobTitle}</p>}
        <p className="text-[12px] font-mono text-[var(--inaya-text-muted)]">Joined {new Date(employee.joiningDate).toLocaleDateString()}</p>
        {(employee.contactEmail || employee.memberEmail) && <p className="text-xs text-[var(--inaya-text-primary)] break-all"><span className="text-[var(--inaya-text-muted)]">Email: </span><a className="underline" href={`mailto:${employee.contactEmail || employee.memberEmail}`}>{employee.contactEmail || employee.memberEmail}</a></p>}
        {employee.contactPhone && <p className="text-xs text-[var(--inaya-text-primary)]"><span className="text-[var(--inaya-text-muted)]">Phone: </span><a className="underline" href={`tel:${String(employee.contactPhone).replace(/[^+\d]/g, "")}`}>{employee.contactPhone}</a></p>}

        {balance && (
          <div className="border-t border-white/5 pt-3 flex items-center justify-between text-xs">
            <span className="text-[var(--inaya-text-muted)] uppercase font-bold">Leave balance</span>
            <span className="text-[var(--inaya-text-primary)] font-mono tabular-nums">{balance.remainingDays} / {balance.allocationDays} days</span>
          </div>
        )}

        {(EMPLOYEE_ACTIONS[employee.employmentStatus] || []).length > 0 && (
          <div className="flex gap-2 border-t border-white/5 pt-3">
            {EMPLOYEE_ACTIONS[employee.employmentStatus].map(([action, label]) =>
              DESTRUCTIVE_ACTIONS.has(action) ? (
                <ConfirmButton key={action} disabled={!!submitting} onConfirm={() => handleAction(action)} className="flex-1 py-2 rounded-lg text-xs font-bold uppercase bg-white/10 text-[var(--inaya-text-primary)] hover:bg-white/15 disabled:opacity-40">
                  {submitting === action ? "…" : label}
                </ConfirmButton>
              ) : (
                <button key={action} disabled={!!submitting} onClick={() => handleAction(action)} className="flex-1 py-2 rounded-lg text-xs font-bold uppercase bg-white/10 text-[var(--inaya-text-primary)] hover:bg-white/15 disabled:opacity-40">
                  {submitting === action ? "…" : label}
                </button>
              )
            )}
          </div>
        )}
        {error && <p className="text-red-400 text-xs">{error}</p>}

        <EmployeeStructure orgId={orgId} employee={employee} employees={employees} onRefresh={onRefresh} />

        <div className="space-y-2 border-t border-white/5 pt-3">
          <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Documents</p>
          {attachments && attachments.length > 0 && (
            <div className="space-y-1">
              {attachments.map((a) => <p key={a.id} className="text-xs text-[var(--inaya-text-primary)] truncate">📎 {a.filename}</p>)}
            </div>
          )}
          {attachments && attachments.length === 0 && <p className="text-[#8a96ab] text-xs italic">No documents yet.</p>}
          <form onSubmit={handleUploadDoc} className="space-y-1.5">
            <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full text-[11px] text-slate-400 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-[11px] file:font-bold file:bg-[#00f2fe]/10 file:text-[#00f2fe]" />
            <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Encryption passkey</span><input aria-label="Encryption passkey" type="password" value={passkey} onChange={(e) => setPasskey(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" /></label>
            <button disabled={uploading || !file || !passkey} className="w-full py-1.5 rounded-lg text-[11px] font-bold uppercase bg-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40">{uploading ? "Uploading…" : "Upload document"}</button>
          </form>
        </div>
        <CustomFieldsSection orgId={orgId} entity="employee" recordId={employee.id} />
      </div>
    </Modal>
  );
}

// Reporting line + onboarding checklist. The checklist endpoint's canEdit is
// the same rule the server applies to employee edits (HR with department
// access), so edit controls only appear for people who can actually use them.
function EmployeeStructure({ orgId, employee, employees, onRefresh }) {
  const [checklist, setChecklist] = useState(null);
  const [managerId, setManagerId] = useState(employee.managerEmployeeId || "");
  const [savedManagerId, setSavedManagerId] = useState(employee.managerEmployeeId || "");
  const [newItem, setNewItem] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/hr/employees/${employee.id}/onboarding?orgId=${orgId}`).then(setChecklist).catch((err) => setError(err.message));
  }, [orgId, employee.id]);

  const canEdit = !!checklist?.canEdit;
  const managerName = employees.find((e) => e.id === savedManagerId)?.fullName;
  const managerOptions = employees.filter((e) => e.id !== employee.id && e.employmentStatus !== "TERMINATED");

  async function run(label, fn) {
    setBusy(label); setError("");
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(""); }
  }

  const saveManager = () => run("manager", async () => {
    await api(`/api/orgs/hr/employees/${employee.id}`, { method: "PATCH", body: JSON.stringify({ orgId, managerEmployeeId: managerId || null }) });
    setSavedManagerId(managerId);
    onRefresh?.();
  });
  const toggleItem = (item) => run(item.id, async () => {
    const result = await api(`/api/orgs/hr/employees/${employee.id}/onboarding`, { method: "PATCH", body: JSON.stringify({ orgId, itemId: item.id, done: !item.done }) });
    setChecklist((c) => ({ ...c, ...result }));
  });
  const addItem = (e) => {
    e.preventDefault();
    if (!newItem.trim()) return;
    run("add", async () => {
      const result = await api(`/api/orgs/hr/employees/${employee.id}/onboarding`, { method: "POST", body: JSON.stringify({ orgId, title: newItem.trim() }) });
      setChecklist((c) => ({ ...c, ...result }));
      setNewItem("");
    });
  };

  const showChecklist = checklist && (checklist.items.length > 0 || employee.employmentStatus === "ONBOARDING");

  return (
    <div className="space-y-3 border-t border-white/5 pt-3">
      <div className="space-y-1.5">
        <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Reports to</p>
        {canEdit ? (
          <div className="flex gap-2">
            <label htmlFor={`manager-${employee.id}`} className="sr-only">Manager</label>
            <select aria-label="Manager" id={`manager-${employee.id}`} value={managerId} onChange={(e) => setManagerId(e.target.value)} className="flex-1 min-w-0 bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-[var(--inaya-text-primary)]">
              <option value="">No manager</option>
              {managerOptions.map((e) => <option key={e.id} value={e.id}>{e.fullName}{e.jobTitle ? ` — ${e.jobTitle}` : ""}</option>)}
            </select>
            {managerId !== savedManagerId && <button type="button" onClick={saveManager} disabled={!!busy} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40">{busy === "manager" ? "…" : "Save"}</button>}
          </div>
        ) : (
          <p className="text-xs text-[var(--inaya-text-primary)]">{managerName || (savedManagerId ? "Someone outside your view" : "No manager set")}</p>
        )}
      </div>

      {showChecklist && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Onboarding checklist</p>
            <span className="text-[11px] font-mono tabular-nums text-[var(--inaya-text-muted)]">{checklist.done}/{checklist.total}</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div className="h-full bg-emerald-400" style={{ width: `${checklist.total ? (checklist.done / checklist.total) * 100 : 0}%` }} />
          </div>
          <div className="space-y-1">
            {checklist.items.map((item) => (
              <label key={item.id} className="flex items-center gap-2 text-xs text-[var(--inaya-text-primary)]">
                <input type="checkbox" checked={item.done} disabled={!canEdit || !!busy} onChange={() => toggleItem(item)} />
                <span className={item.done ? "line-through text-[var(--inaya-text-muted)]" : ""}>{item.title}</span>
              </label>
            ))}
          </div>
          {canEdit && (
            <form onSubmit={addItem} className="flex gap-2">
              <label htmlFor={`onboard-add-${employee.id}`} className="sr-only">New checklist item</label>
              <input aria-label="Add an item for this person" id={`onboard-add-${employee.id}`} value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Add an item for this person" className="flex-1 min-w-0 bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" />
              <button disabled={!!busy || !newItem.trim()} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40">{busy === "add" ? "…" : "Add"}</button>
            </form>
          )}
          {checklist.complete && employee.employmentStatus === "ONBOARDING" && (
            <p className="text-emerald-400 text-xs">All onboarding items are done — use Activate above when you&apos;re ready.</p>
          )}
        </div>
      )}
      {error && <p className="text-red-400 text-xs">{error}</p>}
    </div>
  );
}

// ============================================================
// ORG CHART
// ============================================================
function OrgChartNode({ node, departmentName, depth }) {
  const [open, setOpen] = useState(depth < 2);
  const hasReports = node.reports.length > 0;
  return (
    <div>
      <div className="flex items-center gap-2 py-1" style={{ paddingLeft: depth * 18 }}>
        {hasReports ? (
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${node.fullName}'s reports`} className="w-5 h-5 shrink-0 rounded text-[11px] text-[var(--inaya-text-muted)] hover:bg-white/10">{open ? "▾" : "▸"}</button>
        ) : <span className="w-5 shrink-0" />}
        <div className="min-w-0 flex-1 bg-black/20 border border-white/5 rounded-lg px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-[var(--inaya-text-primary)] truncate">{node.fullName}</span>
            <StatusBadge status={node.employmentStatus} />
          </div>
          <p className="text-[11px] font-mono text-[var(--inaya-text-muted)] truncate">
            {[node.jobTitle, departmentName(node.departmentId)].filter(Boolean).join(" · ")}
            {hasReports ? ` · ${node.reports.length} direct report${node.reports.length === 1 ? "" : "s"}` : ""}
          </p>
        </div>
      </div>
      {open && node.reports.map((child) => <OrgChartNode key={child.id} node={child} departmentName={departmentName} depth={depth + 1} />)}
    </div>
  );
}

function OrgChartTab({ orgId, departments }) {
  const [chart, setChart] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/hr/org-chart?orgId=${orgId}`).then(setChart).catch((err) => setError(err.message));
  }, [orgId]);

  const deptName = (id) => departments.find((d) => d.id === id)?.name || null;

  return (
    <div className="space-y-3">
      <p className="text-[12px] text-[var(--inaya-text-muted)]">Reporting lines for the employees you can see. Set someone&apos;s manager from their employee record.</p>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5 overflow-x-auto">
        {!chart && !error ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : chart && chart.roots.length === 0 ? (
          <EmptyState compact icon="🌳" description="No employee records visible yet." />
        ) : chart && (
          <div className="min-w-[280px]">
            {chart.roots.map((root) => <OrgChartNode key={root.id} node={root} departmentName={deptName} depth={0} />)}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// ONBOARDING TEMPLATE
// ============================================================
function OnboardingTemplateTab({ orgId }) {
  const [template, setTemplate] = useState(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/hr/onboarding-template?orgId=${orgId}`)
      .then((t) => { setTemplate(t); setDraft(t.items.join("\n")); })
      .catch((err) => setError(err.message));
  }, [orgId]);

  async function save() {
    setSaving(true); setError(""); setMessage("");
    try {
      const t = await api("/api/orgs/hr/onboarding-template", { method: "PUT", body: JSON.stringify({ orgId, items: draft.split("\n") }) });
      setTemplate(t);
      setDraft(t.items.join("\n"));
      setMessage("Saved. New hires get this checklist; existing checklists aren't changed.");
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <div className="space-y-3">
      <p className="text-[12px] text-[var(--inaya-text-muted)]">The checklist every new employee starts with. One item per line.{template?.isDefault ? " You're seeing the default — edit it to make it yours." : ""}</p>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      {template && (
        <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5 space-y-3">
          <label htmlFor="onboarding-template" className="sr-only">Onboarding checklist items, one per line</label>
          <textarea id="onboarding-template" value={draft} onChange={(e) => setDraft(e.target.value)} rows={8} className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] resize-y" />
          <div className="flex items-center gap-3">
            <button type="button" onClick={save} disabled={saving || draft.trim() === template.items.join("\n")} className="text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg disabled:opacity-40">{saving ? "Saving…" : "Save checklist"}</button>
            {message && <p className="text-emerald-400 text-xs">{message}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// LEAVE
// ============================================================
function LeaveTab({ orgId, email }) {
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useErpCreate("leave", () => setShowCreate(true));
  const [acting, setActing] = useState(null);

  const load = useCallback(async () => {
    try {
      setRequests((await api(`/api/orgs/hr/leave-requests?orgId=${orgId}`)).leaveRequests);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function handleAction(id, action) {
    setActing(`${id}:${action}`);
    setError("");
    try {
      await api(`/api/orgs/hr/leave-requests/${id}/transition`, { method: "POST", body: JSON.stringify({ orgId, action }) });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center">
        <button onClick={() => setShowCreate(true)} className="ml-auto text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg">+ Request leave</button>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!requests ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : requests.length === 0 ? (
          <EmptyState compact icon="🌴" description="No leave requests yet." ctaLabel="Request leave" onCta={() => setShowCreate(true)} />
        ) : (
          <div className="space-y-2">
            {requests.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 bg-black/20 border border-white/5 rounded-lg p-3">
                <div className="min-w-0">
                  <span className="text-[var(--inaya-text-primary)] text-sm">{r.leaveType}</span>
                  <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono mt-0.5">{showDay(r.startDate)} – {showDay(r.endDate)}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <StatusBadge status={r.status} />
                  {r.status === "PENDING" && (
                    <>
                      <button onClick={() => handleAction(r.id, "approve")} disabled={!!acting} className="text-[11px] font-bold uppercase text-emerald-400 bg-emerald-400/10 border border-emerald-400/30 px-2 py-1 rounded-lg disabled:opacity-40">✓</button>
                      <ConfirmButton onConfirm={() => handleAction(r.id, "reject")} disabled={!!acting} className="text-[11px] font-bold uppercase text-red-400 bg-red-400/10 border border-red-400/30 px-2 py-1 rounded-lg disabled:opacity-40">✕</ConfirmButton>
                      <ConfirmButton onConfirm={() => handleAction(r.id, "cancel")} disabled={!!acting} className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)] bg-white/5 border border-white/15 px-2 py-1 rounded-lg disabled:opacity-40">Cancel</ConfirmButton>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {showCreate && <CreateLeaveModal orgId={orgId} email={email} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
    </div>
  );
}

function CreateLeaveModal({ orgId, email, onClose, onCreated }) {
  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useState("");
  const [leaveType, setLeaveType] = useState("ANNUAL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/hr/employees?orgId=${orgId}`).then((d) => {
      setEmployees(d.employees);
      const self = d.employees.find((e) => e.memberEmail === email);
      if (self) setEmployeeId(self.id);
    }).catch((err) => setError(`Couldn't load employees: ${err.message}`));
  }, [orgId, email]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!employeeId || !startDate || !endDate) return;
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/hr/leave-requests", {
        method: "POST",
        body: JSON.stringify({ orgId, employeeId, leaveType, startDate, endDate, reason: reason.trim() || undefined }),
      });
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Request leave" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Employee <span className="text-red-400">*</span></span><select aria-label="Employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">Employee…</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.fullName}{emp.memberEmail === email ? " (you)" : ""}</option>)}
        </select></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Type of leave</span><select value={leaveType} onChange={(e) => setLeaveType(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="ANNUAL">Annual</option>
          <option value="SICK">Sick</option>
          <option value="UNPAID">Unpaid</option>
          <option value="OTHER">Other</option>
        </select></label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">First day <span className="text-red-400">*</span></span><input value={startDate} onChange={(e) => setStartDate(e.target.value)} type="date" required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]" /></label>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Last day <span className="text-red-400">*</span></span><input value={endDate} onChange={(e) => setEndDate(e.target.value)} type="date" required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]" /></label>
        </div>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Reason (optional)</span><textarea aria-label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        <button disabled={submitting || !employeeId || !startDate || !endDate} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Submitting…" : "Submit request"}</button>
      </form>
    </Modal>
  );
}

// ============================================================
// DEPARTMENT MANAGERS
// ============================================================
function ManagersTab({ orgId, departments }) {
  const [assigning, setAssigning] = useState(null);
  const [memberEmail, setMemberEmail] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function handleAssign(departmentId) {
    const targetEmail = (memberEmail[departmentId] || "").trim();
    if (!targetEmail) return;
    setAssigning(departmentId);
    setError("");
    setNotice("");
    try {
      await api(`/api/orgs/hr/departments/${departmentId}/manager`, { method: "POST", body: JSON.stringify({ orgId, memberEmail: targetEmail }) });
      setNotice(`${targetEmail} is now a Department Manager for this department.`);
      setMemberEmail((m) => ({ ...m, [departmentId]: "" }));
    } catch (err) {
      setError(err.message);
    } finally {
      setAssigning(null);
    }
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-red-400 text-xs">{error}</p>}
      {notice && <p className="text-emerald-400 text-xs">{notice}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {departments.length === 0 ? (
          <EmptyState compact icon="🏢" description="No departments yet." />
        ) : (
          <div className="space-y-3">
            {departments.map((d) => (
              <div key={d.id} className="bg-black/20 border border-white/5 rounded-lg p-3 space-y-2">
                <span className="text-[var(--inaya-text-primary)] text-sm">{d.name}</span>
                <div className="flex gap-2">
                  <input aria-label="Member email"
                    value={memberEmail[d.id] || ""}
                    onChange={(e) => setMemberEmail((m) => ({ ...m, [d.id]: e.target.value }))}
                    type="email"
                    placeholder="Member email"
                    className="flex-1 bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]"
                  />
                  <button onClick={() => handleAssign(d.id)} disabled={assigning === d.id || !(memberEmail[d.id] || "").trim()} className="text-[11px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3 py-1.5 rounded-lg disabled:opacity-40">
                    {assigning === d.id ? "…" : "Assign manager"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="text-[#8a96ab] text-[11px]">Department Managers get read access to employee records in their assigned department, without full HR access org-wide.</p>
    </div>
  );
}


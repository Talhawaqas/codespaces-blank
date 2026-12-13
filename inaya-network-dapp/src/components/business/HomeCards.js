"use client";

// src/components/business/HomeCards.js -- the Home cards a company picks in Customization Studio → Workspace.
// Shown only once the company has published a Studio kit (until then Home stays exactly as it was). Cards appear in the
// order the company chose. Every card uses data the member can already see; a card whose data the member cannot read
// (for example sales for someone without Point of Sale access) is simply left out, never shown as an error.
// "Key numbers" is the tile row and "Team activity" is the What Changed card, both in OsHomeView.
import { useEffect, useState } from "react";
import { formatCurrency } from "../../lib/format";

const card = "bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl p-4 space-y-2 min-w-0";
const head = "flex items-center justify-between gap-2";
const titleCls = "text-xs font-bold uppercase tracking-wide text-[var(--inaya-text-muted)]";
const linkCls = "text-[12px] font-semibold text-[var(--inaya-accent)] min-h-[32px] px-1";
const row = "w-full flex items-center justify-between gap-2 px-2 py-2 rounded-lg hover:bg-[var(--inaya-overlay-5)] text-left text-[13px] text-[var(--inaya-text-primary)]";
const muted = "text-[12px] text-[var(--inaya-text-muted)]";
export const CARD_WIDGETS = ["pendingApprovals", "recentDocuments", "tasks", "salesToday", "lowStock", "cashPosition", "calendar"];

function Card({ title, action, onAction, children, id }) {
  return (
    <section aria-labelledby={`hc-${id}`} className={card}>
      <div className={head}><h3 id={`hc-${id}`} className={titleCls}>{title}</h3>{action && <button type="button" onClick={onAction} className={linkCls}>{action} →</button>}</div>
      {children}
    </section>
  );
}
const localMidnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

export default function HomeCards({ orgId, widgets, dashboard, lowStock, invoices, onNavigate, t }) {
  const want = (widgets || []).filter((w) => CARD_WIDGETS.includes(w));
  const [sales, setSales] = useState(undefined); const [appts, setAppts] = useState(undefined);
  const needSales = want.includes("salesToday"); const needCal = want.includes("calendar");
  useEffect(() => {
    if (!orgId) return;
    const from = localMidnight().toISOString(); const to = new Date(localMidnight().getTime() + 86400000).toISOString();
    const get = (u) => fetch(u, { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (needSales) get(`/api/orgs/commerce/reports?orgId=${orgId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date().toISOString())}`).then((d) => setSales(d?.totals ? d : null));
    if (needCal) get(`/api/orgs/appointments/appointments?orgId=${orgId}&scope=mine&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).then((d) => setAppts(Array.isArray(d?.appointments) ? d.appointments.filter((a) => !["CANCELLED", "NO_SHOW"].includes(a.status)) : null));
  }, [orgId, needSales, needCal]);
  if (!want.length) return null;

  const cards = { pendingApprovals: () => {
    if (!dashboard) return null;
    const docs = dashboard.pendingApprovals || [];
    const other = [["purchase requests", dashboard.procurementSummary?.pendingRequestApprovals], ["purchase orders", dashboard.procurementSummary?.pendingOrderApprovals], ["expenses", dashboard.financeSummary?.pendingExpenseApprovals], ["leave requests", dashboard.hrSummary?.pendingLeaveRequests]].filter(([, n]) => n > 0);
    return (
      <Card id="approvals" title="Waiting for approval" action="Open" onAction={() => onNavigate("approvals")}>
        {docs.length === 0 && other.length === 0 ? <p className={muted}>Nothing is waiting for approval.</p> : (
          <ul className="space-y-0.5">
            {docs.slice(0, 3).map((d) => <li key={d.id}><button type="button" className={row} onClick={() => onNavigate("documents", { deptId: d.departmentId, projectId: d.projectId })}><span className="truncate">{d.filename}</span><span className={muted}>{d.projectName}</span></button></li>)}
            {docs.length > 3 && <li className={`${muted} px-2`}>and {docs.length - 3} more document{docs.length - 3 === 1 ? "" : "s"}</li>}
            {other.map(([k, n]) => <li key={k} className="px-2 py-1 text-[13px]">{n} {k}</li>)}
          </ul>
        )}
      </Card>
    );
  }, recentDocuments: () => {
    if (!dashboard) return null;
    const docs = dashboard.recentDocuments || [];
    return (
      <Card id="docs" title="Recent documents" action="All documents" onAction={() => onNavigate("documents")}>
        {docs.length === 0 ? <p className={muted}>No documents yet.</p> : (
          <ul className="space-y-0.5">{docs.slice(0, 5).map((d) => <li key={d.id}><button type="button" className={row} onClick={() => onNavigate("documents", { deptId: d.departmentId, projectId: d.projectId })}><span className="truncate">{d.filename}</span><span className={`${muted} shrink-0`}>{d.projectName}</span></button></li>)}</ul>
        )}
      </Card>
    );
  }, tasks: () => {
    const s = dashboard?.taskSummary; if (!s) return null;
    return (
      <Card id="tasks" title="Tasks" action="Open tasks" onAction={() => onNavigate("tasks")}>
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[["Open", s.totalOpen], ["Overdue", s.overdueCount], ["Due in 3 days", s.dueSoonCount]].map(([l, v]) => <div key={l}><dt className={muted}>{l}</dt><dd className={`text-2xl font-black tabular-nums ${l === "Overdue" && v > 0 ? "text-[var(--inaya-danger)]" : "text-[var(--inaya-text-primary)]"}`}>{v ?? 0}</dd></div>)}
        </dl>
      </Card>
    );
  }, salesToday: () => {
    if (!sales) return null; // still loading, or no Point of Sale access: leave the card out
    const cur = sales.currency || "USD";
    return (
      <Card id="sales" title="Sales today" action="Reports" onAction={() => onNavigate("pos")}>
        <p className="text-3xl font-black tabular-nums text-[var(--inaya-text-primary)]">{formatCurrency(sales.totals.salesTotal || 0, cur)}</p>
        <p className={muted}>{sales.totals.sales || 0} sale{sales.totals.sales === 1 ? "" : "s"}{sales.totals.refunds ? ` · ${sales.totals.refunds} refund${sales.totals.refunds === 1 ? "" : "s"}` : ""} · since midnight</p>
      </Card>
    );
  }, lowStock: () => {
    if (!Array.isArray(lowStock)) return null;
    return (
      <Card id="stock" title="Low stock" action="Inventory" onAction={() => onNavigate("inventory")}>
        {lowStock.length === 0 ? <p className={muted}>Nothing is low on stock.</p> : (
          <ul className="space-y-0.5">{lowStock.slice(0, 5).map((p) => <li key={p.id} className="flex justify-between gap-2 px-2 py-1 text-[13px]"><span className="truncate">{p.name}</span><span className={`${muted} shrink-0`}>{p.sku || ""}</span></li>)}
            {lowStock.length > 5 && <li className={`${muted} px-2`}>and {lowStock.length - 5} more</li>}</ul>
        )}
      </Card>
    );
  }, cashPosition: () => {
    if (!Array.isArray(invoices)) return null;
    const owed = {}; let overdue = 0;
    for (const inv of invoices) if (["SENT", "OVERDUE"].includes(inv.status)) { const c = inv.currency || "USD"; owed[c] = (owed[c] || 0) + (Number(inv.total) || 0); if (inv.status === "OVERDUE") overdue++; }
    const list = Object.entries(owed);
    return (
      <Card id="cash" title="Money owed to you" action="Finance" onAction={() => onNavigate("finance")}>
        {list.length === 0 ? <p className={muted}>No unpaid {t("invoice", "invoices", { plural: true, lower: true })}.</p> : (
          <ul className="space-y-0.5">{list.map(([c, v]) => <li key={c} className="text-xl font-black tabular-nums text-[var(--inaya-text-primary)]">{formatCurrency(v, c)}</li>)}</ul>
        )}
        {overdue > 0 && <p className="text-[12px] text-[var(--inaya-danger)]">{overdue} overdue</p>}
        <p className={muted}>Unpaid {t("invoice", "invoices", { plural: true, lower: true })}, by currency. The bank balance is in Accounting → Balance sheet.</p>
      </Card>
    );
  }, calendar: () => {
    if (!Array.isArray(appts)) return null; // no appointment calendar on this package, or still loading
    return (
      <Card id="cal" title="Today's appointments" action="Calendar" onAction={() => onNavigate("appointments")}>
        {appts.length === 0 ? <p className={muted}>Nothing booked for you today.</p> : (
          <ul className="space-y-0.5">{appts.slice(0, 5).map((a) => <li key={a.id} className="flex justify-between gap-2 px-2 py-1 text-[13px]"><span className="truncate">{a.customer?.name || a.typeName}</span><span className={`${muted} shrink-0 tabular-nums`}>{new Date(a.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></li>)}</ul>
        )}
      </Card>
    );
  } };
  const rendered = want.map((w) => [w, cards[w]?.()]).filter(([, el]) => el);
  if (!rendered.length) return null;
  return <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" aria-label="Your Home cards">{rendered.map(([w, el]) => <div key={w} className="contents">{el}</div>)}</div>;
}

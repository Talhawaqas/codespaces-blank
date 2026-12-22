"use client";

// src/components/business/SimpleHomeView.js -- Home in the Simple view (22 Dec 2026), for someone running a business who has never
// seen Inaya before. Four things, in this order: what needs them, how the business is doing today, the jobs they do every day
// (each button opens the form itself), and the first steps for a new company. Same APIs as the Full view's Home, so a figure
// the person may not see is simply left out.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useOrg } from "../../contexts/OrgContext";
import { formatCurrency } from "../../lib/format";
import { pastDue } from "../../lib/calendar-day.js";
import { useBrand, termsFor, moduleHidden } from "../../lib/customization/client";
import { Icon, ICONS } from "./ui/icons";
import { actionsApi } from "./ActionInboxView";
import { OsAssistantWidget } from "./OsHomeView";

const box = "bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl";
const h2 = "text-lg font-bold text-[var(--inaya-text-primary)]";
const muted = "text-[var(--inaya-text-muted)]";
const get = (u) => fetch(u, { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const midnight = (back = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.toISOString(); };
const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Figure({ label, value, note, onClick }) {
  return (
    <button type="button" onClick={onClick} className={`${box} p-5 text-left hover:border-[var(--inaya-accent)] transition-colors min-w-0`}>
      <span className={`block text-[15px] ${muted}`}>{label}</span>
      <span className="mt-1 block text-[26px] leading-tight font-bold tabular-nums text-[var(--inaya-text-primary)] break-words">{value}</span>
      {note && <span className={`mt-1 block text-[14px] ${muted}`}>{note}</span>}
    </button>
  );
}

export default function SimpleHomeView({ onNavigate, visibleKeys, useCase, posReady, erx }) {
  const { orgId } = useOrg();
  const brand = useBrand(); const t = termsFor(brand);
  const can = useMemo(() => new Set(visibleKeys.filter((k) => !moduleHidden(brand, k) && (k !== "pos" || posReady === true))), [visibleKeys, brand, posReady]);
  const [d, setD] = useState(null); const [error, setError] = useState("");
  const [sales, setSales] = useState(null); const [actions, setActions] = useState([]);
  const stepsKey = `inaya_bw_simple_steps_hidden:${orgId}`;
  const [stepsHidden, setStepsHidden] = useState(() => { try { return window.localStorage.getItem(stepsKey) === "1"; } catch { return false; } });

  const load = useCallback(async () => {
    setError("");
    const [dash, tasks, invoices, stock] = await Promise.all([
      get(`/api/orgs/dashboard?orgId=${orgId}`), get(`/api/orgs/tasks?orgId=${orgId}&overdue=true`),
      get(`/api/orgs/finance/invoices?orgId=${orgId}`), get(`/api/orgs/inventory/products?orgId=${orgId}&lowStockOnly=true`),
    ]);
    if (!dash) setError("Some of today's information could not be loaded.");
    setD({ dash, tasks: tasks?.tasks || [], invoices: invoices?.invoices || null, stock: stock?.products || null });
  }, [orgId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!posReady) { setSales(null); return; }
    const report = (from) => get(`/api/orgs/commerce/reports?orgId=${orgId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date().toISOString())}`).then((x) => (x?.totals ? { ...x.totals, currency: x.currency } : null));
    Promise.all([report(midnight()), report(midnight(30))]).then(([today, month]) => setSales(today ? { today, month } : null));
  }, [orgId, posReady]);
  useEffect(() => { if (erx) actionsApi("inbox?tab=waiting", { orgId }).then((x) => setActions(x.items || [])).catch(() => setActions([])); }, [orgId, erx]);

  const dash = d?.dash; const invoices = d?.invoices;
  const overdue = (invoices || []).filter((i) => i.status === "OVERDUE" || (i.status === "SENT" && pastDue(i.dueDate)));
  const owed = Object.entries((invoices || []).filter((i) => ["SENT", "OVERDUE"].includes(i.status)).reduce((m, i) => ({ ...m, [i.currency || "USD"]: (m[i.currency || "USD"] || 0) + (Number(i.total) || 0) }), {}));
  const low = d?.stock;

  const waiting = [
    [dash?.pendingApprovals?.length, "document", "approvals"],
    [dash?.procurementSummary?.pendingRequestApprovals, "purchase request", "procurement", "requests"],
    [dash?.procurementSummary?.pendingOrderApprovals, "purchase order", "procurement", "orders"],
    [dash?.financeSummary?.pendingExpenseApprovals, "expense", "finance", "expenses"],
    [dash?.hrSummary?.pendingLeaveRequests, "leave request", "hr", "leave"],
  ].filter(([n, , view]) => n > 0 && can.has(view));
  const needs = [
    ...actions.slice(0, 3).map((a) => ({ key: a.id, text: a.title, go: "Decide", on: () => onNavigate("actionInbox", { id: a.id }) })),
    ...(actions.length > 3 ? [{ key: "more", text: `${actions.length - 3} more waiting for a decision`, go: "See all", on: () => onNavigate("actionInbox") }] : []),
    ...waiting.map(([n, one, view, section]) => ({ key: one, text: `${plural(n, one)} waiting for approval`, go: "Review", on: () => onNavigate(view, section ? { section } : undefined) })),
    ...(overdue.length ? [{ key: "inv", text: `${overdue.length} overdue ${overdue.length === 1 ? t("invoice", "invoice", { lower: true }) : t("invoice", "invoices", { plural: true, lower: true })}`, go: "Open", on: () => onNavigate("finance", { section: "invoices" }) }] : []),
    ...(d?.tasks.length ? [{ key: "tasks", text: `${plural(d.tasks.length, "task")} overdue`, go: "Open", on: () => onNavigate("tasks") }] : []),
    ...(low?.length ? [{ key: "stock", text: `${low.length} ${low.length === 1 ? t("product", "product", { lower: true }) : t("product", "products", { plural: true, lower: true })} running low: ${low.slice(0, 2).map((p) => p.name).join(", ")}${low.length > 2 ? "…" : ""}`, go: "Open", on: () => onNavigate("inventory", { section: "products" }) }] : []),
  ];

  const JOBS = {
    sale: ["pos", "Make a sale", "inventory", undefined],
    invoice: ["finance", `Send an ${t("invoice", "invoice", { lower: true })}`.replace(/^Send an (?![aeiou])/i, "Send a "), "finance", { section: "invoices", action: "new" }],
    product: ["inventory", `Add a ${t("product", "product", { lower: true })}`, "inventory", { section: "products", action: "new" }],
    customer: ["crm", `Add a ${t("customer", "customer", { lower: true })}`, "crm", { section: "contacts", action: "new" }],
    expense: ["finance", "Record an expense", "finance", { section: "expenses", action: "new" }],
    order: ["procurement", "Order from a supplier", "procurement", { section: "orders", action: "new" }],
    task: ["tasks", "Add a task", "tasks", { section: "list", action: "new" }],
    file: ["documents", "Upload a file", "documents", undefined],
    share: ["shares", "Share a file safely", "documents", undefined],
    ask: ["fileRequests", "Ask someone for a file", "documents", undefined],
    sign: ["sign", "Get a document signed", "documents", undefined],
    device: ["deviceProtection", "Back up a computer", "enterpriseHardening", undefined],
  };
  const list = { run: ["sale", "invoice", "product", "customer", "expense", "order", "task"], money: ["invoice", "expense", "customer", "order", "file", "task"], files: ["file", "share", "ask", "sign", "task"], it: ["device", "file", "share", "task"] }[useCase] || ["sale", "invoice", "product", "customer", "expense", "order", "task"];
  const jobs = list.filter((k) => can.has(JOBS[k][0])).slice(0, 6);

  const selling = !useCase || useCase === "run" || useCase === "money";
  const steps = !dash ? [] : [
    ...(selling && useCase !== "money" ? [["inventory", dash.inventorySummary?.totalProducts > 0, `Add your first ${t("product", "product", { lower: true })}`, "A name and a product code (SKU) is enough", { section: "products", action: "new" }]] : []),
    ...(selling ? [["crm", dash.crmSummary?.totalContacts > 0, `Add your first ${t("customer", "customer", { lower: true })}`, "A name and a phone number or email is enough", { section: "contacts", action: "new" }]] : []),
    ...(posReady && useCase !== "money" && selling ? [["pos", (sales?.month?.sales || 0) > 0, "Make your first sale", "Pick a product and take the payment", undefined]] : []),
    ...(selling && invoices ? [["finance", invoices.length > 0, `Create your first ${t("invoice", "invoice", { lower: true })}`, "Choose the customer, add a line, save", { section: "invoices", action: "new" }]] : []),
    ...(!selling ? [["documents", (dash.counts?.documents || 0) > 0, "Upload your first file", "It is encrypted before it leaves your computer", undefined]] : []),
  ].filter(([view]) => can.has(view)).slice(0, 4);
  const doneCount = steps.filter((x) => x[1]).length; const next = steps.findIndex((x) => !x[1]);

  return (
    <div className="space-y-7 max-w-5xl">
      <section aria-labelledby="sh-needs">
        <h2 id="sh-needs" className="text-2xl font-bold text-[var(--inaya-text-primary)]">{greeting()}</h2>
        {!d ? <p className={`mt-1 text-base ${muted}`}>Checking what needs you…</p> : needs.length === 0 ? <p className={`mt-1 text-base ${muted}`}>{error || "Nothing is waiting for you right now."}</p> : (
          <>
            <p className={`mt-1 text-base ${muted}`}>{needs.length === 1 ? "One thing needs you today." : "These need you today."}</p>
            <ul className={`${box} mt-3 divide-y divide-[var(--inaya-border)]`}>
              {needs.slice(0, 6).map((n) => (
                <li key={n.key} className="flex items-center gap-4 pl-5 pr-3 py-2.5">
                  <span className="flex-1 min-w-0 text-base text-[var(--inaya-text-primary)]">{n.text}</span>
                  <button type="button" onClick={n.on} aria-label={`${n.go}: ${n.text}`} className="min-h-[44px] px-4 rounded-xl border border-[var(--inaya-border)] text-[15px] font-semibold text-[var(--inaya-accent)] hover:border-[var(--inaya-accent)]">{n.go}</button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {jobs.length > 0 && (
        <section aria-labelledby="sh-jobs" className="space-y-3">
          <h2 id="sh-jobs" className={h2}>What do you want to do?</h2>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            {posReady === null ? Array.from({ length: 6 }, (_, i) => <div key={i} aria-hidden="true" className={`${box} min-h-[76px]`} />) : jobs.map((k, i) => {
              const [view, label, icon, target] = JOBS[k];
              return (
                <button key={k} type="button" onClick={() => onNavigate(view, target)} className={`min-h-[76px] rounded-2xl border px-4 py-3 flex items-center gap-3 text-left text-base font-semibold transition-colors ${i === 0 ? "bg-[var(--inaya-accent)] border-[var(--inaya-accent)] text-[var(--inaya-on-accent)] hover:brightness-110" : "bg-[var(--inaya-surface)] border-[var(--inaya-border)] text-[var(--inaya-text-primary)] hover:border-[var(--inaya-accent)]"}`}>
                  <span className={`shrink-0 ${i === 0 ? "" : "text-[var(--inaya-accent)]"}`}><Icon path={ICONS[icon] || ICONS.dashboard} className="w-6 h-6" /></span>
                  <span className="min-w-0">{label}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {selling && d && (sales || invoices || low) && (
        <section aria-labelledby="sh-today" className="space-y-3">
          <h2 id="sh-today" className={h2}>Your business today</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {sales && <Figure label="Sales today" value={formatCurrency(sales.today.salesTotal || 0, sales.today.currency || "USD")} note={plural(sales.today.sales || 0, "sale")} onClick={() => onNavigate("pos", { section: "reports" })} />}
            {invoices && can.has("finance") && <Figure label="Money owed to you" value={owed.length ? owed.map(([c, v]) => formatCurrency(v, c)).join(" + ") : "Nothing"} note={overdue.length ? `${overdue.length} overdue` : "Nothing overdue"} onClick={() => onNavigate("finance", { section: "invoices" })} />}
            {low && can.has("inventory") && <Figure label="Running low" value={low.length ? plural(low.length, t("product", "product", { lower: true }), t("product", "products", { plural: true, lower: true })) : "Nothing"} note={low.length ? "Time to reorder" : "Stock is fine"} onClick={() => onNavigate("inventory", { section: "products" })} />}
          </div>
        </section>
      )}

      {!stepsHidden && steps.length > 0 && next !== -1 && (
        <section aria-labelledby="sh-steps" className={`${box} p-5`}>
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 id="sh-steps" className={h2}>Your first steps</h2>
            <span className={`text-[15px] ${muted}`}>{doneCount} of {steps.length} done</span>
            <button type="button" className="ml-auto min-h-[44px] px-2 text-[15px] font-semibold text-[var(--inaya-accent)]" onClick={() => { setStepsHidden(true); try { window.localStorage.setItem(stepsKey, "1"); } catch { /* hidden for this visit */ } }}>Hide</button>
          </div>
          <ol className="mt-2 divide-y divide-[var(--inaya-border)]">
            {steps.map(([view, done, title, hint, target], i) => (
              <li key={title} className="flex items-center gap-4 py-3">
                <span aria-hidden="true" className={`w-8 h-8 shrink-0 rounded-full border-2 flex items-center justify-center text-[15px] font-bold ${done ? "border-[var(--inaya-success)] text-[var(--inaya-success)]" : "border-[var(--inaya-border)] text-[var(--inaya-text-muted)]"}`}>{done ? "✓" : i + 1}</span>
                <span className="flex-1 min-w-0">
                  <span className={`block text-base font-semibold ${done ? muted : "text-[var(--inaya-text-primary)]"}`}>{title}<span className="sr-only">{done ? " (done)" : ""}</span></span>
                  {!done && <span className={`block text-[15px] ${muted}`}>{hint}</span>}
                </span>
                {!done && <button type="button" onClick={() => onNavigate(view, target)} aria-label={`Start: ${title}`} className={`min-h-[44px] px-5 rounded-xl text-[15px] font-semibold ${i === next ? "bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]" : "border border-[var(--inaya-border)] text-[var(--inaya-text-primary)]"}`}>Start</button>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {can.has("ai") && <OsAssistantWidget orgId={orgId} title="Ask a question" placeholder="For example: who owes me money?" />}
    </div>
  );
}

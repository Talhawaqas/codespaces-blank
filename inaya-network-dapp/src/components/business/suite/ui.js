"use client";

// src/components/business/suite/ui.js -- ERP completion SOW: the small parts every new ERP screen is made of (same look as Manage
// Orders). Forms, lists and buttons are drawn from src/lib/erp/defs.js, the same file the server checks against, so a field can't
// exist on one side only. Hiding a button here is only a convenience: every action is checked again on the server.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { SUPPORTED_CURRENCIES } from "../../../lib/currency.js";
import { TYPES } from "../../../lib/erp/defs.js";

export const f = "w-full min-h-[40px] bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-lg px-2.5 py-1.5 text-sm text-[var(--inaya-text-primary)]";
export const pb = "min-h-[40px] px-3 rounded-lg text-sm font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] disabled:opacity-40";
export const gb = "min-h-[40px] px-3 rounded-lg text-sm font-semibold border border-[var(--inaya-border)] bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] disabled:opacity-40";
export const db = "min-h-[40px] px-3 rounded-lg text-sm font-semibold border border-red-400 text-[var(--inaya-danger)] bg-[var(--inaya-surface)] disabled:opacity-40";
export const card = "bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-xl p-3";
export const mu = "text-[var(--inaya-text-muted)]";
const th = "text-left text-xs font-semibold text-[var(--inaya-text-muted)] px-2 py-1.5 border-b border-[var(--inaya-border)] whitespace-nowrap";
const td = "px-2 py-1.5 text-sm border-b border-[var(--inaya-border)] align-top";

export const opId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID().replace(/-/g, "") : `${Date.now()}${Math.random().toString(36).slice(2)}`);
export const Suite = createContext(null);
export const useSuite = () => useContext(Suite);

/** The API of one area. An error keeps its code, so a screen can react to it. */
export function mkApi(orgId, area) {
  const call = async (path, { method = "GET", query, body } = {}) => {
    const qs = new URLSearchParams(Object.entries({ orgId, ...(query || {}) }).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();
    let r; try { r = await fetch(`/api/orgs/erp/${area}/${path}${method === "GET" ? `?${qs}` : ""}`, { method, credentials: "include", headers: { "Content-Type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify({ orgId, ...(body || {}) }) }) }); } catch { return noNet(area, path, method, body); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || `Something went wrong (${r.status}).`), { code: d.code, status: r.status }); return d;
  };
  /** Without internet, plain field work (hours, machine jobs, readings, fuel) waits on this device and is sent later. */
  const noNet = async (a, path, method, body) => {
    if (method === "POST" && body?.opId) { const W = await import("../../../lib/erp/workOffline.js").catch(() => null); if (W?.canWait(a, path)) { await W.queueWork({ orgId, area: a, path, values: body.values || {}, opId: body.opId, label: path.split("/").pop() }); throw Object.assign(new Error("Saved on this device. It is sent by itself when you're online again."), { code: "QUEUED" }); } }
    throw new Error("No connection. Please try again.");
  };
  const picks = new Map();
  return {
    call, get: (p, query) => call(p, { query }), post: (p, body) => call(p, { method: "POST", body }), put: (p, body) => call(p, { method: "PUT", body }), del: (p) => call(p, { method: "DELETE" }),
    report: (name, query) => call(`report/${name}`, { query }), run: (name, body) => call(`do/${name}`, { method: "POST", body }),
    /** A file made by the server, saved by the browser. */
    file: async (name, body) => {
      let r; try { r = await fetch(`/api/orgs/erp/${area}/do/${name}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) }); } catch { throw new Error("No connection. Please try again."); }
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `Something went wrong (${r.status}).`); } const file = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "")?.[1] || "report"; const u = URL.createObjectURL(await r.blob()); const x = document.createElement("a"); x.href = u; x.download = file; document.body.appendChild(x); x.click(); x.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); return { file };
    },
    csv: (type) => `/api/orgs/erp/${area}/export/${type}?orgId=${encodeURIComponent(orgId)}`,
    /** Choices for a form. The first page of each list is kept for as long as the screen is open. */
    pick: (kind, q = "") => { const k = `${kind}|${q}`; if (!picks.has(k)) picks.set(k, call(`lookup/${kind}`, { query: { q } }).then((r) => r.items).catch((e) => { picks.delete(k); throw e; })); return picks.get(k); },
    forget: () => picks.clear(),
  };
}

// ---------------------------------------------------------------------------------------------------- words and numbers
export const human = (s) => { const x = String(s ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase(); return x.charAt(0).toUpperCase() + x.slice(1); };
const WORDS = {
  rows: "Details", riskPoints: "Points", lostPct: "Customers lost", lostIncomePct: "Income lost", whyTheyLeft: "Why they left (last 12 months)", side: "Who pays", reviewOn: "Look again on",
  inBooks: "In your books", others: "Belongs to other owners", owners: "Belongs to you", when: "Usually due", name: "Name", turnoverPct: "Staff who left in a year", leftLastYear: "Left in the last year", obligations: "What has to be done", USD: "USD", EUR: "EUR", GBP: "GBP", PKR: "PKR",   no: "Number", by: "By", at: "When", costUsd: "Cost in US dollars", bookValue: "Value in the books", depreciated: "Depreciated so far", recognised: "Counted as income", total: "Total", quotes: "Quotes in", asked: "Suppliers asked", purchaseOrder: "Purchase order", party: "With", decideBy: "Decide by", daysLeft: "Days left", lastSeenAt: "Last seen", gtin: "Barcode in the tag", placed: "Placed", used: "Used", back: "Returned", left: "Left", toBill: "To bill", stopCount: "Stops", km: "Distance (km)", trackingNumber: "Tracking number", carrierPage: "Tracking page of the delivery company", customerPage: "Tracking page for your customer", purchaseOrderNumber: "Purchase order", purchaseOrderStatus: "State of the purchase order", percent: "Done", spent: "Spent", heldBack: "Held back", toPay: "To pay", insuranceOver: "Insurance has ended", enrolled: "People", candidates: "Candidates", hired: "Hired", publicPage: "Public page", score: "Score", lessonCount: "Lessons", assigned: "Assigned", passed: "Passed", late: "Late", actual: "People now", gap: "Missing", visitLog: "Visits", profit: "Profit", visitsUsed: "Visits used", visitsLeft: "Visits left", hoursUsed: "Hours used", hoursLeft: "Hours left", onTimePct: "Answered on time", callbackUrl: "Callback URL for Meta", verifyToken: "Verify token for Meta", connected: "Connected to Meta", condition: "Condition (5 is best)", runCost: "Running cost", lifetimeCost: "Cost so far, buying included", ageYears: "Age in years", costPerYear: "Cost per year", worn: "Life used", replace: "Better replaced", sensor: "Sensor connected", nextPaper: "Next paper to renew", paperLate: "A paper has ended", serviceDue: "Service is due", fuelCost: "Fuel cost", serviceCost: "Service cost", per100km: "Per 100 km", costPerKm: "Cost per km", lastSent: "Last sent", lastRows: "Rows sent", lastError: "Last problem", answers: "Answers", link: "Public link", embed: "Code for your own website", bank: "Bank", lastSync: "Last update", lastNew: "New transactions", steps: "Steps", minutes: "Minutes worked", productionOrderNumber: "Production order", plannedStart: "Planned start", plannedEnd: "Planned end", good: "Good", scrap: "Scrap", received: "Received", daysOpen: "Days open", decision: "Decision", actionsDone: "Actions done", points: "Measurements", cpk: "Capability (Cpk)", warnings: "Warnings", lastResult: "Last result", overdue: "Overdue", usable: "May be used", checks: "Checks", problems: "Problems", reportBy: "Tell the authority before", tellPeople: "Tell the people too", hits: "Possible matches", net: "To pay", goodsValue: "Value of the goods", dutyEstimate: "Duty and import tax (estimate)", price: "Price", eta: "Expected", waiting: "Waiting for an answer", lastText: "Last message", lastMessageAt: "Last message", nextInvoice: "Next invoice", nextService: "Next service", due: "Due", made: "Made", answerHours: "Answered after (hours)", fixHours: "Repair within (hours)", rating: "Rating", you: "Your part", savedBy: "Saved by", outputQuantity: "Batch size", leadDays: "Days", validUntil: "Valid until", cheapest: "Cheapest", fastest: "Fastest", supplierId: "Supplier", data: "Data", shared: "Shared", every: "Emailed", mine: "Mine", receivedOn: "Received", accountsCount: "Accounts", workOrders: "Work orders", jobs: "Work orders", term: "Period", extra: "Outside the contract", posted: "Booked", key: "Period", out: "Outside the limits", employeeId: "Person", from: "From", to: "To", until: "Until", now: "Now", cost: "Cost", share: "Share", saving: "Saved against the dearest quote", version: "Parts list version", totalUsd: "Total in US dollars",
};
/** "New RFID tag": small letters, but short names in capitals stay. */
export const low = (s) => String(s || "").replace(/\b[A-Z][a-z]+/g, (w) => w.toLowerCase());
export const shortDay = (s) => (s ? new Date(`${String(s).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "–");
const AS_IS = /currency|code|name|plate|sku|serial|country|unit|number|terms|protocol/i; const PCT = /(pct|percent|share|ownership|worn|probability)$/i; const DATEISH = /^\d{4}-\d{2}-\d{2}$/; const TIMEISH = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
export const word = (k) => WORDS[k] || human(k);
export const n2 = (n) => (n === null || n === undefined || n === "" ? "–" : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }));
export const cash = (n, cur) => (n === null || n === undefined || n === "" ? "–" : `${cur ? `${cur} ` : ""}${Number(n).toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`);
export const day = (s) => (s ? new Date(`${String(s).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "–");
export const time = (s) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "–");
export const monthName = (m) => (/^\d{4}-\d{2}$/.test(m || "") ? new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" }) : m || "–");
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const BADGE = { good: "border-emerald-500 text-[var(--inaya-success)]", warn: "border-amber-500 text-[var(--inaya-warning)]", bad: "border-red-500 text-[var(--inaya-danger)]", plain: "border-[var(--inaya-border)]" };
const TONE = { ACTIVE: "good", APPROVED: "good", PAID: "good", DONE: "good", CLOSED: "plain", LIVE: "good", OPEN: "warn", OUT: "warn", BLOCKED: "bad", REVIEW: "warn", REJECTED: "bad", CANCELLED: "bad", EXPIRED: "bad", RUNNING: "good", PAUSED: "warn", DELIVERED: "good", IN_TRANSIT: "warn", HIRED: "good", GREEN: "good", AMBER: "warn", RED: "bad", CLEARED: "good", SUBMITTED: "warn" };
export const Chip = ({ s, tone }) => <span className={`inline-block text-xs px-2 py-0.5 rounded-md border whitespace-nowrap ${BADGE[tone || TONE[s] || "plain"]}`}>{/^[A-Z][A-Z0-9_]+$/.test(String(s)) ? human(s) : s}</span>;
export const H = ({ children, right }) => <div className="flex flex-wrap items-center gap-2 mb-2"><h3 className="font-bold text-sm text-[var(--inaya-text-primary)] mr-auto">{children}</h3>{right}</div>;
export const Hint = ({ children }) => (children ? <p className={`text-xs ${mu}`}>{children}</p> : null);
export const Msg = ({ ok, err }) => <>{ok && <p className="text-sm text-[var(--inaya-success)]" role="status">{ok}</p>}{err && <p className="text-sm text-[var(--inaya-danger)]" role="alert">{err}</p>}</>;
export const L = ({ t, req, h, children }) => <label className="block text-xs font-semibold text-[var(--inaya-text-muted)] space-y-1"><span className="block">{t}{req && <span aria-hidden="true"> *</span>}</span>{children}{h && <span className={`block font-normal ${mu}`}>{h}</span>}</label>;
export const Tiles = ({ list }) => <div className="grid grid-cols-2 md:grid-cols-4 gap-2">{list.filter(Boolean).map(([l, v, tone]) => <div key={l} className={card}><div className={`text-xs ${mu}`}>{l}</div><div className={`text-lg font-bold break-words ${tone === "bad" ? "text-[var(--inaya-danger)]" : tone === "good" ? "text-[var(--inaya-success)]" : ""}`}>{v ?? "–"}</div></div>)}</div>;
export const Warn = ({ children, tone = "warn" }) => (children ? <p className={`text-sm rounded-lg border px-3 py-2 ${tone === "bad" ? "border-red-400 text-[var(--inaya-danger)]" : "border-amber-500 text-[var(--inaya-warning)]"}`}>{children}</p> : null);

/** cols: [key, label, (value, row) => shown, "r"] */
export function Tbl({ rows, cols, onRow, empty = "Nothing here yet.", max = 200 }) {
  const [all, setAll] = useState(false); if (!rows?.length) return <p className={`text-sm ${mu}`}>{empty}</p>; const shown = all ? rows : rows.slice(0, max);
  return <div className="overflow-x-auto"><table className="w-full"><thead><tr>{cols.map(([k, l, , r]) => <th key={k} className={`${th} ${r ? "text-right" : ""}`}>{l}</th>)}</tr></thead>
    <tbody>{shown.map((x, i) => <tr key={x.id || x.key || i} data-record={x.id || undefined} className={onRow ? "cursor-pointer" : ""} tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) onRow(x); } : undefined} onClick={onRow ? () => onRow(x) : undefined}>{cols.map(([k, , show, r]) => { const out = show ? show(x[k], x) : <Val v={x[k]} k={k} />; return <td key={k} className={`${td} ${r ? "text-right tabular-nums whitespace-nowrap" : typeof out === "string" && out.length < 15 ? "whitespace-nowrap" : ""}`}>{out}</td>; })}</tr>)}</tbody></table>
    {rows.length > shown.length && <button className={`${gb} mt-2`} onClick={() => setAll(true)}>Show all {rows.length}</button>}</div>;
}
export function Copy({ text }) { const [ok, setOk] = useState(false); return <button type="button" className={`${gb} !min-h-[32px] text-xs`} onClick={async (e) => { e.stopPropagation(); try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 2000); } catch { window.prompt("Copy this", text); } }}>{ok ? "Copied" : "Copy"}</button>; }
/** Any value, readable. */
export function Val({ v, k = "", names = {} }) {
  if (v === null || v === undefined || v === "") return <span className={mu}>–</span>;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number" && /^(year|lat|lng|startLat|startLng)$/i.test(k)) return String(v); if (typeof v === "string" && /^\d{4}-\d{2}$/.test(v)) return monthName(v);
  if (typeof v === "number") return PCT.test(k) ? `${n2(v)}%` : n2(v);
  if (typeof v === "string") {
    if (names[v]) return names[v]; if (DATEISH.test(v)) return <span className="whitespace-nowrap">{day(v)}</span>; if (TIMEISH.test(v)) return time(v);
    if (/^https?:\/\//.test(v)) return <span className="inline-flex flex-wrap items-center gap-2 min-w-0"><a className="underline break-all" href={v} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{v}</a><Copy text={v} /></span>;
    if (/^<iframe/.test(v)) return <span className="inline-flex flex-wrap items-center gap-2"><code className="text-xs break-all">{v}</code><Copy text={v} /></span>;
    if (/^[A-Z][A-Z0-9_]{2,}$/.test(v) && !/\d{3}/.test(v) && !AS_IS.test(k)) return human(v); return <span className="whitespace-pre-wrap break-words">{v}</span>;
  }
  if (Array.isArray(v)) { if (!v.length) return <span className={mu}>None</span>; if (typeof v[0] !== "object" || v[0] === null) return v.map((x) => (x === null ? "–" : names[x] || (typeof x === "string" && /^[A-Z_]{3,}$/.test(x) ? human(x) : String(x)))).join(", "); const keys = [...new Set(v.flatMap((r) => Object.keys(r || {})))].filter((x) => x !== "id" && x !== "key" && !/Id$/.test(x) || v.some((r) => names[r?.[x]])).filter((x) => v.some((r) => r?.[x] !== null && r?.[x] !== undefined && r?.[x] !== "")); return <Tbl rows={v} max={60} cols={keys.map((x) => [x, word(x), (y) => <Val v={y} k={x} names={names} />, typeof v.find((r) => r?.[x] != null)?.[x] === "number" ? "r" : ""])} />; }
  const list = Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== ""); if (!list.length) return <span className={mu}>–</span>;
  return <dl className="space-y-0.5">{list.map(([a, x]) => <div key={a} className="flex flex-wrap gap-x-2"><dt className={mu}>{names[a] || (/^\d{4}-\d{2}$/.test(a) ? monthName(a) : word(a))}:</dt><dd className="min-w-0"><Val v={x} k={a} names={names} /></dd></div>)}</dl>;
}
/** One field of a record, with the words of its definition. */
export function FieldVal({ d, v, names = {}, item }) {
  if (d.t === "secret") return item?.saved?.[d.k] ? "Saved (hidden)" : <span className={mu}>Not filled in</span>;
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) return <span className={mu}>–</span>;
  if (d.t === "sel") return d.o.find(([x]) => x === v)?.[1] || String(v); if (d.t === "ref") return names[v] || String(v); if (d.t === "refs") return v.map((x) => names[x] || x).join(", ");
  if (d.t === "money") return cash(v, item?.currency); if (d.t === "pct") return `${n2(v)}%`; if (d.t === "month") return monthName(v);
  if (d.t === "lines") return <Tbl rows={v} max={60} cols={d.of.map((x) => [x.k, x.l, (y) => <FieldVal d={x} v={y} names={names} item={item} />, ["int", "num", "money", "pct"].includes(x.t) ? "r" : ""])} />;
  if (d.t === "text" && !/^https?:/.test(v)) return <span className="whitespace-pre-wrap break-words">{String(v)}</span>;
  return <Val v={v} k={d.k} names={["text", "long"].includes(d.t) ? {} : names} />;
}

// ---------------------------------------------------------------------------------------------------- forms
export function useAction() {
  const [ok, setOk] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const live = useRef(true); useEffect(() => { live.current = true; return () => { live.current = false; }; }, []); const on = useRef(false);
  const run = useCallback(async (fn, msg) => { if (on.current) return { __error: true }; on.current = true; setOk(""); setErr(""); setBusy(true); try { const r = await fn(); if (live.current) { if (r?.warning) setErr(r.warning); if (msg) setOk(typeof msg === "function" ? msg(r) || "" : msg); } return r ?? {}; } catch (e) { if (e.code === "QUEUED") { if (live.current) setOk(e.message); return { queued: true }; } if (live.current) setErr(e.message); return { __error: e }; } finally { on.current = false; if (live.current) setBusy(false); } }, []);
  return { ok, err, busy, run, setErr, setOk };
}
/** Loads something and keeps it up to date with `deps`. An answer that comes too late is dropped. */
export function useLoad(fn, deps) {
  const [st, setSt] = useState({ d: null, err: "" }); const n = useRef(0); const go = useRef(fn); go.current = fn;
  const load = useCallback(async () => { const mine = ++n.current; try { const d = await go.current(); if (mine === n.current) setSt({ d, err: "" }); } catch (e) { if (mine === n.current) setSt((p) => ({ d: p.d, err: e.message })); } }, []);
  useEffect(() => { load(); return () => { n.current += 1; }; }, [load, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...st, load };
}
export const Loading = ({ err }) => (err ? <Msg err={err} /> : <p className={`text-sm ${mu}`}>Loading…</p>);

/** Choose a linked record: a plain list when it is short, a search box when it is long. */
export function Pick({ kind, value, onChange, names = {}, many = false, req = false, label }) {
  const { api } = useSuite(); const [list, setList] = useState(null); const [q, setQ] = useState(""); const [long, setLong] = useState(false); const [err, setErr] = useState(""); const [known, setKnown] = useState({});
  useEffect(() => { let on = true; const t = setTimeout(() => api.pick(kind, q.trim()).then((r) => { if (!on) return; setList(r); setErr(""); if (!q && r.length >= 50) setLong(true); setKnown((p) => ({ ...p, ...Object.fromEntries(r.map((x) => [x.id, x.name])) })); }).catch((e) => on && setErr(e.message)), q ? 250 : 0); return () => { on = false; clearTimeout(t); }; }, [api, kind, q]);
  const nameOf = (id) => known[id] || names[id] || id; const picked = many ? value || [] : value ? [value] : []; const rest = (list || []).filter((x) => !many || !picked.includes(x.id));
  const shown = !many && value && !rest.some((x) => x.id === value) ? [{ id: value, name: nameOf(value) }, ...rest] : rest;
  return <span className="block space-y-1">
    {long && <input className={f} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type to search…" aria-label={`Search ${label || kind}`} />}
    {many && picked.length > 0 && <span className="flex flex-wrap gap-1">{picked.map((id) => <button type="button" key={id} className="text-xs px-2 py-1 rounded-md border border-[var(--inaya-border)]" onClick={() => onChange(picked.filter((x) => x !== id))}>{nameOf(id)} ×</button>)}</span>}
    <select className={f} required={req && !picked.length} value={many ? "" : value || ""} onChange={(e) => onChange(many ? [...picked, e.target.value].filter(Boolean) : e.target.value || null)}><option value="">{list === null && !err ? "Loading…" : many ? "Add…" : !shown.length ? (q ? "Nothing found" : "Nothing to choose yet") : "Choose…"}</option>{shown.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
    {err && <span className="block font-normal text-[var(--inaya-danger)]">{err}</span>}
  </span>;
}
const toLocal = (iso) => { if (!iso) return ""; const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; return `${localDay(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
export function Input({ d, v, set, names, item }) {
  const num = ["int", "num", "money", "pct"].includes(d.t);
  if (d.t === "sel") return <select className={f} value={v ?? ""} required={d.req} onChange={(e) => set(e.target.value || null)}>{(!d.req || v == null || v === "") && !d.o.some(([x]) => x === "") && <option value="">Choose…</option>}{d.o.map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select>;
  if (d.t === "bool") return <input type="checkbox" className="h-5 w-5 align-middle" checked={v === true} onChange={(e) => set(e.target.checked)} />;
  if (d.t === "long") return <textarea className={`${f} min-h-[84px]`} value={v ?? ""} required={d.req} onChange={(e) => set(e.target.value)} />;
  if (d.t === "cur") return <select className={f} value={v || "USD"} onChange={(e) => set(e.target.value)}>{SUPPORTED_CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>;
  if (d.t === "ref" || d.t === "refs") return <Pick kind={d.to} value={v} names={names} many={d.t === "refs"} onChange={set} req={d.req} label={d.l} />;
  if (d.t === "lines") return <Lines d={d} rows={v || []} set={set} names={names} />;
  if (d.t === "secret") return <input className={f} type="password" autoComplete="new-password" value={v ?? ""} placeholder={item?.saved?.[d.k] ? "Saved. Leave empty to keep it" : ""} onChange={(e) => set(e.target.value)} />;
  if (d.t === "datetime") return <input className={f} type="datetime-local" value={toLocal(v)} required={d.req} onChange={(e) => set(e.target.value ? new Date(e.target.value).toISOString() : null)} />;
  return <input className={f} type={d.t === "date" ? "date" : d.t === "month" ? "month" : d.t === "email" ? "email" : d.t === "tel" ? "tel" : d.t === "url" ? "url" : "text"} inputMode={num ? (/\+ or|itude/.test(d.l) ? "text" : d.t === "int" ? "numeric" : "decimal") : undefined} value={v ?? ""} required={d.req} onChange={(e) => set(e.target.value)} />;
}
function Lines({ d, rows, set, names }) {
  const blank = () => Object.fromEntries(d.of.map((x) => [x.k, x.d ?? (x.t === "refs" ? [] : null)]));
  return <span className="block space-y-2 font-normal">{rows.map((r, i) => <span key={i} className="block rounded-lg border border-[var(--inaya-border)] p-2"><span className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">{d.of.map((x) => <L key={x.k} t={x.l} req={x.req} h={x.h}><Input d={x} v={r[x.k]} names={names} set={(v) => set(rows.map((y, n) => (n === i ? { ...y, [x.k]: v } : y)))} /></L>)}</span><button type="button" className={`${gb} mt-2 !min-h-[32px] text-xs`} onClick={() => set(rows.filter((_, n) => n !== i))}>Remove line {i + 1}</button></span>)}
    <button type="button" className={gb} onClick={() => set([...rows, blank()])}>Add a line</button></span>;
}
export const startValues = (fields, from = {}) => Object.fromEntries(fields.map((d) => [d.k, from[d.k] ?? (d.d !== undefined ? d.d : d.t === "date" && d.req && /^(date|issueDate|received|given)$/.test(d.k) ? localDay() : d.t === "lines" ? (d.req ? [Object.fromEntries(d.of.map((x) => [x.k, x.d ?? null]))] : []) : d.t === "refs" ? [] : null)]));
/** A form from a list of fields. The same request number is sent until it worked, so a double press or a bad line makes one record. */
export function Form({ fields, start, names, item, submit, button = "Save", cancel, note, danger }) {
  const [v, setV] = useState(() => startValues(fields, start)); const a = useAction(); const id = useRef(opId());
  const go = async (e) => { e.preventDefault(); const out = Object.fromEntries(Object.entries(v).filter(([k, x]) => !(fields.find((d) => d.k === k)?.t === "secret" && !x))); const r = await a.run(() => submit(out, id.current)); if (!r.__error) id.current = opId(); };
  return <form onSubmit={go} className="space-y-3"><div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">{fields.filter((d) => d.t !== "json").map((d) => <div key={d.k} className={["lines", "long"].includes(d.t) ? "sm:col-span-2 lg:col-span-3" : ""}>{d.t === "lines" ? <div className="text-xs font-semibold text-[var(--inaya-text-muted)] space-y-1"><span>{d.l}{d.req && " *"}</span><Input d={d} v={v[d.k]} names={names} set={(x) => setV((p) => ({ ...p, [d.k]: x }))} /></div> : <L t={d.l} req={d.req} h={d.h}><Input d={d} v={v[d.k]} names={names} item={item} set={(x) => setV((p) => ({ ...p, [d.k]: x }))} /></L>}</div>)}</div>
    <Hint>{note}</Hint><Msg ok={a.ok} err={a.err} /><div className="flex flex-wrap gap-2"><button className={danger ? db : pb} disabled={a.busy}>{a.busy ? "Please wait…" : button}</button>{cancel && <button type="button" className={gb} onClick={cancel}>Back</button>}</div></form>;
}
/** A button that asks once more before something that can't be undone. */
export function Sure({ children, ask, onYes, className = db, disabled }) { const [on, setOn] = useState(false); return on ? <span className="inline-flex flex-wrap items-center gap-2"><span className="text-sm">{ask}</span><button type="button" className={db} disabled={disabled} onClick={() => { setOn(false); onYes(); }}>Yes</button><button type="button" className={gb} onClick={() => setOn(false)}>No</button></span> : <button type="button" className={className} disabled={disabled} onClick={() => setOn(true)}>{children}</button>; }
export const typeDef = (t) => TYPES[t];
export const go = (view, record) => { const u = new URL(window.location.href); u.searchParams.set("view", view); u.searchParams.delete("section"); if (record) u.searchParams.set("record", record); else u.searchParams.delete("record"); window.location.assign(u.toString()); };

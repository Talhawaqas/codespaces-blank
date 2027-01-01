"use client";

// src/components/business/commerce/PosView.js -- Inaya Commerce: Point of Sale (Master SOW 6.3, 6.5, 6.10).
// Tabs: Register (sell), Sales (history, receipts, reprint), Approvals (supervisors/managers), Setup (managers).
// Every number shown in the cart comes from the server (POST price-preview); the register never computes prices itself --
// except offline (OfflinePos.js): cash-only at shelf prices from the till's server-issued offline pack, re-checked on sync.
// Barcode scanners work as keyboards: the search box keeps focus, and Enter on an exact barcode/SKU adds the item.
// Touch-friendly controls; keyboard: F2 search, F4 customer, F8 park, F9 pay, Esc closes dialogs.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useErpSection, useSimpleView, useGo } from "../erp/ErpNavContext";
import SectionTabs from "../ui/SectionTabs";
import { NextStep, mainButton, plainButton } from "../ui/Simple";
import { setAppBusy } from "../AppUpdateNotice";
import dynamic from "next/dynamic";
import { CameraScanner, cameraAvailable, usePhoneScanner, PhonePairDialog } from "./CameraScanner";
const LabelsView = dynamic(() => import("./LabelsView"), { ssr: false });
import { useOfflineTill, OfflineBar, OfflineRegister, OfflineReview } from "./OfflinePos";
import { fullPageReceiptHtml, fullPageFromMarkup } from "../../../lib/commerce/receiptLayout";
import { inDesktopApp, loadPrintSettings, savePrintSettings, listPrinters, listSerialPorts, printSaleReceipt, openDrawer, canOpenDrawer, printTest, printOn } from "../../../lib/commerce/desktopPrint";

const card = "bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-xl";
const muted = "text-[var(--inaya-text-muted)]";
const btn = "min-h-[40px] px-3 rounded-lg text-sm font-semibold border border-[var(--inaya-border)] bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] hover:border-[var(--inaya-accent)] disabled:opacity-40";
const primary = "min-h-[44px] px-4 rounded-lg text-sm font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] hover:brightness-110 disabled:opacity-40";
const field = "w-full min-h-[40px] rounded-lg border border-[var(--inaya-border)] bg-[var(--inaya-surface)] px-3 text-sm text-[var(--inaya-text-primary)]";
const money = (v, cur) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: cur || "PKR", minimumFractionDigits: Number.isInteger(v || 0) ? 0 : 2, maximumFractionDigits: 2 }).format(v || 0); } catch { return `${cur || ""} ${(v || 0).toFixed(2)}`; } };
const newKey = () => `pos_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;

async function api(path, { orgId, method = "GET", body } = {}) {
  const url = `/api/orgs/commerce/${path}${method === "GET" || method === "DELETE" ? `${path.includes("?") ? "&" : "?"}orgId=${orgId}` : ""}`;
  let r; try { r = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify({ orgId, ...body }) } : {}) }); }
  catch { throw Object.assign(new Error("No connection. Check the internet; offline selling takes over if it is switched on."), { code: "NETWORK" }); }
  let d = {}; try { d = await r.json(); } catch { /* empty */ }
  if (!r.ok) throw Object.assign(new Error(d.error || `Request failed (${r.status})`), { status: r.status, code: d.code, data: d });
  return d;
}

export default function PosView({ orgId }) {
  const [tab, setTab] = useErpSection("register", ["register", "sales", "shifts", "approvals", "reports", "labels", "offline", "setup"]);
  const simple = useSimpleView();
  const [settings, setSettings] = useState(null); const [role, setRole] = useState(null); const [blocked, setBlocked] = useState(null);
  useEffect(() => { api("settings", { orgId }).then((d) => { setSettings(d.settings); setRole(d.role); }).catch((e) => setBlocked(e)); }, [orgId]);
  if (blocked) return (
    <div className={`${card} p-6 max-w-xl`}>
      <h2 className="text-lg font-bold mb-2">Point of Sale</h2>
      <p className={muted}>{blocked.code === "COMMERCE_NOT_ENABLED" ? "Inaya Commerce is available as Commerce Starter on Professional, as an add-on to Business, and is included in Enterprise. Ask Inaya to enable it for your company." : blocked.code === "COMMERCE_ROLE" ? "You don't have a commerce role in this company. A manager can make you a cashier, supervisor or manager." : blocked.message}</p>
    </div>
  );
  if (!settings) return <p className={muted}>Loading…</p>;
  const tabs = [["register", "Register"], ["sales", "Sales"], ["shifts", "Shifts"], ...(role !== "cashier" ? [["approvals", "Approvals"], ["reports", "Reports"], ["labels", "Labels"], ...(settings.offlineSelling?.enabled ? [["offline", "Offline review"]] : [])] : []), ...(role === "manager" ? [["setup", "Setup"]] : [])];
  return (
    <div className="space-y-3">
      {simple ? <SectionTabs tabs={tabs.map(([k, l]) => (k === "register" ? [k, "Sell"] : k === "sales" ? [k, "Past sales"] : [k, l]))} main={["register", "sales"]} value={tab} onChange={setTab} /> : <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? primary : btn} onClick={() => setTab(k)}>{l}</button>)}
        <span className={`ml-auto self-center text-xs ${muted}`}>Signed in as {role} · prices in {settings.currency} ({settings.taxMode === "inclusive" ? "tax included" : "tax added"})</span>
      </div>}
      {tab === "register" && <Register orgId={orgId} settings={settings} role={role} />}
      {tab === "sales" && <Sales orgId={orgId} settings={settings} role={role} />}
      {tab === "shifts" && <Shifts orgId={orgId} settings={settings} role={role} />}
      {tab === "reports" && <Reports orgId={orgId} settings={settings} role={role} />}
      {tab === "approvals" && <Approvals orgId={orgId} settings={settings} />}
      {tab === "labels" && <LabelsView orgId={orgId} settings={settings} />}
      {tab === "offline" && <OfflineReview orgId={orgId} settings={settings} role={role} />}
      {tab === "setup" && <Setup orgId={orgId} settings={settings} onSaved={setSettings} />}
    </div>
  );
}

// ================================================================= Register
function Register({ orgId, settings, role }) {
  const [products, setProducts] = useState(null); const [warehouses, setWarehouses] = useState([]); const [warehouseId, setWarehouseId] = useState("");
  const [q, setQ] = useState(""); const [category, setCategory] = useState(""); const [cart, setCart] = useState([]); const [orderDiscount, setOrderDiscount] = useState(null);
  useEffect(() => { setAppBusy("pos-cart", cart.length > 0); return () => setAppBusy("pos-cart", false); }, [cart.length]); // the update notice waits for an open sale
  const [customer, setCustomer] = useState(null); const [notes, setNotes] = useState(""); const [coupons, setCoupons] = useState([]); const [redeemPoints, setRedeemPoints] = useState(0); const [priced, setPriced] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const simple = useSimpleView(); const { go, canOpen } = useGo(); const [tools, setTools] = useState(false); const all = !simple || tools; // Simple view: the extra buttons wait under "More options"
  const [dialog, setDialog] = useState(null); const [parkedId, setParkedId] = useState(null); const searchRef = useRef(null); const cartRef = useRef(null);
  const [registerId, setRegisterIdState] = useState(() => savedRegister(orgId));
  const setRegisterId = useCallback((v) => { setRegisterIdState(v); try { localStorage.setItem(regKey(orgId), v || ""); } catch { /* ignore */ } }, [orgId]);
  const [shiftId, setShiftId] = useState(null); const [pendingKey, setPendingKey] = useState(null);
  const till = useOfflineTill({ orgId, registerId, shiftId, enabled: !!settings.offlineSelling?.enabled });
  const [offlineBusy, setOfflineBusy] = useState(false); // an offline sale in progress finishes offline, even if the connection returns
  const offlineReady = (!till.online || offlineBusy) && !!settings.offlineSelling?.enabled && !!till.pack && !till.problem && till.pack.registerId === registerId;

  useEffect(() => {
    fetch(`/api/orgs/inventory/products?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => setProducts((d.products || []).filter((p) => p.status === "ACTIVE" && p.posVisible !== false))).catch(() => { setProducts([]); setErr("Could not load products."); });
    fetch(`/api/orgs/inventory/warehouses?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => { const w = d.warehouses || []; setWarehouses(w); try { const saved = localStorage.getItem(`pos:wh:${orgId}`); setWarehouseId(w.find((x) => x.id === saved)?.id || w[0]?.id || ""); } catch { setWarehouseId(w[0]?.id || ""); } }).catch(() => {});
  }, [orgId]);
  useEffect(() => { try { if (warehouseId) localStorage.setItem(`pos:wh:${orgId}`, warehouseId); } catch { /* ignore */ } }, [orgId, warehouseId]);

  const input = useMemo(() => ({ warehouseId, registerId: registerId || undefined, customerId: customer?.id || null, lines: cart.map((l) => ({ productId: l.productId, quantity: l.quantity, discount: l.discount || undefined, priceOverride: l.priceOverride ?? undefined, note: l.note || undefined })), orderDiscount: orderDiscount || undefined, notes, coupons: coupons.length ? coupons : undefined, redeemPoints: customer && redeemPoints > 0 ? redeemPoints : undefined }), [warehouseId, registerId, customer, cart, orderDiscount, notes, coupons, redeemPoints]);
  // server-side pricing on every change (debounced)
  useEffect(() => {
    if (!cart.length || !warehouseId) { setPriced(null); return; }
    const t = setTimeout(() => api("price-preview", { orgId, method: "POST", body: input }).then((d) => { setPriced(d); setErr(""); }).catch((e) => { setErr(e.message); if (e.code === "NETWORK") till.goOffline(); }), 250);
    return () => clearTimeout(t);
  }, [orgId, input, cart.length, warehouseId]);

  const categories = useMemo(() => [...new Set((products || []).map((p) => p.category).filter(Boolean))].sort(), [products]);
  const visible = useMemo(() => {
    const s = q.trim().toLowerCase(); const byGroup = new Map();
    for (const p of products || []) {
      if (warehouseId && p.availableWarehouseIds?.length && !p.availableWarehouseIds.includes(warehouseId)) continue;
      if (category && p.category !== category) continue;
      if (s && !(p.name.toLowerCase().includes(s) || p.sku.toLowerCase().includes(s) || (p.barcode || "").toLowerCase() === s)) continue;
      const g = p.variantGroupId || p.id; byGroup.set(g, [...(byGroup.get(g) || []), p]);
    }
    return [...byGroup.values()].slice(0, 60);
  }, [products, q, category, warehouseId]);

  const add = useCallback((p) => {
    if (p.productType === "GIFT_CARD") { const v = window.prompt("Gift card value"); if (!v || !(Number(v) > 0)) return; setCart((c) => [...c, { productId: p.id, name: `${p.name} ${v}`, sku: p.sku, quantity: 1, priceOverride: Number(v), gift: true }]); setMsg(""); searchRef.current?.focus(); return; }
    setCart((c) => { const i = c.findIndex((l) => l.productId === p.id && !l.priceOverride && !l.discount); if (i >= 0) { const n = [...c]; n[i] = { ...n[i], quantity: n[i].quantity + 1 }; return n; } return [...c, { productId: p.id, name: p.name, sku: p.sku, quantity: 1 }]; });
    setMsg(""); searchRef.current?.focus();
  }, []);
  const onScan = (e) => {
    if (e.key !== "Enter") return; const s = q.trim().toLowerCase(); if (!s) return;
    const hit = (products || []).find((p) => (p.barcode || "").toLowerCase() === s || p.sku.toLowerCase() === s);
    if (hit) { add(hit); setQ(""); } else if (visible.length === 1 && visible[0].length === 1) { add(visible[0][0]); setQ(""); } else setMsg(`No product with barcode or SKU "${q.trim()}".`);
  };
  const phone = usePhoneScanner({ orgId, registerId, onCode: (code) => onCameraRef.current?.(code) }); const onCameraRef = useRef(null);
  const onCamera = (code) => { const s = String(code).trim().toLowerCase(); const hit = (products || []).find((p) => (p.barcode || "").toLowerCase() === s || p.sku.toLowerCase() === s); if (hit) add(hit); else setMsg(`No product with barcode or SKU "${String(code).trim()}".`); };
  onCameraRef.current = onCamera;
  const setLine = (i, patch) => setCart((c) => c.map((l, k) => (k === i ? { ...l, ...patch } : l)).filter((l) => l.quantity > 0));
  const clearSale = () => { setCoupons([]); setRedeemPoints(0); setCart([]); setOrderDiscount(null); setCustomer(null); setNotes(""); setPriced(null); setParkedId(null); setErr(""); };
  useEffect(() => {
    const k = (e) => { if (e.key === "F2") { e.preventDefault(); searchRef.current?.focus(); } if (e.key === "F4") { e.preventDefault(); setDialog({ type: "customer" }); } if (e.key === "F8" && cart.length) { e.preventDefault(); setDialog({ type: "park" }); } if (e.key === "F9" && priced) { e.preventDefault(); setDialog({ type: "pay" }); } if (e.key === "Escape") setDialog(null); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [cart.length, priced]);

  if (offlineReady) return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_380px]">
      <OfflineBar till={till} settings={settings} />
      <OfflineRegister key={till.pack.packId} orgId={orgId} registerId={registerId} pack={till.pack} initial={input.lines} pendingKey={pendingKey} onQueued={() => { setPendingKey(null); clearSale(); till.reloadLocal(); }} onBusy={setOfflineBusy} />
    </div>
  );
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_380px]">
      <OfflineBar till={till} settings={settings} />
      <ShiftBar orgId={orgId} settings={settings} role={role} warehouseId={warehouseId} registerId={registerId} setRegisterId={setRegisterId} onShift={setShiftId} queued={till.queued} />
      <div className={`${card} p-3 space-y-3`}>
        <div className="flex flex-wrap gap-2">
          <input ref={searchRef} autoFocus aria-label="Search or scan" className={`${field} flex-1 min-w-[200px]`} placeholder={simple ? "Search, or scan a barcode" : "Search name or SKU, or scan a barcode (F2)"} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onScan} />
          {cameraAvailable() && <button className={btn} aria-label="Scan with camera" title="Scan with camera" onClick={() => setDialog({ type: "camera" })}>Camera</button>}
          {all && <button className={phone.pair ? primary : btn} aria-label="Use a phone as the scanner" title="Use a phone as the scanner" onClick={() => setDialog({ type: "phone" })}>{phone.pair ? (phone.seenAt ? "Phone ✓" : "Phone…") : "Phone"}</button>}
          {(all || warehouses.length > 1) && <select aria-label="Location" className={`${field} !w-auto`} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}
        </div>
        {categories.length > 0 && <div className="flex flex-wrap gap-2">{["", ...categories].map((c) => <button key={c || "all"} className={category === c ? primary : btn} onClick={() => setCategory(c)}>{c || "All"}</button>)}</div>}
        {msg && <p className="text-sm text-amber-600" role="status">{msg}</p>}
        {!products ? <p className={muted}>Loading products…</p> : !products.length ? (simple && canOpen("inventory") ? <NextStep text="There is nothing to sell yet. Add a product with its price first." action={["Add a product", () => go("inventory", { section: "products", action: "new" })]} /> : <p className={muted}>No sellable products yet. Add products in Inventory.</p>) : (
          <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(112px,1fr))]">
            {visible.map((group) => group.length > 1 ? (
              <button key={group[0].variantGroupId} className={`${card} p-3 text-left min-h-[84px] hover:border-[var(--inaya-accent)]`} onClick={() => setDialog({ type: "variant", group })}>
                <p className="font-semibold text-sm">{group[0].variantGroupName || group[0].name}</p><p className={`text-xs ${muted}`}>{group.length} options</p>
              </button>
            ) : (
              <button key={group[0].id} className={`${card} p-3 text-left min-h-[84px] hover:border-[var(--inaya-accent)]`} onClick={() => (simple && group[0].unitPrice === null && group[0].productType !== "GIFT_CARD" ? setMsg(`${group[0].name} has no price yet. Add one in ${canOpen("inventory") ? "Inventory" : "Inventory, or ask a manager"}, then sell it.`) : add(group[0]))}>
                <p className="font-semibold text-sm">{group[0].name}</p>{!simple && <p className={`text-xs ${muted}`}>{group[0].sku}</p>}
                <p className="text-sm font-bold mt-1">{group[0].unitPrice !== null ? money(group[0].unitPrice, settings.currency) : "No price"}</p>
                {group[0].productType === "STOCK" && <p className={`text-xs ${group[0].totalStock > 0 ? muted : "text-red-500"}`}>{group[0].totalStock} in stock</p>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div ref={cartRef} className={`${card} p-3 flex flex-col gap-2`}>
        <div className="flex items-center gap-2">
          <button className={btn} onClick={() => setDialog({ type: "customer" })}>{customer ? `Customer: ${customer.name}` : simple ? "Add a customer (optional)" : "Guest sale · add customer (F4)"}</button>
          {customer && <button className={btn} aria-label="Remove customer" onClick={() => setCustomer(null)}>✕</button>}
          {all && <button className={`${btn} ml-auto`} onClick={() => setDialog({ type: "parked" })}>Parked</button>}
        </div>
        {!cart.length ? <p className={`${muted} py-8 text-center`}>{simple ? "Tap a product to start a sale." : "Scan or tap a product to start a sale."}</p> : (
          <ul className="divide-y divide-[var(--inaya-border)] max-h-[48vh] overflow-auto">
            {cart.map((l, i) => { const pl = priced?.lines?.[i]; return (
              <li key={i} className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex-1 min-w-[9rem]"><p className="font-semibold text-sm break-words">{l.name}</p><p className={`text-xs ${muted}`}>{pl ? `${money(pl.unitPrice, settings.currency)} × ${l.quantity}${pl.priceSource === "override" ? " · price changed" : pl.priceSource === "customer" ? " · customer price" : pl.priceSource === "price_list" ? " · price list" : ""}` : l.sku}</p></div>
                  <div className="flex items-center gap-2 ml-auto"><button className={btn} aria-label="One less" onClick={() => setLine(i, { quantity: l.quantity - 1 })}>−</button>
                  <input aria-label="Quantity" className={`${field} !w-16 text-center`} inputMode="decimal" value={l.quantity} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0) setLine(i, { quantity: v }); }} />
                  <button className={btn} aria-label="One more" onClick={() => setLine(i, { quantity: l.quantity + 1 })}>+</button>
                  <button className={btn} aria-label="Line options" onClick={() => setDialog({ type: "line", i })}>⋯</button></div>
                </div>
                {pl && <p className="text-right text-sm font-semibold">{pl.lineDiscount + pl.orderDiscountShare > 0 && <span className="text-emerald-600 mr-2">−{money(pl.lineDiscount + pl.orderDiscountShare, settings.currency)}</span>}{money(pl.total, settings.currency)}</p>}
                {l.note && <p className={`text-xs ${muted}`}>Note: {l.note}</p>}
              </li>); })}
          </ul>
        )}
        {err && <p className="text-sm text-red-500" role="alert">{err}</p>}
        {priced && (
          <div className="border-t border-[var(--inaya-border)] pt-2 text-sm space-y-1">
            <Row k="Subtotal" v={money(priced.totals.subtotal, settings.currency)} />
            {priced.totals.discounts > 0 && <Row k="Discounts" v={`−${money(priced.totals.discounts, settings.currency)}`} />}
            {(priced.totals.promotions || []).map((p) => <Row key={p.id} k={<span className="ml-3 text-emerald-600">Offer: {p.name}{p.code ? ` (${p.code})` : ""}</span>} v={`−${money(p.discount, settings.currency)}`} />)}
            {priced.totals.member && <p className="text-xs text-emerald-600 ml-3">Member discount {priced.totals.member.percent}% ({priced.totals.member.plan})</p>}
            {priced.totals.loyalty?.points > 0 && <Row k={<span className="ml-3 text-emerald-600">{priced.totals.loyalty.points} points used</span>} v={`−${money(priced.totals.loyalty.value, settings.currency)}`} />}
            {(priced.totals.rejectedCoupons || []).map((r) => <p key={r.code} className="text-xs text-amber-600">Code {r.code}: {r.reason}</p>)}
            {priced.totals.taxBreakdown.map((t) => <Row key={`${t.category}${t.rate}`} k={`${t.name || "Tax"} ${t.rate}%${settings.taxMode === "inclusive" ? " (included)" : ""}`} v={money(t.tax, settings.currency)} />)}
            <Row k={<b>Total</b>} v={<b className="text-lg">{money(priced.totals.total, settings.currency)}</b>} />
            {priced.approvals.length > 0 && <p className="text-xs text-amber-600">Needs a {priced.approvals.some((a) => a.needed === "manager") ? "manager" : "supervisor"}'s approval before payment.</p>}
          </div>
        )}
        {all && <>
        <div className="flex flex-wrap gap-2">
          <button className={btn} disabled={!cart.length} onClick={() => { const code = window.prompt("Coupon code"); if (code && code.trim()) setCoupons((x) => [...new Set([...x, code.trim().toUpperCase()])]); }}>Coupon{coupons.length ? ` (${coupons.length})` : ""}</button>
          {coupons.length > 0 && <button className={btn} onClick={() => setCoupons([])}>Remove codes</button>}
          {customer && priced?.totals?.loyalty && <button className={btn} disabled={!priced.totals.loyalty.maxPoints && !redeemPoints} onClick={() => { const v = window.prompt(`Use how many points? (${priced.totals.loyalty.balance} available, up to ${priced.totals.loyalty.maxPoints} on this sale)`, String(priced.totals.loyalty.maxPoints || 0)); if (v !== null) setRedeemPoints(Math.max(0, Math.floor(Number(v) || 0))); }}>{redeemPoints ? `Points: ${redeemPoints}` : `Use points (${priced.totals.loyalty.balance})`}</button>}
        </div>
        <div className="grid grid-cols-3 gap-2 mt-auto">
          <button className={btn} disabled={!cart.length} onClick={() => setDialog({ type: "orderDiscount" })}>Discount</button>
          <button className={btn} disabled={!cart.length} onClick={() => setDialog({ type: "park" })}>Park (F8)</button>
          <button className={btn} disabled={!cart.length} onClick={() => { if (window.confirm("Clear this sale?")) clearSale(); }}>Clear</button>
        </div>
        <textarea aria-label="Sale notes" className={`${field} min-h-[44px]`} placeholder="Sale note (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </>}
        {simple && <div className="flex flex-wrap gap-2 mt-auto">{cart.length > 0 && !tools && <button className={btn} onClick={() => { if (window.confirm("Clear this sale?")) clearSale(); }}>Start again</button>}<button className={btn} aria-expanded={tools} onClick={() => setTools(!tools)}>{tools ? "Show less" : "More options"}</button></div>}
        <button className={simple ? `${mainButton} text-lg ${cart.length ? "max-lg:hidden" : ""}` : primary} disabled={!priced} onClick={() => setDialog({ type: "pay" })}>{simple ? "Take payment" : "Pay"} {priced ? money(priced.totals.total, settings.currency) : ""}{simple ? "" : " (F9)"}</button>
      </div>

      {cart.length > 0 && <div className="lg:hidden sticky bottom-2 z-30 p-2 pr-16 rounded-xl shadow-lg bg-[var(--inaya-surface)] border border-[var(--inaya-border)] flex items-center gap-2">
        <button className={btn} onClick={() => cartRef.current?.scrollIntoView({ behavior: "smooth" })}>Cart ({cart.reduce((n, l) => n + l.quantity, 0)})</button>
        <button className={`${primary} flex-1`} disabled={!priced} onClick={() => setDialog({ type: "pay" })}>{simple ? "Take payment" : "Pay"} {priced ? money(priced.totals.total, settings.currency) : ""}</button>
      </div>}
      {dialog?.type === "variant" && <Modal title={dialog.group[0].variantGroupName || "Choose an option"} onClose={() => setDialog(null)}>
        <div className="grid grid-cols-2 gap-2">{dialog.group.map((p) => <button key={p.id} className={btn} onClick={() => { add(p); setDialog(null); }}>{Object.values(p.variantAttributes || {}).join(" / ") || p.name}<br /><span className={`text-xs ${muted}`}>{money(p.unitPrice, settings.currency)} · {p.totalStock} in stock</span></button>)}</div>
      </Modal>}
      {dialog?.type === "line" && <LineDialog line={cart[dialog.i]} settings={settings} onClose={() => setDialog(null)} onSave={(patch) => { setLine(dialog.i, patch); setDialog(null); }} onRemove={() => { setCart((c) => c.filter((_, k) => k !== dialog.i)); setDialog(null); }} />}
      {dialog?.type === "orderDiscount" && <DiscountDialog title="Discount on the whole sale" value={orderDiscount} onClose={() => setDialog(null)} onSave={(d) => { setOrderDiscount(d); setDialog(null); }} />}
      {dialog?.type === "customer" && <CustomerDialog orgId={orgId} onClose={() => setDialog(null)} onPick={(cst) => { setCustomer(cst); setDialog(null); }} />}
      {dialog?.type === "park" && <ParkDialog onClose={() => setDialog(null)} onPark={async (label) => { try { await api("parked", { orgId, method: "POST", body: { cart: input, label } }); clearSale(); setMsg("Sale parked."); } catch (e) { setErr(e.message); } setDialog(null); }} />}
      {dialog?.type === "parked" && <ParkedDialog orgId={orgId} onClose={() => setDialog(null)} onResume={(p) => { setCart(p.cart.lines.map((l) => ({ ...l, name: (products || []).find((x) => x.id === l.productId)?.name || "Item", sku: (products || []).find((x) => x.id === l.productId)?.sku || "" }))); setOrderDiscount(p.cart.orderDiscount || null); setNotes(p.cart.notes || ""); setParkedId(p.id); if (p.cart.warehouseId) setWarehouseId(p.cart.warehouseId); setDialog(null); }} />}
      {dialog?.type === "pay" && priced && <PayDialog orgId={orgId} settings={settings} input={{ ...input, parkedId: parkedId || undefined }} priced={priced} onClose={() => setDialog(null)} customerChosen={!!customer} canFinishOffline={!!settings.offlineSelling?.enabled && !!till.pack && !till.problem && till.pack.registerId === registerId && !customer} onOffline={(key) => { setPendingKey(key); setDialog(null); till.goOffline(); }} onDone={(sale, giftCards) => { setDialog({ type: "receipt", saleId: sale.id, giftCards }); clearSale(); }} />}
      {dialog?.type === "phone" && <PhonePairDialog phone={phone} onClose={() => { setDialog(null); searchRef.current?.focus(); }} />}
      {dialog?.type === "camera" && <CameraScanner onCode={onCamera} onClose={() => { setDialog(null); searchRef.current?.focus(); }} />}
      {dialog?.type === "receipt" && <ReceiptDialog orgId={orgId} saleId={dialog.saleId} giftCards={dialog.giftCards} onClose={() => { setDialog(null); searchRef.current?.focus(); }} />}
    </div>
  );
}
const Row = ({ k, v }) => <div className="flex justify-between gap-2"><span>{k}</span><span>{v}</span></div>;

function Modal({ title, children, onClose, wide = false }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-2" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className={`${card} p-4 w-full ${wide ? "max-w-2xl" : "max-w-md"} max-h-[90vh] overflow-auto`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center mb-3"><h3 className="font-bold flex-1">{title}</h3><button className={btn} aria-label="Close" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}
function DiscountDialog({ title, value, onSave, onClose }) {
  const [type, setType] = useState(value?.type || "percent"); const [v, setV] = useState(value?.value ?? "");
  return <Modal title={title} onClose={onClose}>
    <div className="flex gap-2 mb-2">{[["percent", "%"], ["amount", "Amount"]].map(([k, l]) => <button key={k} className={type === k ? primary : btn} onClick={() => setType(k)}>{l}</button>)}</div>
    <input className={field} inputMode="decimal" aria-label="Discount value" value={v} onChange={(e) => setV(e.target.value)} placeholder={type === "percent" ? "e.g. 10" : "e.g. 250"} />
    <p className={`text-xs ${muted} mt-1`}>Discounts above your limit need a supervisor's or manager's approval at payment.</p>
    <div className="flex gap-2 mt-3"><button className={primary} onClick={() => onSave(Number(v) > 0 ? { type, value: Number(v) } : null)}>Apply</button><button className={btn} onClick={() => onSave(null)}>Remove discount</button></div>
  </Modal>;
}
function LineDialog({ line, settings, onSave, onRemove, onClose }) {
  const [note, setNote] = useState(line.note || ""); const [price, setPrice] = useState(line.priceOverride ?? ""); const [disc, setDisc] = useState(line.discount || null); const [showDisc, setShowDisc] = useState(false);
  if (showDisc) return <DiscountDialog title={`Discount on ${line.name}`} value={disc} onClose={() => setShowDisc(false)} onSave={(d) => { setDisc(d); setShowDisc(false); }} />;
  return <Modal title={line.name} onClose={onClose}>
    <label className="text-sm">Note for this item<textarea className={field} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    {settings.allowPriceOverride !== "never" && <label className="text-sm block mt-2">Change price (needs a {settings.allowPriceOverride} if you aren't one)<input className={field} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Leave empty to use the normal price" /></label>}
    <button className={`${btn} mt-2`} onClick={() => setShowDisc(true)}>{disc ? `Discount: ${disc.type === "percent" ? `${disc.value}%` : disc.value}` : "Add a discount"}</button>
    <div className="flex gap-2 mt-3"><button className={primary} onClick={() => onSave({ note, priceOverride: price === "" ? undefined : Number(price), discount: disc || undefined })}>Save</button><button className={btn} onClick={onRemove}>Remove item</button></div>
  </Modal>;
}
function CustomerDialog({ orgId, onPick, onClose }) {
  const [q, setQ] = useState(""); const [list, setList] = useState([]);
  useEffect(() => { fetch(`/api/orgs/crm/contacts?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => setList(d.contacts || [])).catch(() => {}); }, [orgId]);
  const s = q.trim().toLowerCase(); const shown = list.filter((x) => !s || (x.name || "").toLowerCase().includes(s) || (x.email || "").toLowerCase().includes(s) || (x.phone || "").includes(s)).slice(0, 30);
  return <Modal title="Customer" onClose={onClose}>
    <input autoFocus className={field} placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
    <ul className="mt-2 divide-y divide-[var(--inaya-border)]">{shown.map((x) => <li key={x.id}><button className="w-full text-left py-2 text-sm" onClick={() => onPick({ id: x.id, name: x.name })}>{x.name}<span className={`ml-2 ${muted}`}>{x.email || x.phone || ""}</span></button></li>)}</ul>
    {!shown.length && <p className={muted}>No matching customers. Add them in Customers.</p>}
  </Modal>;
}
function ParkDialog({ onPark, onClose }) {
  const [label, setLabel] = useState("");
  return <Modal title="Park this sale" onClose={onClose}><input autoFocus className={field} placeholder="Label, e.g. customer name" value={label} onChange={(e) => setLabel(e.target.value)} /><button className={`${primary} mt-3`} onClick={() => onPark(label)}>Park</button></Modal>;
}
function ParkedDialog({ orgId, onResume, onClose }) {
  const [list, setList] = useState(null);
  const load = useCallback(() => api("parked", { orgId }).then((d) => setList(d.parked)).catch(() => setList([])), [orgId]);
  useEffect(() => { load(); }, [load]);
  return <Modal title="Parked sales" onClose={onClose}>
    {!list ? <p className={muted}>Loading…</p> : !list.length ? <p className={muted}>Nothing parked.</p> : <ul className="divide-y divide-[var(--inaya-border)]">{list.map((p) => <li key={p.id} className="py-2 flex items-center gap-2"><span className="flex-1 text-sm">{p.label || "Unnamed"} · {p.lines} item(s)<br /><span className={`text-xs ${muted}`}>{p.parkedBy} · {new Date(p.createdAt).toLocaleString()}</span></span><button className={btn} onClick={() => onResume(p)}>Resume</button><button className={btn} onClick={async () => { await api(`parked/${p.id}`, { orgId, method: "DELETE" }); load(); }}>Discard</button></li>)}</ul>}
  </Modal>;
}
function PayDialog({ orgId, settings, input, priced, onDone, onClose, customerChosen = false, canFinishOffline = false, onOffline }) {
  const total = priced.totals.total; const cashTotal = priced.totals.cashTotal ?? total; const [tenders, setTenders] = useState([{ method: "CASH", amount: String(cashTotal), reference: "" }]); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [approval, setApproval] = useState(null); const keyRef = useRef(newKey()); const [lost, setLost] = useState(false);
  const sum = tenders.reduce((s, t) => s + (Number(t.amount) || 0), 0); const cash = tenders.filter((t) => t.method === "CASH").reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const due = cash > 0 ? cashTotal : total; const change = Math.max(0, Math.round((sum - due) * 100) / 100);
  const needsApproval = priced.approvals.length > 0;
  const askApproval = async () => { setErr(""); try { const r = await api("approvals", { orgId, method: "POST", body: { cart: input } }); setApproval({ id: r.approvalId, status: "PENDING", needed: r.needed }); } catch (e) { setErr(e.message); } };
  useEffect(() => { if (approval?.status !== "PENDING") return; const t = setInterval(() => api(`approvals/${approval.id}`, { orgId }).then((d) => setApproval((a) => ({ ...a, status: d.status, by: d.decidedBy }))).catch(() => {}), 3000); return () => clearInterval(t); }, [orgId, approval?.id, approval?.status]);
  const completing = useRef(false); // a fast double tap on a touch screen must not send the sale twice (the idempotency key already stops a second record)
  const complete = async () => {
    if (completing.current) return; completing.current = true;
    setBusy(true); setErr("");
    try { const r = await api("sales", { orgId, method: "POST", body: { ...input, idempotencyKey: keyRef.current, approvalId: approval?.status === "APPROVED" ? approval.id : undefined, tenders: tenders.filter((t) => Number(t.amount) > 0).map((t) => ({ method: t.method, amount: Number(t.amount), ...(t.method === "GIFT_CARD" ? { code: t.reference } : { reference: t.reference || undefined }) })) } }); onDone(r.sale, r.giftCards || []); }
    catch (e) { setErr(e.message); if (e.code === "NETWORK") { setLost(true); return; } if (e.code !== "APPROVAL_REQUIRED" && e.code !== "APPROVAL_INVALID" && e.status >= 400 && e.status < 500 && e.code !== "UNDERPAID" && e.code !== "OVERPAID") keyRef.current = newKey(); }
    finally { setBusy(false); completing.current = false; }
  };
  return <Modal title={`Payment · ${money(total, settings.currency)}`} onClose={onClose}>
    {lost && <div role="alert" className="mb-3 p-2 rounded-lg border border-amber-500 text-sm"><p className="font-semibold">The connection dropped while saving this sale.</p><p>It may or may not have reached the server. Retrying is safe: the same sale can never be recorded twice.</p>
      {canFinishOffline && tenders.every((t) => t.method === "CASH") && <button className={`${btn} mt-2`} onClick={() => onOffline?.(keyRef.current)}>Finish offline (cash, shelf prices)</button>}</div>}
    {needsApproval && approval?.status !== "APPROVED" && <div className="mb-3 text-sm">
      <p className="text-amber-600 mb-2">This sale has a discount or price change above your limit. A {priced.approvals.some((a) => a.needed === "manager") ? "manager" : "supervisor"} must approve it from their own device (Point of Sale → Approvals).</p>
      {!approval ? <button className={btn} onClick={askApproval}>Request approval</button> : <p className={muted}>{approval.status === "PENDING" ? "Waiting for approval…" : approval.status === "REJECTED" ? "The request was rejected." : approval.status === "EXPIRED" ? "The request expired; ask again." : approval.status}</p>}
    </div>}
    {approval?.status === "APPROVED" && <p className="text-emerald-600 text-sm mb-2">Approved by {approval.by}.</p>}
    {tenders.map((t, i) => <div key={i} className="grid grid-cols-[1fr_1fr] gap-2 mb-2">
      <select aria-label="Payment method" className={field} value={t.method} onChange={(e) => setTenders((x) => x.map((y, k) => (k === i ? { ...y, method: e.target.value } : y)))}>
        <option value="CASH">Cash</option><option value="BANK_TRANSFER">Bank transfer</option><option value="MANUAL_REFERENCE">Other (reference)</option><option value="GIFT_CARD">Gift card</option>{customerChosen && <option value="STORE_CREDIT">Store credit</option>}
      </select>
      <input aria-label="Amount" className={field} inputMode="decimal" value={t.amount} onChange={(e) => setTenders((x) => x.map((y, k) => (k === i ? { ...y, amount: e.target.value } : y)))} />
      {t.method === "GIFT_CARD" && <input aria-label="Gift card code" className={`${field} col-span-2 font-mono`} placeholder="Gift card code XXXX-XXXX-XXXX-XXXX" value={t.reference} onChange={(e) => setTenders((x) => x.map((y, k) => (k === i ? { ...y, reference: e.target.value } : y)))} />}
      {!["CASH", "GIFT_CARD", "STORE_CREDIT"].includes(t.method) && <input aria-label="Reference" className={`${field} col-span-2`} placeholder="Reference (bank / NayaPay transaction id)" value={t.reference} onChange={(e) => setTenders((x) => x.map((y, k) => (k === i ? { ...y, reference: e.target.value } : y)))} />}
    </div>)}
    <div className="flex gap-2 mb-2"><button className={btn} onClick={() => setTenders((x) => [...x, { method: "BANK_TRANSFER", amount: String(Math.max(0, Math.round((total - sum) * 100) / 100)), reference: "" }])}>Split payment</button>
      {(settings.currency === "PKR" ? [500, 1000, 5000] : [10, 20, 50]).map((v) => <button key={v} className={btn} onClick={() => setTenders((x) => x.map((y, k) => (k === 0 && y.method === "CASH" ? { ...y, amount: String(v) } : y)))}>{v}</button>)}</div>
    {cash > 0 && cashTotal !== total && <p className="text-sm">Cash total after rounding: <b>{money(cashTotal, settings.currency)}</b></p>}
    <p className="text-sm">Paid {money(sum, settings.currency)}{cash > 0 && change > 0 ? ` · change ${money(change, settings.currency)}` : ""}</p>
    <p className={`text-xs ${muted}`}>Payments are recorded manually; no card is charged.{settings.rounding.cashIncrement ? " Cash is rounded to the nearest " + money(settings.rounding.cashIncrement / 100, settings.currency) + "." : ""}</p>
    {err && <p className="text-sm text-red-500 mt-2" role="alert">{err}</p>}
    <button className={`${primary} w-full mt-3`} disabled={busy || (needsApproval && approval?.status !== "APPROVED")} onClick={complete}>{busy ? "Completing…" : "Complete sale"}</button>
  </Modal>;
}
function ReceiptDialog({ orgId, saleId, onClose, giftCards = [] }) {
  const [r, setR] = useState(null); const [err, setErr] = useState(""); const [hw, setHw] = useState(null); const done = useRef(false);
  useEffect(() => { api(`sales/${saleId}/receipt`, { orgId }).then((d) => setR(d.receipt)).catch((e) => setErr(e.message)); }, [orgId, saleId]);
  // Desktop printing (beta): every drawer opening is logged on the server BEFORE the drawer opens.
  const logDrawer = () => api("drawer-log", { orgId, method: "POST", body: { registerId: savedRegister(orgId), kind: "SALE", saleId } });
  useEffect(() => {
    if (!r || done.current || !inDesktopApp()) return; done.current = true;
    const ps = loadPrintSettings(); const cash = (r.tenders || []).some((t) => t.method === "CASH"); const kick = cash && canOpenDrawer(ps);
    if (!ps.autoPrint || ps.printer.kind === "none" || ps.printer.kind === "laser") { if (kick) setHw({ ask: true }); return; }
    (async () => { try { if (kick) await logDrawer(); const res = await printSaleReceipt(r, { cash: kick }, ps); setHw({ msg: `Receipt printed${res.drawer === "opened" ? " and drawer opened" : ""}.` }); }
      catch (e) { // main printer failed: the sale stands; print on the backup (laser/inkjet print dialog) and say so
        const drawerViaPrinter = kick && ps.drawer.kind === "printer";
        setHw({ err: `${e.message || e} Printing on the backup printer instead.${drawerViaPrinter ? " The drawer is wired to that printer: open it with the key; the opening is recorded." : ""}`, ask: kick && !drawerViaPrinter });
        if (ps.backup !== "none") setTimeout(() => printReceipt(r), 300); } })();
  }, [r]); // eslint-disable-line react-hooks/exhaustive-deps
  const yesOpen = async () => { try { await logDrawer(); await openDrawer(); setHw({ msg: "Drawer opened." }); } catch (e) { setHw({ err: e.message || String(e) }); } };
  const simple = useSimpleView();
  return <Modal title="Sale complete" onClose={onClose}>
    {simple && r && <div className="mb-3"><NextStep done text="Paid. Your stock and today's sales are up to date." action={["New sale", onClose]} /></div>}
    {err && <p className="text-red-500">{err}</p>}
    {giftCards.length > 0 && <div className="mb-3 p-2 rounded-lg border border-emerald-500 text-sm"><p className="font-bold">New gift card code{giftCards.length > 1 ? "s" : ""}: write {giftCards.length > 1 ? "them" : "it"} on the card or print the receipt now. It is shown only once.</p>{giftCards.map((g) => <p key={g.code} className="font-mono text-lg">{g.code}</p>)}</div>}
    {hw?.msg && <p className="text-sm text-emerald-600 mb-2">{hw.msg}</p>}{hw?.err && <p className="text-sm text-red-500 mb-2" role="alert">Printer: {hw.err}</p>}
    {hw?.ask && <div className="mb-3 p-2 rounded-lg border border-amber-500 text-sm flex items-center gap-2 flex-wrap print:hidden"><span className="font-semibold">Open cash drawer?</span><button className={primary} onClick={yesOpen}>Open drawer</button><button className={btn} onClick={() => setHw(null)}>No</button></div>}
    {r && <><Receipt r={r} /><div className="flex flex-wrap gap-2 mt-3 print:hidden"><button className={simple ? btn : primary} onClick={() => printReceipt(r)}>Print receipt</button><PrintOnButton r={r} />{!simple && <button className={btn} onClick={onClose}>New sale</button>}</div><ReceiptActions orgId={orgId} saleId={saleId} /></>}
  </Modal>;
}
export function Receipt({ r }) {
  return <div className="font-mono text-xs space-y-1" id="pos-receipt">
    <p className="text-center font-bold">{r.company}</p><p className="text-center">{r.location}</p>
    <p className="text-center">{r.saleNumber} · {new Date(r.completedAt).toLocaleString()}</p><hr />
    {r.lines.map((l, i) => <div key={i}><div className="flex justify-between"><span>{l.name}</span><span>{money(l.total, r.currency)}</span></div><div className="text-[10px]">{l.quantity} × {money(l.unitPrice, r.currency)}{l.discount ? ` · −${money(l.discount, r.currency)}` : ""}{l.taxRate ? ` · ${l.taxCategory || "tax"} ${l.taxRate}%` : ""}</div></div>)}<hr />
    <div className="flex justify-between"><span>Subtotal</span><span>{money(r.totals.subtotal, r.currency)}</span></div>
    {r.totals.discounts > 0 && <div className="flex justify-between"><span>Discounts</span><span>−{money(r.totals.discounts, r.currency)}</span></div>}
    {r.totals.taxBreakdown.map((t) => <div key={`${t.category}${t.rate}`} className="flex justify-between"><span>{t.name || "Tax"} {t.rate}% on {money(t.taxable, r.currency)}</span><span>{money(t.tax, r.currency)}</span></div>)}
    <div className="flex justify-between font-bold"><span>TOTAL</span><span>{money(r.totals.total, r.currency)}</span></div>
    {r.tenders.map((t, i) => <div key={i} className="flex justify-between"><span>{t.method === "CASH" ? "Cash" : t.method === "BANK_TRANSFER" ? "Bank transfer" : "Other"}{t.reference ? ` (${t.reference})` : ""} · recorded manually</span><span>{money(t.amount, r.currency)}</span></div>)}
    {r.cashRounding ? <div className="flex justify-between"><span>Cash rounding</span><span>{money(r.cashRounding, r.currency)}</span></div> : null}
    {r.change > 0 && <div className="flex justify-between"><span>Change</span><span>{money(r.change, r.currency)}</span></div>}
    <hr /><p>{r.returnPolicy}</p>{r.footer && <p>{r.footer}</p>}
  </div>;
}
export function printReceipt(r) {
  const layout = loadPrintSettings().pageLayout || "strip"; // laser / inkjet: a proper A4 or A5 page (Setup), or the till-roll strip
  if (layout === "A4" || layout === "A5") {
    const el0 = document.getElementById("pos-receipt");
    const html = r?.lines && r?.totals ? fullPageReceiptHtml(r, layout) : el0 ? fullPageFromMarkup(el0.innerHTML, r?.saleNumber || "Receipt", layout) : null; if (!html) return;
    const w0 = window.open("", "_blank", layout === "A5" ? "width=620,height=820" : "width=820,height=1000"); if (!w0) { if (el0) { document.body.classList.add("inaya-print-receipt"); const done = () => { document.body.classList.remove("inaya-print-receipt"); window.removeEventListener("afterprint", done); }; window.addEventListener("afterprint", done); window.print(); setTimeout(done, 60000); } return; }
    w0.document.write(html); w0.document.close(); w0.focus(); setTimeout(() => w0.print(), 150); return;
  }
  const el = document.getElementById("pos-receipt"); if (!el) return;
  // Tablet/PWA SOW, Phase D: an installed iPad/iPhone web app can't print from a pop-up window, and a blocked pop-up gives
  // nothing to print. Then print the receipt from this page instead (globals.css: body.inaya-print-receipt).
  const standaloneApple = typeof window !== "undefined" && (window.navigator.standalone || (window.matchMedia?.("(display-mode: standalone)").matches && /iPad|iPhone|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
  const w = standaloneApple ? null : window.open("", "_blank", "width=380,height=640");
  if (!w) { document.body.classList.add("inaya-print-receipt"); const done = () => { document.body.classList.remove("inaya-print-receipt"); window.removeEventListener("afterprint", done); }; window.addEventListener("afterprint", done); window.print(); setTimeout(done, 60000); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${r.saleNumber}</title><style>body{font:12px/1.4 ui-monospace,Consolas,monospace;margin:8px;width:72mm} .flex{display:flex} .justify-between{justify-content:space-between} .text-center{text-align:center} .font-bold{font-weight:700} hr{border:0;border-top:1px dashed #000} p{margin:2px 0}</style></head><body>${el.innerHTML}</body></html>`);
  w.document.close(); w.focus(); w.print();
}

// ================================================================= Registers and shifts (Master SOW 6.8)
const regKey = (orgId) => `pos:reg:${orgId}`;
function savedRegister(orgId) { try { return localStorage.getItem(regKey(orgId)) || ""; } catch { return ""; } }
function ShiftBar({ orgId, settings, role, warehouseId, registerId, setRegisterId, onShift, queued = 0 }) {
  const [regs, setRegs] = useState([]); const [shift, setShift] = useState(null); const [dialog, setDialog] = useState(null); const [err, setErr] = useState("");
  const load = useCallback(() => api("registers", { orgId }).then((d) => setRegs(d.registers.filter((r) => r.active))).catch(() => {}), [orgId]);
  useEffect(() => { load(); }, [load]);
  const here = regs.filter((r) => r.warehouseId === warehouseId); const hereIds = here.map((r) => r.id).join();
  useEffect(() => { if (registerId && !here.some((r) => r.id === registerId)) setRegisterId(here.length === 1 ? here[0].id : ""); else if (!registerId && here.length === 1) setRegisterId(here[0].id); }, [hereIds, registerId]); // eslint-disable-line react-hooks/exhaustive-deps
  const reg = here.find((r) => r.id === registerId); const openId = reg?.openShift?.id;
  useEffect(() => { onShift?.(openId || null); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadShift = useCallback(() => { if (!openId) { setShift(null); return; } api(`shifts/${openId}`, { orgId }).then((d) => setShift(d.shift)).catch(() => {}); }, [orgId, openId]);
  useEffect(() => { loadShift(); const t = setInterval(loadShift, 30000); return () => clearInterval(t); }, [loadShift]);
  if (!here.length) return null;
  const refresh = () => { load(); setDialog(null); };
  return <div className={`${card} p-2 flex flex-wrap items-center gap-2 lg:col-span-2`}>
    <select aria-label="Register" className={`${field} !w-auto`} value={registerId} onChange={(e) => setRegisterId(e.target.value)}><option value="">No register</option>{here.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
    {reg && !reg.openShift && <><span className="text-sm text-amber-600">No open shift. Sales on this register need one.</span><button className={primary} onClick={() => setDialog("open")}>Open shift</button></>}
    {reg && shift && <>
      <span className="text-sm">Shift {shift.shiftNumber} · opened by {shift.openedBy} · expected cash <b>{money(shift.expected, settings.currency)}</b></span>
      <span className="ml-auto flex flex-wrap gap-2">
        {role !== "cashier" && <button className={btn} onClick={() => setDialog("cash")}>Cash in / out</button>}
        {canOpenDrawer() && <button className={btn} onClick={async () => { const reason = (window.prompt("Reason for opening the drawer without a sale (required)") || "").trim(); if (!reason) return; try { await api("drawer-log", { orgId, method: "POST", body: { registerId, kind: "NO_SALE", reason } }); await openDrawer(); setErr(""); } catch (e) { setErr(e.message || String(e)); } }}>No sale</button>}
        <button className={btn} onClick={() => { loadShift(); setDialog("report"); }}>Shift report</button>
        <button className={btn} onClick={() => { if (queued > 0) { setErr(`${queued} offline sale${queued === 1 ? " hasn't" : "s haven't"} synced yet. Wait for ${queued === 1 ? "it" : "them"} to sync before closing, so the cash count is right.`); return; } setDialog("close"); }}>Close shift</button>
      </span></>}
    {err && <p className="text-sm text-red-500 w-full">{err}</p>}
    {dialog === "open" && <OpenShiftDialog orgId={orgId} register={reg} onClose={() => setDialog(null)} onDone={refresh} />}
    {dialog === "cash" && <CashMoveDialog orgId={orgId} shift={shift} onClose={() => setDialog(null)} onDone={() => { setDialog(null); loadShift(); }} />}
    {dialog === "report" && shift && <Modal title={`Shift ${shift.shiftNumber}`} wide onClose={() => setDialog(null)}><ShiftReport shift={shift} currency={settings.currency} /></Modal>}
    {dialog === "close" && <CloseShiftDialog orgId={orgId} shift={shift} currency={settings.currency} onClose={() => setDialog(null)} onDone={refresh} setErr={setErr} />}
  </div>;
}
function OpenShiftDialog({ orgId, register, onClose, onDone }) {
  const [float, setFloat] = useState(""); const [err, setErr] = useState("");
  return <Modal title={`Open a shift on ${register.name}`} onClose={onClose}>
    <label className="text-sm">Opening float (cash in the drawer now)<input autoFocus className={field} inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} placeholder="e.g. 5000" /></label>
    {err && <p className="text-sm text-red-500 mt-2">{err}</p>}
    <button className={`${primary} mt-3`} onClick={async () => { try { await api("shifts", { orgId, method: "POST", body: { registerId: register.id, openingFloat: Number(float || 0) } }); onDone(); } catch (e) { setErr(e.message); } }}>Open shift</button>
  </Modal>;
}
function CashMoveDialog({ orgId, shift, onClose, onDone }) {
  const [f, setF] = useState({ type: "OUT", amount: "", reason: "" }); const [err, setErr] = useState("");
  return <Modal title="Cash in / cash out" onClose={onClose}>
    <div className="flex gap-2 mb-2">{[["IN", "Cash in"], ["OUT", "Cash out"]].map(([k, l]) => <button key={k} className={f.type === k ? primary : btn} onClick={() => setF({ ...f, type: k })}>{l}</button>)}</div>
    <input aria-label="Cash amount" className={field} inputMode="decimal" placeholder="Amount" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
    <input aria-label="Cash reason" className={`${field} mt-2`} placeholder="Reason, e.g. bank drop, change top-up" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
    {err && <p className="text-sm text-red-500 mt-2">{err}</p>}
    <button className={`${primary} mt-3`} onClick={async () => { try { await api(`shifts/${shift.id}/cash`, { orgId, method: "POST", body: { type: f.type, amount: Number(f.amount), reason: f.reason } }); onDone(); } catch (e) { setErr(e.message); } }}>Record</button>
  </Modal>;
}
function CloseShiftDialog({ orgId, shift, currency, onClose, onDone }) {
  const [counted, setCounted] = useState(""); const [note, setNote] = useState(""); const [err, setErr] = useState(""); const [closed, setClosed] = useState(null);
  if (closed) return <Modal title={`Shift ${closed.shiftNumber} closed`} wide onClose={onDone}>
    <p className={`text-lg font-bold ${closed.overShort === 0 ? "text-emerald-600" : "text-amber-600"}`}>{closed.overShort === 0 ? "Cash balances exactly." : closed.overShort > 0 ? `Over by ${money(closed.overShort, currency)}` : `Short by ${money(-closed.overShort, currency)}`}</p>
    {closed.flagged && <p className="text-sm text-amber-600">This is beyond the company's tolerance and is flagged for a manager.</p>}
    <ShiftReport shift={closed} currency={currency} />
    <button className={`${primary} mt-3`} onClick={onDone}>Done</button>
  </Modal>;
  return <Modal title={`Close shift ${shift.shiftNumber}`} onClose={onClose}>
    <p className="text-sm mb-2">Count the cash in the drawer and enter the total. The expected amount is compared after you close, so the count stays honest.</p>
    <input autoFocus aria-label="Counted cash" className={field} inputMode="decimal" placeholder="Counted cash" value={counted} onChange={(e) => setCounted(e.target.value)} />
    <input aria-label="Close note" className={`${field} mt-2`} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
    {err && <p className="text-sm text-red-500 mt-2">{err}</p>}
    <button className={`${primary} mt-3`} disabled={counted === ""} onClick={async () => { try { const d = await api(`shifts/${shift.id}/close`, { orgId, method: "POST", body: { countedCash: Number(counted), note } }); setClosed(d.shift); } catch (e) { setErr(e.message); } }}>Close shift</button>
  </Modal>;
}
const TENDER_NAMES = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", MANUAL_REFERENCE: "Other", EXCHANGE_CREDIT: "Exchange credit", EXCHANGE: "Exchange", GIFT_CARD: "Gift card", STORE_CREDIT: "Store credit" };
function ShiftReport({ shift, currency }) {
  const r = shift.report; if (!r) return <p className={muted}>No report.</p>;
  return <div className="text-sm space-y-1">
    <Row k="Opening float" v={money(shift.openingFloat, currency)} />
    <Row k={`Sales (${r.sales})`} v={money(r.salesTotal, currency)} />
    {Object.entries(r.byTender).map(([k, v]) => <Row key={k} k={<span className="ml-3">{TENDER_NAMES[k] || k}</span>} v={money(v, currency)} />)}
    <Row k={`Refunds (${r.refunds})`} v={`−${money(r.refundTotal, currency)}`} />
    <Row k={`Voids (${r.voids})`} v={money(r.voidTotal, currency)} />
    <Row k="Discounts given" v={money(r.discounts, currency)} /><Row k="Tax collected" v={money(r.tax, currency)} />
    <Row k="Cash in / out" v={`+${money(r.cashIn, currency)} / −${money(r.cashOut, currency)}`} />
    <Row k={<b>Expected cash</b>} v={<b>{money(shift.expected, currency)}</b>} />
    {shift.counted !== null && <><Row k="Counted" v={money(shift.counted, currency)} /><Row k="Over / short" v={money(shift.overShort, currency)} /></>}
    {r.moves.length > 0 && <div className="pt-1"><p className="font-semibold">Cash movements</p>{r.moves.map((x) => <p key={x.id} className="text-xs">{x.type === "IN" ? "In" : "Out"} {money(x.amount, currency)} · {x.reason} · {x.by}</p>)}</div>}
    <div className="pt-1"><p className="font-semibold">By employee</p>{Object.entries(r.byEmployee).map(([k, v]) => <p key={k} className="text-xs">{k}: {v.sales} sale(s) {money(v.salesTotal, currency)}{v.refunds ? `, ${v.refunds} refund(s) ${money(v.refundTotal, currency)}` : ""}</p>)}</div>
    {shift.corrections?.length > 0 && <div className="pt-1"><p className="font-semibold">Count corrections</p>{shift.corrections.map((x, i) => <p key={i} className="text-xs">{money(x.from, currency)} → {money(x.to, currency)} by {x.by}: {x.reason}</p>)}</div>}
    {shift.review && <p className="text-xs text-emerald-600">Reviewed by {shift.review.by}{shift.review.note ? `: ${shift.review.note}` : ""}</p>}
  </div>;
}
function Shifts({ orgId, settings, role }) {
  const [filter, setFilter] = useState(role === "manager" ? "NEEDS_REVIEW" : ""); const [list, setList] = useState(null); const [open, setOpen] = useState(null); const [err, setErr] = useState("");
  const load = useCallback(() => api(`shifts${filter ? `?status=${filter}` : ""}`, { orgId }).then((d) => setList(d.shifts)).catch((e) => setErr(e.message)), [orgId, filter]);
  useEffect(() => { load(); }, [load]);
  const act = async (path, body) => { setErr(""); try { const d = await api(`shifts/${open.id}/${path}`, { orgId, method: "POST", body }); setOpen(d.shift); load(); } catch (e) { setErr(e.message); } };
  return <div className={`${card} p-3 space-y-2`}>
    <div className="flex flex-wrap gap-2">{[["", "All"], ["OPEN", "Open"], ["CLOSED", "Closed"], ["NEEDS_REVIEW", "Waiting for review"]].map(([k, l]) => <button key={k} className={filter === k ? primary : btn} onClick={() => setFilter(k)}>{l}</button>)}</div>
    {err && <p className="text-sm text-red-500">{err}</p>}
    {!list ? <p className={muted}>Loading…</p> : !list.length ? <p className={muted}>No shifts here.</p> : <table className="w-full text-sm"><thead><tr className={`text-left ${muted}`}><th>Shift</th><th>Opened</th><th>Status</th><th className="text-right">Over / short</th><th /></tr></thead>
      <tbody>{list.map((s) => <tr key={s.id} className="border-t border-[var(--inaya-border)]"><td>{s.shiftNumber}</td><td>{s.openedBy}<br /><span className={`text-xs ${muted}`}>{new Date(s.openedAt).toLocaleString()}</span></td><td>{s.status === "OPEN" ? "Open" : s.review ? "Reviewed" : s.flagged ? <span className="text-amber-600">Flagged</span> : "Closed"}</td><td className="text-right">{s.overShort === null ? "-" : money(s.overShort, settings.currency)}</td><td className="text-right"><button className={btn} onClick={async () => { try { const d = await api(`shifts/${s.id}`, { orgId }); setOpen(d.shift); } catch (e) { setErr(e.message); } }}>Open</button></td></tr>)}</tbody></table>}
    {open && <Modal title={`Shift ${open.shiftNumber}`} wide onClose={() => setOpen(null)}>
      <ShiftReport shift={open} currency={settings.currency} />
      {err && <p className="text-sm text-red-500 mt-2">{err}</p>}
      {role === "manager" && open.status === "CLOSED" && <div className="flex flex-wrap gap-2 mt-3">
        {!open.review && <button className={primary} onClick={() => act("review", { note: window.prompt("Review note (optional)") ?? "" })}>Mark reviewed</button>}
        <button className={btn} onClick={() => { const v = window.prompt("Corrected counted cash"); if (v === null) return; const reason = window.prompt("Reason for the correction"); if (!reason) return; act("correct", { countedCash: Number(v), reason }); }}>Correct the count</button>
      </div>}
    </Modal>}
  </div>;
}

// ================================================================= Sale detail, returns, exchanges and voids (Master SOW 6.7)
function SaleDialog({ orgId, settings, role, saleId, onClose }) {
  const [sale, setSale] = useState(null); const [view, setView] = useState("receipt"); const [err, setErr] = useState(""); const [refundNo, setRefundNo] = useState(null);
  const load = useCallback(() => api(`sales/${saleId}`, { orgId }).then((d) => setSale(d.sale)).catch((e) => setErr(e.message)), [orgId, saleId]);
  useEffect(() => { load(); }, [load]);
  if (view === "return" && sale) return <ReturnDialog orgId={orgId} settings={settings} sale={sale} onClose={() => setView("receipt")} onDone={(r) => { load(); setRefundNo(r.refundNumber); setView("refund"); }} />;
  if (view === "void" && sale) return <VoidDialog orgId={orgId} sale={sale} role={role} onClose={() => setView("receipt")} onDone={() => { load(); setView("receipt"); }} />;
  if (view === "refund") return <RefundReceiptDialog orgId={orgId} saleId={saleId} refundNumber={refundNo} onClose={() => setView("receipt")} />;
  const returnable = sale && ["COMPLETED", "PARTIALLY_REFUNDED"].includes(sale.status);
  return <Modal title={sale ? `Sale ${sale.saleNumber}` : "Sale"} onClose={onClose}>
    {err && <p className="text-red-500 text-sm">{err}</p>}
    {sale && <>
      {sale.status === "VOIDED" && <p className="text-sm text-red-500 mb-2">Voided by {sale.voided.by}{sale.voided.approvedBy ? ` (approved by ${sale.voided.approvedBy})` : ""}: {sale.voided.reason}</p>}
      {sale.refunds.length > 0 && <div className="text-sm mb-2"><p className="font-semibold">Returns</p>{sale.refunds.map((r) => <p key={r.refundNumber}><button className="underline" onClick={() => { setRefundNo(r.refundNumber); setView("refund"); }}>{r.refundNumber}</button> · {money(r.total, sale.currency)} · {r.reason} · {r.processedBy}{r.exchangeSaleId ? " · exchange" : ""}</p>)}</div>}
      <ReceiptLoader orgId={orgId} saleId={saleId} key={`${sale.refunded}${sale.status}`} />
      <div className="flex flex-wrap gap-2 mt-3">
        {returnable && <button className={primary} onClick={() => setView("return")}>Return or exchange items</button>}
        {sale.status === "COMPLETED" && !sale.refunds.length && <button className={btn} onClick={() => setView("void")}>Void sale</button>}
      </div>
    </>}
  </Modal>;
}
function ReceiptLoader({ orgId, saleId }) {
  const [r, setR] = useState(null);
  useEffect(() => { api(`sales/${saleId}/receipt`, { orgId }).then((d) => setR(d.receipt)).catch(() => {}); }, [orgId, saleId]);
  return r ? <><Receipt r={r} /><button className={`${btn} mt-2`} onClick={() => printReceipt(r)}>Reprint receipt</button><ReceiptActions orgId={orgId} saleId={saleId} /></> : <p className={muted}>Loading receipt…</p>;
}
const DISPOSITION_NAMES = { RESTOCK: "Back on the shelf", QUARANTINE: "Quarantine (inspect first)", DAMAGED: "Damaged (write off)", NON_RESTOCKABLE: "Not restockable" };
function ReturnDialog({ orgId, settings, sale, onClose, onDone }) {
  const [qty, setQty] = useState(() => sale.lines.map(() => 0)); const [disp, setDisp] = useState(() => sale.lines.map(() => "RESTOCK"));
  const [reason, setReason] = useState(""); const [refundTo, setRefundTo] = useState([]); const [exchange, setExchange] = useState(null); const [products, setProducts] = useState([]);
  const [preview, setPreview] = useState(null); const [err, setErr] = useState(""); const [approval, setApproval] = useState(null); const [busy, setBusy] = useState(false); const keyRef = useRef(newKey());
  const registerId = savedRegister(orgId) || undefined;
  useEffect(() => { if (exchange && !products.length) fetch(`/api/orgs/inventory/products?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => setProducts((d.products || []).filter((p) => p.status === "ACTIVE"))).catch(() => {}); }, [exchange, orgId, products.length]);
  const body = useMemo(() => ({ saleId: sale.id, reason: reason.trim() || "(reason pending)", registerId, lines: sale.lines.map((l, i) => ({ lineIndex: i, quantity: qty[i], disposition: disp[i] })).filter((l) => l.quantity > 0),
    refundTo: refundTo.length ? refundTo.map((t) => ({ method: t.method, amount: t.method === "CASH" ? undefined : Number(t.amount), reference: t.reference || undefined })) : undefined,
    exchange: exchange ? { lines: exchange.lines.filter((l) => l.productId && Number(l.quantity) > 0).map((l) => ({ productId: l.productId, quantity: Number(l.quantity) })), tenders: Number(exchange.pay) > 0 ? [{ method: "CASH", amount: Number(exchange.pay) }] : [] } : undefined }), [sale, reason, registerId, qty, disp, refundTo, exchange]);
  useEffect(() => {
    if (!body.lines.length || (exchange && !body.exchange.lines.length)) { setPreview(null); return; }
    const t = setTimeout(() => api("returns/preview", { orgId, method: "POST", body }).then((d) => { setPreview(d); setErr(""); }).catch((e) => { setPreview(null); setErr(e.message); }), 300);
    return () => clearTimeout(t);
  }, [orgId, body, exchange]);
  useEffect(() => { if (approval?.status !== "PENDING") return; const t = setInterval(() => api(`approvals/${approval.id}`, { orgId }).then((d) => setApproval((a) => ({ ...a, status: d.status, by: d.decidedBy }))).catch(() => {}), 3000); return () => clearInterval(t); }, [orgId, approval?.id, approval?.status]);
  const needs = preview?.approvalNeeded; const ok = preview && reason.trim().length >= 3 && (!needs || approval?.status === "APPROVED");
  const submit = async () => { setBusy(true); setErr(""); try { const d = await api("returns", { orgId, method: "POST", body: { ...body, idempotencyKey: keyRef.current, approvalId: approval?.status === "APPROVED" ? approval.id : undefined } }); onDone(d.refund); } catch (e) { setErr(e.message); if (!["APPROVAL_REQUIRED", "APPROVAL_INVALID"].includes(e.code)) keyRef.current = newKey(); } finally { setBusy(false); } };
  return <Modal title={`Return from ${sale.saleNumber}`} wide onClose={onClose}>
    <p className={`text-xs ${muted} mb-2`}>Sold {new Date(sale.completedAt).toLocaleDateString()} · return window {settings.returnPolicy.days} days · refunds go back to how the customer paid.</p>
    <ul className="divide-y divide-[var(--inaya-border)]">{sale.lines.map((l, i) => { const left = l.quantity - l.returnedQty; return <li key={i} className="py-2 grid sm:grid-cols-[1fr_auto] gap-2 items-center">
      <span className="text-sm">{l.name} <span className={muted}>· {l.quantity} sold{l.returnedQty ? `, ${l.returnedQty} returned` : ""} · {money(l.total, sale.currency)}</span></span>
      {left > 0 ? <span className="flex gap-2"><input aria-label={`Return quantity for ${l.name}`} className={`${field} !w-20`} inputMode="decimal" value={qty[i]} onChange={(e) => { const v = Math.max(0, Math.min(left, Number(e.target.value) || 0)); setQty((q) => q.map((x, k) => (k === i ? v : x))); }} />
        <select aria-label={`What happens to ${l.name}`} className={`${field} !w-auto`} value={disp[i]} onChange={(e) => setDisp((d) => d.map((x, k) => (k === i ? e.target.value : x)))}>{Object.entries(DISPOSITION_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></span> : <span className={`text-xs ${muted}`}>all returned</span>}
    </li>; })}</ul>
    <input aria-label="Return reason" className={`${field} mt-2`} placeholder="Reason for the return (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
    <div className="flex flex-wrap gap-2 mt-2">
      <button className={!exchange ? primary : btn} onClick={() => setExchange(null)}>Refund</button>
      <button className={exchange ? primary : btn} onClick={() => setExchange(exchange || { lines: [{ productId: "", quantity: 1 }], pay: "" })}>Exchange for other items</button>
      {!exchange && <select aria-label="Refund method" className={`${field} !w-auto`} value={refundTo[0]?.method || ""} onChange={(e) => setRefundTo(e.target.value ? [{ method: e.target.value, amount: "", reference: "" }] : [])}><option value="">Back to the original payment</option><option value="CASH">Cash</option><option value="BANK_TRANSFER">Bank transfer</option><option value="MANUAL_REFERENCE">Other (reference)</option>{sale.customerId && <option value="STORE_CREDIT">Store credit</option>}{sale.tenders?.some((t) => t.method === "GIFT_CARD") && <option value="GIFT_CARD">Back onto the gift card</option>}</select>}
    </div>
    {!exchange && refundTo[0] && !["CASH", "STORE_CREDIT", "GIFT_CARD"].includes(refundTo[0].method) && <div className="grid grid-cols-2 gap-2 mt-2"><input aria-label="Refund amount" className={field} inputMode="decimal" placeholder="Amount" value={refundTo[0].amount} onChange={(e) => setRefundTo([{ ...refundTo[0], amount: e.target.value }])} /><input aria-label="Refund reference" className={field} placeholder="Reference" value={refundTo[0].reference} onChange={(e) => setRefundTo([{ ...refundTo[0], reference: e.target.value }])} /></div>}
    {exchange && <div className="mt-2 space-y-2">{exchange.lines.map((l, i) => <div key={i} className="grid grid-cols-[1fr_80px] gap-2">
      <select aria-label="Exchange product" className={field} value={l.productId} onChange={(e) => setExchange({ ...exchange, lines: exchange.lines.map((x, k) => (k === i ? { ...x, productId: e.target.value } : x)) })}><option value="">Choose the replacement item</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku}) · {money(p.unitPrice, settings.currency)}</option>)}</select>
      <input aria-label="Exchange quantity" className={field} inputMode="decimal" value={l.quantity} onChange={(e) => setExchange({ ...exchange, lines: exchange.lines.map((x, k) => (k === i ? { ...x, quantity: e.target.value } : x)) })} /></div>)}
      <button className={btn} onClick={() => setExchange({ ...exchange, lines: [...exchange.lines, { productId: "", quantity: 1 }] })}>Add another item</button>
      {preview?.exchange?.toPay > 0 && <label className="text-sm block">Customer pays the difference in cash ({money(preview.exchange.toPay, sale.currency)})<input aria-label="Exchange cash paid" className={field} inputMode="decimal" value={exchange.pay} onChange={(e) => setExchange({ ...exchange, pay: e.target.value })} /></label>}
    </div>}
    {preview && <div className="border-t border-[var(--inaya-border)] mt-3 pt-2 text-sm space-y-1">
      <Row k="Refund (before tax)" v={money(preview.refund.net, sale.currency)} /><Row k="Tax reversed" v={money(preview.refund.tax, sale.currency)} /><Row k={<b>Refund total</b>} v={<b>{money(preview.refund.total, sale.currency)}</b>} />
      {preview.refund.tenders.map((t, i) => <Row key={i} k={<span className="ml-3">{TENDER_NAMES[t.method] || t.method}{t.reference ? ` (${t.reference})` : ""}</span>} v={money(t.amount, sale.currency)} />)}
      {preview.exchange && <><Row k="New items" v={money(preview.exchange.total, sale.currency)} /><Row k="Customer pays" v={money(preview.exchange.toPay, sale.currency)} /></>}
      {preview.exceptions.map((x, i) => <p key={i} className="text-xs text-amber-600">{exceptionText(x, sale.currency)}</p>)}
    </div>}
    {needs && approval?.status !== "APPROVED" && <div className="mt-2 text-sm">{!approval ? <button className={btn} disabled={reason.trim().length < 3} onClick={async () => { try { const r = await api("returns/approval", { orgId, method: "POST", body }); setApproval({ id: r.approvalId, status: "PENDING" }); } catch (e) { setErr(e.message); } }}>Ask a {needs} to approve</button> : <p className={muted}>{approval.status === "PENDING" ? `Waiting for a ${needs}…` : approval.status === "REJECTED" ? "Rejected." : "Expired; ask again."}</p>}</div>}
    {approval?.status === "APPROVED" && <p className="text-sm text-emerald-600 mt-2">Approved by {approval.by}.</p>}
    {err && <p className="text-sm text-red-500 mt-2" role="alert">{err}</p>}
    <button className={`${primary} w-full mt-3`} disabled={!ok || busy} onClick={submit}>{busy ? "Processing…" : exchange ? "Complete exchange" : "Complete refund"}</button>
  </Modal>;
}
function exceptionText(x, cur) {
  if (x.kind === "return_window") return `Outside the ${x.policyDays}-day return window (${x.days} days): needs a manager.`;
  if (x.kind === "refund") return `Refunds need a ${x.needed}'s approval.`;
  if (x.kind === "refund_method") return `${TENDER_NAMES[x.method] || x.method} refund of ${money(x.amount, cur)} is more than that payment method can give back (${money(x.originalLeft, cur)}): needs a supervisor.`;
  if (x.kind === "void") return `Void ${x.saleNumber}${x.reason ? `: ${x.reason}` : ""}`;
  if (x.kind === "price_override") return `Price changed ${x.from ?? "-"} → ${x.to}`;
  return `${x.kind === "sale_discount" ? "Whole-sale" : "Line"} discount ${x.percent}%`;
}
function VoidDialog({ orgId, sale, role, onClose, onDone }) {
  const [reason, setReason] = useState(""); const [approval, setApproval] = useState(null); const [err, setErr] = useState(""); const needs = role === "cashier";
  useEffect(() => { if (approval?.status !== "PENDING") return; const t = setInterval(() => api(`approvals/${approval.id}`, { orgId }).then((d) => setApproval((a) => ({ ...a, status: d.status, by: d.decidedBy }))).catch(() => {}), 3000); return () => clearInterval(t); }, [orgId, approval?.id, approval?.status]);
  return <Modal title={`Void ${sale.saleNumber}`} onClose={onClose}>
    <p className="text-sm mb-2">A void cancels the whole sale ({money(sale.totals.total, sale.currency)}): stock goes back and the customer's history and the books are reversed. Give the money back the way it was paid.</p>
    <input autoFocus aria-label="Void reason" className={field} placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
    {needs && approval?.status !== "APPROVED" && (!approval ? <button className={`${btn} mt-2`} disabled={reason.trim().length < 3} onClick={async () => { try { const r = await api(`sales/${sale.id}/void-approval`, { orgId, method: "POST", body: { reason } }); setApproval({ id: r.approvalId, status: "PENDING" }); } catch (e) { setErr(e.message); } }}>Ask a supervisor to approve</button> : <p className={`text-sm mt-2 ${muted}`}>{approval.status === "PENDING" ? "Waiting for a supervisor…" : approval.status === "REJECTED" ? "Rejected." : "Expired; ask again."}</p>)}
    {approval?.status === "APPROVED" && <p className="text-sm text-emerald-600 mt-2">Approved by {approval.by}.</p>}
    {err && <p className="text-sm text-red-500 mt-2">{err}</p>}
    <button className={`${primary} w-full mt-3`} disabled={reason.trim().length < 3 || (needs && approval?.status !== "APPROVED")} onClick={async () => { try { await api(`sales/${sale.id}/void`, { orgId, method: "POST", body: { reason, approvalId: approval?.id } }); onDone(); } catch (e) { setErr(e.message); } }}>Void sale</button>
  </Modal>;
}
function RefundReceiptDialog({ orgId, saleId, refundNumber, onClose }) {
  const [r, setR] = useState(null); const [err, setErr] = useState("");
  useEffect(() => { api(`sales/${saleId}/refunds/${refundNumber}/receipt`, { orgId }).then((d) => setR(d.receipt)).catch((e) => setErr(e.message)); }, [orgId, saleId, refundNumber]);
  return <Modal title={`Refund ${refundNumber}`} onClose={onClose}>
    {err && <p className="text-red-500">{err}</p>}
    {r && <><div className="font-mono text-xs space-y-1" id="pos-receipt">
      <p className="text-center font-bold">{r.company}</p><p className="text-center">{r.location}</p>
      <p className="text-center">REFUND {r.refundNumber} · {new Date(r.createdAt).toLocaleString()}</p><p className="text-center">Original sale {r.saleNumber} ({new Date(r.originalDate).toLocaleDateString()})</p><hr />
      {r.lines.map((l, i) => <div key={i}><div className="flex justify-between"><span>{l.name} × {l.quantity}</span><span>−{money(l.total, r.currency)}</span></div><div className="text-[10px]">{DISPOSITION_NAMES[l.disposition] || l.disposition}{l.taxRate ? ` · tax ${l.taxRate}% reversed ${money(l.tax, r.currency)}` : ""}</div></div>)}<hr />
      <div className="flex justify-between"><span>Refund before tax</span><span>{money(r.net, r.currency)}</span></div><div className="flex justify-between"><span>Tax reversed</span><span>{money(r.tax, r.currency)}</span></div>
      <div className="flex justify-between font-bold"><span>REFUND TOTAL</span><span>{money(r.total, r.currency)}</span></div>
      {r.tenders.map((t, i) => <div key={i} className="flex justify-between"><span>{TENDER_NAMES[t.method] || t.method}{t.reference ? ` (${t.reference})` : ""}</span><span>{money(t.amount, r.currency)}</span></div>)}
      <hr /><p>Reason: {r.reason}</p><p>Processed by {r.processedBy}{r.approvedBy ? `, approved by ${r.approvedBy}` : ""}</p>
    </div><button className={`${primary} mt-3`} onClick={() => printReceipt({ saleNumber: r.refundNumber })}>Print refund receipt</button><ReceiptActions orgId={orgId} saleId={saleId} refundNumber={refundNumber} /></>}
  </Modal>;
}

// ================================================================= Receipt actions (Master SOW 6.10)
function ReceiptActions({ orgId, saleId, refundNumber = null }) {
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  const pdfUrl = `/api/orgs/commerce/sales/${saleId}${refundNumber ? `/refunds/${refundNumber}` : ""}/receipt.pdf?orgId=${orgId}`;
  const go = async (kind) => {
    setErr(""); setMsg("");
    if (kind === "email") { const to = window.prompt("Customer's email address"); if (!to) return; setBusy(kind); try { await api(`sales/${saleId}/email-receipt`, { orgId, method: "POST", body: { to, refundNumber } }); setMsg(`Receipt emailed to ${to}.`); } catch (e) { setErr(e.message); } finally { setBusy(""); } return; }
    setBusy(kind); try { const d = await api(`sales/${saleId}/save-receipt`, { orgId, method: "POST", body: { refundNumber } }); setMsg(`Saved to Documents (${d.bucket}/${d.key}).`); } catch (e) { setErr(e.message); } finally { setBusy(""); }
  };
  return <div className="mt-2 print:hidden"><div className="flex flex-wrap gap-2">
    <a className={`${btn} inline-flex items-center`} href={pdfUrl} download>Download PDF</a>
    <button className={btn} disabled={!!busy} onClick={() => go("email")}>{busy === "email" ? "Sending…" : "Email receipt"}</button>
    <button className={btn} disabled={!!busy} onClick={() => go("save")}>{busy === "save" ? "Saving…" : "Save to Documents"}</button>
  </div>{msg && <p className="text-xs text-emerald-600 mt-1">{msg}</p>}{err && <p className="text-xs text-red-500 mt-1">{err}</p>}</div>;
}

// ================================================================= Reports (Master SOW 6.11)
const DIM_NAMES = { day: "Day", hour: "Hour", employee: "Employee", register: "Register", branch: "Branch", product: "Product", category: "Category" };
function Reports({ orgId, settings, role }) {
  const today = new Date(); const iso = (d) => d.toISOString().slice(0, 10);
  const [range, setRange] = useState({ from: iso(new Date(today.getTime() - 6 * 86400000)), to: iso(today) });
  const [rep, setRep] = useState(null); const [err, setErr] = useState(""); const [dim, setDim] = useState("day"); const [drill, setDrill] = useState(null); const [open, setOpen] = useState(null);
  const q = `from=${new Date(`${range.from}T00:00:00`).toISOString()}&to=${new Date(new Date(`${range.to}T00:00:00`).getTime() + 86400000).toISOString()}`;
  const load = useCallback(() => { setErr(""); api(`reports?${q}`, { orgId }).then(setRep).catch((e) => setErr(e.message)); }, [orgId, q]);
  useEffect(() => { load(); }, [load]);
  const cur = rep?.currency || settings.currency;
  const showDrill = async (title, extra) => { try { const d = await api(`reports/transactions?${q}${extra}`, { orgId }); setDrill({ title, ...d }); } catch (e) { setErr(e.message); } };
  const preset = (days) => setRange({ from: iso(new Date(today.getTime() - (days - 1) * 86400000)), to: iso(today) });
  const T = rep?.totals;
  const Tile = ({ k, v, sub, onClick }) => <button className={`${card} p-3 text-left ${onClick ? "hover:border-[var(--inaya-accent)]" : "cursor-default"}`} onClick={onClick}><p className={`text-xs ${muted}`}>{k}</p><p className="text-lg font-bold">{v}</p>{sub && <p className={`text-xs ${muted}`}>{sub}</p>}</button>;
  return <div className="space-y-3">
    <div className={`${card} p-3 flex flex-wrap items-end gap-2`}>
      {[[1, "Today"], [7, "7 days"], [30, "30 days"]].map(([d, l]) => <button key={d} className={btn} onClick={() => preset(d)}>{l}</button>)}
      <label className="text-xs">From<input type="date" aria-label="Report from" className={field} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
      <label className="text-xs">To<input type="date" aria-label="Report to" className={field} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
      <span className={`text-xs ${muted} ml-auto`}>Times in {rep?.period.timezone || settings.timezone}. Click any figure to see the sales behind it.</span>
    </div>
    {err && <p className="text-sm text-red-500">{err}</p>}
    {!rep ? <p className={muted}>Loading…</p> : <>
      <div className="grid gap-2 grid-cols-2 md:grid-cols-4">
        <Tile k="Gross sales" v={money(T.gross, cur)} sub={`${T.sales} sale(s)`} onClick={() => showDrill("All sales", "&kind=sale")} />
        <Tile k="Discounts" v={`−${money(T.discounts, cur)}`} />
        <Tile k="Returns" v={`−${money(T.returns, cur)}`} sub={`${T.refunds} refund(s)`} onClick={() => showDrill("Refunds", "&kind=refund")} />
        <Tile k="Net sales" v={money(T.net, cur)} sub="before tax" />
        <Tile k="Tax" v={money(T.tax, cur)} />
        <Tile k="Total collected" v={money(T.totalCollected, cur)} />
        <Tile k="Average sale" v={money(T.atv, cur)} sub={`${T.upt} items per sale`} />
        {T.grossMargin && <Tile k="Gross margin" v={T.grossMargin.percent === null ? "-" : `${money(T.grossMargin.amount, cur)} (${T.grossMargin.percent}%)`} sub={T.grossMargin.reliable ? "every item has a cost" : `partial: cost known for ${T.grossMargin.costCoverage ?? 0}% of items`} />}
        <Tile k="Voids" v={`${T.voids.count} · ${money(T.voids.total, cur)}`} onClick={() => showDrill("Voided sales", "&kind=void")} />
        <Tile k="Overrides" v={`${T.overrides.priceOverrides} price change(s)`} sub={`${T.overrides.approvedSales} sale(s) needed approval`} />
        <Tile k="Cash over / short" v={money(rep.cashOverShortTotal, cur)} sub={`${rep.cashDrawers.length} shift(s) closed`} />
        <Tile k="Sales orders" v={rep.orders.count} sub={Object.entries(rep.orders.byStatus).map(([k, v]) => `${k.toLowerCase()} ${v.count}`).join(" · ") || "none"} />
      </div>
      <div className={`${card} p-3`}><h3 className="font-bold text-sm mb-1">Payment methods (net of refunds)</h3>
        <div className="flex flex-wrap gap-4 text-sm">{Object.entries(rep.paymentMethods).map(([k, v]) => <span key={k}>{TENDER_NAMES[k] || k}: <b>{money(v, cur)}</b></span>)}{!Object.keys(rep.paymentMethods).length && <span className={muted}>No payments in this period.</span>}</div></div>
      <div className={`${card} p-3 space-y-2`}>
        <div className="flex flex-wrap gap-2">{Object.entries(DIM_NAMES).map(([k, l]) => <button key={k} className={dim === k ? primary : btn} onClick={() => setDim(k)}>{l}</button>)}</div>
        {!rep.by[dim].length ? <p className={muted}>No sales in this period.</p> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className={`text-left ${muted}`}><th>{DIM_NAMES[dim]}</th><th className="text-right">Sales</th><th className="text-right">Units</th><th className="text-right">Gross</th><th className="text-right">Discounts</th><th className="text-right">Returns</th><th className="text-right">Net</th><th className="text-right">Total</th></tr></thead>
          <tbody>{rep.by[dim].map((b) => <tr key={b.key} className="border-t border-[var(--inaya-border)] hover:bg-[var(--inaya-surface-2,transparent)] cursor-pointer" onClick={() => showDrill(`${DIM_NAMES[dim]}: ${dim === "hour" ? `${b.key}:00` : b.key}`, `&dimension=${dim}&value=${encodeURIComponent(b.key)}`)}>
            <td>{dim === "hour" ? `${b.key}:00` : b.key}</td><td className="text-right">{b.sales}</td><td className="text-right">{b.units}</td><td className="text-right">{money(b.gross, cur)}</td><td className="text-right">{money(b.discounts, cur)}</td><td className="text-right">{money(b.returns, cur)}</td><td className="text-right font-semibold">{money(b.net, cur)}</td><td className="text-right">{money(b.total, cur)}</td></tr>)}</tbody></table></div>}
      </div>
      {rep.cashDrawers.length > 0 && <div className={`${card} p-3`}><h3 className="font-bold text-sm mb-1">Cash drawer reconciliation</h3>
        <table className="w-full text-sm"><thead><tr className={`text-left ${muted}`}><th>Shift</th><th>Closed</th><th className="text-right">Expected</th><th className="text-right">Counted</th><th className="text-right">Over / short</th></tr></thead>
          <tbody>{rep.cashDrawers.map((d) => <tr key={d.shiftId} className="border-t border-[var(--inaya-border)]"><td>{d.shiftNumber}{d.flagged ? <span className="text-amber-600 text-xs"> flagged</span> : null}{d.reviewed ? <span className="text-emerald-600 text-xs"> reviewed</span> : null}</td><td>{new Date(d.closedAt).toLocaleString()} · {d.closedBy}</td><td className="text-right">{money(d.expected, cur)}</td><td className="text-right">{money(d.counted, cur)}</td><td className="text-right">{money(d.overShort, cur)}</td></tr>)}</tbody></table></div>}
      <p className={`text-xs ${muted}`}>Gross = before discounts and returns, excluding tax. Net = gross − discounts − returns. Returns count on the day they were made. Voided sales are excluded from every figure except Voids.</p>
    </>}
    {drill && <Modal title={drill.title} wide onClose={() => setDrill(null)}>
      <p className={`text-xs ${muted} mb-2`}>{drill.count} transaction(s) · net {money(drill.net, cur)}</p>
      <table className="w-full text-sm"><thead><tr className={`text-left ${muted}`}><th>Receipt</th><th>Time</th><th>By</th><th className="text-right">Net</th><th className="text-right">Total</th></tr></thead>
        <tbody>{drill.transactions.map((x, i) => <tr key={i} className="border-t border-[var(--inaya-border)] cursor-pointer" onClick={() => setOpen(x.saleId)}><td>{x.number}{x.kind !== "sale" ? <span className={`text-xs ${x.kind === "void" ? "text-red-500" : "text-amber-600"}`}> {x.kind}</span> : null}</td><td>{new Date(x.at).toLocaleString()}</td><td>{x.employee}</td><td className="text-right">{money(x.net, cur)}</td><td className="text-right">{money(x.total, cur)}</td></tr>)}</tbody></table>
    </Modal>}
    {open && <SaleDialog orgId={orgId} settings={settings} role={role} saleId={open} onClose={() => setOpen(null)} />}
  </div>;
}

// ================================================================= Sales history
function Sales({ orgId, settings, role }) {
  const [sales, setSales] = useState(null); const [q, setQ] = useState(""); const [open, setOpen] = useState(null); const [err, setErr] = useState("");
  const load = useCallback(() => api("sales", { orgId }).then((d) => setSales(d.sales)).catch((e) => setErr(e.message)), [orgId]);
  useEffect(() => { load(); }, [load]);
  const find = async () => { setErr(""); try { const d = await api(`sales/by-number/${encodeURIComponent(q.trim())}`, { orgId }); setOpen(d.sale.id); } catch (e) { setErr(e.message); } };
  return <div className={`${card} p-3 space-y-2`}>
    <div className="flex gap-2"><input className={field} placeholder="Find by receipt number, e.g. S-000123" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && find()} /><button className={btn} onClick={find}>Find</button></div>
    {err && <p className="text-red-500 text-sm">{err}</p>}
    {!sales ? <p className={muted}>Loading…</p> : !sales.length ? <p className={muted}>No sales yet.</p> : <table className="w-full text-sm"><thead><tr className={`text-left ${muted}`}><th>Receipt</th><th>Time</th><th>Cashier</th><th className="text-right">Total</th><th /></tr></thead>
      <tbody>{sales.map((s) => <tr key={s.id} className="border-t border-[var(--inaya-border)]"><td>{s.saleNumber}</td><td>{new Date(s.completedAt).toLocaleString()}</td><td>{s.cashier}</td><td className="text-right">{s.status === "VOIDED" ? <span className="text-red-500 text-xs">VOIDED </span> : null}{money(s.totals.total, s.currency)}{s.refunded ? <span className="text-amber-600 text-xs"> (refunded {money(s.refunded, s.currency)})</span> : null}</td><td className="text-right"><button className={btn} onClick={() => setOpen(s.id)}>Open</button></td></tr>)}</tbody></table>}
    {open && <SaleDialog orgId={orgId} settings={settings} role={role} saleId={open} onClose={() => { setOpen(null); load(); }} />}
  </div>;
}

// ================================================================= Approvals (supervisors / managers)
function Approvals({ orgId, settings }) {
  const [list, setList] = useState(null); const [err, setErr] = useState("");
  const load = useCallback(() => api("approvals", { orgId }).then((d) => setList(d.approvals)).catch((e) => setErr(e.message)), [orgId]);
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);
  const decide = async (id, approve) => { const reason = window.prompt(approve ? "Reason (optional)" : "Why is this rejected?") ?? ""; try { await api(`approvals/${id}/decide`, { orgId, method: "POST", body: { approve, reason } }); load(); } catch (e) { setErr(e.message); } };
  return <div className={`${card} p-3`}>
    <p className={`text-sm ${muted} mb-2`}>Discounts, price changes, refunds and voids beyond someone's limit wait here. You cannot approve your own request.</p>
    {err && <p className="text-red-500 text-sm">{err}</p>}
    {!list ? <p className={muted}>Loading…</p> : !list.length ? <p className={muted}>Nothing waiting.</p> : list.map((a) => <div key={a.id} className="border-t border-[var(--inaya-border)] py-2">
      <p className="text-sm font-semibold">{a.subject === "return" ? "Return" : a.subject === "void" ? "Void" : "Sale"} · {a.requestedBy} · {money(a.total, a.currency)} · needs a {a.needed}</p>
      <ul className="text-xs list-disc ml-5">{a.items.map((x, i) => <li key={i}>{exceptionText(x, a.currency)}</li>)}</ul>
      <div className="flex gap-2 mt-1"><button className={primary} onClick={() => decide(a.id, true)}>Approve</button><button className={btn} onClick={() => decide(a.id, false)}>Reject</button></div>
    </div>)}
  </div>;
}

function SetPrice({ orgId, lists, run }) {
  const [products, setProducts] = useState([]); const [contacts, setContacts] = useState([]);
  const [f, setF] = useState({ target: "list", priceListId: "", customerId: "", productId: "", price: "" });
  useEffect(() => {
    fetch(`/api/orgs/inventory/products?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => setProducts(d.products || [])).catch(() => {});
    fetch(`/api/orgs/crm/contacts?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => setContacts(d.contacts || [])).catch(() => {});
  }, [orgId]);
  const body = () => ({ productId: f.productId, price: f.price === "" ? null : Number(f.price), ...(f.target === "list" ? { priceListId: f.priceListId } : { customerId: f.customerId }) });
  return <div className="border-t border-[var(--inaya-border)] pt-2 space-y-2">
    <p className="text-sm font-semibold">Set a special price</p>
    <div className="flex gap-2">{[["list", "For a price list"], ["customer", "For one customer"]].map(([k, l]) => <button key={k} className={f.target === k ? primary : btn} onClick={() => setF({ ...f, target: k })}>{l}</button>)}</div>
    {f.target === "list"
      ? <select aria-label="Price list" className={field} value={f.priceListId} onChange={(e) => setF({ ...f, priceListId: e.target.value })}><option value="">Choose a price list</option>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
      : <select aria-label="Customer" className={field} value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })}><option value="">Choose a customer</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
    <select aria-label="Product" className={field} value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}><option value="">Choose a product</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku}) · normal {p.unitPrice ?? "-"}</option>)}</select>
    <input aria-label="Special price" className={field} inputMode="decimal" placeholder="Price (leave empty to remove the special price)" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
    <button className={btn} disabled={!f.productId || !(f.priceListId || f.customerId)} onClick={() => run(() => api("prices", { orgId, method: "PUT", body: body() }), f.price === "" ? "Special price removed." : "Special price saved.")}>Save price</button>
  </div>;
}

// ================================================================= Setup (managers)
/** "Print on..." -- one receipt on any printer of this PC, without changing the till's settings. */
function PrintOnButton({ r }) {
  const [list, setList] = useState(null); const [msg, setMsg] = useState("");
  if (!inDesktopApp()) return null;
  return <span className="relative inline-block">
    <button className={btn} onClick={async () => { try { setList(list ? null : await listPrinters()); } catch (e) { setMsg(String(e.message || e)); } }}>Print on…</button>
    {list && <span className="absolute z-10 mt-1 left-0 min-w-[220px] rounded-lg border border-[var(--inaya-border)] bg-[var(--inaya-surface)] shadow p-1 flex flex-col">
      <button className="text-left text-sm px-2 py-1.5 rounded hover:bg-[var(--inaya-overlay-5)]" onClick={() => { setList(null); printReceipt(r); }}>Laser / inkjet (print dialog)</button>
      {list.map((p) => <button key={p} className="text-left text-sm px-2 py-1.5 rounded hover:bg-[var(--inaya-overlay-5)]" onClick={async () => { setList(null); try { await printOn(p, r, { paper: Number(loadPrintSettings().printer.paper) === 58 ? 58 : 80 }); setMsg(`Sent to ${p}.`); } catch (e) { setMsg(`${p}: ${e.message || e}`); } }}>{p} (receipt printer)</button>)}
    </span>}
    {msg && <span className={`ml-2 text-xs ${muted}`}>{msg}</span>}
  </span>;
}
function PrinterSetup() {
  const [ps, setPs] = useState(() => loadPrintSettings()); const [printers, setPrinters] = useState([]); const [ports, setPorts] = useState([]); const [msg, setMsg] = useState(""); const desktop = inDesktopApp();
  useEffect(() => { if (!desktop) return; listPrinters().then(setPrinters).catch(() => {}); listSerialPorts().then(setPorts).catch(() => {}); }, [desktop]);
  const set = (path, v) => { const n = { ...ps, printer: { ...ps.printer }, drawer: { ...ps.drawer } }; const [a, b] = path.split("."); if (b) n[a][b] = v; else n[a] = v; setPs(n); savePrintSettings(n); setMsg("Saved on this till."); };
  const layoutPick = <label className="block">Receipts on a laser / inkjet printer<select aria-label="Laser receipt layout" className={field} value={ps.pageLayout || "strip"} onChange={(e) => set("pageLayout", e.target.value)}><option value="strip">Till-roll strip (thermal printers)</option><option value="A4">Full A4 page</option><option value="A5">Full A5 page</option></select></label>;
  if (!desktop) return <div className={`${card} p-3 text-sm space-y-2`}><h3 className="font-bold">Receipt printer and cash drawer</h3><p className={muted}>Silent receipt printing and opening the cash drawer work in the Inaya desktop app (Windows / Linux). In a browser, receipts print through the normal print dialog.</p>{layoutPick}</div>;
  return <div className={`${card} p-3 space-y-2 text-sm`}>
    <h3 className="font-bold">This till's receipt printer and cash drawer <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-amber-500 text-amber-600 ml-1">Beta</span></h3>
    <p className={`text-xs ${muted}`}>Saved on this computer only. Every drawer opening is recorded with who, which till and why.</p>
    <label className="block">Receipt printer<select className={field} value={ps.printer.kind} onChange={(e) => set("printer.kind", e.target.value)}><option value="none">None</option><option value="installed">Receipt printer on this computer (USB)</option><option value="network">Network receipt printer (IP address)</option><option value="laser">Laser / A4 printer (print dialog)</option></select></label>
    {ps.printer.kind === "installed" && <label className="block">Printer<select className={field} value={ps.printer.name} onChange={(e) => set("printer.name", e.target.value)}><option value="">Choose…</option>{printers.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>}
    {ps.printer.kind === "network" && <div className="grid grid-cols-[1fr_90px] gap-2"><input className={field} placeholder="192.168.1.50" value={ps.printer.host} onChange={(e) => set("printer.host", e.target.value.trim())} /><input className={field} inputMode="numeric" value={ps.printer.port} onChange={(e) => set("printer.port", Number(e.target.value) || 9100)} /></div>}
    {(ps.printer.kind === "installed" || ps.printer.kind === "network") && <label className="block">Paper<select className={field} value={ps.printer.paper} onChange={(e) => set("printer.paper", Number(e.target.value))}><option value={80}>80 mm</option><option value={58}>58 mm</option></select></label>}
    <label className="block">Cash drawer<select className={field} value={ps.drawer.kind} onChange={(e) => set("drawer.kind", e.target.value)}><option value="none">None</option><option value="printer">Connected to the receipt printer (RJ11)</option><option value="serial">USB cash drawer or trigger box (COM port)</option><option value="network">Network cash drawer controller (IP address)</option></select></label>
    {ps.drawer.kind === "network" && <div className="grid grid-cols-[1fr_90px] gap-2"><input aria-label="Drawer controller address" className={field} placeholder="192.168.1.60" value={ps.drawer.host || ""} onChange={(e) => set("drawer.host", e.target.value.trim())} /><input aria-label="Drawer controller port" className={field} inputMode="numeric" value={ps.drawer.netPort || 9100} onChange={(e) => set("drawer.netPort", Number(e.target.value) || 9100)} /></div>}
    {ps.drawer.kind === "network" && <p className={`text-xs ${muted}`}>For controllers that take the standard drawer-open command on a network port (usually 9100). Only addresses on the shop's own network are allowed.</p>}
    {ps.drawer.kind === "serial" && <div className="grid grid-cols-[1fr_110px] gap-2"><select className={field} value={ps.drawer.port} onChange={(e) => set("drawer.port", e.target.value)}><option value="">Choose port…</option>{ports.map((p) => <option key={p} value={p}>{p}</option>)}</select><input className={field} inputMode="numeric" value={ps.drawer.baud} onChange={(e) => set("drawer.baud", Number(e.target.value) || 9600)} /></div>}
    {ps.drawer.kind === "printer" && ps.printer.kind === "laser" && <p className="text-xs text-amber-600">A laser printer can't open a drawer. Use a USB trigger box (COM port) instead.</p>}
    {layoutPick}
    {canOpenDrawer(ps) && <button className={btn} onClick={async () => { try { await openDrawer(ps); setMsg("Drawer open command sent (test, not recorded as a sale)."); } catch (e) { setMsg(`Drawer: ${e.message || e}`); } }}>Test the cash drawer</button>}
    <label className="flex items-center gap-2"><input type="checkbox" checked={!!ps.autoPrint} onChange={(e) => set("autoPrint", e.target.checked)} />Print the receipt automatically after each sale</label>
    <label className="block">If the receipt printer fails<select className={field} value={ps.backup || "dialog"} onChange={(e) => set("backup", e.target.value)}><option value="dialog">Print on a laser / inkjet printer (print dialog)</option><option value="none">Do nothing (reprint later)</option></select></label>
    {(ps.printer.kind === "installed" || ps.printer.kind === "network") && <button className={btn} onClick={async () => { try { await printTest(ps); setMsg("Test receipt sent."); } catch (e) { setMsg(`Printer: ${e.message || e}`); } }}>Print a test receipt</button>}
    {msg && <p className={`text-xs ${muted}`}>{msg}</p>}
  </div>;
}
function Setup({ orgId, settings, onSaved }) {
  const [s, setS] = useState(settings); const [taxes, setTaxes] = useState([]); const [lists, setLists] = useState([]); const [staff, setStaff] = useState([]); const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const [regs, setRegs] = useState([]); const [whs, setWhs] = useState([]); const [reg, setReg] = useState({ code: "", name: "", warehouseId: "" });
  useEffect(() => { fetch(`/api/orgs/inventory/warehouses?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => setWhs(d.warehouses || [])).catch(() => {}); }, [orgId]);
  const load = useCallback(() => { api("registers", { orgId }).then((d) => setRegs(d.registers)).catch(() => {}); api("tax-categories", { orgId }).then((d) => setTaxes(d.categories)); api("price-lists", { orgId }).then((d) => setLists(d.priceLists)); api("staff", { orgId }).then((d) => setStaff(d.staff)).catch(() => {}); }, [orgId]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn, ok) => { setErr(""); setMsg(""); try { await fn(); setMsg(ok); load(); } catch (e) { setErr(e.message); } };
  const [tax, setTax] = useState({ code: "", name: "", rate: "", isDefault: false }); const [pl, setPl] = useState({ code: "", name: "" });
  return <div className="grid gap-3 lg:grid-cols-2">
    {(msg || err) && <p className={`lg:col-span-2 text-sm ${err ? "text-red-500" : "text-emerald-600"}`}>{err || msg}</p>}
    <div className={`${card} p-3 space-y-2`}><h3 className="font-bold">Register settings</h3>
      <label className="text-sm block">Currency<select className={field} value={s.currency} onChange={(e) => setS({ ...s, currency: e.target.value })}>{["PKR", "GBP", "USD", "AED", "EUR", "INR", "BDT"].map((c) => <option key={c}>{c}</option>)}</select></label>
      <label className="text-sm block">Shelf prices<select className={field} value={s.taxMode} onChange={(e) => setS({ ...s, taxMode: e.target.value })}><option value="exclusive">exclude tax (tax added at the till)</option><option value="inclusive">include tax</option></select></label>
      <label className="text-sm block">Cashier discount limit (%)<input className={field} inputMode="decimal" value={s.discountLimits.cashierPercent} onChange={(e) => setS({ ...s, discountLimits: { ...s.discountLimits, cashierPercent: Number(e.target.value) } })} /></label>
      <label className="text-sm block">Supervisor discount limit (%)<input className={field} inputMode="decimal" value={s.discountLimits.supervisorPercent} onChange={(e) => setS({ ...s, discountLimits: { ...s.discountLimits, supervisorPercent: Number(e.target.value) } })} /></label>
      <label className="text-sm block">Who may change a price<select className={field} value={s.allowPriceOverride} onChange={(e) => setS({ ...s, allowPriceOverride: e.target.value })}><option value="never">nobody</option><option value="supervisor">supervisors and managers</option><option value="manager">managers only</option></select></label>
      <label className="text-sm block">Cash rounding<select className={field} value={s.rounding.cashIncrement} onChange={(e) => setS({ ...s, rounding: { ...s.rounding, cashIncrement: Number(e.target.value) } })}><option value={0}>none</option><option value={100}>nearest 1</option><option value={500}>nearest 5</option><option value={1000}>nearest 10</option></select></label>
      <label className="text-sm block">Return policy (days)<input className={field} inputMode="numeric" value={s.returnPolicy.days} onChange={(e) => setS({ ...s, returnPolicy: { ...s.returnPolicy, days: Number(e.target.value) } })} /></label>
      <label className="text-sm block">Return policy text (printed on receipts)<textarea className={field} value={s.returnPolicy.text} onChange={(e) => setS({ ...s, returnPolicy: { ...s.returnPolicy, text: e.target.value } })} /></label>
      <label className="text-sm block">Receipt footer<textarea className={field} value={s.receiptFooter} onChange={(e) => setS({ ...s, receiptFooter: e.target.value })} /></label>
      <label className="text-sm block">Time zone for reports<input className={field} aria-label="Time zone" list="pos-tz" value={s.timezone || "UTC"} onChange={(e) => setS({ ...s, timezone: e.target.value })} /><datalist id="pos-tz">{["Asia/Karachi", "Europe/London", "Asia/Dubai", "Asia/Kolkata", "Asia/Dhaka", "Asia/Riyadh", "Asia/Singapore", "Asia/Kuala_Lumpur", "Asia/Jakarta", "UTC"].map((z) => <option key={z} value={z} />)}</datalist></label>
      <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={!!s.receiptShowNotes} onChange={(e) => setS({ ...s, receiptShowNotes: e.target.checked })} /> Print sale notes on receipts</label>
      <label className="text-sm block">Who may refund without approval<select className={field} value={s.refundRole} onChange={(e) => setS({ ...s, refundRole: e.target.value })}><option value="cashier">everyone (cashiers too)</option><option value="supervisor">supervisors and managers</option><option value="manager">managers only</option></select></label>
      <label className="text-sm block">Quarantine location (returned items to inspect)<select className={field} value={s.quarantineWarehouseId || ""} onChange={(e) => setS({ ...s, quarantineWarehouseId: e.target.value || null })}><option value="">none</option>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
      <label className="text-sm block">Shift cash tolerance (over/short allowed before a shift is flagged)<input className={field} inputMode="decimal" value={(s.cashVarianceTolerance || 0) / 100} onChange={(e) => setS({ ...s, cashVarianceTolerance: Math.round((Number(e.target.value) || 0) * 100) })} /></label>
      <fieldset className="border border-[var(--inaya-border)] rounded-lg p-2 space-y-2"><legend className="text-sm font-semibold px-1">Offline selling</legend>
        <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={!!s.offlineSelling?.enabled} onChange={(e) => setS({ ...s, offlineSelling: { ...s.offlineSelling, enabled: e.target.checked } })} /> Let tills keep selling when the internet drops</label>
        <p className={`text-xs ${muted}`}>Cash only, at shelf prices, guest sales (no discounts, customers, gift cards or loyalty). Each till downloads an encrypted offline price list while online with a shift open; offline sales are signed, kept encrypted on the till, and checked again by the server when it reconnects. Anything that doesn't match goes to Offline review, not into the books.</p>
        <div className="grid grid-cols-3 gap-2">
          <label className="text-xs">Hours a till may sell offline<input className={field} inputMode="numeric" value={s.offlineSelling?.maxHours ?? 12} onChange={(e) => setS({ ...s, offlineSelling: { ...s.offlineSelling, maxHours: Math.floor(Number(e.target.value) || 0) } })} /></label>
          <label className="text-xs">Most offline sales per till<input className={field} inputMode="numeric" value={s.offlineSelling?.maxSales ?? 300} onChange={(e) => setS({ ...s, offlineSelling: { ...s.offlineSelling, maxSales: Math.floor(Number(e.target.value) || 0) } })} /></label>
          <label className="text-xs">Largest offline sale (0 = no limit)<input className={field} inputMode="decimal" value={(s.offlineSelling?.maxSaleMinor || 0) / 100} onChange={(e) => setS({ ...s, offlineSelling: { ...s.offlineSelling, maxSaleMinor: Math.round((Number(e.target.value) || 0) * 100) } })} /></label>
        </div>
      </fieldset>
      <button className={primary} onClick={() => run(async () => { const d = await api("settings", { orgId, method: "PUT", body: s }); onSaved(d.settings); }, "Settings saved.")}>Save settings</button>
    </div>
    <div className="space-y-3">
      <PrinterSetup />
      <div className={`${card} p-3 space-y-2`}><h3 className="font-bold">Tax categories</h3>
        <ul className="text-sm">{taxes.map((t) => <li key={t.id}>{t.code} · {t.name} · {t.rate}%{t.isDefault ? " (default)" : ""}{t.locationRates.length ? ` · ${t.locationRates.length} location rate(s)` : ""}</li>)}</ul>
        <div className="grid grid-cols-3 gap-2"><input className={field} placeholder="Code" value={tax.code} onChange={(e) => setTax({ ...tax, code: e.target.value })} /><input className={field} placeholder="Name" value={tax.name} onChange={(e) => setTax({ ...tax, name: e.target.value })} /><input className={field} placeholder="Rate %" inputMode="decimal" value={tax.rate} onChange={(e) => setTax({ ...tax, rate: e.target.value })} /></div>
        <label className="text-sm"><input type="checkbox" checked={tax.isDefault} onChange={(e) => setTax({ ...tax, isDefault: e.target.checked })} /> default category</label>
        <button className={btn} onClick={() => run(() => api("tax-categories", { orgId, method: "POST", body: { ...tax, rate: Number(tax.rate) } }), "Tax category saved.")}>Add tax category</button>
      </div>
      <div className={`${card} p-3 space-y-2`}><h3 className="font-bold">Price lists</h3>
        <ul className="text-sm">{lists.map((l) => <li key={l.id}>{l.code} · {l.name} · {l.currency}</li>)}</ul>
        <div className="grid grid-cols-2 gap-2"><input className={field} placeholder="Code" value={pl.code} onChange={(e) => setPl({ ...pl, code: e.target.value })} /><input className={field} placeholder="Name" value={pl.name} onChange={(e) => setPl({ ...pl, name: e.target.value })} /></div>
        <button className={btn} onClick={() => run(() => api("price-lists", { orgId, method: "POST", body: pl }), "Price list saved.")}>Add price list</button>
        <SetPrice orgId={orgId} lists={lists} run={run} />
      </div>
      <div className={`${card} p-3 space-y-2`}><h3 className="font-bold">Registers (tills)</h3>
        <ul className="text-sm divide-y divide-[var(--inaya-border)]">{regs.map((r) => <li key={r.id} className="py-1 flex items-center gap-2"><span className="flex-1">{r.code} · {r.name} · {whs.find((w) => w.id === r.warehouseId)?.name || "?"}{r.openShift ? ` · shift open (${r.openShift.openedBy})` : ""}{!r.active ? " · inactive" : ""}</span>
          <button className={btn} onClick={() => run(() => api("registers", { orgId, method: "POST", body: { id: r.id, code: r.code, name: r.name, warehouseId: r.warehouseId, active: !r.active } }), r.active ? "Register deactivated." : "Register activated.")}>{r.active ? "Deactivate" : "Activate"}</button></li>)}</ul>
        <div className="grid grid-cols-3 gap-2"><input className={field} placeholder="Code" aria-label="Register code" value={reg.code} onChange={(e) => setReg({ ...reg, code: e.target.value })} /><input className={field} placeholder="Name" aria-label="Register name" value={reg.name} onChange={(e) => setReg({ ...reg, name: e.target.value })} />
          <select className={field} aria-label="Register location" value={reg.warehouseId} onChange={(e) => setReg({ ...reg, warehouseId: e.target.value })}><option value="">Location</option>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
        <button className={btn} onClick={() => run(() => api("registers", { orgId, method: "POST", body: reg }), "Register added.")}>Add register</button>
        <p className={`text-xs ${muted}`}>Using registers is optional. When a till uses one, a shift must be open to sell, and the drawer is counted when the shift closes.</p>
      </div>
      <div className={`${card} p-3 space-y-2`}><h3 className="font-bold">Staff</h3>
        <ul className="text-sm divide-y divide-[var(--inaya-border)]">{staff.map((m) => <li key={m.email} className="py-1 flex items-center gap-2"><span className="flex-1">{m.email}</span>
          {m.orgRole === "owner" || m.orgRole === "admin" ? <span className={muted}>manager (owner/admin)</span> : <select aria-label={`Commerce role for ${m.email}`} className={`${field} !w-auto`} value={m.commerceRole || ""} onChange={(e) => run(() => api("staff", { orgId, method: "PUT", body: { email: m.email, commerceRole: e.target.value || null } }), "Role saved.")}><option value="">no access</option><option value="cashier">cashier</option><option value="supervisor">supervisor</option><option value="manager">manager</option></select>}
        </li>)}</ul>
      </div>
    </div>
  </div>;
}

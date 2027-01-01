"use client";

// src/components/business/InventoryView.js
//
// Inventory tab (Phase 4) — Products (with real cross-warehouse stock
// totals and a low-stock indicator) and a manual stock movement recorder
// (stock-in/stock-out/adjustment), backed by /api/orgs/inventory/*.
// Automatic RECEIPT movements from a received purchase order (Phase 3)
// show up in the same per-product movement history here — this view
// doesn't duplicate that recording path, only the manual one.
// Batches: products can track batch / lot numbers with expiry dates
// (lib/inventory-lots.js); the Batches tab lists what expires soon and
// traces a batch through every movement.

import { useState, useEffect, useCallback, useRef } from "react";
import EmptyState from "../EmptyState";
import { useErpSection, useErpTabsHidden, useSimpleView, useErpCreate, useGo } from "./erp/ErpNavContext";
import { NextStep, MoreDetails, Labelled, mainButton, plainButton, bigField } from "./ui/Simple";
import { codeFromName, departmentFor, warehouseFor } from "../../lib/navigation/firstSetup";
import SectionTabs from "./ui/SectionTabs";
import { BomsTab, ProductionTab } from "./ProductionViews";
import { AvailabilityTab, QualityTab, TransfersTab, CountsTab, ReplenishTab, SuppliersCatalogTab, ProductStockSettings } from "./StockControlViews";
import { CustomFieldsSection } from "./CustomFields";
import { useTerms } from "../../lib/customization/client";
import Shown from "./Shown";
import Modal from "./ui/Modal.js";

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

// One-time notice about the December 2026 stock rules (owner decision 8 Dec 2026). Dismissal is remembered per browser;
// the notice stops showing after 31 Mar 2027 by itself.
const STOCK_NOTICE_KEY = "inaya.notice.stockRules.2026-12";
function StockRulesNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => { try { setShow(Date.now() < Date.parse("2027-04-01") && localStorage.getItem(STOCK_NOTICE_KEY) !== "1"); } catch { /* storage blocked */ } }, []);
  if (!show) return null;
  const close = () => { try { localStorage.setItem(STOCK_NOTICE_KEY, "1"); } catch { /* ignore */ } setShow(false); };
  return (
    <div role="status" className="rounded-xl border border-[#c9a24a]/40 bg-[#c9a24a]/10 p-4 text-sm text-[var(--inaya-text-primary)] flex gap-3 items-start">
      <div className="flex-1">
        <p className="font-bold">Your &quot;available&quot; stock is now more accurate</p>
        <p className="text-[var(--inaya-text-muted)] mt-1">Expired batches, stock on hold or awaiting a quality check, and stock still in transit or on order no longer count as available to sell. Some products may show a slightly lower available number. Nothing was removed: your on-hand stock is unchanged, and incoming stock shows as &quot;projected&quot; on the Availability tab.</p>
      </div>
      <button onClick={close} className="text-xs font-bold uppercase text-[var(--inaya-text-muted)] hover:text-[var(--inaya-text-primary)]" aria-label="Dismiss this notice">Got it</button>
    </div>
  );
}

export default function InventoryView({ orgId }) {
  const tw = useTerms(); // Customization Studio: the company's own words
  const [tab, setTab] = useErpSection("products", ["products", "availability", "quality", "transfers", "counts", "replenish", "suppliers", "batches", "boms", "production", "movements", "warehouses"]);
  // "New production order" / "New bill of materials" from the ERP task panel open those tabs' forms.
  const [newProductionSignal, setNewProductionSignal] = useState(0);
  const [newBomSignal, setNewBomSignal] = useState(0);
  useErpCreate("production", () => { setTab("production"); setNewProductionSignal((n) => n + 1); });
  useErpCreate("boms", () => { setTab("boms"); setNewBomSignal((n) => n + 1); });
  const tabsHidden = useErpTabsHidden(); const simple = useSimpleView();
  const [departments, setDepartments] = useState([]);
  const [departmentsError, setDepartmentsError] = useState("");

  useEffect(() => {
    api(`/api/orgs/departments?orgId=${orgId}`).then((d) => { setDepartments(d.departments); setDepartmentsError(""); }).catch((err) => setDepartmentsError(`Couldn't load departments: ${err.message}`));
  }, [orgId]);

  return (
    <div className="space-y-5">
      {!simple && <StockRulesNotice />}
      {!tabsHidden && (
        <SectionTabs tabs={[["products", tw("product", "Products", { plural: true })], ["availability", "Availability"], ["quality", "Quality"], ["transfers", "Transfers"], ["counts", "Stock counts"], ["replenish", "Reorder planning"], ["suppliers", "Supplier catalogue"], ["batches", "Batches"], ["boms", "Bills of materials"], ["production", "Production"], ["movements", "Movements"], ["warehouses", "Warehouses"]]} main={["products", "transfers", "counts"]} value={tab} onChange={setTab} />
      )}
      {departmentsError && <p className="text-red-400 text-xs">{departmentsError}</p>}
      {tab === "products" && <ProductsTab orgId={orgId} departments={departments} />}
      {tab === "availability" && <AvailabilityTab orgId={orgId} />}
      {tab === "quality" && <QualityTab orgId={orgId} />}
      {tab === "transfers" && <TransfersTab orgId={orgId} />}
      {tab === "counts" && <CountsTab orgId={orgId} />}
      {tab === "replenish" && <ReplenishTab orgId={orgId} />}
      {tab === "suppliers" && <SuppliersCatalogTab orgId={orgId} />}
      {tab === "batches" && <BatchesTab orgId={orgId} />}
      {tab === "boms" && <BomsTab orgId={orgId} openCreateSignal={newBomSignal} />}
      {tab === "production" && <ProductionTab orgId={orgId} openCreateSignal={newProductionSignal} />}
      {tab === "movements" && <MovementsTab orgId={orgId} />}
      {tab === "warehouses" && <WarehousesTab orgId={orgId} departments={departments} />}
    </div>
  );
}

// ============================================================
// PRODUCTS
// ============================================================
function ProductsTab({ orgId, departments }) {
  const tw = useTerms(); // Customization Studio: the company's own words
  const [products, setProducts] = useState(null);
  const [stockFilter, setStockFilter] = useState("all"); // modern look: filter chips (All / Low stock / Out of stock)
  const lowStockOnly = stockFilter === "low";
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useErpCreate("products", () => setShowCreate(true));
  const [showTransfer, setShowTransfer] = useState(false);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState("");
  const [showScan, setShowScan] = useState(false);
  const [newBarcode, setNewBarcode] = useState(null);
  const simple = useSimpleView(); const { go, canOpen } = useGo();
  const [saved, setSaved] = useState(null); // Simple view: what was just added, for the "what next" line

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ orgId });
      if (lowStockOnly) params.set("lowStockOnly", "true");
      setProducts((await api(`/api/orgs/inventory/products?${params.toString()}`)).products);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId, lowStockOnly]);

  useEffect(() => { load(); }, [load]);

  const filtered = (products || []).filter((p) => stockFilter !== "out" || Number(p.totalStock) <= 0).filter((p) => !search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()) || p.sku.toLowerCase().includes(search.trim().toLowerCase()) || (p.barcode || "").includes(search.trim()));

  const created = (info) => { setShowCreate(false); setNewBarcode(null); setSaved(info || null); load(); };
  const dialogs = (<>
      {showCreate && <CreateProductModal orgId={orgId} departments={departments} initialBarcode={newBarcode} onClose={() => { setShowCreate(false); setNewBarcode(null); }} onCreated={created} />}
      {showScan && <ScanModal products={products || []} onClose={() => setShowScan(false)} onFound={(p) => { setShowScan(false); setSelected(p); }} onCreate={(code) => { setShowScan(false); setNewBarcode(code); setShowCreate(true); }} />}
      {showTransfer && <TransferStockModal orgId={orgId} products={products || []} onClose={() => setShowTransfer(false)} onTransferred={() => { setShowTransfer(false); load(); }} />}
      {selected && <ProductDetailModal orgId={orgId} product={(products || []).find((p) => p.id === selected.id) || selected} onClose={() => setSelected(null)} onChanged={load} />}
  </>);

  // Simple view: one main button, one line that says what to do next, and a short list. The rest is under "More tools".
  if (simple) {
    const word = (n) => (n === 1 ? tw("product", "product", { lower: true }) : tw("product", "products", { plural: true, lower: true }));
    const active = (products || []).filter((p) => p.status !== "DISCONTINUED");
    const low = active.filter((p) => p.lowStock || Number(p.totalStock) <= 0); const noPrice = active.filter((p) => p.unitPrice === null);
    const sell = canOpen("pos");
    const next = saved ? { done: true, text: saved.note || `${saved.name} is saved.`, action: sell && saved.price ? ["Make a sale", () => go("pos")] : null, second: ["Add another", () => { setSaved(null); setShowCreate(true); }] }
      : stockFilter !== "all" || !products?.length ? null
      : sell && noPrice.length ? { text: `${noPrice.length} ${word(noPrice.length)} can't be sold yet: ${noPrice.length === 1 ? "it has" : "they have"} no price.`, action: ["Add a price", () => setSelected(noPrice[0])] }
      : low.length ? { text: `${low.length} ${word(low.length)} ${low.length === 1 ? "is" : "are"} running low.`, action: ["Show me", () => setStockFilter("need")] }
      : sell ? { text: "Your stock looks good.", action: ["Make a sale", () => go("pos")] } : null;
    const rows = stockFilter === "need" ? filtered.filter((p) => low.includes(p)) : filtered;
    return (
      <div className="space-y-4 max-w-4xl">
        {next && <NextStep {...next} />}
        {!products ? <p className="text-base text-[var(--inaya-text-muted)]">Loading…</p> : !products.length && stockFilter === "all" && !search && !saved ? (
          <div className="rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] p-8 text-center space-y-4">
            <p className="text-lg font-bold text-[var(--inaya-text-primary)]">Add your first {tw("product", "product", { lower: true })}</p>
            <p className="text-base text-[var(--inaya-text-muted)]">A name, a price and how many you have. That is enough to start selling.</p>
            <button type="button" className={mainButton} onClick={() => setShowCreate(true)}>Add a {tw("product", "product", { lower: true })}</button>
          </div>
        ) : (<>
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, code or barcode" className={`${bigField} flex-1 min-w-[12rem]`} />
            <button type="button" className={next?.action ? plainButton : mainButton} onClick={() => setShowCreate(true)}>Add a {tw("product", "product", { lower: true })}</button>
          </div>
          {stockFilter !== "all" && <button type="button" className={plainButton} onClick={() => setStockFilter("all")}>Show all {tw("product", "products", { plural: true, lower: true })}</button>}
          {error && <p role="alert" className="text-base text-[var(--inaya-danger,#dc2626)]">{error}</p>}
          {!rows.length ? (saved && !search ? null : <p className="text-base text-[var(--inaya-text-muted)]">Nothing found.</p>) : (
            <ul className="rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] divide-y divide-[var(--inaya-border)]">
              <Shown rows={rows}>{(p) => { const n = Number(p.totalStock); const state = p.status === "DISCONTINUED" ? "No longer sold" : p.openReorderRequestId ? "Reorder started" : n <= 0 ? "None left" : p.lowStock ? "Running low" : null; return (
                <li key={p.id}><button type="button" onClick={() => setSelected(p)} className="w-full min-h-[64px] px-5 py-3 flex items-center gap-4 text-left hover:bg-[var(--inaya-overlay-5)]">
                  <span className="flex-1 min-w-0"><span className="block text-base font-semibold text-[var(--inaya-text-primary)] break-words">{p.name}</span><span className="block text-[15px] text-[var(--inaya-text-muted)]">{p.unitPrice === null ? "No price yet" : `Price ${p.unitPrice.toLocaleString()}`}</span></span>
                  <span className="text-right shrink-0"><span className="block text-base font-bold tabular-nums text-[var(--inaya-text-primary)]">{p.totalStock}{p.unit && p.unit !== "each" ? ` ${p.unit}` : " in stock"}</span>{state && <span className={`block text-[15px] font-semibold ${n <= 0 || p.lowStock ? "text-[var(--inaya-warning,#b45309)]" : "text-[var(--inaya-text-muted)]"}`}>{state}</span>}</span>
                </button></li>); }}</Shown>
            </ul>
          )}
          <MoreDetails label="More tools"><div className="flex flex-wrap gap-3"><button type="button" className={plainButton} onClick={() => setShowScan(true)}>Scan a barcode</button><button type="button" className={plainButton} onClick={() => setShowTransfer(true)}>Move stock between locations</button><button type="button" className={plainButton} onClick={() => setStockFilter("out")}>Show what has run out</button></div></MoreDetails>
        </>)}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products, SKU or barcode…" className="bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab] w-full sm:w-56" />
        <button onClick={() => setShowScan(true)} className="text-[11px] font-bold uppercase px-2.5 py-2 rounded-lg border bg-black/45 text-[var(--inaya-text-primary)] border-white/15">▥ Scan</button>
        <div role="group" aria-label="Stock filter" className="flex items-center gap-1.5">
          {[["all", "All"], ["low", "Low stock"], ["out", "Out of stock"]].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={stockFilter === k} onClick={() => setStockFilter(k)}
              className={`text-[12px] font-semibold px-3 py-1.5 rounded-full border transition ${stockFilter === k ? "bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] border-transparent" : "bg-transparent text-[var(--inaya-text-muted)] border-[var(--inaya-overlay-15)] hover:text-[var(--inaya-text-primary)]"}`}>{l}</button>))}
        </div>
        <button onClick={() => setShowTransfer(true)} className="ml-auto text-[11px] font-bold uppercase px-2.5 py-2 rounded-lg border bg-black/45 text-[var(--inaya-text-primary)] border-white/15">⇄ Transfer stock</button>
        <button onClick={() => setShowCreate(true)} className="text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg">+ New product</button>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!products ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : products.length === 0 ? (
          <EmptyState compact icon="📦" description="No products match these filters." ctaLabel="Create one" onCta={() => setShowCreate(true)} />
        ) : filtered.length === 0 ? (
          <p className="text-[var(--inaya-text-muted)] text-xs">No products match "{search}".</p>
        ) : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm min-w-[560px]">
              <thead><tr className="text-left text-[12px] text-[var(--inaya-text-muted)]"><th className="font-medium py-2 px-2">{tw("product", "Product")}</th><th className="font-medium py-2 px-2 text-right">In stock</th><th className="font-medium py-2 px-2">Status</th><th className="py-2 px-2"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                <Shown table rows={filtered}>{(p) => { const out = Number(p.totalStock) <= 0; const pill = p.status === "DISCONTINUED" ? ["Discontinued", "bg-zinc-500/10 text-zinc-500 border-zinc-500/30"] : p.openReorderRequestId ? ["Reorder drafted", "bg-sky-500/10 text-sky-600 border-sky-500/30"] : out ? ["Out of stock", "bg-red-500/10 text-red-600 border-red-500/30"] : p.lowStock ? ["Low stock", "bg-amber-400/15 text-amber-600 border-amber-500/30"] : ["In stock", "bg-emerald-500/10 text-emerald-600 border-emerald-500/30"]; return (
                  <tr key={p.id} className="border-t border-[var(--inaya-overlay-10)] hover:bg-[var(--inaya-overlay-5)]">
                    <td className="py-2.5 px-2"><span className="text-[var(--inaya-text-primary)] font-medium">{p.name}</span><p className="text-[var(--inaya-text-muted)] text-[12px] mt-0.5">SKU {p.sku}{p.barcode ? ` · ${p.barcode}` : ""}{p.trackLots ? " · batches" : ""}</p></td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-[var(--inaya-text-primary)]">{p.totalStock}{p.unit && p.unit !== "each" ? ` ${p.unit}` : ""}</td>
                    <td className="py-2.5 px-2"><span className={`inline-block text-[12px] font-semibold px-2.5 py-0.5 rounded-full border ${pill[1]}`}>{pill[0]}</span></td>
                    <td className="py-2.5 px-2 text-right whitespace-nowrap">
                      {(p.lowStock || out) && !p.openReorderRequestId && <button type="button" onClick={() => setSelected(p)} className="text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)] mr-1.5">Reorder</button>}
                      <button type="button" onClick={() => setSelected(p)} className="text-[12px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]">Open</button>
                    </td>
                  </tr>); }}</Shown>
              </tbody>
            </table>
          </div>
        )}
      </div>
      {dialogs}
    </div>
  );
}

function TransferStockModal({ orgId, products, onClose, onTransferred }) {
  const [productId, setProductId] = useState("");
  const [warehouses, setWarehouses] = useState([]);
  const [sourceWarehouseId, setSourceWarehouseId] = useState("");
  const [destWarehouseId, setDestWarehouseId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [lotNumber, setLotNumber] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const product = products.find((p) => p.id === productId);

  useEffect(() => {
    setSourceWarehouseId(""); setDestWarehouseId(""); setWarehouses([]);
    if (!product) return;
    api(`/api/orgs/inventory/warehouses?orgId=${orgId}&departmentId=${product.departmentId}`).then((d) => setWarehouses(d.warehouses)).catch((err) => setError(`Couldn't load warehouses: ${err.message}`));
  }, [orgId, product]);

  const warehouseName = (id) => warehouses.find((w) => w.id === id)?.name || "";
  const canReview = productId && sourceWarehouseId && destWarehouseId && sourceWarehouseId !== destWarehouseId && Number(quantity) > 0;

  async function handleConfirm() {
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/inventory/transfers", { method: "POST", body: JSON.stringify({ orgId, productId, sourceWarehouseId, destWarehouseId, quantity: Number(quantity), note: note.trim() || undefined, lotNumber: lotNumber.trim() || undefined }) });
      onTransferred();
    } catch (err) {
      setError(err.message);
      setReviewing(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Transfer stock" onClose={onClose}>
      {!reviewing ? (
        <div className="space-y-3">
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Product</span><select aria-label="Product" value={productId} onChange={(e) => setProductId(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
            <option value="">Product…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
          </select></label>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Source warehouse</span><select aria-label="Source warehouse" value={sourceWarehouseId} onChange={(e) => setSourceWarehouseId(e.target.value)} disabled={!product} className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)] disabled:opacity-40">
            <option value="">Source warehouse…</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></label>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Destination warehouse</span><select aria-label="Destination warehouse" value={destWarehouseId} onChange={(e) => setDestWarehouseId(e.target.value)} disabled={!product} className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)] disabled:opacity-40">
            <option value="">Destination warehouse…</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></label>
          {sourceWarehouseId && destWarehouseId && sourceWarehouseId === destWarehouseId && <p className="text-red-400 text-xs">Source and destination must be different.</p>}
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Quantity</span><input aria-label="Quantity" value={quantity} onChange={(e) => setQuantity(e.target.value)} type="number" min="1" className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
          {product?.trackLots && <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Batch / lot number (optional)</span><input aria-label="Batch / lot number (optional)" value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} placeholder="Batch (blank = earliest expiry first)" className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>}
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Note (optional)</span><input aria-label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
          {error && <p className="text-red-400 text-xs">{error}</p>}
          <button disabled={!canReview} onClick={() => setReviewing(true)} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">Review transfer</button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Confirm this transfer</p>
          <div className="bg-black/20 border border-white/5 rounded-lg p-3 space-y-1 text-xs text-[var(--inaya-text-primary)]">
            <p><strong>{quantity}</strong> × {product?.name} ({product?.sku})</p>
            <p>{warehouseName(sourceWarehouseId)} → {warehouseName(destWarehouseId)}</p>
            {product?.trackLots && <p className="text-[var(--inaya-text-muted)]">Batch: {lotNumber.trim() || "earliest expiry first"}</p>}
            {note && <p className="text-[var(--inaya-text-muted)]">Note: {note}</p>}
          </div>
          {error && <p className="text-red-400 text-xs">{error}</p>}
          <div className="flex gap-1.5">
            <button onClick={handleConfirm} disabled={submitting} className="flex-1 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Transferring…" : "Confirm transfer"}</button>
            <button onClick={() => setReviewing(false)} disabled={submitting} className="py-2.5 px-4 rounded-xl text-xs font-bold uppercase bg-white/5 border border-white/10 text-[var(--inaya-text-primary)]">Back</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function CreateProductModal({ orgId, departments, initialBarcode = null, onClose, onCreated }) {
  const [departmentId, setDepartmentId] = useState("");
  const [barcode, setBarcode] = useState(initialBarcode || "");
  const [unit, setUnit] = useState("");
  const [purchaseUnit, setPurchaseUnit] = useState("");
  const [perPurchaseUnit, setPerPurchaseUnit] = useState("");
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [reorderThreshold, setReorderThreshold] = useState("");
  const [trackLots, setTrackLots] = useState(false);
  const simple = useSimpleView(); const tw = useTerms();
  const [price, setPrice] = useState(""); const [cost, setCost] = useState(""); const [have, setHave] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim() || (!simple && !sku.trim())) return;
    setSubmitting(true);
    setError("");
    try {
      // A new company has no department or warehouse yet: "Main" is made when the first product needs one.
      const dept = await departmentFor({ orgId, chosen: departmentId, call: api });
      const product = await api("/api/orgs/inventory/products", { method: "POST", body: JSON.stringify({ orgId, departmentId: dept, sku: sku.trim() || codeFromName(name), name: name.trim(), unitPrice: price === "" ? undefined : Number(price), costPrice: cost === "" ? undefined : Number(cost), reorderThreshold: reorderThreshold ? Number(reorderThreshold) : undefined, barcode: barcode.trim() || undefined, unit: unit.trim() || undefined, trackLots, ...(purchaseUnit.trim() ? { purchaseUnit: purchaseUnit.trim(), unitsPerPurchaseUnit: Number(perPurchaseUnit) } : {}) }) });
      // The product is saved from here on: if the opening stock can't be added, say so instead of asking for the product again.
      let note = null;
      if (Number(have) > 0 && !trackLots) {
        try {
          const wh = await warehouseFor({ orgId, departmentId: dept, call: api });
          await api("/api/orgs/inventory/movements", { method: "POST", body: JSON.stringify({ orgId, productId: product.id, warehouseId: wh, type: "RECEIPT", quantity: Number(have), note: "Opening stock" }) });
        } catch (err) { note = `${name.trim()} is saved, but its stock was not added: ${err.message} Open it to add the stock.`; }
      }
      onCreated({ name: name.trim(), price: price !== "", note });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (simple) return (
    <Modal title={`Add a ${tw("product", "product", { lower: true })}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {departments.length > 1 && <Labelled label="Department"><select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required className={bigField}><option value="">Choose one</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Labelled>}
        <Labelled label="Name"><input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="For example: Coffee beans 1 kg" className={bigField} /></Labelled>
        <div className="grid grid-cols-2 gap-3">
          <Labelled label="Selling price"><input value={price} onChange={(e) => setPrice(e.target.value)} required type="number" min="0" step="any" inputMode="decimal" className={bigField} /></Labelled>
          <Labelled label="How many you have"><input value={have} onChange={(e) => setHave(e.target.value)} disabled={trackLots} type="number" min="0" step="any" inputMode="decimal" className={`${bigField} disabled:opacity-40`} /></Labelled>
        </div>
        <MoreDetails>
          <Labelled label="What it costs you" hint="so you can see your profit"><input value={cost} onChange={(e) => setCost(e.target.value)} type="number" min="0" step="any" inputMode="decimal" className={bigField} /></Labelled>
          <Labelled label="Warn me when stock falls to"><input value={reorderThreshold} onChange={(e) => setReorderThreshold(e.target.value)} type="number" min="0" className={bigField} /></Labelled>
          <Labelled label="Product code" hint="we make one if you leave it empty"><input value={sku} onChange={(e) => setSku(e.target.value)} className={bigField} /></Labelled>
          <UnitFields barcode={barcode} setBarcode={setBarcode} unit={unit} setUnit={setUnit} purchaseUnit={purchaseUnit} setPurchaseUnit={setPurchaseUnit} perPurchaseUnit={perPurchaseUnit} setPerPurchaseUnit={setPerPurchaseUnit} />
          <label className="flex items-start gap-3 text-[15px] text-[var(--inaya-text-primary)]"><input type="checkbox" checked={trackLots} onChange={(e) => setTrackLots(e.target.checked)} className="mt-1 w-5 h-5" /><span>It has batches with expiry dates<span className="block text-[var(--inaya-text-muted)]">Add the stock afterwards, with its batch number.</span></span></label>
        </MoreDetails>
        {error && <p role="alert" className="text-base text-[var(--inaya-danger,#dc2626)]">{error}</p>}
        <button disabled={submitting || !name.trim() || price === ""} className={`${mainButton} w-full`}>{submitting ? "Saving…" : "Save"}</button>
      </form>
    </Modal>
  );

  return (
    <Modal title="New product" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {departments.length > 0 && <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Department <span className="text-red-400">*</span></span><select aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required={departments.length > 1} className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">{departments.length === 1 ? departments[0].name : "Department…"}</option>
          {departments.length > 1 && departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>}
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">SKU <span className="text-red-400">*</span></span><input aria-label="SKU" value={sku} onChange={(e) => setSku(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Product name <span className="text-red-400">*</span></span><input aria-label="Product name" value={name} onChange={(e) => setName(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <div className="grid grid-cols-2 gap-2">
          <input aria-label="Selling price (optional)" value={price} onChange={(e) => setPrice(e.target.value)} type="number" min="0" step="any" placeholder="Selling price (optional)" className={unitInput} />
          <input aria-label="Cost price (optional)" value={cost} onChange={(e) => setCost(e.target.value)} type="number" min="0" step="any" placeholder="Cost price (optional)" className={unitInput} />
        </div>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Reorder threshold (optional)</span><input aria-label="Reorder threshold (optional)" value={reorderThreshold} onChange={(e) => setReorderThreshold(e.target.value)} type="number" min="0" className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <UnitFields barcode={barcode} setBarcode={setBarcode} unit={unit} setUnit={setUnit} purchaseUnit={purchaseUnit} setPurchaseUnit={setPurchaseUnit} perPurchaseUnit={perPurchaseUnit} setPerPurchaseUnit={setPerPurchaseUnit} />
        <label className="flex items-start gap-2 text-xs text-[var(--inaya-text-primary)]">
          <input type="checkbox" checked={trackLots} onChange={(e) => setTrackLots(e.target.checked)} className="mt-0.5" />
          <span>Track batches / lots with expiry dates<span className="block text-[11px] text-[var(--inaya-text-muted)]">Stock in needs a batch number; stock out uses the earliest-expiring batch first.</span></span>
        </label>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        <button disabled={submitting || (departments.length > 1 && !departmentId) || !sku.trim() || !name.trim()} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Creating…" : "Create product"}</button>
      </form>
    </Modal>
  );
}

// Batch 3 — barcode + units of measure (lib/inventory-units.js).
const unitInput = "w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]";

function UnitFields({ barcode, setBarcode, unit, setUnit, purchaseUnit, setPurchaseUnit, perPurchaseUnit, setPerPurchaseUnit }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <input aria-label="Barcode" value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="Barcode (optional)" className={unitInput} />
      <input aria-label="Stock unit" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Counted in (each, kg, m…)" className={unitInput} />
      <input aria-label="Purchase unit" value={purchaseUnit} onChange={(e) => setPurchaseUnit(e.target.value)} placeholder="Bought in (box, case…) optional" className={unitInput} />
      <input aria-label="Units per purchase unit" value={perPurchaseUnit} onChange={(e) => setPerPurchaseUnit(e.target.value)} type="number" min="2" disabled={!purchaseUnit.trim()} placeholder="Units in each one" className={`${unitInput} disabled:opacity-40`} />
    </div>
  );
}

function UnitsEditor({ orgId, product, onChanged }) {
  const [open, setOpen] = useState(false);
  const [barcode, setBarcode] = useState(product.barcode || "");
  const [unit, setUnit] = useState(product.unit && product.unit !== "each" ? product.unit : "");
  const [purchaseUnit, setPurchaseUnit] = useState(product.purchaseUnit || "");
  const [perPurchaseUnit, setPerPurchaseUnit] = useState(product.unitsPerPurchaseUnit ? String(product.unitsPerPurchaseUnit) : "");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  if (!open) return <button onClick={() => setOpen(true)} className="text-[11px] font-bold uppercase text-[#00f2fe]">Edit barcode & units</button>;
  async function save() {
    setSaving(true); setMsg("");
    try {
      await api(`/api/orgs/inventory/products/${product.id}`, { method: "PATCH", body: JSON.stringify({ orgId, barcode: barcode.trim() || null, unit: unit.trim() || null, purchaseUnit: purchaseUnit.trim() || null, unitsPerPurchaseUnit: purchaseUnit.trim() ? Number(perPurchaseUnit) : null }) });
      setMsg("Saved. New purchase-order lines use these units; existing ones keep theirs."); onChanged();
    } catch (err) { setMsg(err.message); } finally { setSaving(false); }
  }
  return (
    <div className="space-y-2 border border-white/10 rounded-lg p-3">
      <UnitFields barcode={barcode} setBarcode={setBarcode} unit={unit} setUnit={setUnit} purchaseUnit={purchaseUnit} setPurchaseUnit={setPurchaseUnit} perPurchaseUnit={perPurchaseUnit} setPerPurchaseUnit={setPerPurchaseUnit} />
      <button disabled={saving} onClick={save} className="text-[11px] font-bold uppercase px-3 py-2 rounded-md bg-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40">{saving ? "…" : "Save"}</button>
      {msg && <p className="text-xs text-[var(--inaya-text-muted)]">{msg}</p>}
    </div>
  );
}

/** Scan with the camera where the browser supports BarcodeDetector; a USB or
 *  Bluetooth scanner types into the field like a keyboard and presses Enter. */
function ScanModal({ products, onClose, onFound, onCreate }) {
  const [code, setCode] = useState("");
  const [notFound, setNotFound] = useState("");
  const [camera, setCamera] = useState("off"); // off | on | unsupported | error
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const lookup = useCallback((raw) => {
    const c = String(raw || "").trim();
    if (!c) return;
    const match = products.find((p) => p.barcode === c || p.sku === c);
    if (match) onFound(match); else setNotFound(c);
  }, [products, onFound]);

  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  async function startCamera() {
    if (typeof window === "undefined" || !("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) { setCamera("unsupported"); return; }
    try {
      const detector = new window.BarcodeDetector();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setCamera("on");
      const video = videoRef.current;
      video.srcObject = stream;
      await video.play();
      const tick = async () => {
        if (!streamRef.current) return;
        try {
          const found = await detector.detect(video);
          if (found[0]?.rawValue) { stream.getTracks().forEach((t) => t.stop()); streamRef.current = null; setCamera("off"); setCode(found[0].rawValue); lookup(found[0].rawValue); return; }
        } catch { /* keep scanning */ }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch { setCamera("error"); }
  }

  return (
    <Modal title="Scan a barcode" onClose={onClose}>
      <div className="space-y-3">
        <form onSubmit={(e) => { e.preventDefault(); setNotFound(""); lookup(code); }} className="flex gap-2">
          <input aria-label="Barcode or SKU" autoFocus value={code} onChange={(e) => { setCode(e.target.value); setNotFound(""); }} placeholder="Scan or type a barcode / SKU" className={unitInput} />
          <button className="text-[11px] font-bold uppercase px-3 rounded-lg bg-white/10 text-[var(--inaya-text-primary)]">Find</button>
        </form>
        <video ref={videoRef} className={camera === "on" ? "w-full rounded-lg bg-black" : "hidden"} muted playsInline />
        {camera !== "on" && <button onClick={startCamera} className="text-[11px] font-bold uppercase px-3 py-2 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)]">Use camera</button>}
        {camera === "unsupported" && <p className="text-xs text-[var(--inaya-text-muted)]">This browser can't read barcodes from the camera (Chrome, Edge and Android can). A handheld scanner or typing the code works everywhere.</p>}
        {camera === "error" && <p className="text-xs text-amber-400">The camera couldn't be opened. Check the browser's camera permission.</p>}
        {notFound && (
          <div className="text-xs space-y-2">
            <p className="text-[var(--inaya-text-muted)]">No product has the barcode or SKU "{notFound}".</p>
            <button onClick={() => onCreate(notFound)} className="text-[11px] font-bold uppercase text-[#00f2fe]">Create a product with this barcode</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

// The normal selling price: what the till, the online shop and price lists start from. Until 1 Jan 2027 no screen could set it.
function PriceEditor({ orgId, product, onChanged }) {
  const now = product.unitPrice === null || product.unitPrice === undefined ? "" : String(product.unitPrice);
  const [price, setPrice] = useState(now); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null);
  async function save(e) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api(`/api/orgs/inventory/products/${product.id}`, { method: "PATCH", body: JSON.stringify({ orgId, unitPrice: price === "" ? null : Number(price) }) }); setMsg({ ok: true, text: "Price saved." }); onChanged(); }
    catch (err) { setMsg({ text: err.message }); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={save} className="space-y-1">
      <div className="flex items-end gap-2">
        <div className="flex-1"><Labelled label="Selling price"><input value={price} onChange={(e) => setPrice(e.target.value)} type="number" min="0" step="any" inputMode="decimal" placeholder="No price yet" className={bigField} /></Labelled></div>
        <button disabled={busy || price === now} className={price === now ? plainButton : mainButton}>{busy ? "Saving…" : "Save price"}</button>
      </div>
      {msg && <p role="status" className={`text-[15px] ${msg.ok ? "text-[var(--inaya-success)]" : "text-[var(--inaya-danger,#dc2626)]"}`}>{msg.text}</p>}
    </form>
  );
}

function ProductDetailModal({ orgId, product, onClose, onChanged }) {
  const [stock, setStock] = useState(null);
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [type, setType] = useState("RECEIPT");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [lotNumber, setLotNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [trackLots, setTrackLots] = useState(!!product.trackLots);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const simple = useSimpleView(); const { go, canOpen } = useGo(); const [done, setDone] = useState("");
  const incoming = type === "RECEIPT" || (type === "ADJUSTMENT" && Number(quantity) > 0);

  const load = useCallback(async () => {
    try {
      setStock(await api(`/api/orgs/inventory/products/${product.id}/stock?orgId=${orgId}`));
    } catch (err) {
      setError(err.message);
    }
  }, [orgId, product.id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api(`/api/orgs/inventory/warehouses?orgId=${orgId}&departmentId=${product.departmentId}`).then((d) => setWarehouses(d.warehouses)).catch((err) => { setWarehouses([]); setError(`Couldn't load warehouses: ${err.message}`); });
  }, [orgId, product.departmentId]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!quantity || (!simple && !warehouseId)) return;
    setSubmitting(true);
    setError("");
    try {
      const wh = await warehouseFor({ orgId, departmentId: product.departmentId, chosen: warehouseId, call: api });
      await api("/api/orgs/inventory/movements", { method: "POST", body: JSON.stringify({ orgId, productId: product.id, warehouseId: wh, type, quantity: Number(quantity), note: note.trim() || undefined, lotNumber: lotNumber.trim() || undefined, expiryDate: incoming && expiryDate ? expiryDate : undefined }) });
      setDone(type === "ISSUE" ? `${quantity} taken out of stock.` : `${quantity} added to stock.`);
      setQuantity("");
      setNote("");
      setLotNumber("");
      setExpiryDate("");
      await load();
      window.dispatchEvent(new CustomEvent("inaya:guided-movement-recorded"));
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const total = stock ? stock.levels.reduce((n, l) => n + Number(l.quantity || 0), 0) : null;
  if (simple) return (
    <Modal title={product.name} onClose={onClose}>
      <div className="space-y-5">
        {done && <NextStep done text={done} action={canOpen("pos") && product.unitPrice !== null ? ["Make a sale", () => go("pos")] : null} />}
        <p className="text-[var(--inaya-text-primary)]"><span className="text-3xl font-bold tabular-nums">{total ?? product.totalStock ?? "…"}</span><span className="ml-2 text-base text-[var(--inaya-text-muted)]">{product.unit && product.unit !== "each" ? product.unit : ""} in stock</span></p>
        <PriceEditor orgId={orgId} product={product} onChanged={onChanged} />
        <form onSubmit={handleSubmit} className="space-y-3 border-t border-[var(--inaya-border)] pt-4">
          <p className="text-base font-bold text-[var(--inaya-text-primary)]">Change the stock</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Add or take out">
            {[["RECEIPT", "Add"], ["ISSUE", "Take out"]].map(([k, l]) => <button key={k} type="button" aria-pressed={type === k} onClick={() => setType(k)} className={`${plainButton} ${type === k ? "!border-[var(--inaya-accent)] !bg-[var(--inaya-accent-soft)] !text-[var(--inaya-accent)]" : ""}`}>{l}</button>)}
          </div>
          {warehouses.length > 1 && <Labelled label="Location"><select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required className={bigField}><option value="">Choose one</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Labelled>}
          <Labelled label="How many"><input value={quantity} onChange={(e) => setQuantity(e.target.value)} type="number" min="0" step="any" inputMode="decimal" className={bigField} /></Labelled>
          {trackLots && <Labelled label="Batch number" hint={incoming ? "" : "empty means the earliest expiry first"}><input value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} className={bigField} /></Labelled>}
          {trackLots && incoming && <Labelled label="Expiry date"><input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className={bigField} /></Labelled>}
          {error && <p role="alert" className="text-base text-[var(--inaya-danger,#dc2626)]">{error}</p>}
          <button disabled={submitting || !(Number(quantity) > 0) || (warehouses.length > 1 && !warehouseId) || (trackLots && incoming && !lotNumber.trim())} className={`${mainButton} w-full`}>{submitting ? "Saving…" : type === "ISSUE" ? "Take out of stock" : "Add to stock"}</button>
        </form>
        <ReorderSection orgId={orgId} productId={product.id} refreshKey={stock} onChanged={onChanged} />
        <MoreDetails>
          <p className="text-[15px] text-[var(--inaya-text-muted)]">Product code {product.sku}{product.barcode ? ` · Barcode ${product.barcode}` : ""}</p>
          {stock && stock.levels.length > 1 && stock.levels.map((l) => <p key={l.warehouseId} className="flex justify-between text-[15px] text-[var(--inaya-text-primary)]"><span>{l.warehouseName}</span><span className="tabular-nums">{l.quantity}</span></p>)}
          {stock && stock.movements.slice(0, 5).map((m, k) => <p key={k} className="text-[15px] text-[var(--inaya-text-muted)]"><b className="text-[var(--inaya-text-primary)]">{m.delta > 0 ? "+" : ""}{m.delta}</b> {m.warehouseName} · {new Date(m.createdAt).toLocaleDateString()}</p>)}
          <UnitsEditor orgId={orgId} product={product} onChanged={onChanged} />
          <ProductStockSettings orgId={orgId} product={product} onChanged={onChanged} />
          <BatchTrackingToggle orgId={orgId} productId={product.id} trackLots={trackLots} onChanged={(v) => { setTrackLots(v); load(); onChanged(); }} />
          <ProductLifecycle orgId={orgId} product={product} totalStock={total} onChanged={onChanged} onClose={onClose} />
          <CustomFieldsSection orgId={orgId} entity="product" recordId={product.id} />
        </MoreDetails>
      </div>
    </Modal>
  );

  return (
    <Modal title={product.name} onClose={onClose}>
      <div className="space-y-4">
        <PriceEditor orgId={orgId} product={product} onChanged={onChanged} />
        <ProductStockSettings orgId={orgId} product={product} onChanged={onChanged} />
        <p className="text-[12px] font-mono text-[var(--inaya-text-muted)]">SKU {product.sku} · Reorder at {product.reorderThreshold}{product.barcode ? ` · Barcode ${product.barcode}` : ""} · Counted in {product.unit || "each"}{product.purchaseUnit ? ` · Bought by the ${product.purchaseUnit} of ${product.unitsPerPurchaseUnit}` : ""}</p>
        <UnitsEditor orgId={orgId} product={product} onChanged={onChanged} />
        <ProductLifecycle orgId={orgId} product={product} totalStock={stock ? stock.levels.reduce((n, l) => n + Number(l.quantity || 0), 0) : null} onChanged={onChanged} onClose={onClose} />
        <BatchTrackingToggle orgId={orgId} productId={product.id} trackLots={trackLots} onChanged={(v) => { setTrackLots(v); load(); onChanged(); }} />

        {stock && (
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Stock by warehouse</p>
            {stock.levels.length === 0 ? <p className="text-[#8a96ab] text-xs italic">No stock recorded yet.</p> : stock.levels.map((l) => (
              <div key={l.warehouseId} className="flex items-center justify-between text-xs">
                <span className="text-[var(--inaya-text-primary)]">{l.warehouseName}</span>
                <span className="text-[var(--inaya-text-primary)] font-mono tabular-nums">{l.quantity}</span>
              </div>
            ))}
          </div>
        )}

        {stock && trackLots && (
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Batches in stock (earliest expiry first)</p>
            {stock.lots.length === 0 ? <p className="text-[#8a96ab] text-xs italic">No batches in stock.</p> : stock.lots.map((l) => (
              <div key={`${l.warehouseId}-${l.lotNumber}`} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--inaya-text-primary)] font-mono truncate">{l.lotNumber}<span className="text-[var(--inaya-text-muted)] font-sans"> · {l.warehouseName}</span></span>
                <span className="flex items-center gap-2 shrink-0">
                  <ExpiryBadge expiryDate={l.expiryDate} days={l.daysToExpiry} />
                  <span className="text-[var(--inaya-text-primary)] font-mono tabular-nums">{l.quantity}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        <ReorderSection orgId={orgId} productId={product.id} refreshKey={stock} onChanged={onChanged} />

        <form onSubmit={handleSubmit} className="space-y-2 border-t border-white/5 pt-3">
          <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Record a movement</p>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Warehouse <span className="text-red-400">*</span></span><select aria-label="Warehouse" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
            <option value="">Warehouse…</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select value={type} onChange={(e) => setType(e.target.value)} className="bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
              <option value="RECEIPT">Stock in</option>
              <option value="ISSUE">Stock out</option>
              <option value="ADJUSTMENT">Adjustment (+/-)</option>
            </select>
            <input aria-label="Quantity" value={quantity} onChange={(e) => setQuantity(e.target.value)} type="number" placeholder="Quantity" className="bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]" />
          </div>
          {trackLots && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input aria-label="Batch / lot number" value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} placeholder={incoming ? "Batch / lot number" : "Batch (blank = earliest expiry first)"} className="bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" />
              {incoming && (
                <label className="text-[11px] text-[var(--inaya-text-muted)] flex items-center gap-2">
                  Expiry
                  <input aria-label="Expiry date" type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="flex-1 bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-[var(--inaya-text-primary)]" />
                </label>
              )}
            </div>
          )}
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Note (optional)</span><input aria-label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
          {error && <p className="text-red-400 text-xs">{error}</p>}
          <button disabled={submitting || !warehouseId || !quantity || (trackLots && incoming && !lotNumber.trim())} className="w-full py-2 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Recording…" : "Record movement"}</button>
        </form>

        {stock && stock.movements.length > 0 && (
          <div className="space-y-1.5 border-t border-white/5 pt-3">
            <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Recent movements</p>
            {stock.movements.slice(0, 10).map((m, i) => (
              <div key={i} className="text-xs border-b border-white/5 pb-1.5 last:border-0">
                <span className={m.delta > 0 ? "text-emerald-400" : "text-red-400"}>{m.delta > 0 ? "+" : ""}{m.delta}</span>
                <span className="text-[var(--inaya-text-primary)]"> {m.type.toLowerCase()} · {m.warehouseName}</span>
                {m.lots && <div className="text-[11px] font-mono text-[var(--inaya-text-muted)]">{lotsLabel(m.lots)}</div>}
                <div className="text-[11px] font-mono text-[#8a96ab]">{m.actorEmail} · {new Date(m.createdAt).toLocaleString()}</div>
              </div>
            ))}
          </div>
        )}
        <CustomFieldsSection orgId={orgId} entity="product" recordId={product.id} />
      </div>
    </Modal>
  );
}

// Low stock -> a DRAFT purchase request (never submitted on anyone's
// behalf). refreshKey changes whenever stock reloads, so this re-reads the
// product's live low-stock / in-flight state after a movement is recorded.
// Discontinue / delete (founder request 22 Dec 2026). Discontinued products stay in lists and history but are hidden
// from new sales orders; delete removes the product from lists (the record and its movements are kept for history) and
// is allowed only at zero stock, for the owner or an admin (the server enforces both).
function ProductLifecycle({ orgId, product, totalStock, onChanged, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const discontinued = product.status === "DISCONTINUED";
  async function setStatus(status) {
    setBusy(true); setError("");
    try {
      await api(`/api/orgs/inventory/products/${product.id}`, { method: "PATCH", body: JSON.stringify({ orgId, status }) });
      onChanged(); onClose();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true); setError("");
    try {
      await api(`/api/orgs/inventory/products/${product.id}?orgId=${orgId}`, { method: "DELETE" });
      onChanged(); onClose();
    } catch (err) { setError(err.message); setConfirming(false); } finally { setBusy(false); }
  }
  const hasStock = totalStock !== null && totalStock !== 0;
  return (
    <div className="space-y-2 border-t border-white/5 pt-3">
      <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Remove this product</p>
      {!confirming ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => setStatus(discontinued ? "ACTIVE" : "DISCONTINUED")} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)] disabled:opacity-50">
            {discontinued ? "Make active again" : "Discontinue"}
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirming(true)} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-red-500/40 text-red-500 disabled:opacity-50">Delete product</button>
        </div>
      ) : (
        <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 space-y-2">
          {hasStock ? (
            <p className="text-xs text-[var(--inaya-text-primary)]">This product still has <b>{totalStock}</b> in stock. Bring it to 0 first with <b>Stock out</b> or <b>Adjustment</b> below, or use <b>Discontinue</b> instead.</p>
          ) : (
            <p className="text-xs text-[var(--inaya-text-primary)]">Delete <b>{product.name}</b> (SKU {product.sku})? It disappears from your product lists. Past movements and documents keep their history, and this SKU can&apos;t be reused.</p>
          )}
          <div className="flex gap-2">
            {!hasStock && <button type="button" disabled={busy} onClick={remove} className="text-[12px] font-bold px-3 py-1.5 rounded-lg bg-red-600 text-white disabled:opacity-50">{busy ? "Deleting…" : "Yes, delete"}</button>}
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)]">Cancel</button>
          </div>
        </div>
      )}
      {discontinued && !confirming && <p className="text-[11px] text-[var(--inaya-text-muted)]">Discontinued: kept in lists and history, hidden from new sales orders.</p>}
      {error && <p className="text-red-400 text-xs">{error}</p>}
    </div>
  );
}

function ReorderSection({ orgId, productId, refreshKey, onChanged }) {
  const [info, setInfo] = useState(null);
  const [reorderQuantity, setReorderQuantity] = useState("");
  const [autoReorder, setAutoReorder] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/inventory/products/${productId}?orgId=${orgId}`)
      .then((p) => { setInfo(p); setReorderQuantity(p.reorderQuantity ?? ""); setAutoReorder(!!p.autoReorder); })
      .catch((err) => setError(err.message));
  }, [orgId, productId, refreshKey]);

  if (!info) return null;
  const hasThreshold = info.reorderThreshold > 0;
  const settingsChanged = String(reorderQuantity) !== String(info.reorderQuantity ?? "") || autoReorder !== !!info.autoReorder;

  async function saveSettings() {
    setBusy("save"); setError(""); setMessage("");
    try {
      const qty = String(reorderQuantity).trim() === "" ? null : Number(reorderQuantity);
      const updated = await api(`/api/orgs/inventory/products/${productId}`, { method: "PATCH", body: JSON.stringify({ orgId, reorderQuantity: qty, autoReorder }) });
      setInfo((i) => ({ ...i, ...updated }));
      setMessage("Reorder settings saved.");
      onChanged();
    } catch (err) { setError(err.message); } finally { setBusy(""); }
  }

  async function draftReorder() {
    setBusy("draft"); setError(""); setMessage("");
    try {
      const result = await api(`/api/orgs/inventory/products/${productId}/reorder`, { method: "POST", body: JSON.stringify({ orgId }) });
      setInfo((i) => ({ ...i, openReorderRequestId: result.request.id }));
      setMessage(result.created
        ? `Draft purchase request created for ${result.request.reorderQuantity} units. Submit it from Procurement when ready.`
        : "A reorder request for this product is already in progress — see Procurement.");
      onChanged();
    } catch (err) { setError(err.message); } finally { setBusy(""); }
  }

  return (
    <div className="space-y-2 border-t border-white/5 pt-3">
      <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Reordering</p>
      {!hasThreshold ? (
        <p className="text-[#8a96ab] text-xs italic">Set a reorder threshold on this product to enable reordering.</p>
      ) : (
        <>
          {info.lowStock && (
            info.openReorderRequestId ? (
              <p className="text-xs text-[#00f2fe]">A reorder request is already in progress for this product.</p>
            ) : (
              <button type="button" onClick={draftReorder} disabled={!!busy} className="w-full py-2 rounded-xl text-xs font-bold uppercase tracking-wide bg-amber-400/10 text-amber-400 border border-amber-400/30 disabled:opacity-40">
                {busy === "draft" ? "Drafting…" : "Draft reorder request"}
              </button>
            )
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
            <label className="text-[11px] text-[var(--inaya-text-muted)]" htmlFor={`reorder-qty-${productId}`}>
              Reorder quantity
              <input id={`reorder-qty-${productId}`} value={reorderQuantity} onChange={(e) => setReorderQuantity(e.target.value)} type="number" min="1" placeholder={`Auto: top up to ${info.reorderThreshold * 2}`} className="mt-1 w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" />
            </label>
            <label className="flex items-center gap-2 text-xs text-[var(--inaya-text-primary)] pb-2" htmlFor={`auto-reorder-${productId}`}>
              <input id={`auto-reorder-${productId}`} type="checkbox" checked={autoReorder} onChange={(e) => setAutoReorder(e.target.checked)} />
              Draft automatically each day when low
            </label>
          </div>
          {settingsChanged && <button type="button" onClick={saveSettings} disabled={!!busy} className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40">{busy === "save" ? "Saving…" : "Save reorder settings"}</button>}
        </>
      )}
      {message && <p className="text-emerald-400 text-xs">{message}</p>}
      {error && <p className="text-red-400 text-xs">{error}</p>}
    </div>
  );
}

// ============================================================
// BATCHES (lot tracking with expiry dates)
// ============================================================
const lotsLabel = (lots) => `Batch ${lots.map((l) => `${l.lotNumber} ×${l.quantity}`).join(", ")}`;

function ExpiryBadge({ expiryDate, days }) {
  if (!expiryDate) return <span className="text-[11px] text-[#8a96ab]">no expiry</span>;
  const tone = days < 0 ? "bg-red-400/10 text-red-400 border-red-400/30" : days <= 30 ? "bg-amber-400/10 text-amber-400 border-amber-400/30" : "bg-white/5 text-[var(--inaya-text-muted)] border-white/10";
  const label = days < 0 ? `expired ${expiryDate}` : days === 0 ? "expires today" : `exp ${expiryDate}`;
  return <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${tone}`}>{label}</span>;
}

function BatchTrackingToggle({ orgId, productId, trackLots, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    if (!trackLots && !window.confirm("Turn on batch tracking? Stock already held becomes batch OPENING-STOCK, and stock coming in will need a batch number.")) return;
    setBusy(true); setError("");
    try {
      await api(`/api/orgs/inventory/products/${productId}`, { method: "PATCH", body: JSON.stringify({ orgId, trackLots: !trackLots }) });
      onChanged(!trackLots);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="text-[var(--inaya-text-primary)]">Batch / lot tracking: <strong>{trackLots ? "on" : "off"}</strong></span>
      <button type="button" onClick={toggle} disabled={busy} className="text-[11px] font-bold uppercase text-[#00f2fe] disabled:opacity-40">{busy ? "…" : trackLots ? "Turn off" : "Turn on"}</button>
      {error && <p className="text-red-400 text-xs">{error}</p>}
    </div>
  );
}

function BatchesTab({ orgId }) {
  const [days, setDays] = useState(30);
  const [expiring, setExpiring] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [trace, setTrace] = useState(null);
  const [tracing, setTracing] = useState(false);

  useEffect(() => {
    setExpiring(null);
    api(`/api/orgs/inventory/lots?orgId=${orgId}&expiringWithinDays=${days}`).then((d) => setExpiring(d.lots)).catch((err) => setError(err.message));
  }, [orgId, days]);

  async function runTrace(e) {
    e.preventDefault();
    if (!query.trim()) return;
    setTracing(true); setError("");
    try { setTrace(await api(`/api/orgs/inventory/lots?orgId=${orgId}&lotNumber=${encodeURIComponent(query.trim())}`)); } catch (err) { setError(err.message); } finally { setTracing(false); }
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[var(--inaya-text-primary)] text-sm font-bold mr-auto">Expiring soon</p>
          {[7, 30, 90].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={`text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-lg border ${days === d ? "bg-[#00f2fe]/15 text-[#00f2fe] border-[#00f2fe]/30" : "bg-black/45 text-[var(--inaya-text-muted)] border-white/15"}`}>{d} days</button>
          ))}
        </div>
        {!expiring ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : expiring.length === 0 ? (
          <p className="text-[var(--inaya-text-muted)] text-xs">No batches in stock expire within {days} days. Turn on batch tracking on a product to record batch numbers and expiry dates.</p>
        ) : (
          <div className="space-y-2">
            {expiring.map((l) => (
              <div key={`${l.productId}-${l.warehouseId}-${l.lotNumber}`} className="flex items-center justify-between gap-3 bg-black/20 border border-white/5 rounded-lg p-3">
                <div className="min-w-0">
                  <span className="text-[var(--inaya-text-primary)] text-sm">{l.productName}</span>
                  <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono mt-0.5">Batch {l.lotNumber} · {l.warehouseName}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <ExpiryBadge expiryDate={l.expiryDate} days={l.daysToExpiry} />
                  <span className="text-[var(--inaya-text-primary)] text-sm font-mono tabular-nums">{l.quantity}{l.unit && l.unit !== "each" ? ` ${l.unit}` : ""}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5 space-y-3">
        <p className="text-[var(--inaya-text-primary)] text-sm font-bold">Trace a batch</p>
        <form onSubmit={runTrace} className="flex gap-2">
          <input aria-label="Batch / lot number" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Batch / lot number" className="flex-1 bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" />
          <button disabled={tracing || !query.trim()} className="text-[11px] font-bold uppercase px-3 rounded-lg bg-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40">{tracing ? "…" : "Trace"}</button>
        </form>
        {trace && (
          trace.movements.length === 0 && trace.lots.length === 0 ? <p className="text-[var(--inaya-text-muted)] text-xs">No batch &ldquo;{trace.lotNumber}&rdquo; found.</p> : (
            <div className="space-y-3">
              {trace.lots.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">Where it is now</p>
                  {trace.lots.map((l) => (
                    <div key={`${l.productId}-${l.warehouseId}`} className="flex items-center justify-between text-xs">
                      <span className="text-[var(--inaya-text-primary)]">{l.productName} · {l.warehouseName}</span>
                      <span className="flex items-center gap-2"><ExpiryBadge expiryDate={l.expiryDate} days={l.daysToExpiry} /><span className="font-mono tabular-nums text-[var(--inaya-text-primary)]">{l.quantity}</span></span>
                    </div>
                  ))}
                </div>
              )}
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)]">History</p>
                {trace.movements.map((m, i) => (
                  <div key={i} className="text-xs border-b border-white/5 pb-1.5 last:border-0">
                    <span className={m.quantity > 0 ? "text-emerald-400" : "text-red-400"}>{m.quantity > 0 ? "+" : ""}{m.quantity}</span>
                    <span className="text-[var(--inaya-text-primary)]"> {m.type.toLowerCase().replace("_", " ")} · {m.productName} · {m.warehouseName}</span>
                    {m.customerName ? <span className="text-[var(--inaya-text-primary)]"> → <strong>{m.customerName}</strong> ({m.orderNumber})</span>
                      : m.type === "CONSUME" && m.productionOrder ? <span className="text-[var(--inaya-text-primary)]"> → used in {m.productionOrder}, made <strong>{m.madeBatch}</strong></span>
                      : m.type === "PRODUCE" && m.productionOrder ? <span className="text-[var(--inaya-text-primary)]"> · made in {m.productionOrder}{m.madeFrom?.length ? <> from <strong>{m.madeFrom.join(", ")}</strong></> : null}</span>
                      : m.note && <span className="text-[var(--inaya-text-muted)]"> · {m.note}</span>}
                    <div className="text-[11px] font-mono text-[#8a96ab]">{m.actorEmail} · {new Date(m.createdAt).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

// ============================================================
// MOVEMENTS (org-wide feed)
// ============================================================
const MOVEMENTS_FEED_CAP = 100;

function MovementsTab({ orgId }) {
  const [movements, setMovements] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/inventory/movements?orgId=${orgId}`).then((d) => setMovements(d.movements)).catch((err) => setError(err.message));
  }, [orgId]);

  if (error) return <p className="text-red-400 text-xs">{error}</p>;
  const capped = (movements || []).slice(0, MOVEMENTS_FEED_CAP);
  return (
    <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
      {!movements ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : movements.length === 0 ? (
        <EmptyState compact icon="📜" description="No stock movements recorded yet." />
      ) : (
        <div className="space-y-2.5">
          {movements.length > MOVEMENTS_FEED_CAP && <p className="text-[11px] font-mono text-[#8a96ab]">Showing latest {MOVEMENTS_FEED_CAP} of {movements.length}.</p>}
          {capped.map((m, i) => (
            <div key={i} className="text-xs border-b border-white/5 pb-2.5 last:border-0 last:pb-0">
              <span className="text-[var(--inaya-text-primary)] font-bold">{m.productName}</span>
              <span className={m.delta > 0 ? "text-emerald-400" : "text-red-400"}> {m.delta > 0 ? "+" : ""}{m.delta}</span>
              <span className="text-[var(--inaya-text-muted)]"> · {m.type.toLowerCase()} · {m.warehouseName}</span>
              {m.lots && <div className="text-[11px] font-mono text-[var(--inaya-text-muted)] mt-0.5">{lotsLabel(m.lots)}</div>}
              <div className="text-[12px] font-mono text-[#8a96ab] mt-0.5">{m.actorEmail} · {new Date(m.createdAt).toLocaleString()}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================
// WAREHOUSES
// ============================================================
function WarehousesTab({ orgId, departments }) {
  const [warehouses, setWarehouses] = useState(null);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useErpCreate("warehouses", () => setShowCreate(true));
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      setWarehouses((await api(`/api/orgs/inventory/warehouses?orgId=${orgId}`)).warehouses);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  const filtered = (warehouses || []).filter((w) => !search.trim() || w.name.toLowerCase().includes(search.trim().toLowerCase()) || (w.location || "").toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input aria-label="Search warehouses" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search warehouses…" className="bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab] w-56" />
        <button onClick={() => setShowCreate(true)} className="ml-auto text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-3.5 py-2 rounded-lg">+ New warehouse</button>
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
        {!warehouses ? <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p> : warehouses.length === 0 ? (
          <EmptyState compact icon="🏬" description="No warehouses yet." ctaLabel="Create one" onCta={() => setShowCreate(true)} />
        ) : filtered.length === 0 ? (
          <p className="text-[var(--inaya-text-muted)] text-xs">No warehouses match "{search}".</p>
        ) : (
          <div className="space-y-2">
            {filtered.map((w) => (
              <div key={w.id} className="bg-black/20 border border-white/5 rounded-lg p-3">
                <span className="text-[var(--inaya-text-primary)] text-sm">{w.name}</span>
                {w.location && <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono mt-0.5">{w.location}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
      {showCreate && <CreateWarehouseModal orgId={orgId} departments={departments} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
    </div>
  );
}

function CreateWarehouseModal({ orgId, departments, onClose, onCreated }) {
  const [departmentId, setDepartmentId] = useState("");
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!departmentId || !name.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/inventory/warehouses", { method: "POST", body: JSON.stringify({ orgId, departmentId, name: name.trim(), location: location.trim() || undefined }) });
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="New warehouse" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Department <span className="text-red-400">*</span></span><select aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]">
          <option value="">Department…</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Warehouse name <span className="text-red-400">*</span></span><input aria-label="Warehouse name" value={name} onChange={(e) => setName(e.target.value)} required className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Location (optional)</span><input aria-label="Location (optional)" value={location} onChange={(e) => setLocation(e.target.value)} className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        <button disabled={submitting || !departmentId || !name.trim()} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">{submitting ? "Creating…" : "Create warehouse"}</button>
      </form>
    </Modal>
  );
}


"use client";

// app/admin/demo-company/page.js -- launch gap 7.1: build, reset or remove the fictional demo company used to show
// Business OS to prospects. Presenters sign in with their own email and pick the demo company.
import { useCallback, useEffect, useState } from "react";

const input = "bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[12px] w-full";
const btn = "px-3 py-1.5 rounded text-[12px] font-bold disabled:opacity-40";
const primary = `${btn} bg-[#22d3ee] text-black`;
const ghost = `${btn} border border-white/15 text-[#cbd5e1] hover:bg-white/5`;

async function api(body) {
  const res = await fetch("/api/admin/demo-company", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

export default function AdminDemoCompanyPage() {
  const [s, setS] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [presenters, setPresenters] = useState(""); const [confirm, setConfirm] = useState("");
  const load = useCallback(async () => { setErr(""); try { const d = await api(); setS(d); if (d.presenters) setPresenters(d.presenters.join(", ")); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (payload, done) => { setErr(""); setMsg(""); setBusy(true); try { const r = await api(payload); await load(); setMsg(typeof done === "function" ? done(r) : done); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const c = s?.counts;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-xl font-black text-white">Demo company</h1>
        <p className="text-[12px] text-[#94a3b8] mt-1">A fictional shop, <b>{s?.demoName || "the demo company"}</b>, for showing Business OS to prospects{c ? `: ${c.products} products with opening stock, ${c.customers} customers, ${c.suppliers} suppliers and ${c.employees} staff` : ""}. It is loaded with Switch to Inaya, the same way a real customer moves in. All names are made up; emails use the reserved .test domain and phones the 555 range, so nothing can reach a real person, and it has no payment connection.</p>
      </div>
      {err ? <p className="text-red-300 text-[12px]" role="alert">{err}</p> : null}
      {msg ? <p className="text-emerald-300 text-[12px]" role="status">{msg}</p> : null}
      <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 space-y-3">
        <h2 className="text-white font-bold text-sm">{s?.exists ? "Ready" : "Not built yet"}</h2>
        {s?.exists ? <p className="text-[12px] text-[#cbd5e1]">{s.productCount} products, {s.contactCount} customer records. Built {new Date(s.createdAt).toLocaleString()}{s.resetAt ? " (last reset)" : ""}.</p> : null}
        <label className="block text-[12px] text-[#94a3b8]">Presenters (emails, separated by commas). They become admins of the demo company and sign in at /business with their own email.
          <input className={`${input} mt-1`} value={presenters} onChange={(e) => setPresenters(e.target.value)} placeholder="you@inayanetwork.com, am@inayanetwork.com" /></label>
        <div className="flex flex-wrap gap-2">
          {!s?.exists
            ? <button type="button" className={primary} disabled={busy} onClick={() => run({ action: "create", presenters }, (r) => `Built. ${r.results.map((x) => `${x.created} ${x.type}`).join(", ")}.`)}>{busy ? "Building…" : "Build the demo company"}</button>
            : <button type="button" className={primary} disabled={busy} onClick={() => run({ action: "reset", presenters }, (r) => `Reset to the starting data (${r.removedRecords} records from the last demo removed).`)}>{busy ? "Resetting…" : "Reset to starting data"}</button>}
        </div>
        <p className="text-[11px] text-[#64748b]">Reset removes everything done during demos and rebuilds the same starting data. Presenters are kept.</p>
      </section>
      {s?.exists ? (
        <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 space-y-2">
          <h2 className="text-white font-bold text-sm">Remove</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input aria-label="Type REMOVE to confirm" className={`${input} max-w-[160px]`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type REMOVE" />
            <button type="button" className={ghost} disabled={busy || confirm !== "REMOVE"} onClick={() => run({ action: "remove", confirm }, "Demo company removed.")}>Remove the demo company</button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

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
  const load = useCallback(async () => { setErr(""); try { setS(await api()); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (payload, done) => { setErr(""); setMsg(""); setBusy(true); try { const r = await api(payload); await load(); setMsg(typeof done === "function" ? done(r) : done); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const c = s?.counts; const copies = s?.copies || [];

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-xl font-black text-white">Demo company</h1>
        <p className="text-[12px] text-[#94a3b8] mt-1">A fictional shop, <b>{s?.demoName || "the demo company"}</b>, for showing Business OS to prospects{c ? `: ${c.products} products with opening stock, ${c.customers} customers, ${c.suppliers} suppliers and ${c.employees} staff` : ""}. It is loaded with Switch to Inaya, the same way a real customer moves in. All names are made up; emails use the reserved .test domain and phones the 555 range, so nothing can reach a real person, and it has no payment connection.</p>
        <p className="text-[12px] text-[#94a3b8] mt-1"><b>Each presenter gets their own copy</b>, so several demos can run at the same time without seeing each other&apos;s sales. Presenters sign in at /business with their own email, open their copy, and can press <b>Reset demo</b> at the top of the screen after each demo. That only resets their own copy.</p>
      </div>
      {err ? <p className="text-red-300 text-[12px]" role="alert">{err}</p> : null}
      {msg ? <p className="text-emerald-300 text-[12px]" role="status">{msg}</p> : null}
      <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 space-y-3">
        <h2 className="text-white font-bold text-sm">Add presenters</h2>
        <label className="block text-[12px] text-[#94a3b8]">Emails, separated by commas. Each one gets their own demo copy (people who already have one are skipped).
          <input className={`${input} mt-1`} value={presenters} onChange={(e) => setPresenters(e.target.value)} placeholder="you@inayanetwork.com, am@inayanetwork.com" /></label>
        <button type="button" className={primary} disabled={busy || !presenters.trim()} onClick={() => run({ action: "create", presenters }, (r) => { setPresenters(""); return `${r.built.length} new copy(ies) built${r.existing.length ? `; ${r.existing.length} already had one` : ""}.`; })}>{busy ? "Working…" : "Build their demo copies"}</button>
      </section>
      <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-white font-bold text-sm">Demo copies ({copies.length})</h2>
          {copies.length > 1 ? <button type="button" className={ghost} disabled={busy} onClick={() => run({ action: "reset" }, (r) => `All ${r.copies} copies reset to the starting data.${r.missing?.length ? ` Not available right now: ${r.missing.join(" and ")}.` : ""}`)}>Reset all</button> : null}
        </div>
        {!copies.length ? <p className="text-[12px] text-[#94a3b8]">None yet. Add presenters above.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-[12px]"><thead><tr className="text-left text-[#64748b]"><th className="py-1">Presenter</th><th>Products</th><th>Last reset</th><th></th></tr></thead>
            <tbody>{copies.map((x) => (
              <tr key={x.orgId} className="border-t border-white/5 text-[#cbd5e1]">
                <td className="py-1.5">{x.presenter || `Shared (${x.presenters.join(", ") || "no presenters"})`}</td>
                <td>{x.productCount}</td>
                <td>{x.resetAt ? new Date(x.resetAt).toLocaleString() : "—"}</td>
                <td className="py-1.5"><div className="flex flex-wrap justify-end gap-1">
                  <button type="button" className={ghost} disabled={busy || x.allOn} onClick={() => run({ action: "all_on", orgId: x.orgId }, "Everything is on for this demo company.")}>{x.allOn ? "Everything is on" : "Turn everything on"}</button>
                  <button type="button" className={ghost} disabled={busy} onClick={() => run({ action: "reset", orgId: x.orgId }, (r) => `Copy reset to the starting data.${r.missing?.length ? ` Not available right now: ${r.missing.join(" and ")}.` : ""}`)}>Reset</button>
                  <button type="button" className={ghost} disabled={busy || confirm !== "REMOVE"} onClick={() => run({ action: "remove", orgId: x.orgId, confirm }, "Copy removed.")}>Remove</button>
                </div></td>
              </tr>))}</tbody></table></div>
        )}
        {copies.length ? <input aria-label="Type REMOVE to enable Remove" className={`${input} max-w-[200px]`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type REMOVE to enable Remove" /> : null}
      </section>
    </div>
  );
}

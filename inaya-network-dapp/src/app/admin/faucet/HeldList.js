"use client";

// app/admin/faucet/HeldList.js -- wallets held back from the Genesis Airdrop upload reward (src/lib/rewardRules.js), for the
// founder's review: clear a real person, or hold a wallet by hand.

import { useState, useEffect, useCallback } from "react";

const WHY = { pattern: "Bot upload pattern, in a group", created: "Created in a large group", admin: "Held by admin" };

export default function HeldList() {
  const [data, setData] = useState(null);
  const [target, setTarget] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (wallet = "") => {
    try {
      const r = await fetch(`/api/admin/faucet/held${wallet ? `?wallet=${encodeURIComponent(wallet)}` : ""}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not load the held wallets.");
      setData(d);
    } catch (e) { setMsg(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function decide(action, value) {
    const wallet = String(value || "").trim();
    if (!wallet) return;
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/admin/faucet/held", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, wallet }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not save the decision.");
      setMsg(action === "clear" ? `Cleared ${wallet}.` : `Held ${wallet}.`);
      setTarget("");
      await load();
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  }

  const rows = data?.wallets || [];
  const n = data?.byReason || {};
  return (
    <div className="bg-[#0a0f1e] border border-white/10 rounded-xl p-5 mb-6" data-testid="held-list">
      <h2 className="text-white font-bold text-sm">Airdrop wallets held for review ({data ? data.total.toLocaleString() : "…"})</h2>
      <p className="text-[#8a96ab] text-xs mt-1 mb-3">Held wallets do not get the upload reward until you clear them. Nothing is deleted. Bot upload pattern: {(n.pattern || 0).toLocaleString()}. Created in a large group: {(n.created || 0).toLocaleString()}. Held by admin: {(n.admin || 0).toLocaleString()}.</p>
      <div className="flex gap-2 mb-3 flex-wrap">
        <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Wallet (0x...)" aria-label="Wallet"
          className="flex-1 min-w-[220px] bg-[#060913] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none font-mono" />
        <button disabled={busy} onClick={() => { setMsg(""); load(target.trim()); }} className="text-xs px-4 py-2 bg-white/5 border border-white/10 rounded-lg disabled:opacity-50">Find</button>
        <button disabled={busy} onClick={() => decide("clear", target)} className="text-xs px-4 py-2 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 rounded-lg disabled:opacity-50">Clear</button>
        <button disabled={busy} onClick={() => decide("hold", target)} className="text-xs px-4 py-2 bg-amber-500/15 border border-amber-500/30 text-amber-300 rounded-lg disabled:opacity-50">Hold</button>
      </div>
      {msg && <p className="text-xs text-[#00f2fe] mb-3" role="status">{msg}</p>}
      {(data?.sharedNetworks || []).map((w) => (
        <p key={w[0]} className="text-xs text-amber-300 mb-3 break-all">{w.length} verified wallets share one network: <span className="font-mono">{w.join(", ")}</span></p>
      ))}
      <div className="overflow-x-auto max-h-80">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-[#8a96ab] uppercase border-b border-white/10">
            <th className="px-3 py-2">Wallet</th><th className="px-3 py-2">Uploads</th><th className="px-3 py-2">Status</th><th className="px-3 py-2"></th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.wallet} className="border-b border-white/5 last:border-0">
                <td className="px-3 py-2 font-mono truncate max-w-[200px]">{r.wallet}</td>
                <td className="px-3 py-2 text-[#94a3b8]">{r.uploads}</td>
                <td className="px-3 py-2 text-[#94a3b8]">{r.heldAt ? WHY[r.reason] || WHY.admin : r.clearedAt ? "Cleared" : "Not held"}</td>
                <td className="px-3 py-2"><button disabled={busy} onClick={() => decide(r.heldAt ? "clear" : "hold", r.wallet)} className="text-[11px] underline text-[#8a96ab]">{r.heldAt ? "Clear" : "Hold"}</button></td>
              </tr>
            ))}
            {data && rows.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-[#8a96ab]">No wallets to show.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

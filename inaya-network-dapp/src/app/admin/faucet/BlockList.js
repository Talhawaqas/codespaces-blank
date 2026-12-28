"use client";

// app/admin/faucet/BlockList.js -- the dApp bot block list (src/lib/walletAbuse.js): see what was blocked, and block or
// unblock one wallet or IP by hand. Wallets are blocked automatically when they save files faster than a person does.

import { useState, useEffect, useCallback } from "react";

const fmt = (d) => (d ? new Date(d).toLocaleString() : "—");

export default function BlockList() {
  const [blocks, setBlocks] = useState([]);
  const [drop, setDrop] = useState(null);
  const [target, setTarget] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/faucet/blocks");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not load the block list.");
      setBlocks(d.blocks || []);
      setDrop(d.dropList || null);
    } catch (e) { setMsg(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function change(action, value) {
    const v = String(value || "").trim();
    if (!v) return;
    setBusy(true); setMsg("");
    try {
      const body = v.startsWith("0x") ? { action, wallet: v } : { action, ip: v };
      const r = await fetch("/api/admin/faucet/blocks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not change the block list.");
      setMsg(action === "block" ? `Blocked ${v}.` : `Unblocked ${v}.`);
      setTarget("");
      await load();
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  }

  // Clean bot files: count first, then delete only after the owner confirms the exact number.
  async function cleanFiles() {
    setBusy(true); setMsg("");
    try {
      const post = (body) => fetch("/api/admin/faucet/blocks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "Clean-up failed."); return d; });
      const p = await post({ action: "clean-preview" });
      if (!p.files) { setMsg(`No file records from the ${p.wallets} blocked wallets.`); return; }
      if (!window.confirm(`Delete ${p.files} file records saved by ${p.wallets} blocked wallets? This cannot be undone.`)) return;
      const d = await post({ action: "clean-files", confirm: true });
      setMsg(`Deleted ${d.deleted} file records from ${d.wallets} blocked wallets.`);
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="bg-[#0a0f1e] border border-white/10 rounded-xl p-5 mb-6">
      <h2 className="text-white font-bold text-sm">Blocked wallets and IPs ({blocks.length})</h2>
      <p className="text-[#8a96ab] text-xs mt-1 mb-3">A blocked wallet or IP cannot use the faucet, upload or save files. Wallets saving more than 20 files in 30 minutes (10 for wallets new in the last day), or tiny “sample-N.txt” files, are blocked automatically, with their IP for 24 hours.</p>
      <div className="flex gap-2 mb-3 flex-wrap">
        <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Wallet (0x...) or IP address"
          className="flex-1 min-w-[220px] bg-[#060913] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none font-mono" />
        <button disabled={busy} onClick={() => change("block", target)} className="text-xs px-4 py-2 bg-red-500/15 border border-red-500/30 text-red-300 rounded-lg disabled:opacity-50">Block</button>
        <button disabled={busy} onClick={() => change("unblock", target)} className="text-xs px-4 py-2 bg-white/5 border border-white/10 rounded-lg disabled:opacity-50">Unblock</button>
        <button disabled={busy} onClick={cleanFiles} className="text-xs px-4 py-2 bg-amber-500/15 border border-amber-500/30 text-amber-300 rounded-lg disabled:opacity-50">Clean bot files</button>
      </div>
      {drop && (
        <p className="text-xs text-[#8a96ab] mb-3">
          {drop.loadedAt
            ? `Criminal network list (DROP): ${Number(drop.count).toLocaleString()} network ranges, last loaded ${new Date(drop.loadedAt).toLocaleString()}.`
            : "Criminal network list (DROP): not loaded yet. It loads by itself on the first check of the day."}
          {drop.lastError ? ` Last download failed: ${drop.lastError}.` : ""}
        </p>
      )}
      {msg && <p className="text-xs text-[#00f2fe] mb-3" role="status">{msg}</p>}
      <div className="overflow-x-auto max-h-80">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-[#8a96ab] uppercase border-b border-white/10">
            <th className="px-3 py-2">Wallet or IP</th><th className="px-3 py-2">Why</th><th className="px-3 py-2">When</th><th className="px-3 py-2">Until</th><th className="px-3 py-2"></th>
          </tr></thead>
          <tbody>
            {blocks.map((b) => (
              <tr key={b.id} className="border-b border-white/5 last:border-0">
                <td className="px-3 py-2 font-mono truncate max-w-[200px]">{b.wallet || b.ip}</td>
                <td className="px-3 py-2 text-[#94a3b8]">{b.reason}</td>
                <td className="px-3 py-2 text-[#8a96ab] font-mono">{fmt(b.at)}</td>
                <td className="px-3 py-2 text-[#8a96ab] font-mono">{b.until ? fmt(b.until) : "until unblocked"}</td>
                <td className="px-3 py-2"><button disabled={busy} onClick={() => change("unblock", b.wallet || b.ip)} className="text-[11px] underline text-[#8a96ab]">Unblock</button></td>
              </tr>
            ))}
            {blocks.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-center text-[#8a96ab]">Nothing blocked.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

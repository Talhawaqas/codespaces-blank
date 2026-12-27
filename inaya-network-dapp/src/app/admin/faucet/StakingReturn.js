"use client";
// Admin > Faucet: sends the founder's own staking reward back to the staking pool (see src/lib/stakingReturn.js).
import { useCallback, useEffect, useState } from "react";

const n = (v) => Number(v || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

export default function StakingReturn() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/staking-return").then((x) => x.json()).catch(() => ({ error: "Could not load." }));
    setData(r);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function send() {
    if (!window.confirm(data.unfinished ? "Continue the return that was not finished?" : `Claim about ${n(data.reward)} test $INAYA and send all of it back to the staking pool? Your stake stays as it is.`)) return;
    setBusy(true); setMessage("Working. This can take a minute or two. Please keep this page open.");
    const r = await fetch("/api/admin/staking-return", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "RETURN" }) }).then((x) => x.json()).catch(() => ({ error: "The connection was lost. Press again to continue; nothing is sent twice." }));
    setMessage(r.ok ? `Done. ${n(r.amount)} $INAYA is back in the pool.` : r.error);
    setBusy(false); load();
  }

  return (
    <div className="bg-[#0a0f1e] border border-white/10 rounded-xl p-5 mb-6 text-sm">
      <h2 className="font-bold text-white mb-1">Founder&apos;s staking reward</h2>
      <p className="text-[#8a96ab] text-xs mb-3">Claims the reward of the wallet that owns the staking contract and puts the same amount back in the reward pool. Test $INAYA only.</p>
      {!data && <p className="text-[#8a96ab] text-xs">Loading…</p>}
      {data?.error && <p className="text-red-400 text-xs">{data.error}</p>}
      {data && !data.error && (
        <>
          <div className="flex flex-wrap gap-x-8 gap-y-2 mb-3">
            <span>Reward now: <b>{n(data.reward)}</b></span>
            <span>Staked: <b>{n(data.staked)}</b></span>
            <span>Reward pool: <b>{n(data.pool)}</b></span>
          </div>
          {data.unfinished && <p className="text-amber-300 text-xs mb-3">The last return was not finished{data.claimedNotReturned ? `: ${n(data.claimedNotReturned)} $INAYA is claimed and still has to go back` : ""}. Press the button to continue.</p>}
          <button onClick={send} disabled={busy} className="text-xs px-4 py-2 bg-[#00f2fe]/10 border border-[#00f2fe]/40 text-[#00f2fe] rounded-lg disabled:opacity-50">
            {busy ? "Working…" : data.unfinished ? "Continue the return" : "Return my reward to the pool"}
          </button>
          {data.history?.map((h) => <p key={h.returnTx} className="text-[#8a96ab] text-xs mt-2 break-all">{new Date(h.at).toLocaleString()}: {n(h.amount)} $INAYA returned, transaction {h.returnTx}</p>)}
        </>
      )}
      {message && <p className="text-xs mt-3" role="status">{message}</p>}
    </div>
  );
}

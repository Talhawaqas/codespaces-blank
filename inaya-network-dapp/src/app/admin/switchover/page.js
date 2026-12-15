"use client";

// app/admin/switchover/page.js -- Inaya success manager: run "Switch to Inaya" for a company that has turned on
// "Let Inaya set this up for me" (Settings > Switch to Inaya, 7 days). Only those companies are listed or usable.
import { useEffect, useState } from "react";
import SwitchToInayaView from "../../../components/business/SwitchToInayaView";

export default function AdminSwitchoverPage() {
  const [list, setList] = useState(null); const [err, setErr] = useState(""); const [orgId, setOrgId] = useState("");
  useEffect(() => { fetch("/api/admin/switchover", { cache: "no-store" }).then((r) => r.json()).then((d) => (d.error ? setErr(d.error) : setList(d.companies || []))).catch(() => setErr("Could not load.")); }, []);
  return (
    <div className="space-y-6 max-w-4xl text-[#e2e8f0]">
      <div>
        <h1 className="text-xl font-black text-white">Switch to Inaya (assisted)</h1>
        <p className="text-[12px] text-[#94a3b8] mt-1">Companies that have allowed Inaya to move their data in. Ask the customer for their export files, add them below, check, then move. Every step is recorded in the company&apos;s activity log under your name.</p>
      </div>
      {err ? <p className="text-red-300 text-[12px]" role="alert">{err}</p> : null}
      {list && !list.length ? <p className="text-[13px] text-[#94a3b8]">No company has turned on &quot;Let Inaya set this up for me&quot; right now.</p> : null}
      {list?.length ? (
        <label className="block text-[12px] text-[#94a3b8]">Company
          <select aria-label="Company" className="block mt-1 bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[13px]" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            <option value="">Choose…</option>
            {list.map((c) => <option key={c.orgId} value={c.orgId}>{c.name} (allowed by {c.allowedBy} until {new Date(c.until).toLocaleDateString()})</option>)}
          </select>
        </label>
      ) : null}
      {orgId ? <SwitchToInayaView key={orgId} orgId={orgId} admin /> : null}
    </div>
  );
}

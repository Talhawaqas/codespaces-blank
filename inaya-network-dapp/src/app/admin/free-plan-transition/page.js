"use client";

// app/admin/free-plan-transition/page.js -- Free-plan transition (SOW Phases A, B, C, F): the live company report,
// exemptions, and the reminder campaign controls (dry run, preview, approve with the exact count, send in small batches,
// pause). Everything goes through /api/admin/free-plan-transition.

import { useCallback, useEffect, useMemo, useState } from "react";

const input = "bg-black/30 border border-white/10 rounded px-2 py-1.5 text-white text-[12px]";
const btn = "px-3 py-1.5 rounded text-[12px] font-bold disabled:opacity-40";
const primary = `${btn} bg-[#00f2fe] text-black`;
const ghost = `${btn} border border-white/15 text-[#cbd5e1] hover:bg-white/5`;
const danger = `${btn} border border-red-400/40 text-red-300 hover:bg-red-500/10`;
const CAT = { eligible: "text-sky-300", review: "text-amber-300", paid: "text-emerald-300", lapsed: "text-red-300", internal: "text-[#94a3b8]", exempt: "text-violet-300" };
const SEG = { active: "Active", occasional: "Occasional", not_activated: "Not activated", high_touch: "High-touch", needs_review: "Needs review" };

async function api(url, body) {
  const res = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}
const Card = ({ label, value, tone = "text-white" }) => <div className="bg-[#090d16]/80 border border-white/5 rounded-xl p-3"><p className="text-[#94a3b8] text-[11px]">{label}</p><p className={`text-xl font-bold ${tone}`}>{value}</p></div>;

export default function FreePlanTransitionPage() {
  const [rep, setRep] = useState(null); const [err, setErr] = useState(""); const [since, setSince] = useState("");
  const [filter, setFilter] = useState({ category: "eligible", segment: "", q: "" });
  const load = useCallback(async () => { setErr(""); try { setRep(await api(`/api/admin/free-plan-transition${since ? `?since=${since}` : ""}`)); } catch (e) { setErr(e.message); } }, [since]);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => (rep?.rows || []).filter((r) => (!filter.category || r.category === filter.category) && (!filter.segment || r.segment === filter.segment) && (!filter.q || `${r.name} ${r.contactEmail}`.toLowerCase().includes(filter.q.toLowerCase()))), [rep, filter]);

  async function exempt(r) {
    const on = r.category !== "exempt";
    const reason = on ? window.prompt(`Reason for exempting ${r.name} from the transition:`) : "";
    if (on && !reason) return;
    const until = on ? (window.prompt("Extend until which date? (YYYY-MM-DD, Pakistan time). Leave empty for a permanent exemption.") || "").trim() : "";
    try { await api("/api/admin/free-plan-transition", { orgId: r.orgId, exempt: on, reason, until: until || null }); await load(); } catch (e) { setErr(e.message); }
  }

  async function noPay(r) {
    const reason = window.prompt(`Why is ${r.name} not paying? One of: price, not_using_yet, missing_feature, payment_method, needs_more_time, closed_business, other`);
    if (!reason) return;
    const note = window.prompt("Short note (optional):") || "";
    try { await api("/api/admin/free-plan-transition", { action: "non_conversion", orgId: r.orgId, reason: reason.trim(), note }); await load(); } catch (e) { setErr(e.message); }
  }

  const t = rep?.totals;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-white text-2xl font-bold">Free-plan transition</h1>
        <p className="text-[#94a3b8] text-[13px]">Free access ends {rep?.freeAccessEnds || "31 Dec 2026"}. Live from the database every time you load this page{rep ? ` (generated ${rep.generatedAt.replace("T", " ").slice(0, 16)} UTC)` : ""}. Read-only except exemptions and the campaign controls below.</p>
      </div>
      {err && <p className="text-red-300 text-[13px]" role="alert">{err}</p>}
      {t && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          <Card label="Eligible" value={t.eligible} tone={CAT.eligible} /><Card label="Needs review" value={t.review} tone={CAT.review} />
          <Card label="Paid (excluded)" value={t.paid} tone={CAT.paid} /><Card label="Lapsed license" value={t.lapsed} tone={CAT.lapsed} />
          <Card label="Internal / test" value={t.internal} /><Card label="Exempt" value={t.exempt} tone={CAT.exempt} />
          <Card label="Shared contact email" value={t.sharedContactEmail} />
        </div>
      )}
      {t?.funnel && <p className="text-[#cbd5e1] text-[13px]">Conversion since 13 Dec: <b className="text-white">{t.funnel.convertedSinceStart}</b> paid and activated · {t.funnel.convertedAfterNotice} of {t.funnel.noticed} who got a notice · {t.funnel.stillUnpaid} still unpaid. Rate {t.funnel.conversionRate ?? "—"}% (of {t.funnel.conversionRateDenominator}). Package requests {t.funnel.packageSelections} (not conversions) · pending admin action {t.funnel.pendingActivations}. Counts only verified payments with an active package.{Object.keys(t.funnel.nonConversionReasons || {}).length > 0 && ` Reasons for not paying: ${Object.entries(t.funnel.nonConversionReasons).map(([k, v]) => `${k} ${v}`).join(", ")}.`}</p>}
      {t && <p className="text-[#cbd5e1] text-[13px]">Segments: {Object.entries(t.bySegment).map(([k, v]) => `${SEG[k]} ${v}`).join(" · ")}{since ? ` · New since ${since}: ${t.newSinceLastReview}` : ""}</p>}

      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-[11px] text-[#94a3b8]">Category<br /><select className={input} value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}><option value="">All</option>{Object.keys(CAT).map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="text-[11px] text-[#94a3b8]">Segment<br /><select className={input} value={filter.segment} onChange={(e) => setFilter({ ...filter, segment: e.target.value })}><option value="">All</option>{Object.entries(SEG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="text-[11px] text-[#94a3b8]">Search<br /><input className={input} value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder="Company or email" /></label>
        <label className="text-[11px] text-[#94a3b8]">Created after<br /><input type="date" className={input} value={since} onChange={(e) => setSince(e.target.value)} /></label>
        <button className={ghost} onClick={load}>Refresh</button>
        <a className={ghost} href={`/api/admin/free-plan-transition?format=csv${since ? `&since=${since}` : ""}`}>Download CSV</a>
      </div>

      <div className="overflow-x-auto bg-[#090d16]/80 border border-white/5 rounded-xl">
        <table className="w-full text-[12px] text-[#cbd5e1]">
          <thead className="text-[#94a3b8] text-left"><tr>{["Company", "Contact", "Category", "Why", "Segment", "People", "Actions 30/90 d", "Last activity", "Notices", "Package / payment", ""].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
          <tbody>{rows.slice(0, 500).map((r) => (
            <tr key={r.orgId} className="border-t border-white/5">
              <td className="p-2 text-white">{r.name}{r.newSinceLastReview && <span className="ml-1 text-[10px] text-sky-300">new</span>}</td>
              <td className="p-2">{r.contactEmail || "—"}</td>
              <td className={`p-2 font-bold ${CAT[r.category]}`}>{r.category}{r.exemptUntil && r.category === "exempt" ? <span className="block font-normal text-[10px]">until {new Date(r.exemptUntil).toLocaleDateString()}</span> : null}</td>
              <td className="p-2">{r.reasons.join(", ")}</td>
              <td className="p-2">{r.segment ? <span title={r.segmentReason}>{SEG[r.segment]}</span> : "—"}</td>
              <td className="p-2">{r.members}</td><td className="p-2">{r.actions30d} / {r.actions90d}</td>
              <td className="p-2">{r.lastActivityAt ? r.lastActivityAt.slice(0, 10) : "—"}</td>
              <td className="p-2">{["s1", "s2", "s3", "s4"].filter((s) => r.notices?.[s]?.sentAt).join(" ") || (r.notices?.suppressed ? "suppressed" : "—")}</td>
              <td className="p-2">{r.packageRequested ? `${r.packageRequested.planId} requested (${r.packageRequested.currency}, ${r.packageRequested.paymentMethod === "nayapay" ? "NayaPay" : "bank"})` : r.licenseStatus ? `${r.licensePlan || ""} ${r.licenseStatus}` : "—"}{r.paidAt && <span className="block text-emerald-300">paid {r.paidAt.slice(0, 10)}</span>}{r.pendingAdminAction && <span className="block text-amber-300">{r.pendingAdminAction === "confirm_first_payment" ? "confirm first payment" : "activate or decline request"}</span>}{r.nonConversionReason && <span className="block text-[#94a3b8]">not paying: {r.nonConversionReason.reason}</span>}</td>
              <td className="p-2 space-x-1 whitespace-nowrap">{["eligible", "review", "exempt"].includes(r.category) && <button className={ghost} onClick={() => exempt(r)}>{r.category === "exempt" ? "Clear exemption" : "Exempt"}</button>}{["eligible", "review"].includes(r.category) && <button className={ghost} onClick={() => noPay(r)}>Reason</button>}</td>
            </tr>
          ))}</tbody>
        </table>
        {rows.length > 500 && <p className="p-2 text-[#94a3b8] text-[12px]">Showing 500 of {rows.length}. Download the CSV for all.</p>}
      </div>
      <Campaign onChange={load} />
    </div>
  );
}

function Campaign({ onChange }) {
  const [stage, setStage] = useState("s1"); const [d, setD] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const [typed, setTyped] = useState(""); const [variant, setVariant] = useState("active"); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { setErr(""); setD(null); try { setD(await api(`/api/admin/free-plan-transition/campaign?stage=${stage}`)); } catch (e) { setErr(e.message); } }, [stage]);
  useEffect(() => { load(); }, [load]);
  async function act(body) { setBusy(true); setErr(""); setMsg(""); try { const r = await api("/api/admin/free-plan-transition/campaign", { stage, ...body }); setMsg(body.action === "send" ? `Sent ${r.sent}, failed ${r.failed}, skipped ${r.skipped}.` : "Done."); await load(); onChange?.(); } catch (e) { setErr(e.message); } finally { setBusy(false); } }
  const approved = d?.campaign?.status === "approved" && d?.campaign?.approval?.stage === stage && new Date(d.campaign.approval.until) > new Date();
  const p = d?.previews?.[variant];
  return (
    <section className="bg-[#090d16]/80 border border-white/5 rounded-xl p-4 space-y-3">
      <h2 className="text-white text-lg font-bold">Reminder campaign</h2>
      <p className="text-[#94a3b8] text-[12px]">Paused by default. To send a stage: check the dry run and previews, type the exact recipient count to approve it (valid 24 hours, this stage only), then send in batches of up to 25. Eligibility is checked again for every company at send time. Pause stops sending at once.</p>
      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-[11px] text-[#94a3b8]">Stage<br /><select className={input} value={stage} onChange={(e) => setStage(e.target.value)}>{Object.entries(d?.stages || { s1: { label: "Main reminder" } }).map(([k, v]) => <option key={k} value={k}>{k.toUpperCase()}: {v.label}{v.suggested ? ` (${v.suggested})` : ""}</option>)}</select></label>
        <button className={ghost} onClick={load}>Run dry run again</button>
        <span className={`text-[12px] font-bold ${approved ? "text-emerald-300" : "text-amber-300"}`}>● {approved ? `Approved for ${d.campaign.approval.count} until ${d.campaign.approval.until.slice(0, 16).replace("T", " ")} UTC` : d?.campaign?.status === "paused" ? "Paused" : "Not approved for this stage"}</span>
      </div>
      {err && <p className="text-red-300 text-[13px]" role="alert">{err}</p>}
      {msg && <p className="text-emerald-300 text-[13px]">{msg}</p>}
      {!d?.policySet && d && <p className="text-amber-300 text-[13px]">The after-31-December policy is not set yet, so the emails show a placeholder and nothing can be approved or sent.</p>}
      {d && (
        <>
          <p className="text-[#cbd5e1] text-[13px]"><b className="text-white">{d.count}</b> companies would receive this stage now. By segment: {Object.entries(d.bySegment).map(([k, v]) => `${SEG[k] || k} ${v}`).join(" · ") || "none"}. Excluded: not eligible {d.excluded.notEligible}, needs review {d.excluded.review}, already sent {d.excluded.alreadySent}, suppressed {d.excluded.suppressed}, same email as another company {d.excluded.sameEmail}.</p>
          <details><summary className="text-[#94a3b8] text-[12px] cursor-pointer">Sample recipients ({d.sample.length})</summary><ul className="text-[12px] text-[#cbd5e1] mt-1">{d.sample.map((r) => <li key={r.orgId}>{r.name} · {r.email} · {SEG[r.segment]}</li>)}</ul></details>
          <div className="flex gap-2 flex-wrap">{["active", "occasional", "not_activated", "high_touch"].map((v) => <button key={v} className={variant === v ? primary : ghost} onClick={() => setVariant(v)}>{SEG[v]}</button>)}</div>
          {p && <div className="bg-black/30 rounded p-3"><p className="text-white text-[13px] font-bold">{p.subject}</p><pre className="whitespace-pre-wrap text-[12px] text-[#cbd5e1] mt-2 font-sans">{p.text}</pre></div>}
          <div className="flex flex-wrap gap-2 items-end">
            <label className="text-[11px] text-[#94a3b8]">Type the recipient count to approve<br /><input className={input} value={typed} onChange={(e) => setTyped(e.target.value)} inputMode="numeric" aria-label="Recipient count" /></label>
            <button className={primary} disabled={busy || !d.policySet || String(d.count) !== typed.trim() || d.count === 0} onClick={() => act({ action: "approve", expectedCount: Number(typed) })}>Approve {stage.toUpperCase()}</button>
            <button className={primary} disabled={busy || !approved} onClick={() => act({ action: "send", limit: 25 })}>Send next batch (25)</button>
            {d.campaign.status === "paused" ? <button className={ghost} disabled={busy} onClick={() => act({ action: "resume" })}>Resume</button> : <button className={danger} disabled={busy} onClick={() => act({ action: "pause" })}>Pause campaign</button>}
          </div>
          {!approved && d.policySet && (d.count === 0
            ? <p className="text-amber-300 text-[12px]">Nobody is due this stage right now, so there is nothing to approve.</p>
            : String(d.count) !== typed.trim() && <p className="text-[#94a3b8] text-[12px]">To turn on Approve, type <b className="text-white">{d.count}</b> in the box above (the exact number of companies).</p>)}
        </>
      )}
    </section>
  );
}

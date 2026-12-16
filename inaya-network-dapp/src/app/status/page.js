// app/status/page.js -- public service status (Launch Readiness 4.3). Server-rendered from lib/publicStatus.js.
// Shows each area's state and the incident / maintenance notes the founder wrote. No internal details.
import { getPublicStatus } from "../../lib/publicStatus.js";
import { getUptimeSummary } from "../../lib/uptime.js";

export const dynamic = "force-dynamic";
export const metadata = { title: "Service status | Inaya Network", description: "Current status of Inaya Business OS services, incidents and planned maintenance." };

const LABEL = { operational: "Working normally", degraded: "Slower or partly unavailable", outage: "Not available" };
const DOT = { operational: "bg-emerald-400", degraded: "bg-amber-400", outage: "bg-red-500" };
const BANNER = {
  operational: ["All services are working normally.", "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"],
  degraded: ["Some services are slower or partly unavailable.", "border-amber-400/30 bg-amber-500/10 text-amber-200"],
  outage: ["Some services are not available right now.", "border-red-400/30 bg-red-500/10 text-red-200"],
};
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC" : "");

export default async function StatusPage() {
  let s;
  try { s = await getPublicStatus(); } catch { s = null; }
  const up = await getUptimeSummary().catch(() => null);
  const overall = s?.overall || "degraded";
  const [bannerText, bannerTone] = s ? BANNER[overall] : ["We can't check service status right now. Please try again in a few minutes.", BANNER.degraded[1]];
  const labelFor = Object.fromEntries((s?.areas || []).map((a) => [a.key, a.label]));
  const open = (s?.notes || []).filter((n) => !n.resolvedAt);
  const past = (s?.notes || []).filter((n) => n.resolvedAt);
  const Note = ({ n }) => (
    <li className="border border-white/10 rounded-lg p-4 bg-white/[0.02]">
      <p className="text-[11px] uppercase tracking-wider font-bold text-[#94a3b8]">{n.kind === "maintenance" ? "Planned maintenance" : "Incident"}{n.resolvedAt ? " · Resolved" : " · Ongoing"}</p>
      <p className="font-bold text-white mt-1">{n.title}</p>
      {n.body ? <p className="text-sm text-[#cbd5e1] mt-1 whitespace-pre-line">{n.body}</p> : null}
      {n.areas?.length ? <p className="text-[12px] text-[#94a3b8] mt-2">Affects: {n.areas.map((k) => labelFor[k] || k).join(", ")}</p> : null}
      <p className="text-[12px] text-[#64748b] mt-1">Started {when(n.startedAt)}{n.resolvedAt ? ` · Resolved ${when(n.resolvedAt)}` : ` · Last update ${when(n.updatedAt)}`}</p>
    </li>
  );
  return (
    <div className="min-h-screen bg-[#060913] text-[#e2e8f0] font-sans w-full">
      <div className="max-w-3xl mx-auto px-5 py-14">
        <p className="text-[12px] font-mono font-bold text-[#00f2fe] uppercase tracking-widest mb-2">Inaya Network</p>
        <h1 className="text-3xl font-black tracking-tight mb-4">Service status</h1>
        <div className={`border rounded-xl px-4 py-3 font-bold ${bannerTone}`} role="status">{bannerText}</div>
        {s ? (
          <ul className="mt-6 divide-y divide-white/5 border border-white/10 rounded-xl">
            {s.areas.map((a) => (
              <li key={a.key} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-sm">{a.label}</span>
                <span className="flex items-center gap-2 text-sm text-[#cbd5e1] shrink-0"><span className={`inline-block w-2.5 h-2.5 rounded-full ${DOT[a.state]}`} aria-hidden="true" />{LABEL[a.state]}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <h2 className="text-lg font-bold mt-10 mb-3">Uptime</h2>
        {up?.since ? (
          <div className="border border-white/10 rounded-xl p-4">
            <div className="flex flex-wrap gap-6">
              <p><span className="block text-2xl font-black text-white">{up.last30 != null ? `${up.last30.toFixed(2)}%` : "–"}</span><span className="text-[12px] text-[#94a3b8]">last 30 days</span></p>
              <p><span className="block text-2xl font-black text-white">{up.last90 != null ? `${up.last90.toFixed(2)}%` : "–"}</span><span className="text-[12px] text-[#94a3b8]">last 90 days</span></p>
              <p><span className="block text-2xl font-black text-white">{up.target}%</span><span className="text-[12px] text-[#94a3b8]">our monthly target</span></p>
            </div>
            <div className="flex gap-[2px] mt-4 h-8 items-end" aria-label="Uptime per day, oldest first">
              {up.days.map((d) => <span key={d.day} title={`${d.day}: ${d.percent != null ? d.percent.toFixed(2) + "%" : "no data"}`} className={`flex-1 h-full rounded-sm ${d.percent == null ? "bg-white/10" : d.percent >= up.target ? "bg-emerald-400" : d.percent >= 99 ? "bg-amber-400" : "bg-red-500"}`} />)}
            </div>
            <p className="text-[12px] text-[#64748b] mt-3">Measured every minute since {when(up.since)}: the database must answer and the public site must load. A failed check counts as down, and so do two or more missed checks in a row. Times are UTC days.</p>
          </div>
        ) : <p className="text-sm text-[#94a3b8]">Minute-by-minute uptime measurement is starting. Figures appear here after the first day.</p>}
        <h2 className="text-lg font-bold mt-10 mb-3">Current incidents and maintenance</h2>
        {open.length ? <ul className="space-y-3">{open.map((n) => <Note key={n.id} n={n} />)}</ul> : <p className="text-sm text-[#94a3b8]">Nothing to report.</p>}
        <h2 className="text-lg font-bold mt-10 mb-3">Recent history</h2>
        {past.length ? <ul className="space-y-3">{past.map((n) => <Note key={n.id} n={n} />)}</ul> : <p className="text-sm text-[#94a3b8]">No incidents have been posted yet.</p>}
        <p className="text-[12px] text-[#64748b] mt-10">Checked {when(s?.checkedAt || new Date().toISOString())}. Business OS and POS sync are marked slower automatically if our database stops answering. Other areas are updated by our team. Need help? Visit <a className="underline" href="/support">Help &amp; Support</a>.</p>
      </div>
    </div>
  );
}

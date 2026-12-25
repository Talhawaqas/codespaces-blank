"use client";

// Where is my parcel? Shows the state, the expected day and every step. No names or street addresses.

import { Card, Shell, Tag, Waiting, day, ghost, moment, usePage } from "./ui.js";

const WORDS = { DRAFT: "Being prepared", BOOKED: "Booked", PICKED_UP: "Picked up", IN_TRANSIT: "On the way", CUSTOMS: "At customs", OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered", DELAYED: "Delayed", RETURNED: "Returned", CANCELLED: "Cancelled" };
const word = (s) => WORDS[s] || String(s || "").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
export default function TrackPage({ token }) {
  const { data: d, error, load } = usePage("track", token); if (!d) return <Waiting error={error} retry={load} />; const link = /^https:\/\//.test(d.carrierPage || "") ? d.carrierPage : null;
  return (
    <Shell company={d.company} title="Your delivery" sub={`Shipment ${d.number}${d.to ? ` to ${d.to}` : ""}`}>
      <Card title={word(d.status)} side={<Tag tone={d.status === "DELIVERED" ? "good" : ["DELAYED", "RETURNED", "CANCELLED"].includes(d.status) ? "bad" : "warn"}>{d.status === "DELIVERED" ? "Done" : d.eta ? `Expected ${day(d.eta)}` : "No date yet"}</Tag>}>
        {d.trackingNumber && <p className="text-sm">Tracking number <b>{d.trackingNumber}</b></p>}{link && <a className={`${ghost} inline-block`} href={link} target="_blank" rel="noopener noreferrer nofollow">Open the delivery company&apos;s page</a>}
        <ol className="space-y-3">{[...d.events].sort((a, b) => String(b.at).localeCompare(String(a.at))).map((e, i) => <li key={i} className="flex gap-3 text-sm"><span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 rounded-full shrink-0 ${i ? "bg-slate-300" : "bg-teal-700"}`} /><span><b className="block">{word(e.status)}</b><span className="text-slate-600">{moment(e.at)}{e.place ? `, ${e.place}` : ""}</span></span></li>)}</ol>
        {!d.events.length && <p className="text-sm text-slate-600">No steps yet. Look again later.</p>}
      </Card><button className={ghost} onClick={load}>Refresh</button>
    </Shell>);
}

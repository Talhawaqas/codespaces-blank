// src/components/business/InayaCodeLevel.js -- says what belongs to Inaya Code Team or DevOps (lib/code/private/levels.js).
// The server decides; this only keeps people from filling in a form that would be refused.
// A company adds a level in Billing > Add-ons. A dApp space orders it here, like its storage.
import { createContext, useContext, useState } from "react";
import { btn, field, ghost, muted, panel } from "./inayaCodeStyles";
import { longDay, OrderBox, usd } from "./InayaCodeStorage";
import { DEVELOPERS, needsText, reaches } from "../../lib/code/private/levels.js";
import { packPrice } from "../../lib/code/private/plans.js";

export const Space = createContext(false);
export const mayStart = (status, need) => reaches(status?.level || "included", need);
export function Needs({ need, manager }) { const space = useContext(Space); return <p className="text-sm rounded-lg border border-[var(--inaya-overlay-10)] p-3">{needsText(need, manager, space)}</p>; }

const TEAM = "control over who opens which project, protected branches, reviews and issues"; const DEVOPS = "builds and tests on your own Linux machines, deployments with approval, secrets and scanning";
const NOW = { included: "private storage, history, signed saves and going back to earlier versions.", team: "You have Inaya Code Team: also project access, protected branches, reviews and issues.", devops: "You have Inaya Code DevOps: also project access, reviews, issues, builds, deployments, secrets and scanning" };
export default function InayaCodeLevel({ status, call, run, busy, load }) {
  if (!status.canManage || !status.reviews) return null; const { level, space } = status;
  return (
    <section className={panel} id="inaya-code-level"><h2 className="font-semibold">Your package</h2>
      <p className="text-sm">{level === "team" ? NOW.team : level === "devops" ? `${NOW.devops}${space ? "." : " and ERX alerts."}` : `${space ? "Included for free" : "Included in your package"}: ${NOW.included}`}</p>
      {level === "included" && <p className="text-sm"><b>Inaya Code Team</b> adds {TEAM}.</p>}
      {level !== "devops" && status.runners && <p className="text-sm"><b>Inaya Code DevOps</b> adds {level === "included" ? "all of that, plus " : ""}{DEVOPS}{space ? "" : ", and ERX alerts"}.</p>}
      {space ? status.packs && <Packs {...{ status, call, run, busy, load }} /> : level !== "devops" && <p className={muted}>The owner or an admin can add these in Billing &gt; Add-ons.</p>}
    </section>
  );
}

function Packs({ status, call, run, busy, load }) {
  const { pack, packs, packOrder, maxExtra } = status; const [open, setOpen] = useState(false); const [id, setId] = useState(pack?.id || packs[0].id); const [devs, setDevs] = useState(pack?.devs || 0); const [interval, setInterval] = useState("month");
  const p = packs.find((x) => x.id === id) || packs[0]; const price = packPrice(p, devs, interval); const other = pack?.active && (pack.id !== p.id || pack.devs !== devs);
  return (
    <>
      {pack && <p className="text-sm">{pack.active ? `${pack.name}. Paid until ${longDay(pack.paidUntil)}.` : `Your package (${pack.name}) ended on ${longDay(pack.paidUntil)}. Nothing was deleted: you can still read everything, finish what is open and save your code.`}</p>}
      {packOrder ? <OrderBox order={packOrder} name={packOrder.name} what="package" call={call} run={run} load={load} />
        : !open ? <button type="button" className={ghost} onClick={() => setOpen(true)}>{pack?.active ? "Extend or change" : packs.length > 1 ? "Get Team or DevOps" : "Get Team"}</button> : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 items-center">
              <select className={field} aria-label="Package" value={p.id} onChange={(e) => setId(e.target.value)}>{packs.map((x) => <option key={x.id} value={x.id}>{x.name}: {usd(x.USD)} a month</option>)}</select>
              <select className={field} aria-label="Number of developers" value={devs} onChange={(e) => setDevs(Number(e.target.value))}>{Array.from({ length: maxExtra + 1 }, (_, i) => <option key={i} value={i}>Up to {DEVELOPERS + i} developers{i ? ` (+${usd(i * p.dev)} a month)` : ""}</option>)}</select>
              <select className={field} aria-label="Pay for" value={interval} onChange={(e) => setInterval(e.target.value)}><option value="month">1 month</option><option value="year">1 year (2 months free)</option></select>
            </div>
            <p className="text-sm"><b>To pay: {usd(price.amount)}</b> for {interval === "year" ? "1 year" : "1 month"}. We never charge automatically.</p>
            {other && <p className={muted}>A change starts on the day we confirm your payment. What is left of your current package is added as extra days, by its price.</p>}
            <button type="button" className={btn} disabled={busy} onClick={() => run(async () => { await call("pack.order", { pack: p.id, devs, interval }); setOpen(false); await load(); })}>Order {p.name}</button>
          </div>)}
    </>
  );
}

"use client";

// src/components/business/crm/DealFields.js -- the sales fields of a deal: expected close date, chance, owner, area and campaign.
import { useEffect, useState } from "react";
import { f, L, Msg, useAction, pb } from "../suite/ui";
import { salesApi } from "./SalesForecast";

export function DealFields({ orgId, departmentId, v, set, stageChance, click }) {
  const [o, setO] = useState(null); const [err, setErr] = useState("");
  useEffect(() => { if (!departmentId) { setO(null); return undefined; } let on = true; salesApi(orgId, `options?departmentId=${departmentId}`).then((d) => { if (on) setO(d); }).catch((e) => { if (on) setErr(e.message); }); return () => { on = false; }; }, [orgId, departmentId]);
  const keep = (list, id, k = "id") => (id && !list.some((x) => x[k] === id) ? [{ [k]: id, name: k === "email" ? id : "Archived" }, ...list] : list); const pick = (t, k, list, none, key = "id", h) => <L t={t} h={h}><select className={f} value={v[k] || ""} disabled={!o} onChange={(e) => set({ ...v, [k]: e.target.value || null })}>{none && <option value="">{none}</option>}{keep(list, v[k], key).map((x) => <option key={x[key]} value={x[key]}>{x.name}</option>)}</select></L>;
  return <div className="grid gap-2 sm:grid-cols-2">
    <L t="Expected close date"><input type="date" className={f} value={v.expectedClose || ""} onChange={(e) => set({ ...v, expectedClose: e.target.value || null })} /></L>
    <L t="Chance (%)" h={`Empty: ${stageChance}% because of the stage.`}><input type="number" min="0" max="100" step="1" className={f} value={v.chance ?? ""} onChange={(e) => set({ ...v, chance: e.target.value === "" ? null : Number(e.target.value) })} /></L>
    {pick("Owner", "ownerEmail", o?.people || [], v.ownerEmail ? null : "Me", "email")}{pick("Sales area", "areaId", o?.areas || [], "No area")}{pick("Campaign", "campaignId", o?.campaigns || [], "No campaign", "id", click && v.campaignId === click.campaignId ? "This customer clicked this email recently." : null)}<Msg err={err} />
  </div>;
}
/** The same fields on an existing deal, with title and value. */
export function DealEdit({ orgId, deal, onSaved }) {
  const from = (d) => ({ title: d.title, value: d.value ?? "", expectedClose: d.expectedClose, chance: d.chance, ownerEmail: d.ownerEmail, areaId: d.areaId, campaignId: d.campaignId }); const [v, setV] = useState(from(deal)); const a = useAction(); useEffect(() => { setV(from(deal)); }, [deal]);
  const save = () => a.run(async () => {
    const was = from(deal); const changed = Object.fromEntries(Object.entries({ ...v, value: v.value === "" ? null : Number(v.value) }).filter(([k, x]) => (x ?? null) !== ((was[k] === "" ? null : was[k]) ?? null))); if (!Object.keys(changed).length) return;
    const r = await fetch(`/api/orgs/crm/deals/${deal.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...changed }) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "The deal couldn't be saved."); onSaved(d);
  }, "Saved.");
  return <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save(); }}><div className="grid gap-2 sm:grid-cols-2"><L t="Title" req><input className={f} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></L><L t="Value (USD)"><input type="number" min="0" step="any" className={f} value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} /></L></div>
    <DealFields orgId={orgId} departmentId={deal.departmentId} v={v} set={setV} stageChance={deal.stageChance ?? 0} /><button className={pb} disabled={a.busy}>Save changes</button><Msg ok={a.ok} err={a.err} /></form>;
}

"use client";

// src/components/business/suite/SuiteView.js -- the frame of the eleven ERP screens (SOW: docs/erp-completion/SOW.md): tabs on top,
// a list or a panel below, and the detail page of a record. All data comes from /api/orgs/erp/<area>/….
import { useEffect, useMemo, useRef, useState } from "react";
import { TYPES } from "../../../lib/erp/defs.js";
import { useErpSection, useErpTabsHidden, useNavRecord } from "../erp/ErpNavContext";
import { Suite, mkApi, useLoad, Msg, card, gb, mu, go } from "./ui";
import { SCREENS, HOME_OF } from "./screens";
import { RecordList, RecordDetail } from "./Records";

const NONE = { view: false, edit: false, approve: false, self: false };
export default function SuiteView({ orgId, view }) {
  const S = SCREENS[view]; const api = useMemo(() => mkApi(orgId, S.area), [orgId, S.area]); const { d: me, err } = useLoad(() => api.get("me"), [api]); const levels = me?.levels || NONE;
  const may = (t) => (t.level ? !!levels[t.level] : levels.view || t.self || !!TYPES[t.type]?.self); const tabs = S.tabs.filter((t) => !me || may(t)); const pairs = useMemo(() => tabs.map((t) => [t.key, t.label]), [tabs.map((t) => t.key).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useErpSection(S.tabs[0].key, pairs); const hidden = useErpTabsHidden(); const [rec, setRec] = useState(null); const shop = typeof window === "undefined" ? null : new URLSearchParams(window.location.search); const [shopMsg] = useState(() => (view === "sourcing" && shop ? (shop.get("shopError") ? { err: shop.get("shopError") } : shop.get("shop") === "back" ? { ok: "The basket from the supplier's shop is here. Check it and make the purchase order." } : null) : null));
  useEffect(() => { if (me && ["projects", "make", "assets"].includes(S.area)) import("../../../lib/erp/workOffline.js").then((W) => W.prepareWork(orgId)).catch(() => {}); }, [me, orgId, S.area]); // hours, jobs, readings: ready without internet
  const wanted = useNavRecord(); const seen = useRef(null);
  const openRec = (type, id) => { const h = HOME_OF[type]; if (h && h[0] !== view) return go(h[0], id); if (h && h[1] !== tab) setTab(h[1]); setRec({ type, id }); return undefined; };
  // A link to one record (a notification, the search): find out which kind it is.
  useEffect(() => { if (!me || !wanted || seen.current === wanted || !/^[0-9a-f]{24}$/.test(wanted)) return undefined; seen.current = wanted; let on = true; (async () => { for (const t of tabs.filter((x) => x.type)) { try { await api.get(`records/${t.type}/${wanted}`); if (on) openRec(t.type, wanted); return; } catch { /* not this kind */ } } })(); return () => { on = false; }; }, [me, wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (shopMsg?.ok) setTab("baskets"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const t = tabs.find((x) => x.key === tab) || tabs[0]; const ctx = useMemo(() => ({ api, levels, orgId }), [api, levels, orgId]); const pick = (k) => { setRec(null); setTab(k); };
  if (err && !me) return <div className={card}><Msg err={err} /></div>; if (!me) return <p className={`text-sm ${mu}`}>Loading…</p>;
  if (!tabs.length) return <div className={card}><p className="text-sm">Your role doesn't include this screen. Ask an owner or admin.</p></div>;
  const showRec = rec && t?.type === rec.type; const Panel = t?.panel;
  return <Suite.Provider value={ctx}><div className="space-y-4" data-suite={view}>
    {!hidden && <div role="tablist" data-erp-tabs className="flex gap-1.5 overflow-x-auto pb-1">{tabs.map((x) => <button key={x.key} role="tab" aria-selected={x.key === t.key} onClick={() => pick(x.key)} className={x.key === t.key ? `${gb} whitespace-nowrap !border-[var(--inaya-accent)] !text-[var(--inaya-accent)]` : `${gb} whitespace-nowrap`}>{x.label}</button>)}</div>}
    {shopMsg && <Msg ok={shopMsg.ok} err={shopMsg.err} />}
    {showRec ? <RecordDetail key={rec.id} type={rec.type} id={rec.id} close={() => setRec(null)} open={openRec} first={rec.warning} /> : Panel ? <Panel key={t.key} open={openRec} tab={pick} /> : <RecordList key={t.type} type={t.type} section={t.key} intro={t.intro} make={t.make !== false} open={(type, id, warning) => { openRec(type, id); if (warning) setRec({ type, id, warning }); }} />}
  </div></Suite.Provider>;
}

"use client";

// Entries this device keeps because there was no internet (ERP SOW item 69): sends them by itself as soon as it can, and says so.
// If the server refuses one, it stays here with the reason until the person tries again or deletes it.

import { useCallback, useEffect, useRef, useState } from "react";

const btn = "rounded-lg border border-[var(--inaya-border)] px-3 min-h-[36px] text-xs font-semibold disabled:opacity-50";
export const WHAT = { ptime: "Hours", start: "Job started", pause: "Job stopped", report: "Pieces reported", finish: "Job finished", reading: "Reading", inspect: "Inspection", fuel: "Fuel" };
/** `ready` = the library itself, for a page that must work without internet (a file loaded later could not be fetched then). */
export function useWork(orgId, ready = null) {
  const [w, setW] = useState([]); const [bad, setBad] = useState([]); const [state, setState] = useState("done"); const [sent, setSent] = useState(0); const lib = useRef(null); const busy = useRef(false);
  const read = useCallback(async () => { if (!orgId || !lib.current) return; setW(await lib.current.waiting(orgId)); setBad(await lib.current.refused(orgId)); }, [orgId]);
  const send = useCallback(async () => { if (busy.current || !lib.current || !orgId) return; busy.current = true; try { const r = await lib.current.sendWork(orgId); setState(r.state); if (r.sent) setSent((n) => n + r.sent); } catch { /* storage blocked */ } finally { busy.current = false; await read().catch(() => {}); } }, [orgId, read]);
  useEffect(() => {
    if (!orgId || typeof window === "undefined" || !window.indexedDB) return undefined; let off = () => {}; let live = true;
    (ready ? Promise.resolve(ready) : import("../../lib/erp/workOffline.js")).then((L) => { if (!live) return; lib.current = L; const change = () => { read().catch(() => {}); }; const online = () => send(); window.addEventListener(L.EVENT, change); window.addEventListener("online", online); const t = setInterval(() => { if (navigator.onLine !== false) send(); }, 30000); off = () => { window.removeEventListener(L.EVENT, change); window.removeEventListener("online", online); clearInterval(t); }; if (L.worker()) read().then(send).catch(() => {}); }).catch(() => {});
    return () => { live = false; off(); };
  }, [orgId, read, send, ready]);
  return { waiting: w, refused: bad, state, sent, send, retry: async (id) => { await lib.current.retryWork(orgId, id); await send(); }, drop: (id) => lib.current.dropWork(orgId, id) };
}
export function WorkList({ k, all = false }) {
  if (!k.waiting.length && !k.refused.length) return all ? <p className="text-sm">Nothing waits on this device.{k.sent > 0 && ` ${k.sent} sent.`}</p> : null; const who = k.waiting.find((x) => x)?.email; const name = (x) => `${WHAT[x.label] || x.label}${x.values?.hours ? `, ${x.values.hours} hours` : ""}${x.values?.good !== undefined ? `, ${x.values.good} good` : ""}`;
  return <div role="status" data-testid="work-waiting" className="mb-4 rounded-lg border border-amber-500/50 bg-amber-500/10 text-[var(--inaya-text-primary)] text-sm px-3 py-2 space-y-2">
    {k.waiting.length > 0 && <div className="flex flex-wrap items-center gap-2"><span>{k.waiting.length === 1 ? "1 entry waits" : `${k.waiting.length} entries wait`} on this device. {k.state === "other" ? `Sign in as ${who} to send ${k.waiting.length === 1 ? "it" : "them"}.` : k.state === "signin" ? "Sign in to send." : k.waiting.length === 1 ? "It is sent by itself when you're online." : "They are sent by themselves when you're online."}</span><button type="button" className={btn} onClick={k.send}>Send now</button></div>}
    {all && k.waiting.map((x) => <p key={x.opId} className="text-xs">{name(x)} · {new Date(x.at).toLocaleString()}</p>)}
    {k.refused.map((x) => <div key={x.opId} className="flex flex-wrap items-center gap-2 border-t border-amber-500/40 pt-2"><span className="text-xs">{name(x)} ({new Date(x.at).toLocaleString()}) wasn&apos;t accepted: {x.error}</span><button type="button" className={btn} onClick={() => k.retry(x.opId)}>Try again</button><button type="button" className={btn} onClick={() => { if (window.confirm("Delete this entry? It won't be saved.")) k.drop(x.opId); }}>Delete</button></div>)}
  </div>;
}
export default function WorkWaiting({ orgId }) { const k = useWork(orgId); return <WorkList k={k} />; }

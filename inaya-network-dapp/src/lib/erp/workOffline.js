// src/lib/erp/workOffline.js -- ERP completion SOW item 69 (browser only): work that people enter without internet waits on their device,
// encrypted (the same store as the offline till), and is sent in order when the connection is back.
//
// Every entry has its own number (opId). The server answers a number it has already seen with the first result, so sending twice never
// saves twice. An entry belongs to the person who wrote it: it is never sent under somebody else's sign-in. If the server refuses an
// entry, it stays on the device with the reason, until the person tries again or deletes it.
import { deviceStore as DS, offlineSupported } from "../commerce/offlineStore.js";

export { offlineSupported };
const ID = "[0-9a-f]{24}";
const RULES = [["projects", /^records\/ptime$/], ["make", new RegExp(`^records/mjob/${ID}/(start|pause|report|finish)$`)], ["assets", new RegExp(`^records/equipment/${ID}/(reading|inspect)$`)], ["assets", new RegExp(`^records/vehicle/${ID}/fuel$`)]];
/** Only plain field work can wait. Money, approvals and stock always need the server. */
export const canWait = (area, path) => RULES.some(([a, re]) => a === area && re.test(path));
const WHO = "inaya_work_offline"; export const EVENT = "inaya-work-offline";
export function worker() { try { const v = JSON.parse(localStorage.getItem(WHO) || "null"); return v?.orgId && v?.email ? v : null; } catch { return null; } }
const ping = () => { try { window.dispatchEvent(new Event(EVENT)); } catch { /* not in a window */ } };
const packAt = (o, e) => `wpack:${o}:${e}`; const waitAt = (o) => `wq:${o}:`; const badAt = (o) => `wbad:${o}:`;
const all = async (prefix) => { const out = []; for (const k of await DS.keys(prefix)) { const v = await DS.get(k); if (v) out.push(v); } return out.sort((a, b) => a.seq - b.seq); };

export async function queueWork({ orgId, email, area, path, values, opId, label = "" }) {
  if (!canWait(area, path)) throw new Error("This needs a connection."); if (!offlineSupported()) throw new Error("No connection, and this browser can't keep entries. Please try again later."); const who = email || worker()?.email; if (!who) throw new Error("No connection. Please try again.");
  const at = new Date().toISOString(); const old = await DS.get(`${waitAt(orgId)}${opId}`); await DS.put(`${waitAt(orgId)}${opId}`, { orgId, email: who, area, path, values, opId, label: String(label).slice(0, 120), at: old?.at || at, seq: old?.seq || Date.now() }); ping(); return { queued: true };
}
export const waiting = (orgId) => all(waitAt(orgId)); export const refused = (orgId) => all(badAt(orgId));
export async function dropWork(orgId, opId) { await DS.del(`${waitAt(orgId)}${opId}`); await DS.del(`${badAt(orgId)}${opId}`); ping(); }
export async function retryWork(orgId, opId) { const x = await DS.get(`${badAt(orgId)}${opId}`); if (!x) return; const { error, ...rest } = x; void error; await DS.put(`${waitAt(orgId)}${opId}`, rest); await DS.del(`${badAt(orgId)}${opId}`); ping(); }

const ask = async (url, body) => { const r = await fetch(url, body ? { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "include", cache: "no-store" }); const d = await r.json().catch(() => ({})); return { status: r.status, ok: r.ok, d }; };
/** Sends what waits, oldest first. Answers { sent, refused, left, state: "done" | "offline" | "signin" | "other" | "later" }. */
export async function sendWork(orgId) {
  if (!offlineSupported()) return { sent: 0, refused: 0, left: 0, state: "done" };
  return DS.lock(`inaya-work-${orgId}`, async () => {
    const list = await waiting(orgId); const out = { sent: 0, refused: 0, left: list.length, state: "done" }; if (!list.length) return out;
    let me; try { me = await ask(`/api/orgs/erp/projects/me?orgId=${encodeURIComponent(orgId)}`); } catch { return { ...out, state: "offline" }; }
    if (me.status === 401 || me.status === 403) return { ...out, state: "signin" }; if (!me.ok) return { ...out, state: "later" }; const mine = list.filter((x) => x.email === me.d.email); if (mine.length < list.length) out.state = "other";
    for (const x of mine) {
      let r; try { r = await ask(`/api/orgs/erp/${x.area}/${x.path}`, { orgId, values: x.values, opId: x.opId, at: x.at }); } catch { out.state = "offline"; break; }
      if (r.ok) { await DS.del(`${waitAt(orgId)}${x.opId}`); out.sent += 1; out.left -= 1; continue; } if (r.status === 401) { out.state = "signin"; break; } if (r.status >= 500 || [408, 423, 429].includes(r.status) || r.d.code === "BUSY") { out.state = "later"; break; }
      await DS.put(`${badAt(orgId)}${x.opId}`, { ...x, error: String(r.d.error || "It wasn't accepted.").slice(0, 300) }); await DS.del(`${waitAt(orgId)}${x.opId}`); out.refused += 1; out.left -= 1;
    }
    if (out.sent || out.refused) ping(); return out;
  });
}

/** Keeps the short lists and the offline page on this device. Called while online, at most every 30 minutes. */
export async function prepareWork(orgId, { force = false } = {}) {
  if (!offlineSupported()) return null; const w = worker(); const old = w && w.orgId === orgId ? await DS.get(packAt(orgId, w.email)) : null; if (!force && old && Date.now() - Date.parse(old.savedAt) < 30 * 60000) return old;
  const r = await ask(`/api/orgs/erp/offline/pack?orgId=${encodeURIComponent(orgId)}`); if (!r.ok || !r.d.email) return old; const pack = r.d; if (!["projects", "jobs", "equipment", "vehicles"].some((k) => pack[k]?.length)) return null;
  await DS.put(packAt(orgId, pack.email), pack); try { localStorage.setItem(WHO, JSON.stringify({ orgId, email: pack.email })); } catch { /* storage blocked */ }
  try { const reg = await navigator.serviceWorker?.register("/pos-offline-sw.js?page=work", { scope: "/business/work-offline" }); (reg?.active || reg?.waiting || reg?.installing)?.postMessage?.("warm"); } catch { /* the lists still help while the page is open */ } return pack;
}
export async function loadWork() { const w = worker(); if (!w || !offlineSupported()) return null; const pack = await DS.get(packAt(w.orgId, w.email)); return pack ? { ...w, pack, old: Date.now() - Date.parse(pack.savedAt) > pack.days * 86400000 } : null; }
/** After an entry the list on the device follows, so the next button fits ("Start" becomes "Finished"). */
export async function changeJob(orgId, email, id, fn) { const k = packAt(orgId, email); const p = await DS.get(k); if (!p) return; p.jobs = p.jobs.map((j) => (j.id === id ? fn(j) : j)); await DS.put(k, p); }

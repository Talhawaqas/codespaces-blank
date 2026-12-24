// src/lib/code/private/device.js -- how a browser keeps a member's Inaya Code keys between visits.
// They sit in IndexedDB, encrypted with an AES key the browser made and will not hand out (non-extractable), so a copy of
// the stored data alone opens nothing. Nothing here talks to the network.
import { openDB } from "idb";
import { b64, unb64 } from "./core.js";
const te = new TextEncoder(); const td = new TextDecoder();
/** The signing lists this browser checked last (trust.js), so an older list is refused. */
export async function trustPin(vaultId) { return (await (await db()).get("kv", `trust:${vaultId}`)) || undefined; }
export async function savePin(vaultId, pin) { await (await db()).put("kv", pin, `trust:${vaultId}`); }
const db = () => openDB("inaya-code", 1, { upgrade(d) { d.createObjectStore("kv"); } });
export async function saveKeys(orgId, { identity, ring }) {
  const d = await db(); let k = await d.get("kv", "wrap"); if (!k) { k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]); await d.put("kv", k, "wrap"); }
  const iv = crypto.getRandomValues(new Uint8Array(12)); const box = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(orgId) }, k, te.encode(JSON.stringify({ identity, ring }))));
  await d.put("kv", { iv: b64(iv), box: b64(box) }, `keys:${orgId}`);
}
export async function loadKeys(orgId) {
  try { const d = await db(); const [k, r] = [await d.get("kv", "wrap"), await d.get("kv", `keys:${orgId}`)]; if (!k || !r) return null; return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(r.iv), additionalData: te.encode(orgId) }, k, unb64(r.box)))); } catch { return null; }
}
export async function forgetKeys(orgId) { await (await db()).delete("kv", `keys:${orgId}`); }
/** The newest version of each project this browser has seen (rollback protection). */
export async function seen(vaultId, repoId) { return (await (await db()).get("kv", `seen:${vaultId}:${repoId}`)) || undefined; }
export async function remember(vaultId, repoId, h) { await (await db()).put("kv", { gen: h.gen, hash: h.hash, ...(h.guards && Object.keys(h.guards).length ? { guards: h.guards } : {}) }, `seen:${vaultId}:${repoId}`); }

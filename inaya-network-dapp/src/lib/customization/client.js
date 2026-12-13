"use client";
// src/lib/customization/client.js -- applies a company's published Customization Studio kit to the Business Workspace.
//
// The kit is cached per company in sessionStorage (never another company's key), shown at once on the next open, and
// refreshed in the background; signing out clears every cached kit (clearBrandCache). If the kit cannot load (offline,
// server error) the workspace keeps Inaya's own look: customization never blocks work, the till included.
// CSS is generated only from values the server validated (#rrggbb colours, allowlisted font stacks).

import { useEffect, useState } from "react";

const KEY = (orgId) => `inaya_brand:${orgId}`;
export const PERSONAL_KEY = "inaya_brand_personal"; // this person's own mode / density on this device

export function clearBrandCache() {
  try { for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i); if (k?.startsWith("inaya_brand:")) sessionStorage.removeItem(k); } } catch { /* storage blocked */ }
}
function personalPrefs() { try { return JSON.parse(localStorage.getItem(PERSONAL_KEY) || "{}") || {}; } catch { return {}; } }

/** The effective kit for `orgId` (null until known, or when the company has none). `preview` shows the draft (admins). */
export function useWorkspaceBrand(orgId, { preview = false, branchId = null, reloadKey = 0 } = {}) {
  const [eff, setEff] = useState(null);
  useEffect(() => {
    if (!orgId) { setEff(null); return undefined; }
    let alive = true;
    if (!preview) { try { const c = JSON.parse(sessionStorage.getItem(KEY(orgId)) || "null"); setEff(c && c.orgId === orgId ? c.eff : null); } catch { setEff(null); } }
    const p = personalPrefs();
    const q = new URLSearchParams({ orgId, view: "effective", ...(preview ? { preview: "1" } : {}), ...(branchId ? { branchId } : {}), ...(p.mode ? { mode: p.mode } : {}), ...(p.density ? { density: p.density } : {}) });
    fetch(`/api/orgs/customization?${q}`, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!alive || !d || d.error) return;
      setEff(d);
      if (!preview) { try { sessionStorage.setItem(KEY(orgId), JSON.stringify({ orgId, eff: d })); } catch { /* full or blocked */ } }
    }).catch(() => { /* offline: keep the cached kit or Inaya's look */ });
    return () => { alive = false; };
  }, [orgId, preview, branchId, reloadKey]);
  return eff;
}

const HEX = /^#[0-9a-f]{6}$/i;
const SAFE_FONT = /^[A-Za-z0-9 ,'\-]+$/;
/** CSS for the workspace (scoped to .bw). Pure; returns "" when there is nothing to apply. */
export function brandCss(eff) {
  if (!eff) return "";
  const out = [];
  const block = (sel, t) => { if (!t) return; const v = ["--inaya-accent", "--inaya-accent-2", "--inaya-on-accent"].filter((k) => HEX.test(t[k] || "")).map((k) => `${k}:${t[k]}`); const soft = /^rgba\(\d{1,3},\d{1,3},\d{1,3},0?\.\d+\)$/.test(t["--inaya-accent-soft"] || "") ? [`--inaya-accent-soft:${t["--inaya-accent-soft"]}`] : []; if (v.length) out.push(`${sel}{${[...v, ...soft].join(";")}}`); };
  if (eff.tokens) { block(".bw", eff.tokens.dark); block('html[data-theme="white"] .bw', eff.tokens.light); }
  if (eff.fontStack && SAFE_FONT.test(eff.fontStack) && eff.brand?.font && eff.brand.font !== "system") out.push(`.bw{font-family:${eff.fontStack}}`);
  if (eff.brand?.typeScale === "large") out.push(".bw{font-size:106.25%}");
  if (eff.brand?.density === "compact") out.push(".bw nav button{padding-top:.35rem;padding-bottom:.35rem}");
  return out.join("\n");
}

/** NAV_ITEMS with the company's hidden modules removed and its labels applied. Hiding is presentation, not access control. */
export function brandNavItems(items, eff) {
  const hidden = new Set(eff?.workspace?.hiddenModules || []); const labels = eff?.workspace?.moduleLabels || {};
  if (!hidden.size && !Object.keys(labels).length) return items;
  return items.filter((i) => !hidden.has(i.key)).map((i) => (labels[i.key] ? { ...i, label: labels[i.key], customLabel: true } : i));
}

/** The company's word for a canonical term ("customer" -> "Patient"), falling back to `fallback`. */
export const term = (eff, key, fallback) => eff?.terminology?.[key] || fallback;

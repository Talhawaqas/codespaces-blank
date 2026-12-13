// src/lib/branding/manifest.js -- the installed-app (PWA) manifest for a company's own custom domain.
//
// On www.inayanetwork.com every company shares one origin, and a browser installs one app per origin, so that app stays
// "Inaya Business OS". On a company's verified custom domain (Business and Enterprise) the app is theirs: its name comes from
// the portal title / Studio display name, its colour from the published kit, and its icon from the Studio icon when that is
// a square PNG of at least 192 px (what Android and desktop Chrome need to install). Anything else keeps Inaya's icons.
import { INAYA_MANIFEST } from "./inayaManifest.js";

export const inayaManifest = () => JSON.parse(JSON.stringify(INAYA_MANIFEST));

/** { mime, bytes, width, height } of a data-URL image, or null. Width/height only for PNG (read from its header). */
export function decodeIcon(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const bytes = Buffer.from(m[2], "base64");
  let width = null, height = null;
  if (m[1] === "image/png" && bytes.length > 24 && bytes.readUInt32BE(12) === 0x49484452) { width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20); }
  return { mime: m[1], bytes, width, height };
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const clip = (s, n) => { const t = String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim(); return t.length > n ? `${t.slice(0, n - 1).trim()}…` : t; };

/** The manifest for `ws` (workspaceForHost's result), or Inaya's when ws is null. */
export function manifestFor(ws) {
  const m = inayaManifest();
  if (!ws) return m;
  const name = clip(ws.portalTitle || ws.orgName, 45) || m.name;
  m.name = name; m.short_name = clip(name, 12); m.description = `${name} workspace`;
  if (HEX.test(ws.accent || "")) m.theme_color = ws.accent;
  const icon = decodeIcon(ws.icon);
  if (icon && icon.mime === "image/png" && icon.width >= 192 && icon.width === icon.height) {
    m.icons = [{ src: "/api/public/workspace-icon", sizes: `${icon.width}x${icon.height}`, type: "image/png", purpose: "any" }, ...m.icons.filter((i) => i.purpose === "maskable")];
  }
  m.shortcuts = (m.shortcuts || []).map((s) => ({ ...s, icons: m.icons.slice(0, 1).map(({ src, sizes }) => ({ src, sizes })) }));
  return m;
}

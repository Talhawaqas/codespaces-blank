// Customization Studio: the installed app on a company's own domain (src/lib/branding/manifest.js).
import { readFileSync } from "node:fs";
import { INAYA_MANIFEST } from "../src/lib/branding/inayaManifest";
import { manifestFor, decodeIcon } from "../src/lib/branding/manifest";

const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write("IHDR", 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return `data:image/png;base64,${b.toString("base64")}`; };

test("the module copy matches public/business.webmanifest", () => {
  expect(INAYA_MANIFEST).toEqual(JSON.parse(readFileSync("public/business.webmanifest", "utf8")));
});

test("no company (main domain): Inaya's app, unchanged", () => {
  expect(manifestFor(null)).toEqual(INAYA_MANIFEST);
});

test("company domain: its name, colour and a big square PNG icon", () => {
  const m = manifestFor({ portalTitle: "Alpha Foods <Portal>", orgName: "Alpha", accent: "#c85014", icon: png(512, 512) });
  expect(m.name).toBe("Alpha Foods Portal"); expect(m.short_name).toBe("Alpha Foods…");
  expect(m.theme_color).toBe("#c85014");
  expect(m.icons[0]).toEqual({ src: "/api/public/workspace-icon", sizes: "512x512", type: "image/png", purpose: "any" });
  expect(m.scope).toBe("/business"); expect(m.start_url).toBe(INAYA_MANIFEST.start_url);
});

test("an icon too small, not square or not PNG keeps Inaya's icons; a bad colour is ignored", () => {
  for (const icon of [png(64, 64), png(512, 256), "data:image/jpeg;base64,/9j/4AAQ", null]) {
    expect(manifestFor({ orgName: "Beta", accent: "red", icon }).icons).toEqual(INAYA_MANIFEST.icons);
  }
  expect(manifestFor({ orgName: "Beta", accent: "red" }).theme_color).toBe(INAYA_MANIFEST.theme_color);
  expect(decodeIcon("javascript:alert(1)")).toBeNull();
});

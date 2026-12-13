// test-ui/customizationClient.test.js -- Customization Studio: the workspace CSS is built only from safe values, hidden
// modules leave the menu, labels apply, and signing out clears every cached kit.

import { brandCss, brandNavItems, clearBrandCache, term } from "../src/lib/customization/client";

const eff = (over = {}) => ({ brand: { font: "serif", typeScale: "standard", density: "comfortable", ...over.brand }, fontStack: "Georgia, 'Times New Roman', serif", tokens: { dark: { "--inaya-accent": "#33c4cc", "--inaya-accent-2": "#33c4cc", "--inaya-on-accent": "#000000", "--inaya-accent-soft": "rgba(51,196,204,0.14)" }, light: { "--inaya-accent": "#0b6e75", "--inaya-accent-2": "#0b6e75", "--inaya-on-accent": "#ffffff", "--inaya-accent-soft": "rgba(11,110,117,0.10)" } }, workspace: { hiddenModules: [], moduleLabels: {} }, terminology: {}, ...over });

test("CSS sets accent tokens for dark and light, scoped to the workspace", () => {
  const css = brandCss(eff());
  expect(css).toContain(".bw{--inaya-accent:#33c4cc");
  expect(css).toContain('html[data-theme="white"] .bw{--inaya-accent:#0b6e75');
  expect(css).toContain("font-family:Georgia");
});

test("anything that is not a plain colour or a known font is dropped, so nothing can break out of the style", () => {
  const bad = eff({ tokens: { dark: { "--inaya-accent": "red;}body{display:none", "--inaya-on-accent": "#000000", "--inaya-accent-soft": "url(x)" } }, fontStack: "x;}body{display:none}" });
  const css = brandCss(bad);
  expect(css).not.toMatch(/display:none|url\(/);
  expect(css).toBe(".bw{--inaya-on-accent:#000000}");
  expect(brandCss(null)).toBe("");
});

test("hidden modules leave the menu and labels apply; nothing changes without a kit", () => {
  const items = [{ key: "crm", label: "CRM" }, { key: "meet", label: "Inaya Meet" }, { key: "notes", label: "Secure Notes" }];
  expect(brandNavItems(items, null)).toBe(items);
  const out = brandNavItems(items, eff({ workspace: { hiddenModules: ["meet"], moduleLabels: { notes: "Clinic notes" } } }));
  expect(out.map((i) => i.key)).toEqual(["crm", "notes"]);
  expect(out[1].label).toBe("Clinic notes");
  expect(term(eff({ terminology: { customer: "Patient" } }), "customer", "Customer")).toBe("Patient");
  expect(term(null, "customer", "Customer")).toBe("Customer");
});

test("sign-out clears every company's cached kit and nothing else", () => {
  sessionStorage.setItem("inaya_brand:a", "{}"); sessionStorage.setItem("inaya_brand:b", "{}"); sessionStorage.setItem("other", "keep");
  clearBrandCache();
  expect(sessionStorage.getItem("inaya_brand:a")).toBeNull(); expect(sessionStorage.getItem("inaya_brand:b")).toBeNull();
  expect(sessionStorage.getItem("other")).toBe("keep");
});

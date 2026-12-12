// test-ui/tabletPwa.test.js -- Tablet/PWA SOW: manifest, icons, the /business service worker, storage durability,
// install-hint detection and the in-page receipt print fallback.
import fs from "fs";
import path from "path";
import vm from "vm";
import { storageDurability } from "../src/lib/commerce/offlineStore";
import { isStandalone, isAppleTouch } from "../src/components/business/InstallAppHint";

const pub = (p) => path.join(__dirname, "..", "public", p);
const pngSize = (file) => { const b = fs.readFileSync(file); expect(b.slice(1, 4).toString()).toBe("PNG"); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

describe("web app manifest", () => {
  const m = JSON.parse(fs.readFileSync(pub("business.webmanifest"), "utf8"));
  test("is scoped to /business and starts inside its scope", () => {
    expect(m.id).toBe("/business"); expect(m.scope).toBe("/business");
    expect(m.start_url.startsWith(m.scope)).toBe(true);
    expect(m.display).toBe("standalone");
    for (const s of m.shortcuts) expect(s.url.startsWith("/business")).toBe(true);
  });
  test("every icon exists, is a PNG and has the size it claims; 192 and 512 in both purposes", () => {
    for (const i of m.icons) { const [w, h] = pngSize(pub(i.src)); expect(`${w}x${h}`).toBe(i.sizes); }
    for (const purpose of ["any", "maskable"]) for (const size of ["192x192", "512x512"]) expect(m.icons.some((i) => i.purpose === purpose && i.sizes === size)).toBe(true);
    expect(pngSize(pub("pwa/business-apple-180.png"))).toEqual([180, 180]);
  });
});

describe("business-sw.js", () => {
  const load = ({ fetchImpl }) => {
    const handlers = {}; const cachesUsed = [];
    const self = { addEventListener: (t, f) => { handlers[t] = f; }, location: { origin: "https://www.inayanetwork.com" }, skipWaiting: () => {}, clients: { claim: async () => {} } };
    const ctx = { self, URL, Response: class { constructor(body, init) { this.body = body; this.status = init.status; this.headers = init.headers; } }, fetch: fetchImpl, caches: new Proxy({}, { get: (_, k) => { cachesUsed.push(k); return () => {}; } }) };
    vm.runInNewContext(fs.readFileSync(pub("business-sw.js"), "utf8"), ctx);
    const run = (request) => { let responded = null; handlers.fetch({ request, respondWith: (p) => { responded = p; } }); return responded; };
    return { run, cachesUsed };
  };
  const nav = (url) => ({ mode: "navigate", method: "GET", url });

  test("leaves API calls, assets and other origins alone", () => {
    const { run } = load({ fetchImpl: () => Promise.reject(new Error("offline")) });
    expect(run({ mode: "cors", method: "GET", url: "https://www.inayanetwork.com/api/orgs/session" })).toBeNull();
    expect(run({ mode: "no-cors", method: "GET", url: "https://www.inayanetwork.com/_next/static/x.js" })).toBeNull();
    expect(run({ mode: "navigate", method: "POST", url: "https://www.inayanetwork.com/business" })).toBeNull();
    expect(run(nav("https://accounts.google.com/o/oauth2"))).toBeNull();
  });
  test("online: the network answer is passed through untouched, nothing is cached", async () => {
    const ok = { ok: true, status: 200 }; const { run, cachesUsed } = load({ fetchImpl: () => Promise.resolve(ok) });
    await expect(run(nav("https://www.inayanetwork.com/business?view=pos"))).resolves.toBe(ok);
    expect(cachesUsed).toEqual([]);
  });
  test("offline: an offline screen (503, no-store) that links to the offline till", async () => {
    const { run, cachesUsed } = load({ fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")) });
    const r = await run(nav("https://www.inayanetwork.com/business"));
    expect(r.status).toBe(503); expect(r.headers["Cache-Control"]).toBe("no-store");
    expect(r.body).toContain("You're offline"); expect(r.body).toContain('href="/business/pos-offline"');
    expect(cachesUsed).toEqual([]);
  });
  test("offline till never set up: says so instead of linking to itself", async () => {
    const { run } = load({ fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")) });
    const r = await run(nav("https://www.inayanetwork.com/business/pos-offline"));
    expect(r.body).toContain("no offline till yet"); expect(r.body).not.toContain('href="/business/pos-offline"');
  });
});

describe("storageDurability", () => {
  const withStorage = async (storage, fn) => { const d = Object.getOwnPropertyDescriptor(navigator, "storage"); Object.defineProperty(navigator, "storage", { value: storage, configurable: true }); try { return await fn(); } finally { if (d) Object.defineProperty(navigator, "storage", d); else delete navigator.storage; } };
  test("already persistent", () => withStorage({ persisted: async () => true, persist: async () => { throw new Error("not asked"); } }, async () => expect(await storageDurability()).toBe("persistent")));
  test("granted when asked", () => withStorage({ persisted: async () => false, persist: async () => true }, async () => expect(await storageDurability()).toBe("persistent")));
  test("refused: best-effort, never claimed as safe", () => withStorage({ persisted: async () => false, persist: async () => false }, async () => expect(await storageDurability()).toBe("best-effort")));
  test("no Storage API", () => withStorage(undefined, async () => expect(await storageDurability()).toBe("unknown")));
  test("an error is unknown, not persistent", () => withStorage({ persisted: async () => { throw new Error("x"); } }, async () => expect(await storageDurability()).toBe("unknown")));
});

describe("install hint detection", () => {
  const ua = (s, touch = 0) => { Object.defineProperty(navigator, "userAgent", { value: s, configurable: true }); Object.defineProperty(navigator, "maxTouchPoints", { value: touch, configurable: true }); };
  test("iPad that reports itself as a Mac is recognised by its touch screen; a real Mac is not", () => {
    ua("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15", 5); expect(isAppleTouch()).toBe(true);
    ua("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15", 0); expect(isAppleTouch()).toBe(false);
    ua("Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", 5); expect(isAppleTouch()).toBe(false);
  });
  test("standalone detection uses display-mode or navigator.standalone", () => {
    window.matchMedia = (q) => ({ matches: q === "(display-mode: standalone)" }); expect(isStandalone()).toBe(true);
    window.matchMedia = () => ({ matches: false }); expect(isStandalone()).toBe(false);
    navigator.standalone = true; expect(isStandalone()).toBe(true); delete navigator.standalone;
  });
});

describe("receipt print fallback CSS", () => {
  test("prints only the receipt when the page itself is printed", () => {
    const css = fs.readFileSync(path.join(__dirname, "..", "src", "app", "globals.css"), "utf8");
    expect(css).toMatch(/body\.inaya-print-receipt \* \{ visibility: hidden !important; \}/);
    expect(css).toMatch(/body\.inaya-print-receipt #pos-receipt, body\.inaya-print-receipt #pos-receipt \* \{ visibility: visible !important; \}/);
  });
});

// ---- Gap fixes, 12 Dec: update notice, staged-rollout switch, tablet CSS ----
import { render, screen, act, fireEvent } from "@testing-library/react";
import AppUpdateNotice, { setAppBusy } from "../src/components/business/AppUpdateNotice";

describe("update notice (never forces a reload)", () => {
  const versions = (...vs) => { let i = 0; global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ version: vs[Math.min(i++, vs.length - 1)] }) })); };
  const resume = async () => { await act(async () => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); await new Promise((r) => setTimeout(r, 0)); }); };
  afterEach(() => { setAppBusy("pos-cart", false); delete global.fetch; });
  test("same release: nothing shown", async () => {
    versions("abc", "abc"); render(<AppUpdateNotice />); await resume();
    expect(screen.queryByText(/new version/)).toBeNull();
  });
  test("new release after resume: offers Reload", async () => {
    versions("abc", "def"); render(<AppUpdateNotice />); await resume();
    expect(screen.getByText("A new version of Inaya is ready.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" }).disabled).toBe(false);
  });
  test("a sale in progress: Reload waits until it is finished", async () => {
    versions("abc", "def"); render(<AppUpdateNotice />); act(() => setAppBusy("pos-cart", true)); await resume();
    expect(screen.getByText(/Finish the current sale/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" }).disabled).toBe(true);
    act(() => setAppBusy("pos-cart", false));
    expect(screen.getByRole("button", { name: "Reload" }).disabled).toBe(false);
  });
  test("a screen from an older release fails to load: the notice appears instead of a blank screen", async () => {
    versions("dev"); render(<AppUpdateNotice />);
    await act(async () => { const e = new Event("unhandledrejection"); e.reason = new Error("ChunkLoadError: Loading chunk 123 failed."); window.dispatchEvent(e); });
    expect(screen.getByText(/new version/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByText(/new version/)).toBeNull();
  });
});

describe("staged-rollout switch NEXT_PUBLIC_INAYA_PWA=off", () => {
  test("removes only the Business app worker, never the offline till's worker", async () => {
    const old = process.env.NEXT_PUBLIC_INAYA_PWA; process.env.NEXT_PUBLIC_INAYA_PWA = "off";
    const biz = { active: { scriptURL: "https://x/business-sw.js" }, unregister: jest.fn() };
    const till = { active: { scriptURL: "https://x/pos-offline-sw.js" }, unregister: jest.fn() };
    const register = jest.fn();
    Object.defineProperty(navigator, "serviceWorker", { value: { register, getRegistrations: async () => [biz, till] }, configurable: true });
    let mod; jest.isolateModules(() => { mod = require("../src/components/business/InstallAppHint"); });
    expect(mod.PWA_ENABLED).toBe(false);
    mod.registerBusinessWorker(); await new Promise((r) => setTimeout(r, 0));
    expect(register).not.toHaveBeenCalled(); expect(biz.unregister).toHaveBeenCalled(); expect(till.unregister).not.toHaveBeenCalled();
    process.env.NEXT_PUBLIC_INAYA_PWA = old; delete navigator.serviceWorker;
  });
});

describe("tablet layout CSS", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "src", "app", "globals.css"), "utf8");
  test("tab rows scroll inside themselves instead of widening the page", () => {
    expect(css).toMatch(/\.bw main \{ min-width: 0; \}/);
    expect(css).toMatch(/\[role="tablist"\]\):not\(\[class~="flex-wrap"\]\) \{\s*max-width: 100%; overflow-x: auto;/);
  });
  test("touch screens get larger targets for header switches, radios and toggles", () => {
    const coarse = css.split("@media (pointer: coarse)").slice(1).join(" ");
    expect(coarse).toMatch(/aria-label="Theme"\] > button \{ min-height: 40px/);
    expect(coarse).toMatch(/input\[type="radio"\]/); expect(coarse).toMatch(/button\[role="switch"\] \{ min-height: 32px/);
  });
});

import AIWidget from "../src/components/business/AIWidget";
describe("assistant button on a touch tablet", () => {
  const withPointer = (coarse) => { window.matchMedia = (q) => ({ matches: coarse && /coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {} }); };
  test("hidden on the till, so it never covers Pay", async () => {
    withPointer(true); render(<AIWidget orgId="o1" currentView="pos" autoOpen={false} />);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Open assistant" })).toBeNull();
  });
  test("shown on other screens, and on the till with a mouse", async () => {
    withPointer(true); const a = render(<AIWidget orgId="o1" currentView="finance" autoOpen={false} />);
    await act(async () => {}); expect(screen.getByRole("button", { name: "Open assistant" })).toBeTruthy(); a.unmount();
    withPointer(false); render(<AIWidget orgId="o1" currentView="pos" autoOpen={false} />);
    await act(async () => {}); expect(screen.getByRole("button", { name: "Open assistant" })).toBeTruthy();
  });
});

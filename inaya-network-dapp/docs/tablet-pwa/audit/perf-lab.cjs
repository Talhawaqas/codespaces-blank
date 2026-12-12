// Lab performance check (Tablet/PWA SOW, Phase H). LAB numbers on one container, not field data:
// Chromium, 1024x768 touch, CPU slowed 4x, network ~10 Mbit/s with 40 ms latency. Measures LCP and CLS on page load and the
// slowest interaction (event timing, an INP stand-in) for a few taps. Usage: BASE=... COOKIE_NAME=... COOKIE_VALUE=... node perf-lab.cjs view...
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3001';
(async () => {
  const b = await chromium.launch(); const out = [];
  for (const v of process.argv.slice(2)) for (const run of [1, 2]) {
    const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
    if (process.env.COOKIE_VALUE) await ctx.addCookies([{ name: process.env.COOKIE_NAME, value: process.env.COOKIE_VALUE, url: BASE }]);
    await ctx.addInitScript(() => {
      try { localStorage.setItem('inaya_install_hint_dismissed', '1'); } catch {}
      window.__m = { lcp: 0, cls: 0, inp: 0 };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) window.__m.inp = Math.max(window.__m.inp, e.duration); }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
    });
    const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 10e6 / 8, uploadThroughput: 5e6 / 8 });
    const t0 = Date.now();
    await page.goto(`${BASE}/business?view=${v}`, { waitUntil: 'load', timeout: 120000 });
    await page.locator('header nav[aria-label=Breadcrumb]').first().waitFor({ timeout: 60000 }).catch(() => {});
    const ready = Date.now() - t0; await page.waitForTimeout(2500);
    const sk = page.getByRole('button', { name: 'Skip for now' }); if (await sk.isVisible().catch(() => false)) { await sk.click(); await page.waitForTimeout(500); }
    // a few taps on safe controls (search box typing, first product tile if any)
    const search = page.locator('main input[type=search], main input[placeholder*="Search" i]').first();
    if (await search.isVisible().catch(() => false)) { await search.tap().catch(() => {}); await search.type('ke', { delay: 80 }).catch(() => {}); await search.fill('').catch(() => {}); }
    const tile = page.locator('main button:has-text("Kettle"), main [data-product]').first();
    if (await tile.isVisible().catch(() => false)) await tile.tap().catch(() => {});
    await page.waitForTimeout(1500);
    const m = await page.evaluate(() => window.__m);
    out.push({ view: v, run, readyMs: ready, lcpMs: Math.round(m.lcp), cls: +m.cls.toFixed(3), slowestInteractionMs: Math.round(m.inp) });
    await ctx.close();
  }
  await b.close(); console.log(JSON.stringify(out, null, 1));
})();

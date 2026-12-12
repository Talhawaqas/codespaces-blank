// Tablet layout audit: opens every Business OS view at tablet viewports with a synthetic signed-in session.
// All /api calls are answered by fixtures in this script (no database, no live data). Usage:
//   BASE=http://localhost:3100 node docs/tablet-pwa/audit/audit-views.cjs [view ...]
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const BASE = process.env.BASE || 'http://localhost:3100';
const OUT = path.join(__dirname, 'results'); fs.mkdirSync(OUT, { recursive: true });
const VIEWPORTS = (process.env.VP || '768x1024,1024x768,1180x820,600x960').split(',').map((s) => s.split('x').map(Number));
const ORG = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const SESSION = { authenticated: true, email: 'owner@example.test', orgs: [{ orgId: ORG, orgName: 'Fixture Retail Co', role: 'owner', adminRoles: [], departmentIds: [], plan: 'enterprise', requiresPlanSelection: false, vertical: process.env.VERTICAL || 'general', manageOrders: true, inayaConnect: true, opsRole: null, accessScope: null }] };
(async () => {
  const navKeys = process.argv.slice(2).length ? process.argv.slice(2) : (await import(path.resolve(__dirname, '../../../src/lib/navigation/navItems.js'))).NAV_ITEMS.map((i) => i.key);
  let b = await chromium.launch(); const rows = [];
  const save = () => fs.writeFileSync(path.join(OUT, process.env.OUTNAME || 'views.json'), JSON.stringify(rows, null, 1));
  for (const [w, h] of VIEWPORTS) for (const v of navKeys) {
    if (!b.isConnected()) b = await chromium.launch();
    let ctx;
    try {
      ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: false });
      // REAL=1 + COOKIE_NAME/COOKIE_VALUE: a real session on the TEST database (no fixtures).
      if (process.env.COOKIE_VALUE) await ctx.addCookies([{ name: process.env.COOKIE_NAME, value: process.env.COOKIE_VALUE, url: BASE }]);
      if (!process.env.COOKIE_VALUE) await ctx.route('**/api/**', (r) => {
        const u = new URL(r.request().url());
        if (u.pathname === '/api/orgs/session') return r.fulfill({ json: SESSION });
        if (u.pathname === '/api/whoami') return r.fulfill({ json: { email: SESSION.email } });
        return r.fulfill({ status: 200, json: { ok: true, items: [], list: [], data: [], results: [], rows: [], features: [], plans: [], orgs: [] } });
      });
      await ctx.addInitScript(() => { try { localStorage.setItem('inaya_install_hint_dismissed', '1'); } catch {} });
      const page = await ctx.newPage(); const errs = [];
      page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
      await page.goto(`${BASE}/business?view=${v}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.locator('header nav[aria-label=Breadcrumb], button[aria-label="Open menu"]').first().waitFor({ state: 'attached', timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(Number(process.env.WAIT || 1500));
      const sk = page.getByRole('button', { name: 'Skip for now' });
      if (await sk.isVisible().catch(() => false)) { await sk.click(); await page.waitForTimeout(400); }
        const m = await page.evaluate(() => {
        const vw = window.innerWidth; const doc = document.documentElement;
        const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
        const clipped = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { if (getComputedStyle(p).overflowX !== 'visible') return true; } return false; };
        const offRight = [...document.querySelectorAll('main *, [role=main] *')].filter((el) => vis(el) && el.getBoundingClientRect().right > vw + 2 && !clipped(el));
        const inlineLink = (el) => el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement && /^(P|LI|SPAN|TD|DD|LABEL|SMALL)$/.test(el.parentElement.tagName) && el.parentElement.textContent.trim().length > el.textContent.trim().length + 3;
        const small = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, [role=button], [role=tab]')].filter((el) => { if (!vis(el) || inlineLink(el)) return false; const r = (el.matches('input') && el.closest('label') ? el.closest('label') : el).getBoundingClientRect(); const min = el.matches('input[type=checkbox], input[type=radio]') ? 24 : 32; /* WCAG 2.5.8: 24 px minimum for checkboxes */ return (r.height < min || r.width < min) && r.top < innerHeight * 3; });
        const unnamed = [...document.querySelectorAll('button, [role=button]')].filter((el) => vis(el) && !(el.getAttribute('aria-label') || el.textContent.trim() || el.title));
        const mainLeft = Math.round(document.querySelector('header')?.getBoundingClientRect().left || 0); const crash = /Something went wrong|Application error|Unhandled Runtime Error/i.test(document.body.innerText);
        return { pageOverflow: doc.scrollWidth - vw, offRight: offRight.length, offSample: offRight.slice(0, 3).map((e) => (e.tagName + '.' + String(e.className).split(' ').slice(0, 3).join('.')).slice(0, 80)), small: small.length, smallSample: small.slice(0, 3).map((e) => (e.textContent.trim() || e.getAttribute('aria-label') || e.tagName).slice(0, 30)), unnamed: unnamed.length, crash, mainLeft, title: (document.querySelector('h1,h2')?.textContent || '').slice(0, 50) };
      });
      rows.push({ vp: `${w}x${h}`, view: v, ...m, errors: errs.filter((x) => !/Hydration/.test(x)).slice(0, 2) });
      if (process.env.SHOTS) await page.screenshot({ path: path.join(OUT, `${v}_${w}x${h}.png`) });
    } catch (e) { rows.push({ vp: `${w}x${h}`, view: v, load: 'FAIL ' + String(e.message).slice(0, 80) }); }
    await ctx?.close().catch(() => {}); save(); process.stdout.write('.');
  }
  await b.close().catch(() => {}); save();
  console.log('\nrows', rows.length);
})();

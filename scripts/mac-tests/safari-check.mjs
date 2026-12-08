// scripts/mac-tests/safari-check.mjs
// Opens the live website's main pages in real Safari (via safaridriver on a GitHub Mac), checks each one
// rendered (no Next.js error screen, real content, no horizontal overflow on a phone-sized window) and
// saves a screenshot per page. Run by .github/workflows/safari-check.yml.
import { Builder, until, By } from "selenium-webdriver";
import fs from "node:fs";

const BASE = process.env.BASE_URL || "https://www.inayanetwork.com";
const PAGES = ["/", "/download", "/operator", "/business", "/docs", "/docs/cli/node-daemon", "/about"];
const SIZES = [{ name: "desktop", w: 1366, h: 900 }, { name: "narrow", w: 430, h: 900 }];
fs.mkdirSync("shots", { recursive: true });

const driver = await new Builder().forBrowser("safari").build();
const results = [];
try {
  for (const size of SIZES) {
    await driver.manage().window().setRect({ width: size.w, height: size.h, x: 0, y: 0 });
    for (const p of PAGES) {
      const r = { page: p, size: size.name, ok: true, notes: [] };
      try {
        await driver.get(BASE + p);
        await driver.wait(until.elementLocated(By.css("body")), 30000);
        await driver.sleep(4000); // let client-side rendering settle
        const info = await driver.executeScript(`return {
          title: document.title,
          text: (document.body.innerText || "").slice(0, 20000),
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          status: performance.getEntriesByType("navigation")[0]?.responseStatus ?? null,
        };`);
        if (/Application error|Unhandled Runtime Error|This page could not be found|Internal Server Error/i.test(info.text)) { r.ok = false; r.notes.push("error screen"); }
        if (info.text.trim().length < 40) { r.ok = false; r.notes.push("almost no visible text"); }
        if (info.status && info.status >= 400) { r.ok = false; r.notes.push(`HTTP ${info.status}`); }
        if (info.overflow > 8) r.notes.push(`wider than the window by ${info.overflow}px`);
        r.title = info.title;
      } catch (e) { r.ok = false; r.notes.push(e.message.split("\n")[0]); }
      const file = `shots/${size.name}${p === "/" ? "-home" : p.replace(/\//g, "-")}.png`;
      try { fs.writeFileSync(file, await driver.takeScreenshot(), "base64"); } catch { /* ignore */ }
      results.push(r);
      console.log(`${r.ok ? "PASS" : "FAIL"} ${size.name.padEnd(7)} ${p.padEnd(24)} ${r.title || ""} ${r.notes.join("; ")}`);
    }
  }
} finally {
  await driver.quit();
}
fs.writeFileSync("shots/results.json", JSON.stringify(results, null, 2));
if (results.some((r) => !r.ok)) process.exit(1);

// Reads the live "Create a company" form inside the installed Business app (WebView2, over its debugging port).
// It never clicks or answers the human check: it reports whether the box loads, and whether it passes by itself.
// CREATE=1 presses "Create company" only after the check has passed by itself.
const { chromium } = require("playwright-core");
(async () => {
  let b; for (let i = 0; i < 30 && !b; i++) { try { b = await chromium.connectOverCDP("http://127.0.0.1:9222"); } catch { await new Promise((r) => setTimeout(r, 2000)); } }
  if (!b) throw new Error("the app's window did not open for reading");
  const pages = () => b.contexts().flatMap((c) => c.pages());
  let p; for (let i = 0; i < 30 && !p; i++) { p = pages().find((x) => x.url().startsWith("https://www.inayanetwork.com/business")); if (!p) await new Promise((r) => setTimeout(r, 1000)); }
  if (!p) throw new Error("the app did not open /business: " + pages().map((x) => x.url()).join(", "));
  p.on("console", (m) => { if (/turnstile|challenge|security policy/i.test(m.text())) console.log("RESULT console:", m.text().slice(0, 200)); });
  const form = p.locator("#workspace-signin"); await form.waitFor({ timeout: 40000 });
  await form.getByRole("button", { name: "Create a company" }).click();
  await form.getByPlaceholder("Company name").fill(process.env.COMPANY); await form.getByPlaceholder("you@company.com").fill(process.env.EMAIL);
  const go = form.getByRole("button", { name: "Create company" }), box = form.locator('[aria-label="Human check"]');
  let on = false; for (let i = 0; i < 40 && !on; i++) { await p.waitForTimeout(1000); on = await go.isEnabled(); }
  const size = await box.boundingBox();
  console.log("RESULT box on the form:", await box.count(), "size:", size && `${Math.round(size.width)}x${Math.round(size.height)}`, "Cloudflare frame:", p.frames().some((f) => f.url().includes("challenges.cloudflare.com")));
  console.log("RESULT new line shown:", await form.getByText("Choose your package after you sign up").count());
  console.log("RESULT passed by itself:", on);
  await form.scrollIntoViewIfNeeded(); await p.screenshot({ path: "out/form.png" });
  if (on && process.env.CREATE === "1") { await go.click(); await form.getByText("Company created").waitFor({ timeout: 30000 }); console.log("RESULT company created: true"); await p.screenshot({ path: "out/created.png" }); }
  process.exit(size && size.height > 10 ? 0 : 1);
})().catch((e) => { console.log("RESULT failed:", e.message.slice(0, 400)); process.exit(1); });

// Real Safari on a Mac: click a button (a real user gesture) that runs passkey-probe.js on the live sign-in page.
import { Builder, By } from "selenium-webdriver";
import fs from "node:fs";
import { execSync } from "node:child_process";
fs.mkdirSync("shots", { recursive: true });
const probe = fs.readFileSync("passkey-probe.js", "utf8");
const d = await new Builder().forBrowser("safari").build();
try {
  await d.get("https://www.inayanetwork.com/business"); await d.sleep(5000);
  await d.executeScript(probe + `;const b=document.createElement('button');b.id='pk';b.textContent='probe';b.style='position:fixed;top:0;left:0;z-index:99999;width:200px;height:60px';
    b.onclick=()=>{window.__r=null;window.__passkeyProbe().then(r=>window.__r=r,e=>window.__r={fatal:String(e)})};document.body.appendChild(b);`);
  await d.findElement(By.id("pk")).click();
  let r = null; for (let i = 0; i < 40 && !r; i++) { await d.sleep(1000); if (i === 6) { try { execSync("screencapture -x shots/safari-passkey-prompt.png"); } catch {} } try { r = await d.executeScript("return window.__r"); } catch (e) { r = null; } }
  console.log("SAFARI RESULT", JSON.stringify(r, null, 1));
  fs.writeFileSync("shots/safari-passkey.json", JSON.stringify(r, null, 1));
  // The page the Mac app opens in Safari (loopback return address): it must offer the passkey and open the passkey prompt.
  await d.get("https://www.inayanetwork.com/business/app-signin?mode=passkey&challenge=" + "A".repeat(43) + "&redirect=" + encodeURIComponent("http://127.0.0.1:53124/inaya-desktop-auth"));
  await d.sleep(5000);
  const btn = await d.findElements(By.xpath("//button[contains(., 'Sign in with a passkey')]"));
  console.log("APP-SIGNIN passkey button", btn.length);
  if (btn.length) { await btn[0].click(); await d.sleep(6000); try { execSync("screencapture -x shots/safari-app-signin-prompt.png"); } catch {} }
} finally { await d.quit().catch(() => {}); }

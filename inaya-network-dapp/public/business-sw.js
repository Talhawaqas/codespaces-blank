// public/business-sw.js -- Inaya Business OS installed web app (Tablet/PWA SOW, Phase C).
//
// Registered with scope /business. It stores NOTHING: no pages, no API answers, no documents, no tenant data. Its only job
// is that opening the installed app with no connection shows a clear offline screen (with a link to the offline till)
// instead of the browser's error page. Every request goes to the network exactly as without it. The offline till page
// (/business/pos-offline) has its own, narrower worker (pos-offline-sw.js), which takes precedence for that page.
const VERSION = "inaya-business-sw-2";

self.addEventListener("install", () => self.skipWaiting()); // nothing cached, so a new version can take over at once
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Offline - Inaya Business OS</title><style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#0f141a;color:#e2e8f0;padding:env(safe-area-inset-top) 16px env(safe-area-inset-bottom)}
main{max-width:440px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{color:#94a3b8;line-height:1.5;margin:0 0 16px}
a,button{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;vertical-align:middle;min-height:44px;padding:12px 18px;border-radius:10px;font-weight:700;font-size:15px;text-decoration:none;margin:4px;border:0;cursor:pointer}
.p{background:#22d3ee;color:#0f141a}.s{background:transparent;color:#e2e8f0;border:1px solid #334155}</style></head>
<body><main><h1>You're offline</h1><p>Inaya Business OS needs a connection for this page. If offline selling is turned on for your till, you can keep selling cash sales on the offline till: they sync when the connection is back. Hours, machine jobs, readings and fuel can be entered too.</p>
<a class="p" href="/business/pos-offline">Open the offline till</a><a class="p" href="/business/work-offline">Enter work</a><button class="s" onclick="location.reload()">Try again</button></main></body></html>`;

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.mode !== "navigate" || req.method !== "GET") return; // only page loads; everything else is untouched
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Reaching here for the offline till means its own worker was never installed on this device (offline selling off,
  // or Point of Sale never opened online), so there is no offline copy to show: say so instead of offering the link.
  const html = url.pathname.startsWith("/business/work-offline")
    ? OFFLINE_HTML.replace(/<p>.*?<\/p>\s*(<a class="p"[^>]*>[^<]*<\/a>)+/s, "<p>This device isn't ready for work without internet yet. Open the workspace once while online, then it works without a connection.</p>")
    : url.pathname.startsWith("/business/pos-offline")
    ? OFFLINE_HTML.replace(/<p>.*?<\/p>\s*(<a class="p"[^>]*>[^<]*<\/a>)+/s, "<p>This device has no offline till yet. Open Point of Sale once while online with offline selling turned on, then it works without a connection.</p>")
    : OFFLINE_HTML;
  e.respondWith(fetch(req).catch(() => new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Inaya-SW": VERSION } })));
});

# Tablet and PWA: implementation plan and traceability

Source: "Inaya Business OS — Tablet and PWA engineering scope" (founder SOW, 12 Dec 2026).
Progress log: [PROGRESS.md](PROGRESS.md). Audit tooling and results: [audit/](audit/).

## What already existed (audit, 12 Dec 2026)

| Area | Existing implementation | Files |
|---|---|---|
| Framework | Next.js 15.5 app router, React, Tailwind 4, one web app serves web, desktop (Tauri) and Android shells | `package.json`, `src/app` |
| Business OS shell | Single route `/business`, view chosen by `?view=` (89 nav items), short sidebar + All apps | `src/app/business/BusinessClient.js`, `src/lib/navigation/navItems.js` |
| Offline POS | Encrypted on-device store (IndexedDB, non-extractable AES-GCM key), HMAC-signed sales, per-pack receipt counter under Web Locks, pack expiry and sale limits, cash-only offline | `src/lib/commerce/offlineStore.js`, `src/components/business/commerce/OfflinePos.js` |
| Offline sync (server) | Idempotency key = offline id, unique index, stock + sale + ledger in one transaction, DUPLICATE answer on retry, REJECTED sales raised as manager review issues (never silently dropped) | `src/lib/commerce/offline.js`, `src/app/api/orgs/commerce/offline/*` |
| Offline page worker | `pos-offline-sw.js`, scope `/business/pos-offline` only, caches that static page and hashed build files, never API answers | `public/pos-offline-sw.js` |
| Scanning | Keyboard-wedge scanners via focused search + Enter; camera scanning with BarcodeDetector or ZXing fallback, rear camera, 1.5 s duplicate guard, camera stopped on close | `PosView.js`, `CameraScanner.js` |
| Printing | Browser print (strip / A4 / A5), network printer options, desktop-app ESC/POS only in Tauri | `PosView.js`, `src/lib/commerce/desktopPrint.js` |
| Passkeys | WebAuthn, RP ID derived from host (inayanetwork.com), same in browser and installed mode | `src/lib/passkeys.js` |
| Security headers | CSP with `manifest-src 'self'`, `worker-src 'self' blob:`, camera=(self) | `csp.config.mjs`, `next.config.mjs` |

## Gap matrix

IDs follow the SOW phases. Severity: P0 blocks tablet launch, P1 should ship, P2 later.

| ID | Requirement | Finding | Change | Status |
|---|---|---|---|---|
| C1 | Web app manifest, icons, Apple meta | None existed | `public/business.webmanifest` (scope `/business`), icons in `public/pwa/` from the approved desktop app icon, `metadata.manifest/appleWebApp/icons` + `viewport` in `src/app/business/layout.js` | Done |
| C2 | Offline fallback without leaking data | Installed app opened offline showed the browser error page | `public/business-sw.js`: navigations only, caches nothing, inline offline screen linking to the offline till | Done |
| C3 | Install guidance, no fake prompts | None | `InstallAppHint.js`: real `beforeinstallprompt` on Android/Chrome, Share → Add to Home Screen steps on iPad, dismissible, hidden in standalone and desktop app | Done |
| C4 | Update lifecycle | Business worker caches nothing (safe to replace at once). POS worker already versioned, serves hashed assets only | No change needed; documented in runbook | Done (by design) |
| B1 | Collapsible navigation, content width | Sidebar pinned from 768 px: portrait iPad content only 512 px | See audit results; pinned from 1024 px, drawer below | See PROGRESS |
| B2 | Safe areas, dynamic viewport height | Not handled | `globals.css`: safe-area padding on `.bw`, `100dvh` | Done |
| B3 | Per-view overflow / touch targets | Audit tool measures every view at tablet sizes | `audit/audit-views.cjs`, fixes per finding | See PROGRESS |
| D1 | Receipt printing on iPad installed app | Pop-up printing does not work in iOS home-screen apps | In-page print fallback (`body.inaya-print-receipt`) for standalone Apple and blocked pop-ups | Done |
| E1 | Sync on resume / reconnect | Timer only (20 s) | `online` + `visibilitychange` trigger sync | Done |
| E2 | Persistent storage, durability warning | Not requested | `storageDurability()` requests `navigator.storage.persist()`; till shows a note when the browser only gives best-effort storage | Done |
| E3 | Never silently clear unsynced sales | Remote device wipe deleted the offline queue without trying to send it | `sendOfflineSalesBeforeWipe()` sends pending sales before a wipe | Done; final policy for sales that still cannot be sent is a founder decision |
| G1 | No sensitive data in caches | Verified: neither worker caches API answers or documents | — | Verified by code review |
| C5 | Safe update lifecycle | A tablet left open for days kept the old release; a screen from an old release could fail to load | `AppUpdateNotice.js`: checks `/api/health?v=1` on resume and every 30 min, offers Reload (never forced), waits while a sale is open or offline sales are pending (`setAppBusy`), and shows the same notice on a stale-chunk load error | Done (tests) |
| D2 | No double submissions on touch | Pay button relied on a React state flag; two fast taps could send twice (server idempotency already prevented a second record) | Ref guard in `PayDialog.complete` | Done |
| E4 | Bounded retry with jitter | Fixed 20 s retry forever | Backoff 20 s → 5 min after failures, ±25 % jitter; resume, reconnect and Sync now still immediate; "Last sent" time and Try again on errors | Done |
| E5 | Sign-out with unsent offline sales | Sign-out did not mention them | Sends them first; if still unsent, asks before signing out. They are never deleted and send next time the till opens on that device | Done |
| B4 | Touch targets in shared chrome | Theme switch 23 px, breadcrumb 17 px, radios 13 px, switches 28 px | `@media (pointer: coarse)` sizes in `globals.css` | Done |
| B5 | Tab rows widening the page | Inventory +309 px at 1024; same pattern in many screens | Segmented tab rows and `role=tablist` scroll inside themselves; `main` gets `min-width: 0` | Done (all screens via one rule) |
| I1 | Staged rollout switch | None | `NEXT_PUBLIC_INAYA_PWA=off`: no manifest, no install hint, Business worker removed; the offline till worker and its saved sales are untouched | Done (test) |

## Founder decisions (reserved)

1. Minimum supported versions (proposed: iPadOS 16.4+ Safari, Android 10+ Chrome 120+; from current vendor docs before release).
2. Offline session length and permitted operations (today: cash-only sales, pack expiry and sale limit set per company).
3. Unsynced sales on a device that is wiped while it still cannot reach the server (today: sent first if possible, then wiped).
4. Printer and scanner models to list as tested (needs physical devices).
5. Pilot businesses, production release date.

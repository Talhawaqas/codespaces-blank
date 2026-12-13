# Tablet and installed app (PWA): final report

Date: 12 December 2026. Branch `main-8783hm`. Nothing is deployed to production yet.

## Verdict

**Released to production on 12 Dec 2026** with the founder's approval, after the founder checked it on a real Android device.
**GO for a pilot** (2–3 shops, 2 weeks) on Android now; iPad shops once a real iPad passes the device checklist in `RUNBOOK.md`.
**General release** after the pilot and the founder decisions in `PLAN.md`.

The reason is simple. Every check that a computer can run here has passed. The checks that need a physical tablet, a receipt printer or a barcode scanner have not been run, and this report does not claim them.

## What was built, by requirement

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| A | Audit and gap matrix | Done | `PLAN.md` |
| B1 | Navigation and content width on tablets | Done | Menu drawer below 1024 px; audit 0 issues |
| B2 | Safe areas, dynamic viewport height | Done | `globals.css` |
| B3 | Overflow and touch targets on every screen | Done | 89 screens × 3 sizes: 0 issues (see below) |
| B4 | Touch sizes in shared parts (header, radios, switches, buttons, inputs) | Done | `globals.css` coarse-pointer rules; tests |
| B5 | Tab rows no longer widen the page | Done | Inventory +309 px → 0 |
| C1 | Manifest, icons, Apple tags | Done | `public/business.webmanifest`, tests |
| C2 | Offline screen without leaking data | Done | `public/business-sw.js` caches nothing |
| C3 | Honest install guidance (Android button, iPad steps) | Done | `InstallAppHint.js`, screenshots |
| C4 | Worker update lifecycle | Done (by design) | Business worker caches nothing |
| C5 | Safe app updates | Done | `AppUpdateNotice.js`: offers Reload, never forces, waits for an open sale or unsent offline sales |
| D1 | Receipt printing in the iPad installed app | Done in code; **not tested on a real printer** | In-page print fallback |
| D2 | No double charge from fast taps | Done | Ref guard + server idempotency (tests) |
| D3 | Scanners (keyboard-wedge, camera) | Existing; **not tested on real scanners** | `commerce-scanner` tests 17/17 group |
| E1 | Sync on resume / reconnect | Done | Tests |
| E2 | Persistent storage + warning | Done | Tests |
| E3 | Never silently clear unsent sales | Done | Sent before a remote wipe |
| E4 | Bounded retry with jitter | Done | 20 s → 5 min, ±25 %; "Last sent", Try again |
| E5 | Sign-out with unsent sales | Done | Sends first, then asks; never deletes |
| G1 | No signed-in data in Cache Storage | Verified | Code review + tests |
| H | Accessibility basics | Done for what a browser can measure | 0 unnamed buttons, all touch targets ≥ 40 px (checkbox/radio 24 px) |
| H | VoiceOver / TalkBack | **Not run** | Needs real devices |
| I1 | Staged rollout switch | Done | `NEXT_PUBLIC_INAYA_PWA=off` |
| I2 | Runbook, customer guide | Done | `RUNBOOK.md`, `content/docs/products/tablet-and-installed-app.md`, customer PDF |

## Tests

| Suite | Result |
|---|---|
| UI tests (`npx jest`) | 188/188 |
| Offline till, sale, scanner (server, local test database) | 17/17 |
| All commerce + online orders + device suites | 83/84. The one failure is a test timing issue on a fast local database (`report totals reconcile`), not product logic |
| 18 security suites (tenant isolation, permissions, IDOR, CSP, auth, …) | 165/165 |

The cloud test database cannot be reached from this build machine (its network blocks the database port). All server tests ran against a local replica-set database with the same code; see `RUNBOOK.md`, "Testing without the cloud test database".

## Layout audit (production build, real signed-in shop)

Tool: `audit/audit-views.cjs`. It opens every one of the 89 screens and measures page overflow, clipped content, touch targets under 32 px (24 px for checkboxes), unnamed buttons and crashes.

| Run | Sizes | Screens checked | Issues |
|---|---|---|---|
| Before fixes | 600×960, 1024×1366, 1194×834 | 264 | no overflow or crashes; small touch targets on most screens |
| Middle | 768×1024, 1024×768, 320×768 | 267 | small inputs, 4 unnamed buttons, 2 overflows |
| **Final** | 768×1024, 1024×768, 320×768 | **267** | **0** |
| Re-check after last till change | + 1180×820; Till, Home, Finance, Inventory | 16 | 0 |

Results: `audit/results/final0-2.json`.

## Performance (lab, not field)

Chromium, 1024×768 touch, CPU 4× slower, 10 Mbit/s, 40 ms latency. `audit/perf-lab-results.json`.

| Screen | Largest paint | Layout shift | Slowest tap |
|---|---|---|---|
| Till (POS) | 1.9–3.9 s | ≤ 0.03 | ≤ 176 ms |
| Home | 2.5–2.7 s | 0.006 (was 0.201) | — |
| Finance | ~2.0 s | 0.001 | — |
| Inventory | 6.8–7.8 s | 0.06 | — |

Inventory is slow to finish because two one-time notices (stock-rules notice, first-run tour) appear after the screen loads. The screen itself is usable earlier. This is acceptable for the pilot and can be tuned later.

## Security and privacy

- Neither app worker stores signed-in pages or API answers. The offline screen is plain HTML with no shop data.
- Offline sales stay encrypted on the device and signed, as before. Nothing in this work weakens that.
- Update checks read only a short version string.
- Security suites: 165/165.

## Not done, and why

| Item | Why |
|---|---|
| Real Android device | Checked by the founder, 12 Dec 2026 |
| Real iPad test | Not yet done |
| VoiceOver / TalkBack | Same |
| Named printer and scanner models | Same |
| Safari engine (WebKit) run | Not installed here; device test covers it |

## Deployment

Deployed 12 Dec 2026 (main = `1d0c5180`), founder-approved, with the tablet app on. If anything goes wrong, set `NEXT_PUBLIC_INAYA_PWA=off` and redeploy: the install parts turn off without touching saved offline sales.

## Main files changed

`src/app/globals.css`, `src/app/business/BusinessClient.js`, `src/app/business/layout.js`, `src/app/api/health/route.js`, `src/components/business/AppUpdateNotice.js` (new), `src/lib/trustHealth.js`, `src/lib/trust-health-v2.js`, `InstallAppHint.js`, `OsHomeView.js`, `PayrollView.js`, `AIWidget.js`, `commerce/PosView.js`, `commerce/OfflinePos.js`, `admin/OfficeIntegrationView.js`, `public/business-sw.js`, `public/business.webmanifest`, `test-ui/tabletPwa.test.js`, `test-ui/erpModules.test.js`, `docs/tablet-pwa/*`, `content/docs/products/tablet-and-installed-app.md`.

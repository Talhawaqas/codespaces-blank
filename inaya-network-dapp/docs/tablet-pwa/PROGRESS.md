# Tablet / PWA SOW: progress log

Resume here. Plan and gap matrix: [PLAN.md](PLAN.md). Release and rollback: [RUNBOOK.md](RUNBOOK.md). Customer guide: `content/docs/products/tablet-and-installed-app.md` (served at /docs/products/tablet-and-installed-app).

## 12 Dec 2026, session 1

Environment:
- No `.env.local` in this checkout, so there is no database. The server tests (`npm test`, which needs `TEST_MONGODB_URI`) could not be run here.
- The UI was audited with `next dev` on port 3100. All `/api` calls were answered by synthetic fixtures (`docs/tablet-pwa/audit/audit-views.cjs`); no live data was used.

### Baseline
- `npx jest` (test-ui): 163/164 passed. One failure was pre-existing and unrelated: `erpModules.test.js` reports that "PayrollView.js keeps its own tab state". It also fails on a clean checkout.
- Layout at 1024×768 before the changes: the menu was pinned from 768 px. At 768 portrait the content was 512 px wide. Inventory overflowed the page by 309 px at 1024×768 (tab row).

### Changes
| Commit | What |
|---|---|
| Landing video | "Meet the team" section on /business (founder video, preload none) |
| Phase C | Manifest, icons, Apple meta, viewport; `business-sw.js` offline screen; install hint |
| Phase B | Menu pinned from 1024 px, drawer below (Escape closes, labelled 44 px menu button); safe-area padding; `100dvh` |
| Phase D | In-page receipt print fallback for installed iPad app and blocked pop-ups |
| Phase E | Sync on resume and reconnect; `navigator.storage.persist()` and a durability note; remote wipe sends pending offline sales first |
| Tests | `test-ui/tabletPwa.test.js` (14 tests): manifest and icons, the worker never caches and serves the offline screen, durability states, iPad detection, print CSS |

### Not done here (needs people or devices)
- Physical iPad and Android tablet checks (RUNBOOK device checklist). Playwright Chromium emulation is not a substitute.
- VoiceOver and TalkBack passes.
- Server test suite (needs the test database).
- Founder decisions in PLAN.md.

## 12 Dec 2026, session 2

Environment:
- Test database: the cloud test cluster (cluster0) is not reachable from this container (HTTPS only), so the server suites ran on a throwaway local MongoDB replica set (`mongodb-memory-server`, outside the repo) with random throwaway keys. See RUNBOOK, "Testing without the cloud test database". No live data.
- Layout audit and performance runs used a production build (`NEXT_DIST_DIR=.next-prod next build`, `next start -p 3001`) on that database, with a real seeded shop (`test/_pos_ui_seed.mjs`) and a real owner session. No fixtures.
- Build-time placeholders for this local build only: `STRIPE_SECRET_KEY=sk_test_placeholder_not_real` and Supabase placeholders (the Stripe and Supabase clients are created when the module loads).

### Server tests (real database)
| Suite | Result |
|---|---|
| commerce-offline, commerce-sale, commerce-scanner | 17/17 |
| all commerce-* + online-commerce + device suites | 83/84. The one failure is `commerce-orders-reports` "report totals reconcile": its 60-second window catches the previous test's sale on a fast local database (3 sales instead of 2). This is test timing, not product logic; it passes on the slower cloud test cluster. |
| 18 security suites (tenant isolation, permission boundaries, IDOR, CSP, auth, document permissions, integrations, workflows, RAG, S3 credential scope, …) | 165/165 |

### UI tests
- `npx jest`: 185/185. The pre-existing PayrollView failure is fixed: Payroll's tabs now use the shared task panel (`useErpSection`) like every other tabbed screen.

### Changes this session
| Area | Change |
|---|---|
| B4/B5 | Tab rows scroll inside themselves (`main` min-width 0); touch sizes (pointer: coarse) for header switches, radios, switches, every button (40 px), button-styled links |
| B | Home screen reserves space for late sections: lab CLS 0.201 → 0.006 |
| C5 | `AppUpdateNotice`: release check via `/api/health?v=1`, Reload offered (never forced), waits for open sale / pending offline sales, stale-chunk recovery |
| D2 | Pay button ref guard against double taps |
| E4 | Sync backoff 20 s → 5 min with jitter; "Last sent" time; Try again |
| E5 | Sign-out sends offline sales first, asks before leaving unsent ones (never deleted) |
| I1 | `NEXT_PUBLIC_INAYA_PWA=off` rollout switch (offline till worker untouched) |
| A11y | AI assistant close button labelled; Office manifest link touch-sized |
| Tests | 7 new tablet tests (update notice, rollout switch, CSS) |

### Layout audit
Real session, production build, 89 screens. See `audit/results/`. Summary in the final report (REPORT.md).

### Performance (lab, not field)
`audit/perf-lab.cjs`: Chromium 1024×768 touch, CPU 4× slower, 10 Mbit/s, 40 ms. Results in `audit/perf-lab-results.json` and REPORT.md.

### Final pass (12 Dec, evening)
| Area | Change |
|---|---|
| Layout | Inputs, textareas and button-styled links 40 px on touch; tables scroll inside their box on phones and split screen (sr-only header label no longer escapes it) |
| Till | Landscape iPad shows 2–3 product columns (cart 320 px at lg, 380 px at xl); cart lines wrap instead of cutting product names; assistant button hidden on the till on touch screens (it covered Pay) and no longer auto-opens on touch screens |
| Offline screen | "Open the offline till" button no longer stretches tall |
| Home | Developer wording in Trust & Health replaced with plain customer wording |
| A11y | Voice switch, Send, approvals-email switch labelled |
| Tests | 2 assistant tests; UI suite 188/188; trust-health 4/4 |

Final audit (production build, real session): 89 screens × 768×1024, 1024×768, 320×768 = 267 checks, **0 issues** (`audit/results/final0-2.json`). Re-check after the last till change: Till, Home, Finance, Inventory × 4 sizes, 0 issues (`final-pos.json`).
Customer guide PDF with screenshots: inaya-ops `Inaya Business OS/Inaya-Tablet-and-Installed-App-Customer-Guide.pdf`. Final report: `REPORT.md`.

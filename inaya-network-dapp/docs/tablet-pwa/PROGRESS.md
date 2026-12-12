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

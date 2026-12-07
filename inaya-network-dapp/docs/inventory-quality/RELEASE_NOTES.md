# Release notes: Quality-Controlled Inventory & Intelligent ATP

SOW: *Inaya Business OS — Quality-Controlled Inventory & Intelligent Available-to-Promise (ATP)*, 7 Dec 2026.
Branch: `main-8783hm`. **Not deployed.** Production rollout needs the owner's explicit approval (SOW §14).

## What changes for users

- **One ATP rule, at every location.**
  - usable = on hand − restricted (quality holds and expired batches);
  - **ATP = usable − reserved**;
  - in-transit and incoming stock are *projected* supply and never ATP.
  - The till, sales orders, the online store, Shopify/WooCommerce pushes, Inaya Connect stock lookups and the stock screens all read the same calculation (`src/lib/stock-control/atp.js`).
  - The guarded writes in `inventory.js` enforce the same expression atomically.
- **Restricted stock is on hand but never sellable, reservable or promisable.** The statuses are:
  - INSPECTION;
  - RETURN_INSPECTION;
  - QUALITY_HOLD;
  - QUARANTINED;
  - DAMAGED;
  - REJECTED;
  - EXPIRED.
- **Inspections.**
  - **Where they come from:**
    - Purchase receipts under a required policy arrive INSPECTION (blocking) or usable with an inspection opened (non-blocking).
    - Customer returns can be inspected: an INSPECT disposition, or every RESTOCK when *returns require inspection* is on.
    - Transfers can be inspected: the *inspect transfers* setting, or a TRANSFER policy.
  - **Decisions:**
    - Full or partial accept / reject / hold / damaged / quarantine, in any mix.
    - Reason (defect) codes, notes, checklist, sample size, and evidence document IDs (checked against the company's Documents).
    - Decisions are idempotent and protected by a version guard.
  - **Sampling:** a policy can sample (percent or size). A passed sample never releases the rest automatically: every unit's disposition is explicit.
  - **Second approval:**
    - Always, or above a stock value.
    - The accepted units wait in their hold until a *different* quality manager approves them. Self-approval is refused.
- **Holds after receipt.**
  - A quality manager can place, release or reclassify holds, with a reason.
  - Orders whose reservations now exceed usable stock are listed as **at risk** and alerted. Nothing is cancelled automatically.
- **Reversal.** Any status decision can be reversed **once** with a compensating movement (`rev:<id>`). History is never rewritten.
- **Disposal is manual:**
  - a write-off, or EXPIRY_WRITE_OFF for expired stock;
  - or a supplier return drafted *from the hold* (`fromStatus` on the return line).
- **Expiry.**
  - FEFO never picks an expired batch.
  - ATP excludes expired batches immediately, even before the sweep runs.
  - The 15-minute commerce cron puts them on an EXPIRED hold per batch. It is idempotent.
- **Order promise check** (`POST /api/orgs/stock/atp/promise`). For each line it returns:
  - requested quantity, converted to stock units;
  - ATP and shortfall;
  - why stock is unavailable (awaiting inspection, on hold, rejected or damaged, expired, reserved);
  - other branches the user may see that have ATP, with a transfer caveat;
  - the backorder basis: the next PO and its date, with confidence SCHEDULED / OVERDUE / NO_DATE, or NO_SUPPLY_SCHEDULED.
- **Promise override.**
  - With the feature on, confirming a sales order as a backorder above ATP needs a supervisor, a commerce or quality manager, or the owner/admin, plus a reason.
  - It is recorded (`q_override`) and audited.
  - An order that can't be promised raises a deduplicated alert.
- **Alerts** (`quality.inspection`, `quality.alerts`). They go to quality managers and the owner/admins; inspection notices also reach inspectors.
  - **Triggers:**
    - inspections waiting longer than N hours;
    - second approvals pending;
    - high-value stock on hold;
    - expiry;
    - orders at risk;
    - repeated supplier rejections over a 90-day rate;
    - ATP at or below the reorder level;
    - reservations older than N days.
  - **Deduplication** happens through `q_alert` keys plus the notification router's dedupe key.
- **Reports.** They are branch-scoped and paginated (50 per page), and inspection-dated reports are limited to one year per query.
  - **Available reports:**
    - stock by status;
    - inspections and workload;
    - holds by age;
    - rejected / damaged / expired;
    - supplier quality;
    - blocked and at-risk orders;
    - incoming supply;
    - branch comparison;
    - quality history (with Reverse).
- **Reconciliation** (read-only):
  - ledger vs balances, batches, reservations and holds;
  - inspection counters vs the STATUS_CHANGE movements;
  - Inaya ATP vs the quantity last pushed to each connected channel.
  - The only repair path is the existing audited rebuild from the ledger, which now also rebuilds holds.
- **Roles.**
  - `org_members.qualityRole` is `inspector` or `manager`, with templates *Quality inspector* and *Quality manager*.
  - Owners and admins are quality managers.
  - A policy can require a manager to inspect.
  - Branch scope (`locationIds`) applies to every read and write.

## Data model (no new collections; Atlas is at its limit)

- **`stock_levels`** gains:
  - `holds.{STATUS}` (per-status held quantity);
  - `held` (their total).
- **`stock_lots`** gains the same `holds` / `held` fields, so batches are held per batch.
- **`stock_movements`** gains:
  - a new `STATUS_CHANGE` type: `delta` 0, plus `quantity`, `fromStatus`, `toStatus`, `heldDelta`, `heldAfter`;
  - `intoStatus` / `fromStatus` on receipts, returns, transfers, write-offs and supplier returns;
  - `inspectionId`;
  - `approvalRef`.
- **`calendar_records`** gains these kinds:
  - `q_settings`;
  - `q_policy`;
  - `q_inspection` (numbered QI-00001);
  - `q_override`;
  - `q_alert`.
- **Indexes** are partial, so they only cover quality documents. They are created lazily by `ensureQualityIndexes()`:
  - `calendar_records{orgId,kind,status,receivedAt}` for `q_inspection`;
  - unique `{orgId,kind,key}` for `q_alert`;
  - `stock_movements{orgId,inspectionId}`;
  - `stock_levels{orgId,held}` where held > 0.

## Migration and rollback

- **No backfill.** Existing stock stays usable: `held` is absent, which reads as 0.
- **Rollout:**
  - `FEATURE_QUALITY_ATP` is a per-company paid add-on, switched on by Inaya (`orgs.features.FEATURE_QUALITY_ATP`).
  - When it is off, receipts, returns and transfers behave exactly as before, and quality writes are refused with `QUALITY_NOT_ENABLED`.
- **Changes for every company, flag or not.** These are corrections:
  - FEFO and sales skip expired batches;
  - ATP no longer counts in-transit or incoming stock (shown as *projected*);
  - the free-stock formula is unified.
- **Rollback:**
  - Switch the flag off for the company. Existing holds stay in place, so nothing becomes sellable unexpectedly.
  - Held stock can still be released or disposed of by a manager after re-enabling.
  - A code rollback is safe: older code ignores `holds` / `held`. Held units would then count as usable again, so release or dispose of them first.

## API (`/api/orgs/stock/...`)

- **Promise check:** `POST atp/promise`.
- **Inspections:**
  - `GET quality/inspections`;
  - `GET quality/inspections/{id}`;
  - `POST quality/inspections/{id}/decide`;
  - `POST quality/inspections/{id}/approve | decline`.
- **Policies:**
  - `GET quality/policies`;
  - `POST quality/policies`;
  - `PUT quality/policies/{id}`;
  - `POST quality/policies/{id}/deactivate`.
- **Settings:** `GET | PUT quality/settings`.
- **Holds:**
  - `POST quality/status`;
  - `POST quality/movements/{id}/reverse`;
  - `POST quality/dispose`.
- **Reports and checks:**
  - `GET quality/reports/{summary|inspections|holds|restricted|suppliers|blocked|incoming|branches|history}`;
  - `GET quality/at-risk`;
  - `GET quality/reconcile`;
  - `GET quality/me`.
- **Availability:** `GET availability` is now branch-scoped and returns `holds`, `restricted`, `usable`, `atp`, `atRisk`, `projected`, plus a separate `companyWide` block.

## UI

- **Inventory → Availability:**
  - columns on hand, restricted (expandable breakdown), usable, reserved, ATP, at risk, in transit, incoming, backordered, projected;
  - company-wide totals shown separately.
- **Inventory → Quality** (new tab):
  - **Inspections:** queue, decision form, approvals and history.
  - **Holds:** by age, orders at risk, place / release / reclassify / dispose.
  - **Reports:** filters and pagination.
  - **Managers only:** policies and settings, plus reconciliation.
- **Accessibility:** tables have captions and column scopes, and tabs, dialogs and form controls are labelled.

## Changed files

- **New:**
  - `src/lib/stock-control/atp.js`;
  - `src/lib/stock-control/quality.js`;
  - `test/quality-atp.test.mjs`;
  - `docs/inventory-quality/*`.
- **Ledger:**
  - `src/lib/inventory.js` (status buckets, STATUS_CHANGE, changeStockStatus, guarded expressions, reconcile and repair of holds);
  - `src/lib/inventory-lots.js` (lotTakeable, FEFO modes, applyLotStatus).
- **Integrations:**
  - `src/lib/purchase-order-workflow.js`;
  - `src/lib/commerce/returns.js`;
  - `src/lib/sales-orders.js`;
  - `src/lib/stock-control/transfers.js`;
  - `src/lib/stock-control/purchasing.js`.
- **Channels:**
  - `src/lib/online/public.js`;
  - `src/lib/online/channels.js`;
  - `src/lib/connect/tools.js`;
  - `src/lib/stock-control/availability.js`.
- **Platform:**
  - `src/lib/featureFlags.js`;
  - `src/app/api/orgs/features/route.js`;
  - `src/lib/notify/router.js`;
  - `src/lib/workforce/scope.js`;
  - `src/app/api/cron/online-commerce/route.js`;
  - `src/app/api/orgs/stock/[[...path]]/route.js`.
- **UI:**
  - `src/components/business/StockControlViews.js`;
  - `src/components/business/InventoryView.js`.
- **Test updated:** `test/stock-control.test.mjs`. In-transit stock is now *projected*, not ATP, as §4.9 requires.

## Test evidence (cloud test database, 7 Dec 2026)

- **`test/quality-atp.test.mjs`: 13 of 13 pass.** Coverage:
  - §10.1 formula;
  - Scenario A: blocking receipt, partial decision, idempotent retry, till refuses held stock, reconcile clean;
  - Scenario B: sampling, second approval, self-approval refused;
  - Scenario C: hold after reservation, at-risk orders listed and not cancelled, invalid transitions refused, reverse once, release;
  - Scenario D: inspected returns, write-off of damaged stock;
  - Scenario E: expired batch excluded, FEFO skips it, sweep idempotent, manual expiry write-off;
  - Scenario F: branch scope, per-location ATP, promise check with alternatives and backorder basis;
  - §10.4 override role and reason;
  - §10.5 channel ATP equals the stock screen;
  - §10.6 concurrent decisions and holds can't over-release;
  - §10.7 transfers arrive DAMAGED or INSPECTION;
  - reports;
  - feature off.
- **Regression across 20 inventory, commerce and stock suites, plus the new one: 142 tests, 132 pass.**
  - The 10 failures are the same ones the baseline had before this work: online-payment providers and other environment-dependent tests.
- **`next build`: compiles successfully.**
  - Page-data collection stops at routes that need production secrets (Stripe key, MongoDB URI). Those exist only on Vercel.

## Discovery gaps: closing check

Gap numbers refer to "Gaps against the SOW" in `DISCOVERY_AND_PLAN.md`.

| Gap | Covered by |
|---|---|
| 1. There is no status inside a location | `holds` buckets on levels and batches, plus STATUS_CHANGE |
| 2. There is no inspection workflow, policy, inspector, evidence, partial decision or reversal | `quality.js` and the Quality tab |
| 3. Free stock is computed in 6 places | Everything selling or reserving goes through `atp.js` and the guarded writes. That covers the till, orders, kits, the online store, channels, availability and Inaya Connect. Low-stock flags (insights, AI tools, hospitality stock, reports, menu availability) now use usable stock. Valuation and counts stay physical by design. |
| 4. Current ATP wrongly includes incoming POs and in-transit stock | ATP no longer includes them; they are reported as *projected* |
| 5. Expired lots are sellable | FEFO skips expired batches, ATP excludes them, and the sweep holds them |
| 6. Returns can go straight back to the shelf | The INSPECT disposition and the *returns require inspection* setting |
| 7. A hold doesn't surface the orders it affects | At-risk orders are listed and alerted, and nothing is cancelled |
| 8. Reconciliation has no hold or inspection totals | `holdIssues`, `inspectionIssues` and `channelIssues` |
| Missing quality role | `qualityRole` in Manage users (WorkforceView), with templates |

## Known limitations

- **The promise check is per location.** Stock at another branch is offered only as an alternative that must be transferred first. It is never pooled.
- **Holds-by-age** replays hold movements per location and status. An age is the time since the bucket last went from empty to non-empty.
- **The expiry sweep** covers companies with the flag stored on the company document. A global environment-variable ON does not add companies to the sweep; their expired stock is still excluded from ATP at read time.
- **Offline POS** rules are unchanged. Offline sales sync through the same guarded movements, so held stock still can't be sold when they sync.

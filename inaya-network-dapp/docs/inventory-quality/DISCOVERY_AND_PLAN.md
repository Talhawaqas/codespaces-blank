# Quality-Controlled Inventory & ATP: discovery report and design

SOW: *Inaya Business OS: Quality-Controlled Inventory & Intelligent Available-to-Promise (ATP)* (received 7 Dec 2026).
This file covers SOW Phase 1 (inspect, do not modify) and Phase 2 (design). Status and test evidence are in `RELEASE_NOTES.md`.

## 1. What exists today (read from the code, 7 Dec 2026)

| Area | Source of truth | Notes |
|---|---|---|
| Products, kits, units, lots and serials | `products` (`productType`, `kitComponents`, `trackLots`, `trackSerials`, `unit`), `src/lib/inventory-units.js` (`stockUnitsFor`: purchase units to stock units) | Kits have no stock of their own. Units of measure are converted at the purchase-order line. |
| Stock ledger | `stock_movements`, append-only and written only by `recordStockMovement` (`src/lib/inventory.js`) | Uses a transaction, a guarded decrement, an idempotency key and reasoned negative-stock overrides. Has `reversesMovementId` and `approvalRef`. |
| Balances | `stock_levels` {quantity, reserved}, `stock_lots` {quantity, expiryDate} | Caches of the ledger. `reconcileStockLevels` compares them with the ledger (read-only, or repairs from the ledger). |
| Reservations | `stock_levels.reserved` + RESERVATION / RESERVATION_RELEASE events (delta 0) | Callers: sales orders (`sales-orders.js`), approved transfers, Manage Orders job parts, online orders. Reserved stock leaves only through its order (`consumeReserved`). |
| Warehouses, branches, transfers | `warehouses`; transfers are `calendar_records` kind `i_transfer` (REQUESTED → APPROVED [reserved] → DISPATCHED [in transit] → RECEIVED) | Branch scoping: `workforce/scope.js` (`memberLocations`, `scopeFilter`) and `workforce/branchGuard.js`. |
| Purchase orders and goods receipt | `purchase-order-workflow.js receivePurchaseOrder` | Guards against over-receipt and concurrent receipts. Damaged units go to the company quarantine warehouse. Lots and expiry are captured. Supplier returns: `stock-control/purchasing.js` (SUPPLIER_RETURN on send). |
| Quality | **Partial.** Only a *quarantine warehouse* (`c_settings.quarantineWarehouseId`), used for damaged PO receipts, POS returns marked QUARANTINE, and damaged transfer receipts | No inspection workflow, no hold status inside a location, and no policies. Quarantine stock counts as on hand at that "warehouse". |
| Sales orders | `sales_orders` (channel ≠ POS). Confirm reserves stock, with an optional backorder. Fulfil = ISSUE with consumeReserved. Returns: RESTOCK / DAMAGED (write-off) / NON_RESTOCKABLE | `stockShortfalls` computes free stock = quantity − reserved. |
| POS | `commerce/sale.js` (SALE movements inside one transaction), `commerce/returns.js` (RESTOCK / QUARANTINE / …), offline selling `commerce/offline*.js` (the server re-validates each synced sale; conflicts are flagged, never silently fixed) | The guarded decrement makes the till take only free stock. |
| Shopify / WooCommerce / native store | `online/channels.js` (`freeQty` = quantity − reserved − buffer), `online/public.js` (storefront stock), `online/orders.js` (idempotent order import with reservation) | Each of these three has **its own copy** of the free-stock formula. |
| Availability report | `stock-control/availability.js` | **Inconsistent with the SOW:** "ATP = available + in transit + incoming − backordered" counts unreceived POs and in-transit stock as current ATP. |
| Accounting | `ledger.js` (POS_SALE and others). Moving-average cost in `recordStockMovement` | Unchanged by this SOW. |
| Permissions | owner/admin (`canManageOrg`), department access, `commerceRole`, `financeRole`, `hrRole`, `supportRole`, branch `locationIds`; the Manage users screen (`workforce/scope.js updateUser`, audited) | There is no quality role. |
| Audit | `logOrgActivity` (`org_activity_log`) plus the movement ledger | |
| Notifications | `notify/router.js notifyEvent` (per-user channel preferences, in-app dedupe) | |
| Jobs | `/api/cron/online-commerce` every 15 minutes (also handles the commerce sweeps) | |
| Feature flags | `featureFlags.js` (`FEATURES`, per-company `org.features`, env on/off) | |
| Storage constraint | Production Atlas is at 500/500 collections | **No new collections.** Configuration and records go in `calendar_records` by `kind`. |

### Gaps against the SOW
1. There is no status inside a location: everything on hand (except the quarantine warehouse) is sellable.
2. There is no inspection workflow, policy, inspector, evidence, partial decision or reversal.
3. Free stock is computed in 6 places (`inventory.js` guards, `reserveStock`, `sales-orders.js` ×2, `online/channels.js`, `online/public.js`, `availability.js`).
4. Current ATP wrongly includes incoming POs and in-transit stock.
5. Expired lots are sellable: FEFO allocates expired batches first.
6. Returns can go straight back to the shelf with no inspection-pending state.
7. Placing a hold has no way to surface the orders it affects.
8. Reconciliation has no hold or inspection totals.

## 2. Design: the smallest safe extension

**Principle:** the ledger stays the truth. A quality status is a *bucket inside a stock level*, changed only by ledger movements. There is no second balance system and no new collection.

### 2.1 Data model
- `stock_levels.holds` = { INSPECTION, QUALITY_HOLD, REJECTED, DAMAGED, QUARANTINED, RETURN_INSPECTION, EXPIRED } and `stock_levels.held` = their sum. Both are absent (0) on existing records, so existing stock stays available: this is the documented safe default (SOW 6.8).
- `stock_lots.holds` / `held`: the same buckets per lot for lot- and serial-tracked products, so restrictions keep lot and serial traceability.
- `stock_movements` changes:
  - new event type **STATUS_CHANGE** (delta 0, `quantity`, `fromStatus`, `toStatus`, `heldDelta`, `lots`, `inspectionId`, `reason`, `reversesMovementId`);
  - receipts and returns may carry `intoStatus`;
  - disposals (WRITE_OFF, SUPPLIER_RETURN, EXPIRY_WRITE_OFF) may carry `fromStatus`.
  
  Each of these also moves the bucket in the same transaction.
- `calendar_records` kinds:
  - `q_policy`: inspection policies;
  - `q_inspection`: inspection records with lines, decisions, sample, checklist, evidence and approvals;
  - `q_override`: promise overrides;
  - `q_alert_state`: alert dedupe.
- Partial indexes on `calendar_records`, plus one index on `stock_movements` {orgId, inspectionId} (partial).
- **Rollback:** the new fields default to 0. Turning the feature off stops new holds from being created, but existing holds keep being enforced, so balances and reservations never become inconsistent. Removing the code means dropping the new fields (`$unset holds, held`) only after every hold has been released or disposed.

### 2.2 One formula (`src/lib/stock-control/atp.js`, used by every channel)
```
physical on hand   = stock_levels.quantity
restricted (held)  = Σ holds  (+ expired lots not yet swept to EXPIRED)
usable             = on hand − restricted
reserved           = stock_levels.reserved
ATP (now)          = max(0, usable − reserved)          ← the ONLY number any channel may promise
at risk            = reserved − usable when positive  (orders holding stock that is no longer usable)
projected (dated)  = ATP + in transit + incoming POs (with expected dates) − backorders ← labelled "projected", never "available"
```
The guards in `inventory.js` (sale, issue, transfer, reservation) enforce the same expression atomically: `quantity − reserved − held ≥ q`. `atp.js` is the single read-side implementation. It is used by sales orders, the POS catalogue, online channels, the storefront, the availability screen and the promise check. It works in batches (one query per collection per request, no N+1).

### 2.3 Status transitions (validated on the server)
| From → To | Who |
|---|---|
| INSPECTION / RETURN_INSPECTION → AVAILABLE, REJECTED, QUALITY_HOLD, DAMAGED, QUARANTINED | quality inspector (proposes) / manager (approves where the policy requires) |
| AVAILABLE → QUALITY_HOLD, QUARANTINED, DAMAGED | quality manager (reason required) |
| QUALITY_HOLD / QUARANTINED → AVAILABLE, REJECTED, DAMAGED | quality manager |
| DAMAGED → REJECTED (or AVAILABLE after repair, with a reason) | quality manager |
| REJECTED / DAMAGED / EXPIRED / QUARANTINED → out of stock | only through a disposal: supplier return or a manual write-off, each with a reason |
| AVAILABLE → EXPIRED | the automatic expiry sweep (system) |
| any decision → its reverse | quality manager. A compensating STATUS_CHANGE with `reversesMovementId`. Each movement can be reversed once only. |

A decision can never move more than the bucket holds (guarded `$inc`). Repeated clicks and retries are deduplicated by an idempotency key.

### 2.4 Workflows
- **Goods receipt:** `receivePurchaseOrder` resolves the policy (most specific wins: product → supplier → category → all). If inspection is required and blocking, the RECEIPT is posted `intoStatus: INSPECTION` and a `q_inspection` (QI-xxxxx) is opened with the PO, supplier, receiver, lots and packing-slip document. If inspection is not required, today's flow is unchanged. Inspection never touches supplier bills or payments.
- **Inspection:** full or partial decisions (accept / reject / hold / damaged / quarantine) with reason codes, notes, a checklist, a sample size and evidence document ids. Sampling records the inspected sample but **every unit's disposition is explicit**: nothing is inferred as passed. When the policy requires a second approval (always, or above a stock value), an accepted quantity waits as PENDING_APPROVAL until a *different* user with the approver role approves it.
- **Returns:** POS returns and sales-order returns get the disposition `INSPECT` (RETURN `intoStatus: RETURN_INSPECTION` + an inspection). The setting `returnsRequireInspection` turns RESTOCK into INSPECT.
- **Transfers:** a damaged transfer receipt can go to a DAMAGED hold at the destination. The policy `inspectTransfers` receives transfers `intoStatus: INSPECTION`. In-transit stock stays separate and is never available at the destination before receipt.
- **Holds after receipt:** place / remove a hold on available stock. If reservations now exceed usable stock, the affected orders are listed as **at risk**, the managers are alerted, and nothing is silently cancelled (Scenario C).
- **Order promise:** `POST stock/promise` returns requested vs ATP per line with the reasons (to users who can see them), alternative branches the user may use, a backorder option with its supply basis (the next PO and its date, or "no supply scheduled"). Confirming above ATP needs an explicit backorder **with a reason, by a supervisor/manager/owner** (recorded as `q_override` + activity log). An override can only create a backorder. It can never reserve restricted stock: the guard has no bypass.
- **POS / offline:** the till's guarded SALE movement excludes held stock. Offline sales re-validate on sync, and a held-stock conflict is flagged for a manager, as for any oversell.
- **Shopify / Woo / storefront:** they publish `atp.js` sellable quantities minus the channel buffer. Order import, idempotency, sync logs and loop prevention are unchanged.
- **Expiry sweep** (in the existing 15-minute commerce cron): expired lots not on hold become EXPIRED holds (STATUS_CHANGE by system). FEFO skips held and expired batches for sales.
- **Alerts** (deduped, per-user preferences, new events `quality.*`):
  - inspection pending past N hours;
  - high-value hold;
  - repeated supplier rejections;
  - order cannot be promised;
  - ATP below reorder level;
  - channel sync failed (existing);
  - stock expired;
  - reservation at risk.
- **Reports** (paginated, date-bounded, filtered by company, branch, product, category, supplier, status and date):
  - on hand vs usable vs reserved vs ATP;
  - awaiting inspection (quantity and value);
  - holds by age;
  - rejected / damaged / quarantined;
  - inspection workload;
  - supplier quality trends;
  - orders blocked or at risk;
  - incoming (kept separate);
  - branch comparison.
- **Reconciliation** (read-only by default), extending `reconcileStockLevels`:
  - holds vs ledger;
  - lot holds vs level holds;
  - received vs disposed per inspection;
  - reservations vs orders;
  - Inaya ATP vs the last quantity pushed to each channel.

### 2.5 Permissions
New `qualityRole` on members: `inspector` or `manager`. It is editable in Manage users, with templates "Quality inspector" and "Quality manager". Owners and admins are quality managers.

| Action | Who |
|---|---|
| View status | any member with access to the branch |
| Receive goods | existing PO rights |
| Inspect | inspector or manager |
| Release, reject, place or remove a hold, reverse, dispose | manager |
| Configure policies | manager |
| Override a promise | commerce supervisor or manager, or owner/admin |
| See other branches | existing branch scope |

Separation of duties: the same person cannot inspect and approve when the policy requires a second approval. Every action is audited with the actor, branch, before/after quantities, reason, source transaction and idempotency/correlation id.

### 2.6 Rollout
`FEATURE_QUALITY_ATP` (per company, off by default; Inaya turns it on).
- **Off:** no new holds, policies or inspections, and the existing behaviour is unchanged. The ATP correction (incoming is no longer counted as current ATP) applies to everyone, because it fixes a wrong label.
- **On:** policies apply at receipt, return-inspection settings apply, and backorder overrides need a reason and role.

Pilot on the founder company first. Owner approval is needed before any wider release.

## 3. Files expected to change
- `src/lib/inventory.js`: holds, guards, STATUS_CHANGE, reconciliation.
- `src/lib/inventory-lots.js`: FEFO skips held and expired lots; lot holds.
- `src/lib/stock-control/atp.js` (new): the single availability/ATP service and the promise check.
- `src/lib/stock-control/quality.js` (new): policies, inspections, decisions, approvals, holds, reversal, disposal, sweep, alerts, reports, reconciliation.
- `src/lib/stock-control/availability.js`: delegates to atp.js and labels the projected figures.
- `src/lib/purchase-order-workflow.js`: receive into inspection.
- `src/lib/sales-orders.js`: promise, override, return INSPECT.
- `src/lib/commerce/returns.js`: INSPECT disposition.
- `src/lib/stock-control/transfers.js`: damaged to hold, inspect transfers.
- `src/lib/stock-control/purchasing.js`: supplier return from REJECTED.
- `src/lib/online/channels.js`, `src/lib/online/public.js`: use atp.js.
- `src/lib/workforce/scope.js`: `qualityRole` and its templates.
- `src/lib/featureFlags.js`: the flag.
- `src/lib/notify/router.js`: `quality.*` events.
- `src/app/api/orgs/stock/[[...path]]/route.js`: endpoints.
- `src/app/api/cron/online-commerce`: sweep and alerts.
- `src/components/business/StockControlViews.js` (+ Quality view): breakdown, inspections, holds and reports UI.
- `test/quality-atp.test.mjs`: SOW §10 and §11 scenarios A–F.

## 4. Owner decisions assumed (can be changed)
1. Existing stock without quality data stays available. Nothing is blocked retroactively.
2. Reservations on confirmed orders do not expire automatically, because automatic cancellation is out of scope. Orders still unshipped after `reservationAlertDays` (default 14) raise an alert. Bank-transfer holds on online orders keep their existing timeout.
3. A hold that leaves an order short does not cancel the order. The order is flagged as at risk for review.
4. A backorder above ATP needs a supervisor/manager/owner and a reason (only when the feature is on).
5. Offline POS keeps its current rules (cash only, re-validated on sync).

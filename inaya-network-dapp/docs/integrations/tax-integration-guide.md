# Tax integration guide

- Prepare (every country): VAT/sales-tax draft from Inaya's POS sales (net/tax per line, voided and gift cards excluded), refunds dated in the period, issued invoices (total - subtotal) and approved expenses; adjustments with reasons; CSV/JSON export.
- UK HMRC VAT: connect with "Sign in with HMRC" (VRN + HMRC login). Obligations, liabilities and payments sync. Filing: request approval (maker) -> a different owner/admin/Finance Controller/Finance manager clicks Approve and file (checker) after seeing VRN, period and net VAT; approval bound to a SHA-256 of VRN + period + nine boxes; filed once; HMRC receipt (form bundle number) stored. Timeout = UNKNOWN: use Check status with HMRC; never resent automatically. HMRC DUPLICATE_SUBMISSION is reported as already filed.
- Environment: HMRC sandbox until the registered company gets production credentials (after March 2027). Inaya never pays tax.
- Known gap: Inaya expenses don't store reclaimable VAT; box 4 is entered as an adjustment.

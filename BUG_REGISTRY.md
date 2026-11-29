# Bug Registry

Status: FIXED (merged) · FIXED (pending merge) · OPEN.

| # | Severity | Symptom | Root cause | Fix | Status |
|---|---|---|---|---|---|
| B1 | Critical | "Missing required ledger account (SALES_MAIN)" on Purchase | `buildVoucherJournalLines` resolved every system account for every voucher type, and fell back to "first account in category" | Lazy, per-type, strict `systemCode` lookup (`chartOfAccounts.ts`); sales and purchase eligibility rules | FIXED (PR #1) |
| B2 | Critical | Purchase Account dropdown empty | System accounts were provisioned only when a business had zero accounts | Idempotent `ensureChartOfAccounts` on every load; Repair button | FIXED (PR #1) |
| B3 | Critical | Sales/Purchase "not saving": permission denied | Rules for the full voucher document exceeded Firestore's 1000-expression limit (all users); member sequence update also exceeded it | Budget-aware `isValidVoucher`, sequences fast path, cheaper account permission helpers; emulator-verified | FIXED (PR #1, rules deployed) |
| B4 | High | 8 original system accounts reported missing | Legacy account docs without `businessId` were hidden by `businessId`-only listeners (the business profile is stamped `migrationVersion: 2` by default) | Merge `businessId` + legacy `userId` queries; stamp `businessId` during repair | FIXED (PR #2) |
| B5 | High | Same 8 still missing after B4 | Docs at canonical ids with neither matching `businessId` nor `userId`; repair skipped them silently | Repair reads system accounts by id, re-links per document, reports failures | FIXED (pending merge, PR #3) — awaiting confirmation on live data |
| B6 | High | Cash/bank purchase or sale always hit Cash | Engine ignored the selected account for partyless trades | Use the selected cash/bank account | FIXED (PR #1) |
| B7 | Medium | Paid 600 on a 500 bill silently became 500 | `Math.min(grandTotal, paid)` in forms and service | Validation message; record the excess as an advance payment | FIXED (PR #1) |
| B8 | Medium | Double click could post twice | No idempotency on the forms | Deterministic voucher id from a per-form idempotency key, checked in the transaction | FIXED (PR #1) |
| B9 | Medium | Accounts with postings could be hard-deleted | No reference check | Reference check, plus Deactivate instead of delete | FIXED (PR #1) |
| B10 | Medium | Cash paid for inventory shown as Investing; tax on trade invoices pushed payments into Financing | Cash-flow classifier | Treat inventory, receivables and tax as operating | FIXED (PR #1) |
| B11 | Low | Inviting a **Viewer** through the Cloud Function failed | `VALID_ROLES` in `functions/src/index.ts` omitted `Viewer` | Added Viewer (and Manager); **functions must be redeployed** | FIXED (this branch) |
| B12 | Low | New businesses defaulted to USD | Hard-coded default in `createNewBusiness` | Default PKR | FIXED (this branch) |
| B13 | Medium | Stock in/out/adjustments do not post to the ledger | `recordStockMovement` wrote no journal entry and computed stock from a stale screen copy | Transaction re-reads live stock; posts Inventory ↔ Inventory Adjustment at cost when the user can post journals | FIXED (feat/inventory-ledger-and-modules) |
| B14 | Low | Date format setting (DD-MM-YYYY) not applied | `formatDateDisplay` never used | `useFormatDate()` hook + export formatting; default DD-MM-YYYY | FIXED (feat/inventory-ledger-and-modules) |
| B15 | Low | Delivery challan does not move stock | Not implemented | — | OPEN |

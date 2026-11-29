# Implementation Plan

Order follows the brief: audit → critical backend → accounting engine → Sales/Purchase → remaining modules.

## Phase 1 — Audit ✅
`PROJECT_AUDIT.md`, `DATABASE_ARCHITECTURE.md`, `BUG_REGISTRY.md`.

## Phase 2 — Critical backend ✅ (PR #1, #2; PR #3 pending merge)
- Chart of Accounts: 21 system accounts, idempotent creation, linking of existing accounts, health report, Repair button.
- Firestore rules: expression-budget fixes, system-account protection, journal-line validation; emulator test suite (`tests/firestore-rules`, 50+ checks).
- Account create/edit/deactivate/delete with read-back verification.
- Legacy and hidden account recovery (B4, B5).

## Phase 3 — Accounting engine ✅
- Strict double entry, minor-unit arithmetic, balanced-line assertion.
- Perpetual inventory: Dr Inventory on purchase, COGS at product cost on sale, reversal on returns; reports reconcile legacy periodic data.
- Atomic postings with idempotency; live verification of every referenced account.

## Phase 4 — Sales & Purchase ✅
- Purchase account selection (Inventory / Purchase / expense / asset), cash/bank/credit purchases, bank sales, overpayment validation, return linkage to the original account.

## Phase 5 — Remaining modules (this branch: partial)
Done: Manager role, Viewer role in Cloud Functions, PKR default, report date presets, more automated tests.

Open, in priority order (see `NEXT_STEPS.md`):
1. Post stock in/out/adjustments to the ledger (Inventory ↔ Inventory Adjustment) — B13.
2. Apply the date-format setting everywhere dates are shown (DD-MM-YYYY) — B14.
3. Supplier/customer advance allocation screen (apply an advance to a later bill/invoice).
4. Recurring expense generator; day-end cash closing.
5. Delivery challan stock movement; per-warehouse quantities and transfers.
6. Full Urdu translation of remaining hard-coded strings.
7. Attachment upload to Firebase Storage (service already exists).
8. Browser-level end-to-end tests (Playwright) including mobile viewport checks.

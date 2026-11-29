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

## Persistent checklist (resume from the first unchecked item)

- [x] P1 Firebase/DB reliability — rules budget, legacy/hidden account recovery, emulator suite
- [x] P2 Chart of Accounts — idempotent repair, health report, Manager role
- [x] P3 Accounting engine — stock in/out/adjust/count/damaged post Inventory ↔ Inventory Adjustment at cost, in one transaction with a live stock re-read (B13); verified unit + emulator
- [x] P4 Sales/Purchase — apply customer/supplier advances to open invoices/bills (derived availability, `advance_applied` allocation, no cash/ledger impact); verified unit + emulator
- [x] P5 Parties — due date auto-filled from party payment terms (Net 30, N days, Due on receipt, COD) until edited; verified unit
- [ ] P6 Inventory — delivery challan stock (B15) — DEFERRED: needs owner decision; invoices converted from a challan already move stock + COGS, so challan stock-out would double-count unless conversion skips it
- [x] P7 Cash/bank/expenses — recurring expenses generated as pending (idempotent, no month-end drift); day-end cash closing (over/short journal); verified unit + emulator
- [x] P8 Reports — business date format (default DD-MM-YYYY) applied to all on-screen document/ledger dates and PDF/WhatsApp exports (B14); verified unit
- [ ] P9 UX — Urdu strings, attachment upload

# Test Report — 2026-11-29

Environments: unit tests (Node + tsx, pure accounting engine); Firestore **emulator** with the
project's real `firestore.rules` (separate test businesses, no production data). No browser-level
test was run.

Totals: **32/32** posting & accounting unit checks, **11/11** RBAC/security unit checks,
**51/51** Firestore emulator checks; `tsc --noEmit` clean; `vite build` succeeds.

| # | Brief test | Result | Evidence / reason |
|---|---|---|---|
| 1 | Account creation and persistence | PASS (rules + emulator) / BLOCKED (live) | Emulator: create → read back → list by business; app reads back from server before reporting success. Live-site refresh not observed by me. |
| 2 | Sales invoice creation | PASS | Postings: credit/cash/bank sales credit SALES_MAIN; tax, discount and COGS lines balanced. Full 9-document posting batch accepted by rules (owner and team member). |
| 3 | Purchase bill creation | PASS | Credit 500 → Dr Inventory 500 / Cr Supplier 500; cash → Cr Cash; bank → Cr selected Bank; never touches SALES_MAIN. |
| 4 | Customer receipts | PASS | Dr Bank / Cr Customer. |
| 5 | Supplier payments | PASS | Dr Supplier / Cr Cash. |
| 6 | Partial payments | PASS | Payable 500 → 300 after 200 → 0 after 300. |
| 7 | Overpayments | PASS (validation) | Bill form rejects paid > total with guidance; a payment voucher beyond the payable leaves a supplier advance (debit balance). Automatic advance allocation: NOT IMPLEMENTED. |
| 8 | Inventory movements | PASS (sales/purchase/returns) · FAIL (GL for manual adjustments) | COGS on sale and reversal on return pass; stock in/out/adjustments don't post journal entries (B13). |
| 9 | Journal entries | PASS | Every voucher type balanced; unbalanced manual journals rejected; rules reject zero or two-sided lines. |
| 10 | Trial balance | PASS | Debits = credits after purchase + sale + COGS. |
| 11 | Profit and loss | PASS | Gross profit 300 on buy 500 / sell 800; legacy periodic data reports exactly as before. |
| 12 | Balance sheet | PASS | Assets = liabilities + equity in perpetual and legacy scenarios. |
| 13 | Firebase permissions | PASS (emulator) | Roles incl. new Manager, system-account protection, voucher validation negatives, sequence fast path. |
| 14 | Multiple-business isolation | PASS (emulator) | Another business's owner cannot read, list or write; outsiders and unauthenticated users denied. |
| 15 | Mobile responsiveness | BLOCKED | No browser automation was available in this environment; layouts exist (bottom nav, `lg:` breakpoints) but were not visually verified. |
| — | Existing data unchanged | PASS (by design + tests) / BLOCKED (live) | Repair only creates missing accounts and stamps `businessId`; never edits balances. I could not read the production database to confirm. |
| — | Missing system accounts on the live business | BLOCKED | Fix B5 is pending merge; needs confirmation on the live site. |

## Not production-ready yet
Critical accounting and rules tests pass, but the live business still shows missing system
accounts until PR #3 is merged and verified. Several modules are partial (see
`PROJECT_AUDIT.md`), and no end-to-end browser test has been run. The application should
not be called production-ready until those items pass.

## Update — branch `feat/inventory-ledger-and-modules`

Totals now: **40/40** posting & accounting unit checks, **11/11** RBAC/security unit checks,
**61/61** Firestore emulator checks (12 suites incl. stock, advances, recurring expenses);
`tsc --noEmit` clean; `vite build` succeeds.

| Item | Result | Evidence |
|---|---|---|
| 8. Inventory movements — manual stock in/out/adjust/count/damaged | PASS (was FAIL) | Posts Inventory ↔ Inventory Adjustment at cost in one transaction with a live stock re-read; balance sheet balances, loss hits P&L once; emulator: owner posts, Inventory Manager quantity-only and cannot write ledger docs |
| 7. Overpayments / supplier advances | PASS (allocation now IMPLEMENTED) | Available advance derived from ledger vs open documents; "Apply" allocates without cash/ledger impact; cannot be refunded |
| Payment terms → due date | PASS | Net N / N days / Due on receipt / COD |
| Recurring expenses | PASS | Drift-free schedule; generated as *pending* at deterministic ids; duplicate creation rejected by rules |
| Day-end cash closing | PASS | Expected = opening + receipts − payments from ledger; over/short journal via postVoucher; one per account per day |
| DD-MM-YYYY dates | PASS | Business setting applied on screen and in PDF/WhatsApp exports |
| Delivery challan stock (B15) | NOT IMPLEMENTED (needs owner decision) | Conversion to invoice already moves stock + COGS; challan stock-out would double count |
| Urdu translation of all screens, attachment file upload | NOT IMPLEMENTED | Next round; upload depends on Firebase Storage being enabled |
| 15. Mobile responsiveness | BLOCKED | No browser automation available |

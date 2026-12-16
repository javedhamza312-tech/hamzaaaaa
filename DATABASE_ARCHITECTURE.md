# Database Architecture — BOOK GENIUS

Firestore (named database `ai-studio-bfa43aec-0b62-4e0a-abc4-c7cab306998d` in project
`quantum-sublime-hflln`), accessed directly from the React client through
`src/services/firestoreService.ts`. Security is enforced by `firestore.rules`
(deploy with `firebase deploy --only firestore:rules`; `firebase.json` targets the named database).

## Tenancy model

```
users/{uid}                                   profile, activeBusinessId
users/{uid}/businessMemberships/{businessId}  index of businesses the user can open
businessInvites/{inviteId}                    pending team invitations
businesses/{businessId}                       business profile, numbering prefixes/sequences
businesses/{businessId}/members/{uid}         role + permission map (RBAC)
businesses/{businessId}/<subcollection>/{id}  all accounting data (below)
```

- **Personal workspace:** `businessId == owner uid` (legacy, created at first sign-in).
- **Additional businesses:** `businessId = biz_…` (created from the business switcher).
- Every data document carries `businessId` and `userId` (author). Lists are queried with
  `where('businessId','==',id)`. Older documents in the personal workspace may lack
  `businessId`; the app also reads them via `where('userId','==',ownerUid)` and the Chart of
  Accounts repair stamps the missing `businessId` onto accounts.

## Business subcollections

| Collection | Purpose | Written by |
|---|---|---|
| `accounts` | Chart of accounts: cash, bank, customers, suppliers, income, expense, assets, liabilities, capital. System accounts carry `isSystem`, `systemCode`, `accountCode`; `isActive` hides an account without deleting history. | `createAccount`, `updateAccount`, `setAccountActive`, `ensureChartOfAccounts` |
| `customers`, `suppliers` | Party master data; each links to its ledger via `accountId` | `createCustomerWithAccount`, `createSupplierWithAccount` |
| `vouchers` | Every financial document: sales, purchase, receipt, payment, journal, contra, returns, credit/debit notes. Holds totals, paid/remaining, status, `journalLines` copy | `postVoucher` (Firestore transaction) |
| `journalEntries` | **The general ledger.** One document per debit or credit line, `voucherId` link. All balances and reports derive from these. | `postVoucher`, reversals, expenses, payments |
| `payments` | Payment/receipt allocations against invoices (incl. advances, refunds) | `postVoucher`, `recordInvoicePayment`, `refundPaymentRecord` |
| `invoiceItems`, `invoiceTaxes` | Normalised line items / tax lines of posted invoices | `postVoucher` |
| `products`, `categories`, `stockMovements`, `warehouses` | Inventory master, per-movement stock ledger, locations | `saveProduct`, `recordStockMovement`, `postVoucher` |
| `expenses` | Expense register (approval workflow); posts a voucher | `recordExpense`, `updateExpenseStatus` |
| `taxRates`, `taxProfiles` | Configurable taxes (no hard-coded rates) | tax settings |
| `quotations`, `estimates`, `proformaInvoices`, `salesOrders`, `deliveryChallans`, `purchaseOrders` | Non-posting commercial documents; convertible to invoices/bills | `saveCommercialDocument`, convert* |
| `recurringInvoices`, `invoiceTemplates` | Recurring rules, print templates | |
| `auditLogs`, `backups` | Audit trail, JSON backups | most writers |
| `invoices`, `transactions` | Legacy collections (rules kept for old data; not written by current code) | — |

## System ledger accounts (`src/lib/chartOfAccounts.ts`)

Created idempotently per business at deterministic ids (`sys_*`). Lookups are by `systemCode` only.

| Code | Id | Category | Account code |
|---|---|---|---|
| CASH_MAIN | sys_cash_main | Cash-in-hand | 1010 |
| BANK_MAIN | sys_bank_main | Bank Accounts | 1020 |
| ACCOUNTS_RECEIVABLE | sys_accounts_receivable | Assets | 1100 (control; customer ledgers hold balances) |
| INVENTORY_MAIN | sys_inventory_main | Assets | 1200 |
| FIXED_ASSETS | sys_fixed_assets | Assets | 1500 |
| ACCOUNTS_PAYABLE | sys_accounts_payable | Liabilities | 2010 (control; supplier ledgers hold balances) |
| TAX_PAYABLE | sys_tax_payable | Liabilities | 2100 (input & output GST, net) |
| LOANS_PAYABLE | sys_loans_payable | Liabilities | 2500 |
| OWNER_CAPITAL / RETAINED_EARNINGS / DRAWINGS | sys_owner_capital / sys_retained_earnings / sys_drawings | Capital Accounts | 3010 / 3100 / 3200 |
| SALES_MAIN / OTHER_INCOME / DISCOUNT_RECEIVED / OTHER_CHARGES | sys_sales_main / … | Income Accounts | 4010 / 4100 / 4200 / 4300 |
| PURCHASE_MAIN / COST_OF_GOODS_SOLD | sys_purchase_main / sys_cogs | Expense Accounts | 5010 / 5100 |
| OPERATING_EXPENSES / OTHER_EXPENSES / DISCOUNT_ALLOWED / INVENTORY_ADJ | … | Expense Accounts | 6010 / 6100 / 6200 / 6300 |

## Posting map (`buildVoucherJournalLines`, `buildCogsJournalLines`)

| Document | Debit | Credit |
|---|---|---|
| Sales (credit) | Customer | Sales account; Tax Payable; Other Charges |
| Sales (cash/bank) | Selected cash/bank | Sales; Tax |
| Sales of stock items | Cost of Goods Sold (at product cost) | Inventory |
| Purchase (credit) | Inventory / Purchase / expense / asset account; Tax (input) | Supplier |
| Purchase (cash/bank) | as above | Selected cash/bank |
| Paid-on-invoice portion | Supplier (purchase) / cash-bank (sale) | cash-bank / Customer |
| Customer receipt | Cash/Bank | Customer |
| Supplier payment / expense | Supplier or expense | Cash/Bank |
| Discounts | Discount Allowed (sales) | Discount Received (purchases) |
| Returns / credit & debit notes | mirror of the original | |
| Cancel | reversal entry per original line | |

Integrity guarantees: amounts in integer minor units; every voucher's lines must balance
(`assertBalancedLines`); a posting (voucher, ledger lines, stock, payment, sequence, audit log)
commits in one Firestore transaction; deterministic voucher id from an idempotency key prevents
double posting; rules reject two-sided/zero ledger lines and unknown system codes.

## Inventory valuation

Products keep `currentStock` and `purchaseRate`; `stockMovements` record each in/out with rate.
Reports value stock by weighted average (qty × purchaseRate) or FIFO layers
(`computeInventoryValuation`). Purchases of stock items post to the Inventory ledger (perpetual);
legacy purchases through the Purchase Account are reconciled in reports so stock is never
double-counted.

## Rule-evaluation budget

Firestore evaluates at most 1000 expressions per request. Large validators previously made
every full voucher write fail. After any rules change run `tests/firestore-rules` (`npm test`).

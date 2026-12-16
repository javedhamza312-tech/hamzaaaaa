# Project Audit — BOOK GENIUS (Book Keeper-style accounting)

Audited: 2026-11-29, branch `feat/audit-and-hardening`.

## Stack (as found in the code)

| Layer | Technology |
|---|---|
| Frontend | React 19 + TypeScript, Vite 8, Tailwind CSS 4, lucide-react, jsPDF / xlsx exports |
| State | One React context (`src/context/BookContext.tsx`) with live Firestore `onSnapshot` listeners per business |
| Backend | No custom server. The client writes Firestore directly through `src/services/firestoreService.ts`; postings use Firestore transactions. Cloud Functions (`functions/src/index.ts`) exist for team invites, roles, business creation, approval and migration, and the client falls back to rules-protected writes when they are not deployed. |
| Database | Cloud Firestore, **named database** `ai-studio-bfa43aec-…` in project `quantum-sublime-hflln` (Google AI Studio). See `DATABASE_ARCHITECTURE.md`. |
| Auth | Firebase Auth, Google sign-in only (verified email required by the rules) |
| Security | `firestore.rules` (RBAC per business: members + permission map), `storage.rules` |
| Hosting | Vercel (builds `main`) |

## Feature inventory

Status: ✅ present end to end · 🟡 partial · ❌ absent.

| Area | Status | Notes |
|---|---|---|
| Sales invoice, draft, post, print, PDF, share (WhatsApp/email), cancel with reversal | ✅ | `AddInvoiceScreen`, `postVoucher`, `cancelVoucherWithReversal` |
| Quotation, estimate, proforma, sales order → invoice | ✅ | `CommercialDocModal`, `convert*` |
| Delivery challan | 🟡 | Saved, but does not move stock |
| Sales return, credit note, customer receipt, partial payment, refund | ✅ | |
| Outstanding / overdue invoices, auto numbering | ✅ | |
| Attachments | 🟡 | Only the file name is stored; no file upload |
| Edit a *posted* invoice | ❌ by design | Cancel (reversal) and re-issue, or duplicate; drafts are editable |
| Purchase bill (credit / cash / bank / inventory / expense), PO → bill | ✅ | Fixed in this work (see BUG_REGISTRY) |
| Purchase return, debit note, supplier payment | ✅ | |
| Supplier advance | 🟡 | Overpaying via a Payment voucher leaves a debit (advance) balance in the supplier ledger; the bill form rejects overpayment with guidance. There is no "apply advance to bill" allocation screen. |
| Customer/supplier profiles, opening balance, ledger, statement, aging | ✅ | |
| Credit limit / payment terms | 🟡 | Warning only / free text |
| Products, categories, SKU, barcode, images, units, opening stock, low-stock alerts, FIFO / weighted average | ✅ | |
| Stock in/out/adjustment | 🟡 | Moves quantity but posts no journal entry (reports reconcile stock value, see below) |
| Warehouse transfer | 🟡 | Changes location only; no per-warehouse quantities |
| Multiple cash/bank, contra, journal voucher, expenses, bank reconciliation, cheques | ✅ | |
| Recurring expenses | 🟡 | Flag stored, nothing generates entries (recurring *invoices* work) |
| Cash closing (day-end) | ❌ | |
| P&L, balance sheet, cash flow, trial balance, ledgers, sales/purchase/expense reports, valuation, aging, tax summary, PDF/Excel/CSV | ✅ | |
| Report date presets | ✅ | Added in this work (today/week/month/quarter/year/FY/last FY/all) |
| Stock movement report in Reports tab | 🟡 | Lives in the Inventory tab |
| Opening balances, reversals, year-end close with period lock | ✅ | Monthly periods not implemented |
| Multi-business with isolated data | ✅ | Verified with emulator tests |
| Roles Owner/Admin/Accountant/Salesperson/Cashier/Inventory Manager/Viewer/Custom | ✅ | **Manager** role added in this work |
| PKR default, USD/AED/GBP/EUR + FX rates, NTN/STRN, configurable taxes, FY setting | ✅ | New businesses defaulted to USD — fixed to PKR |
| Urdu + RTL | 🟡 | RTL switch works; most screen text is still hard-coded English |
| DD-MM-YYYY display | 🟡 | Setting is stored but not applied to displayed dates |
| Desktop sidebar / mobile bottom navigation | ✅ | |
| Numeric inputs | ✅ | All 52 numeric fields use `NumericInput` (empty, decimal, backspace, select-all replacement supported); no raw number inputs remain |

## Data-integrity findings

See `BUG_REGISTRY.md` for each bug, its root cause and its fix. The most serious ones:
1. Firestore rules exceeded the 1000-expression budget, so **every full Sales/Purchase posting was denied**.
2. System accounts were only created for businesses with zero accounts, and the posting engine looked up `SALES_MAIN` even for purchases.
3. Older account documents lack `businessId` and were invisible to the app.

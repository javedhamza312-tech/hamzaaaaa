/**
 * Chart of Accounts — single source of truth for the system ledger accounts that the
 * posting engine depends on, plus pure helpers for lookup, eligibility and idempotent repair.
 *
 * Everything in this module is side-effect free so it can be unit-tested without Firestore.
 * Firestore writes live in services/firestoreService.ts (ensureChartOfAccounts).
 */
import type { Account, AccountCategory } from '../types/accounting';

export type SystemAccountCode =
  | 'CASH_MAIN'
  | 'BANK_MAIN'
  | 'ACCOUNTS_RECEIVABLE'
  | 'INVENTORY_MAIN'
  | 'FIXED_ASSETS'
  | 'ACCOUNTS_PAYABLE'
  | 'TAX_PAYABLE'
  | 'LOANS_PAYABLE'
  | 'OWNER_CAPITAL'
  | 'RETAINED_EARNINGS'
  | 'DRAWINGS'
  | 'SALES_MAIN'
  | 'OTHER_INCOME'
  | 'DISCOUNT_RECEIVED'
  | 'OTHER_CHARGES'
  | 'PURCHASE_MAIN'
  | 'COST_OF_GOODS_SOLD'
  | 'OPERATING_EXPENSES'
  | 'OTHER_EXPENSES'
  | 'DISCOUNT_ALLOWED'
  | 'INVENTORY_ADJ';

export interface SystemAccountDefinition {
  code: SystemAccountCode;
  /** Deterministic Firestore document id — guarantees idempotent creation (no duplicates on re-run). */
  id: string;
  name: string;
  accountCode: string;
  category: AccountCategory;
  openingType: 'Dr' | 'Cr';
  /** Parent group in the chart (stored in the existing `groupName` field). */
  groupName: string;
  /** Lower-cased names that identify a pre-existing, user-created account as this system account. */
  aliases: string[];
}

/**
 * NOTE: the first 8 ids/names below are the ones previously provisioned by the app, so existing
 * businesses keep their original account documents, ids and balances untouched.
 */
export const SYSTEM_ACCOUNT_DEFINITIONS: SystemAccountDefinition[] = [
  // ASSETS
  { code: 'CASH_MAIN', id: 'sys_cash_main', name: 'Cash-in-Hand', accountCode: '1010', category: 'Cash-in-hand', openingType: 'Dr', groupName: 'Current Assets', aliases: ['cash-in-hand', 'cash in hand', 'cash'] },
  { code: 'BANK_MAIN', id: 'sys_bank_main', name: 'Bank Account', accountCode: '1020', category: 'Bank Accounts', openingType: 'Dr', groupName: 'Current Assets', aliases: ['bank account', 'bank', 'main bank'] },
  { code: 'ACCOUNTS_RECEIVABLE', id: 'sys_accounts_receivable', name: 'Accounts Receivable (Control)', accountCode: '1100', category: 'Assets', openingType: 'Dr', groupName: 'Current Assets', aliases: ['accounts receivable', 'accounts receivable (control)', 'debtors', 'trade debtors'] },
  { code: 'INVENTORY_MAIN', id: 'sys_inventory_main', name: 'Inventory / Stock', accountCode: '1200', category: 'Assets', openingType: 'Dr', groupName: 'Current Assets', aliases: ['inventory / stock', 'inventory', 'stock', 'stock in trade', 'stock-in-trade'] },
  { code: 'FIXED_ASSETS', id: 'sys_fixed_assets', name: 'Fixed Assets', accountCode: '1500', category: 'Assets', openingType: 'Dr', groupName: 'Non-Current Assets', aliases: ['fixed assets', 'property plant and equipment'] },
  // LIABILITIES
  { code: 'ACCOUNTS_PAYABLE', id: 'sys_accounts_payable', name: 'Accounts Payable (Control)', accountCode: '2010', category: 'Liabilities', openingType: 'Cr', groupName: 'Current Liabilities', aliases: ['accounts payable', 'accounts payable (control)', 'creditors', 'trade creditors'] },
  { code: 'TAX_PAYABLE', id: 'sys_tax_payable', name: 'GST / Tax Account', accountCode: '2100', category: 'Liabilities', openingType: 'Cr', groupName: 'Current Liabilities', aliases: ['gst / tax account', 'tax payable', 'gst payable', 'sales tax payable'] },
  { code: 'LOANS_PAYABLE', id: 'sys_loans_payable', name: 'Loans Payable', accountCode: '2500', category: 'Liabilities', openingType: 'Cr', groupName: 'Non-Current Liabilities', aliases: ['loans payable', 'loan payable', 'loans'] },
  // EQUITY
  { code: 'OWNER_CAPITAL', id: 'sys_owner_capital', name: "Owner's Capital", accountCode: '3010', category: 'Capital Accounts', openingType: 'Cr', groupName: 'Equity', aliases: ["owner's capital", 'owners capital', 'owner capital', 'capital', 'capital account'] },
  { code: 'RETAINED_EARNINGS', id: 'sys_retained_earnings', name: 'Retained Earnings', accountCode: '3100', category: 'Capital Accounts', openingType: 'Cr', groupName: 'Equity', aliases: ['retained earnings'] },
  { code: 'DRAWINGS', id: 'sys_drawings', name: 'Drawings', accountCode: '3200', category: 'Capital Accounts', openingType: 'Dr', groupName: 'Equity', aliases: ['drawings', "owner's drawings", 'owner drawings'] },
  // INCOME
  { code: 'SALES_MAIN', id: 'sys_sales_main', name: 'Sales Account', accountCode: '4010', category: 'Income Accounts', openingType: 'Cr', groupName: 'Revenue', aliases: ['sales account', 'sales', 'sales revenue'] },
  { code: 'OTHER_INCOME', id: 'sys_other_income', name: 'Other Income', accountCode: '4100', category: 'Income Accounts', openingType: 'Cr', groupName: 'Other Income', aliases: ['other income', 'miscellaneous income'] },
  { code: 'DISCOUNT_RECEIVED', id: 'sys_discount_received', name: 'Discount Received', accountCode: '4200', category: 'Income Accounts', openingType: 'Cr', groupName: 'Other Income', aliases: ['discount received'] },
  { code: 'OTHER_CHARGES', id: 'sys_other_charges', name: 'Other Charges Income', accountCode: '4300', category: 'Income Accounts', openingType: 'Cr', groupName: 'Other Income', aliases: ['other charges income', 'other charges'] },
  // EXPENSES
  { code: 'PURCHASE_MAIN', id: 'sys_purchase_main', name: 'Purchase Account', accountCode: '5010', category: 'Expense Accounts', openingType: 'Dr', groupName: 'Cost of Sales', aliases: ['purchase account', 'purchases account', 'purchases', 'purchase'] },
  { code: 'COST_OF_GOODS_SOLD', id: 'sys_cogs', name: 'Cost of Goods Sold', accountCode: '5100', category: 'Expense Accounts', openingType: 'Dr', groupName: 'Cost of Sales', aliases: ['cost of goods sold', 'cogs', 'cost of sales'] },
  { code: 'OPERATING_EXPENSES', id: 'sys_operating_expenses', name: 'Operating Expenses', accountCode: '6010', category: 'Expense Accounts', openingType: 'Dr', groupName: 'Operating Expenses', aliases: ['operating expenses', 'general expenses'] },
  { code: 'OTHER_EXPENSES', id: 'sys_other_expenses', name: 'Other Expenses', accountCode: '6100', category: 'Expense Accounts', openingType: 'Dr', groupName: 'Other Expenses', aliases: ['other expenses', 'miscellaneous expenses'] },
  { code: 'DISCOUNT_ALLOWED', id: 'sys_discount_allowed', name: 'Discount Allowed', accountCode: '6200', category: 'Expense Accounts', openingType: 'Dr', groupName: 'Operating Expenses', aliases: ['discount allowed'] },
  { code: 'INVENTORY_ADJ', id: 'sys_inventory_adj', name: 'Inventory Adjustment', accountCode: '6300', category: 'Expense Accounts', openingType: 'Dr', groupName: 'Cost of Sales', aliases: ['inventory adjustment', 'stock adjustment'] },
];

export const SYSTEM_ACCOUNT_CODES: SystemAccountCode[] = SYSTEM_ACCOUNT_DEFINITIONS.map((d) => d.code);

export function getSystemAccountDefinition(code: string): SystemAccountDefinition | undefined {
  return SYSTEM_ACCOUNT_DEFINITIONS.find((d) => d.code === code);
}

export function isActiveAccount(acc: Pick<Account, 'isActive'> | null | undefined): boolean {
  return Boolean(acc) && acc!.isActive !== false;
}

function normName(name: string | undefined): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Deterministic system-account lookup by systemCode only (never by "first account in category").
 * If duplicates exist, the canonical document id wins, then the lowest id — so every client
 * always posts to the same document.
 */
export function findSystemAccount(accounts: Account[], code: string): Account | null {
  const matches = accounts.filter((a) => a.systemCode === code && isActiveAccount(a));
  if (matches.length === 0) return null;
  const def = getSystemAccountDefinition(code);
  const canonical = def ? matches.find((a) => a.id === def.id) : undefined;
  if (canonical) return canonical;
  return [...matches].sort((a, b) => a.id.localeCompare(b.id))[0];
}

export function requireSystemAccount(accounts: Account[], code: string): Account {
  const acc = findSystemAccount(accounts, code);
  if (acc) return acc;
  const def = getSystemAccountDefinition(code);
  throw new Error(
    `Missing required ledger account ${def ? `"${def.name}" ` : ''}(${code}). ` +
      'Open Accounts and use "Repair Chart of Accounts", or ask the business owner to sign in once so the system accounts are created.'
  );
}

// ---------------------------------------------------------------------------
// Account eligibility per posting role
// ---------------------------------------------------------------------------

export const CASH_BANK_CATEGORIES: AccountCategory[] = ['Cash-in-hand', 'Bank Accounts'];

export function isCashOrBankAccount(acc: Account | null | undefined): boolean {
  return Boolean(acc) && CASH_BANK_CATEGORIES.includes(acc!.category);
}

/** Accounts that may be credited as revenue on a sales invoice (or debited on a sales return). */
export function isEligibleSalesAccount(acc: Account | null | undefined): boolean {
  if (!acc || !isActiveAccount(acc)) return false;
  if (acc.category !== 'Income Accounts') return false;
  return acc.systemCode !== 'DISCOUNT_RECEIVED' && acc.systemCode !== 'OTHER_CHARGES';
}

/**
 * Accounts that may be debited on a purchase bill: inventory, purchases/expense accounts
 * and capital asset accounts. Income, cash/bank, parties, liabilities and equity are never valid.
 */
export function isEligiblePurchaseAccount(acc: Account | null | undefined): boolean {
  if (!acc || !isActiveAccount(acc)) return false;
  if (acc.category === 'Expense Accounts') {
    return (
      acc.systemCode !== 'DISCOUNT_ALLOWED' &&
      acc.systemCode !== 'COST_OF_GOODS_SOLD' &&
      acc.systemCode !== 'INVENTORY_ADJ'
    );
  }
  if (acc.category === 'Assets') {
    return acc.systemCode !== 'ACCOUNTS_RECEIVABLE';
  }
  return false;
}

export function sortPurchaseAccounts(list: Account[]): Account[] {
  const rank = (a: Account) =>
    a.systemCode === 'INVENTORY_MAIN' ? 0 : a.systemCode === 'PURCHASE_MAIN' ? 1 : a.category === 'Assets' ? 3 : 2;
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Idempotent repair planning
// ---------------------------------------------------------------------------

export interface ChartRepairPlan {
  /** System accounts that do not exist in any form and must be created at their canonical id. */
  toCreate: SystemAccountDefinition[];
  /** Existing user-created accounts that clearly are the system account (same category + name) — linked, not duplicated. */
  toAdopt: Array<{ accountId: string; accountName: string; definition: SystemAccountDefinition }>;
  /** Problems that need a human decision. Nothing is auto-changed for these. */
  conflicts: string[];
  /** Codes already correctly mapped. */
  ok: SystemAccountCode[];
}

export function planChartOfAccountsRepair(accounts: Account[]): ChartRepairPlan {
  const plan: ChartRepairPlan = { toCreate: [], toAdopt: [], conflicts: [], ok: [] };
  const adoptedIds = new Set<string>();

  for (const def of SYSTEM_ACCOUNT_DEFINITIONS) {
    const byCode = accounts.filter((a) => a.systemCode === def.code);
    const canonicalDoc = accounts.find((a) => a.id === def.id);

    if (byCode.length > 0) {
      const active = byCode.filter(isActiveAccount);
      if (active.length === 0) {
        plan.conflicts.push(`${def.code}: the system account "${byCode[0].name}" is deactivated. Reactivate it to post transactions.`);
        continue;
      }
      if (byCode.length > 1) {
        plan.conflicts.push(
          `${def.code}: ${byCode.length} accounts share this system code (${byCode
            .map((a) => `"${a.name}"`)
            .join(', ')}). Postings use "${findSystemAccount(accounts, def.code)?.name}". Merge the others manually.`
        );
      }
      const wrongCategory = active.find((a) => a.category !== def.category);
      if (wrongCategory) {
        plan.conflicts.push(
          `${def.code}: "${wrongCategory.name}" is categorised as "${wrongCategory.category}" but should be "${def.category}".`
        );
      }
      plan.ok.push(def.code);
      continue;
    }

    if (canonicalDoc) {
      // The deterministic id is taken by a document without this system code — never overwrite it.
      plan.conflicts.push(
        `${def.code}: document id "${def.id}" already exists ("${canonicalDoc.name}") without the ${def.code} system code. Review it manually.`
      );
      continue;
    }

    const aliasSet = new Set([normName(def.name), ...def.aliases.map(normName)]);
    const candidates = accounts.filter(
      (a) =>
        !a.systemCode &&
        !a.isSystem &&
        !adoptedIds.has(a.id) &&
        a.category === def.category &&
        isActiveAccount(a) &&
        aliasSet.has(normName(a.name))
    );
    if (candidates.length === 1) {
      adoptedIds.add(candidates[0].id);
      plan.toAdopt.push({ accountId: candidates[0].id, accountName: candidates[0].name, definition: def });
      continue;
    }
    if (candidates.length > 1) {
      plan.conflicts.push(
        `${def.code}: several existing accounts could be "${def.name}" (${candidates
          .map((c) => `"${c.name}"`)
          .join(', ')}). None was linked automatically and no duplicate was created; choose one manually.`
      );
      continue;
    }
    plan.toCreate.push(def);
  }

  return plan;
}

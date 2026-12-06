import { round2, type Account, type JournalEntry, type JournalLineInput, type StockMovement } from '../types/accounting';
import { findSystemAccount } from './chartOfAccounts';

/** Voucher number of the correcting journal, so a second run knows how much is already moved. */
export const STOCK_IN_FIX_PREFIX = 'FIX-STKIN';

export interface StockInProfitFinding {
  /** Stock In entries that were counted as profit. */
  entries: JournalEntry[];
  /** Total counted as profit by those entries. */
  counted: number;
  /** Already moved to the owner's capital by an earlier correction. */
  alreadyMoved: number;
  /** Still to move. */
  remaining: number;
}

/**
 * Before the fix in PR #46, stock added with "Stock In" was credited to the Inventory Adjustment
 * income-side account, so it showed up as profit. Those entries are the ones whose voucher number
 * starts with STK- and whose narration starts with "IN ". Stock counts (adjustments) are left alone:
 * a gain found while counting is profit by design.
 */
export function findStockInCountedAsProfit(
  accounts: Account[],
  journalEntries: JournalEntry[],
  stockMovements: StockMovement[] = []
): StockInProfitFinding {
  const adj = findSystemAccount(accounts, 'INVENTORY_ADJ');
  if (!adj) return { entries: [], counted: 0, alreadyMoved: 0, remaining: 0 };

  // A Stock In is recognised by its narration, or by the stock movement the entry belongs to.
  const stockInVouchers = new Set(stockMovements.filter((m) => m.movementType === 'in' && m.voucherNumber).map((m) => m.voucherNumber));
  const entries = journalEntries.filter(
    (e) =>
      e.accountId === adj.id &&
      e.credit > 0 &&
      e.debit === 0 &&
      (e.voucherNumber || '').startsWith('STK-') &&
      ((e.narration || '').toUpperCase().startsWith('IN ') || stockInVouchers.has(e.voucherNumber || ''))
  );
  const counted = round2(entries.reduce((s, e) => s + e.credit, 0));
  const alreadyMoved = round2(
    journalEntries
      .filter((e) => e.accountId === adj.id && e.debit > 0 && (e.voucherNumber || '').startsWith(STOCK_IN_FIX_PREFIX))
      .reduce((s, e) => s + e.debit, 0)
  );
  return { entries, counted, alreadyMoved, remaining: round2(Math.max(0, counted - alreadyMoved)) };
}

/** The correcting journal: take the amount back out of Inventory Adjustment and put it in Owner's Capital. */
export function buildStockInFixLines(accounts: Account[], amount: number): JournalLineInput[] {
  const adj = findSystemAccount(accounts, 'INVENTORY_ADJ');
  const capital = findSystemAccount(accounts, 'OWNER_CAPITAL');
  if (!adj || !capital) throw new Error('The Inventory Adjustment or Owner Capital account is missing. Repair the chart of accounts first.');
  const amt = round2(amount);
  if (amt <= 0) throw new Error('There is nothing to correct.');
  const narration = 'Stock added with Stock In moved from profit to owner capital';
  return [
    { accountId: adj.id, accountName: adj.name, accountCategory: adj.category, debit: amt, credit: 0, narration },
    { accountId: capital.id, accountName: capital.name, accountCategory: capital.category, debit: 0, credit: amt, narration },
  ];
}

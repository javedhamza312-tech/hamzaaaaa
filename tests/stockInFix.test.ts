import assert from 'node:assert/strict';
import { buildStockAdjustmentJournalLines, generateFinancialReports } from '../src/lib/accountingEngine.ts';
import { SYSTEM_ACCOUNT_DEFINITIONS, findSystemAccount } from '../src/lib/chartOfAccounts.ts';
import { buildStockInFixLines, findStockInCountedAsProfit, STOCK_IN_FIX_PREFIX } from '../src/lib/stockInFix.ts';
import type { Account, JournalEntry, JournalLineInput } from '../src/types/accounting.ts';

const accounts: Account[] = SYSTEM_ACCOUNT_DEFINITIONS.map((d) => ({
  id: d.id, userId: 'u', businessId: 'b', name: d.name, category: d.category,
  openingBalance: 0, openingType: d.openingType, isSystem: true, systemCode: d.code, accountCode: d.accountCode, isActive: true,
}));
const a = (c: string) => findSystemAccount(accounts, c)!;
let seq = 0;
const post = (date: string, number: string, lines: JournalLineInput[]): JournalEntry[] =>
  lines.map((l) => ({ id: `j${seq++}`, userId: 'u', voucherId: number, voucherNumber: number, voucherType: 'journal', date, ...l } as JournalEntry));

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

// An old Stock In (credited Inventory Adjustment), a count gain, a new-style Stock In, and a damaged write-off
const old = post('2026-10-01', 'STK-OLD1', buildStockAdjustmentJournalLines({ deltaQty: 10, unitCost: 50, accounts, narration: 'IN 10 Pcs Widget' }));
const countGain = post('2026-10-02', 'STK-CNT1', buildStockAdjustmentJournalLines({ deltaQty: 2, unitCost: 50, accounts, narration: 'ADJUSTMENT 2 Pcs Widget' }));
const fixedStyle = post('2026-10-03', 'STK-NEW1', buildStockAdjustmentJournalLines({ deltaQty: 4, unitCost: 50, accounts, gainFrom: 'OWNER_CAPITAL', narration: 'IN 4 Pcs Widget' }));
const damaged = post('2026-10-04', 'STK-DMG1', buildStockAdjustmentJournalLines({ deltaQty: -1, unitCost: 50, accounts, narration: 'OUT 1 Pcs Widget' }));
const book = [...old, ...countGain, ...fixedStyle, ...damaged];
const profit = (entries: JournalEntry[]) => generateFinancialReports({ accounts, journalEntries: entries, vouchers: [], products: [], taxRates: [], stockMovements: [] } as never).netProfit;

check('only the old Stock In is found; counts, new-style Stock In and write-offs are not', () => {
  const f = findStockInCountedAsProfit(accounts, book);
  assert.equal(f.entries.length, 1);
  assert.equal(f.counted, 500);
  assert.equal(f.remaining, 500);
});

check('moving it to capital takes the false profit away and keeps the books balanced', () => {
  const before = profit(book);
  const lines = buildStockInFixLines(accounts, 500);
  assert.equal(lines.reduce((s, l) => s + l.debit, 0), lines.reduce((s, l) => s + l.credit, 0));
  const fix = post('2026-12-06', `${STOCK_IN_FIX_PREFIX}-20261206`, lines);
  const after = profit([...book, ...fix]);
  assert.equal(Math.round((before - after) * 100) / 100, 500);
  // the second run finds nothing left, so the same stock is never moved twice
  const again = findStockInCountedAsProfit(accounts, [...book, ...fix]);
  assert.equal(again.alreadyMoved, 500);
  assert.equal(again.remaining, 0);
});

check('an entry whose narration was changed is still found through its stock movement', () => {
  const odd = post('2026-10-05', 'STK-ODD1', buildStockAdjustmentJournalLines({ deltaQty: 3, unitCost: 10, accounts, narration: 'Stock increase at cost' }));
  assert.equal(findStockInCountedAsProfit(accounts, odd).remaining, 0);
  const mv = [{ movementType: 'in', voucherNumber: 'STK-ODD1' }] as never;
  assert.equal(findStockInCountedAsProfit(accounts, odd, mv).remaining, 30);
});

check('nothing to do when there is no old Stock In', () => {
  assert.equal(findStockInCountedAsProfit(accounts, [...fixedStyle, ...countGain]).remaining, 0);
  assert.throws(() => buildStockInFixLines(accounts, 0));
});
console.log(`${n} passed`);

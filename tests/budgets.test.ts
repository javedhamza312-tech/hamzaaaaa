import assert from 'node:assert/strict';
import { budgetLevel, cleanLimits, computeBudgetLines } from '../src/lib/budgets.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };
const acc = (id: string, category: string, systemCode?: string) => ({ id, name: id, category, systemCode }) as never;
const je = (accountId: string, date: string, debit: number, credit = 0) => ({ id: accountId + date + debit, accountId, date, debit, credit }) as never;

const accounts = [acc('rent', 'Expense Accounts'), acc('tea', 'Expense Accounts'), acc('cogs', 'Expense Accounts', 'COST_OF_GOODS_SOLD'), acc('cash', 'Cash-in-hand')];

check('levels: ok below 80%, near from 80% to the limit, over above it', () => {
  assert.equal(budgetLevel(79, 100), 'ok');
  assert.equal(budgetLevel(80, 100), 'near');
  assert.equal(budgetLevel(100, 100), 'near');
  assert.equal(budgetLevel(100.01, 100), 'over');
  assert.equal(budgetLevel(500, 0), 'ok');
});
check('only the chosen month counts, and reversals reduce the spending', () => {
  const lines = computeBudgetLines({
    accounts,
    limits: { rent: 1000, tea: 100 },
    month: '2026-12',
    journalEntries: [je('rent', '2026-12-03', 900), je('rent', '2026-11-30', 5000), je('tea', '2026-12-04', 120), je('tea', '2026-12-05', 0, 40)],
  });
  const rent = lines.find((l) => l.accountId === 'rent')!;
  const tea = lines.find((l) => l.accountId === 'tea')!;
  assert.equal(rent.spent, 900);
  assert.equal(rent.level, 'near');
  assert.equal(tea.spent, 80);
  assert.equal(tea.level, 'near');
});
check('over the limit is flagged and listed first', () => {
  const lines = computeBudgetLines({ accounts, limits: { rent: 1000, tea: 100 }, month: '2026-12', journalEntries: [je('rent', '2026-12-03', 1500), je('tea', '2026-12-04', 10)] });
  assert.equal(lines[0].accountId, 'rent');
  assert.equal(lines[0].level, 'over');
  assert.equal(lines[1].level, 'ok');
});
check('a refund bigger than the spending never shows negative spending', () => {
  const lines = computeBudgetLines({ accounts, limits: { tea: 100 }, month: '2026-12', journalEntries: [je('tea', '2026-12-04', 0, 30)] });
  assert.equal(lines[0].spent, 0);
});
check('limits for non-expense, system or unknown accounts and bad numbers are dropped', () => {
  assert.deepEqual(cleanLimits({ rent: '250.456', cash: 100, cogs: 100, ghost: 50, tea: -5, x: NaN }, accounts), { rent: 250.46 });
});
console.log(n + ' checks passed');

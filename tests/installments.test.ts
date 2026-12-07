import assert from 'node:assert/strict';
import { buildSchedule, computeProgress, planReceipts, validatePlan } from '../src/lib/installments.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };
const sum = (xs: Array<{ amount: number }>) => Math.round(xs.reduce((s, l) => s + l.amount * 100, 0)) / 100;

check('equal parts add up to the total exactly, the last takes the remainder', () => {
  const s = buildSchedule({ total: 100, count: 3, firstDueDate: '2026-01-10', frequency: 'monthly' });
  assert.deepEqual(s.map((l) => l.amount), [33.33, 33.33, 33.34]);
  assert.equal(sum(s), 100);
  const t = buildSchedule({ total: 10000.01, count: 7, firstDueDate: '2026-01-10', frequency: 'weekly' });
  assert.equal(sum(t), 10000.01);
});
check('monthly dates keep the day and never drift past month ends', () => {
  const s = buildSchedule({ total: 400, count: 4, firstDueDate: '2026-01-31', frequency: 'monthly' });
  assert.deepEqual(s.map((l) => l.dueDate), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
});
check('weekly dates are seven days apart', () => {
  const s = buildSchedule({ total: 300, count: 3, firstDueDate: '2026-12-28', frequency: 'weekly' });
  assert.deepEqual(s.map((l) => l.dueDate), ['2026-12-28', '2027-01-04', '2027-01-11']);
});
check('impossible schedules are empty', () => {
  assert.deepEqual(buildSchedule({ total: 0, count: 3, firstDueDate: '2026-01-01', frequency: 'monthly' }), []);
  assert.deepEqual(buildSchedule({ total: 100, count: 0, firstDueDate: '2026-01-01', frequency: 'monthly' }), []);
  assert.deepEqual(buildSchedule({ total: 100, count: 61, firstDueDate: '2026-01-01', frequency: 'monthly' }), []);
});

const plan = { totalAmount: 300, installments: [{ dueDate: '2026-02-01', amount: 100 }, { dueDate: '2026-01-01', amount: 100 }, { dueDate: '2026-03-01', amount: 100 }] };
check('money pays the oldest instalment first, whatever the order they were saved in', () => {
  const p = computeProgress(plan, [150], '2026-01-15');
  assert.deepEqual(p.lines.map((l) => [l.dueDate, l.paid, l.state]), [['2026-01-01', 100, 'paid'], ['2026-02-01', 50, 'partial'], ['2026-03-01', 0, 'upcoming']]);
  assert.equal(p.paidTotal, 150);
  assert.equal(p.remainingTotal, 150);
  assert.equal(p.nextDue?.dueDate, '2026-02-01');
  assert.equal(p.complete, false);
});
check('unpaid instalments past their date are overdue and counted', () => {
  const p = computeProgress(plan, [50], '2026-02-15');
  assert.deepEqual(p.lines.map((l) => l.state), ['overdue', 'overdue', 'upcoming']);
  assert.equal(p.overdueCount, 2);
  assert.equal(p.overdueAmount, 150);
});
check('an instalment due today is "due", not overdue', () => {
  assert.equal(computeProgress(plan, [], '2026-01-01').lines[0].state, 'due');
});
check('paying everything completes the plan; anything beyond is shown as extra', () => {
  const p = computeProgress(plan, [200, 150], '2026-06-01');
  assert.equal(p.complete, true);
  assert.equal(p.remainingTotal, 0);
  assert.equal(p.extra, 50);
  assert.equal(p.nextDue, null);
  assert.equal(p.overdueCount, 0);
});
check('pennies are exact: three receipts of 33.33 pay 99.99 of 100', () => {
  const p = computeProgress({ totalAmount: 100, installments: buildSchedule({ total: 100, count: 3, firstDueDate: '2026-01-10', frequency: 'monthly' }) }, [33.33, 33.33, 33.33], '2026-12-01');
  assert.equal(p.paidTotal, 99.99);
  assert.equal(p.remainingTotal, 0.01);
});

const v = (over: Record<string, unknown>) => ({ voucherType: 'receipt', partyAccountId: 'c1', status: 'posted', date: '2026-02-01', ...over }) as never;
check('only posted receipts from this customer since the start count', () => {
  const list = planReceipts({ partyAccountId: 'c1', startDate: '2026-01-15' }, [
    v({ id: 'ok' }), v({ id: 'cancelled', status: 'cancelled' }), v({ id: 'draft', status: 'draft' }), v({ id: 'isdraft', isDraft: true }),
    v({ id: 'other', partyAccountId: 'c2' }), v({ id: 'early', date: '2026-01-14' }), v({ id: 'invoice', voucherType: 'sales' }), v({ id: 'same-day', date: '2026-01-15' }),
  ]);
  assert.deepEqual(list.map((x) => (x as unknown as { id: string }).id), ['ok', 'same-day']);
});
check('validation catches a missing customer, a wrong sum and bad dates', () => {
  const good = { partyAccountId: 'c1', totalAmount: 200, installments: [{ dueDate: '2026-01-01', amount: 100 }, { dueDate: '2026-02-01', amount: 100 }] };
  assert.deepEqual(validatePlan(good), []);
  assert.ok(validatePlan({ ...good, partyAccountId: '' }).length);
  assert.ok(validatePlan({ ...good, totalAmount: 250 }).length);
  assert.ok(validatePlan({ ...good, installments: [{ dueDate: 'soon', amount: 200 }] }).length);
  assert.ok(validatePlan({ ...good, installments: [] }).length);
});
console.log(n + ' checks passed');

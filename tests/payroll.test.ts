import assert from 'node:assert/strict';
import { absenceDeduction, daysInMonth, missingSlips, monthTotals, netSalary, nextMonth, previousMonth, slipId, slipState, validateSlip } from '../src/lib/payroll.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

check('days of the month, including leap February', () => {
  assert.equal(daysInMonth('2026-02'), 28);
  assert.equal(daysInMonth('2028-02'), 29);
  assert.equal(daysInMonth('2026-12'), 31);
});
check('absence takes basic / days of the month per day', () => {
  assert.equal(absenceDeduction(30000, 3, '2026-04'), 3000); // 30 days
  assert.equal(absenceDeduction(31000, 1, '2026-12'), 1000);
  assert.equal(absenceDeduction(10000, 1, '2026-02'), 357.14);
});
check('absence can never take more than the basic', () => {
  assert.equal(absenceDeduction(30000, 99, '2026-04'), 30000);
  assert.equal(absenceDeduction(30000, -4, '2026-04'), 0);
});
check('net = basic + additions - absence - other, never below zero', () => {
  assert.equal(netSalary({ basic: 30000, additions: 2500, absentDays: 2, otherDeductions: 500, month: '2026-04' }), 30000 + 2500 - 2000 - 500);
  assert.equal(netSalary({ basic: 10000, additions: 0, absentDays: 0, otherDeductions: 50000, month: '2026-04' }), 0);
});
check('pennies stay exact', () => {
  assert.equal(netSalary({ basic: 10000.1, additions: 0.2, absentDays: 0, otherDeductions: 0.1, month: '2026-04' }), 10000.2);
});

const slips = [
  { id: 'a_2026-04', employeeId: 'a', month: '2026-04', net: 1000, paidVoucherId: 'v1' },
  { id: 'b_2026-04', employeeId: 'b', month: '2026-04', net: 2000, paidVoucherId: 'v2' },
  { id: 'c_2026-04', employeeId: 'c', month: '2026-04', net: 500 },
  { id: 'a_2026-05', employeeId: 'a', month: '2026-05', net: 9999 },
] as never[];
const vouchers = [{ id: 'v1', status: 'posted' }, { id: 'v2', status: 'cancelled' }] as never[];
check('a slip is paid only while its payment voucher is live', () => {
  assert.equal(slipState(slips[0], vouchers), 'paid');
  assert.equal(slipState(slips[1], vouchers), 'unpaid'); // payment cancelled
  assert.equal(slipState(slips[2], vouchers), 'unpaid'); // never paid
  assert.equal(slipState({ paidVoucherId: 'ghost' }, vouchers), 'unpaid');
  assert.equal(slipState({ paidVoucherId: 'd' }, [{ id: 'd', status: 'draft' }] as never[]), 'unpaid');
});
check('month totals count only that month', () => {
  assert.deepEqual(monthTotals(slips, vouchers, '2026-04'), { count: 3, net: 3500, paid: 1000, unpaid: 2500 });
  assert.deepEqual(monthTotals(slips, vouchers, '2026-06'), { count: 0, net: 0, paid: 0, unpaid: 0 });
});
check('missing slips: active staff without a slip, who had joined by month end', () => {
  const emps = [
    { id: 'a', status: 'active' }, { id: 'x', status: 'active' }, { id: 'old', status: 'left' },
    { id: 'late', status: 'active', joinDate: '2026-05-02' }, { id: 'edge', status: 'active', joinDate: '2026-04-30' },
  ] as never[];
  assert.deepEqual(missingSlips(emps, slips, '2026-04').map((e) => e.id), ['x', 'edge']);
});
check('slip id and month stepping', () => {
  assert.equal(slipId('e1', '2026-04'), 'e1_2026-04');
  assert.equal(previousMonth('2026-01'), '2025-12');
  assert.equal(nextMonth('2026-12'), '2027-01');
  assert.equal(nextMonth('2026-04'), '2026-05');
});
check('validation', () => {
  assert.deepEqual(validateSlip({ basic: 1, additions: 0, absentDays: 0, otherDeductions: 0, month: '2026-04' }), []);
  assert.ok(validateSlip({ basic: -1, additions: 0, absentDays: 0, otherDeductions: 0, month: '2026-04' }).length);
  assert.ok(validateSlip({ basic: 1, additions: 0, absentDays: 31, otherDeductions: 0, month: '2026-04' }).length);
  assert.ok(validateSlip({ basic: 1, additions: 0, absentDays: 0, otherDeductions: 0, month: '2026-13' }).length);
});
console.log(n + ' checks passed');

import { employeeMonth, monthWeeks, payrollTotals, suggestedWeekly, validatePayment, weekOfDay } from '../src/lib/payroll.ts';

const slip = (employeeId: string, month: string, net: number, extra: Record<string, unknown> = {}) => ({ id: `${employeeId}_${month}`, employeeId, month, net, ...extra }) as never;
const pay = (id: string, employeeId: string, month: string, date: string, amount: number, kind = 'weekly', voucherId = 'v' + id) => ({ id, employeeId, month, date, amount, kind, voucherId }) as never;
const live = (id: string, voucherNumber = 'PAY-' + id) => ({ id, status: 'posted', voucherNumber }) as never;

check('weekly pay: salary 30000, 7500 given each week for three weeks leaves 7500', () => {
  const m = employeeMonth({
    employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 30000)],
    payments: [pay('1', 'a', '2026-12', '2026-12-07', 7500), pay('2', 'a', '2026-12', '2026-12-14', 7500), pay('3', 'a', '2026-12', '2026-12-21', 7500)],
    vouchers: [live('v1'), live('v2'), live('v3')],
  });
  assert.equal(m.net, 30000);
  assert.equal(m.given, 22500);
  assert.equal(m.balance, 7500);
  assert.deepEqual(m.weeks.map((w) => w.amount), [7500, 7500, 7500, 0, 0]);
});
check('an advance larger than the salary shows as an advance the staff member holds (negative balance)', () => {
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 30000)], payments: [pay('1', 'a', '2026-12', '2026-12-03', 35000, 'advance')], vouchers: [live('v1')] });
  assert.equal(m.balance, -5000);
});
check('that advance is taken off next month\'s salary automatically', () => {
  const m = employeeMonth({
    employeeId: 'a', month: '2027-01', slips: [slip('a', '2026-12', 30000), slip('a', '2027-01', 30000)],
    payments: [pay('1', 'a', '2026-12', '2026-12-03', 35000, 'advance')], vouchers: [live('v1')],
  });
  assert.equal(m.carry, -5000);
  assert.equal(m.balance, 25000);
});
check('salary not given in an earlier month carries forward as still owed', () => {
  const m = employeeMonth({ employeeId: 'a', month: '2027-01', slips: [slip('a', '2026-12', 30000), slip('a', '2027-01', 30000)], payments: [pay('1', 'a', '2026-12', '2026-12-30', 20000)], vouchers: [live('v1')] });
  assert.equal(m.carry, 10000);
  assert.equal(m.balance, 40000);
});
check('an advance given in a month that has no slip yet still counts', () => {
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [], payments: [pay('1', 'a', '2026-12', '2026-12-02', 2000, 'advance')], vouchers: [live('v1')] });
  assert.equal(m.net, 0);
  assert.equal(m.balance, -2000);
});
check('a cancelled or missing expense voucher is not counted and is marked not live', () => {
  const m = employeeMonth({
    employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 30000)],
    payments: [pay('1', 'a', '2026-12', '2026-12-07', 7500), pay('2', 'a', '2026-12', '2026-12-14', 7500), pay('3', 'a', '2026-12', '2026-12-15', 100, 'weekly', 'ghost')],
    vouchers: [live('v1'), { id: 'v2', status: 'cancelled', voucherNumber: 'PAY-2' } as never],
  });
  assert.equal(m.given, 7500);
  assert.equal(m.balance, 22500);
  assert.deepEqual(m.lines.map((l) => l.live), [true, false, false]);
});
check('a slip paid in one go with the old button counts as a payment of its net', () => {
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 30000, { paidVoucherId: 'vx', paidDate: '2026-12-31' })], payments: [], vouchers: [live('vx', 'PAY-9')] });
  assert.equal(m.given, 30000);
  assert.equal(m.balance, 0);
  assert.equal(m.lines[0].legacy, true);
  const open = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 30000, { paidVoucherId: 'vx' })], payments: [], vouchers: [{ id: 'vx', status: 'cancelled' } as never] });
  assert.equal(open.balance, 30000);
});
check('other employees and other months never leak in', () => {
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [slip('b', '2026-12', 99999)], payments: [pay('1', 'b', '2026-12', '2026-12-07', 500), pay('2', 'a', '2027-01', '2027-01-07', 500)], vouchers: [live('v1'), live('v2')] });
  assert.equal(m.net, 0);
  assert.equal(m.given, 0);
  assert.equal(m.carry, 0);
});
check('week blocks follow days 1-7, 8-14, 15-21, 22-28, 29-end', () => {
  assert.deepEqual([1, 7, 8, 14, 15, 21, 22, 28, 29, 31].map(weekOfDay), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  assert.deepEqual(monthWeeks('2026-02', []).map((w) => [w.fromDay, w.toDay]), [[1, 7], [8, 14], [15, 21], [22, 28]]);
  assert.deepEqual(monthWeeks('2026-12', []).map((w) => [w.fromDay, w.toDay]), [[1, 7], [8, 14], [15, 21], [22, 28], [29, 31]]);
});
check('totals: still to give and advances held are kept apart', () => {
  const t = payrollTotals(['a', 'b'], '2026-12', [slip('a', '2026-12', 30000), slip('b', '2026-12', 20000)], [pay('1', 'a', '2026-12', '2026-12-07', 10000), pay('2', 'b', '2026-12', '2026-12-07', 25000, 'advance')], [live('v1'), live('v2')]);
  assert.deepEqual(t, { net: 50000, given: 35000, toGive: 20000, advances: 5000 });
});
check('pennies stay exact', () => {
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 100)], payments: [pay('1', 'a', '2026-12', '2026-12-07', 33.33), pay('2', 'a', '2026-12', '2026-12-14', 33.33), pay('3', 'a', '2026-12', '2026-12-21', 33.33)], vouchers: [live('v1'), live('v2'), live('v3')] });
  assert.equal(m.given, 99.99);
  assert.equal(m.balance, 0.01);
});
check('suggested weekly pay is a quarter of the salary, but never more than what is left', () => {
  assert.equal(suggestedWeekly(30000, 30000), 7500);
  assert.equal(suggestedWeekly(30000, 4000), 4000);
  assert.equal(suggestedWeekly(30000, 0), 7500);
  assert.equal(suggestedWeekly(30000, -2000), 7500);
});
check('payment validation', () => {
  assert.deepEqual(validatePayment({ amount: 100, kind: 'weekly', month: '2026-12', date: '2026-12-07' }), []);
  assert.ok(validatePayment({ amount: 0, kind: 'weekly', month: '2026-12', date: '2026-12-07' }).length);
  assert.ok(validatePayment({ amount: 5, kind: 'gift', month: '2026-12', date: '2026-12-07' }).length);
  assert.ok(validatePayment({ amount: 5, kind: 'weekly', month: '2026-13', date: '2026-12-07' }).length);
  assert.ok(validatePayment({ amount: 5, kind: 'weekly', month: '2026-12', date: 'today' }).length);
});
check('a salary that was never prepared still counts the monthly salary (this month, nothing given)', () => {
  const emp = { monthlySalary: 30000, status: 'active' as const, joinDate: '' };
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [], payments: [], vouchers: [], employee: emp });
  assert.equal(m.net, 30000);
  assert.equal(m.balance, 30000);
});
check('without a slip: an advance still leaves salary - advance, and carries on consistently into next month', () => {
  const emp = { monthlySalary: 30000, status: 'active' as const, joinDate: '' };
  const pays = [pay('1', 'a', '2026-12', '2026-12-07', 10000, 'advance')];
  const dec = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [], payments: pays, vouchers: [live('v1')], employee: emp });
  assert.equal(dec.balance, 20000);
  const jan = employeeMonth({ employeeId: 'a', month: '2027-01', slips: [], payments: pays, vouchers: [live('v1')], employee: emp });
  assert.equal(jan.carry, 20000);
  assert.equal(jan.balance, 50000);
});
check('no fallback for staff who left, who have not joined yet, or when no employee is given', () => {
  assert.equal(employeeMonth({ employeeId: 'a', month: '2026-12', slips: [], payments: [], vouchers: [], employee: { monthlySalary: 30000, status: 'left', joinDate: '' } }).net, 0);
  assert.equal(employeeMonth({ employeeId: 'a', month: '2026-12', slips: [], payments: [], vouchers: [], employee: { monthlySalary: 30000, status: 'active', joinDate: '2027-02-01' } }).net, 0);
  assert.equal(employeeMonth({ employeeId: 'a', month: '2026-12', slips: [], payments: [], vouchers: [] }).net, 0);
});
check('a real slip always wins over the fallback', () => {
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 28000)], payments: [], vouchers: [], employee: { monthlySalary: 30000, status: 'active', joinDate: '' } });
  assert.equal(m.net, 28000);
});
check('an expense edited from the Transactions screen is flagged, not silently lost', () => {
  const edited = { id: 'v1', voucherNumber: 'PAY-v1', status: 'cancelled', cancelledReason: 'Edited: replaced by a corrected entry' } as any;
  const m = employeeMonth({ employeeId: 'a', month: '2026-12', slips: [slip('a', '2026-12', 30000)], payments: [pay('1', 'a', '2026-12', '2026-12-07', 7500)], vouchers: [edited] });
  assert.equal(m.given, 0);
  assert.equal(m.lines[0].live, false);
  assert.equal(m.lines[0].editedElsewhere, true);
});
check('speed: 40 staff, 8,000 vouchers, 3 years of history is worked out in well under a second', () => {
  const vouchers: any[] = Array.from({ length: 8000 }, (_, i) => live('v' + i));
  const emps = Array.from({ length: 40 }, (_, i) => 'e' + i);
  const payments = emps.flatMap((e, i) => Array.from({ length: 36 }, (_, k) => pay(e + '_' + k, e, '2026-' + String((k % 12) + 1).padStart(2, '0'), '2026-' + String((k % 12) + 1).padStart(2, '0') + '-07', 1000, 'weekly', 'v' + (i * 36 + k))));
  const t0 = Date.now();
  const map = new Map(vouchers.map((v) => [v.id, v]));
  for (const e of emps) employeeMonth({ employeeId: e, month: '2026-12', slips: [], payments, vouchers, voucherMap: map, employee: { monthlySalary: 30000, status: 'active', joinDate: '' } });
  assert.ok(Date.now() - t0 < 1000, 'took ' + (Date.now() - t0) + ' ms');
});
console.log(n + ' checks passed (incl. weekly pay and advances)');

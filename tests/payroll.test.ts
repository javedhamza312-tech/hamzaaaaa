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

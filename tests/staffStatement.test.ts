import assert from 'node:assert/strict';
import { payrollVoucherIds, staffStatements } from '../src/lib/staffStatement.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };
const voucher = (id: string, extra: object = {}) => ({ id, voucherNumber: id.toUpperCase(), date: '2026-04-05', status: 'paid', ...extra }) as never;
const employees = [
  { id: 'b', userId: 'u', name: 'Bilal', monthlySalary: 30000, status: 'active' as const },
  { id: 'a', userId: 'u', name: 'Asad', monthlySalary: 20000, status: 'active' as const },
];
const pay = (id: string, employeeId: string, month: string, amount: number, voucherId: string) =>
  ({ id, userId: 'u', employeeId, employeeName: employeeId, month, date: month + '-05', amount, kind: 'weekly' as const, voucherId });
const vouchers = [voucher('v1'), voucher('v2'), voucher('v3', { status: 'cancelled' })];
const payments = [pay('p1', 'b', '2026-04', 7500, 'v1'), pay('p2', 'b', '2026-05', 8000, 'v2'), pay('p3', 'b', '2026-05', 999, 'v3')];
const list = staffStatements({ employees, slips: [], payments, vouchers, currentMonth: '2026-05' });
const bilal = list.find((s) => s.employeeId === 'b')!;

check('everyone is listed by name', () => assert.deepEqual(list.map((s) => s.name), ['Asad', 'Bilal']));
check('given counts only payments that still stand', () => assert.equal(bilal.given, 15500));
check('months are newest first, with what is left carried forward', () => {
  assert.deepEqual(bilal.months.map((m) => [m.month, m.net, m.given, m.balance]), [['2026-05', 30000, 8000, 44500], ['2026-04', 30000, 7500, 22500]]);
  assert.equal(bilal.balance, 44500);
});
check('a person with no payments still shows this month as left to give', () => {
  const asad = list[0];
  assert.equal(asad.given, 0);
  assert.equal(asad.balance, 20000);
});
check('payroll vouchers are not repeated under other entries', () => {
  const ids = payrollVoucherIds([], payments, [{ id: 'r', userId: 'u', kind: 'pay', date: '2026-05-01', weekStart: '2026-04-26', voucherId: 'v9' }]);
  assert.deepEqual([...ids].sort(), ['v1', 'v2', 'v3', 'v9']);
});
console.log(`${n} checks passed`);

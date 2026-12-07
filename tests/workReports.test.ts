import assert from 'node:assert/strict';
import { monthsInRange, payrollReport, pieceReport } from '../src/lib/workReports.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS ' + name); };
const emp = (id: string, name: string, monthlySalary: number, status = 'active', joinDate = '') => ({ id, name, monthlySalary, status, joinDate }) as never;
const slip = (employeeId: string, month: string, net: number) => ({ id: employeeId + '_' + month, employeeId, employeeName: employeeId, month, net }) as never;
const spay = (id: string, employeeId: string, month: string, amount: number, voucherId: string, kind = 'weekly') => ({ id, employeeId, employeeName: employeeId, month, date: month + '-07', amount, kind, voucherId }) as never;
const live = (id: string) => ({ id, status: 'posted', voucherNumber: 'PAY-' + id }) as never;
const cancelled = (id: string) => ({ id, status: 'cancelled', voucherNumber: 'PAY-' + id }) as never;
const day = (id: string, date: string, pieces: number, rate: number, weekStart: string) => ({ id, kind: 'day', date, weekStart, pieces, rate }) as never;
const ppay = (id: string, amount: number, voucherId: string, weekStart: string) => ({ id, kind: 'pay', date: weekStart, weekStart, amount, voucherId }) as never;

check('months in a range, and with no range', () => {
  assert.deepEqual(monthsInRange('2026-11-15', '2027-01-03', [], [], '2026-12-07'), ['2026-11', '2026-12', '2027-01']);
  assert.deepEqual(monthsInRange('', '', [slip('a', '2026-10', 1)], [spay('1', 'a', '2026-12', 5, 'v')], '2027-02-01'), ['2026-10', '2026-12']);
  assert.deepEqual(monthsInRange('', '', [], [], '2026-12-07'), ['2026-12']);
});
check('payroll report: salary, given and left per staff for the month, totals add up', () => {
  const r = payrollReport({
    employees: [emp('a', 'Ali', 30000), emp('b', 'Bilal', 20000)],
    slips: [slip('a', '2026-12', 30000), slip('b', '2026-12', 20000)],
    payments: [spay('1', 'a', '2026-12', 7500, 'v1'), spay('2', 'a', '2026-12', 7500, 'v2'), spay('3', 'b', '2026-12', 25000, 'v3', 'advance')],
    vouchers: [live('v1'), live('v2'), live('v3')],
    dateFrom: '2026-12-01', dateTo: '2026-12-31', today: '2026-12-07',
  });
  assert.equal(r.rows.length, 2);
  assert.equal(r.salary, 50000);
  assert.equal(r.given, 40000);
  assert.equal(r.toGive, 15000);
  assert.equal(r.advances, 5000);
  assert.equal(r.rows.find((x) => x.name === 'Ali')!.balance, 15000);
  assert.equal(r.rows.find((x) => x.name === 'Bilal')!.balance, -5000);
});
check('payroll report: a cancelled payment is not counted, and an unprepared salary still counts', () => {
  const r = payrollReport({
    employees: [emp('a', 'Ali', 30000)], slips: [], payments: [spay('1', 'a', '2026-12', 9000, 'v1')], vouchers: [cancelled('v1')],
    dateFrom: '', dateTo: '', today: '2026-12-07',
  });
  assert.equal(r.salary, 30000);
  assert.equal(r.given, 0);
  assert.equal(r.toGive, 30000);
});
check('payroll report over several months: the advance of one month is taken off the next', () => {
  const r = payrollReport({
    employees: [emp('a', 'Ali', 30000)],
    slips: [slip('a', '2026-11', 30000), slip('a', '2026-12', 30000)],
    payments: [spay('1', 'a', '2026-11', 40000, 'v1', 'advance')],
    vouchers: [live('v1')],
    dateFrom: '2026-11-01', dateTo: '2026-12-31', today: '2026-12-07',
  });
  const dec = r.rows.find((x) => x.month === '2026-12')!;
  assert.equal(dec.carry, -10000);
  assert.equal(dec.balance, 20000);
  assert.equal(r.salary, 60000);
  assert.equal(r.given, 40000);
  assert.equal(r.toGive, 20000);
});
check('payroll report leaves out people with nothing at all in the month (staff who left)', () => {
  const r = payrollReport({ employees: [emp('a', 'Ali', 30000, 'left')], slips: [], payments: [], vouchers: [], dateFrom: '', dateTo: '', today: '2026-12-07' });
  assert.equal(r.rows.length, 0);
});
check('piece report: weeks in the range with pieces, amount, paid and left', () => {
  const recs = [
    day('a', '2026-12-08', 100, 10, '2026-12-07'), day('b', '2026-12-09', 50, 12, '2026-12-07'), ppay('p1', 1000, 'v1', '2026-12-07'),
    day('c', '2026-12-15', 10, 10, '2026-12-14'),
    day('z', '2026-11-03', 5, 10, '2026-11-02'),
  ];
  const r = pieceReport({ records: recs, vouchers: [live('v1')], dateFrom: '2026-12-01', dateTo: '2026-12-31' });
  assert.deepEqual(r.rows.map((x) => x.weekStart), ['2026-12-07', '2026-12-14']);
  assert.equal(r.pieces, 160);
  assert.equal(r.total, 1700);
  assert.equal(r.paid, 1000);
  assert.equal(r.toGive, 700);
  const all = pieceReport({ records: recs, vouchers: [live('v1')], dateFrom: '', dateTo: '' });
  assert.equal(all.rows.length, 3);
});
check('piece report: a week that only partly falls inside the range is included whole', () => {
  const recs = [day('a', '2026-12-09', 10, 10, '2026-12-07')];
  assert.equal(pieceReport({ records: recs, vouchers: [], dateFrom: '2026-12-10', dateTo: '2026-12-12' }).rows.length, 1);
  assert.equal(pieceReport({ records: recs, vouchers: [], dateFrom: '2026-12-14', dateTo: '2026-12-20' }).rows.length, 0);
});
console.log(n + ' checks passed (work reports)');

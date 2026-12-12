import type { Voucher } from '../types/accounting';
import { fromMinor, toMinor } from '../types/accounting';
import { addDays, type PieceRecord, weekSummaries } from './pieceWork';
import { employeeMonth, nextMonth, type Employee, type SalaryPayment, type SalarySlip } from './payroll';

/** Reports for staff pay and piece work. Both read the same records as the screens, so the figures always agree with them. */

export interface PayrollReportRow {
  employeeId: string;
  name: string;
  month: string;
  salary: number;
  carry: number;
  given: number;
  /** carry + salary - given: plus = still to give, minus = advance held. */
  balance: number;
}

export interface PayrollReport {
  rows: PayrollReportRow[];
  /** Salaries and money given over the months shown. */
  salary: number;
  given: number;
  /** Where things stand at the end of the last month shown. */
  toGive: number;
  advances: number;
  months: string[];
}

/** The months a date range touches (YYYY-MM). With no range: every month that has a slip or payment, or this month. */
export function monthsInRange(dateFrom: string, dateTo: string, slips: SalarySlip[], payments: SalaryPayment[], today: string): string[] {
  const out: string[] = [];
  if (dateFrom || dateTo) {
    const present = [...slips.map((s) => s.month), ...payments.map((p) => p.month)].sort();
    const from = (dateFrom || present[0] || today).slice(0, 7);
    const to = (dateTo || present[present.length - 1] || today).slice(0, 7);
    for (let m = from, guard = 0; m <= to && guard < 120; m = nextMonth(m), guard++) out.push(m);
    return out;
  }
  const set = new Set<string>([...slips.map((s) => s.month), ...payments.map((p) => p.month)]);
  if (set.size === 0) set.add(today.slice(0, 7));
  return [...set].sort();
}

export function payrollReport(params: {
  employees: Employee[];
  slips: SalarySlip[];
  payments: SalaryPayment[];
  vouchers: Voucher[];
  dateFrom: string;
  dateTo: string;
  today: string;
}): PayrollReport {
  const { employees, slips, payments, vouchers, dateFrom, dateTo, today } = params;
  const months = monthsInRange(dateFrom, dateTo, slips, payments, today);
  const voucherMap = new Map(vouchers.map((v) => [v.id, v]));
  const names = new Map<string, string>();
  for (const e of employees) names.set(e.id, e.name);
  for (const s of slips) if (!names.has(s.employeeId)) names.set(s.employeeId, s.employeeName);
  for (const p of payments) if (!names.has(p.employeeId)) names.set(p.employeeId, p.employeeName);
  const rows: PayrollReportRow[] = [];
  let salary = 0;
  let given = 0;
  for (const month of months) {
    const recorded = new Set<string>();
    for (const s of slips) if (s.month === month) recorded.add(s.employeeId);
    for (const p of payments) if (p.month === month) recorded.add(p.employeeId);
    const ids = new Set<string>(recorded);
    // Staff who left are looked at too: they stay on the report while salary is still owed to them.
    for (const e of employees) ids.add(e.id);
    for (const id of ids) {
      const m = employeeMonth({ employeeId: id, month, slips, payments, vouchers, voucherMap, employee: employees.find((e) => e.id === id) });
      if (m.net === 0 && m.given === 0 && m.carry === 0) continue;
      const left = employees.find((e) => e.id === id)?.status === 'left';
      if (left && !recorded.has(id) && m.balance <= 0) continue;
      rows.push({ employeeId: id, name: names.get(id) || id, month, salary: m.net, carry: m.carry, given: m.given, balance: m.balance });
      salary += toMinor(m.net);
      given += toMinor(m.given);
    }
  }
  rows.sort((a, b) => a.month.localeCompare(b.month) || a.name.localeCompare(b.name));
  const last = months[months.length - 1];
  let toGive = 0;
  let advances = 0;
  for (const r of rows) {
    if (r.month !== last) continue;
    if (r.balance > 0) toGive += toMinor(r.balance);
    else if (r.balance < 0) advances += toMinor(-r.balance);
  }
  return { rows, salary: fromMinor(salary), given: fromMinor(given), toGive: fromMinor(toGive), advances: fromMinor(advances), months };
}

export interface PieceReportRow {
  weekStart: string;
  weekEnd: string;
  pieces: number;
  total: number;
  paid: number;
  balance: number;
}

export interface PieceReport {
  rows: PieceReportRow[];
  pieces: number;
  total: number;
  paid: number;
  /** Still to give over these weeks, after taking off what was overpaid. */
  toGive: number;
}

/** Weeks that overlap the date range, oldest first. */
export function pieceReport(params: { records: PieceRecord[]; vouchers: Voucher[]; dateFrom: string; dateTo: string }): PieceReport {
  const { records, vouchers, dateFrom, dateTo } = params;
  const rows = weekSummaries(records, vouchers)
    .weeks.map((w) => ({ weekStart: w.weekStart, weekEnd: addDays(w.weekStart, 6), pieces: w.pieces, total: w.total, paid: w.paid, balance: w.balance }))
    .filter((w) => (!dateFrom || w.weekEnd >= dateFrom) && (!dateTo || w.weekStart <= dateTo))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  let pieces = 0;
  let total = 0;
  let paid = 0;
  let left = 0;
  for (const r of rows) {
    pieces += toMinor(r.pieces);
    total += toMinor(r.total);
    paid += toMinor(r.paid);
    left += toMinor(r.balance);
  }
  // Money overpaid in one week has already been given towards the others.
  const toGive = Math.max(0, left);
  return { rows, pieces: fromMinor(pieces), total: fromMinor(total), paid: fromMinor(paid), toGive: fromMinor(toGive) };
}

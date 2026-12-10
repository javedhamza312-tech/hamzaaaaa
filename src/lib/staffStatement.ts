/**
 * The salary account's statement, person by person: who was given how much, for which month, and what is left.
 * Everything comes from the payroll records, so the numbers match the Staff Payroll page.
 */
import { fromMinor, toMinor, type Voucher } from '../types/accounting';
import { Employee, employeeMonth, nextMonth, PaymentLine, SalaryPayment, SalarySlip } from './payroll';
import type { PieceRecord } from './pieceWork';

export interface StaffMonth {
  month: string;
  net: number;
  given: number;
  /** After this month: plus = still to give, minus = the staff member holds this much in advance. */
  balance: number;
  payments: PaymentLine[];
}

export interface StaffStatement {
  employeeId: string;
  name: string;
  phone: string;
  jobTitle: string;
  left: boolean;
  monthlySalary: number;
  /** All the money given and still standing. */
  given: number;
  /** As on the current month: plus = still to give, minus = advance. */
  balance: number;
  /** Newest first. */
  months: StaffMonth[];
}

export function staffStatements(params: {
  employees: Employee[];
  slips: SalarySlip[];
  payments: SalaryPayment[];
  vouchers: Voucher[];
  /** YYYY-MM */
  currentMonth: string;
}): StaffStatement[] {
  const { employees, slips, payments, vouchers, currentMonth } = params;
  const voucherMap = new Map(vouchers.map((v) => [v.id, v]));
  const ids = new Set<string>([...employees.map((e) => e.id), ...slips.map((s) => s.employeeId), ...payments.map((p) => p.employeeId)]);
  return [...ids]
    .map((employeeId): StaffStatement => {
      const employee = employees.find((e) => e.id === employeeId);
      const mySlips = slips.filter((s) => s.employeeId === employeeId);
      const myPayments = payments.filter((p) => p.employeeId === employeeId);
      const recorded = [...mySlips.map((s) => s.month), ...myPayments.map((p) => p.month)].sort();
      const first = recorded[0] || currentMonth;
      const last = recorded.length && recorded[recorded.length - 1] > currentMonth ? recorded[recorded.length - 1] : currentMonth;
      const at = (month: string) => employeeMonth({ employeeId, month, slips: mySlips, payments: myPayments, vouchers, voucherMap, employee });
      const months: StaffMonth[] = [];
      for (let m = first, guard = 0; m <= last && guard < 60; m = nextMonth(m), guard++) {
        const em = at(m);
        if (em.net === 0 && em.lines.length === 0) continue;
        months.push({ month: m, net: em.net, given: em.given, balance: em.balance, payments: em.lines });
      }
      months.reverse();
      return {
        employeeId,
        name: employee?.name || mySlips[0]?.employeeName || myPayments[0]?.employeeName || employeeId,
        phone: employee?.phone || '',
        jobTitle: employee?.jobTitle || '',
        left: !employee || employee.status === 'left',
        monthlySalary: employee?.monthlySalary || 0,
        given: fromMinor(months.reduce((sum, m) => sum + toMinor(m.given), 0)),
        balance: at(currentMonth).balance,
        months,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.employeeId.localeCompare(b.employeeId));
}

/** The vouchers of the account that are salary or piece work payments: they are shown by person, not again as entries. */
export function payrollVoucherIds(slips: SalarySlip[], payments: SalaryPayment[], pieces: PieceRecord[]): Set<string> {
  const ids = new Set<string>();
  for (const p of payments) ids.add(p.voucherId);
  for (const s of slips) if (s.paidVoucherId) ids.add(s.paidVoucherId);
  for (const r of pieces) if (r.kind === 'pay' && r.voucherId) ids.add(r.voucherId);
  return ids;
}

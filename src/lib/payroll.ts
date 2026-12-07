import type { Voucher } from '../types/accounting';
import { fromMinor, toMinor } from '../types/accounting';

/** A staff member. The salary here is the usual monthly amount; each month's slip can differ. */
export interface Employee {
  id: string;
  userId: string;
  businessId?: string;
  name: string;
  phone?: string;
  jobTitle?: string;
  monthlySalary: number;
  joinDate?: string;
  status: 'active' | 'left';
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** One employee's salary for one month. The payment itself is an ordinary expense voucher, linked by id. */
export interface SalarySlip {
  id: string;
  userId: string;
  businessId?: string;
  employeeId: string;
  employeeName: string;
  /** YYYY-MM */
  month: string;
  basic: number;
  /** Allowances, overtime, bonus. */
  additions: number;
  absentDays: number;
  /** Fines, advances already booked as an expense, anything else taken off. */
  otherDeductions: number;
  net: number;
  paidVoucherId?: string;
  paidDate?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const slipId = (employeeId: string, month: string): string => `${employeeId}_${month}`;

export const daysInMonth = (month: string): number => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Pay lost for the days absent: basic divided by the days of that month, times the days absent (never more than the basic). */
export function absenceDeduction(basic: number, absentDays: number, month: string): number {
  const days = Math.min(Math.max(0, absentDays), daysInMonth(month));
  const basicMinor = toMinor(basic);
  return fromMinor(Math.min(basicMinor, Math.round((basicMinor * days) / daysInMonth(month))));
}

export interface SlipInput {
  basic: number;
  additions: number;
  absentDays: number;
  otherDeductions: number;
  month: string;
}

/** Net pay: basic + additions − pay lost for absence − other deductions. Never below zero. */
export function netSalary(s: SlipInput): number {
  const gross = toMinor(s.basic) + toMinor(s.additions);
  const off = toMinor(absenceDeduction(s.basic, s.absentDays, s.month)) + toMinor(s.otherDeductions);
  return fromMinor(Math.max(0, gross - off));
}

export type SlipState = 'unpaid' | 'paid';

/** A slip is paid only while its payment voucher exists and is not cancelled, so cancelling the payment re-opens the slip. */
export function slipState(slip: Pick<SalarySlip, 'paidVoucherId'>, vouchers: Voucher[]): SlipState {
  if (!slip.paidVoucherId) return 'unpaid';
  const v = vouchers.find((x) => x.id === slip.paidVoucherId);
  return v && v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft ? 'paid' : 'unpaid';
}

export interface MonthTotals {
  count: number;
  net: number;
  paid: number;
  unpaid: number;
}

export function monthTotals(slips: SalarySlip[], vouchers: Voucher[], month: string): MonthTotals {
  let net = 0;
  let paid = 0;
  let count = 0;
  for (const s of slips) {
    if (s.month !== month) continue;
    count++;
    net += toMinor(s.net);
    if (slipState(s, vouchers) === 'paid') paid += toMinor(s.net);
  }
  return { count, net: fromMinor(net), paid: fromMinor(paid), unpaid: fromMinor(net - paid) };
}

/** Active employees that have no slip for the month yet (those who joined after the month are left out). */
export function missingSlips(employees: Employee[], slips: SalarySlip[], month: string): Employee[] {
  const have = new Set(slips.filter((s) => s.month === month).map((s) => s.employeeId));
  const lastDay = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  return employees.filter((e) => e.status === 'active' && !have.has(e.id) && (!e.joinDate || e.joinDate <= lastDay));
}

export function validateSlip(s: SlipInput): string[] {
  const problems: string[] = [];
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s.month)) problems.push('Choose a month.');
  if (!(s.basic >= 0) || !(s.additions >= 0) || !(s.otherDeductions >= 0)) problems.push('Amounts cannot be negative.');
  if (!(s.absentDays >= 0) || (/^\d{4}-\d{2}$/.test(s.month) && s.absentDays > daysInMonth(s.month))) problems.push('Days absent must be between 0 and the days of the month.');
  return problems;
}

export const previousMonth = (month: string): string => {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
export const nextMonth = (month: string): string => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

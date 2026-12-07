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

// ---------------------------------------------------------------------------------------------------------------
// Payments against the salary: weekly pay, advances, the rest. Each one is an ordinary expense voucher; this record
// only says which employee and which salary month it counts for.
// ---------------------------------------------------------------------------------------------------------------

export type PaymentKind = 'weekly' | 'advance' | 'final';

export interface SalaryPayment {
  id: string;
  userId: string;
  businessId?: string;
  employeeId: string;
  employeeName: string;
  /** The salary month it counts towards (YYYY-MM). */
  month: string;
  /** The day the money was given (the expense voucher's date). */
  date: string;
  amount: number;
  kind: PaymentKind;
  note?: string;
  voucherId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PaymentLine {
  id: string;
  date: string;
  amount: number;
  kind: PaymentKind;
  note: string;
  voucherNumber: string;
  /** False when its expense voucher was cancelled (or never existed): it does not count. */
  live: boolean;
  /** True for a salary slip paid in one go with the old "Pay salary" button. */
  legacy: boolean;
}

export interface WeekLine {
  week: number;
  /** Day of the month the week starts and ends on. */
  fromDay: number;
  toDay: number;
  amount: number;
}

export interface EmployeeMonth {
  /** This month's net salary from the slip (0 when there is no slip yet). */
  net: number;
  /** Left over from earlier months: plus = salary still to give, minus = advance the staff member holds. */
  carry: number;
  /** Money given for this month and still standing. */
  given: number;
  /** carry + net − given: plus = still to give; minus = the staff member holds this much in advance. */
  balance: number;
  lines: PaymentLine[];
  weeks: WeekLine[];
}

const liveVoucher = (voucherId: string, vouchers: Voucher[]): Voucher | undefined => {
  const v = vouchers.find((x) => x.id === voucherId);
  return v && v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft ? v : undefined;
};

/** Every counted payment of an employee for a month: the new payment records plus an old one-go "paid" slip. */
function monthPayments(employeeId: string, month: string, slips: SalarySlip[], payments: SalaryPayment[], vouchers: Voucher[]): PaymentLine[] {
  const lines: PaymentLine[] = payments
    .filter((p) => p.employeeId === employeeId && p.month === month)
    .map((p) => {
      const v = liveVoucher(p.voucherId, vouchers);
      return { id: p.id, date: p.date, amount: p.amount, kind: p.kind, note: p.note || '', voucherNumber: vouchers.find((x) => x.id === p.voucherId)?.voucherNumber || '', live: Boolean(v), legacy: false };
    });
  const slip = slips.find((s) => s.employeeId === employeeId && s.month === month);
  if (slip?.paidVoucherId) {
    const v = liveVoucher(slip.paidVoucherId, vouchers);
    if (v) lines.push({ id: 'slip_' + slip.id, date: slip.paidDate || v.date, amount: slip.net, kind: 'final', note: '', voucherNumber: v.voucherNumber, live: true, legacy: true });
  }
  return lines.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** The 7-day blocks of a month: days 1–7, 8–14, 15–21, 22–28 and the rest. */
export function weekOfDay(day: number): number {
  return Math.min(5, Math.max(1, Math.ceil(day / 7)));
}

export function monthWeeks(month: string, lines: PaymentLine[]): WeekLine[] {
  const last = daysInMonth(month);
  const weeks: WeekLine[] = [];
  for (let w = 1; w <= 5; w++) {
    const fromDay = (w - 1) * 7 + 1;
    if (fromDay > last) break;
    weeks.push({ week: w, fromDay, toDay: w === 5 ? last : Math.min(last, w * 7), amount: 0 });
  }
  const amounts = weeks.map(() => 0);
  for (const l of lines) {
    if (!l.live || l.date.slice(0, 7) !== month) continue;
    const idx = Math.min(weeks.length, weekOfDay(Number(l.date.slice(8, 10)))) - 1;
    if (idx >= 0) amounts[idx] += toMinor(l.amount);
  }
  return weeks.map((w, i) => ({ ...w, amount: fromMinor(amounts[i]) }));
}

/**
 * One employee's month: salary, what carried over, what was given and what is left. The carry is the sum over all
 * earlier months of (net salary − money given): positive means salary still owed, negative means an advance the
 * staff member holds, which is taken off this month's salary automatically. Cash is counted on the day it is given,
 * so nothing is posted twice.
 */
export function employeeMonth(params: {
  employeeId: string;
  month: string;
  slips: SalarySlip[];
  payments: SalaryPayment[];
  vouchers: Voucher[];
  /** When given, a month without a slip counts the monthly salary (from the first month this person has any record), so a salary that was never "prepared" still shows. */
  employee?: Pick<Employee, 'monthlySalary' | 'status' | 'joinDate'>;
}): EmployeeMonth {
  const { employeeId, month, slips, payments, vouchers, employee } = params;
  const mine = new Set<string>();
  for (const s of slips) if (s.employeeId === employeeId) mine.add(s.month);
  for (const p of payments) if (p.employeeId === employeeId) mine.add(p.month);
  const start = [...mine, month].sort()[0];
  const netOf = (m: string): number => {
    const slip = slips.find((s) => s.employeeId === employeeId && s.month === m);
    if (slip) return slip.net;
    if (employee && employee.status === 'active' && m >= start && (!employee.joinDate || employee.joinDate.slice(0, 7) <= m)) return employee.monthlySalary;
    return 0;
  };
  const months: string[] = [];
  if (employee) {
    for (let m = start, guard = 0; m < month && guard < 60; m = nextMonth(m), guard++) months.push(m);
  } else {
    for (const m of [...mine].filter((x) => x < month).sort()) months.push(m);
  }
  let carry = 0;
  for (const m of months) {
    const net = netOf(m);
    const given = monthPayments(employeeId, m, slips, payments, vouchers).filter((l) => l.live).reduce((s, l) => s + toMinor(l.amount), 0);
    carry += toMinor(net) - given;
  }
  const net = netOf(month);
  const lines = monthPayments(employeeId, month, slips, payments, vouchers);
  const given = lines.filter((l) => l.live).reduce((s, l) => s + toMinor(l.amount), 0);
  return {
    net,
    carry: fromMinor(carry),
    given: fromMinor(given),
    balance: fromMinor(carry + toMinor(net) - given),
    lines,
    weeks: monthWeeks(month, lines),
  };
}

export interface PayrollTotals {
  /** Net salaries of the month. */
  net: number;
  /** Money given for the month. */
  given: number;
  /** Still to give, over the staff who are owed something. */
  toGive: number;
  /** Advances staff hold, over the staff who are ahead. */
  advances: number;
}

export function payrollTotals(employeeIds: string[], month: string, slips: SalarySlip[], payments: SalaryPayment[], vouchers: Voucher[], employees: Employee[] = []): PayrollTotals {
  let net = 0;
  let given = 0;
  let toGive = 0;
  let advances = 0;
  for (const id of employeeIds) {
    const m = employeeMonth({ employeeId: id, month, slips, payments, vouchers, employee: employees.find((e) => e.id === id) });
    net += toMinor(m.net);
    given += toMinor(m.given);
    if (m.balance > 0) toGive += toMinor(m.balance);
    else if (m.balance < 0) advances += toMinor(-m.balance);
  }
  return { net: fromMinor(net), given: fromMinor(given), toGive: fromMinor(toGive), advances: fromMinor(advances) };
}

/** What to suggest for a weekly payment: a quarter of the monthly salary, never more than what is left. */
export function suggestedWeekly(monthlySalary: number, balance: number): number {
  const quarter = Math.round(toMinor(monthlySalary) / 4);
  const left = Math.max(0, toMinor(balance));
  return fromMinor(Math.min(quarter, left > 0 ? left : quarter));
}

export function validatePayment(p: { amount: number; kind: string; month: string; date: string }): string[] {
  const problems: string[] = [];
  if (!(p.amount > 0)) problems.push('Enter an amount above zero.');
  if (!['weekly', 'advance', 'final'].includes(p.kind)) problems.push('Choose the kind of payment.');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.month)) problems.push('Choose a month.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) problems.push('Choose the date.');
  return problems;
}

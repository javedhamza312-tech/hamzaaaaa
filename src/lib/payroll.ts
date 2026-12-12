import type { Voucher } from '../types/accounting';
import { fromMinor, toMinor } from '../types/accounting';
import { EDIT_REASON } from './correctVoucher';
import { savedAt, UNKNOWN_TIME } from './entryOrder';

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
  /** True when the expense was edited from the Transactions screen: that replaced it, so it no longer counts here. */
  editedElsewhere: boolean;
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

/**
 * The month the record of a staff member who left was last saved. No leaving date is stored, so salary without a
 * slip is owed only up to this month AND up to the last month that has a slip or a payment: correcting a phone
 * number long after someone left must not add months of salary.
 */
export function leftMonth(employee: Pick<Employee, 'status' | 'updatedAt'>): string {
  if (employee.status !== 'left') return '';
  const at = savedAt(employee.updatedAt);
  if (at === UNKNOWN_TIME) return '';
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

type VoucherLookup = Map<string, Voucher>;
const lookupOf = (vouchers: Voucher[]): VoucherLookup => new Map(vouchers.map((v) => [v.id, v]));

const isLive = (v: Voucher | undefined): v is Voucher => Boolean(v) && v!.status !== 'cancelled' && v!.status !== 'draft' && !v!.isDraft;

/** Every counted payment of an employee for a month: the new payment records plus an old one-go "paid" slip. */
function monthPayments(mine: SalaryPayment[], slip: SalarySlip | undefined, byId: VoucherLookup): PaymentLine[] {
  const lines: PaymentLine[] = mine.map((p) => {
    const v = byId.get(p.voucherId);
    return { id: p.id, date: p.date, amount: p.amount, kind: p.kind, note: p.note || '', voucherNumber: v?.voucherNumber || '', live: isLive(v), legacy: false, editedElsewhere: Boolean(v && v.status === 'cancelled' && v.cancelledReason === EDIT_REASON) };
  });
  if (slip?.paidVoucherId) {
    const v = byId.get(slip.paidVoucherId);
    if (isLive(v)) lines.push({ id: 'slip_' + slip.id, date: slip.paidDate || v.date, amount: slip.net, kind: 'final', note: '', voucherNumber: v.voucherNumber, live: true, legacy: true, editedElsewhere: false });
  }
  return lines.sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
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
 * so nothing is posted twice. Pass `voucherMap` (built once for many employees) to avoid re-indexing the vouchers.
 */
export function employeeMonth(params: {
  employeeId: string;
  month: string;
  slips: SalarySlip[];
  payments: SalaryPayment[];
  vouchers: Voucher[];
  voucherMap?: VoucherLookup;
  /** When given, a month without a slip counts the monthly salary (from the first month this person has any record), so a salary that was never "prepared" still shows. */
  employee?: Pick<Employee, 'monthlySalary' | 'status' | 'joinDate' | 'updatedAt'>;
}): EmployeeMonth {
  const { employeeId, month, slips, payments, vouchers, employee } = params;
  const byId = params.voucherMap || lookupOf(vouchers);
  // One pass over this person's records, grouped by month.
  const slipByMonth = new Map<string, SalarySlip>();
  const paysByMonth = new Map<string, SalaryPayment[]>();
  for (const sl of slips) if (sl.employeeId === employeeId) slipByMonth.set(sl.month, sl);
  for (const p of payments) {
    if (p.employeeId !== employeeId) continue;
    const list = paysByMonth.get(p.month);
    if (list) list.push(p);
    else paysByMonth.set(p.month, [p]);
  }
  const start = [...slipByMonth.keys(), ...paysByMonth.keys(), month].sort()[0];
  const lastRecord = [...slipByMonth.keys(), ...paysByMonth.keys()].sort().pop() || '';
  const marked = employee ? leftMonth(employee) : '';
  const lastOwed = marked && marked < lastRecord ? marked : marked && lastRecord;
  const netOf = (m: string): number => {
    const slip = slipByMonth.get(m);
    if (slip) return slip.net;
    if (employee && (employee.status === 'active' || m <= lastOwed) && m >= start && (!employee.joinDate || employee.joinDate.slice(0, 7) <= m)) return employee.monthlySalary;
    return 0;
  };
  const givenOf = (m: string): number => {
    let sum = 0;
    for (const l of monthPayments(paysByMonth.get(m) || [], slipByMonth.get(m), byId)) if (l.live) sum += toMinor(l.amount);
    return sum;
  };
  const months: string[] = [];
  if (employee) {
    for (let m = start, guard = 0; m < month && guard < 60; m = nextMonth(m), guard++) months.push(m);
  } else {
    for (const m of [...slipByMonth.keys(), ...paysByMonth.keys()]) if (m < month && !months.includes(m)) months.push(m);
  }
  let carry = 0;
  for (const m of months) carry += toMinor(netOf(m)) - givenOf(m);
  const net = netOf(month);
  const lines = monthPayments(paysByMonth.get(month) || [], slipByMonth.get(month), byId);
  const given = lines.reduce((sum, l) => (l.live ? sum + toMinor(l.amount) : sum), 0);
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
  const voucherMap = lookupOf(vouchers);
  let net = 0;
  let given = 0;
  let toGive = 0;
  let advances = 0;
  for (const id of employeeIds) {
    const m = employeeMonth({ employeeId: id, month, slips, payments, vouchers, voucherMap, employee: employees.find((e) => e.id === id) });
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

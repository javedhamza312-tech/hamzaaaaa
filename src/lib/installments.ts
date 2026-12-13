import type { Voucher } from '../types/accounting';
import { fromMinor, toMinor } from '../types/accounting';
import { recurringOccurrenceDate } from './accountingEngine';
import { savedAt, UNKNOWN_TIME } from './entryOrder';

/** One due date of a plan and the amount due on it. */
export interface InstallmentLine {
  dueDate: string;
  amount: number;
}

/** A customer's balance split into instalments (qist). The ledger is not touched: payments are ordinary receipts. */
export interface InstallmentPlan {
  id: string;
  userId: string;
  businessId?: string;
  partyAccountId: string;
  partyName: string;
  title: string;
  totalAmount: number;
  /** Receipts from this customer on or after this date count towards the plan. */
  startDate: string;
  installments: InstallmentLine[];
  status: 'active' | 'closed';
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InstallmentFrequency = 'weekly' | 'monthly';
export const MAX_INSTALLMENTS = 60;

/**
 * Splits `total` into `count` equal parts (the last one takes the rounding remainder, so the parts always add up
 * to the total exactly) and spaces the due dates a week or a month apart, from the first due date.
 */
export function buildSchedule(params: {
  total: number;
  count: number;
  firstDueDate: string;
  frequency: InstallmentFrequency;
}): InstallmentLine[] {
  const count = Math.floor(params.count);
  const totalMinor = toMinor(params.total);
  if (!Number.isFinite(count) || count < 1 || count > MAX_INSTALLMENTS || totalMinor <= 0) return [];
  const base = Math.floor(totalMinor / count);
  const lines: InstallmentLine[] = [];
  for (let k = 0; k < count; k++) {
    const minor = k === count - 1 ? totalMinor - base * (count - 1) : base;
    // k = 0 is the first due date itself; months are counted from it, so a 31st never drifts.
    const dueDate = recurringOccurrenceDate(params.firstDueDate, params.frequency, k);
    lines.push({ dueDate, amount: fromMinor(minor) });
  }
  return lines;
}

export type InstallmentState = 'paid' | 'partial' | 'overdue' | 'due' | 'upcoming';

export interface InstallmentStatusLine extends InstallmentLine {
  paid: number;
  remaining: number;
  state: InstallmentState;
}

export interface PlanProgress {
  lines: InstallmentStatusLine[];
  paidTotal: number;
  remainingTotal: number;
  /** Money received after the plan was fully paid. */
  extra: number;
  overdueCount: number;
  overdueAmount: number;
  nextDue: InstallmentStatusLine | null;
  complete: boolean;
}

type PlanKey = Pick<InstallmentPlan, 'partyAccountId' | 'startDate'> & Partial<Pick<InstallmentPlan, 'id'>>;

const isPosted = (v: Voucher) => v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft;

const byEntry = (a: Voucher, b: Voucher) =>
  a.date.localeCompare(b.date) || savedAt(a.createdAt) - savedAt(b.createdAt) || a.id.localeCompare(b.id);

/** The receipts of a customer since a date, each with what is left of it after refunds. */
function netReceipts(partyAccountId: string, startDate: string, vouchers: Voucher[]): Voucher[] {
  const receipts = vouchers.filter(
    (v) => v.voucherType === 'receipt' && v.partyAccountId === partyAccountId && isPosted(v) && v.date >= startDate
  );
  const newestFirst = [...receipts].sort(byEntry).reverse();
  const left = new Map(receipts.map((r) => [r.id, toMinor(r.grandTotal)]));
  const refunded = new Set<string>();
  // A refund is a payment linked to the receipt, or to the invoice the receipt paid.
  for (const p of vouchers) {
    if (p.voucherType !== 'payment' || p.partyAccountId !== partyAccountId || !isPosted(p) || !p.linkedVoucherId) continue;
    let back = toMinor(p.grandTotal);
    for (const r of newestFirst) {
      if (back <= 0) break;
      if (r.id !== p.linkedVoucherId && r.linkedVoucherId !== p.linkedVoucherId) continue;
      const part = Math.min(back, left.get(r.id)!);
      left.set(r.id, left.get(r.id)! - part);
      if (part > 0) refunded.add(r.id);
      back -= part;
    }
  }
  return receipts
    .filter((r) => !(refunded.has(r.id) && left.get(r.id)! <= 0))
    .map((r) => (refunded.has(r.id) ? { ...r, grandTotal: fromMinor(left.get(r.id)!) } : r));
}

/** A closed plan takes nothing received after the day it was closed ('' when it is open or the day is unknown). */
function closedOn(plan: InstallmentPlan): string {
  const at = plan.status === 'closed' ? savedAt(plan.updatedAt) : UNKNOWN_TIME;
  return at === UNKNOWN_TIME ? '' : new Date(at).toISOString().slice(0, 10);
}

/**
 * The money that counts for a plan: posted (not cancelled, not draft) receipts from its customer since its start
 * date, less refunds. With `allPlans`, a customer's money is shared between their plans, oldest first, so one
 * receipt is never counted twice; `grandTotal` of each returned receipt is then the part that counts for this plan.
 */
export function planReceipts(plan: PlanKey, vouchers: Voucher[], allPlans: InstallmentPlan[] = []): Voucher[] {
  const siblings = allPlans.filter((p) => p.partyAccountId === plan.partyAccountId);
  if (siblings.length < 2 || !siblings.some((p) => p.id === plan.id)) {
    const closed = siblings.filter((p) => p.id === plan.id).map(closedOn)[0];
    return netReceipts(plan.partyAccountId, plan.startDate, vouchers).filter((r) => !closed || r.date <= closed);
  }
  const ordered = [...siblings].sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || savedAt(a.createdAt) - savedAt(b.createdAt) || a.id.localeCompare(b.id)
  );
  const room = new Map(ordered.map((p) => [p.id, toMinor(p.totalAmount)]));
  const eligible = new Map(
    ordered.map((p) => [p.id, new Set(netReceipts(p.partyAccountId, p.startDate, vouchers).map((r) => r.id))])
  );
  const mine: Voucher[] = [];
  for (const receipt of netReceipts(plan.partyAccountId, ordered[0].startDate, vouchers).sort(byEntry)) {
    const open = ordered.filter((p) => {
      const closed = closedOn(p);
      return eligible.get(p.id)!.has(receipt.id) && !(closed && receipt.date > closed);
    });
    if (open.length === 0) continue;
    let money = toMinor(receipt.grandTotal);
    let share = 0;
    for (const p of open) {
      const part = Math.min(money, room.get(p.id)!);
      room.set(p.id, room.get(p.id)! - part);
      money -= part;
      if (p.id === plan.id) share += part;
    }
    // Money beyond every plan shows as extra on the newest one.
    if (open[open.length - 1].id === plan.id) share += money;
    if (share > 0) mine.push({ ...receipt, grandTotal: fromMinor(share) });
  }
  return mine;
}

/** Pays the instalments in order, oldest due date first, from the money received; the state is judged on `today`. */
export function computeProgress(
  plan: Pick<InstallmentPlan, 'installments' | 'totalAmount'>,
  receivedAmounts: number[],
  today: string
): PlanProgress {
  let pool = receivedAmounts.reduce((s, a) => s + toMinor(Number(a) || 0), 0);
  const received = pool;
  const ordered = [...plan.installments].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  let overdueMinor = 0;
  let overdueCount = 0;
  let paidMinor = 0;
  const lines: InstallmentStatusLine[] = ordered.map((line) => {
    const due = toMinor(line.amount);
    const paid = Math.min(pool, due);
    pool -= paid;
    paidMinor += paid;
    const remaining = due - paid;
    const state: InstallmentState =
      remaining === 0 ? 'paid' : line.dueDate < today ? 'overdue' : line.dueDate === today ? 'due' : paid > 0 ? 'partial' : 'upcoming';
    if (state === 'overdue') {
      overdueMinor += remaining;
      overdueCount += 1;
    }
    return { ...line, paid: fromMinor(paid), remaining: fromMinor(remaining), state };
  });
  const totalMinor = ordered.reduce((s, l) => s + toMinor(l.amount), 0);
  const nextDue = lines.find((l) => l.remaining > 0) || null;
  return {
    lines,
    paidTotal: fromMinor(paidMinor),
    remainingTotal: fromMinor(totalMinor - paidMinor),
    extra: fromMinor(Math.max(0, received - totalMinor)),
    overdueCount,
    overdueAmount: fromMinor(overdueMinor),
    nextDue,
    complete: totalMinor > 0 && paidMinor >= totalMinor,
  };
}

/** Problems with a plan before it is saved; empty when it is fine. */
export function validatePlan(plan: Pick<InstallmentPlan, 'partyAccountId' | 'totalAmount' | 'installments'>): string[] {
  const problems: string[] = [];
  if (!plan.partyAccountId) problems.push('Choose the customer.');
  if (!(plan.totalAmount > 0)) problems.push('Enter the total amount.');
  if (plan.installments.length < 1 || plan.installments.length > MAX_INSTALLMENTS) problems.push(`Use between 1 and ${MAX_INSTALLMENTS} instalments.`);
  const sum = plan.installments.reduce((s, l) => s + toMinor(l.amount), 0);
  if (sum !== toMinor(plan.totalAmount)) problems.push('The instalments must add up to the total.');
  if (plan.installments.some((l) => !/^\d{4}-\d{2}-\d{2}$/.test(l.dueDate) || !(l.amount > 0))) problems.push('Every instalment needs a date and an amount.');
  return problems;
}

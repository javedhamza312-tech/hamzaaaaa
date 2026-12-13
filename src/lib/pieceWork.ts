import type { Voucher } from '../types/accounting';
import { fromMinor, toMinor } from '../types/accounting';
import { EDIT_REASON } from './correctVoucher';

/**
 * Piece work: the factory pays for the pieces made. Each entry says how many pieces went out on a day and the rate per
 * piece (no worker names); its amount is pieces x rate and the week's total is the sum of its entries. Payments are
 * ordinary expense vouchers; the records here only say which week they belong to.
 */
export type PieceKind = 'day' | 'pay';

export interface PieceRecord {
  id: string;
  userId: string;
  businessId?: string;
  kind: PieceKind;
  /** day: the day the pieces were made; pay: the day the money was given. */
  date: string;
  /** The first day of the week this record belongs to (YYYY-MM-DD). */
  weekStart: string;
  pieces?: number;
  rate?: number;
  amount?: number;
  note?: string;
  voucherId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

const MS = 86400000;
const parse = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fmt = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const addDays = (iso: string, days: number): string => fmt(parse(iso) + days * MS);

/** The first day of the week a date falls in. startDay: 0 = Sunday ... 6 = Saturday. */
export function weekStartOf(iso: string, startDay: number): string {
  const dow = new Date(parse(iso)).getUTCDay();
  return addDays(iso, -((dow - startDay + 7) % 7));
}

export const weekDates = (weekStart: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

export interface PieceDay {
  date: string;
  pieces: number;
  /** The day's money: the sum of pieces x rate of its entries. */
  amount: number;
  entries: PieceRecord[];
}

export interface PayLine {
  id: string;
  date: string;
  amount: number;
  note: string;
  voucherNumber: string;
  /** False when its expense voucher was cancelled: it does not count. */
  live: boolean;
  editedElsewhere: boolean;
}

export interface PieceWeek {
  weekStart: string;
  weekEnd: string;
  days: PieceDay[];
  pieces: number;
  /** The sum of pieces x rate over the week's entries. */
  total: number;
  paid: number;
  /** total - paid: plus = still to give, minus = given more than the total. */
  balance: number;
  payments: PayLine[];
}

const isLive = (v: Voucher | undefined): v is Voucher => Boolean(v) && v!.status !== 'cancelled' && v!.status !== 'draft' && !v!.isDraft;

/** One entry's money. Pieces and rate may carry up to 2 decimals; the product is rounded to the paisa once. */
export const entryAmount = (pieces: number, rate: number): number => fromMinor(Math.round((Math.round(pieces * 100) * toMinor(rate)) / 100));

export function pieceWeek(params: { weekStart: string; records: PieceRecord[]; vouchers: Voucher[]; voucherMap?: Map<string, Voucher> }): PieceWeek {
  const { weekStart, records, vouchers } = params;
  const byId = params.voucherMap || new Map(vouchers.map((v) => [v.id, v]));
  const dates = weekDates(weekStart);
  const days: PieceDay[] = dates.map((date) => ({ date, pieces: 0, amount: 0, entries: [] }));
  const index = new Map(dates.map((d, i) => [d, i]));
  const payments: PayLine[] = [];
  let piecesMinor = 0;
  let totalMinor = 0;
  for (const r of records) {
    if (r.weekStart !== weekStart) continue;
    if (r.kind === 'day') {
      const i = index.get(r.date);
      if (i === undefined) continue;
      days[i].entries.push(r);
      const money = toMinor(entryAmount(r.pieces || 0, r.rate || 0));
      days[i].pieces = fromMinor(toMinor(days[i].pieces) + toMinor(r.pieces || 0));
      days[i].amount = fromMinor(toMinor(days[i].amount) + money);
      piecesMinor += toMinor(r.pieces || 0);
      totalMinor += money;
    } else if (r.kind === 'pay') {
      const v = r.voucherId ? byId.get(r.voucherId) : undefined;
      payments.push({
        id: r.id,
        date: r.date,
        amount: r.amount || 0,
        note: r.note || '',
        voucherNumber: v?.voucherNumber || '',
        live: isLive(v),
        editedElsewhere: Boolean(v && v.status === 'cancelled' && v.cancelledReason === EDIT_REASON),
      });
    }
  }
  for (const d of days) d.entries.sort((a, b) => a.id.localeCompare(b.id));
  payments.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const pieces = fromMinor(piecesMinor);
  const total = fromMinor(totalMinor);
  const paidMinor = payments.reduce((s, p) => (p.live ? s + toMinor(p.amount) : s), 0);
  return {
    weekStart,
    weekEnd: addDays(weekStart, 6),
    days,
    pieces,
    total,
    paid: fromMinor(paidMinor),
    balance: fromMinor(toMinor(total) - paidMinor),
    payments,
  };
}

export interface PieceWeekSummary {
  weekStart: string;
  pieces: number;
  total: number;
  paid: number;
  balance: number;
}

/** Every week that has any record, newest first, plus what is still to give over all of them (less any overpaid). */
export function weekSummaries(records: PieceRecord[], vouchers: Voucher[]): { weeks: PieceWeekSummary[]; toGive: number } {
  const byId = new Map(vouchers.map((v) => [v.id, v]));
  // Group once, so every week only looks at its own records.
  const groups = new Map<string, PieceRecord[]>();
  for (const r of records) {
    const g = groups.get(r.weekStart);
    if (g) g.push(r);
    else groups.set(r.weekStart, [r]);
  }
  const starts = [...groups.keys()].sort().reverse();
  const weeks = starts.map((weekStart) => {
    const w = pieceWeek({ weekStart, records: groups.get(weekStart)!, vouchers, voucherMap: byId });
    return { weekStart, pieces: w.pieces, total: w.total, paid: w.paid, balance: w.balance };
  });
  const toGive = Math.max(0, weeks.reduce((s, w) => s + toMinor(w.balance), 0));
  return { weeks, toGive: fromMinor(toGive) };
}

export function validatePieces(p: { pieces: number; rate: number; date: string; weekStart: string }): string[] {
  const problems: string[] = [];
  if (!(p.pieces > 0)) problems.push('Enter the number of pieces (above zero).');
  if (p.pieces >= 1e9) problems.push('That number of pieces is too large.');
  if (!(p.rate > 0) || p.rate >= 1e9) problems.push('Enter the rate per piece (above zero).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) problems.push('Choose the date.');
  else if (!weekDates(p.weekStart).includes(p.date)) problems.push('The date must be inside the week.');
  return problems;
}

export function validatePiecePayment(p: { amount: number; date: string }): string[] {
  const problems: string[] = [];
  if (!(p.amount > 0)) problems.push('Enter an amount above zero.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) problems.push('Choose the date.');
  return problems;
}

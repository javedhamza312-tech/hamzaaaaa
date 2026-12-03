/** What happened to an invoice, oldest first: created, money received or returned, paid or cancelled. */
import { PaymentRecord, Voucher } from '../types/accounting';

export interface InvoiceEvent {
  kind: 'created' | 'payment' | 'refund' | 'reversed' | 'paid' | 'cancelled';
  title: string;
  /** Voucher or payment date (YYYY-MM-DD). */
  date: string;
  /** When it was entered, if the record carries a server timestamp. */
  recordedAt?: Date;
  amount?: number;
}

function toDate(value: unknown): Date | undefined {
  const stamp = value as { toDate?: () => Date } | undefined;
  return typeof stamp?.toDate === 'function' ? stamp.toDate() : undefined;
}

export function buildInvoiceHistory(voucher: Voucher, payments: PaymentRecord[]): InvoiceEvent[] {
  const events: InvoiceEvent[] = [
    { kind: 'created', title: 'Invoice created', date: voucher.date, recordedAt: toDate(voucher.createdAt) },
  ];

  const ordered = [...payments].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (toDate(a.createdAt)?.getTime() ?? 0) - (toDate(b.createdAt)?.getTime() ?? 0)
  );
  for (const p of ordered) {
    const refund = p.recordType === 'refund';
    const kind = p.isReversed ? 'reversed' : refund ? 'refund' : 'payment';
    const title = p.isReversed
      ? 'Payment reversed'
      : refund
        ? 'Amount refunded'
        : p.recordType === 'advance_applied'
          ? 'Advance applied'
          : `Payment received (${p.paymentMethod})`;
    events.push({ kind, title, date: p.date, recordedAt: toDate(p.createdAt), amount: p.amount });
  }

  const last = events[events.length - 1];
  if (voucher.status === 'cancelled') {
    events.push({
      kind: 'cancelled',
      title: voucher.cancelledReason ? `Cancelled: ${voucher.cancelledReason}` : 'Cancelled',
      date: last.date,
    });
  } else if (voucher.status === 'paid') {
    events.push({ kind: 'paid', title: 'Fully paid', date: last.date });
  }
  return events;
}

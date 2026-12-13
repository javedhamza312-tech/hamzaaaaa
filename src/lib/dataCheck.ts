/**
 * "Data check": looks for stored entries that earlier faults may have left wrong. It only reads the lists it is
 * given and returns findings; nothing is saved or changed. Each check stays silent when it cannot be sure, so
 * correct books (old records included) are not listed.
 */
import { round2, type AuditLog, type JournalEntry, type PaymentRecord, type Product, type StockMovement, type Voucher } from '../types/accounting';
import { isService } from './accountingEngine';
import { isEditedOut } from './correctVoucher';
import { movementDelta } from './productActivity';

export type FindingKind =
  | 'cash_twice'
  | 'return_amount'
  | 'return_qty'
  | 'edit_lost'
  | 'unbalanced'
  | 'paid_over'
  | 'amounts'
  | 'status'
  | 'receipt_missing'
  | 'stock';

export interface Finding {
  id: string;
  kind: FindingKind;
  /** The entry to open. Missing for stock findings, and for ledger lines whose entry is not saved. */
  voucher?: Voucher;
  number: string;
  date: string;
  /** Item name, for the stock and returned quantity findings. */
  item?: string;
  /** The two figures that disagree; see describeFinding. */
  a: number;
  b: number;
}

export interface DataCheckInput {
  /** Every voucher, cancelled ones included. */
  allVouchers: Voucher[];
  /** Every ledger line, cancelled ones included. */
  allJournalEntries: JournalEntry[];
  products: Product[];
  /** Movements of entries that are not cancelled. */
  stockMovements: StockMovement[];
  payments: PaymentRecord[];
  auditLogs?: AuditLog[];
}

/** Voucher items and lines are saved only up to this many; past it the voucher does not show everything. */
const SAVED_LIMIT = 50;

const isMoney = (category: string) => category === 'Cash-in-hand' || category === 'Bank Accounts';
const isLive = (v: Voucher) => v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft;
const isTrade = (v: Voucher) => v.voucherType === 'sales' || v.voucherType === 'purchase';
const isForeign = (v: Voucher) => Boolean(v.exchangeRate) && Number(v.exchangeRate) !== 1;
const numberKey = (v: Voucher) => `${v.voucherType}|${(v.voucherNumber || '').trim().toLowerCase()}`;
const sum = (values: number[]) => round2(values.reduce((s, x) => s + x, 0));

/** Cash and bank on the entry: what came in (positive) or went out (negative). */
const money = (v: Voucher) =>
  sum((v.journalLines || []).filter((l) => isMoney(l.accountCategory)).map((l) => (Number(l.debit) || 0) - (Number(l.credit) || 0)));

/** A saved time in milliseconds, or null when it is not there. */
function millis(t: unknown): number | null {
  if (!t) return null;
  const x = t as { toMillis?: () => number; seconds?: number };
  if (typeof x.toMillis === 'function') return x.toMillis();
  if (typeof x.seconds === 'number') return x.seconds * 1000;
  const parsed = typeof t === 'string' ? Date.parse(t) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

const finding = (kind: FindingKind, v: Voucher, a: number, b: number, item?: string): Finding => ({
  id: `${kind}:${v.id}:${item || ''}`,
  kind,
  voucher: v,
  number: v.voucherNumber || '',
  date: v.date || '',
  item,
  a: round2(a),
  b: round2(b),
});

/** Invoices and bills, each with the entries recorded against it and against its earlier (edited) copies. */
function invoiceChains(vouchers: Voucher[]) {
  const invoices = vouchers.filter((v) => isTrade(v) && isLive(v));
  const sameNumber = new Map<string, number>();
  invoices.forEach((v) => sameNumber.set(numberKey(v), (sameNumber.get(numberKey(v)) || 0) + 1));
  const copies = new Map<string, Voucher[]>();
  const linked = new Map<string, Voucher[]>();
  const push = (map: Map<string, Voucher[]>, key: string, v: Voucher) => {
    const list = map.get(key);
    if (list) list.push(v);
    else map.set(key, [v]);
  };
  for (const v of vouchers) {
    if (isTrade(v) && isEditedOut(v)) push(copies, numberKey(v), v);
    if (v.linkedVoucherId && isLive(v)) push(linked, v.linkedVoucherId, v);
  }
  return invoices.map((invoice) => {
    // Two live invoices with one number: an old copy cannot be told apart, so none is joined.
    const older = sameNumber.get(numberKey(invoice)) === 1 ? copies.get(numberKey(invoice)) || [] : [];
    const ids = [invoice.id, ...older.map((v) => v.id)];
    return { invoice, ids: new Set(ids), entries: ids.flatMap((id) => linked.get(id) || []) };
  });
}

function invoiceFindings(input: DataCheckInput): Finding[] {
  const out: Finding[] = [];
  for (const { invoice, ids, entries } of invoiceChains(input.allVouchers)) {
    const sales = invoice.voucherType === 'sales';
    const sign = sales ? 1 : -1;
    const grand = Number(invoice.grandTotal) || 0;
    const paid = Number(invoice.paidAmount);
    const remaining = Number(invoice.remainingAmount);

    if (Number.isFinite(paid) && Number.isFinite(remaining)) {
      if (paid > grand + 0.02) out.push(finding('paid_over', invoice, paid, grand));
      else if (Math.abs(paid + remaining - grand) > 0.02) out.push(finding('amounts', invoice, paid + remaining, grand));
      else if ((invoice.status === 'unpaid' || invoice.status === 'partial') && remaining <= 0.001 && grand > 0.02) {
        out.push(finding('status', invoice, paid, grand));
      }
    }

    const returns = entries.filter((v) =>
      (sales ? ['sales_return', 'credit_note'] : ['purchase_return', 'debit_note']).includes(v.voucherType)
    );
    const refunds = entries.filter((v) => v.voucherType === (sales ? 'payment' : 'receipt'));
    const receipts = entries.filter((v) => v.voucherType === (sales ? 'receipt' : 'payment'));
    const foreign = isForeign(invoice) || entries.some(isForeign);
    const complete = [invoice, ...entries].every((v) => (v.journalLines || []).length < SAVED_LIMIT);

    let cashFlagged = false;
    if (!foreign && complete) {
      const hasLines = (invoice.journalLines || []).length > 0;
      const onEntry = hasLines ? round2(sign * money(invoice)) : 0;
      const refunded = round2(-sign * sum(refunds.map(money)));
      const returned = round2(-sign * sum(returns.map(money)));
      const received = round2(sign * sum(receipts.map(money)));

      // Money paid back against money received.
      const out_ = round2(refunded + returned);
      const tolerance = 0.01 * (refunds.length + returns.length) + 0.005;
      if (!invoice.partyAccountId) {
        const took = round2((hasLines ? onEntry : grand) + received);
        if (out_ > took + tolerance) {
          out.push(finding('cash_twice', invoice, out_, took));
          cashFlagged = true;
        }
      } else if (refunded > 0 && returned > 0) {
        const applied = sum(
          input.payments.filter((p) => p.recordType === 'advance_applied' && ids.has(p.voucherId)).map((p) => Number(p.amount) || 0)
        );
        const took = round2((hasLines ? onEntry : paid || 0) + received + applied);
        if (out_ > took + tolerance) {
          out.push(finding('cash_twice', invoice, out_, took));
          cashFlagged = true;
        }
      }

      // Receipts on a customer's or supplier's invoice that it does not count as paid.
      if (invoice.partyAccountId && Number.isFinite(paid)) {
        const own = receipts.filter((v) => v.partyAccountId === invoice.partyAccountId && v.chequeStatus !== 'bounced');
        if (own.length > 0) {
          const evidenced = Math.min(grand, round2(onEntry + sign * sum(own.map(money)) - Math.max(0, refunded)));
          if (evidenced > paid + 0.02) out.push(finding('receipt_missing', invoice, evidenced, paid));
        }
      }
    }

    if (returns.length === 0 || returns.some((v) => (v.currencyCode || '') !== (invoice.currencyCode || ''))) continue;
    const returnedValue = sum(returns.map((v) => Number(v.grandTotal) || 0));
    // Each part return may have been rounded up by a paisa.
    if (!cashFlagged && returnedValue > grand + 0.01 * (returns.length + 1)) {
      out.push(finding('return_amount', invoice, returnedValue, grand));
    }

    if ((invoice.items || []).length >= SAVED_LIMIT) continue;
    const quantities = (list: Voucher[]) => {
      const map = new Map<string, { quantity: number; name: string }>();
      for (const v of list) {
        for (const it of v.items || []) {
          if (!it.productId) continue;
          const known = map.get(it.productId);
          map.set(it.productId, { name: it.name, quantity: (known?.quantity || 0) + (Number(it.quantity) || 0) });
        }
      }
      return map;
    };
    const sold = quantities([invoice]);
    for (const [productId, back] of quantities(returns.filter((v) => v.returnStock !== false))) {
      const original = sold.get(productId);
      if (original && original.quantity > 0 && back.quantity > original.quantity + 0.001) {
        out.push(finding('return_qty', invoice, back.quantity, original.quantity, back.name));
      }
    }
  }
  return out;
}

/** An entry that was taken out for editing, with no corrected copy to be found. */
function lostEdits(input: DataCheckInput): Finding[] {
  const byNumber = new Map<string, Voucher[]>();
  const createdByType = new Map<string, Array<{ id: string; at: number }>>();
  for (const v of input.allVouchers) {
    const list = byNumber.get(numberKey(v));
    if (list) list.push(v);
    else byNumber.set(numberKey(v), [v]);
    const at = millis(v.createdAt);
    if (at !== null) {
      const same = createdByType.get(v.voucherType);
      if (same) same.push({ id: v.id, at });
      else createdByType.set(v.voucherType, [{ id: v.id, at }]);
    }
  }
  const deleted = (v: Voucher) =>
    (input.auditLogs || []).some((l) => String(l.action).startsWith('DELETE_') && String(l.summary).endsWith(`#${v.voucherNumber}`));

  const out: Finding[] = [];
  for (const list of byNumber.values()) {
    if (!list.every(isEditedOut)) continue;
    const last = list.reduce((a, b) => ((millis(b.updatedAt) || 0) > (millis(a.updatedAt) || 0) ? b : a));
    // Editing a stock entry can rightly leave no new entry (a transfer, or no change in value).
    if (last.voucherType === 'journal' && String(last.voucherNumber || '').startsWith('STK-')) continue;
    // The corrected copy may carry a new number: look for one saved at about the time this one was taken out.
    const at = millis(last.updatedAt);
    if (at === null) continue;
    const near = (createdByType.get(last.voucherType) || []).some((o) => o.id !== last.id && Math.abs(o.at - at) <= 10 * 60 * 1000);
    if (near || deleted(last)) continue;
    out.push(finding('edit_lost', last, Number(last.grandTotal) || 0, 0));
  }
  return out;
}

function unbalanced(input: DataCheckInput): Finding[] {
  const totals = new Map<string, { debit: number; credit: number; line: JournalEntry }>();
  for (const e of input.allJournalEntries) {
    if (!e.voucherId) continue;
    const t = totals.get(e.voucherId) || { debit: 0, credit: 0, line: e };
    t.debit += Number(e.debit) || 0;
    t.credit += Number(e.credit) || 0;
    totals.set(e.voucherId, t);
  }
  const byId = new Map(input.allVouchers.map((v) => [v.id, v]));
  const out: Finding[] = [];
  for (const [voucherId, t] of totals) {
    if (Math.abs(round2(t.debit - t.credit)) <= 0.015) continue;
    const voucher = byId.get(voucherId);
    out.push({
      id: `unbalanced:${voucherId}:`,
      kind: 'unbalanced',
      voucher,
      number: voucher?.voucherNumber || t.line.voucherNumber || '',
      date: voucher?.date || t.line.date || '',
      a: round2(t.debit),
      b: round2(t.credit),
    });
  }
  return out;
}

/** Stock shown on an item against what its own history adds up to. */
function stock(input: DataCheckInput): Finding[] {
  // Nothing loaded (or no history at all) proves nothing.
  if (input.stockMovements.length === 0) return [];
  const moved = new Map<string, { all: number; afterOpening: number }>();
  for (const m of input.stockMovements) {
    const t = moved.get(m.productId) || { all: 0, afterOpening: 0 };
    const delta = movementDelta(m);
    t.all += delta;
    if (m.voucherNumber !== 'OPENING') t.afterOpening += delta;
    moved.set(m.productId, t);
  }
  const out: Finding[] = [];
  for (const p of input.products) {
    if (isService(p)) continue;
    const t = moved.get(p.id) || { all: 0, afterOpening: 0 };
    const held = Number(p.currentStock) || 0;
    const fromHistory = round2(t.all);
    // Old items may have an opening quantity without an opening movement, so that reading is accepted too.
    const fromOpening = round2((Number(p.openingStock) || 0) + t.afterOpening);
    if (Math.abs(held - fromHistory) <= 0.02 || Math.abs(held - fromOpening) <= 0.02) continue;
    out.push({ id: `stock:${p.id}:`, kind: 'stock', number: '', date: '', item: p.name, a: round2(held), b: fromHistory });
  }
  return out;
}

export function runDataCheck(input: DataCheckInput): Finding[] {
  return [...invoiceFindings(input), ...lostEdits(input), ...unbalanced(input)]
    .sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number))
    .concat(stock(input));
}

/** The words of one finding. `amount` writes a money figure. */
export function describeFinding(f: Finding, urdu: boolean, amount: (n: number) => string): { title: string; why: string; open: string } {
  const m = amount;
  const text: Record<FindingKind, [string, string, string, string]> = {
    cash_twice: [
      'Money may have been paid back twice',
      `${m(f.a)} was paid back on this invoice or bill, but only ${m(f.b)} was received on it. Check the refunds and returns made against it.`,
      'رقم شاید دو بار واپس ہوئی ہے',
      `اس انوائس یا بل پر ${m(f.a)} واپس کیے گئے، جبکہ اس پر صرف ${m(f.b)} وصول ہوئے تھے۔ اس کے ریفنڈ اور واپسی کے اندراج دیکھیں۔`,
    ],
    return_amount: [
      'Returns are more than the invoice',
      `Returns and notes against it add up to ${m(f.a)}, but the invoice or bill is ${m(f.b)}.`,
      'واپسی انوائس سے زیادہ ہے',
      `اس کے خلاف واپسی اور نوٹ کل ${m(f.a)} ہیں، جبکہ انوائس یا بل ${m(f.b)} کا ہے۔`,
    ],
    return_qty: [
      'More goods returned than on the invoice',
      `${f.item}: ${f.a} came back, but the invoice or bill has ${f.b}.`,
      'انوائس سے زیادہ مال واپس ہوا ہے',
      `${f.item}: ${f.a} واپس آیا، جبکہ انوائس یا بل میں ${f.b} ہے۔`,
    ],
    edit_lost: [
      'Edited entry with no new copy',
      `This entry (${m(f.a)}) was removed for editing, but no corrected copy was found. It is not counted in your books. If it should be, enter it again. If you deleted the corrected copy yourself, nothing needs doing.`,
      'ترمیم شدہ اندراج کی نئی کاپی نہیں ملی',
      `یہ اندراج (${m(f.a)}) ترمیم کے لیے ہٹایا گیا، مگر اس کی درست کاپی نہیں ملی۔ یہ آپ کے کھاتے میں شمار نہیں ہو رہا۔ اگر ہونا چاہیے تو دوبارہ درج کریں۔ اگر درست کاپی آپ نے خود حذف کی تھی تو کچھ کرنے کی ضرورت نہیں۔`,
    ],
    unbalanced: [
      'Debit and credit are not equal',
      `The ledger lines of this entry have ${m(f.a)} debit and ${m(f.b)} credit.`,
      'ڈیبٹ اور کریڈٹ برابر نہیں',
      `اس اندراج کی لیجر لائنوں میں ڈیبٹ ${m(f.a)} اور کریڈٹ ${m(f.b)} ہے۔`,
    ],
    paid_over: [
      'Paid is more than the total',
      `It shows ${m(f.a)} paid on a total of ${m(f.b)}.`,
      'ادا شدہ رقم کل رقم سے زیادہ ہے',
      `کل ${m(f.b)} پر ${m(f.a)} ادا شدہ دکھایا گیا ہے۔`,
    ],
    amounts: [
      'Paid and due do not add up to the total',
      `Paid and remaining together make ${m(f.a)}, but the total is ${m(f.b)}.`,
      'ادا شدہ اور بقایا مل کر کل رقم نہیں بنتے',
      `ادا شدہ اور بقایا مل کر ${m(f.a)} بنتے ہیں، جبکہ کل رقم ${m(f.b)} ہے۔`,
    ],
    status: [
      'Status does not match the payment',
      'Nothing is left to pay, but the status still says unpaid or partly paid.',
      'حالت ادائیگی سے میل نہیں کھاتی',
      'کچھ بقایا نہیں، پھر بھی حالت غیر ادا شدہ یا جزوی ادا شدہ دکھا رہی ہے۔',
    ],
    receipt_missing: [
      'A payment may not be counted on this invoice',
      `The entries recorded against it show ${m(f.a)} received or paid, but the invoice counts only ${m(f.b)}.`,
      'ایک ادائیگی شاید اس انوائس میں شمار نہیں ہوئی',
      `اس کے خلاف درج اندراجات کے مطابق ${m(f.a)} ادا ہوئے، مگر انوائس میں صرف ${m(f.b)} شمار ہیں۔`,
    ],
    stock: [
      'Stock quantity differs from its history',
      `${f.item}: the item shows ${f.a}, but its stock entries add up to ${f.b}. Count the goods; if needed, correct it with a stock count.`,
      'اسٹاک کی مقدار اس کی ہسٹری سے مختلف ہے',
      `${f.item}: آئٹم میں ${f.a} دکھ رہا ہے، جبکہ اس کے اسٹاک اندراجات کا مجموعہ ${f.b} ہے۔ مال گن لیں؛ ضرورت ہو تو اسٹاک کی گنتی سے درست کریں۔`,
    ],
  };
  const [title, why, titleUr, whyUr] = text[f.kind];
  const open =
    f.kind === 'stock'
      ? urdu
        ? `دیکھنے کے لیے: انوینٹری میں "${f.item}" کھولیں اور اس کی ہسٹری دیکھیں۔`
        : `To open: go to Inventory, open "${f.item}" and look at its history.`
      : f.voucher
        ? urdu
          ? 'دیکھنے کے لیے "اندراج کھولیں" دبائیں۔'
          : 'To open: tap "Open entry".'
        : urdu
          ? 'دیکھنے کے لیے: رپورٹس میں ڈے بک میں یہ نمبر تلاش کریں۔'
          : 'To open: look for this number in Reports, Day Book.';
  return urdu ? { title: titleUr, why: `براہ کرم چیک کریں۔ ${whyUr}`, open } : { title, why: `Please check. ${why}`, open };
}

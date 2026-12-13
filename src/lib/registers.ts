import { type PaymentRecord, addMoney, round2, subMoney, toMinor, fromMinor, type Account, type JournalEntry, type Product, type Voucher, type VoucherLineItem } from '../types/accounting';
import { isService } from './accountingEngine';
import { appliedReturnCredit, reportVouchers } from './settlement';

export interface RegisterItem {
  name: string;
  quantity: number;
  rate: number;
  /** Cost of goods of this line (sales only). */
  cost: number;
}

export interface RegisterRow {
  voucher: Voucher;
  date: string;
  particulars: string;
  voucherNumber: string;
  poNumber: string;
  quantity: number;
  /** Received on a sale, paid on a purchase. */
  paid: number;
  outstanding: number;
  /** The invoice total, tax included. */
  value: number;
  /** The total without tax. */
  revenue: number;
  cost: number;
  profit: number;
  /** Profit as a percentage of cost; null when no cost is known. */
  profitPercent: number | null;
  narration: string;
  items: RegisterItem[];
}

export interface RegisterTotals {
  quantity: number;
  paid: number;
  outstanding: number;
  value: number;
  revenue: number;
  cost: number;
  profit: number;
  profitPercent: number | null;
}

export type RegisterSide = 'sales' | 'purchase';

const percent = (profit: number, cost: number): number | null => (cost !== 0 ? round2((profit / Math.abs(cost)) * 100) : null);

/**
 * The Sales (or Purchase) Register: one line per invoice with its items under it. Returns and credit / debit
 * notes are shown with minus figures. The cost of a sale is what was posted to Cost of Goods Sold for it
 * (split between its items); for older books with nothing posted it is the item's current cost.
 */
export function buildRegister(params: {
  side: RegisterSide;
  vouchers: Voucher[];
  products?: Product[];
  journalEntries?: JournalEntry[];
  accounts?: Account[];
  payments?: PaymentRecord[];
  dateFrom?: string;
  dateTo?: string;
}): { rows: RegisterRow[]; totals: RegisterTotals } {
  const { side, vouchers, products = [], journalEntries = [], accounts = [], dateFrom, dateTo } = params;
  const sales = side === 'sales';
  const types = sales ? ['sales', 'sales_return', 'credit_note'] : ['purchase', 'purchase_return', 'debit_note'];

  const costRate = new Map<string, number>();
  const stockItem = new Set<string>();
  for (const p of products) {
    costRate.set(p.id, Number(p.purchaseRate) || 0);
    if (!isService(p)) stockItem.add(p.id);
  }
  const cogsIds = new Set(accounts.filter((a) => a.systemCode === 'COST_OF_GOODS_SOLD').map((a) => a.id));
  const posted = new Map<string, number>();
  if (sales && cogsIds.size > 0) {
    for (const e of journalEntries) {
      if (!e.voucherId || !cogsIds.has(e.accountId)) continue;
      posted.set(e.voucherId, addMoney(posted.get(e.voucherId) || 0, subMoney(e.debit || 0, e.credit || 0)));
    }
  }

  const rows: RegisterRow[] = [];
  const applied = appliedReturnCredit(vouchers, params.payments);
  const list = reportVouchers(vouchers)
    .filter(
      (v) =>
        types.includes(v.voucherType) &&
        !v.isDraft &&
        v.status !== 'draft' &&
        v.status !== 'cancelled' &&
        (!dateFrom || v.date >= dateFrom) &&
        (!dateTo || v.date <= dateTo)
    )
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.voucherNumber).localeCompare(String(b.voucherNumber), undefined, { numeric: true }));

  for (const v of list) {
    const sign = v.voucherType === (sales ? 'sales' : 'purchase') ? 1 : -1;
    const lines: VoucherLineItem[] = v.items || [];

    // Cost per line, in whole minor units so the lines always add up to the invoice's cost.
    let lineCosts: number[] = lines.map(() => 0);
    if (sales) {
      const weights = lines.map((i) => (stockItem.has(i.productId) ? Math.abs(Number(i.quantity) || 0) * (costRate.get(i.productId) || 0) : 0));
      const totalWeight = weights.reduce((s, w) => s + w, 0);
      // A return posts the cost back (negative); show it as a positive amount and apply the sign below.
      const postedCost = posted.has(v.id) ? Math.abs(posted.get(v.id)!) : undefined;
      if (postedCost !== undefined && totalWeight > 0) {
        const total = toMinor(postedCost);
        let used = 0;
        let last = -1;
        const minor = weights.map((w, i) => {
          if (w <= 0) return 0;
          last = i;
          const part = Math.round((total * w) / totalWeight);
          used += part;
          return part;
        });
        if (last >= 0) minor[last] += total - used;
        lineCosts = minor.map(fromMinor);
      } else if (postedCost !== undefined) {
        // Nothing to split by (no item cost on file): put the posted cost on the first stock line.
        const first = lines.findIndex((i) => stockItem.has(i.productId));
        if (first >= 0) lineCosts[first] = postedCost;
      } else if (v.returnStock !== false || sign > 0) {
        // No goods came back with a return made without stock, so it gives no cost back.
        lineCosts = weights.map((w) => round2(w));
      }
    }

    const items: RegisterItem[] = lines.map((i, n) => ({
      name: i.name,
      quantity: round2((Number(i.quantity) || 0) * sign),
      rate: Number(i.rate) || 0,
      cost: round2(lineCosts[n] * sign),
    }));
    const value = round2((Number(v.grandTotal) || 0) * sign);
    const revenue = round2(((Number(v.grandTotal) || 0) - (Number(v.taxAmount) || 0)) * sign);
    const cost = items.reduce((s, i) => addMoney(s, i.cost), 0);
    const profit = sales ? subMoney(revenue, cost) : 0;
    rows.push({
      voucher: v,
      date: v.date,
      particulars: v.partyName || 'Cash',
      voucherNumber: v.voucherNumber,
      poNumber: v.poNumber || '',
      quantity: round2(items.reduce((s, i) => s + i.quantity, 0)),
      paid: round2(((Number(v.paidAmount) || 0) + (applied.get(v.id) || 0)) * sign),
      outstanding: round2(((Number(v.remainingAmount) || 0) - (applied.get(v.id) || 0)) * sign),
      value,
      revenue,
      cost,
      profit,
      profitPercent: sales ? percent(profit, cost) : null,
      narration: v.narration || '',
      items,
    });
  }

  const sum = (pick: (r: RegisterRow) => number) => rows.reduce((s, r) => addMoney(s, pick(r)), 0);
  const cost = sum((r) => r.cost);
  const profit = sum((r) => r.profit);
  return {
    rows,
    totals: {
      quantity: round2(rows.reduce((s, r) => s + r.quantity, 0)),
      paid: sum((r) => r.paid),
      outstanding: sum((r) => r.outstanding),
      value: sum((r) => r.value),
      revenue: sum((r) => r.revenue),
      cost,
      profit,
      profitPercent: sales ? percent(profit, cost) : null,
    },
  };
}

/** The register as a flat table (for PDF, Excel and CSV): each invoice line followed by its item lines. */
export function registerTable(
  side: RegisterSide,
  data: ReturnType<typeof buildRegister>,
  showDate: (iso: string) => string,
  num: (n: number) => string
): { columns: string[]; rows: string[][]; footer: string[] } {
  const sales = side === 'sales';
  const columns = [
    'Date',
    'Particulars',
    'Vch No.',
    'Purchase Order No.',
    'Quantity',
    sales ? 'Received Amount' : 'Paid Amount',
    'Outstanding Amount',
    'Transaction Value',
    ...(sales ? ['Gross Revenue', 'Cost', 'Gross Profit', 'Profit %'] : []),
    'Narration',
  ];
  const rows: string[][] = [];
  for (const r of data.rows) {
    rows.push([
      showDate(r.date),
      r.particulars,
      r.voucherNumber,
      r.poNumber,
      num(r.quantity),
      num(r.paid),
      num(r.outstanding),
      num(r.value),
      ...(sales ? [num(r.revenue), num(r.cost), num(r.profit), r.profitPercent === null ? '-' : num(r.profitPercent)] : []),
      r.narration,
    ]);
    for (const i of r.items) {
      rows.push([
        '',
        `  - ${i.name} @ ${num(i.rate)}`,
        '',
        '',
        num(i.quantity),
        '',
        '',
        '',
        ...(sales ? ['', num(i.cost), '', ''] : []),
        '',
      ]);
    }
  }
  const t = data.totals;
  const footer = [
    'Total',
    '',
    '',
    '',
    num(t.quantity),
    num(t.paid),
    num(t.outstanding),
    num(t.value),
    ...(sales ? [num(t.revenue), num(t.cost), num(t.profit), t.profitPercent === null ? '-' : num(t.profitPercent)] : []),
    '',
  ];
  return { columns, rows, footer };
}

/**
 * Manufacturing Journal arithmetic: raw materials consumed + manufacturing expenses become the cost
 * of the finished goods produced.
 */
import { round2, type Voucher } from '../types/accounting';

export interface ConsumedLine {
  productId: string;
  quantity: number;
  rate: number;
  location?: string;
}

export interface ProducedLine {
  productId: string;
  quantity: number;
  /** Cost per unit typed by the user. Left out: the remaining cost is shared by quantity. */
  rate?: number;
  location?: string;
}

export interface ManufacturingResult {
  componentsCost: number;
  expenseTotal: number;
  totalCost: number;
  consumed: (ConsumedLine & { value: number })[];
  produced: (ProducedLine & { value: number; unitCost: number })[];
}

const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

export function computeManufacturing(
  consumed: ConsumedLine[],
  produced: ProducedLine[],
  expenses: { amount: number }[]
): ManufacturingResult {
  if (consumed.length === 0) throw new Error('Add at least one consumed item.');
  if (produced.length === 0) throw new Error('Add at least one produced item.');
  for (const line of [...consumed, ...produced]) {
    if (!line.productId) throw new Error('Select an item on every line.');
    if (!(round2(line.quantity) > 0)) throw new Error('Every item needs a quantity greater than zero.');
  }
  if (consumed.some((c) => Number(c.rate) < 0) || produced.some((p) => Number(p.rate) < 0)) {
    throw new Error('A rate cannot be negative.');
  }
  if (expenses.some((e) => !(round2(e.amount) > 0))) throw new Error('Every expense needs an amount.');
  const used = new Set(consumed.map((c) => c.productId));
  if (produced.some((p) => used.has(p.productId))) {
    throw new Error('The same item cannot be both consumed and produced.');
  }

  const used2 = consumed.map((c) => ({ ...c, quantity: round2(c.quantity), value: round2(round2(c.quantity) * (Number(c.rate) || 0)) }));
  const componentsCost = round2(used2.reduce((s, c) => s + c.value, 0));
  const expenseTotal = round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const totalCost = round2(componentsCost + expenseTotal);

  const typed = (p: ProducedLine) => p.rate !== undefined && p.rate !== null && produced.length > 1;
  const typedValue = round2(
    produced.filter(typed).reduce((s, p) => s + round2(round2(p.quantity) * Number(p.rate)), 0)
  );
  const open = produced.filter((p) => !typed(p));
  const remaining = round2(totalCost - typedValue);
  // Rates are rounded for display, so allow a rounding difference.
  const tolerance = Math.max(1, totalCost * 0.0001);
  if (remaining < -tolerance || (open.length === 0 && Math.abs(remaining) > tolerance)) {
    throw new Error(
      `The produced items are valued at ${typedValue}, but the total cost is ${totalCost}. Change the rates.`
    );
  }

  const openQty = open.reduce((s, p) => s + round2(p.quantity), 0);
  let shared = 0;
  let openSeen = 0;
  const result = produced.map((p, index) => {
    const quantity = round2(p.quantity);
    let value: number;
    if (typed(p)) {
      value = round2(quantity * Number(p.rate));
      // With every rate typed, the last line takes the rounding difference.
      if (open.length === 0 && index === produced.length - 1) value = round2(value + remaining);
    } else {
      openSeen += 1;
      value =
        openSeen === open.length
          ? round2(Math.max(0, remaining) - shared)
          : round2((Math.max(0, remaining) * quantity) / openQty);
      shared = round2(shared + value);
    }
    return { ...p, quantity, value, unitCost: round4(value / quantity) };
  });

  return { componentsCost, expenseTotal, totalCost, consumed: used2, produced: result };
}

/** Cost per unit after adding (or, with negative quantity, taking back) stock at its own cost. */
export function averageCost(stock: number, rate: number, quantity: number, unitCost: number): number {
  const held = Math.max(0, Number(stock) || 0);
  const next = held + quantity;
  if (next <= 0) return round4(Number(rate) || 0);
  const value = held * (Number(rate) || 0) + quantity * unitCost;
  return value < 0 ? round4(Number(rate) || 0) : round4(value / next);
}

export const isManufacturing = (v: Pick<Voucher, 'convertedFromType'>) => v.convertedFromType === 'manufacturing';

export const voucherLabel = (
  v: Pick<Voucher, 'convertedFromType' | 'voucherType'>,
  names: Record<Voucher['voucherType'], string>
) => (isManufacturing(v) ? 'Manufacturing Journal' : names[v.voucherType]);

/** One more than the highest manufacturing number so far, keeping its prefix (MFG178 -> MFG179). */
export function nextManufacturingNumber(vouchers: Voucher[]): string {
  let prefix = 'MFG';
  let highest = 0;
  let width = 0;
  for (const v of vouchers) {
    if (!isManufacturing(v)) continue;
    const match = /^(.*?)(\d+)$/.exec(v.voucherNumber);
    if (match && Number(match[2]) >= highest) {
      [, prefix] = match;
      highest = Number(match[2]);
      width = match[2].length;
    }
  }
  return `${prefix}${String(highest + 1).padStart(width, '0')}`;
}

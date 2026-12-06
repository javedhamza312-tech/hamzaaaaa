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
  /** Rate per unit typed by the user. Left out: the remaining cost is shared by quantity. */
  rate?: number;
  location?: string;
}

export interface ManufacturingResult {
  componentsCost: number;
  expenseTotal: number;
  totalCost: number;
  /** Value of the produced items minus their cost. Not zero only when every rate was typed. */
  difference: number;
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

  const typed = (p: ProducedLine) => p.rate !== undefined && p.rate !== null;
  const typedValue = round2(
    produced.filter(typed).reduce((s, p) => s + round2(round2(p.quantity) * Number(p.rate)), 0)
  );
  const open = produced.filter((p) => !typed(p));
  const remaining = round2(totalCost - typedValue);
  // Rates are rounded for display, so allow a rounding difference.
  const tolerance = Math.max(1, totalCost * 0.0001);
  // Items without a rate take what is left of the cost, so the typed ones cannot exceed it.
  if (open.length > 0 && remaining < -tolerance) {
    throw new Error(
      `The typed rates give ${typedValue}, which is more than the total cost ${totalCost}. Lower them or type every rate.`
    );
  }
  const snap = open.length === 0 && Math.abs(remaining) <= tolerance;

  const openQty = open.reduce((s, p) => s + round2(p.quantity), 0);
  let shared = 0;
  let openSeen = 0;
  const result = produced.map((p, index) => {
    const quantity = round2(p.quantity);
    let value: number;
    if (typed(p)) {
      value = round2(quantity * Number(p.rate));
      // A rounding difference is not a gain or loss; the last line takes it.
      if (snap && index === produced.length - 1) value = round2(value + remaining);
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

  // Finished goods carry what went into them, never more or less. Making something does not earn a
  // profit; that happens when it is sold. So when every rate is typed they only decide how the cost is
  // shared between the items, and the shares always add up to the real cost.
  const typedTotal = result.reduce((s, p) => s + p.value, 0);
  if (open.length === 0 && Math.abs(round2(typedTotal) - totalCost) > 0.005) {
    const weight = (p: { quantity: number; value: number }) => (typedTotal > 0 ? p.value : p.quantity);
    const weightTotal = result.reduce((s, p) => s + weight(p), 0);
    let given = 0;
    result.forEach((p, index) => {
      const value = index === result.length - 1 ? round2(totalCost - given) : round2((totalCost * weight(p)) / weightTotal);
      given = round2(given + value);
      p.value = value;
      p.unitCost = round4(value / p.quantity);
    });
  }
  const difference = round2(result.reduce((s, p) => s + p.value, 0) - totalCost);
  return { componentsCost, expenseTotal, totalCost, difference, consumed: used2, produced: result };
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

const journalsOnly = (vouchers: Voucher[]) => vouchers.filter((v) => isManufacturing(v) && v.status !== 'cancelled');

/**
 * The latest journal that made this item works as its recipe. `factor` scales it to the wanted
 * quantity (left out: the same quantity as last time).
 */
export function findRecipe(
  vouchers: Voucher[],
  productId: string,
  quantity?: number
): { journal: Voucher; factor: number; madeThen: number } | null {
  const made = (v: Voucher) =>
    (v.items || []).filter((i) => i.role === 'produced' && i.productId === productId).reduce((s, i) => s + i.quantity, 0);
  const journal = journalsOnly(vouchers)
    .filter((v) => made(v) > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || b.voucherNumber.localeCompare(a.voucherNumber, undefined, { numeric: true }))[0];
  if (!journal) return null;
  const madeThen = round2(made(journal));
  return { journal, madeThen, factor: quantity && quantity > 0 ? quantity / madeThen : 1 };
}

export interface ProductionRow {
  productId: string;
  name: string;
  unit: string;
  quantity: number;
  value: number;
}

/** What was made and what was used, across the given manufacturing journals. */
export function summarizeProduction(vouchers: Voucher[]) {
  const journals = journalsOnly(vouchers);
  const collect = (role: 'consumed' | 'produced'): ProductionRow[] => {
    const rows = new Map<string, ProductionRow>();
    for (const item of journals.flatMap((v) => v.items || []).filter((i) => i.role === role)) {
      const row = rows.get(item.productId) || { productId: item.productId, name: item.name, unit: item.unit || '', quantity: 0, value: 0 };
      row.quantity = round2(row.quantity + item.quantity);
      row.value = round2(row.value + item.lineTotal);
      rows.set(item.productId, row);
    }
    return [...rows.values()].sort((a, b) => b.value - a.value);
  };
  return {
    journals: journals.length,
    produced: collect('produced'),
    consumed: collect('consumed'),
    materialCost: round2(journals.reduce((s, v) => s + (v.subtotal || 0), 0)),
    expenses: round2(journals.reduce((s, v) => s + (v.otherCharges || 0), 0)),
    totalCost: round2(journals.reduce((s, v) => s + (v.grandTotal || 0), 0)),
  };
}

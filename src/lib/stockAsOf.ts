/** Stock quantity and average cost as they stood at the end of a past day. */
import type { Product, StockMovement } from '../types/accounting';
import { round2 } from '../types/accounting';
import { noteIssueCost, noteUnitCost } from './costing';
import { averageCost } from './manufacturing';
import { movementDelta } from './productActivity';

const CANCELLED = 'Cancelled #';

/**
 * Later movements are undone newest first, taking the cost they brought in back out of the average.
 * Opening stock is an opening balance, so it counts from the start whatever day it was typed in.
 */
export function productsAsOf(
  products: Product[],
  movements: StockMovement[],
  date: string
): { products: Product[]; movements: StockMovement[] } {
  const isLater = (m: StockMovement) => m.date > date && m.voucherNumber !== 'OPENING';
  const later = movements.filter(isLater);
  if (later.length === 0) return { products, movements };

  const ownCost = (m: StockMovement): number | null =>
    (m.notes || '').startsWith('Manufactured ') && movementDelta(m) > 0 ? Number(m.rate) || 0 : noteUnitCost(m.notes);
  // A cancellation takes back the cost of the entry it reverses.
  const originals = new Map<string, number>();
  // What goods left at: noted on a sale, and the rate of a material used in manufacturing.
  const issuedCost = (m: StockMovement) =>
    noteIssueCost(m.notes) ?? ((m.notes || '').startsWith('Used in ') ? Number(m.rate) || 0 : null);
  for (const m of movements) {
    const cost = m.voucherId && !(m.notes || '').startsWith(CANCELLED) ? ownCost(m) ?? issuedCost(m) : null;
    if (cost !== null) originals.set(`${m.voucherId}|${m.productId}`, cost);
  }
  const costOf = (m: StockMovement) =>
    (m.notes || '').startsWith(CANCELLED) ? originals.get(`${m.voucherId}|${m.productId}`) ?? null : ownCost(m);

  const byProduct = new Map<string, StockMovement[]>();
  for (const m of later) {
    const list = byProduct.get(m.productId);
    if (list) list.push(m);
    else byProduct.set(m.productId, [m]);
  }

  return {
    movements: movements.filter((m) => !isLater(m)),
    products: products.map((p) => {
      const own = byProduct.get(p.id);
      if (!own) return p;
      let held = Number(p.currentStock) || 0;
      let rate = Number(p.purchaseRate) || 0;
      for (const m of [...own].sort((a, b) => b.date.localeCompare(a.date))) {
        const delta = movementDelta(m);
        const cost = costOf(m);
        if (cost !== null) rate = averageCost(held, rate, -delta, cost);
        held = round2(held - delta);
      }
      return { ...p, currentStock: held, purchaseRate: rate };
    }),
  };
}

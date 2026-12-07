/** The history of one item: what moved it, newest first. */
import type { StockMovement, Voucher } from '../types/accounting';
import { round2 } from '../types/accounting';
import { savedAt } from './entryOrder';
import { isEditedOut } from './correctVoucher';

/** How a movement changes total stock. A transfer only moves it between warehouses. */
export function movementDelta(m: Pick<StockMovement, 'movementType' | 'quantity'>): number {
  const quantity = Number(m.quantity) || 0;
  if (m.movementType === 'transfer') return 0;
  if (m.movementType === 'adjustment' || m.movementType === 'count') return quantity;
  const inbound = m.movementType === 'in' || m.movementType === 'purchase' || m.movementType === 'sales_return';
  return inbound ? Math.abs(quantity) : -Math.abs(quantity);
}

export interface ProductEntry {
  key: string;
  date: string;
  /** The invoice, bill or journal the entry belongs to, when it is one that lists the item. */
  voucher?: Voucher;
  /** The movement, when there is no such voucher (opening stock, stock in/out, transfer, count). */
  movement?: StockMovement;
  quantity: number;
  rate: number;
  /** False for drafts, services and cancelled entries: the stock did not change. */
  movedStock: boolean;
  /** A movement whose ledger entry was cancelled (it and its reversal both stay in the history). */
  cancelled?: boolean;
}

export function productEntries(
  productId: string,
  vouchers: Voucher[],
  movements: StockMovement[]
): ProductEntry[] {
  const own = movements.filter((m) => m.productId === productId);
  // An entry that was edited shows only as its corrected copy.
  const editedOut = new Set(vouchers.filter(isEditedOut).map((v) => v.id));
  const listed = vouchers.filter((v) => !editedOut.has(v.id) && (v.items || []).some((i) => i.productId === productId));
  const listedIds = new Set(listed.map((v) => v.id));
  const cancelledIds = new Set(vouchers.filter((v) => v.status === 'cancelled').map((v) => v.id));

  const entries: ProductEntry[] = listed.map((voucher) => {
    const lines = (voucher.items || []).filter((i) => i.productId === productId);
    const moves = own.filter((m) => m.voucherId === voucher.id);
    const movedStock = moves.length > 0 && voucher.status !== 'cancelled';
    return {
      key: voucher.id,
      date: voucher.date,
      voucher,
      quantity: movedStock
        ? round2(moves.reduce((s, m) => s + movementDelta(m), 0))
        : round2(lines.reduce((s, i) => s + (Number(i.quantity) || 0), 0)),
      rate: Number(lines[0]?.rate) || 0,
      movedStock,
    };
  });
  for (const movement of own) {
    // A cancelled voucher's movements and their reversals are covered by its one card.
    if (movement.voucherId && (listedIds.has(movement.voucherId) || editedOut.has(movement.voucherId))) continue;
    entries.push({
      key: movement.id,
      date: movement.date,
      movement,
      quantity: movement.movementType === 'transfer' ? Math.abs(movement.quantity) : movementDelta(movement),
      rate: Number(movement.rate) || 0,
      movedStock: true,
      cancelled: Boolean(movement.voucherId) && cancelledIds.has(movement.voucherId as string),
    });
  }
  // Opening stock stays last among entries of the same day.
  const opening = (e: ProductEntry) => (e.movement?.voucherNumber === 'OPENING' ? 1 : 0);
  return entries.sort((a, b) => b.date.localeCompare(a.date) || opening(a) - opening(b));
}

/** Movements oldest first, each with the stock left after it. */
export function productLedger(productId: string, movements: StockMovement[]) {
  const opening = (m: StockMovement) => (m.voucherNumber === 'OPENING' ? 0 : 1);
  let running = 0;
  return movements
    .filter((m) => m.productId === productId)
    .map((m, index) => ({ m, index, saved: savedAt(m.createdAt) }))
    .sort((a, b) => a.m.date.localeCompare(b.m.date) || opening(a.m) - opening(b.m) || a.saved - b.saved || a.index - b.index)
    .map(({ m }) => m)
    .map((m) => {
      const delta = movementDelta(m);
      running = round2(running + delta);
      return { ...m, delta, running };
    });
}

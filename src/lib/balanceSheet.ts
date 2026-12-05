import type { Account, JournalEntry, Product, StockMovement, TaxRate, Voucher } from '../types/accounting';
import { round2 } from '../types/accounting';
import { computeAccountBalances, generateFinancialReports, isService } from './accountingEngine';
import { movementDelta } from './productActivity';

export interface BalanceSheetLine {
  name: string;
  /** Set for ledger accounts, so the account can be opened from the line. */
  accountId?: string;
  amount: number;
}

export interface BalanceSheetGroup {
  key: string;
  title: string;
  lines: BalanceSheetLine[];
  total: number;
}

export interface BalanceSheet {
  assets: BalanceSheetGroup[];
  liabilities: BalanceSheetGroup[];
  equity: BalanceSheetGroup[];
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  /** Assets minus liabilities and equity. Zero unless the ledger itself does not balance. */
  difference: number;
}

const sum = (rows: Array<{ amount: number }>) => round2(rows.reduce((s, r) => s + r.amount, 0));
const groupTotal = (groups: BalanceSheetGroup[]) => round2(groups.reduce((s, g) => s + g.total, 0));

function group(key: string, title: string, lines: BalanceSheetLine[]): BalanceSheetGroup {
  const shown = lines.filter((l) => Math.abs(l.amount) > 0.001);
  return { key, title, lines: shown, total: sum(shown) };
}

/**
 * The position at the end of `asOf` (everything recorded when it is omitted).
 *
 * A customer who has paid in advance is shown with the liabilities, and a supplier paid in advance
 * with the assets. Opening balances and opening stock entered without a matching entry are the
 * owner's "Opening Balance Equity". Whatever is still unexplained is reported as a difference.
 */
export function buildBalanceSheet(params: {
  accounts: Account[];
  journalEntries: JournalEntry[];
  vouchers: Voucher[];
  products: Product[];
  taxRates: TaxRate[];
  stockMovements: StockMovement[];
  asOf?: string;
}): BalanceSheet {
  const { accounts, journalEntries, vouchers, taxRates, asOf } = params;

  // Stock as it stood on the date: undo what moved later. Opening stock is an opening balance, so
  // it counts from the start whatever day it was typed in.
  const later = (m: StockMovement) => Boolean(asOf) && m.date > (asOf as string) && m.voucherNumber !== 'OPENING';
  const movedLater = new Map<string, number>();
  for (const m of params.stockMovements) {
    if (later(m)) movedLater.set(m.productId, (movedLater.get(m.productId) || 0) + movementDelta(m));
  }
  const stockMovements = params.stockMovements.filter((m) => !later(m));
  const products = params.products
    // Decided on today's stock, so an item is not mistaken for a service by the rewind below.
    .filter((p) => !isService(p))
    .map((p) =>
      movedLater.has(p.id)
        ? { ...p, currentStock: round2((Number(p.currentStock) || 0) - (movedLater.get(p.id) || 0)) }
        : p
    );

  const fin = generateFinancialReports({
    accounts,
    journalEntries,
    vouchers,
    products,
    taxRates,
    stockMovements,
    dateTo: asOf,
  });
  const balances = computeAccountBalances(accounts, journalEntries, undefined, asOf);

  const lines = (match: (b: (typeof balances)[number]) => boolean, sign = 1): BalanceSheetLine[] =>
    balances
      .filter(match)
      .map((b) => ({ name: b.name, accountId: b.id, amount: round2(b.displayBalance * sign) }))
      .sort((a, b) => a.name.localeCompare(b.name));

  const assets = [
    group('cash', 'Cash in Hand', lines((b) => b.category === 'Cash-in-hand')),
    group('bank', 'Bank Accounts', lines((b) => b.category === 'Bank Accounts')),
    group('receivables', 'Customers (Receivable)', lines((b) => b.category === 'Customers' && b.displayBalance > 0)),
    group('stock', 'Stock in Hand', [{ name: 'Closing Stock', amount: fin.closingStockValue }]),
    group('supplierAdvances', 'Advances to Suppliers', lines((b) => b.category === 'Suppliers' && b.displayBalance < 0, -1)),
    // The Inventory ledger is already inside the closing stock value.
    group('otherAssets', 'Other Assets', lines((b) => b.category === 'Assets' && b.systemCode !== 'INVENTORY_MAIN')),
  ];
  const liabilities = [
    group('payables', 'Suppliers (Payable)', lines((b) => b.category === 'Suppliers' && b.displayBalance > 0)),
    group('customerAdvances', 'Advances from Customers', lines((b) => b.category === 'Customers' && b.displayBalance < 0, -1)),
    group('otherLiabilities', 'Other Liabilities', lines((b) => b.category === 'Liabilities')),
  ];

  const openingSigned = accounts.reduce(
    (s, a) => s + (a.openingType === 'Dr' ? 1 : -1) * (Number(a.openingBalance) || 0),
    0
  );
  const equity = [
    group('capital', 'Capital Accounts', lines((b) => b.category === 'Capital Accounts')),
    group('profit', 'Profit & Loss', [
      { name: fin.netProfit >= 0 ? 'Net Profit (to date)' : 'Net Loss (to date)', amount: fin.netProfit },
    ]),
    group('opening', 'Opening Balances', [
      { name: 'Opening Balance Equity', amount: round2(openingSigned + fin.openingStockValue) },
    ]),
  ];

  const totalAssets = groupTotal(assets);
  const totalLiabilities = groupTotal(liabilities);
  const totalEquity = groupTotal(equity);
  const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquity);
  const difference = round2(totalAssets - totalLiabilitiesAndEquity);

  const used = (groups: BalanceSheetGroup[]) => groups.filter((g) => g.lines.length > 0);
  return {
    assets: used(assets),
    liabilities: used(liabilities),
    equity: used(equity),
    totalAssets,
    totalLiabilities,
    totalEquity,
    totalLiabilitiesAndEquity,
    difference: Math.abs(difference) < 0.01 ? 0 : difference,
  };
}

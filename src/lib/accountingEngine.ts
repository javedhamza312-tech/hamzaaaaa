import {
  PaymentRecord,
  Account,
  AccountCategory,
  AccountWithBalance,
  ExpenseRecord,
  JournalEntry,
  JournalLineInput,
  Product,
  StockMovement,
  TaxRate,
  Voucher,
  addMoney,
  fromMinor,
  round2,
  subMoney,
  toMinor,
  VoucherLineItem,
} from '../types/accounting';
import {
  isCashOrBankAccount,
  isEligiblePurchaseAccount,
  isEligibleSalesAccount,
  requireSystemAccount,
} from './chartOfAccounts';
import { noteIssueCost, noteUnitCost, purchaseUnitCost } from './costing';
import { currencyLabel, getDisplayFormat } from './displayFormat';
import { savedAt } from './entryOrder';
import { productsAsOf } from './stockAsOf';
import { lineTaxableValues } from './invoiceTotals';
import { appliedReturnCredit, reportVouchers } from './settlement';

/**
 * Items in this category are services (labour, freight…): they are sold and bought like any item
 * but hold no stock, so they never change quantities, item cost or Cost of Goods Sold.
 */
export const SERVICE_CATEGORY = 'Service';
// An item that already holds stock stays a stock item, whatever its category is called.
export const isService = (product: Partial<Pick<Product, 'category' | 'openingStock' | 'currentStock'>> | undefined): boolean =>
  product?.category === SERVICE_CATEGORY && !Number(product.openingStock) && !Number(product.currentStock);

/**
 * Perpetual-inventory Cost of Goods Sold lines for stock products on a sales-side voucher.
 * - sales: Dr Cost of Goods Sold / Cr Inventory at product cost (purchaseRate × qty)
 * - sales_return / credit_note that return goods to stock: the reverse
 * Lines for custom/service items (no productId) or products with zero cost are skipped.
 */
export function buildCogsJournalLines(params: {
  voucherType: Voucher['voucherType'];
  items: VoucherLineItem[];
  productsById: Map<string, Pick<Product, 'id' | 'purchaseRate'> & Partial<Pick<Product, 'category' | 'openingStock' | 'currentStock'>>>;
  accounts: Account[];
  returnStock?: boolean;
}): JournalLineInput[] {
  const { voucherType, items, productsById, accounts, returnStock = true } = params;
  const isSale = voucherType === 'sales';
  const isStockReturn = (voucherType === 'sales_return' || voucherType === 'credit_note') && returnStock;
  if (!isSale && !isStockReturn) return [];

  let costMinor = 0;
  for (const item of items) {
    if (!item.productId) continue;
    const prod = productsById.get(item.productId);
    if (!prod || isService(prod)) continue;
    costMinor += toMinor(Math.abs(Number(item.quantity) || 0) * (Number(prod.purchaseRate) || 0));
  }
  if (costMinor <= 0) return [];
  const cost = fromMinor(costMinor);

  const cogs = requireSystemAccount(accounts, 'COST_OF_GOODS_SOLD');
  const inventory = requireSystemAccount(accounts, 'INVENTORY_MAIN');
  const drAcc = isSale ? cogs : inventory;
  const crAcc = isSale ? inventory : cogs;
  return [
    {
      accountId: drAcc.id,
      accountName: drAcc.name,
      accountCategory: drAcc.category,
      debit: cost,
      credit: 0,
      narration: isSale ? 'Cost of goods sold' : 'Returned goods back to inventory at cost',
    },
    {
      accountId: crAcc.id,
      accountName: crAcc.name,
      accountCategory: crAcc.category,
      debit: 0,
      credit: cost,
      narration: isSale ? 'Inventory issued at cost' : 'Cost of goods sold reversal',
    },
  ];
}

export function isDebitNature(category: AccountCategory): boolean {
  return (
    category === 'Cash-in-hand' ||
    category === 'Bank Accounts' ||
    category === 'Customers' ||
    category === 'Expense Accounts' ||
    category === 'Assets'
  );
}

export function formatCurrency(amount: number, currency = 'PKR', locale = 'en-PK'): string {
  const safe = Number.isFinite(amount) ? round2(amount) : 0;
  const { decimals } = getDisplayFormat();
  // A negative amount that rounds to nothing (-0.20 shown with no decimals) is written as plain 0.
  const shown = Math.abs(safe).toLocaleString(locale || 'en-PK', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const isZero = Number(shown.replace(/[^0-9]/g, '')) === 0;
  const prefix = safe < 0 && !isZero ? '-' : '';
  return `${prefix}${currencyLabel(currency)} ${shown}`;
}

/**
 * A plain number for tables. It may be an amount or a quantity, so the owner's "decimals" setting only hides
 * a useless ".00" (whole numbers); a real fraction is always shown, up to 2 decimals.
 */
export function formatNumber(amount: number, locale = 'en-PK'): string {
  const safe = Number.isFinite(amount) ? round2(amount) : 0;
  const { decimals } = getDisplayFormat();
  return safe.toLocaleString(locale || 'en-PK', {
    minimumFractionDigits: decimals === 2 ? 2 : Number.isInteger(safe) ? 0 : decimals,
    maximumFractionDigits: 2,
  });
}

export function formatDateDisplay(
  isoDate: string | undefined,
  format: 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'MM/DD/YYYY' = 'DD-MM-YYYY'
): string {
  if (!isoDate) return '';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return isoDate;
  const [y, m, d] = parts;
  if (format === 'YYYY-MM-DD') return `${y}-${m}-${d}`;
  if (format === 'MM/DD/YYYY') return `${m}/${d}/${y}`;
  return `${d}-${m}-${y}`;
}

export function calculateFxGainLoss(
  invoiceRate: number,
  settlementRate: number,
  foreignAmount: number
): number {
  const diffMinor = Math.round((settlementRate - invoiceRate) * foreignAmount * 100);
  return fromMinor(diffMinor);
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seven' + 'ty', 'Eighty', 'Ninety'];

function chunkToWords(num: number): string {
  if (num === 0) return '';
  if (num < 20) return ONES[num];
  if (num < 100) {
    const t = Math.floor(num / 10);
    const o = num % 10;
    return `${TENS[t]}${o ? ` ${ONES[o]}` : ''}`;
  }
  const h = Math.floor(num / 100);
  const rem = num % 100;
  return `${ONES[h]} Hundred${rem ? ` ${chunkToWords(rem)}` : ''}`;
}

export function numberToWords(amount: number, currency = 'PKR'): string {
  const totalMinor = Math.max(0, toMinor(amount));
  const whole = Math.floor(totalMinor / 100);
  const cents = totalMinor % 100;

  const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];
  let words = '';
  if (whole === 0) {
    words = 'Zero';
  } else {
    let n = whole;
    let idx = 0;
    const parts: string[] = [];
    while (n > 0 && idx < scales.length) {
      const chunk = n % 1000;
      if (chunk > 0) {
        const w = chunkToWords(chunk);
        parts.unshift(scales[idx] ? `${w} ${scales[idx]}` : w);
      }
      n = Math.floor(n / 1000);
      idx++;
    }
    words = parts.join(' ');
  }

  const subUnit =
    currency === 'PKR' || currency === 'INR'
      ? 'Paisa'
      : currency === 'AED' || currency === 'SAR'
        ? 'Halala'
        : currency === 'GBP'
          ? 'Pence'
          : 'Cents';

  if (cents > 0) {
    return `${currency} ${words} and ${chunkToWords(cents)} ${subUnit} Only`;
  }
  return `${currency} ${words} Only`;
}

export function computeAccountBalances(
  accounts: Account[],
  journalEntries: JournalEntry[],
  dateFrom?: string,
  dateTo?: string
): AccountWithBalance[] {
  const statsMap = new Map<
    string,
    { priorDrMinor: number; priorCrMinor: number; drMinor: number; crMinor: number; count: number }
  >();

  for (const acc of accounts) {
    statsMap.set(acc.id, { priorDrMinor: 0, priorCrMinor: 0, drMinor: 0, crMinor: 0, count: 0 });
  }

  for (const entry of journalEntries) {
    const stat = statsMap.get(entry.accountId);
    if (!stat) continue;

    const drM = toMinor(entry.debit || 0);
    const crM = toMinor(entry.credit || 0);

    if (dateFrom && entry.date < dateFrom) {
      stat.priorDrMinor += drM;
      stat.priorCrMinor += crM;
      continue;
    }
    if (dateTo && entry.date > dateTo) {
      continue;
    }
    stat.drMinor += drM;
    stat.crMinor += crM;
    stat.count += 1;
  }

  return accounts.map((acc) => {
    const st = statsMap.get(acc.id) || {
      priorDrMinor: 0,
      priorCrMinor: 0,
      drMinor: 0,
      crMinor: 0,
      count: 0,
    };
    const openMinor =
      (acc.openingType === 'Dr' ? toMinor(acc.openingBalance) : -toMinor(acc.openingBalance)) +
      st.priorDrMinor -
      st.priorCrMinor;
    const netSignedMinor = openMinor + st.drMinor - st.crMinor;
    const balanceSide: 'Dr' | 'Cr' =
      netSignedMinor === 0
        ? isDebitNature(acc.category)
          ? 'Dr'
          : 'Cr'
        : netSignedMinor > 0
          ? 'Dr'
          : 'Cr';

    const debitNature = isDebitNature(acc.category);
    const displayMinor = debitNature ? netSignedMinor : -netSignedMinor;

    return {
      ...acc,
      totalDebit: fromMinor(st.drMinor),
      totalCredit: fromMinor(st.crMinor),
      netBalance: fromMinor(Math.abs(netSignedMinor)),
      balanceSide,
      displayBalance: fromMinor(displayMinor),
      transactionCount: st.count,
    };
  });
}

export interface LedgerRow {
  id: string;
  date: string;
  voucherId: string;
  voucherNumber: string;
  voucherType: string;
  narration: string;
  debit: number;
  credit: number;
  runningBalance: number;
  balanceSide: 'Dr' | 'Cr';
  reconciled?: boolean;
  chequeNumber?: string;
  chequeStatus?: 'pending' | 'cleared' | 'bounced';
}

export function buildAccountLedger(
  account: Account,
  journalEntries: JournalEntry[],
  dateFrom?: string,
  dateTo?: string
): { openingSigned: number; rows: LedgerRow[]; closingSigned: number } {
  const accountEntries = journalEntries
    .filter((e) => e.accountId === account.id)
    .sort((a, b) =>
      a.date !== b.date ? a.date.localeCompare(b.date) : a.voucherNumber.localeCompare(b.voucherNumber)
    );

  let openingMinor =
    account.openingType === 'Dr' ? toMinor(account.openingBalance) : -toMinor(account.openingBalance);
  const periodEntries: JournalEntry[] = [];

  for (const e of accountEntries) {
    if (dateFrom && e.date < dateFrom) {
      openingMinor += toMinor(e.debit) - toMinor(e.credit);
    } else if (!dateTo || e.date <= dateTo) {
      periodEntries.push(e);
    }
  }

  let runningMinor = openingMinor;
  const rows: LedgerRow[] = periodEntries.map((e) => {
    runningMinor += toMinor(e.debit) - toMinor(e.credit);
    return {
      id: e.id,
      date: e.date,
      voucherId: e.voucherId,
      voucherNumber: e.voucherNumber,
      voucherType: e.voucherType,
      narration: e.narration || e.voucherType.replace('_', ' ').toUpperCase(),
      debit: round2(e.debit),
      credit: round2(e.credit),
      runningBalance: fromMinor(Math.abs(runningMinor)),
      balanceSide: runningMinor >= 0 ? 'Dr' : 'Cr',
      reconciled: e.reconciled,
      chequeNumber: e.chequeNumber,
      chequeStatus: e.chequeStatus,
    };
  });

  return {
    openingSigned: fromMinor(openingMinor),
    rows,
    closingSigned: fromMinor(runningMinor),
  };
}

export function assertBalancedLines(lines: JournalLineInput[]): JournalLineInput[] {
  const clean = lines
    .map((l) => ({
      ...l,
      debit: round2(Math.max(0, l.debit)),
      credit: round2(Math.max(0, l.credit)),
    }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  if (clean.length < 2) {
    throw new Error('Double-entry voucher requires at least one debit and one credit line.');
  }

  const totalDrMinor = clean.reduce((s, l) => s + toMinor(l.debit), 0);
  const totalCrMinor = clean.reduce((s, l) => s + toMinor(l.credit), 0);

  if (Math.abs(totalDrMinor - totalCrMinor) > 1) {
    throw new Error(
      `Unbalanced journal entry: Debit (${fromMinor(totalDrMinor)}) != Credit (${fromMinor(totalCrMinor)}).`
    );
  }
  return clean;
}

export function buildVoucherJournalLines(params: {
  voucherType: Voucher['voucherType'];
  accounts: Account[];
  partyAccount?: Account | null;
  primaryAccount?: Account | null;
  paymentAccount?: Account | null;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  taxInclusive?: boolean;
  otherCharges: number;
  grandTotal: number;
  paidAmount: number;
  manualLines?: JournalLineInput[];
  narration?: string;
}): JournalLineInput[] {
  const {
    voucherType,
    accounts,
    partyAccount,
    primaryAccount,
    paymentAccount,
    subtotal,
    discountAmount,
    taxAmount,
    taxInclusive = false,
    otherCharges,
    grandTotal,
    paidAmount,
    manualLines,
    narration,
  } = params;

  // ROOT-CAUSE FIX: system accounts used to be resolved eagerly for EVERY voucher type, so a
  // Purchase threw "Missing required ledger account (SALES_MAIN)" whenever the Sales account was
  // absent, and an absent account silently fell back to "first account in the same category".
  // Accounts are now resolved lazily — only the ones the specific voucher type actually posts to —
  // strictly by systemCode, so Sales and Purchase configurations are fully independent.
  const sys = (code: string): Account => requireSystemAccount(accounts, code);
  const cashAcc = (): Account => sys('CASH_MAIN');
  /** For cash (partyless) trades the money moves through the selected Cash/Bank account. */
  const settlementAcc = (): Account =>
    paymentAccount && isCashOrBankAccount(paymentAccount) ? paymentAccount : cashAcc();
  const taxAcc = (): Account => sys('TAX_PAYABLE');
  const discAllowedAcc = (): Account => sys('DISCOUNT_ALLOWED');
  const discReceivedAcc = (): Account => sys('DISCOUNT_RECEIVED');
  const otherChargesAcc = (): Account => sys('OTHER_CHARGES');

  const isSalesSide = voucherType === 'sales' || voucherType === 'sales_return' || voucherType === 'credit_note';
  const isPurchaseSide =
    voucherType === 'purchase' || voucherType === 'purchase_return' || voucherType === 'debit_note';

  if (isSalesSide && primaryAccount && !isEligibleSalesAccount(primaryAccount)) {
    throw new Error(
      `"${primaryAccount.name}" (${primaryAccount.category}) cannot be used as the Sales account. Choose an active Income account such as Sales Account.`
    );
  }
  if (isPurchaseSide && primaryAccount && !isEligiblePurchaseAccount(primaryAccount)) {
    throw new Error(
      `"${primaryAccount.name}" (${primaryAccount.category}) cannot be used as the Purchase account. Choose Inventory, Purchase Account or another expense/asset account.`
    );
  }
  if (paymentAccount && !isCashOrBankAccount(paymentAccount) && voucherType !== 'contra') {
    throw new Error(`"${paymentAccount.name}" is not a Cash or Bank account and cannot be used for payment.`);
  }

  const salesAccOnce = { v: null as Account | null };
  const salesAcc = (): Account => (salesAccOnce.v ||= primaryAccount || sys('SALES_MAIN'));
  const purchaseAccOnce = { v: null as Account | null };
  const purchaseAcc = (): Account => (purchaseAccOnce.v ||= primaryAccount || sys('PURCHASE_MAIN'));

  const lines: JournalLineInput[] = [];

  if (voucherType === 'sales') {
    const debitTarget = partyAccount || settlementAcc();
    const salesCreditAmount = taxInclusive ? Math.max(0, subMoney(subtotal, taxAmount)) : round2(subtotal);
    lines.push({
      accountId: debitTarget.id,
      accountName: debitTarget.name,
      accountCategory: debitTarget.category,
      debit: round2(grandTotal),
      credit: 0,
      narration: narration || 'Sales Invoice',
    });
    if (discountAmount > 0) {
      lines.push({
        accountId: discAllowedAcc().id,
        accountName: discAllowedAcc().name,
        accountCategory: discAllowedAcc().category,
        debit: round2(discountAmount),
        credit: 0,
        narration: 'Sales Discount',
      });
    }
    if (salesCreditAmount > 0) {
      lines.push({
        accountId: salesAcc().id,
        accountName: salesAcc().name,
        accountCategory: salesAcc().category,
        debit: 0,
        credit: salesCreditAmount,
        narration: narration || 'Sales Revenue',
      });
    }
    if (taxAmount > 0) {
      lines.push({
        accountId: taxAcc().id,
        accountName: taxAcc().name,
        accountCategory: taxAcc().category,
        debit: 0,
        credit: round2(taxAmount),
        narration: 'Output GST / Tax',
      });
    }
    if (otherCharges > 0) {
      lines.push({
        accountId: otherChargesAcc().id,
        accountName: otherChargesAcc().name,
        accountCategory: otherChargesAcc().category,
        debit: 0,
        credit: round2(otherCharges),
        narration: 'Other Charges',
      });
    }

    if (partyAccount && paidAmount > 0) {
      const payTarget = paymentAccount || cashAcc();
      lines.push({
        accountId: payTarget.id,
        accountName: payTarget.name,
        accountCategory: payTarget.category,
        debit: round2(paidAmount),
        credit: 0,
        narration: 'Payment received on invoice',
      });
      lines.push({
        accountId: partyAccount.id,
        accountName: partyAccount.name,
        accountCategory: partyAccount.category,
        debit: 0,
        credit: round2(paidAmount),
        narration: 'Payment received on invoice',
      });
    }
    return assertBalancedLines(lines);
  }

  if (voucherType === 'purchase') {
    const creditTarget = partyAccount || settlementAcc();
    const purchaseDebitAmount = taxInclusive ? Math.max(0, subMoney(subtotal, taxAmount)) : round2(subtotal);
    if (purchaseDebitAmount > 0) {
      lines.push({
        accountId: purchaseAcc().id,
        accountName: purchaseAcc().name,
        accountCategory: purchaseAcc().category,
        debit: purchaseDebitAmount,
        credit: 0,
        narration: narration || 'Purchases',
      });
    }
    if (taxAmount > 0) {
      lines.push({
        accountId: taxAcc().id,
        accountName: taxAcc().name,
        accountCategory: taxAcc().category,
        debit: round2(taxAmount),
        credit: 0,
        narration: 'Input GST / Tax',
      });
    }
    if (otherCharges > 0) {
      lines.push({
        accountId: purchaseAcc().id,
        accountName: purchaseAcc().name,
        accountCategory: purchaseAcc().category,
        debit: round2(otherCharges),
        credit: 0,
        narration: 'Purchase Freight / Other Charges',
      });
    }
    if (discountAmount > 0) {
      lines.push({
        accountId: discReceivedAcc().id,
        accountName: discReceivedAcc().name,
        accountCategory: discReceivedAcc().category,
        debit: 0,
        credit: round2(discountAmount),
        narration: 'Purchase Discount',
      });
    }
    lines.push({
      accountId: creditTarget.id,
      accountName: creditTarget.name,
      accountCategory: creditTarget.category,
      debit: 0,
      credit: round2(grandTotal),
      narration: narration || 'Purchase Bill',
    });

    if (partyAccount && paidAmount > 0) {
      const paySource = paymentAccount || cashAcc();
      lines.push({
        accountId: partyAccount.id,
        accountName: partyAccount.name,
        accountCategory: partyAccount.category,
        debit: round2(paidAmount),
        credit: 0,
        narration: 'Paid on purchase bill',
      });
      lines.push({
        accountId: paySource.id,
        accountName: paySource.name,
        accountCategory: paySource.category,
        debit: 0,
        credit: round2(paidAmount),
        narration: 'Paid on purchase bill',
      });
    }
    return assertBalancedLines(lines);
  }

  if (voucherType === 'sales_return' || voucherType === 'credit_note') {
    const isCN = voucherType === 'credit_note';
    const creditTarget = partyAccount || settlementAcc();
    const salesDebitAmount = taxInclusive ? Math.max(0, subMoney(subtotal, taxAmount)) : round2(subtotal);
    if (salesDebitAmount > 0) {
      lines.push({
        accountId: salesAcc().id,
        accountName: salesAcc().name,
        accountCategory: salesAcc().category,
        debit: salesDebitAmount,
        credit: 0,
        narration: narration || (isCN ? 'Credit Note Revenue Adjustment' : 'Sales Return'),
      });
    }
    if (taxAmount > 0) {
      lines.push({
        accountId: taxAcc().id,
        accountName: taxAcc().name,
        accountCategory: taxAcc().category,
        debit: round2(taxAmount),
        credit: 0,
        narration: isCN ? 'Credit Note Tax Reversal' : 'Sales Return Tax Reversal',
      });
    }
    if (otherCharges > 0) {
      lines.push({
        accountId: otherChargesAcc().id,
        accountName: otherChargesAcc().name,
        accountCategory: otherChargesAcc().category,
        debit: round2(otherCharges),
        credit: 0,
        narration: 'Return Other Charges',
      });
    }
    if (discountAmount > 0) {
      lines.push({
        accountId: discAllowedAcc().id,
        accountName: discAllowedAcc().name,
        accountCategory: discAllowedAcc().category,
        debit: 0,
        credit: round2(discountAmount),
        narration: 'Discount Reversal',
      });
    }
    lines.push({
      accountId: creditTarget.id,
      accountName: creditTarget.name,
      accountCategory: creditTarget.category,
      debit: 0,
      credit: round2(grandTotal),
      narration: narration || (isCN ? 'Credit Note Issued' : 'Sales Return Credit Note'),
    });

    if (partyAccount && paidAmount > 0) {
      const paySource = paymentAccount || cashAcc();
      lines.push({
        accountId: partyAccount.id,
        accountName: partyAccount.name,
        accountCategory: partyAccount.category,
        debit: round2(paidAmount),
        credit: 0,
        narration: 'Cash/Bank Refund on Credit Note',
      });
      lines.push({
        accountId: paySource.id,
        accountName: paySource.name,
        accountCategory: paySource.category,
        debit: 0,
        credit: round2(paidAmount),
        narration: 'Cash/Bank Refund on Credit Note',
      });
    }
    return assertBalancedLines(lines);
  }

  if (voucherType === 'purchase_return' || voucherType === 'debit_note') {
    const isDN = voucherType === 'debit_note';
    const debitTarget = partyAccount || settlementAcc();
    const purCreditAmount = taxInclusive ? Math.max(0, subMoney(subtotal, taxAmount)) : round2(subtotal);
    lines.push({
      accountId: debitTarget.id,
      accountName: debitTarget.name,
      accountCategory: debitTarget.category,
      debit: round2(grandTotal),
      credit: 0,
      narration: narration || (isDN ? 'Debit Note Issued' : 'Purchase Return Debit Note'),
    });
    if (discountAmount > 0) {
      lines.push({
        accountId: discReceivedAcc().id,
        accountName: discReceivedAcc().name,
        accountCategory: discReceivedAcc().category,
        debit: round2(discountAmount),
        credit: 0,
        narration: 'Discount Reversal',
      });
    }
    if (purCreditAmount > 0) {
      lines.push({
        accountId: purchaseAcc().id,
        accountName: purchaseAcc().name,
        accountCategory: purchaseAcc().category,
        debit: 0,
        credit: purCreditAmount,
        narration: narration || (isDN ? 'Debit Note Purchase Adjustment' : 'Purchase Return'),
      });
    }
    if (taxAmount > 0) {
      lines.push({
        accountId: taxAcc().id,
        accountName: taxAcc().name,
        accountCategory: taxAcc().category,
        debit: 0,
        credit: round2(taxAmount),
        narration: isDN ? 'Debit Note Tax Reversal' : 'Purchase Return Tax Reversal',
      });
    }
    if (otherCharges > 0) {
      lines.push({
        accountId: purchaseAcc().id,
        accountName: purchaseAcc().name,
        accountCategory: purchaseAcc().category,
        debit: 0,
        credit: round2(otherCharges),
        narration: 'Return Other Charges',
      });
    }

    if (partyAccount && paidAmount > 0) {
      const payTarget = paymentAccount || cashAcc();
      lines.push({
        accountId: payTarget.id,
        accountName: payTarget.name,
        accountCategory: payTarget.category,
        debit: round2(paidAmount),
        credit: 0,
        narration: 'Cash/Bank Refund Received on Debit Note',
      });
      lines.push({
        accountId: partyAccount.id,
        accountName: partyAccount.name,
        accountCategory: partyAccount.category,
        debit: 0,
        credit: round2(paidAmount),
        narration: 'Cash/Bank Refund Received on Debit Note',
      });
    }
    return assertBalancedLines(lines);
  }

  if (voucherType === 'receipt') {
    if (!partyAccount || !paymentAccount) {
      throw new Error('Receipt voucher requires both receiving Cash/Bank and Party/Income account.');
    }
    return assertBalancedLines([
      {
        accountId: paymentAccount.id,
        accountName: paymentAccount.name,
        accountCategory: paymentAccount.category,
        debit: round2(grandTotal),
        credit: 0,
        narration: narration || `Receipt from ${partyAccount.name}`,
      },
      {
        accountId: partyAccount.id,
        accountName: partyAccount.name,
        accountCategory: partyAccount.category,
        debit: 0,
        credit: round2(grandTotal),
        narration: narration || `Receipt into ${paymentAccount.name}`,
      },
    ]);
  }

  if (voucherType === 'payment') {
    // Several expenses paid together: one debit per item, one credit for the money.
    const split = (manualLines || []).filter((l) => l.accountId && l.debit > 0);
    if (split.length > 0) {
      if (!paymentAccount) throw new Error('Select the Cash or Bank account used for this payment.');
      if (split.some((l) => l.accountId === paymentAccount.id)) {
        throw new Error(`"${paymentAccount.name}" cannot be both paid from and paid to.`);
      }
      return assertBalancedLines([
        ...split.map((l) => ({
          ...l,
          debit: round2(l.debit),
          credit: 0,
          narration: l.narration || narration || `Payment via ${paymentAccount.name}`,
        })),
        {
          accountId: paymentAccount.id,
          accountName: paymentAccount.name,
          accountCategory: paymentAccount.category,
          debit: 0,
          credit: round2(grandTotal),
          narration: narration || 'Expenses paid',
        },
      ]);
    }
    if (!partyAccount || !paymentAccount) {
      throw new Error('Payment voucher requires both paying Cash/Bank and Party/Expense account.');
    }
    return assertBalancedLines([
      {
        accountId: partyAccount.id,
        accountName: partyAccount.name,
        accountCategory: partyAccount.category,
        debit: round2(grandTotal),
        credit: 0,
        narration: narration || `Payment via ${paymentAccount.name}`,
      },
      {
        accountId: paymentAccount.id,
        accountName: paymentAccount.name,
        accountCategory: paymentAccount.category,
        debit: 0,
        credit: round2(grandTotal),
        narration: narration || `Payment to ${partyAccount.name}`,
      },
    ]);
  }

  if (voucherType === 'contra') {
    if (!primaryAccount || !paymentAccount) {
      throw new Error('Contra voucher requires both source and destination Cash/Bank accounts.');
    }
    return assertBalancedLines([
      {
        accountId: primaryAccount.id,
        accountName: primaryAccount.name,
        accountCategory: primaryAccount.category,
        debit: round2(grandTotal),
        credit: 0,
        narration: narration || `Transfer from ${paymentAccount.name}`,
      },
      {
        accountId: paymentAccount.id,
        accountName: paymentAccount.name,
        accountCategory: paymentAccount.category,
        debit: 0,
        credit: round2(grandTotal),
        narration: narration || `Transfer to ${primaryAccount.name}`,
      },
    ]);
  }

  if (voucherType === 'journal') {
    if (!manualLines || manualLines.length < 2) {
      throw new Error('Journal voucher requires at least 2 lines.');
    }
    return assertBalancedLines(manualLines);
  }

  throw new Error('Unsupported voucher type');
}

export interface ProductInventoryValuation {
  productId: string;
  productName: string;
  method: 'weighted_avg' | 'fifo';
  qtyOnHand: number;
  weightedAvgValue: number;
  fifoValue: number;
  selectedValue: number;
}

/** Opening stock keeps its original cost when later purchases or manufacturing change the average. */
function openingRate(product: Product, movements: StockMovement[]): number {
  const own = movements.filter((m) => m.productId === product.id);
  const revalued = own.some((m) => (m.notes || '').startsWith('Manufactured ') || noteUnitCost(m.notes) !== null);
  const opening = revalued ? own.find((m) => m.voucherNumber === 'OPENING') : undefined;
  return Number(opening ? opening.rate : product.purchaseRate) || 0;
}

/**
 * The part of a purchase line's rate that the bill's discounts took off (line discounts plus this item's share
 * of the invoice discount). The bill keeps stock at the price before discount, so reports take it off here.
 */
function discountShare(bill: Voucher, productId: string): number {
  let gross = 0;
  let net = 0;
  let allNet = 0;
  let lineDiscounts = 0;
  for (const i of bill.items || []) {
    const g = Math.max(0, Number(i.quantity) || 0) * Math.max(0, Number(i.rate) || 0);
    const d = Math.min(g, Math.max(0, Number(i.discountAmount) || 0));
    allNet += g - d;
    lineDiscounts += d;
    if (i.productId === productId) {
      gross += g;
      net += g - d;
    }
  }
  if (gross <= 0) return 0;
  const invoiceDiscount = Math.max(0, (Number(bill.discountAmount) || 0) - lineDiscounts);
  const share = allNet > 0 ? (invoiceDiscount * net) / allNet : 0;
  return Math.min(1, Math.max(0, (gross - net + share) / gross));
}

interface Layer {
  qty: number;
  rate: number;
}

/** What one movement did to stock, so that cancelling it can undo exactly that. */
interface MoveEffect {
  /** Layers this movement added. */
  added: Layer[];
  /** What it took out of the layers. */
  taken: Layer[];
  /** Its part of the discount average: cost before discount, and the discount. */
  gross: number;
  discount: number;
  quantity: number;
}

/**
 * Replays an item's movements oldest first. Gives the FIFO layers (cost after purchase discounts and without
 * included tax) and the part of the stock's cost that is purchase discount.
 */
function replayStock(product: Product, movements: StockMovement[], bills: Map<string, Voucher>) {
  const layers: Layer[] = [];
  const held = { qty: 0, gross: 0, discount: 0 };
  const effects = new Map<string, MoveEffect[]>();
  /** Layers consumed by sales, latest last: a sales return brings these back. */
  const sold: Layer[] = [];
  const fallbackRate = Number(product.purchaseRate) || 0;

  const average = (qty: number, gross: number, discount: number) => {
    held.qty += qty;
    held.gross = Math.max(0, held.gross + gross);
    held.discount = Math.max(0, held.discount + discount);
    if (held.qty <= 0.000001) {
      held.qty = 0;
      held.gross = 0;
      held.discount = 0;
    }
  };
  const discountFraction = () => (held.gross > 0 ? Math.min(1, held.discount / held.gross) : 0);
  /** Takes `qty` off a list of layers, from the front or the back. Returns what was taken. */
  const take = (from: Layer[], qty: number, fromBack = false): Layer[] => {
    const out: Layer[] = [];
    let left = qty;
    while (left > 0.000001 && from.length > 0) {
      const at = fromBack ? from.length - 1 : 0;
      const layer = from[at];
      const part = Math.min(layer.qty, left);
      if (part > 0) out.push({ qty: part, rate: layer.rate });
      layer.qty -= part;
      left -= part;
      if (layer.qty <= 0.000001) from.splice(at, 1);
    }
    return out;
  };
  const total = (list: Layer[]) => list.reduce((sum, l) => sum + l.qty, 0);
  const value = (list: Layer[]) => list.reduce((sum, l) => sum + l.qty * l.rate, 0);

  if (product.openingStock > 0) {
    const rate = openingRate(product, movements);
    layers.push({ qty: Number(product.openingStock), rate });
    average(Number(product.openingStock), Number(product.openingStock) * rate, 0);
  }

  // Same day: the order the entries were saved in (a Stock In before the Stock Out that uses it).
  const moves = movements
    .map((mv, index) => ({ mv, index, saved: savedAt(mv.createdAt) }))
    .sort((a, b) => a.mv.date.localeCompare(b.mv.date) || a.saved - b.saved || a.index - b.index)
    .map((x) => x.mv);

  for (const mv of moves) {
    const q = Math.abs(Number(mv.quantity) || 0);
    // The opening movement is the opening layer added above.
    if (q <= 0 || (mv.voucherNumber === 'OPENING' && product.openingStock > 0)) continue;
    const isInbound =
      mv.movementType === 'in' ||
      mv.movementType === 'purchase' ||
      mv.movementType === 'sales_return' ||
      (mv.movementType === 'adjustment' && mv.quantity > 0) ||
      (mv.movementType === 'count' && mv.quantity > 0);
    const isOutbound =
      mv.movementType === 'out' ||
      mv.movementType === 'sale' ||
      mv.movementType === 'purchase_return' ||
      mv.movementType === 'damaged' ||
      (mv.movementType === 'adjustment' && mv.quantity < 0) ||
      (mv.movementType === 'count' && mv.quantity < 0);
    if (!isInbound && !isOutbound) continue;
    const key = mv.voucherId || '';

    // A cancellation undoes the entry it reverses: the units go back (or come off) at that entry's cost.
    const original =
      key && (mv.notes || '').startsWith('Cancelled #')
        ? (effects.get(key) || []).find((e) => e.quantity > 0.000001)
        : undefined;
    if (original) {
      const part = Math.min(q, original.quantity);
      const fraction = part / original.quantity;
      const gross = original.gross * fraction;
      const discount = original.discount * fraction;
      original.gross -= gross;
      original.discount -= discount;
      original.quantity -= part;
      if (isInbound) {
        const back = take(original.taken, part, true).reverse();
        const short = part - total(back);
        if (short > 0.000001) back.push({ qty: short, rate: back[0]?.rate ?? fallbackRate });
        layers.unshift(...back);
        average(part, gross, discount);
      } else {
        let left = part;
        for (const layer of original.added) {
          const used = Math.min(layer.qty, left);
          layer.qty -= used;
          left -= used;
        }
        for (let i = layers.length - 1; i >= 0; i--) if (layers[i].qty <= 0.000001) layers.splice(i, 1);
        take(layers, left);
        average(-part, -gross, -discount);
      }
      continue;
    }

    const effect: MoveEffect = { added: [], taken: [], gross: 0, discount: 0, quantity: q };
    const bill = key ? bills.get(key) : undefined;
    const purchaseBill =
      bill && (mv.movementType === 'purchase' || mv.movementType === 'purchase_return') ? bill : undefined;
    const share = purchaseBill ? discountShare(purchaseBill, mv.productId) : 0;
    const billRate = Number(mv.rate) || 0;
    const marked = noteUnitCost(mv.notes);
    // Cost of one unit before discount: as noted when saved, else the entry's rate without any included tax.
    const unit = marked ?? (purchaseBill ? purchaseUnitCost(billRate, { subtotal: Number(purchaseBill.subtotal) || 0, taxAmount: Number(purchaseBill.taxAmount) || 0, taxMode: purchaseBill.taxMode }) : billRate);

    if (mv.movementType === 'sales_return') {
      // Goods coming back keep the cost they left at, never the price they were sold for.
      const linked = bill?.linkedVoucherId ? (effects.get(bill.linkedVoucherId) || []).flatMap((e) => e.taken) : [];
      const source = linked.length > 0 ? linked.map((l) => ({ ...l })) : sold.map((l) => ({ ...l }));
      const back = take(source, q, true).reverse();
      take(sold, total(back), true);
      const short = q - total(back);
      if (short > 0.000001) back.push({ qty: short, rate: noteIssueCost(mv.notes) || fallbackRate });
      const cost = value(back);
      const fraction = discountFraction();
      effect.added = back;
      effect.gross = fraction < 1 ? cost / (1 - fraction) : cost;
      effect.discount = effect.gross - cost;
      layers.unshift(...back);
      average(q, effect.gross, effect.discount);
    } else if (isInbound) {
      const before = marked ?? (unit > 0 ? unit : fallbackRate);
      const off = Math.min(before, billRate * share);
      const layer = { qty: q, rate: before - off };
      effect.added = [layer];
      effect.gross = q * before;
      effect.discount = q * off;
      layers.push(layer);
      average(q, effect.gross, effect.discount);
    } else {
      if (purchaseBill) {
        effect.gross = q * unit;
        effect.discount = q * Math.min(unit, billRate * share);
      } else if (held.qty > 0) {
        const part = Math.min(1, q / held.qty);
        effect.gross = held.gross * part;
        effect.discount = held.discount * part;
      }
      effect.taken = take(layers, q);
      if (mv.movementType === 'sale') sold.push(...effect.taken.map((l) => ({ ...l })));
      average(-q, -effect.gross, -effect.discount);
    }

    if (key) {
      const list = effects.get(key);
      if (list) list.push(effect);
      else effects.set(key, [effect]);
    }
  }

  return { layers, discountFraction: discountFraction() };
}

export function computeInventoryValuation(
  products: Product[],
  stockMovements: StockMovement[],
  methodOverride?: 'weighted_avg' | 'fifo',
  /** With these, purchase discounts (and included tax on old bills) are left out of the stock value. */
  vouchers: Voucher[] = []
): {
  items: ProductInventoryValuation[];
  totalWeightedValue: number;
  totalFifoValue: number;
  totalSelectedValue: number;
} {
  const movementsByProduct = new Map<string, StockMovement[]>();
  for (const m of stockMovements) {
    const arr = movementsByProduct.get(m.productId) || [];
    arr.push(m);
    movementsByProduct.set(m.productId, arr);
  }
  const bills = new Map(vouchers.map((v) => [v.id, v]));

  const items: ProductInventoryValuation[] = products.map((p) => {
    const method = methodOverride || p.valuationMethod || 'weighted_avg';
    const qtyOnHand = Math.max(0, Number(p.currentStock) || 0);

    // FIFO layers built chronologically from opening stock + incoming layers - outgoing sales/out/damaged.
    const { layers, discountFraction } = replayStock(p, movementsByProduct.get(p.id) || [], bills);

    let fifoValue = 0;
    const fifoTotalQty = layers.reduce((s, l) => s + l.qty, 0);
    if (layers.length > 0 && Math.abs(fifoTotalQty - qtyOnHand) < 0.001) {
      fifoValue = round2(layers.reduce((s, l) => s + l.qty * l.rate, 0));
    } else if (qtyOnHand > 0) {
      // Scale to remaining qtyOnHand from latest layers if legacy product had manual stock edits without movements
      let rem = qtyOnHand;
      let val = 0;
      for (let i = layers.length - 1; i >= 0 && rem > 0; i--) {
        const take = Math.min(rem, layers[i].qty);
        val += take * layers[i].rate;
        rem -= take;
      }
      if (rem > 0) {
        val += rem * (Number(p.purchaseRate) || 0);
      }
      fifoValue = round2(val);
    }

    // Average cost: the item's own cost rate, less the purchase discounts still in the stock. An item that has
    // stock but no cost rate (it was never bought or costed, only moved with Stock In / Manufacturing) is valued
    // at the average of what its recorded movements cost, never at zero while FIFO shows a value.
    const ownRate = Number(p.purchaseRate) || 0;
    const layerQty = layers.reduce((sum, l) => sum + l.qty, 0);
    const layerAverage = layerQty > 0 ? layers.reduce((sum, l) => sum + l.qty * l.rate, 0) / layerQty : 0;
    const weightedAvgValue = round2(qtyOnHand * (ownRate > 0 ? ownRate * (1 - discountFraction) : layerAverage));

    const selectedValue = method === 'fifo' ? fifoValue : weightedAvgValue;
    return {
      productId: p.id,
      productName: p.name,
      method,
      qtyOnHand,
      weightedAvgValue,
      fifoValue,
      selectedValue,
    };
  });

  const totalWeightedValue = round2(items.reduce((s, i) => addMoney(s, i.weightedAvgValue), 0));
  const totalFifoValue = round2(items.reduce((s, i) => addMoney(s, i.fifoValue), 0));
  const totalSelectedValue = round2(items.reduce((s, i) => addMoney(s, i.selectedValue), 0));

  return { items, totalWeightedValue, totalFifoValue, totalSelectedValue };
}

export interface CashFlowStatementData {
  openingCashAndBank: number;
  closingCashAndBank: number;
  netCashChange: number;
  operatingInflows: number;
  operatingOutflows: number;
  netOperatingCash: number;
  investingCashFlow: number;
  financingCashFlow: number;
  lines: Array<{
    section: 'Operating' | 'Investing' | 'Financing';
    label: string;
    amount: number;
  }>;
}

export function generateCashFlowStatement(params: {
  accounts: Account[];
  journalEntries: JournalEntry[];
  dateFrom?: string;
  dateTo?: string;
}): CashFlowStatementData {
  const { accounts, journalEntries, dateFrom, dateTo } = params;
  const isCashOrBank = (cat: AccountCategory) =>
    cat === 'Cash-in-hand' || cat === 'Bank Accounts';
  const cashAccountIds = new Set(accounts.filter((a) => isCashOrBank(a.category)).map((a) => a.id));
  const operatingAssetIds = new Set(
    accounts
      .filter((a) => a.systemCode === 'INVENTORY_MAIN' || a.systemCode === 'ACCOUNTS_RECEIVABLE')
      .map((a) => a.id)
  );
  const taxAccountIds = new Set(accounts.filter((a) => a.systemCode === 'TAX_PAYABLE').map((a) => a.id));

  let openingMinor = accounts
    .filter((a) => cashAccountIds.has(a.id))
    .reduce(
      (s, a) => s + (a.openingType === 'Dr' ? toMinor(a.openingBalance) : -toMinor(a.openingBalance)),
      0
    );

  // Group entries by voucherId so we know what counterpart account drove the cash movement
  const entriesByVoucher = new Map<string, JournalEntry[]>();
  for (const e of journalEntries) {
    const arr = entriesByVoucher.get(e.voucherId) || [];
    arr.push(e);
    entriesByVoucher.set(e.voucherId, arr);
  }

  let opInMinor = 0;
  let opOutMinor = 0;
  let invMinor = 0;
  let finMinor = 0;
  const lineBuckets = new Map<string, { section: 'Operating' | 'Investing' | 'Financing'; amountMinor: number }>();

  const addBucket = (
    section: 'Operating' | 'Investing' | 'Financing',
    label: string,
    deltaMinor: number
  ) => {
    const key = `${section}::${label}`;
    const prev = lineBuckets.get(key) || { section, amountMinor: 0 };
    prev.amountMinor += deltaMinor;
    lineBuckets.set(key, prev);
  };

  for (const entry of journalEntries) {
    if (!cashAccountIds.has(entry.accountId)) continue;
    const netCashMinor = toMinor(entry.debit) - toMinor(entry.credit);
    if (netCashMinor === 0) continue;

    if (dateFrom && entry.date < dateFrom) {
      openingMinor += netCashMinor;
      continue;
    }
    if (dateTo && entry.date > dateTo) {
      continue;
    }

    // Internal transfers between Cash/Bank cancel out across consolidated cash+bank balance
    const siblingEntries = entriesByVoucher.get(entry.voucherId) || [];
    const counterparts = siblingEntries.filter((s) => !cashAccountIds.has(s.accountId));
    if (counterparts.length === 0) {
      // Contra transfer between two cash/bank accounts -> net 0 cash impact
      continue;
    }

    // Trade-related counterparts (inventory, receivable control, tax on a trade invoice) are
    // operating items, not investing/financing — classify on the remaining counterparts.
    const nonTradeCounterparts = counterparts.filter(
      (c) => !operatingAssetIds.has(c.accountId) && !(taxAccountIds.has(c.accountId) && counterparts.length > 1)
    );
    const classifyOn = nonTradeCounterparts.length > 0 ? nonTradeCounterparts : [];
    const cats = new Set(classifyOn.map((c) => c.accountCategory));
    if (cats.has('Capital Accounts') || cats.has('Liabilities')) {
      // Distinguish tax/payable vs capital/loans if possible; Capital & Loan Liabilities -> Financing
      const isTaxOnly =
        counterparts.length === 1 &&
        (counterparts[0].accountName.toLowerCase().includes('tax') ||
          counterparts[0].accountName.toLowerCase().includes('gst') ||
          counterparts[0].accountName.toLowerCase().includes('vat'));
      if (isTaxOnly) {
        if (netCashMinor > 0) opInMinor += netCashMinor;
        else opOutMinor += Math.abs(netCashMinor);
        addBucket('Operating', 'Taxes Collected / Paid', netCashMinor);
      } else {
        finMinor += netCashMinor;
        const label = netCashMinor >= 0 ? 'Capital & Loan Inflows' : 'Drawings & Loan Repayments';
        addBucket('Financing', label, netCashMinor);
      }
    } else if (cats.has('Assets')) {
      invMinor += netCashMinor;
      const label = netCashMinor >= 0 ? 'Sale of Fixed / Other Assets' : 'Purchase of Fixed / Other Assets';
      addBucket('Investing', label, netCashMinor);
    } else {
      if (netCashMinor > 0) {
        opInMinor += netCashMinor;
        addBucket('Operating', 'Cash Received from Customers & Sales', netCashMinor);
      } else {
        opOutMinor += Math.abs(netCashMinor);
        const label =
          entry.voucherType === 'purchase' || cats.has('Suppliers')
            ? 'Cash Paid to Suppliers & Purchases'
            : 'Operating Expenses & Payments';
        addBucket('Operating', label, netCashMinor);
      }
    }
  }

  const netOperatingMinor = opInMinor - opOutMinor;
  const netChangeMinor = netOperatingMinor + invMinor + finMinor;
  const closingMinor = openingMinor + netChangeMinor;

  return {
    openingCashAndBank: fromMinor(openingMinor),
    closingCashAndBank: fromMinor(closingMinor),
    netCashChange: fromMinor(netChangeMinor),
    operatingInflows: fromMinor(opInMinor),
    operatingOutflows: fromMinor(opOutMinor),
    netOperatingCash: fromMinor(netOperatingMinor),
    investingCashFlow: fromMinor(invMinor),
    financingCashFlow: fromMinor(finMinor),
    lines: Array.from(lineBuckets.entries()).map(([key, v]) => ({
      section: v.section,
      label: key.split('::')[1] || key,
      amount: fromMinor(v.amountMinor),
    })),
  };
}

export interface AgingRow {
  accountId: string;
  partyName: string;
  bucket0to30: number;
  bucket31to60: number;
  bucket61to90: number;
  bucket90Plus: number;
  totalOutstanding: number;
}

/** Per invoice or bill, what entries dated after `date` took off its balance. */
function settledAfter(vouchers: Voucher[], side: 'receivable' | 'payable', date: string): Map<string, number> {
  const money = side === 'receivable' ? 'receipt' : 'payment';
  const refund = side === 'receivable' ? 'payment' : 'receipt';
  const returns = side === 'receivable' ? ['sales_return', 'credit_note'] : ['purchase_return', 'debit_note'];
  const live = (v: Voucher) => v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft;
  const byId = new Map(vouchers.map((v) => [v.id, v]));
  const copies = new Map(vouchers.filter(live).map((v) => [`${v.voucherType}|${v.voucherNumber}`, v]));
  const out = new Map<string, number>();
  for (const v of vouchers) {
    if (!v.linkedVoucherId || !live(v) || v.date.slice(0, 10) <= date) continue;
    let target = byId.get(v.linkedVoucherId);
    // The invoice was edited afterwards: the balance now sits on its corrected copy.
    if (target && !live(target)) target = copies.get(`${target.voucherType}|${target.voucherNumber}`);
    if (!target) continue;
    let amount = 0;
    if (v.voucherType === money) amount = v.grandTotal || 0;
    else if (v.voucherType === refund) amount = -(v.grandTotal || 0);
    else if (returns.includes(v.voucherType)) amount = Math.max(0, (v.grandTotal || 0) - (v.paidAmount || 0));
    if (amount) out.set(target.id, addMoney(out.get(target.id) || 0, amount));
  }
  return out;
}

export function generateAgingReport(params: {
  vouchers: Voucher[];
  side: 'receivable' | 'payable';
  asOfDate: string;
  /** A chosen date: leave out later bills and give back what was settled after it. */
  atDate?: boolean;
}): { rows: AgingRow[]; totals: Omit<AgingRow, 'accountId' | 'partyName'> } {
  const { vouchers, side, asOfDate } = params;
  const targetType = side === 'receivable' ? 'sales' : 'purchase';
  const asOfMs = new Date(`${asOfDate.slice(0, 10)}T00:00:00Z`).getTime();

  const settledLater = params.atDate ? settledAfter(vouchers, side, asOfDate.slice(0, 10)) : new Map<string, number>();

  const map = new Map<string, AgingRow>();
  for (const v of vouchers) {
    if (v.voucherType !== targetType) continue;
    if (v.status === 'draft' || v.status === 'cancelled' || v.isDraft) continue;
    if (params.atDate && v.date.slice(0, 10) > asOfDate.slice(0, 10)) continue;
    let rem = round2(Number(v.remainingAmount) || 0);
    if (v.status === 'paid' && rem > 0.009) continue; // marked paid by the person: it no longer ages
    const back = Math.min(Number(v.paidAmount) || 0, Math.max(0, settledLater.get(v.id) || 0));
    if (back > 0) rem = round2(Math.min(Number(v.grandTotal) || 0, rem + back));
    if (rem <= 0.009) continue;

    const refDate = (v.dueDate || v.date).slice(0, 10);
    const refMs = new Date(`${refDate}T00:00:00Z`).getTime();
    const ageDays = Number.isFinite(asOfMs) && Number.isFinite(refMs)
      ? Math.max(0, Math.floor((asOfMs - refMs) / 86400000))
      : 0;

    const key = v.partyAccountId || v.partyName || 'walkin';
    const existing = map.get(key) || {
      accountId: v.partyAccountId || '',
      partyName: v.partyName || (side === 'receivable' ? 'Cash / Walk-in' : 'Cash Vendor'),
      bucket0to30: 0,
      bucket31to60: 0,
      bucket61to90: 0,
      bucket90Plus: 0,
      totalOutstanding: 0,
    };

    if (ageDays <= 30) existing.bucket0to30 = addMoney(existing.bucket0to30, rem);
    else if (ageDays <= 60) existing.bucket31to60 = addMoney(existing.bucket31to60, rem);
    else if (ageDays <= 90) existing.bucket61to90 = addMoney(existing.bucket61to90, rem);
    else existing.bucket90Plus = addMoney(existing.bucket90Plus, rem);

    existing.totalOutstanding = addMoney(existing.totalOutstanding, rem);
    map.set(key, existing);
  }

  const rows = Array.from(map.values()).sort((a, b) => b.totalOutstanding - a.totalOutstanding);
  const totals = rows.reduce(
    (acc, r) => ({
      bucket0to30: addMoney(acc.bucket0to30, r.bucket0to30),
      bucket31to60: addMoney(acc.bucket31to60, r.bucket31to60),
      bucket61to90: addMoney(acc.bucket61to90, r.bucket61to90),
      bucket90Plus: addMoney(acc.bucket90Plus, r.bucket90Plus),
      totalOutstanding: addMoney(acc.totalOutstanding, r.totalOutstanding),
    }),
    { bucket0to30: 0, bucket31to60: 0, bucket61to90: 0, bucket90Plus: 0, totalOutstanding: 0 }
  );

  return { rows, totals };
}

export interface ProductProfitabilityRow {
  productId: string;
  name: string;
  qtySold: number;
  salesRevenue: number;
  estimatedCost: number;
  grossProfit: number;
  marginPercent: number;
}

export interface PartyAnalyticsRow {
  accountId: string;
  name: string;
  invoiceCount: number;
  totalVolume: number;
  paidAmount: number;
  outstanding: number;
  estimatedProfit: number;
}

export function generateProductAndCustomerAnalytics(params: {
  vouchers: Voucher[];
  products: Product[];
  /** With these, the cost is what was posted to Cost of Goods Sold for each sale. */
  journalEntries?: JournalEntry[];
  accounts?: Account[];
  /** With these, an applied advance is not mistaken for a return taken off the amount due. */
  payments?: PaymentRecord[];
  dateFrom?: string;
  dateTo?: string;
}): {
  productStats: ProductProfitabilityRow[];
  topCustomers: PartyAnalyticsRow[];
  topSuppliers: PartyAnalyticsRow[];
} {
  const { vouchers, products, journalEntries, accounts, dateFrom, dateTo } = params;
  const costLookup = new Map<string, number>();
  const stockItem = new Set<string>();
  for (const p of products) {
    costLookup.set(p.id, Number(p.purchaseRate) || 0);
    if (!isService(p)) stockItem.add(p.id);
  }
  // Cost of Goods Sold posted with each voucher (a return posts the reverse).
  const cogsIds = new Set(
    (accounts || []).filter((a) => a.systemCode === 'COST_OF_GOODS_SOLD').map((a) => a.id)
  );
  const postedCost = new Map<string, number>();
  if (journalEntries && cogsIds.size > 0) {
    for (const e of journalEntries) {
      if (!e.voucherId || !cogsIds.has(e.accountId)) continue;
      postedCost.set(e.voucherId, addMoney(postedCost.get(e.voucherId) || 0, subMoney(e.debit || 0, e.credit || 0)));
    }
  }

  const applied = appliedReturnCredit(vouchers, params.payments);
  const prodMap = new Map<string, ProductProfitabilityRow>();
  const custMap = new Map<string, PartyAnalyticsRow>();
  const suppMap = new Map<string, PartyAnalyticsRow>();

  for (const v of reportVouchers(vouchers)) {
    if (v.status === 'draft' || v.status === 'cancelled' || v.isDraft) continue;
    if (dateFrom && v.date < dateFrom) continue;
    if (dateTo && v.date > dateTo) continue;

    if (v.voucherType === 'sales' || v.voucherType === 'sales_return' || v.voucherType === 'credit_note') {
      const sign = v.voucherType === 'sales' ? 1 : -1;
      let invoiceCost = 0;

      // Split what was posted between the stock items by their share of cost; with nothing posted
      // (older books) fall back to each item's current cost. An item without a known cost costs 0.
      const lines = v.items || [];
      const weight = (i: VoucherLineItem) =>
        stockItem.has(i.productId) ? Math.abs(Number(i.quantity) || 0) * (costLookup.get(i.productId) || 0) : 0;
      const totalWeight = lines.reduce((s, i) => s + weight(i), 0);
      const posted = postedCost.get(v.id);
      const costOf = (i: VoucherLineItem, qtySigned: number) => {
        if (!stockItem.has(i.productId)) return 0;
        if (posted !== undefined) {
          const share = totalWeight > 0 ? weight(i) / totalWeight : 0;
          return round2(posted * share);
        }
        // "Return goods to stock" switched off: no goods came back, so no cost did.
        if (v.returnStock === false && v.voucherType !== 'sales') return 0;
        return round2((costLookup.get(i.productId) || 0) * qtySigned);
      };

      // Revenue is what was posted to Sales: without tax and after every discount, shared over the lines.
      const inclusiveTax = v.taxMode === 'inclusive' ? Number(v.taxAmount) || 0 : 0;
      const netSale =
        Number(v.subtotal) > 0 ? Math.max(0, subMoney(subMoney(Number(v.subtotal), v.discountAmount || 0), inclusiveTax)) : null;
      const revenueWeight = (i: VoucherLineItem) => Math.max(0, Number(i.taxableAmount ?? i.lineTotal) || 0);
      const revenueTotal = lines.reduce((s, i) => s + revenueWeight(i), 0);
      let revenueLeft = netSale ?? 0;

      for (const [index, item] of lines.entries()) {
        const qtySigned = round2((Number(item.quantity) || 0) * sign);
        let revenue = revenueWeight(item);
        if (netSale !== null && revenueTotal > 0) {
          revenue = index === lines.length - 1 ? revenueLeft : round2((netSale * revenue) / revenueTotal);
          revenueLeft = subMoney(revenueLeft, revenue);
        }
        const netRevSigned = round2(revenue * sign);
        const itemCostSigned = costOf(item, qtySigned);
        invoiceCost = addMoney(invoiceCost, itemCostSigned);

        const pKey = item.productId || item.name;
        const pRow = prodMap.get(pKey) || {
          productId: item.productId || pKey,
          name: item.name,
          qtySold: 0,
          salesRevenue: 0,
          estimatedCost: 0,
          grossProfit: 0,
          marginPercent: 0,
        };
        pRow.qtySold = round2(pRow.qtySold + qtySigned);
        pRow.salesRevenue = addMoney(pRow.salesRevenue, netRevSigned);
        pRow.estimatedCost = addMoney(pRow.estimatedCost, itemCostSigned);
        pRow.grossProfit = subMoney(pRow.salesRevenue, pRow.estimatedCost);
        pRow.marginPercent =
          pRow.salesRevenue > 0 ? round2((pRow.grossProfit / pRow.salesRevenue) * 100) : 0;
        prodMap.set(pKey, pRow);
      }

      const cKey = v.partyAccountId || v.partyName || 'walkin';
      const cRow = custMap.get(cKey) || {
        accountId: v.partyAccountId || '',
        name: v.partyName || 'Cash / Walk-in Customer',
        invoiceCount: 0,
        totalVolume: 0,
        paidAmount: 0,
        outstanding: 0,
        estimatedProfit: 0,
      };
      if (v.voucherType === 'sales') cRow.invoiceCount += 1;
      cRow.totalVolume = addMoney(cRow.totalVolume, round2((v.grandTotal || 0) * sign));
      cRow.paidAmount = addMoney(cRow.paidAmount, round2(((v.paidAmount || 0) + (applied.get(v.id) || 0)) * sign));
      if (v.voucherType === 'sales') {
        cRow.outstanding = addMoney(cRow.outstanding, v.remainingAmount || 0);
      }
      const netSaleBase = round2(((v.subtotal || v.grandTotal || 0) - (v.discountAmount || 0) - inclusiveTax) * sign);
      cRow.estimatedProfit = addMoney(cRow.estimatedProfit, subMoney(netSaleBase, invoiceCost));
      custMap.set(cKey, cRow);
    }

    if (v.voucherType === 'purchase' || v.voucherType === 'purchase_return' || v.voucherType === 'debit_note') {
      const sign = v.voucherType === 'purchase' ? 1 : -1;
      const sKey = v.partyAccountId || v.partyName || 'cash_vendor';
      const sRow = suppMap.get(sKey) || {
        accountId: v.partyAccountId || '',
        name: v.partyName || 'Cash Supplier',
        invoiceCount: 0,
        totalVolume: 0,
        paidAmount: 0,
        outstanding: 0,
        estimatedProfit: 0,
      };
      if (v.voucherType === 'purchase') sRow.invoiceCount += 1;
      sRow.totalVolume = addMoney(sRow.totalVolume, round2((v.grandTotal || 0) * sign));
      sRow.paidAmount = addMoney(sRow.paidAmount, round2(((v.paidAmount || 0) + (applied.get(v.id) || 0)) * sign));
      if (v.voucherType === 'purchase') {
        sRow.outstanding = addMoney(sRow.outstanding, v.remainingAmount || 0);
      }
      suppMap.set(sKey, sRow);
    }
  }

  return {
    productStats: Array.from(prodMap.values()).sort((a, b) => b.salesRevenue - a.salesRevenue),
    topCustomers: Array.from(custMap.values()).sort((a, b) => b.totalVolume - a.totalVolume),
    topSuppliers: Array.from(suppMap.values()).sort((a, b) => b.totalVolume - a.totalVolume),
  };
}

export function generateExpenseAnalytics(params: {
  expenses: ExpenseRecord[];
  dateFrom?: string;
  dateTo?: string;
}): {
  totalAmount: number;
  byCategory: Array<{ category: string; count: number; total: number }>;
  byDepartment: Array<{ department: string; count: number; total: number }>;
  byMonth: Array<{ month: string; total: number }>;
} {
  const { expenses, dateFrom, dateTo } = params;
  const catMap = new Map<string, { category: string; count: number; total: number }>();
  const deptMap = new Map<string, { department: string; count: number; total: number }>();
  const monthMap = new Map<string, number>();
  let totalAmount = 0;

  for (const exp of expenses) {
    if (exp.status === 'rejected') continue;
    if (dateFrom && exp.date < dateFrom) continue;
    if (dateTo && exp.date > dateTo) continue;

    const amt = round2(Number(exp.amount) || 0);
    totalAmount = addMoney(totalAmount, amt);

    const cat = exp.category || 'General';
    const c = catMap.get(cat) || { category: cat, count: 0, total: 0 };
    c.count += 1;
    c.total = addMoney(c.total, amt);
    catMap.set(cat, c);

    const dept = exp.department || 'General / Unassigned';
    const d = deptMap.get(dept) || { department: dept, count: 0, total: 0 };
    d.count += 1;
    d.total = addMoney(d.total, amt);
    deptMap.set(dept, d);

    const ym = exp.date.slice(0, 7);
    monthMap.set(ym, addMoney(monthMap.get(ym) || 0, amt));
  }

  return {
    totalAmount,
    byCategory: Array.from(catMap.values()).sort((a, b) => b.total - a.total),
    byDepartment: Array.from(deptMap.values()).sort((a, b) => b.total - a.total),
    byMonth: Array.from(monthMap.entries())
      .map(([month, total]) => ({ month, total }))
      .sort((a, b) => a.month.localeCompare(b.month)),
  };
}

/**
 * Spending as the ledger records it: every Expense account except the ones that are part of cost
 * of sales (purchases, cost of goods sold, discounts). Whatever way an expense was entered, it is here.
 */
export function generateLedgerExpenseAnalytics(params: {
  accounts: Account[];
  journalEntries: JournalEntry[];
  dateFrom?: string;
  dateTo?: string;
}): {
  totalAmount: number;
  byCategory: Array<{ category: string; count: number; total: number }>;
  byMonth: Array<{ month: string; total: number }>;
} {
  const { accounts, journalEntries, dateFrom, dateTo } = params;
  const skip = new Set(['PURCHASE_MAIN', 'COST_OF_GOODS_SOLD', 'DISCOUNT_ALLOWED']);
  const spending = new Map(
    accounts.filter((a) => a.category === 'Expense Accounts' && !skip.has(a.systemCode || '')).map((a) => [a.id, a])
  );
  const byAccount = new Map<string, { vouchers: Set<string>; total: number }>();
  const monthMap = new Map<string, number>();
  let totalAmount = 0;
  for (const e of journalEntries) {
    const acc = spending.get(e.accountId);
    if (!acc || isYearClose(e)) continue;
    if (dateFrom && e.date < dateFrom) continue;
    if (dateTo && e.date > dateTo) continue;
    const amount = subMoney(e.debit || 0, e.credit || 0);
    const row = byAccount.get(acc.name) || { vouchers: new Set<string>(), total: 0 };
    row.total = addMoney(row.total, amount);
    row.vouchers.add(e.voucherId || e.id);
    byAccount.set(acc.name, row);
    totalAmount = addMoney(totalAmount, amount);
    const month = e.date.slice(0, 7);
    monthMap.set(month, addMoney(monthMap.get(month) || 0, amount));
  }
  return {
    totalAmount,
    byCategory: Array.from(byAccount.entries())
      .map(([category, r]) => ({ category, count: r.vouchers.size, total: r.total }))
      .filter((r) => Math.abs(r.total) > 0.001)
      .sort((x, y) => y.total - x.total),
    byMonth: Array.from(monthMap.entries())
      .map(([month, total]) => ({ month, total }))
      .sort((x, y) => x.month.localeCompare(y.month)),
  };
}

export interface FinancialStatements {
  trialBalance: Array<{
    accountId: string;
    accountName: string;
    category: AccountCategory;
    debit: number;
    credit: number;
  }>;
  trialTotalDebit: number;
  trialTotalCredit: number;
  openingStockValue: number;
  closingStockValue: number;
  closingStockFifoValue: number;
  netSales: number;
  netPurchases: number;
  grossProfit: number;
  otherIncome: number;
  operatingExpenses: number;
  netProfit: number;
  /** Profit not yet moved into capital by a year-end close (the figure the balance sheet carries). */
  unclosedProfit: number;
  assets: Array<{ name: string; category: string; amount: number }>;
  liabilitiesAndCapital: Array<{ name: string; category: string; amount: number }>;
  totalAssets: number;
  totalLiabilitiesAndCapital: number;
  taxSummary: Array<{
    taxName: string;
    rate: number;
    salesTaxable: number;
    outputTax: number;
    purchaseTaxable: number;
    inputTax: number;
    netTax: number;
  }>;
}

/** The day before an ISO date. */
const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/**
 * What an income or expense account earned or spent. With a start date, only what was entered from
 * that day on (opening and earlier entries belong to earlier periods).
 */
export function periodAmount(b: AccountWithBalance, dateFrom?: string): number {
  if (!dateFrom) return b.displayBalance;
  return isDebitNature(b.category) ? subMoney(b.totalDebit, b.totalCredit) : subMoney(b.totalCredit, b.totalDebit);
}

const inventorySigned = (balances: AccountWithBalance[]) => {
  const ledger = balances.find((b) => b.systemCode === 'INVENTORY_MAIN');
  return ledger ? (ledger.balanceSide === 'Dr' ? ledger.netBalance : -ledger.netBalance) : 0;
};

/** The entry that moves a closed year's profit into capital. */
export const isYearClose = (e: Pick<JournalEntry, 'voucherType' | 'voucherNumber'>) =>
  e.voucherType === 'journal' && /^YEC-\d{8}$/.test(e.voucherNumber || '');

/** For anything that reports income or spending: closing a year must not empty that year's reports. */
export const withoutYearClose = (entries: JournalEntry[]) => entries.filter((e) => !isYearClose(e));

export function generateFinancialReports(params: {
  accounts: Account[];
  journalEntries: JournalEntry[];
  vouchers: Voucher[];
  products: Product[];
  taxRates: TaxRate[];
  stockMovements?: StockMovement[];
  valuationMethod?: 'weighted_avg' | 'fifo';
  dateFrom?: string;
  dateTo?: string;
}): FinancialStatements {
  const {
    accounts,
    journalEntries,
    vouchers,
    products,
    stockMovements = [],
    valuationMethod = 'weighted_avg',
    dateFrom,
    dateTo,
  } = params;
  const balances = computeAccountBalances(accounts, journalEntries, dateFrom, dateTo);
  // Profit is worked out without the year-closing entries; the balances above keep them.
  const plBalances = computeAccountBalances(accounts, withoutYearClose(journalEntries), dateFrom, dateTo);

  const movementsOf = new Map<string, StockMovement[]>();
  for (const m of stockMovements) {
    const list = movementsOf.get(m.productId);
    if (list) list.push(m);
    else movementsOf.set(m.productId, [m]);
  }
  const stockAtStart = round2(
    products.reduce((s, p) => addMoney(s, p.openingStock * openingRate(p, movementsOf.get(p.id) || [])), 0)
  );

  const trialBalance = balances
    .filter((b) => b.netBalance > 0.001)
    .map((b) => ({
      accountId: b.id,
      accountName: b.name,
      category: b.category,
      debit: b.balanceSide === 'Dr' ? b.netBalance : 0,
      credit: b.balanceSide === 'Cr' ? b.netBalance : 0,
    }));

  // Opening balances are entered one-sided, so the owner's opening equity is the other side.
  const accountOpeningSigned = round2(
    accounts.reduce((s, a) => addMoney(s, (a.openingType === 'Dr' ? 1 : -1) * (Number(a.openingBalance) || 0)), 0)
  );
  // The opening stock of the products is not a journal entry. Without this the Inventory row shows only
  // what moved since (often a credit) and the opening stock is missing from the trial balance.
  const inventoryAccount = accounts.find((a) => a.systemCode === 'INVENTORY_MAIN');
  if (inventoryAccount && stockAtStart > 0.001) {
    const row = trialBalance.find((r) => r.accountId === inventoryAccount.id);
    const signed = (row ? row.debit - row.credit : 0) + stockAtStart;
    const next = {
      accountId: inventoryAccount.id,
      accountName: inventoryAccount.name,
      category: inventoryAccount.category,
      debit: signed > 0 ? round2(signed) : 0,
      credit: signed < 0 ? round2(-signed) : 0,
    };
    if (row) Object.assign(row, next);
    else trialBalance.push(next);
  }
  const openingSigned = round2(accountOpeningSigned + stockAtStart);
  if (Math.abs(openingSigned) > 0.001) {
    trialBalance.push({
      accountId: 'opening-balance-equity',
      accountName: 'Opening Balance Equity',
      category: 'Capital Accounts',
      debit: openingSigned < 0 ? -openingSigned : 0,
      credit: openingSigned > 0 ? openingSigned : 0,
    });
  }

  const trialTotalDebit = round2(trialBalance.reduce((s, r) => addMoney(s, r.debit), 0));
  const trialTotalCredit = round2(trialBalance.reduce((s, r) => addMoney(s, r.credit), 0));

  const stockValue = (list: Product[], movements: StockMovement[]) => {
    const v = computeInventoryValuation(list, movements, valuationMethod, vouchers);
    return valuationMethod === 'fifo' ? v : { ...v, totalSelectedValue: v.totalWeightedValue };
  };

  // Closing stock is the stock held at the end of the period, not today's.
  const atEnd = dateTo ? productsAsOf(products, stockMovements, dateTo) : { products, movements: stockMovements };
  const valuation = stockValue(atEnd.products, atEnd.movements);
  const closingStockValue =
    valuationMethod === 'fifo' ? valuation.totalFifoValue : valuation.totalWeightedValue;
  const closingStockFifoValue = valuation.totalFifoValue;

  // Perpetual-inventory support. Stock bought through the Inventory account (INVENTORY_MAIN) and
  // issued through Cost of Goods Sold is already in the ledger; stock bought through the legacy
  // Purchase Account (periodic method) is not. Only the part of stock NOT already carried by the
  // Inventory ledger is added back, so mixed legacy + new data is never double-counted:
  //   cost of sales = stock outside the ledger at the start + net purchases + COGS ledger
  //                   − stock outside the ledger at the end
  // Grouped once: looking through every movement for every product is slow with large books.
  let openingStockValue = stockAtStart;
  let startOutsideLedger = openingStockValue;
  if (dateFrom) {
    const start = dayBefore(dateFrom);
    const atStart = productsAsOf(products, stockMovements, start);
    const held = stockValue(atStart.products, atStart.movements);
    openingStockValue = valuationMethod === 'fifo' ? held.totalFifoValue : held.totalWeightedValue;
    startOutsideLedger = subMoney(
      openingStockValue,
      inventorySigned(computeAccountBalances(accounts, journalEntries, undefined, start))
    );
  }

  const byCode = (code: string) => {
    const found = plBalances.find((b) => b.systemCode === code);
    return found ? periodAmount(found, dateFrom) : 0;
  };
  const netSales = subMoney(byCode('SALES_MAIN'), byCode('DISCOUNT_ALLOWED'));
  const netPurchases = subMoney(byCode('PURCHASE_MAIN'), byCode('DISCOUNT_RECEIVED'));
  const cogsPosted = byCode('COST_OF_GOODS_SOLD');
  // Shown as Net Purchases: stock is bought into the Inventory account, so those entries are purchases too.
  // Money back on a cash purchase is saved as a receipt.
  const cashRefunds = new Set(reportVouchers(vouchers).filter((v, i) => v !== vouchers[i]).map((v) => v.id));
  const boughtIntoStock = journalEntries
    .filter(
      (e) =>
        e.accountId === inventoryAccount?.id &&
        (['purchase', 'purchase_return', 'debit_note'].includes(e.voucherType) || cashRefunds.has(e.voucherId || '')) &&
        (!dateFrom || e.date >= dateFrom) &&
        (!dateTo || e.date <= dateTo)
    )
    .reduce((s, e) => addMoney(s, subMoney(e.debit || 0, e.credit || 0)), 0);
  const closingStockOutsideLedger = subMoney(closingStockValue, inventorySigned(balances));

  const grossProfit = subMoney(
    addMoney(netSales, closingStockOutsideLedger),
    addMoney(addMoney(startOutsideLedger, netPurchases), cogsPosted)
  );

  const otherIncome = round2(
    plBalances
      .filter(
        (b) =>
          b.category === 'Income Accounts' &&
          b.systemCode !== 'SALES_MAIN' &&
          b.systemCode !== 'DISCOUNT_RECEIVED'
      )
      .reduce((s, b) => addMoney(s, periodAmount(b, dateFrom)), 0)
  );

  const operatingExpenses = round2(
    plBalances
      .filter(
        (b) =>
          b.category === 'Expense Accounts' &&
          b.systemCode !== 'PURCHASE_MAIN' &&
          b.systemCode !== 'DISCOUNT_ALLOWED' &&
          b.systemCode !== 'COST_OF_GOODS_SOLD'
      )
      .reduce((s, b) => addMoney(s, periodAmount(b, dateFrom)), 0)
  );

  const netProfit = subMoney(addMoney(grossProfit, otherIncome), operatingExpenses);
  // Profit already moved into capital by closing a year must not also show as profit to date.
  const resultIds = new Set(accounts.filter((a) => a.category === 'Income Accounts' || a.category === 'Expense Accounts').map((a) => a.id));
  const closedProfit = journalEntries
    .filter((e) => isYearClose(e) && resultIds.has(e.accountId) && (!dateTo || e.date <= dateTo))
    .reduce((s, e) => addMoney(s, subMoney(e.debit || 0, e.credit || 0)), 0);
  const unclosedProfit = dateFrom ? netProfit : subMoney(netProfit, closedProfit);

  const assetAccounts: Array<{ name: string; category: string; amount: number }> = balances
    .filter(
      (b) =>
        (b.category === 'Cash-in-hand' ||
          b.category === 'Bank Accounts' ||
          b.category === 'Customers' ||
          b.category === 'Assets') &&
        // Inventory ledger is reported through the single closing-stock line below.
        b.systemCode !== 'INVENTORY_MAIN' &&
        Math.abs(b.displayBalance) > 0.001
    )
    .map((b) => ({ name: b.name, category: b.category, amount: b.displayBalance }));

  if (closingStockValue > 0) {
    assetAccounts.push({
      name:
        valuationMethod === 'fifo'
          ? 'Closing Inventory / Stock (FIFO)'
          : 'Closing Inventory / Stock',
      category: 'Inventory',
      amount: closingStockValue,
    });
  }

  const liabilityAccounts: Array<{ name: string; category: string; amount: number }> = balances
    .filter(
      (b) =>
        (b.category === 'Suppliers' ||
          b.category === 'Liabilities' ||
          b.category === 'Capital Accounts') &&
        Math.abs(b.displayBalance) > 0.001
    )
    .map((b) => ({ name: b.name, category: b.category, amount: b.displayBalance }));

  if (Math.abs(unclosedProfit) > 0.001) {
    liabilityAccounts.push({
      name: unclosedProfit >= 0 ? 'Net Profit (Current Period)' : 'Net Loss (Current Period)',
      category: 'Retained Earnings',
      amount: unclosedProfit,
    });
  }

  const totalAssets = round2(assetAccounts.reduce((s, a) => addMoney(s, a.amount), 0));
  const totalLiabilitiesAndCapital = round2(
    liabilityAccounts.reduce((s, l) => addMoney(s, l.amount), 0)
  );

  const taxMap = new Map<
    string,
    {
      taxName: string;
      rate: number;
      salesTaxable: number;
      outputTax: number;
      purchaseTaxable: number;
      inputTax: number;
    }
  >();

  const filteredVouchers = reportVouchers(vouchers).filter((v) => {
    if (v.status === 'draft' || v.status === 'cancelled' || v.isDraft) return false;
    if (dateFrom && v.date < dateFrom) return false;
    if (dateTo && v.date > dateTo) return false;
    return true;
  });

  for (const v of filteredVouchers) {
    if (!v.items || v.items.length === 0) continue;
    const sign =
      v.voucherType === 'sales_return' ||
      v.voucherType === 'purchase_return' ||
      v.voucherType === 'credit_note' ||
      v.voucherType === 'debit_note'
        ? -1
        : 1;
    const isSaleSide =
      v.voucherType === 'sales' ||
      v.voucherType === 'sales_return' ||
      v.voucherType === 'credit_note';
    const isPurchaseSide =
      v.voucherType === 'purchase' ||
      v.voucherType === 'purchase_return' ||
      v.voucherType === 'debit_note';
    if (!isSaleSide && !isPurchaseSide) continue;

    // Tax charged on the invoice as a whole is on no line: the invoice itself is the row then.
    const onInvoice = Number(v.taxAmount) > 0 && (v.taxScope === 'invoice' || !v.items.some((i) => Number(i.taxAmount) > 0));
    const lineValues = lineTaxableValues(v);
    const rows = onInvoice
      ? [
          {
            taxName: (v.taxBreakdown || []).map((t) => t.taxName).join(' + ') || 'Sales Tax',
            taxRate: v.taxRatePercent || (v.taxBreakdown || []).reduce((s, t) => s + (Number(t.rate) || 0), 0),
            taxableAmount:
              v.taxableAmount ??
              subMoney(subMoney(v.subtotal || 0, v.discountAmount || 0), v.taxMode === 'inclusive' ? Number(v.taxAmount) || 0 : 0),
            taxAmount: Number(v.taxAmount) || 0,
            quantity: 0,
            rate: 0,
            discountAmount: 0,
          },
        ]
      : v.items.map((item, n) => ({ ...item, taxableAmount: lineValues[n] }));

    for (const item of rows) {
      const key = `${item.taxName || 'No Tax'}__${item.taxRate || 0}`;
      const existing = taxMap.get(key) || {
        taxName: item.taxName || 'Exempt / No Tax',
        rate: item.taxRate || 0,
        salesTaxable: 0,
        outputTax: 0,
        purchaseTaxable: 0,
        inputTax: 0,
      };
      const taxable = round2((item.taxableAmount ?? 0) * sign);
      const tax = round2((item.taxAmount || 0) * sign);

      if (isSaleSide) {
        existing.salesTaxable = addMoney(existing.salesTaxable, taxable);
        existing.outputTax = addMoney(existing.outputTax, tax);
      } else {
        existing.purchaseTaxable = addMoney(existing.purchaseTaxable, taxable);
        existing.inputTax = addMoney(existing.inputTax, tax);
      }
      taxMap.set(key, existing);
    }
  }

  const taxSummary = Array.from(taxMap.values()).map((t) => ({
    ...t,
    netTax: subMoney(t.outputTax, t.inputTax),
  }));

  return {
    trialBalance,
    trialTotalDebit,
    trialTotalCredit,
    openingStockValue,
    closingStockValue,
    closingStockFifoValue,
    netSales,
    netPurchases: addMoney(netPurchases, boughtIntoStock),
    grossProfit,
    otherIncome,
    operatingExpenses,
    netProfit,
    unclosedProfit,
    assets: assetAccounts,
    liabilitiesAndCapital: liabilityAccounts,
    totalAssets,
    totalLiabilitiesAndCapital,
    taxSummary,
  };
}

export type ReportPeriodPreset = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'fy' | 'last_fy' | 'all';

/**
 * Date range for report presets. Weeks start on Monday. The financial year follows the
 * business's configured start (ISO date; only month/day are used), defaulting to Pakistan's
 * July–June year.
 */
export function computeReportPeriod(
  preset: ReportPeriodPreset,
  todayIso: string,
  financialYearStart?: string
): { from: string; to: string } {
  if (preset === 'all') return { from: '', to: '' };
  const [y, m, d] = todayIso.slice(0, 10).split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const iso = (dt: Date) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  const today = new Date(Date.UTC(y, m - 1, d));
  if (preset === 'today') return { from: iso(today), to: iso(today) };
  if (preset === 'week') {
    const dow = (today.getUTCDay() + 6) % 7; // Monday = 0
    const start = new Date(today.getTime() - dow * 86400000);
    return { from: iso(start), to: iso(new Date(start.getTime() + 6 * 86400000)) };
  }
  if (preset === 'month') {
    return { from: `${y}-${pad(m)}-01`, to: iso(new Date(Date.UTC(y, m, 0))) };
  }
  if (preset === 'quarter') {
    const qStart = Math.floor((m - 1) / 3) * 3; // 0-based month
    return { from: `${y}-${pad(qStart + 1)}-01`, to: iso(new Date(Date.UTC(y, qStart + 3, 0))) };
  }
  if (preset === 'year') return { from: `${y}-01-01`, to: `${y}-12-31` };

  const fyMatch = /^\d{4}-(\d{2})-(\d{2})$/.exec((financialYearStart || '').trim());
  const fyMonth = fyMatch ? Number(fyMatch[1]) : 7;
  const fyDay = fyMatch ? Number(fyMatch[2]) : 1;
  const thisYearStart = Date.UTC(y, fyMonth - 1, fyDay);
  let startYear = today.getTime() >= thisYearStart ? y : y - 1;
  if (preset === 'last_fy') startYear -= 1;
  const start = new Date(Date.UTC(startYear, fyMonth - 1, fyDay));
  const end = new Date(Date.UTC(startYear + 1, fyMonth - 1, fyDay) - 86400000);
  return { from: iso(start), to: iso(end) };
}

/**
 * The period to compare with. Whole months (or month-to-date of more than a week) are compared with the same
 * number of calendar months before; other ranges with the same number of days just before.
 */
export function previousPeriod(dateFrom: string, dateTo: string, todayIso: string): { prevFrom: string; prevTo: string } {
  const end = dateTo || todayIso;
  const start = dateFrom || `${end.slice(0, 7)}-01`;
  const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const spanDays = Math.max(1, Math.round((ms(end) - ms(start)) / 86400000) + 1);
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  const monthEnd = ed === new Date(Date.UTC(ey, em, 0)).getUTCDate();
  if (sd === 1 && end >= start && (!dateFrom || monthEnd || spanDays > 7)) {
    const months = (ey - sy) * 12 + (em - sm) + 1;
    const lastDay = new Date(Date.UTC(ey, em - months, 0)).getUTCDate();
    return {
      prevFrom: iso(Date.UTC(sy, sm - 1 - months, 1)),
      prevTo: iso(Date.UTC(ey, em - 1 - months, monthEnd ? lastDay : Math.min(ed, lastDay))),
    };
  }
  const prevEnd = ms(start) - 86400000;
  return { prevFrom: iso(prevEnd - (spanDays - 1) * 86400000), prevTo: iso(prevEnd) };
}

/**
 * Ledger lines for a manual stock movement valued at cost (perpetual inventory).
 * - quantity gain (stock in, positive adjustment/count variance): Dr Inventory / Cr Inventory Adjustment
 * - quantity loss (stock out, damaged, negative variance):        Dr Inventory Adjustment / Cr Inventory
 * Transfers and zero-value movements produce no lines.
 *
 * Stock that simply arrives ("Stock In") is not something the business earned, so it can be
 * credited to the owner's capital instead (`gainFrom`). Otherwise it would show up as profit.
 */
export function buildStockAdjustmentJournalLines(params: {
  deltaQty: number;
  unitCost: number;
  accounts: Account[];
  narration?: string;
  gainFrom?: 'OWNER_CAPITAL';
}): JournalLineInput[] {
  const { deltaQty, unitCost, accounts, narration, gainFrom } = params;
  const valueMinor = toMinor(Math.abs(Number(deltaQty) || 0) * Math.max(0, Number(unitCost) || 0));
  if (valueMinor <= 0) return [];
  const value = fromMinor(valueMinor);
  const inventory = requireSystemAccount(accounts, 'INVENTORY_MAIN');
  const gain = deltaQty > 0;
  const adjustment = requireSystemAccount(accounts, gain && gainFrom ? gainFrom : 'INVENTORY_ADJ');
  const dr = gain ? inventory : adjustment;
  const cr = gain ? adjustment : inventory;
  return assertBalancedLines([
    { accountId: dr.id, accountName: dr.name, accountCategory: dr.category, debit: value, credit: 0, narration: narration || (gain ? 'Stock increase at cost' : 'Stock decrease at cost') },
    { accountId: cr.id, accountName: cr.name, accountCategory: cr.category, debit: 0, credit: value, narration: narration || (gain ? 'Stock increase at cost' : 'Stock decrease at cost') },
  ]);
}

/**
 * Unallocated advance / credit a customer or supplier holds, derived from posted data only:
 *   available = (sum of their open invoice/bill balances) − (what the ledger says they owe / we owe)
 * e.g. a supplier paid 100 in advance and later billed 500: open bills 500, ledger payable 400
 * → 100 available to apply. Unlinked credit/debit notes surface here the same way.
 */
export function computeAvailablePartyCredit(params: {
  party: Pick<Account, 'id' | 'openingBalance' | 'openingType'>;
  side: 'customer' | 'supplier';
  vouchers: Voucher[];
  journalEntries: JournalEntry[];
}): number {
  const { party, side, vouchers, journalEntries } = params;
  let signedMinor = party.openingType === 'Dr' ? toMinor(party.openingBalance || 0) : -toMinor(party.openingBalance || 0);
  for (const e of journalEntries) {
    if (e.accountId !== party.id) continue;
    signedMinor += toMinor(e.debit || 0) - toMinor(e.credit || 0);
  }
  const owedMinor = side === 'customer' ? signedMinor : -signedMinor;
  const docType = side === 'customer' ? 'sales' : 'purchase';
  let openMinor = 0;
  for (const v of vouchers) {
    if (v.partyAccountId !== party.id || v.voucherType !== docType) continue;
    if (v.status === 'draft' || v.status === 'cancelled' || v.isDraft) continue;
    openMinor += toMinor(Math.max(0, Number(v.remainingAmount) || 0));
  }
  return fromMinor(Math.max(0, openMinor - owedMinor));
}

/** Days of credit in a free-text payment term ("Net 30", "45 days", "Due on receipt", "COD"); null if unknown. */
export function parsePaymentTermsDays(terms: string | undefined | null): number | null {
  const t = (terms || '').trim().toLowerCase();
  if (!t) return null;
  if (/(due on receipt|on receipt|immediate|cash on delivery|\bcod\b|advance)/.test(t)) return 0;
  const m = /(\d{1,3})/.exec(t);
  if (!m) return null;
  const days = Number(m[1]);
  return days >= 0 && days <= 365 ? days : null;
}

/** ISO date + n days (UTC-safe). */
export function addDaysToIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86400000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Occurrence k (k ≥ 1) of a recurring schedule, computed from the ORIGINAL anchor so month-end
 * dates never drift (Jan 31 → Feb 28 → Mar 31). customDays is used for 'custom'.
 */
export function recurringOccurrenceDate(
  anchorIso: string,
  frequency: string,
  k: number,
  customDays = 30
): string {
  const [y, m, d] = anchorIso.slice(0, 10).split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fromUtc = (dt: Date) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  const dayStep = frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : frequency === 'custom' ? Math.max(1, customDays) : 0;
  if (dayStep > 0) return fromUtc(new Date(Date.UTC(y, m - 1, d) + k * dayStep * 86400000));
  const monthStep =
    frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : frequency === 'half_yearly' ? 6 : frequency === 'yearly' ? 12 : 1;
  const totalMonths = m - 1 + k * monthStep;
  const ty = y + Math.floor(totalMonths / 12);
  const tm = totalMonths % 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${pad(tm + 1)}-${pad(Math.min(d, lastDay))}`;
}

/** Due occurrence dates (≤ today) of a recurring item that have not been generated yet. */
export function dueRecurringDates(params: {
  anchorIso: string;
  frequency: string;
  todayIso: string;
  existingDates: Iterable<string>;
  customDays?: number;
  max?: number;
}): string[] {
  const { anchorIso, frequency, todayIso, customDays, max = 24 } = params;
  const existing = new Set(params.existingDates);
  const due: string[] = [];
  for (let k = 1; k <= 1000 && due.length < max; k += 1) {
    const next = recurringOccurrenceDate(anchorIso, frequency, k, customDays);
    if (next > todayIso) break;
    if (!existing.has(next)) due.push(next);
  }
  return due;
}

export interface CashClosingSummary {
  opening: number;
  receipts: number;
  payments: number;
  expectedClosing: number;
  entryCount: number;
}

/** Day summary for one cash/bank account from posted ledger lines (signed, Dr positive). */
export function computeCashClosing(params: {
  account: Pick<Account, 'id' | 'openingBalance' | 'openingType'>;
  journalEntries: JournalEntry[];
  date: string;
}): CashClosingSummary {
  const { account, journalEntries, date } = params;
  let openingMinor = account.openingType === 'Dr' ? toMinor(account.openingBalance || 0) : -toMinor(account.openingBalance || 0);
  let inMinor = 0;
  let outMinor = 0;
  let entryCount = 0;
  for (const e of journalEntries) {
    if (e.accountId !== account.id) continue;
    const dr = toMinor(e.debit || 0);
    const cr = toMinor(e.credit || 0);
    if (e.date < date) openingMinor += dr - cr;
    else if (e.date === date) {
      inMinor += dr;
      outMinor += cr;
      entryCount += 1;
    }
  }
  return {
    opening: fromMinor(openingMinor),
    receipts: fromMinor(inMinor),
    payments: fromMinor(outMinor),
    expectedClosing: fromMinor(openingMinor + inMinor - outMinor),
    entryCount,
  };
}

/** Journal for a counted-cash difference: over → Cr Other Income; short → Dr Other Expenses. */
export function buildCashClosingLines(params: {
  cashAccount: Account;
  expected: number;
  counted: number;
  accounts: Account[];
}): JournalLineInput[] {
  const { cashAccount, expected, counted, accounts } = params;
  const diffMinor = toMinor(counted) - toMinor(expected);
  if (diffMinor === 0) return [];
  const amount = fromMinor(Math.abs(diffMinor));
  const counter = diffMinor > 0 ? requireSystemAccount(accounts, 'OTHER_INCOME') : requireSystemAccount(accounts, 'OTHER_EXPENSES');
  const cashLine = {
    accountId: cashAccount.id,
    accountName: cashAccount.name,
    accountCategory: cashAccount.category,
    debit: diffMinor > 0 ? amount : 0,
    credit: diffMinor > 0 ? 0 : amount,
    narration: diffMinor > 0 ? 'Cash over at day-end count' : 'Cash short at day-end count',
  };
  const counterLine = {
    accountId: counter.id,
    accountName: counter.name,
    accountCategory: counter.category,
    debit: diffMinor > 0 ? 0 : amount,
    credit: diffMinor > 0 ? amount : 0,
    narration: cashLine.narration,
  };
  return assertBalancedLines([cashLine, counterLine]);
}

/** Name of the warehouse that holds whatever stock is not recorded elsewhere. */
export function defaultWarehouseName(warehouses: Array<{ name: string; isDefault?: boolean }>): string {
  return warehouses.find((w) => w.isDefault)?.name || warehouses[0]?.name || 'Main Warehouse';
}

/**
 * Quantity of one product per warehouse, derived from its stock movements.
 * Everything not attributed to another warehouse sits in the default one, so the per-warehouse
 * figures always add up to the product's current stock (including data recorded before
 * warehouses were tracked).
 */
export function computeWarehouseStock(params: {
  product: Pick<Product, 'id' | 'currentStock'>;
  movements: StockMovement[];
  defaultWarehouse: string;
}): Map<string, number> {
  const { product, movements, defaultWarehouse } = params;
  const hundredths = new Map<string, number>();
  const add = (name: string | undefined, qty: number) => {
    const key = (name || '').trim() || defaultWarehouse;
    hundredths.set(key, (hundredths.get(key) || 0) + Math.round(qty * 100));
  };
  const manualLabels = new Set(['IN', 'OUT', 'ADJUSTMENT', 'COUNT', 'DAMAGED']);

  for (const m of movements) {
    if (m.productId !== product.id) continue;
    const qty = Number(m.quantity) || 0;
    if (m.movementType === 'transfer') {
      add(m.fromLocation, -Math.abs(qty));
      add(m.toLocation, Math.abs(qty));
      continue;
    }
    // Manual stock operations record the warehouse in fromLocation; opening stock and
    // invoices record it in toLocation.
    const manual = manualLabels.has(m.voucherNumber || '') || (m.voucherNumber || '').startsWith('STK-');
    const place = manual ? m.fromLocation || m.toLocation : m.toLocation;
    if (m.movementType === 'in' || m.movementType === 'purchase' || m.movementType === 'sales_return') add(place, Math.abs(qty));
    else if (m.movementType === 'adjustment' || m.movementType === 'count') add(place, qty);
    else add(place, -Math.abs(qty));
  }

  let elsewhere = 0;
  for (const [name, value] of hundredths) if (name !== defaultWarehouse) elsewhere += value;
  hundredths.set(defaultWarehouse, Math.round((Number(product.currentStock) || 0) * 100) - elsewhere);

  return new Map([...hundredths].map(([name, value]) => [name, value / 100]));
}

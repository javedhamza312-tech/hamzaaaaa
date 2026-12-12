import {
  OtherChargeItem,
  TaxBreakdownItem,
  TaxRate,
  Voucher,
  VoucherLineItem,
  round2,
} from '../types/accounting';
import { isEditedOut } from './correctVoucher';

/**
 * Everything an invoice screen needs to turn its lines, discount, tax and charges into totals.
 * This is the exact calculation the Add Invoice screen used, moved here so it can be tested on its own.
 */
export interface InvoiceTotalsInput {
  items: VoucherLineItem[];
  applyDiscount: boolean;
  discountType: 'percent' | 'fixed';
  discountPercentInput: string;
  discountFixedInput: string;
  taxEnabled: boolean;
  taxScope: 'item' | 'invoice';
  taxMode: 'exclusive' | 'inclusive';
  customTaxRateInput: string;
  selectedTaxIds: string[];
  activeTaxes: TaxRate[];
  otherChargesList: OtherChargeItem[];
  partySelectionMode: 'unselected' | 'cash' | 'customer';
  partyAccountId: string;
  paidAmountInput: string;
}

export function computeInvoiceTotals(input: InvoiceTotalsInput) {
  const {
    items,
    applyDiscount,
    discountType,
    discountPercentInput,
    discountFixedInput,
    taxEnabled,
    taxScope,
    taxMode,
    customTaxRateInput,
    selectedTaxIds,
    activeTaxes,
    otherChargesList,
    partySelectionMode,
    partyAccountId,
    paidAmountInput,
  } = input;
  // 1. Gross subtotal & item-level discounts
  const grossSubtotal = round2(
    items.reduce(
      (sum, it) => sum + round2(Math.max(0, it.quantity) * Math.max(0, it.rate)),
      0
    )
  );
  const itemDiscountTotal = round2(
    items.reduce((sum, it) => {
      const g = round2(Math.max(0, it.quantity) * Math.max(0, it.rate));
      return sum + Math.min(g, Math.max(0, Number(it.discountAmount) || 0));
    }, 0)
  );
  const netAfterItemDiscounts = round2(Math.max(0, grossSubtotal - itemDiscountTotal));

  // 2. Invoice-wise discount
  let invoiceDiscountAmount = 0;
  let invoiceDiscountPercent = 0;
  if (applyDiscount && netAfterItemDiscounts > 0) {
    if (discountType === 'percent') {
      invoiceDiscountPercent = round2(
        Math.min(100, Math.max(0, Number(discountPercentInput) || 0))
      );
      invoiceDiscountAmount = round2((netAfterItemDiscounts * invoiceDiscountPercent) / 100);
    } else {
      invoiceDiscountAmount = round2(
        Math.min(netAfterItemDiscounts, Math.max(0, Number(discountFixedInput) || 0))
      );
      invoiceDiscountPercent =
        netAfterItemDiscounts > 0
          ? round2((invoiceDiscountAmount / netAfterItemDiscounts) * 100)
          : 0;
    }
  }

  const totalDiscount = round2(itemDiscountTotal + invoiceDiscountAmount);
  const netAfterAllDiscounts = round2(Math.max(0, grossSubtotal - totalDiscount));

  // 3. Tax Calculations (Item-wise OR Invoice-level, never both!)
  let taxableAmount = netAfterAllDiscounts;
  let taxAmount = 0;
  let effectiveTaxRate = 0;
  const taxBreakdown: TaxBreakdownItem[] = [];

  const itemComputedLines = items.map((it) => {
    const g = round2(Math.max(0, it.quantity) * Math.max(0, it.rate));
    const d = Math.min(g, Math.max(0, Number(it.discountAmount) || 0));
    const net = round2(Math.max(0, g - d));
    return { it, gross: g, itemDiscount: d, net };
  });

  const computedItems: VoucherLineItem[] = [];

  if (!taxEnabled || netAfterAllDiscounts <= 0) {
    let runningInvShare = 0;
    itemComputedLines.forEach((entry, idx) => {
      const share =
        idx === itemComputedLines.length - 1
          ? round2(Math.max(0, netAfterAllDiscounts - runningInvShare))
          : netAfterItemDiscounts > 0
            ? round2((entry.net / netAfterItemDiscounts) * netAfterAllDiscounts)
            : 0;
      runningInvShare = round2(runningInvShare + share);
      computedItems.push({
        ...entry.it,
        taxableAmount: share,
        taxAmount: 0,
        lineTotal: entry.net,
      });
    });
  } else if (taxScope === 'item') {
    // Item-wise tax with proportional allocation of any invoice-level discount
    const breakdownMap = new Map<string, TaxBreakdownItem>();
    let runningPostInv = 0;
    let totalTaxableSum = 0;
    let totalTaxSum = 0;

    itemComputedLines.forEach((entry, idx) => {
      const postInvNet =
        idx === itemComputedLines.length - 1
          ? round2(Math.max(0, netAfterAllDiscounts - runningPostInv))
          : netAfterItemDiscounts > 0
            ? round2((entry.net / netAfterItemDiscounts) * netAfterAllDiscounts)
            : 0;
      runningPostInv = round2(runningPostInv + postInvNet);

      const itemRate = round2(Math.min(100, Math.max(0, Number(entry.it.taxRate) || 0)));
      let itemTaxable = postInvNet;
      let itemTax = 0;
      if (itemRate > 0 && postInvNet > 0) {
        if (taxMode === 'inclusive') {
          itemTaxable = round2(postInvNet / (1 + itemRate / 100));
          itemTax = round2(postInvNet - itemTaxable);
        } else {
          itemTaxable = postInvNet;
          itemTax = round2((itemTaxable * itemRate) / 100);
        }
        const key = `${entry.it.taxName || `GST ${itemRate}%`}_${itemRate}`;
        const existing = breakdownMap.get(key);
        if (existing) {
          existing.taxableAmount = round2(existing.taxableAmount + itemTaxable);
          existing.taxAmount = round2(existing.taxAmount + itemTax);
        } else {
          breakdownMap.set(key, {
            taxRateId: entry.it.taxRateId || '',
            taxName: entry.it.taxName && entry.it.taxName !== 'No Tax' ? entry.it.taxName : `GST ${itemRate}%`,
            rate: itemRate,
            taxMode,
            taxableAmount: itemTaxable,
            taxAmount: itemTax,
          });
        }
      }

      totalTaxableSum = round2(totalTaxableSum + itemTaxable);
      totalTaxSum = round2(totalTaxSum + itemTax);

      computedItems.push({
        ...entry.it,
        taxableAmount: itemTaxable,
        taxAmount: itemTax,
        // The line shows the goods after the line's own discount, the same way in every case, so the lines add
      // up to the invoice's Subtotal minus line discounts. Tax and the invoice discount are shown below the lines.
      lineTotal: entry.net,
      });
    });

    taxableAmount = totalTaxableSum;
    taxAmount = totalTaxSum;
    effectiveTaxRate =
      taxableAmount > 0 && taxAmount > 0 ? round2((taxAmount / taxableAmount) * 100) : 0;
    taxBreakdown.push(...Array.from(breakdownMap.values()));
  } else {
    // Invoice-level configurable tax rate (ignores item-level tax flags to prevent duplicate tax)
    effectiveTaxRate = round2(Math.min(100, Math.max(0, Number(customTaxRateInput) || 0)));
    if (effectiveTaxRate > 0) {
      if (taxMode === 'inclusive') {
        taxableAmount = round2(netAfterAllDiscounts / (1 + effectiveTaxRate / 100));
        taxAmount = round2(netAfterAllDiscounts - taxableAmount);
      } else {
        taxableAmount = netAfterAllDiscounts;
        taxAmount = round2((taxableAmount * effectiveTaxRate) / 100);
      }

      // Build tax breakdown from selected tax chips if used, otherwise single invoice rate
      const selectedRateObjs = activeTaxes.filter((t) => selectedTaxIds.includes(t.id));
      const selectedRateSum = selectedRateObjs.reduce((s, t) => s + t.rate, 0);
      if (selectedRateObjs.length > 0 && Math.abs(selectedRateSum - effectiveTaxRate) < 0.05) {
        let runningTax = 0;
        selectedRateObjs.forEach((tr, idx) => {
          const partTax =
            idx === selectedRateObjs.length - 1
              ? round2(Math.max(0, taxAmount - runningTax))
              : round2((taxableAmount * tr.rate) / 100);
          runningTax = round2(runningTax + partTax);
          taxBreakdown.push({
            taxRateId: tr.id,
            taxName: tr.name,
            rate: tr.rate,
            taxMode,
            taxableAmount,
            taxAmount: partTax,
          });
        });
      } else {
        taxBreakdown.push({
          taxRateId: '',
          taxName: `Sales Tax`,
          rate: effectiveTaxRate,
          taxMode,
          taxableAmount,
          taxAmount,
        });
      }
    }

    itemComputedLines.forEach((entry) => {
      computedItems.push({
        ...entry.it,
        taxableAmount: entry.net,
        taxAmount: 0,
        lineTotal: entry.net,
      });
    });
  }

  // 4. Additional / Other Charges
  const otherCharges = round2(
    otherChargesList.reduce((sum, c) => sum + Math.max(0, Number(c.amount) || 0), 0)
  );

  // 5. Grand Total
  const grandTotal = round2(taxableAmount + taxAmount + otherCharges);

  // 6. Payment Management
  const isCustomerCredit = partySelectionMode === 'customer' && Boolean(partyAccountId);
  // Entered amount is never silently trimmed; an overpayment is rejected in validateBeforeSubmit.
  const paidAmount = isCustomerCredit
    ? round2(Math.max(0, Number(paidAmountInput) || 0))
    : grandTotal;
  const balanceDue = round2(Math.max(0, grandTotal - paidAmount));

  return {
    grossSubtotal,
    netAfterItemDiscounts,
    itemDiscountTotal,
    invoiceDiscountAmount,
    invoiceDiscountPercent,
    totalDiscount,
    taxableAmount,
    effectiveTaxRate,
    taxAmount,
    taxBreakdown,
    otherCharges,
    grandTotal,
    paidAmount,
    balanceDue,
    isCustomerCredit,
    computedItems,
  };
}

// ---------------------------------------------------------------------------
// Returns and credit/debit notes made against an invoice or bill
// ---------------------------------------------------------------------------

const RETURN_TYPES: Record<'sales' | 'purchase', string[]> = {
  sales: ['sales_return', 'credit_note'],
  purchase: ['purchase_return', 'debit_note'],
};

const lineNet = (it: VoucherLineItem) => {
  const g = round2(Math.max(0, it.quantity) * Math.max(0, it.rate));
  return round2(g - Math.min(g, Math.max(0, Number(it.discountAmount) || 0)));
};
const productKey = (it: VoucherLineItem) => it.productId || it.name.trim().toLowerCase();

/** Splits an amount over lines by their value; the last line with a value takes the rounding. */
function shareByValue(amount: number, values: number[]): number[] {
  const total = values.reduce((s, x) => s + x, 0);
  const last = values.reduce((at, x, i) => (x > 0 ? i : at), -1);
  let left = amount;
  return values.map((x, i) => {
    const part = total > 0 && x > 0 ? (i === last ? round2(left) : round2((amount * x) / total)) : 0;
    left -= part;
    return part;
  });
}

/**
 * The value of each line without tax and after every discount. The purchase form does not save it on the lines,
 * so there the discount on the whole bill is shared over them.
 */
export function lineTaxableValues(v: Pick<Voucher, 'invoiceDiscountAmount' | 'discountAmount' | 'items' | 'taxMode'>): number[] {
  const items = v.items || [];
  const net = items.map((i) => round2((Number(i.quantity) || 0) * (Number(i.rate) || 0) - (Number(i.discountAmount) || 0)));
  const shares = shareByValue(savedInvoiceDiscount(v), net);
  return items.map((i, n) => i.taxableAmount ?? round2(net[n] - shares[n] - (v.taxMode === 'inclusive' ? Number(i.taxAmount) || 0 : 0)));
}

/** The invoice-level discount saved on a document. Older records did not store it, so it is what the lines do not explain. */
export function savedInvoiceDiscount(v: Pick<Voucher, 'invoiceDiscountAmount' | 'discountAmount' | 'items'>): number {
  if (Number(v.invoiceDiscountAmount) > 0) return round2(Number(v.invoiceDiscountAmount));
  const lines = (v.items || []).reduce((s, it) => s + (Number(it.discountAmount) || 0), 0);
  return round2(Math.max(0, (Number(v.discountAmount) || 0) - lines));
}

/**
 * Totals of a return against an invoice, in proportion to what the invoice itself charged: its tax (inclusive or
 * exclusive, per line or on the whole invoice) and its invoice discount follow the goods coming back.
 * Returning everything gives exactly the invoice's figures (without its other charges).
 */
export function computeReturnTotals(original: Voucher, items: VoucherLineItem[], extraDiscount: number, otherCharges: number) {
  const origItems = original.items || [];
  const origNet = round2(origItems.reduce((s, it) => s + lineNet(it), 0));
  const origTax = round2(Math.max(0, Number(original.taxAmount) || 0));
  const inclusive = original.taxMode === 'inclusive';
  const lineTaxSum = origItems.reduce((s, it) => s + (Number(it.taxAmount) || 0), 0);
  // Invoice-level tax is not stored on the lines; then it is shared by value.
  const taxOnLines = Math.abs(lineTaxSum - origTax) <= 0.01 * origItems.length + 0.01;

  const subtotal = round2(items.reduce((s, it) => s + round2(Math.max(0, it.quantity) * Math.max(0, it.rate)), 0));
  const net = round2(items.reduce((s, it) => s + lineNet(it), 0));
  const itemDiscount = round2(subtotal - net);
  const share = origNet > 0 ? round2((savedInvoiceDiscount(original) * net) / origNet) : 0;
  const invoiceDiscount = round2(Math.min(net, share + Math.max(0, extraDiscount)));

  const lineTaxes = items.map((it) => {
    const value = lineNet(it);
    if (origTax <= 0 || value <= 0) return 0;
    if (!taxOnLines) return origNet > 0 ? (origTax * value) / origNet : 0;
    const rate = Number(it.taxRate) || 0;
    const from = origItems.find((o) => productKey(o) === productKey(it) && (Number(o.taxRate) || 0) === rate);
    if (from && lineNet(from) > 0) return ((Number(from.taxAmount) || 0) * value) / lineNet(from);
    return inclusive ? value - value / (1 + rate / 100) : (value * rate) / 100;
  });
  let taxAmount = round2(lineTaxes.reduce((s, t) => s + t, 0));
  // Rounding must not make a full return differ from the invoice by a paisa.
  if (Math.abs(net - origNet) < 0.005 && Math.abs(taxAmount - origTax) <= 0.01 * items.length) taxAmount = origTax;

  const discountAmount = round2(itemDiscount + invoiceDiscount);
  const afterDiscount = round2(Math.max(0, subtotal - discountAmount));
  const taxableAmount = round2(Math.max(0, inclusive ? afterDiscount - taxAmount : afterDiscount));
  const other = round2(Math.max(0, otherCharges));
  const grandTotal = round2(afterDiscount + (inclusive ? 0 : taxAmount) + other);

  const ratio = origTax > 0 ? taxAmount / origTax : 0;
  const rows = ratio > 0 ? original.taxBreakdown || [] : [];
  let running = 0;
  const taxBreakdown: TaxBreakdownItem[] = rows.map((b, i) => {
    const part = i === rows.length - 1 ? round2(Math.max(0, taxAmount - running)) : round2(b.taxAmount * ratio);
    running = round2(running + part);
    return { ...b, taxAmount: part, taxableAmount: round2(b.taxableAmount * ratio) };
  });

  const discountShares = shareByValue(invoiceDiscount, items.map(lineNet));
  const computedItems: VoucherLineItem[] = items.map((it, i) => ({
    ...it,
    taxAmount: round2(lineTaxes[i]),
    taxableAmount: round2(Math.max(0, lineNet(it) - discountShares[i] - (inclusive ? lineTaxes[i] : 0))),
    lineTotal: lineNet(it),
  }));

  return {
    subtotal,
    itemDiscount,
    invoiceDiscount,
    discountAmount,
    taxAmount,
    taxableAmount,
    other,
    grandTotal,
    taxEnabled: taxAmount > 0,
    taxMode: (inclusive ? 'inclusive' : 'exclusive') as 'exclusive' | 'inclusive',
    taxScope: (original.taxScope === 'invoice' && Number(original.taxRatePercent) > 0 ? 'invoice' : 'item') as 'invoice' | 'item',
    taxRatePercent: Number(original.taxRatePercent) || 0,
    taxBreakdown,
    computedItems,
  };
}

/**
 * Why a return may not be saved, given the returns already made against the same invoice (edited copies of the
 * invoice included). `ignoreId` is the note being edited. Returns null when it fits.
 */
export function returnLimitError(
  original: Voucher,
  allVouchers: Voucher[],
  items: VoucherLineItem[],
  grandTotal: number,
  returnStock: boolean,
  ignoreId?: string
): { kind: 'amount'; already: number } | { kind: 'quantity'; name: string; left: number } | null {
  const types = RETURN_TYPES[original.voucherType === 'purchase' ? 'purchase' : 'sales'];
  const number = (v: Voucher) => (v.voucherNumber || '').trim().toLowerCase();
  const chain = new Set([original.id]);
  for (const v of allVouchers) {
    if (v.voucherType === original.voucherType && number(v) === number(original) && isEditedOut(v)) chain.add(v.id);
  }
  const earlier = allVouchers.filter(
    (v) =>
      v.id !== ignoreId &&
      types.includes(v.voucherType) &&
      v.status !== 'cancelled' &&
      v.status !== 'draft' &&
      !v.isDraft &&
      chain.has(v.linkedVoucherId || '')
  );
  const already = round2(earlier.reduce((s, v) => s + v.grandTotal, 0));
  // Each earlier part may have been rounded up by a paisa.
  if (already + grandTotal > original.grandTotal + 0.01 * (earlier.length + 1)) return { kind: 'amount', already };

  if (!returnStock) return null;
  const quantity = (lines: VoucherLineItem[] | undefined, id: string) =>
    (lines || []).reduce((s, it) => s + (it.productId === id ? Number(it.quantity) || 0 : 0), 0);
  for (const it of items) {
    if (!it.productId) continue;
    const sold = quantity(original.items, it.productId);
    if (sold <= 0) continue;
    const back = earlier.reduce((s, v) => s + (v.returnStock === false ? 0 : quantity(v.items, it.productId)), 0);
    if (back + quantity(items, it.productId) > sold + 0.001) {
      return { kind: 'quantity', name: it.name, left: round2(Math.max(0, sold - back)) };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Unfinished invoice kept while the person moves around the app
// ---------------------------------------------------------------------------

/** A form opened for a particular customer or item keeps its own draft, so it never picks up someone else's. */
export function salesDraftKey(uid: string, partyId?: string, productId?: string): string {
  return `hisabpro_sales_draft_${uid}${partyId ? `_party_${partyId}` : ''}${productId ? `_item_${productId}` : ''}`;
}

/**
 * The number and dates a restored draft may keep: dates only on the day they were written, the number only if the
 * person typed it and no invoice has used it since. Otherwise the form starts with today and the next number.
 */
export function restoredDraftHeader(
  draft: { voucherNumber?: string; numberTyped?: boolean; date?: string; dueDate?: string; savedOn?: string } | null,
  today: string,
  usedNumbers: string[]
): { voucherNumber?: string; date?: string; dueDate?: string } {
  if (!draft) return {};
  const sameDay = draft.savedOn === today;
  const typed = (draft.voucherNumber || '').trim().toLowerCase();
  const free = !usedNumbers.some((n) => (n || '').trim().toLowerCase() === typed);
  return {
    voucherNumber: draft.numberTyped && typed && free ? draft.voucherNumber : undefined,
    date: sameDay ? draft.date : undefined,
    dueDate: sameDay ? draft.dueDate : undefined,
  };
}

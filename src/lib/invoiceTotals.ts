import {
  OtherChargeItem,
  TaxBreakdownItem,
  TaxRate,
  VoucherLineItem,
  round2,
} from '../types/accounting';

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

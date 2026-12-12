/** Invoice-wise sales tax register (output and input), the working paper for a sales tax return. */
import { Account, Voucher, fromMinor, toMinor } from '../types/accounting';
import { reportVouchers } from './settlement';

export interface SalesTaxRow {
  date: string;
  voucherNumber: string;
  side: 'Output' | 'Input';
  party: string;
  taxNumber: string;
  taxableValue: number;
  tax: number;
  total: number;
}

export interface SalesTaxRegister {
  rows: SalesTaxRow[];
  outputTaxable: number;
  outputTax: number;
  inputTaxable: number;
  inputTax: number;
  /** Positive = payable, negative = refundable / carried forward. */
  netTax: number;
}

const OUTPUT = new Set(['sales', 'sales_return', 'credit_note']);
const INPUT = new Set(['purchase', 'purchase_return', 'debit_note']);
const REVERSALS = new Set(['sales_return', 'credit_note', 'purchase_return', 'debit_note']);

export function buildSalesTaxRegister(params: {
  vouchers: Voucher[];
  accounts: Account[];
  from?: string;
  to?: string;
}): SalesTaxRegister {
  const { vouchers, accounts, from, to } = params;
  const taxNumbers = new Map(accounts.map((a) => [a.id, a.ntn || '']));
  const totals = { outputTaxable: 0, outputTax: 0, inputTaxable: 0, inputTax: 0 };

  const rows: SalesTaxRow[] = reportVouchers(vouchers)
    .filter(
      (v) =>
        (OUTPUT.has(v.voucherType) || INPUT.has(v.voucherType)) &&
        !v.isDraft &&
        v.status !== 'draft' &&
        v.status !== 'cancelled' &&
        (!from || v.date >= from) &&
        (!to || v.date <= to)
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.voucherNumber.localeCompare(b.voucherNumber))
    .map((v) => {
      const sign = REVERSALS.has(v.voucherType) ? -1 : 1;
      const taxMinor = toMinor(v.taxAmount || 0) * sign;
      const totalMinor = toMinor(v.grandTotal || 0) * sign;
      // Value of supplies excluding sales tax (includes other charges, net of discounts).
      const taxableMinor = totalMinor - taxMinor;
      const side = OUTPUT.has(v.voucherType) ? 'Output' : 'Input';
      if (side === 'Output') {
        totals.outputTaxable += taxableMinor;
        totals.outputTax += taxMinor;
      } else {
        totals.inputTaxable += taxableMinor;
        totals.inputTax += taxMinor;
      }
      return {
        date: v.date,
        voucherNumber: v.voucherNumber,
        side,
        party: v.partyName || 'Cash',
        taxNumber: (v.partyAccountId && taxNumbers.get(v.partyAccountId)) || v.customerNtn || '',
        taxableValue: fromMinor(taxableMinor),
        tax: fromMinor(taxMinor),
        total: fromMinor(totalMinor),
      };
    });

  return {
    rows,
    outputTaxable: fromMinor(totals.outputTaxable),
    outputTax: fromMinor(totals.outputTax),
    inputTaxable: fromMinor(totals.inputTaxable),
    inputTax: fromMinor(totals.inputTax),
    netTax: fromMinor(totals.outputTax - totals.inputTax),
  };
}

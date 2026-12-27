import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBackToClose, BackCloses } from '../lib/useBackToClose';
import { FileDown, Minus, Plus, Printer, Trash2 } from 'lucide-react';
import { defaultWarehouseName, isService } from '../lib/accountingEngine';
import { useBook, useFormatDate } from '../context/BookContext';
import { addDaysToIsoDate, formatCurrency, formatNumber, parsePaymentTermsDays } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { computeReturnTotals, returnLimitError, savedInvoiceDiscount } from '../lib/invoiceTotals';
import { givenBack, liveSuccessor, paidOnEntry } from '../lib/settlement';
import { splitLabel, splitLines } from '../lib/expenseLines';
import { createAccount, postVoucher } from '../services/firestoreService';
import {
  Account,
  JournalLineInput,
  PAYMENT_METHODS,
  PaymentMethod,
  round2,
  todayISO,
  Voucher,
  VoucherLineItem,
  VoucherType,
  generateSafeId,
} from '../types/accounting';
import {
  findSystemAccount,
  isActiveAccount,
  isEligiblePurchaseAccount,
  isEligibleSalesAccount,
  sortPurchaseAccounts,
} from '../lib/chartOfAccounts';

import { AddInvoiceScreen, printInvoicePdf, saveInvoicePdf } from './AddInvoiceScreen';
import { NumericInput } from './NumericInput';
import {
  ENTRY_CHIP,
  ENTRY_INPUT,
  EntryAddCard,
  EntryDate,
  EntryRow,
  EntryScreen,
  EntrySection,
  EntryTotal,
  PopupHeader,
} from './EntryScreen';
import { SearchSelect } from './SearchSelect';

/** The ledger keeps at most 50 lines on one voucher. */
const MAX_EXPENSE_ROWS = 30;

export const VoucherFormModal: React.FC = () => {
  const {
    activeBusinessId,
    business,
    accounts,
    accountsWithBalances,
    taxRates,
    products,
    vouchers,
    allVouchers,
    payments,
    invoiceTemplates,
    activeVoucherModal,
    openVoucherModal,
    voucherPrefill,
    nextVoucherNumber,
    t,
  } = useBook();

  const type = activeVoucherModal;
  if (!type) return null;

  if (type === 'sales') {
    return (
      <AddInvoiceScreen
        key={`sales_${activeBusinessId}_${voucherPrefill?.partyId || ''}_${voucherPrefill?.productId || ''}_${voucherPrefill?.editDraft?.id || ''}_${voucherPrefill?.duplicateFrom?.id || ''}_${voucherPrefill?.convertedFromDoc?.id || ''}`}
        uid={activeBusinessId}
        business={business}
        accounts={accounts}
        accountsWithBalances={accountsWithBalances}
        taxRates={taxRates}
        products={products}
        vouchers={vouchers}
        payments={payments}
        invoiceTemplates={invoiceTemplates}
        prefillPartyId={voucherPrefill?.partyId}
        prefillProductId={voucherPrefill?.productId}
        editDraft={voucherPrefill?.editDraft}
        duplicateFrom={voucherPrefill?.duplicateFrom}
        keepDate={voucherPrefill?.keepDate}
        replaces={voucherPrefill?.replaces}
        convertedFromDoc={voucherPrefill?.convertedFromDoc}
        defaultNumber={nextVoucherNumber('sales')}
        onClose={() => openVoucherModal(null)}
        onOpenReceipt={(savedVoucher) =>
          openVoucherModal('receipt', {
            partyId: savedVoucher.partyAccountId || undefined,
            linkedVoucher: savedVoucher,
          })
        }
      />
    );
  }

  return (
    <VoucherFormInner
      key={`${type}_${activeBusinessId}_${voucherPrefill?.mode || ''}_${voucherPrefill?.partyId || ''}_${voucherPrefill?.paymentAccountId || ''}_${voucherPrefill?.productId || ''}_${voucherPrefill?.linkedVoucher?.id || ''}_${voucherPrefill?.editDraft?.id || ''}_${voucherPrefill?.duplicateFrom?.id || ''}`}
      type={type}
      uid={activeBusinessId}
      business={business}
      accounts={accounts}
      taxRates={taxRates}
      products={products}
      vouchers={vouchers}
      allVouchers={allVouchers}
      prefill={voucherPrefill}
      defaultNumber={nextVoucherNumber(type)}
      onClose={() => openVoucherModal(null)}
      t={t}
    />
  );
};

interface InnerProps {
  type: VoucherType;
  uid: string;
  business: ReturnType<typeof useBook>['business'];
  accounts: Account[];
  taxRates: ReturnType<typeof useBook>['taxRates'];
  products: ReturnType<typeof useBook>['products'];
  vouchers: Voucher[];
  /** With cancelled entries: an invoice that was edited is looked up by its old record. */
  allVouchers: Voucher[];
  prefill: ReturnType<typeof useBook>['voucherPrefill'];
  defaultNumber: string;
  onClose: () => void;
  t: ReturnType<typeof useBook>['t'];
}

const VoucherFormInner: React.FC<InnerProps> = ({
  type,
  uid,
  business,
  accounts,
  taxRates,
  products,
  vouchers,
  allVouchers,
  prefill,
  defaultNumber,
  onClose,
  t,
}) => {
  useBackToClose(onClose);
  const formatDate = useFormatDate();
  const currency = business?.currency || 'PKR';
  const activeTaxes = useMemo(() => taxRates.filter((tr) => tr.isActive), [taxRates]);

  const { missingSystemAccounts, repairChartOfAccounts, chartRepairing, can, warehouses, offerMessage, payments } = useBook();
  const idempotencyKeyRef = useRef<string>(generateSafeId('idem'));
  const activeAccounts = useMemo(() => accounts.filter(isActiveAccount), [accounts]);
  const cashBankAccounts = useMemo(
    () => activeAccounts.filter((a) => a.category === 'Cash-in-hand' || a.category === 'Bank Accounts'),
    [activeAccounts]
  );
  const customerAccounts = useMemo(
    () => activeAccounts.filter((a) => a.category === 'Customers'),
    [activeAccounts]
  );
  const supplierAccounts = useMemo(
    () => activeAccounts.filter((a) => a.category === 'Suppliers'),
    [activeAccounts]
  );
  const salesAccounts = useMemo(() => accounts.filter(isEligibleSalesAccount), [accounts]);
  // Purchase side: Inventory, Purchase Account, other expense & asset accounts — never Income/Sales.
  const purchaseAccounts = useMemo(
    () => sortPurchaseAccounts(accounts.filter(isEligiblePurchaseAccount)),
    [accounts]
  );
  const expenseAccounts = useMemo(
    () => activeAccounts.filter((a) => a.category === 'Expense Accounts'),
    [activeAccounts]
  );
  const inventoryAccountId = useMemo(() => findSystemAccount(accounts, 'INVENTORY_MAIN')?.id || '', [accounts]);
  const purchaseMainAccountId = useMemo(() => findSystemAccount(accounts, 'PURCHASE_MAIN')?.id || '', [accounts]);

  const isSalesSide = type === 'sales' || type === 'sales_return' || type === 'credit_note';
  const isPurchaseSide =
    type === 'purchase' || type === 'purchase_return' || type === 'debit_note';
  const isReturnOrNote =
    type === 'sales_return' ||
    type === 'purchase_return' ||
    type === 'credit_note' ||
    type === 'debit_note';
  const isInvoiceForm = isSalesSide || isPurchaseSide;
  const seedVoucher = prefill?.editDraft || prefill?.duplicateFrom;
  const prefillMode = prefill?.mode;
  // Editing an expense opens the expense form again, so items can be changed or added.
  const isExpenseMode =
    type === 'payment' &&
    (prefillMode === 'expense' ||
      (!prefillMode &&
        Boolean(seedVoucher) &&
        (splitLines(seedVoucher!).length > 0 ||
          accounts.find((a) => a.id === seedVoucher!.partyAccountId)?.category === 'Expense Accounts')));
  // A salary or piece work payment is recorded against one person, so it stays a single line.
  const canAddExpenses = isExpenseMode && !prefill?.onSaved;
  const isSupplierPaymentMode = type === 'payment' && prefillMode === 'supplier_payment';
  const isCustomerReceiptMode = type === 'receipt' && prefillMode === 'customer_receipt';

  const [voucherNumber, setVoucherNumber] = useState(
    prefill?.editDraft ? prefill.editDraft.voucherNumber : prefill?.replaces ? prefill.replaces.voucherNumber : defaultNumber
  );
  const keptDate = prefill?.keepDate ? prefill.duplicateFrom : undefined;
  const [date, setDate] = useState(prefill?.editDraft ? prefill.editDraft.date : keptDate ? keptDate.date : todayISO());
  const [dueDate, setDueDate] = useState(
    prefill?.editDraft ? prefill.editDraft.dueDate || prefill.editDraft.date : keptDate ? keptDate.dueDate || keptDate.date : todayISO()
  );
  const [poNumber, setPoNumber] = useState(seedVoucher?.poNumber || '');
  const [partyAccountId, setPartyAccountId] = useState<string>(
    prefill?.partyId ||
      prefill?.linkedVoucher?.partyAccountId ||
      seedVoucher?.partyAccountId ||
      ''
  );
  // '' = not explicitly chosen yet → the correct default for this voucher type is applied below.
  // Editing/duplicating restores the account id saved on the voucher; a return linked to an
  // original bill/invoice reverses through the same account the original used.
  const [primaryAccountId, setPrimaryAccountId] = useState<string>(() => {
    if (seedVoucher?.primaryAccountId) return seedVoucher.primaryAccountId;
    if (isReturnOrNote && prefill?.linkedVoucher?.primaryAccountId) return prefill.linkedVoucher.primaryAccountId;
    return '';
  });
  const [paymentAccountId, setPaymentAccountId] = useState<string>(
    () => seedVoucher?.paymentAccountId || prefill?.paymentAccountId || ''
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    seedVoucher?.paymentMethod ||
      (accounts.find((a) => a.id === prefill?.paymentAccountId)?.category === 'Bank Accounts' ? 'Bank Transfer' : 'Cash')
  );
  const [linkedVoucherId, setLinkedVoucherId] = useState<string>(
    prefill?.linkedVoucher?.id || seedVoucher?.linkedVoucherId || ''
  );
  const [returnStock, setReturnStock] = useState<boolean>(
    seedVoucher?.returnStock ?? true
  );

  // Line items for Sales / Purchase / Returns / Credit & Debit Notes
  const makeEmptyItem = (): VoucherLineItem => ({
    productId: '',
    name: '',
    unit: 'Pcs',
    quantity: 1,
    rate: 0,
    discountPercent: 0,
    discountAmount: 0,
    taxRateId: '',
    taxName: 'No Tax',
    taxRate: 0,
    taxAmount: 0,
    lineTotal: 0,
  });

  const [items, setItems] = useState<VoucherLineItem[]>(() => {
    if (seedVoucher?.items && seedVoucher.items.length > 0) return seedVoucher.items;
    if (prefill?.linkedVoucher?.items && prefill.linkedVoucher.items.length > 0 && isReturnOrNote) {
      return prefill.linkedVoucher.items;
    }
    const picked = products.find((p) => p.id === prefill?.productId);
    if (picked && (type === 'sales' || type === 'purchase')) {
      const tax = taxRates.find((tr) => tr.isActive && tr.id === picked.taxRateId);
      const rate = type === 'purchase' ? picked.purchaseRate : picked.saleRate;
      const taxAmount = round2((rate * (tax?.rate || 0)) / 100);
      return [
        {
          ...makeEmptyItem(),
          productId: picked.id,
          name: picked.name,
          unit: picked.unit,
          rate,
          taxRateId: tax?.id || '',
          taxName: tax?.name || 'No Tax',
          taxRate: tax?.rate || 0,
          taxAmount,
          lineTotal: round2(rate + taxAmount),
        },
      ];
    }
    return [makeEmptyItem()];
  });
  // Purchase default: Inventory when every line is a stock product (perpetual inventory),
  // otherwise the Purchase Account. Never an Income/Sales account.
  const autoPurchaseAccountId = useMemo(() => {
    const named = items.filter((r) => r.productId || r.name.trim());
    const allStock =
      named.length > 0 && named.every((r) => Boolean(r.productId) && !isService(products.find((p) => p.id === r.productId)));
    return (allStock && inventoryAccountId) || purchaseMainAccountId || purchaseAccounts[0]?.id || '';
  }, [items, products, inventoryAccountId, purchaseMainAccountId, purchaseAccounts]);
  const effectivePaymentAccountId =
    paymentAccountId || findSystemAccount(accounts, 'CASH_MAIN')?.id || cashBankAccounts[0]?.id || '';
  const defaultPrimaryAccountId = isSalesSide
    ? findSystemAccount(accounts, 'SALES_MAIN')?.id || salesAccounts[0]?.id || ''
    : isPurchaseSide
      ? autoPurchaseAccountId
      : type === 'contra'
        ? // Money moves between two different accounts.
          cashBankAccounts.find((a) => a.id !== effectivePaymentAccountId)?.id || ''
        : '';
  const effectivePrimaryAccountId = primaryAccountId || defaultPrimaryAccountId;

  // Options for the Sales/Purchase account selector. A saved voucher's account is always shown
  // (even if since deactivated) so editing restores the exact mapping.
  const primaryOptions = useMemo(() => {
    const base = isSalesSide ? salesAccounts : purchaseAccounts;
    if (effectivePrimaryAccountId && !base.some((a) => a.id === effectivePrimaryAccountId)) {
      const saved = accounts.find((a) => a.id === effectivePrimaryAccountId);
      if (saved) return [saved, ...base];
    }
    return base;
  }, [isSalesSide, salesAccounts, purchaseAccounts, effectivePrimaryAccountId, accounts]);

  // Due date follows the party's payment terms (e.g. "Net 30") until the user picks one.
  const dueDateTouchedRef = useRef<boolean>(Boolean(prefill?.editDraft));
  const partyTerms = accounts.find((a) => a.id === partyAccountId)?.paymentTerms;
  useEffect(() => {
    if (!isInvoiceForm || dueDateTouchedRef.current) return;
    const days = parsePaymentTermsDays(partyTerms);
    if (days === null || !date) return;
    setDueDate(addDaysToIsoDate(date, days));
  }, [isInvoiceForm, date, partyTerms]);

  const handlePaymentMethodChange = (method: PaymentMethod) => {
    setPaymentMethod(method);
    const current = accounts.find((a) => a.id === effectivePaymentAccountId);
    const wantsBank = method !== 'Cash' && method !== 'Other';
    if (wantsBank && current?.category !== 'Bank Accounts') {
      const bank =
        findSystemAccount(accounts, 'BANK_MAIN') || cashBankAccounts.find((a) => a.category === 'Bank Accounts');
      if (bank) setPaymentAccountId(bank.id);
    } else if (method === 'Cash' && current?.category !== 'Cash-in-hand') {
      const cash = findSystemAccount(accounts, 'CASH_MAIN') || cashBankAccounts.find((a) => a.category === 'Cash-in-hand');
      if (cash) setPaymentAccountId(cash.id);
    }
  };

  const handlePaymentAccountChange = (id: string) => {
    setPaymentAccountId(id);
    const acc = accounts.find((a) => a.id === id);
    // Keep the payment method label consistent with the ledger account actually used.
    if (acc?.category === 'Bank Accounts' && paymentMethod === 'Cash') setPaymentMethod('Bank Transfer');
    if (acc?.category === 'Cash-in-hand' && paymentMethod !== 'Cash') setPaymentMethod('Cash');
  };

  const [extraDiscount, setExtraDiscount] = useState(() => {
    if (!seedVoucher) return '';
    let saved = savedInvoiceDiscount(seedVoucher);
    // A return against an invoice works its share of the invoice discount out again; only the rest was typed here.
    const source = isReturnOrNote ? allVouchers.find((v) => v.id === seedVoucher.linkedVoucherId) : undefined;
    const original = source ? liveSuccessor(source, allVouchers) : null;
    if (original) saved = round2(saved - computeReturnTotals(original, seedVoucher.items || [], 0, 0).invoiceDiscount);
    return saved > 0 ? String(saved) : '';
  });
  const [otherChargeLabel, setOtherChargeLabel] = useState(
    seedVoucher?.otherChargeLabel || 'Delivery / Other Charge'
  );
  const [otherCharges, setOtherCharges] = useState(
    seedVoucher?.otherCharges ? String(seedVoucher.otherCharges) : ''
  );
  const amountSeed = prefill?.editDraft || prefill?.replaces;
  const [paidAmountInput, setPaidAmountInput] = useState(
    amountSeed
      ? amountSeed.paidAmount
        ? String((prefill?.replaces ? paidOnEntry(amountSeed) : amountSeed.paidAmount) || '')
        : ''
      : // A credit or debit note pays no money back by itself.
        prefill?.linkedVoucher && !isReturnOrNote
        ? String(prefill.linkedVoucher.remainingAmount)
        : ''
  );
  const [receiptAmount, setReceiptAmount] = useState(
    amountSeed
      ? String(amountSeed.grandTotal || '')
      : prefill?.linkedVoucher
        ? String(prefill.linkedVoucher.remainingAmount)
        : prefill?.amount && prefill.amount > 0
          ? String(prefill.amount)
          : ''
  );
  const [narration, setNarration] = useState(seedVoucher?.narration || prefill?.narration || '');
  const [chequeNumber, setChequeNumber] = useState(amountSeed?.chequeNumber || '');
  const [chequeDate, setChequeDate] = useState(amountSeed?.chequeDate || '');
  const [warehouseName, setWarehouseName] = useState(
    seedVoucher?.warehouseName || prefill?.linkedVoucher?.warehouseName || ''
  );

  // Journal Voucher manual lines
  const [journalLines, setJournalLines] = useState<JournalLineInput[]>([
    {
      accountId: accounts[0]?.id || '',
      accountName: accounts[0]?.name || '',
      accountCategory: accounts[0]?.category || 'Cash-in-hand',
      debit: 0,
      credit: 0,
    },
    {
      accountId: accounts[1]?.id || accounts[0]?.id || '',
      accountName: accounts[1]?.name || accounts[0]?.name || '',
      accountCategory: accounts[1]?.category || accounts[0]?.category || 'Income Accounts',
      debit: 0,
      credit: 0,
    },
  ]);

  // Expense form: what was paid for, one row per item. Most expenses have just one.
  const rowKeyRef = useRef(0);
  const newRow = (accountId = '', amount = '') => ({ key: ++rowKeyRef.current, accountId, amount });
  const [expenseRows, setExpenseRows] = useState(() => {
    const saved = seedVoucher ? splitLines(seedVoucher) : [];
    return saved.length ? saved.map((l) => newRow(l.accountId, amountSeed ? String(l.debit) : '')) : [newRow(partyAccountId, receiptAmount)];
  });
  const updateExpenseRow = (key: number, patch: { accountId?: string; amount?: string }) =>
    setExpenseRows((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const expenseTotal = round2(expenseRows.reduce((s, r) => s + (Number(r.amount) || 0), 0));

  // Quick Add Party inline
  const [quickPartyOpen, setQuickPartyOpen] = useState(false);
  const [quickPartyName, setQuickPartyName] = useState('');
  const [quickPartyPhone, setQuickPartyPhone] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recalcItem = (row: VoucherLineItem): VoucherLineItem => {
    const qty = Math.max(0, Number(row.quantity) || 0);
    const rate = Math.max(0, Number(row.rate) || 0);
    const discPct = Math.min(100, Math.max(0, Number(row.discountPercent) || 0));
    const gross = round2(qty * rate);
    const discAmt = round2((gross * discPct) / 100);
    const taxable = round2(gross - discAmt);
    const taxAmt = round2((taxable * (Number(row.taxRate) || 0)) / 100);
    return {
      ...row,
      quantity: qty,
      rate,
      discountPercent: discPct,
      discountAmount: discAmt,
      taxAmount: taxAmt,
      lineTotal: round2(taxable + taxAmt),
    };
  };

  const updateItemRow = (idx: number, patch: Partial<VoucherLineItem>) => {
    setItems((prev) =>
      prev.map((row, i) => (i === idx ? recalcItem({ ...row, ...patch }) : row))
    );
  };

  const [editingRow, setEditingRow] = useState<number | null>(null);
  const isBlankRow = (row: VoucherLineItem) => !row.productId && !row.name.trim();
  const addItemRow = () => {
    const blank = items.findIndex(isBlankRow);
    if (blank >= 0) return setEditingRow(blank);
    setItems((prev) => [...prev, makeEmptyItem()]);
    setEditingRow(items.length);
  };
  const removeItemRow = (idx: number) =>
    setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [makeEmptyItem()]));
  const closeItemRow = () => {
    if (editingRow !== null && items[editingRow] && isBlankRow(items[editingRow])) removeItemRow(editingRow);
    setEditingRow(null);
  };

  const handleSelectProduct = (idx: number, productId: string) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) {
      updateItemRow(idx, { productId: '' });
      return;
    }
    const taxObj = activeTaxes.find((tr) => tr.id === prod.taxRateId);
    const rate = isPurchaseSide ? prod.purchaseRate : prod.saleRate;
    updateItemRow(idx, {
      productId: prod.id,
      name: prod.name,
      unit: prod.unit,
      rate,
      taxRateId: taxObj?.id || '',
      taxName: taxObj?.name || 'No Tax',
      taxRate: taxObj?.rate || 0,
    });
  };

  const handleSelectLineTax = (idx: number, taxId: string) => {
    const tr = activeTaxes.find((x) => x.id === taxId);
    updateItemRow(idx, {
      taxRateId: tr?.id || '',
      taxName: tr?.name || 'No Tax',
      taxRate: tr?.rate || 0,
    });
  };

  // The invoice a return or note is made against; it decides the tax and discount that come back.
  const returnedFrom = useMemo(() => {
    const chosen = isReturnOrNote ? allVouchers.find((v) => v.id === linkedVoucherId) : undefined;
    return chosen ? liveSuccessor(chosen, allVouchers) : null;
  }, [isReturnOrNote, allVouchers, linkedVoucherId]);

  // Money already refunded on the chosen invoice, which this return cannot pay out again.
  const alreadyBack = useMemo(() => {
    const chosen = isReturnOrNote ? allVouchers.find((v) => v.id === linkedVoucherId) : undefined;
    const live = chosen ? liveSuccessor(chosen, allVouchers) : null;
    return live ? givenBack(live, allVouchers, prefill?.replaces?.id, payments) : null;
  }, [isReturnOrNote, allVouchers, linkedVoucherId, prefill?.replaces?.id, payments]);

  const invoiceTotals = useMemo(() => {
    const typedDiscount = round2(Math.max(0, Number(extraDiscount) || 0));
    const linked = returnedFrom
      ? computeReturnTotals(returnedFrom, items, typedDiscount, Number(otherCharges) || 0)
      : null;
    const subtotal = linked?.subtotal ?? round2(items.reduce((s, r) => s + r.quantity * r.rate, 0));
    const itemDisc = linked?.itemDiscount ?? round2(items.reduce((s, r) => s + r.discountAmount, 0));
    const invDisc = linked?.invoiceDiscount ?? typedDiscount;
    const discountAmount = round2(itemDisc + invDisc);
    const taxAmount = linked?.taxAmount ?? round2(items.reduce((s, r) => s + r.taxAmount, 0));
    const other = round2(Math.max(0, Number(otherCharges) || 0));
    const grandTotal = linked?.grandTotal ?? round2(Math.max(0, subtotal - discountAmount + taxAmount + other));
    // The entered amount is never silently overwritten: an overpayment is reported, not trimmed.
    const enteredPaid = round2(Math.max(0, Number(paidAmountInput) || 0));
    const paid = partyAccountId ? enteredPaid : grandTotal;
    const overpaidBy = partyAccountId ? round2(Math.max(0, enteredPaid - grandTotal)) : 0;
    const remaining = round2(Math.max(0, grandTotal - paid));
    return { subtotal, itemDisc, invDisc, discountAmount, taxAmount, other, grandTotal, paid, remaining, overpaidBy, linked };
  }, [items, extraDiscount, otherCharges, paidAmountInput, partyAccountId, returnedFrom]);

  const journalTotals = useMemo(() => {
    const dr = round2(journalLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
    const cr = round2(journalLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
    return { dr, cr, balanced: dr > 0 && Math.abs(dr - cr) < 0.01 };
  }, [journalLines]);

  const eligibleInvoicesForNote = useMemo(() => {
    if (!isReturnOrNote) return [];
    const targetType = isSalesSide ? 'sales' : 'purchase';
    return vouchers.filter(
      (v) =>
        v.voucherType === targetType &&
        v.status !== 'draft' &&
        v.status !== 'cancelled' &&
        (!partyAccountId || v.partyAccountId === partyAccountId)
    );
  }, [isReturnOrNote, isSalesSide, vouchers, partyAccountId]);

  const unpaidLinkedVouchers = useMemo(() => {
    if (type !== 'receipt' && type !== 'payment') return [];
    const targetType = type === 'receipt' ? 'sales' : 'purchase';
    return vouchers.filter(
      (v) =>
        v.voucherType === targetType &&
        v.status !== 'draft' &&
        v.status !== 'cancelled' &&
        v.remainingAmount > 0.001 &&
        (!partyAccountId || v.partyAccountId === partyAccountId)
    );
  }, [type, vouchers, partyAccountId]);

  useEffect(() => {
    if (linkedVoucherId) {
      const lv = allVouchers.find((v) => v.id === linkedVoucherId);
      if (lv) {
        if (lv.partyAccountId) setPartyAccountId(lv.partyAccountId);
        // When correcting an entry, keep its own amount rather than what is now left on the invoice.
        if ((type === 'receipt' || type === 'payment') && amountSeed?.linkedVoucherId !== linkedVoucherId) {
          setReceiptAmount(String(lv.remainingAmount));
        }
      }
    }
  }, [linkedVoucherId, allVouchers, type]);

  const handleSelectLinkedNoteInvoice = (invId: string) => {
    setLinkedVoucherId(invId);
    const lv = vouchers.find((v) => v.id === invId);
    if (lv) {
      if (lv.partyAccountId) setPartyAccountId(lv.partyAccountId);
      if (lv.items && lv.items.length > 0) setItems(lv.items);
      // Reverse through the same Sales/Purchase (or Inventory) account the original posted to.
      if (lv.primaryAccountId) setPrimaryAccountId(lv.primaryAccountId);
    }
  };

  const handleQuickAddParty = async () => {
    if (!uid || !quickPartyName.trim()) return;
    const cat = isExpenseMode
      ? 'Expense Accounts'
      : isPurchaseSide || type === 'payment'
        ? 'Suppliers'
        : 'Customers';
    const acc = await createAccount(uid, {
      name: quickPartyName.trim(),
      category: cat,
      openingBalance: 0,
      openingType: cat === 'Suppliers' ? 'Cr' : 'Dr',
      phone: quickPartyPhone.trim(),
    });
    if (isExpenseMode) {
      // The new account goes in the first row still waiting for one, otherwise in a new row.
      setExpenseRows((rows) => {
        const empty = rows.find((r) => !r.accountId);
        if (empty) return rows.map((r) => (r === empty ? { ...r, accountId: acc.id } : r));
        return canAddExpenses ? [...rows, newRow(acc.id)] : [{ ...rows[0], accountId: acc.id }];
      });
    } else {
      setPartyAccountId(acc.id);
    }
    setQuickPartyName('');
    setQuickPartyPhone('');
    setQuickPartyOpen(false);
  };

  const submitVoucher = async (afterAction: 'close' | 'print' | 'pdf' | 'draft') => {
    if (!uid || !business) return;
    setError(null);

    const saveAsDraft = afterAction === 'draft';
    try {
      let finalSubtotal = 0;
      let finalDiscount = 0;
      let finalTax = 0;
      let finalOther = 0;
      let finalTotal = 0;
      let finalPaid = 0;
      let validItems: VoucherLineItem[] = [];
      const chosenInvoice = allVouchers.find((v) => v.id === linkedVoucherId) || null;
      // The invoice may have been edited since: its corrected copy is the one that takes the money.
      const linkedVoucher = chosenInvoice ? liveSuccessor(chosenInvoice, allVouchers) : null;
      let singlePartyId = partyAccountId;
      let splitDebits: JournalLineInput[] | undefined;
      let partyLabelText: string | undefined;

      if (isInvoiceForm) {
        validItems = items.filter((r) => r.name.trim() && r.quantity > 0);
        if (validItems.length === 0) {
          setError('Add at least one item or service with quantity > 0.');
          return;
        }
        if (invoiceTotals.grandTotal <= 0) {
          setError('Grand total must be greater than zero.');
          return;
        }
        if (isReturnOrNote && linkedVoucher && invoiceTotals.grandTotal > linkedVoucher.grandTotal + 0.01) {
          setError(
            `Credit/Debit Note total (${formatCurrency(invoiceTotals.grandTotal, currency)}) cannot exceed original invoice total (${formatCurrency(linkedVoucher.grandTotal, currency)}).`
          );
          return;
        }
        if (!saveAsDraft && isReturnOrNote && linkedVoucher) {
          const over = returnLimitError(linkedVoucher, allVouchers, validItems, invoiceTotals.grandTotal, returnStock, prefill?.replaces?.id);
          if (over) {
            setError(
              over.kind === 'amount'
                ? `Returns and notes of ${formatCurrency(over.already, currency)} were already made against this ${isSalesSide ? 'invoice' : 'bill'}. Together with this one they would be more than its total (${formatCurrency(linkedVoucher.grandTotal, currency)}).`
                : `Only ${over.left} of "${over.name}" can still be returned; the rest already came back.`
            );
            return;
          }
        }
        if (!saveAsDraft && invoiceTotals.overpaidBy > 0) {
          setError(
            `Paid amount (${formatCurrency(Number(paidAmountInput) || 0, currency)}) is more than the total (${formatCurrency(
              invoiceTotals.grandTotal,
              currency
            )}). Enter at most ${formatCurrency(invoiceTotals.grandTotal, currency)} and record the extra ${formatCurrency(
              invoiceTotals.overpaidBy,
              currency
            )} as an advance ${isSalesSide ? 'receipt' : 'payment'} so it stays in the party ledger.`
          );
          return;
        }
        if (!saveAsDraft && !effectivePrimaryAccountId) {
          setError(
            `No ${isSalesSide ? 'Sales' : 'Purchase'} account is available. Use "Repair Chart of Accounts" below, or create one in Accounts.`
          );
          return;
        }
        finalSubtotal = invoiceTotals.subtotal;
        finalDiscount = invoiceTotals.discountAmount;
        finalTax = invoiceTotals.taxAmount;
        finalOther = invoiceTotals.other;
        finalTotal = invoiceTotals.grandTotal;
        finalPaid = invoiceTotals.paid;
      } else if (type === 'journal') {
        if (!journalTotals.balanced) {
          setError('Journal lines must be balanced (Total Debit must equal Total Credit > 0).');
          return;
        }
        finalTotal = journalTotals.dr;
        finalPaid = journalTotals.dr;
      } else if (isExpenseMode) {
        const rows = expenseRows.filter((r) => r.accountId || Number(r.amount));
        if (rows.some((r) => !(round2(Number(r.amount) || 0) > 0)) || rows.length === 0) {
          setError('Amount must be greater than zero.');
          return;
        }
        if (rows.some((r) => !r.accountId)) {
          setError('Please select a Party / Account.');
          return;
        }
        if (rows.length === 1) {
          singlePartyId = rows[0].accountId;
        } else {
          singlePartyId = '';
          splitDebits = [];
          for (const row of rows) {
            const acc = accounts.find((a) => a.id === row.accountId);
            if (!acc) {
              setError('The selected party account is still syncing from the database. Please wait a moment and try again.');
              return;
            }
            splitDebits.push({
              accountId: acc.id,
              accountName: acc.name,
              accountCategory: acc.category,
              debit: round2(Number(row.amount)),
              credit: 0,
            });
          }
          partyLabelText = splitLabel(splitDebits.map((l) => l.accountName));
        }
        finalTotal = round2(rows.reduce((s, r) => s + round2(Number(r.amount)), 0));
        finalPaid = finalTotal;
      } else {
        const amt = round2(Number(receiptAmount) || 0);
        if (amt <= 0) {
          setError('Amount must be greater than zero.');
          return;
        }
        if ((type === 'receipt' || type === 'payment') && !partyAccountId) {
          setError('Please select a Party / Account.');
          return;
        }
        if (type === 'contra' && effectivePrimaryAccountId === effectivePaymentAccountId) {
          setError('Source and destination accounts must be different.');
          return;
        }
        finalTotal = amt;
        finalPaid = amt;
      }

      const partyAccount = accounts.find((a) => a.id === singlePartyId) || null;
      if (singlePartyId && !partyAccount) {
        setError('The selected party account is still syncing from the database. Please wait a moment and try again.');
        return;
      }
      setSaving(true);
      const primaryAccount = accounts.find((a) => a.id === effectivePrimaryAccountId) || null;
      const paymentAccount = accounts.find((a) => a.id === effectivePaymentAccountId) || null;

      // A cheque number turns a bank receipt or payment into a cheque for the Cheque Register.
      const cheque =
        paymentAccount?.category === 'Bank Accounts' &&
        (type === 'receipt' || type === 'payment' || (isInvoiceForm && paymentMethod === 'Cheque'))
          ? chequeNumber.trim()
          : '';

      const linkedTax = isInvoiceForm ? invoiceTotals.linked : null;
      // Editing a posted entry: the old one is cancelled and reversed in the same step that posts the corrected one.
      const saved = await postVoucher(uid, {
        replaces: prefill?.replaces,
        voucherType: type,
        voucherNumber,
        date,
        dueDate: isInvoiceForm ? dueDate : '',
        poNumber: isSalesSide ? poNumber : '',
        partyAccount,
        primaryAccount,
        paymentAccount,
        linkedVoucher,
        linkedInvoiceNumber: linkedVoucher?.voucherNumber || '',
        items: linkedTax ? linkedTax.computedItems.filter((r) => r.name.trim() && r.quantity > 0) : validItems,
        manualLines: type === 'journal' ? journalLines : splitDebits,
        partyLabel: partyLabelText,
        subtotal: finalSubtotal,
        discountAmount: finalDiscount,
        ...(isInvoiceForm
          ? {
              itemDiscountTotal: invoiceTotals.itemDisc,
              invoiceDiscountAmount: invoiceTotals.invDisc,
              taxEnabled: finalTax > 0,
              taxScope: linkedTax?.taxScope ?? ('item' as const),
              taxMode: linkedTax?.taxMode ?? ('exclusive' as const),
              ...(linkedTax
                ? { taxRatePercent: linkedTax.taxRatePercent, taxableAmount: linkedTax.taxableAmount, taxBreakdown: linkedTax.taxBreakdown }
                : {}),
            }
          : {}),
        taxAmount: finalTax,
        otherCharges: finalOther,
        otherChargeLabel: finalOther > 0 ? otherChargeLabel : '',
        grandTotal: finalTotal,
        paidAmount: finalPaid,
        paymentMethod: cheque ? 'Cheque' : paymentMethod,
        paymentAccountName: paymentAccount?.name || '',
        ...(cheque ? { chequeNumber: cheque, chequeDate: chequeDate || date } : {}),
        narration,
        accounts,
        products,
        business,
        knownVouchers: prefill?.replaces ? vouchers.filter((x) => x.id !== prefill.replaces!.id) : vouchers,
        isDraft: saveAsDraft,
        existingDraftId: prefill?.editDraft?.id,
        warehouseName: isInvoiceForm ? warehouseName || defaultWarehouseName(warehouses) : undefined,
        returnStock: isReturnOrNote ? returnStock : true,
        // One key per opened form: a double-click or retry can never post the voucher twice.
        idempotencyKey: prefill?.editDraft?.id ? undefined : idempotencyKeyRef.current,
      });
      if (!saveAsDraft) {
        prefill?.onSaved?.(saved);
        offerMessage({ voucher: saved });
      }

      if (afterAction === 'pdf') {
        await saveInvoicePdf(saved, business);
        onClose();
      } else if (afterAction === 'print') {
        await printInvoicePdf(saved, business);
        onClose();
      } else {
        onClose();
      }
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to save voucher.'));
    } finally {
      setSaving(false);
    }
  };

  const title = isExpenseMode
    ? seedVoucher
      ? 'Edit Expense'
      : 'Create Expense'
    : isSupplierPaymentMode
      ? 'Payment to Supplier'
      : isCustomerReceiptMode
        ? 'Receipt from Customer'
        : t.vouchers[type];
  const isMoneyForm = type === 'receipt' || type === 'payment' || type === 'contra';
  const partyLabel = isSupplierPaymentMode
      ? 'Paid To (Supplier)'
      : isCustomerReceiptMode
        ? 'Received From'
        : type === 'receipt'
          ? 'Received From'
          : 'Paid To';
  const totalLabel = currency === 'PKR' ? 'Total (Rs=)' : `Total (${currency}=)`;
  const paidByBank = accounts.find((a) => a.id === effectivePaymentAccountId)?.category === 'Bank Accounts';
  const accountOption = (a: Account, withCategory = false) => (
    <option key={a.id} value={a.id}>
      {a.name}
      {withCategory ? ` (${a.category})` : ''}
    </option>
  );
  const otherAccounts = (own: Account['category']) =>
    accounts
      .filter((a) => a.category !== 'Cash-in-hand' && a.category !== 'Bank Accounts' && a.category !== own)
      .map((a) => accountOption(a, true));

  const quickAdd = (nameLabel: string, withPhone: boolean) => (
    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 flex flex-wrap items-center gap-2">
      <input
        type="text"
        value={quickPartyName}
        onChange={(e) => setQuickPartyName(e.target.value)}
        placeholder={nameLabel}
        aria-label={nameLabel}
        className="flex-1 min-w-[140px] border border-slate-300 rounded px-2 py-1.5 text-sm bg-white"
      />
      {withPhone && (
        <input
          type="tel"
          value={quickPartyPhone}
          onChange={(e) => setQuickPartyPhone(e.target.value)}
          placeholder="Phone"
          aria-label="Phone"
          className="w-32 border border-slate-300 rounded px-2 py-1.5 text-sm bg-white"
        />
      )}
      <button
        type="button"
        onClick={() => void handleQuickAddParty()}
        className="px-3 py-1.5 bg-[#087C46] text-white text-sm font-semibold rounded cursor-pointer"
      >
        Add
      </button>
    </div>
  );

  const bottomButton =
    'px-3 py-2 border border-slate-300 rounded-full text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 flex items-center gap-1.5 disabled:opacity-60 cursor-pointer';

  return (
    <EntryScreen
      title={title}
      onClose={onClose}
      onSave={() => submitVoucher('close')}
      onDraft={isInvoiceForm ? () => submitVoucher('draft') : undefined}
      saving={saving}
      error={error}
      bottomBar={
        isInvoiceForm && (
          <>
            <button type="button" disabled={saving} onClick={() => submitVoucher('pdf')} className={bottomButton}>
              <FileDown className="w-3.5 h-3.5" /> {t.common.sharePdf}
            </button>
            <button type="button" disabled={saving} onClick={() => submitVoucher('print')} className={bottomButton}>
              <Printer className="w-3.5 h-3.5" /> {t.common.saveAndPrint}
            </button>
          </>
        )
      }
    >
      {/* Number, dates and warehouse */}
      <EntrySection first>
        <EntryRow label={isSalesSide ? 'Invoice No.' : 'Voucher No.'}>
          <input
            type="text"
            value={voucherNumber}
            onChange={(e) => setVoucherNumber(e.target.value)}
            aria-label="Voucher number"
            className={ENTRY_INPUT}
          />
        </EntryRow>
        <EntryRow label="Voucher Date">
          <EntryDate label="Voucher Date" value={date} onChange={setDate} />
        </EntryRow>
        {isInvoiceForm && (
          <EntryRow label="Due Date">
            <EntryDate
              label="Due Date"
              value={dueDate}
              onChange={(value) => {
                dueDateTouchedRef.current = true;
                setDueDate(value);
              }}
            />
          </EntryRow>
        )}
        {isSalesSide && (
          <EntryRow label="Purchase Order No.">
            <input
              type="text"
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              aria-label="Purchase Order No."
              className={ENTRY_INPUT}
            />
          </EntryRow>
        )}
        {isInvoiceForm && warehouses.length > 1 && (
          <EntryRow label="Warehouse">
            <select
              value={warehouseName || defaultWarehouseName(warehouses)}
              onChange={(e) => setWarehouseName(e.target.value)}
              aria-label="Warehouse"
              className={ENTRY_INPUT}
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.name}>
                  {w.name}
                </option>
              ))}
            </select>
          </EntryRow>
        )}
        {isReturnOrNote && (
          <>
            <EntryRow label={`Original ${isSalesSide ? 'Invoice' : 'Bill'}`}>
              <SearchSelect
                value={linkedVoucherId}
                onChange={(e) => handleSelectLinkedNoteInvoice(e.target.value)}
                aria-label="Original document"
                className={ENTRY_INPUT}
              >
                <option value="">-- Standalone {t.vouchers[type]} --</option>
                {eligibleInvoicesForNote.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    #{inv.voucherNumber} · {inv.partyName} ({formatCurrency(inv.grandTotal, currency)})
                  </option>
                ))}
              </SearchSelect>
            </EntryRow>
            <label className="flex items-center justify-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={returnStock}
                onChange={(e) => setReturnStock(e.target.checked)}
                className="accent-[#087C46] w-4 h-4"
              />
              {isSalesSide ? 'Return goods to stock (+Stock)' : 'Deduct returned goods from stock (-Stock)'}
            </label>
            {alreadyBack && alreadyBack.refunded > 0 && (
              <div role="status" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5 space-y-1">
                <p>Money was already refunded on this invoice and is not paid out again. The goods still come back.</p>
                <p>
                  <span>Already refunded:</span> <span className="font-bold font-mono-num">{formatCurrency(alreadyBack.refunded, currency)}</span>
                </p>
                <p>
                  <span>Can still be paid back:</span> <span className="font-bold font-mono-num">{formatCurrency(alreadyBack.left, currency)}</span>
                </p>
              </div>
            )}
          </>
        )}
      </EntrySection>

      {/* PURCHASE / RETURNS / NOTES */}
      {isInvoiceForm && (
        <>
          <EntrySection>
            <EntryRow label={isSalesSide ? 'Customer or Cash' : 'Supplier or Cash'}>
              <div className="flex flex-col items-start gap-1.5">
                <SearchSelect
                  value={partyAccountId}
                  onChange={(e) => setPartyAccountId(e.target.value)}
                  aria-label={isSalesSide ? 'Customer or Cash' : 'Supplier or Cash'}
                  className={ENTRY_INPUT}
                >
                  <option value="">{isSalesSide ? 'Cash Sale (Walk-in)' : 'Cash Purchase'}</option>
                  {(isSalesSide ? customerAccounts : supplierAccounts).map((a) => accountOption(a))}
                </SearchSelect>
                <button type="button" onClick={() => setQuickPartyOpen((v) => !v)} className={ENTRY_CHIP}>
                  + {isSalesSide ? 'Add Customer' : 'Add Supplier'}
                </button>
              </div>
            </EntryRow>
            {quickPartyOpen && quickAdd(isSalesSide ? 'Customer Name' : 'Supplier Name', true)}
            <EntryRow label={isSalesSide ? 'Sales Account' : 'Purchase Account'}>
              <SearchSelect
                value={effectivePrimaryAccountId}
                onChange={(e) => setPrimaryAccountId(e.target.value)}
                aria-label={isSalesSide ? 'Sales Account' : 'Purchase Account'}
                className={ENTRY_INPUT}
              >
                {primaryOptions.length === 0 && (
                  <option value="">{chartRepairing ? 'Setting up accounts…' : 'No eligible account found'}</option>
                )}
                {primaryOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.accountCode ? `${a.accountCode} · ` : ''}
                    {a.name}
                    {a.isActive === false ? ' (inactive)' : ''}
                  </option>
                ))}
              </SearchSelect>
              {isPurchaseSide && effectivePrimaryAccountId && effectivePrimaryAccountId === inventoryAccountId && (
                <p className="text-[11px] text-slate-500 mt-1">
                  Stock items: Dr Inventory now, Cost of Goods Sold is posted when sold.
                </p>
              )}
            </EntryRow>
            {missingSystemAccounts.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                <span>
                  This business is missing system ledger accounts ({missingSystemAccounts.join(', ')}).
                  {can('manageAccounts')
                    ? ' Repair them to post transactions — existing accounts and balances are not changed.'
                    : ' Ask the business owner or an account manager to open the app so they are created.'}
                </span>
                {can('manageAccounts') && (
                  <button
                    type="button"
                    disabled={chartRepairing}
                    onClick={() => void repairChartOfAccounts()}
                    className="px-2.5 py-1 bg-amber-600 text-white rounded font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    {chartRepairing ? 'Repairing…' : 'Repair Chart of Accounts'}
                  </button>
                )}
              </div>
            )}
          </EntrySection>

          {/* Items */}
          <EntrySection>
            {items.map((row, idx) =>
              row.productId || row.name.trim() ? (
                <div key={idx} className="flex items-stretch border border-slate-200 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setEditingRow(idx)}
                    aria-label={`Edit item ${idx + 1}`}
                    className="flex-1 min-w-0 px-3 py-2 flex items-center justify-between gap-3 text-start cursor-pointer hover:bg-slate-50"
                  >
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold text-slate-900 truncate" dir="auto">{row.name}</span>
                      <span className="block text-xs text-slate-500 font-mono-num">
                        {row.quantity} {row.unit} × {formatNumber(row.rate)}
                        {row.discountPercent > 0 ? ` · Disc ${row.discountPercent}%` : ''}
                        {row.taxRate > 0 ? ` · Tax ${row.taxRate}%` : ''}
                      </span>
                    </span>
                    <span className="text-[15px] font-bold font-mono-num text-slate-900 shrink-0">{formatNumber(row.lineTotal)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItemRow(idx)}
                    aria-label={`Remove item ${idx + 1}`}
                    className="w-11 shrink-0 border-s border-slate-200 flex items-center justify-center text-red-500 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ) : null
            )}
            <EntryAddCard label="Add Item/Service" onClick={addItemRow} />
            {editingRow !== null && items[editingRow] && (() => {
              const idx = editingRow;
              const row = items[idx];
              return (
                <div
                  className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center sm:p-4"
                  onKeyDown={(e) => {
                    // Enter finishes the line; it must not save the whole voucher.
                    if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') {
                      e.preventDefault();
                      closeItemRow();
                    }
                  }}
                >
                  <BackCloses close={closeItemRow} />
                  <div role="dialog" aria-label="Item / Service" className="bg-white w-full h-[100dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-lg sm:rounded-lg flex flex-col overflow-hidden shadow-2xl">
                    <PopupHeader title="Item / Service" onClose={closeItemRow} />
                    <div className="p-4 space-y-4 flex-1 min-h-0 overflow-y-auto">
                  <SearchSelect
                    value={row.productId}
                    onChange={(e) => handleSelectProduct(idx, e.target.value)}
                    aria-label={`Item ${idx + 1}`}
                    className={ENTRY_INPUT}
                  >
                    <option value="">-- Custom Service / Select Product --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({isService(p) ? 'Service' : `Stock: ${p.currentStock} ${p.unit}`})
                      </option>
                    ))}
                  </SearchSelect>
                {!row.productId && (
                  <input
                    type="text"
                    value={row.name}
                    onChange={(e) => updateItemRow(idx, { name: e.target.value })}
                    placeholder="Service or Item description"
                    className={ENTRY_INPUT}
                  />
                )}
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-[11px] text-slate-500">
                    Qty
                    <NumericInput
                      min={0}
                      value={row.quantity}
                      onChangeNumber={(val) => updateItemRow(idx, { quantity: val })}
                      className={`${ENTRY_INPUT} font-mono-num`}
                    />
                  </label>
                  <label className="text-[11px] text-slate-500">
                    Rate
                    <NumericInput
                      min={0}
                      value={row.rate}
                      onChangeNumber={(val) => updateItemRow(idx, { rate: val })}
                      placeholder="0.00"
                      className={`${ENTRY_INPUT} font-mono-num`}
                    />
                  </label>
                  <label className="text-[11px] text-slate-500">
                    Disc %
                    <NumericInput
                      min={0}
                      max={100}
                      value={row.discountPercent}
                      onChangeNumber={(val) => updateItemRow(idx, { discountPercent: val })}
                      className={`${ENTRY_INPUT} font-mono-num`}
                    />
                  </label>
                </div>
                <div className="flex items-end justify-between gap-3">
                  <label className="text-[11px] text-slate-500 min-w-0 flex-1">
                    Tax
                    <select
                      value={row.taxRateId}
                      onChange={(e) => handleSelectLineTax(idx, e.target.value)}
                      className={ENTRY_INPUT}
                    >
                      <option value="">No Tax (0%)</option>
                      {activeTaxes.map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {tr.name} ({tr.rate}%)
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="text-[15px] font-bold font-mono-num text-slate-900 pb-1">
                    {formatNumber(row.lineTotal)}
                  </span>
                </div>
                    </div>
                    <div className="p-3 border-t border-slate-200 flex justify-end">
                      <button type="button" onClick={closeItemRow} className="min-h-[40px] px-6 rounded-full bg-[#087C46] text-white text-sm font-bold cursor-pointer">
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </EntrySection>

          {/* Totals */}
          <EntrySection>
            <EntryRow label={t.common.subtotal}>
              <span className="text-[15px] font-mono-num">{formatNumber(invoiceTotals.subtotal)}</span>
            </EntryRow>
            <EntryRow label="Extra Discount">
              <NumericInput
                min={0}
                value={extraDiscount}
                onValueChange={(raw) => setExtraDiscount(raw)}
                placeholder="0.00"
                aria-label="Extra Discount"
                className={`${ENTRY_INPUT} font-mono-num`}
              />
            </EntryRow>
            <EntryRow label={t.common.otherCharges}>
              <NumericInput
                min={0}
                value={otherCharges}
                onValueChange={(raw) => setOtherCharges(raw)}
                placeholder="0.00"
                aria-label={t.common.otherCharges}
                className={`${ENTRY_INPUT} font-mono-num`}
              />
            </EntryRow>
            {Number(otherCharges) > 0 && (
              <EntryRow label="Charge Name">
                <input
                  type="text"
                  value={otherChargeLabel}
                  onChange={(e) => setOtherChargeLabel(e.target.value)}
                  placeholder="e.g. Freight"
                  aria-label="Other charge label"
                  className={ENTRY_INPUT}
                />
              </EntryRow>
            )}
            {invoiceTotals.discountAmount > 0 && (
              <EntryRow label={`Total ${t.common.discount}`}>
                <span className="text-[15px] font-mono-num text-red-600">
                  - {formatNumber(invoiceTotals.discountAmount)}
                </span>
              </EntryRow>
            )}
            {invoiceTotals.taxAmount > 0 && (
              <EntryRow label={t.common.tax}>
                <span className="text-[15px] font-mono-num">{formatNumber(invoiceTotals.taxAmount)}</span>
              </EntryRow>
            )}
            <EntryTotal label={totalLabel}>{formatNumber(invoiceTotals.grandTotal)}</EntryTotal>
          </EntrySection>

          <EntrySection>
            {type === 'purchase' && (
              <>
                <EntryRow label={t.common.paidAmount}>
                  {partyAccountId ? (
                    <NumericInput
                      min={0}
                      value={paidAmountInput}
                      onValueChange={(raw) => setPaidAmountInput(raw)}
                      placeholder="0.00"
                      aria-label={t.common.paidAmount}
                      className={`${ENTRY_INPUT} font-mono-num ${invoiceTotals.overpaidBy > 0 ? '!border-red-400' : ''}`}
                    />
                  ) : (
                    <span className="text-[15px] font-mono-num">
                      {formatNumber(invoiceTotals.grandTotal)} <span className="text-xs text-slate-500">(paid in full)</span>
                    </span>
                  )}
                </EntryRow>
                <EntryRow label="Payment Method">
                  <select
                    value={paymentMethod}
                    onChange={(e) => handlePaymentMethodChange(e.target.value as PaymentMethod)}
                    aria-label="Payment Method"
                    className={ENTRY_INPUT}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </EntryRow>
                <EntryRow label="Paid From">
                  <SearchSelect
                    value={effectivePaymentAccountId}
                    onChange={(e) => handlePaymentAccountChange(e.target.value)}
                    aria-label="Paid From"
                    className={ENTRY_INPUT}
                  >
                    {cashBankAccounts.length === 0 && <option value="">No cash/bank account</option>}
                    {cashBankAccounts.map((a) => accountOption(a))}
                  </SearchSelect>
                </EntryRow>
                {paymentMethod === 'Cheque' && (
                  <EntryRow label="Cheque No.">
                    <input
                      value={chequeNumber}
                      maxLength={60}
                      onChange={(e) => setChequeNumber(e.target.value)}
                      aria-label="Cheque No."
                      className={`${ENTRY_INPUT} font-mono-num`}
                    />
                  </EntryRow>
                )}
                {invoiceTotals.overpaidBy > 0 && (
                  <p className="text-xs text-red-600">
                    Paid amount exceeds the total by {formatCurrency(invoiceTotals.overpaidBy, currency)}. Overpayments are
                    not trimmed automatically — enter at most {formatCurrency(invoiceTotals.grandTotal, currency)} and record
                    the excess as an advance payment to the supplier.
                  </p>
                )}
                <EntryRow label={t.common.remainingAmount}>
                  <span className="text-[15px] font-semibold font-mono-num text-orange-700">
                    {formatNumber(invoiceTotals.remaining)}
                  </span>
                </EntryRow>
              </>
            )}
            <EntryRow label={t.common.narration}>
              <textarea
                rows={2}
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                aria-label={t.common.narration}
                placeholder="Notes or payment terms..."
                className={`${ENTRY_INPUT} resize-y`}
              />
            </EntryRow>
          </EntrySection>
        </>
      )}

      {/* EXPENSE / RECEIPT / PAYMENT / CONTRA */}
      {isMoneyForm && (
        <>
          <EntrySection>
            {type === 'contra' ? (
              <>
                <EntryRow label="From Account">
                  <SearchSelect
                    value={effectivePaymentAccountId}
                    onChange={(e) => handlePaymentAccountChange(e.target.value)}
                    aria-label="From Account"
                    className={ENTRY_INPUT}
                  >
                    {cashBankAccounts.map((a) => accountOption(a))}
                  </SearchSelect>
                </EntryRow>
                <EntryRow label="To Account">
                  <SearchSelect
                    value={effectivePrimaryAccountId}
                    onChange={(e) => setPrimaryAccountId(e.target.value)}
                    aria-label="To Account"
                    className={ENTRY_INPUT}
                  >
                    {cashBankAccounts.map((a) => accountOption(a))}
                  </SearchSelect>
                </EntryRow>
              </>
            ) : (
              <>
                {isExpenseMode ? (
                  <div className="space-y-2" data-testid="expense-lines">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {canAddExpenses ? (
                        <button
                          type="button"
                          onClick={() => setExpenseRows((rows) => [...rows, newRow()])}
                          disabled={expenseRows.length >= MAX_EXPENSE_ROWS}
                          className="flex items-center gap-1.5 text-[15px] font-semibold text-[#087C46] cursor-pointer disabled:opacity-50"
                        >
                          <span className="w-7 h-7 rounded-full bg-[#8BC34A] text-white flex items-center justify-center">
                            <Plus className="w-4 h-4" strokeWidth={2.5} />
                          </span>
                          Paid To
                        </button>
                      ) : (
                        <span className="text-[15px] font-semibold text-[#087C46]">Paid To</span>
                      )}
                      <button type="button" onClick={() => setQuickPartyOpen((v) => !v)} className={ENTRY_CHIP}>
                        + New Expense
                      </button>
                    </div>
                    {expenseRows.map((row, i) => {
                      const nth = i ? ` ${i + 1}` : '';
                      return (
                        <div key={row.key} data-testid="expense-line" className="flex items-center gap-2">
                          {expenseRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setExpenseRows((rows) => rows.filter((r) => r.key !== row.key))}
                              aria-label={`Remove line ${i + 1}`}
                              className="w-7 h-7 shrink-0 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-4 h-4" strokeWidth={3} />
                            </button>
                          )}
                          <SearchSelect
                            value={row.accountId}
                            onChange={(e) => updateExpenseRow(row.key, { accountId: e.target.value })}
                            aria-label={`Expense Account${nth}`}
                            className={`${ENTRY_INPUT} flex-1`}
                          >
                            <option value="">-- Select Expense Account --</option>
                            <optgroup label="Expense Accounts">{expenseAccounts.map((a) => accountOption(a))}</optgroup>
                            <optgroup label="Other Accounts">{otherAccounts('Expense Accounts')}</optgroup>
                          </SearchSelect>
                          <div className="w-28 sm:w-36 shrink-0">
                            <NumericInput
                              min={0}
                              value={row.amount}
                              onValueChange={(raw) => updateExpenseRow(row.key, { amount: raw })}
                              placeholder="0.00"
                              aria-label={`${t.common.amount}${nth}`}
                              className={`${ENTRY_INPUT} !text-end font-semibold font-mono-num`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                <EntryRow label={partyLabel}>
                  <div className="flex flex-col items-start gap-1.5">
                    <SearchSelect
                      value={partyAccountId}
                      onChange={(e) => setPartyAccountId(e.target.value)}
                      aria-label={partyLabel}
                      className={ENTRY_INPUT}
                    >
                      <option value="">
                        {isSupplierPaymentMode
                            ? '-- Select Supplier --'
                            : isCustomerReceiptMode
                              ? '-- Select Customer --'
                              : '-- Select Account --'}
                      </option>
                      {isSupplierPaymentMode ? (
                        <>
                          <optgroup label="Suppliers">{supplierAccounts.map((a) => accountOption(a))}</optgroup>
                          <optgroup label="Other Accounts">{otherAccounts('Suppliers')}</optgroup>
                        </>
                      ) : isCustomerReceiptMode ? (
                        <>
                          <optgroup label="Customers">{customerAccounts.map((a) => accountOption(a))}</optgroup>
                          <optgroup label="Other Accounts">{otherAccounts('Customers')}</optgroup>
                        </>
                      ) : (
                        accounts
                          .filter((a) => a.category !== 'Cash-in-hand' && a.category !== 'Bank Accounts')
                          .map((a) => accountOption(a, true))
                      )}
                    </SearchSelect>
                    {(isSupplierPaymentMode || isCustomerReceiptMode) && (
                      <button type="button" onClick={() => setQuickPartyOpen((v) => !v)} className={ENTRY_CHIP}>
                        + {isSupplierPaymentMode ? 'New Supplier' : 'New Customer'}
                      </button>
                    )}
                  </div>
                </EntryRow>
                )}
                {quickPartyOpen &&
                  quickAdd(
                    isExpenseMode
                      ? 'Expense account name (e.g. Office Rent)'
                      : isSupplierPaymentMode
                        ? 'Supplier name'
                        : 'Customer name',
                    !isExpenseMode
                  )}
                <EntryRow label={type === 'receipt' ? 'Deposit To' : 'Paid From'}>
                  <SearchSelect
                    value={effectivePaymentAccountId}
                    onChange={(e) => handlePaymentAccountChange(e.target.value)}
                    aria-label={type === 'receipt' ? 'Deposit To' : 'Paid From'}
                    className={ENTRY_INPUT}
                  >
                    {cashBankAccounts.map((a) => accountOption(a))}
                  </SearchSelect>
                </EntryRow>
              </>
            )}

            {(type === 'receipt' || type === 'payment') && paidByBank && (
              <>
                <EntryRow label="Cheque No.">
                  <input
                    value={chequeNumber}
                    maxLength={60}
                    onChange={(e) => setChequeNumber(e.target.value)}
                    placeholder="If paid by cheque"
                    aria-label="Cheque No."
                    className={`${ENTRY_INPUT} font-mono-num`}
                  />
                </EntryRow>
                <EntryRow label="Cheque Date">
                  <EntryDate label="Cheque Date" value={chequeDate || date} onChange={setChequeDate} />
                </EntryRow>
              </>
            )}

            {!isExpenseMode && (type === 'receipt' || type === 'payment') && unpaidLinkedVouchers.length > 0 && (
              <EntryRow label={`Against ${type === 'receipt' ? 'Invoice' : 'Bill'}`}>
                <SearchSelect
                  value={linkedVoucherId}
                  onChange={(e) => setLinkedVoucherId(e.target.value)}
                  aria-label={`Settle against unpaid ${type === 'receipt' ? 'invoice' : 'bill'}`}
                  className={ENTRY_INPUT}
                >
                  <option value="">-- On Account (No Specific Invoice) --</option>
                  {unpaidLinkedVouchers.map((uv) => (
                    <option key={uv.id} value={uv.id}>
                      #{uv.voucherNumber} ({formatDate(uv.date)}) — Due: {formatCurrency(uv.remainingAmount, currency)}
                    </option>
                  ))}
                </SearchSelect>
              </EntryRow>
            )}
          </EntrySection>

          <EntrySection>
            <EntryTotal label={totalLabel}>
              {isExpenseMode ? (
                <div data-testid="expense-total" className="text-end py-1">
                  {formatNumber(expenseTotal)}
                </div>
              ) : (
                <NumericInput
                  min={0}
                  value={receiptAmount}
                  onValueChange={(raw) => setReceiptAmount(raw)}
                  placeholder="0.00"
                  aria-label={t.common.amount}
                  className={`${ENTRY_INPUT} !text-[19px] font-bold font-mono-num`}
                />
              )}
            </EntryTotal>
            <EntryRow label={t.common.narration}>
              <textarea
                rows={2}
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                aria-label={t.common.narration}
                placeholder="Reference / Memo"
                className={`${ENTRY_INPUT} resize-y`}
              />
            </EntryRow>
          </EntrySection>
        </>
      )}

      {/* JOURNAL VOUCHER */}
      {type === 'journal' && (
        <>
          <EntrySection>
            {journalLines.map((jl, idx) => (
              <div key={idx} className="border border-slate-200 rounded-lg p-2.5 space-y-2">
                <div className="flex items-center gap-2">
                  <SearchSelect
                    value={jl.accountId}
                    onChange={(e) => {
                      const acc = accounts.find((a) => a.id === e.target.value);
                      if (!acc) return;
                      setJournalLines((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? { ...row, accountId: acc.id, accountName: acc.name, accountCategory: acc.category }
                            : row
                        )
                      );
                    }}
                    aria-label={`Account of line ${idx + 1}`}
                    className={ENTRY_INPUT}
                  >
                    {accounts.map((a) => accountOption(a, true))}
                  </SearchSelect>
                  {journalLines.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setJournalLines((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove line ${idx + 1}`}
                      className="p-2 text-red-500 hover:text-red-700 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-[11px] text-slate-500">
                    Debit
                    <NumericInput
                      min={0}
                      value={jl.debit}
                      onChangeNumber={(val) => {
                        setJournalLines((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, debit: val, credit: val > 0 ? 0 : row.credit } : row
                          )
                        );
                      }}
                      className={`${ENTRY_INPUT} font-mono-num`}
                    />
                  </label>
                  <label className="text-[11px] text-slate-500">
                    Credit
                    <NumericInput
                      min={0}
                      value={jl.credit}
                      onChangeNumber={(val) => {
                        setJournalLines((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, credit: val, debit: val > 0 ? 0 : row.debit } : row
                          )
                        );
                      }}
                      className={`${ENTRY_INPUT} font-mono-num`}
                    />
                  </label>
                </div>
              </div>
            ))}
            <EntryAddCard
              label="Add Line"
              onClick={() =>
                setJournalLines((prev) => [
                  ...prev,
                  {
                    accountId: accounts[0]?.id || '',
                    accountName: accounts[0]?.name || '',
                    accountCategory: accounts[0]?.category || 'Cash-in-hand',
                    debit: 0,
                    credit: 0,
                  },
                ])
              }
            />
          </EntrySection>
          <EntrySection>
            <EntryRow label="Total Debit">
              <span className="text-[15px] font-mono-num">{formatCurrency(journalTotals.dr, currency)}</span>
            </EntryRow>
            <EntryRow label="Total Credit">
              <span className="text-[15px] font-mono-num">{formatCurrency(journalTotals.cr, currency)}</span>
            </EntryRow>
            <EntryTotal label="Status">
              <span className={journalTotals.balanced ? 'text-[#087C46]' : 'text-red-600'}>
                {journalTotals.balanced ? 'Balanced' : 'Unbalanced'}
              </span>
            </EntryTotal>
            <EntryRow label={t.common.narration}>
              <input
                type="text"
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                aria-label={t.common.narration}
                className={ENTRY_INPUT}
              />
            </EntryRow>
          </EntrySection>
        </>
      )}
    </EntryScreen>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileDown, Plus, Printer, Trash2, Wallet, X } from 'lucide-react';
import { defaultWarehouseName, isService } from '../lib/accountingEngine';
import { useBook, useFormatDate } from '../context/BookContext';
import { addDaysToIsoDate, formatCurrency, formatNumber, parsePaymentTermsDays } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportInvoicePDF } from '../lib/exportUtils';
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

import { AddInvoiceScreen } from './AddInvoiceScreen';
import { NumericInput } from './NumericInput';

export const VoucherFormModal: React.FC = () => {
  const {
    activeBusinessId,
    business,
    accounts,
    accountsWithBalances,
    taxRates,
    products,
    vouchers,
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
      prefill={voucherPrefill}
      defaultNumber={nextVoucherNumber(type)}
      onClose={() => openVoucherModal(null)}
      onOpenReceipt={(savedVoucher) =>
        openVoucherModal('receipt', {
          partyId: savedVoucher.partyAccountId || undefined,
          linkedVoucher: savedVoucher,
        })
      }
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
  prefill: ReturnType<typeof useBook>['voucherPrefill'];
  defaultNumber: string;
  onClose: () => void;
  onOpenReceipt: (v: Voucher) => void;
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
  prefill,
  defaultNumber,
  onClose,
  onOpenReceipt,
  t,
}) => {
  const formatDate = useFormatDate();
  const currency = business?.currency || 'PKR';
  const activeTaxes = useMemo(() => taxRates.filter((tr) => tr.isActive), [taxRates]);

  const { missingSystemAccounts, repairChartOfAccounts, chartRepairing, can, warehouses, offerMessage } = useBook();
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
  const isExpenseMode = type === 'payment' && prefillMode === 'expense';
  const isSupplierPaymentMode = type === 'payment' && prefillMode === 'supplier_payment';
  const isCustomerReceiptMode = type === 'receipt' && prefillMode === 'customer_receipt';

  const [voucherNumber, setVoucherNumber] = useState(
    prefill?.editDraft ? prefill.editDraft.voucherNumber : defaultNumber
  );
  const [date, setDate] = useState(prefill?.editDraft ? prefill.editDraft.date : todayISO());
  const [dueDate, setDueDate] = useState(
    prefill?.editDraft ? prefill.editDraft.dueDate || prefill.editDraft.date : todayISO()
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
    if (type === 'contra') {
      return cashBankAccounts[1]?.id || cashBankAccounts[0]?.id || '';
    }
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
  const defaultPrimaryAccountId = isSalesSide
    ? findSystemAccount(accounts, 'SALES_MAIN')?.id || salesAccounts[0]?.id || ''
    : isPurchaseSide
      ? autoPurchaseAccountId
      : type === 'contra'
        ? cashBankAccounts[1]?.id || cashBankAccounts[0]?.id || ''
        : '';
  const effectivePrimaryAccountId = primaryAccountId || defaultPrimaryAccountId;
  const effectivePaymentAccountId =
    paymentAccountId || findSystemAccount(accounts, 'CASH_MAIN')?.id || cashBankAccounts[0]?.id || '';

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

  const [extraDiscount, setExtraDiscount] = useState(
    seedVoucher?.invoiceDiscountAmount ? String(seedVoucher.invoiceDiscountAmount) : ''
  );
  const [otherChargeLabel, setOtherChargeLabel] = useState(
    seedVoucher?.otherChargeLabel || 'Delivery / Other Charge'
  );
  const [otherCharges, setOtherCharges] = useState(
    seedVoucher?.otherCharges ? String(seedVoucher.otherCharges) : ''
  );
  const [paidAmountInput, setPaidAmountInput] = useState(
    prefill?.editDraft
      ? prefill.editDraft.paidAmount
        ? String(prefill.editDraft.paidAmount)
        : ''
      : prefill?.linkedVoucher
        ? String(prefill.linkedVoucher.remainingAmount)
        : ''
  );
  const [receiptAmount, setReceiptAmount] = useState(
    prefill?.editDraft
      ? String(prefill.editDraft.grandTotal || '')
      : prefill?.linkedVoucher
        ? String(prefill.linkedVoucher.remainingAmount)
        : ''
  );
  const [narration, setNarration] = useState(seedVoucher?.narration || '');
  const [chequeNumber, setChequeNumber] = useState(prefill?.editDraft?.chequeNumber || '');
  const [chequeDate, setChequeDate] = useState(prefill?.editDraft?.chequeDate || '');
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

  const invoiceTotals = useMemo(() => {
    const subtotal = round2(items.reduce((s, r) => s + r.quantity * r.rate, 0));
    const itemDisc = round2(items.reduce((s, r) => s + r.discountAmount, 0));
    const invDisc = round2(Math.max(0, Number(extraDiscount) || 0));
    const discountAmount = round2(itemDisc + invDisc);
    const taxAmount = round2(items.reduce((s, r) => s + r.taxAmount, 0));
    const other = round2(Math.max(0, Number(otherCharges) || 0));
    const grandTotal = round2(Math.max(0, subtotal - discountAmount + taxAmount + other));
    // The entered amount is never silently overwritten: an overpayment is reported, not trimmed.
    const enteredPaid = round2(Math.max(0, Number(paidAmountInput) || 0));
    const paid = partyAccountId ? enteredPaid : grandTotal;
    const overpaidBy = partyAccountId ? round2(Math.max(0, enteredPaid - grandTotal)) : 0;
    const remaining = round2(Math.max(0, grandTotal - paid));
    return { subtotal, discountAmount, taxAmount, other, grandTotal, paid, remaining, overpaidBy };
  }, [items, extraDiscount, otherCharges, paidAmountInput, partyAccountId]);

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
      const lv = vouchers.find((v) => v.id === linkedVoucherId);
      if (lv) {
        if (lv.partyAccountId) setPartyAccountId(lv.partyAccountId);
        if (type === 'receipt' || type === 'payment') {
          setReceiptAmount(String(lv.remainingAmount));
        }
      }
    }
  }, [linkedVoucherId, vouchers, type]);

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
    setPartyAccountId(acc.id);
    setQuickPartyName('');
    setQuickPartyPhone('');
    setQuickPartyOpen(false);
  };

  const submitVoucher = async (afterAction: 'close' | 'print' | 'pdf' | 'receipt' | 'draft') => {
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
      const linkedVoucher = vouchers.find((v) => v.id === linkedVoucherId) || null;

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

      const partyAccount = accounts.find((a) => a.id === partyAccountId) || null;
      if (partyAccountId && !partyAccount) {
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

      const saved = await postVoucher(uid, {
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
        items: validItems,
        manualLines: type === 'journal' ? journalLines : undefined,
        subtotal: finalSubtotal,
        discountAmount: finalDiscount,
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
        knownVouchers: vouchers,
        isDraft: saveAsDraft,
        existingDraftId: prefill?.editDraft?.id,
        warehouseName: isInvoiceForm ? warehouseName || defaultWarehouseName(warehouses) : undefined,
        returnStock: isReturnOrNote ? returnStock : true,
        // One key per opened form: a double-click or retry can never post the voucher twice.
        idempotencyKey: prefill?.editDraft?.id ? undefined : idempotencyKeyRef.current,
      });

      if (!saveAsDraft && afterAction !== 'receipt') offerMessage({ voucher: saved });

      if (afterAction === 'pdf') {
        exportInvoicePDF(saved, business);
        onClose();
      } else if (afterAction === 'print') {
        exportInvoicePDF(saved, business);
        window.print();
        onClose();
      } else if (afterAction === 'receipt') {
        onOpenReceipt(saved);
      } else {
        onClose();
      }
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to save voucher.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-md w-full max-w-3xl max-h-[94vh] flex flex-col overflow-hidden shadow-xl">
        {/* Green Book Keeper Form Header */}
        <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm font-bold">
              {isExpenseMode
                ? 'Create Expense'
                : isSupplierPaymentMode
                  ? 'Payment to Supplier'
                  : isCustomerReceiptMode
                    ? 'Receipt from Customer'
                    : t.vouchers[type]}
            </h3>
            <p className="text-[11px] text-emerald-100">
              {isExpenseMode
                ? 'Expense Payment · Double-entry automated posting'
                : 'Double-entry automated posting'}
            </p>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-white/10 rounded cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 text-sm flex-1">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-2.5 rounded">
              {error}
            </div>
          )}

          {/* Top Voucher Meta Fields */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {isSalesSide ? 'Invoice Number' : 'Voucher #'}
              </label>
              <input
                type="text"
                value={voucherNumber}
                onChange={(e) => setVoucherNumber(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {isSalesSide ? 'Voucher Date' : 'Date'}
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
              />
            </div>
            {isInvoiceForm && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => {
                    dueDateTouchedRef.current = true;
                    setDueDate(e.target.value);
                  }}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                />
              </div>
            )}
            {isSalesSide && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  PO Number
                </label>
                <input
                  type="text"
                  value={poNumber}
                  onChange={(e) => setPoNumber(e.target.value)}
                  placeholder="Optional"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                />
              </div>
            )}
          </div>

          {/* SALES / PURCHASE / RETURNS FORM */}
          {isInvoiceForm && (
            <>
              {isReturnOrNote && (
                <div className="bg-emerald-50/60 border border-emerald-200 rounded p-3 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <div>
                      <label className="block text-xs font-semibold text-[#087C46] mb-1">
                        Link Original {isSalesSide ? 'Sales Invoice' : 'Purchase Bill'} (Optional)
                      </label>
                      <select
                        value={linkedVoucherId}
                        onChange={(e) => handleSelectLinkedNoteInvoice(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                      >
                        <option value="">-- Standalone {t.vouchers[type]} --</option>
                        {eligibleInvoicesForNote.map((inv) => (
                          <option key={inv.id} value={inv.id}>
                            #{inv.voucherNumber} · {inv.partyName} ({formatCurrency(inv.grandTotal, currency)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer pb-1.5">
                      <input
                        type="checkbox"
                        checked={returnStock}
                        onChange={(e) => setReturnStock(e.target.checked)}
                        className="accent-[#087C46] w-4 h-4"
                      />
                      {isSalesSide
                        ? 'Return Goods to Inventory Stock (+Stock)'
                        : 'Deduct Returned Goods from Inventory (-Stock)'}
                    </label>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-600">
                      {isSalesSide ? 'Customer or Cash' : 'Supplier or Cash'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setQuickPartyOpen((v) => !v)}
                      className="text-[11px] font-semibold text-[#087C46] hover:underline cursor-pointer"
                    >
                      + Quick Add {isSalesSide ? 'Customer' : 'Supplier'}
                    </button>
                  </div>
                  <select
                    value={partyAccountId}
                    onChange={(e) => setPartyAccountId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                  >
                    <option value="">{isSalesSide ? 'Cash Sale (Walk-in)' : 'Cash Purchase'}</option>
                    {(isSalesSide ? customerAccounts : supplierAccounts).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {isSalesSide ? 'Sales Account' : 'Purchase / Inventory Account'}
                  </label>
                  <select
                    value={effectivePrimaryAccountId}
                    onChange={(e) => setPrimaryAccountId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                  >
                    {primaryOptions.length === 0 && (
                      <option value="">
                        {chartRepairing ? 'Setting up accounts…' : 'No eligible account found'}
                      </option>
                    )}
                    {primaryOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.accountCode ? `${a.accountCode} · ` : ''}
                        {a.name}
                        {a.isActive === false ? ' (inactive)' : ''}
                      </option>
                    ))}
                  </select>
                  {isPurchaseSide && effectivePrimaryAccountId && effectivePrimaryAccountId === inventoryAccountId && (
                    <p className="text-[10px] text-slate-500 mt-1">
                      Stock items: Dr Inventory now, Cost of Goods Sold is posted when sold.
                    </p>
                  )}
                </div>
              </div>

              {missingSystemAccounts.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded p-2.5 flex flex-wrap items-center justify-between gap-2">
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

              {warehouses.length > 1 && (
                <div className="sm:w-1/2">
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Warehouse</label>
                  <select
                    value={warehouseName || defaultWarehouseName(warehouses)}
                    onChange={(e) => setWarehouseName(e.target.value)}
                    aria-label="Warehouse"
                    className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.name}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {quickPartyOpen && (
                <div className="bg-emerald-50 border border-emerald-200 rounded p-3 flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[150px]">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      {isSalesSide ? 'Customer Name' : 'Supplier Name'}
                    </label>
                    <input
                      type="text"
                      value={quickPartyName}
                      onChange={(e) => setQuickPartyName(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                    />
                  </div>
                  <div className="w-36">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Phone
                    </label>
                    <input
                      type="text"
                      value={quickPartyPhone}
                      onChange={(e) => setQuickPartyPhone(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleQuickAddParty}
                    className="px-3 py-1.5 bg-[#087C46] text-white text-xs font-semibold rounded cursor-pointer"
                  >
                    Save Party
                  </button>
                </div>
              )}

              {/* Add Item / Service Table */}
              <div className="border border-slate-200 rounded overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">Items / Services</span>
                  <button
                    type="button"
                    onClick={() => setItems((prev) => [...prev, makeEmptyItem()])}
                    className="text-xs font-semibold text-[#087C46] flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Item/Service
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {items.map((row, idx) => (
                    <div key={idx} className="p-2.5 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <div className="sm:col-span-5">
                          <select
                            value={row.productId}
                            onChange={(e) => handleSelectProduct(idx, e.target.value)}
                            className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white mb-1"
                          >
                            <option value="">-- Custom Service / Select Product --</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({isService(p) ? 'Service' : `Stock: ${p.currentStock} ${p.unit}`})
                              </option>
                            ))}
                          </select>
                          {!row.productId && (
                            <input
                              type="text"
                              value={row.name}
                              onChange={(e) => updateItemRow(idx, { name: e.target.value })}
                              placeholder="Service or Item description"
                              className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                            />
                          )}
                        </div>
                        <div className="grid grid-cols-3 sm:col-span-4 gap-1.5">
                          <div>
                            <label className="block text-[10px] text-slate-500">Qty</label>
                            <NumericInput
                              min={0}
                              value={row.quantity}
                              onChangeNumber={(val) => updateItemRow(idx, { quantity: val })}
                              placeholder="0"
                              className="w-full border border-slate-300 rounded px-2 py-1 text-xs font-mono-num"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500">Rate</label>
                            <NumericInput
                              min={0}
                              value={row.rate}
                              onChangeNumber={(val) => updateItemRow(idx, { rate: val })}
                              placeholder="0.00"
                              className="w-full border border-slate-300 rounded px-2 py-1 text-xs font-mono-num"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500">Disc %</label>
                            <NumericInput
                              min={0}
                              max={100}
                              value={row.discountPercent}
                              onChangeNumber={(val) =>
                                updateItemRow(idx, { discountPercent: val })
                              }
                              placeholder="0"
                              className="w-full border border-slate-300 rounded px-2 py-1 text-xs font-mono-num"
                            />
                          </div>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] text-slate-500">Tax (Config)</label>
                          <select
                            value={row.taxRateId}
                            onChange={(e) => handleSelectLineTax(idx, e.target.value)}
                            className="w-full border border-slate-300 rounded px-1.5 py-1 text-xs bg-white"
                          >
                            <option value="">No Tax (0%)</option>
                            {activeTaxes.map((tr) => (
                              <option key={tr.id} value={tr.id}>
                                {tr.name} ({tr.rate}%)
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-1 flex items-center justify-between sm:justify-end gap-2">
                          <span className="text-xs font-bold font-mono-num text-slate-900">
                            {formatNumber(row.lineTotal)}
                          </span>
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-red-500 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totals, Other Charge, Paid & Remaining */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Extra Discount ({currency})
                      </label>
                      <NumericInput
                        min={0}
                        value={extraDiscount}
                        onValueChange={(raw) => setExtraDiscount(raw)}
                        placeholder="0.00"
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        {t.common.otherCharges}
                      </label>
                      <NumericInput
                        min={0}
                        value={otherCharges}
                        onValueChange={(raw) => setOtherCharges(raw)}
                        placeholder="0.00"
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                      />
                    </div>
                  </div>
                  {Number(otherCharges) > 0 && (
                    <input
                      type="text"
                      value={otherChargeLabel}
                      onChange={(e) => setOtherChargeLabel(e.target.value)}
                      placeholder="Other charge label (e.g. Freight)"
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                    />
                  )}
                  {(type === 'sales' || type === 'purchase') && (
                    <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2.5 rounded border border-slate-200">
                      {partyAccountId ? (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            {t.common.paidAmount}
                          </label>
                          <NumericInput
                            min={0}
                            value={paidAmountInput}
                            onValueChange={(raw) => setPaidAmountInput(raw)}
                            placeholder="0.00"
                            className={`w-full border rounded px-2 py-1 text-sm font-mono-num bg-white ${
                              invoiceTotals.overpaidBy > 0 ? 'border-red-400' : 'border-slate-300'
                            }`}
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            {type === 'purchase' ? 'Paid in full' : 'Received in full'}
                          </label>
                          <div className="px-2 py-1 text-sm font-mono-num text-slate-700">
                            {formatNumber(invoiceTotals.grandTotal)}
                          </div>
                        </div>
                      )}
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Method
                        </label>
                        <select
                          value={paymentMethod}
                          onChange={(e) => handlePaymentMethodChange(e.target.value as PaymentMethod)}
                          className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                        >
                          {PAYMENT_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Via Cash/Bank
                        </label>
                        <select
                          value={effectivePaymentAccountId}
                          onChange={(e) => handlePaymentAccountChange(e.target.value)}
                          className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                        >
                          {cashBankAccounts.length === 0 && <option value="">No cash/bank account</option>}
                          {cashBankAccounts.map((cb) => (
                            <option key={cb.id} value={cb.id}>
                              {cb.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      {paymentMethod === 'Cheque' && (
                        <label className="col-span-3 block text-xs font-semibold text-slate-700">
                          Cheque No.
                          <input
                            value={chequeNumber}
                            maxLength={60}
                            onChange={(e) => setChequeNumber(e.target.value)}
                            className="mt-1 block w-full border border-slate-300 rounded px-2 py-1 text-xs font-mono-num bg-white"
                          />
                        </label>
                      )}
                      {invoiceTotals.overpaidBy > 0 && (
                        <p className="col-span-3 text-[11px] text-red-600">
                          Paid amount exceeds the total by {formatCurrency(invoiceTotals.overpaidBy, currency)}. Overpayments
                          are not trimmed automatically — enter at most {formatCurrency(invoiceTotals.grandTotal, currency)} and
                          record the excess as an advance {type === 'purchase' ? 'payment to the supplier' : 'receipt from the customer'}.
                        </p>
                      )}
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      {t.common.narration}
                    </label>
                    <textarea
                      rows={2}
                      value={narration}
                      onChange={(e) => setNarration(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                      placeholder="Notes or payment terms..."
                    />
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded p-3 space-y-1.5 text-xs h-fit">
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t.common.subtotal}</span>
                    <span className="font-mono-num font-semibold">
                      {formatCurrency(invoiceTotals.subtotal, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t.common.discount}</span>
                    <span className="font-mono-num text-red-600">
                      - {formatCurrency(invoiceTotals.discountAmount, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t.common.tax}</span>
                    <span className="font-mono-num">
                      {formatCurrency(invoiceTotals.taxAmount, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t.common.otherCharges}</span>
                    <span className="font-mono-num">
                      {formatCurrency(invoiceTotals.other, currency)}
                    </span>
                  </div>
                  <div className="border-t border-slate-300 pt-2 flex justify-between text-sm font-bold text-slate-900">
                    <span>{t.common.grandTotal}</span>
                    <span className="font-mono-num text-[#087C46]">
                      {formatCurrency(invoiceTotals.grandTotal, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600 pt-1">
                    <span>{t.common.paidAmount}</span>
                    <span className="font-mono-num">{formatCurrency(invoiceTotals.paid, currency)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-orange-700">
                    <span>{t.common.remainingAmount}</span>
                    <span className="font-mono-num">
                      {formatCurrency(invoiceTotals.remaining, currency)}
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* RECEIPT / PAYMENT / CONTRA FORM */}
          {(type === 'receipt' || type === 'payment' || type === 'contra') && (
            <div className="space-y-3">
              {type === 'contra' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      From Account (Credit)
                    </label>
                    <select
                      value={effectivePaymentAccountId}
                      onChange={(e) => handlePaymentAccountChange(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                    >
                      {cashBankAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      To Account (Debit)
                    </label>
                    <select
                      value={effectivePrimaryAccountId}
                      onChange={(e) => setPrimaryAccountId(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                    >
                      {cashBankAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      {type === 'receipt' ? 'Deposit To (Cash / Bank)' : 'Paid From (Cash / Bank)'}
                    </label>
                    <select
                      value={effectivePaymentAccountId}
                      onChange={(e) => handlePaymentAccountChange(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                    >
                      {cashBankAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-600">
                        {isExpenseMode
                          ? 'Expense Account'
                          : isSupplierPaymentMode
                            ? 'Paid To (Supplier)'
                            : isCustomerReceiptMode
                              ? 'Received From (Customer)'
                              : type === 'receipt'
                                ? 'Received From (Customer / Income / Account)'
                                : 'Paid To (Supplier / Expense / Account)'}
                      </label>
                      {(isExpenseMode || isSupplierPaymentMode || isCustomerReceiptMode) && (
                        <button
                          type="button"
                          onClick={() => setQuickPartyOpen((v) => !v)}
                          className="text-[11px] font-semibold text-[#087C46] hover:underline cursor-pointer"
                        >
                          + {isExpenseMode ? 'New Expense' : isSupplierPaymentMode ? 'New Supplier' : 'New Customer'}
                        </button>
                      )}
                    </div>
                    <select
                      value={partyAccountId}
                      onChange={(e) => setPartyAccountId(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                    >
                      <option value="">
                        {isExpenseMode
                          ? '-- Select Expense Account --'
                          : isSupplierPaymentMode
                            ? '-- Select Supplier --'
                            : isCustomerReceiptMode
                              ? '-- Select Customer --'
                              : '-- Select Account --'}
                      </option>
                      {isExpenseMode ? (
                        <>
                          <optgroup label="Expense Accounts">
                            {expenseAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Other Accounts">
                            {accounts
                              .filter(
                                (a) =>
                                  a.category !== 'Cash-in-hand' &&
                                  a.category !== 'Bank Accounts' &&
                                  a.category !== 'Expense Accounts'
                              )
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name} ({a.category})
                                </option>
                              ))}
                          </optgroup>
                        </>
                      ) : isSupplierPaymentMode ? (
                        <>
                          <optgroup label="Suppliers">
                            {supplierAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Other Accounts">
                            {accounts
                              .filter(
                                (a) =>
                                  a.category !== 'Cash-in-hand' &&
                                  a.category !== 'Bank Accounts' &&
                                  a.category !== 'Suppliers'
                              )
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name} ({a.category})
                                </option>
                              ))}
                          </optgroup>
                        </>
                      ) : isCustomerReceiptMode ? (
                        <>
                          <optgroup label="Customers">
                            {customerAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Other Accounts">
                            {accounts
                              .filter(
                                (a) =>
                                  a.category !== 'Cash-in-hand' &&
                                  a.category !== 'Bank Accounts' &&
                                  a.category !== 'Customers'
                              )
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name} ({a.category})
                                </option>
                              ))}
                          </optgroup>
                        </>
                      ) : (
                        accounts
                          .filter(
                            (a) => a.category !== 'Cash-in-hand' && a.category !== 'Bank Accounts'
                          )
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} ({a.category})
                            </option>
                          ))
                      )}
                    </select>
                    {quickPartyOpen && (isExpenseMode || isSupplierPaymentMode || isCustomerReceiptMode) && (
                      <div className="mt-2 p-2.5 bg-emerald-50/70 border border-emerald-200 rounded space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={quickPartyName}
                            onChange={(e) => setQuickPartyName(e.target.value)}
                            placeholder={
                              isExpenseMode
                                ? 'Expense account name (e.g. Office Rent)'
                                : isSupplierPaymentMode
                                  ? 'Supplier name'
                                  : 'Customer name'
                            }
                            className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => void handleQuickAddParty()}
                            className="px-2.5 py-1 bg-[#087C46] text-white rounded text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {(type === 'receipt' || type === 'payment') &&
                accounts.find((a) => a.id === effectivePaymentAccountId)?.category === 'Bank Accounts' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-xs font-semibold text-slate-600">
                      Cheque No. (if by cheque)
                      <input
                        value={chequeNumber}
                        maxLength={60}
                        onChange={(e) => setChequeNumber(e.target.value)}
                        className="mt-1 block w-full border border-slate-300 rounded px-3 py-2 text-sm font-mono-num"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-600">
                      Cheque Date
                      <input
                        type="date"
                        value={chequeDate || date}
                        onChange={(e) => setChequeDate(e.target.value)}
                        className="mt-1 block w-full border border-slate-300 rounded px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                )}

              {!isExpenseMode && (type === 'receipt' || type === 'payment') && unpaidLinkedVouchers.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Settle Against Unpaid {type === 'receipt' ? 'Invoice' : 'Bill'} (Optional)
                  </label>
                  <select
                    value={linkedVoucherId}
                    onChange={(e) => setLinkedVoucherId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                  >
                    <option value="">-- On Account (No Specific Invoice) --</option>
                    {unpaidLinkedVouchers.map((uv) => (
                      <option key={uv.id} value={uv.id}>
                        #{uv.voucherNumber} ({formatDate(uv.date)}) — Due: {formatCurrency(uv.remainingAmount, currency)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.common.amount} ({currency}) *
                  </label>
                  <NumericInput
                    min={0}
                    value={receiptAmount}
                    onValueChange={(raw) => setReceiptAmount(raw)}
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm font-mono-num"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.common.narration}
                  </label>
                  <input
                    type="text"
                    value={narration}
                    onChange={(e) => setNarration(e.target.value)}
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                    placeholder="Reference / Memo"
                  />
                </div>
              </div>
            </div>
          )}

          {/* JOURNAL VOUCHER FORM */}
          {type === 'journal' && (
            <div className="space-y-3">
              <div className="border border-slate-200 rounded overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">Double-Entry Journal Lines</span>
                  <button
                    type="button"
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
                    className="text-xs font-semibold text-[#087C46] flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Line
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {journalLines.map((jl, idx) => (
                    <div key={idx} className="p-2.5 grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-5">
                        <select
                          value={jl.accountId}
                          onChange={(e) => {
                            const acc = accounts.find((a) => a.id === e.target.value);
                            if (!acc) return;
                            setJournalLines((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      accountId: acc.id,
                                      accountName: acc.name,
                                      accountCategory: acc.category,
                                    }
                                  : row
                              )
                            );
                          }}
                          className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                        >
                          {accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} ({a.category})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-3">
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
                          placeholder="Debit"
                          className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs font-mono-num"
                        />
                      </div>
                      <div className="col-span-3">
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
                          placeholder="Credit"
                          className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs font-mono-num"
                        />
                      </div>
                      <div className="col-span-1 text-right">
                        {journalLines.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setJournalLines((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-red-500 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="bg-slate-50 border-t border-slate-200 px-3 py-2 flex items-center justify-between text-xs font-bold">
                  <span>
                    Total Dr: <span className="font-mono-num">{formatCurrency(journalTotals.dr, currency)}</span>
                  </span>
                  <span>
                    Total Cr: <span className="font-mono-num">{formatCurrency(journalTotals.cr, currency)}</span>
                  </span>
                  <span className={journalTotals.balanced ? 'text-[#087C46]' : 'text-red-600'}>
                    {journalTotals.balanced ? 'Balanced' : 'Unbalanced'}
                  </span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.common.narration}
                </label>
                <input
                  type="text"
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer Action Buttons */}
        <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 border border-slate-300 rounded text-xs font-semibold text-slate-700 bg-white cursor-pointer"
          >
            {t.common.cancel}
          </button>

          {isInvoiceForm && (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => submitVoucher('draft')}
                className="px-3 py-2 border border-amber-300 rounded text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 cursor-pointer"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => submitVoucher('pdf')}
                className="px-3 py-2 border border-slate-300 rounded text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" /> {t.common.sharePdf}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => submitVoucher('print')}
                className="px-3 py-2 border border-slate-300 rounded text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> {t.common.saveAndPrint}
              </button>
              {type === 'sales' && partyAccountId && invoiceTotals.remaining > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => submitVoucher('receipt')}
                  className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5" /> {t.common.receivePayment}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={() => submitVoucher('close')}
            className="px-4 py-2 bg-[#087C46] hover:bg-[#066237] text-white rounded text-xs font-semibold disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : t.common.save}
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBook, useFormatDate } from '../context/BookContext';
import {
  AlertTriangle,
  Banknote,
  Check,
  ChevronDown,
  CreditCard,
  Eye,
  FileDown,
  History,
  Landmark,
  PackagePlus,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { addDaysToIsoDate, defaultWarehouseName, formatCurrency, formatNumber, parsePaymentTermsDays, isService } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportInvoicePDF } from '../lib/exportUtils';
import { postVoucher, saveProduct } from '../services/firestoreService';
import {
  Account,
  AccountWithBalance,
  BusinessProfile,
  CommercialDocument,
  InvoiceTemplateConfig,
  OtherChargeItem,
  PaymentMethod,
  PaymentRecord,
  Product,
  TaxBreakdownItem,
  TaxRate,
  Voucher,
  VoucherLineItem,
  generateSafeId,
  round2,
  todayISO,
} from '../types/accounting';
import { isActiveAccount, isEligibleSalesAccount } from '../lib/chartOfAccounts';
import { AddCustomerSheet } from './AddCustomerSheet';
import { NumericInput } from './NumericInput';
import { InvoicePreviewModal } from './InvoicePreviewModal';

interface AddInvoiceScreenProps {
  uid: string;
  business: BusinessProfile | null;
  accounts: Account[];
  accountsWithBalances: AccountWithBalance[];
  taxRates: TaxRate[];
  products: Product[];
  vouchers: Voucher[];
  payments: PaymentRecord[];
  invoiceTemplates?: InvoiceTemplateConfig[];
  prefillPartyId?: string;
  /** Opens the item popup with this item chosen. */
  prefillProductId?: string;
  editDraft?: Voucher;
  duplicateFrom?: Voucher;
  convertedFromDoc?: CommercialDocument;
  defaultNumber: string;
  onClose: () => void;
  onOpenReceipt: (savedVoucher: Voucher) => void;
}

function formatDisplayDate(iso: string): string {
  if (!iso || !iso.includes('-')) return iso;
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

const COMMON_UNITS = ['Pcs', 'Kg', 'Gm', 'Ltr', 'Box', 'Pack', 'Dozen', 'Meter', 'Ft', 'Hr', 'Day', 'Job', 'Service'];

interface DraftStorageShape {
  voucherNumber?: string;
  date?: string;
  dueDate?: string;
  poNumber?: string;
  partySelectionMode?: 'unselected' | 'cash' | 'customer';
  partyAccountId?: string;
  primaryAccountId?: string;
  paymentAccountId?: string;
  paymentMethod?: PaymentMethod;
  paymentReference?: string;
  items?: VoucherLineItem[];
  applyDiscount?: boolean;
  discountType?: 'percent' | 'fixed';
  discountPercentInput?: string;
  discountFixedInput?: string;
  taxEnabled?: boolean;
  taxScope?: 'item' | 'invoice';
  taxMode?: 'exclusive' | 'inclusive';
  selectedTaxIds?: string[];
  customTaxRateInput?: string;
  taxManuallyConfigured?: boolean;
  otherChargesList?: OtherChargeItem[];
  paidAmountInput?: string;
  narration?: string;
  attachmentName?: string;
}

export const AddInvoiceScreen: React.FC<AddInvoiceScreenProps> = ({
  uid,
  business,
  accounts,
  accountsWithBalances,
  taxRates,
  products,
  vouchers,
  payments,
  invoiceTemplates = [],
  prefillPartyId,
  prefillProductId,
  editDraft,
  duplicateFrom,
  convertedFromDoc,
  defaultNumber,
  onClose,
  onOpenReceipt,
}) => {
  const formatDate = useFormatDate();
  const currency = business?.currency || 'PKR';
  const activeTaxes = useMemo(() => taxRates.filter((tr) => tr.isActive), [taxRates]);
  const seedDoc = editDraft || duplicateFrom || convertedFromDoc;
  const draftStorageKey = uid && !seedDoc ? `hisabpro_sales_draft_${uid}` : '';

  const savedDraft = useMemo<DraftStorageShape | null>(() => {
    if (!draftStorageKey || typeof window === 'undefined') return null;
    try {
      const raw = sessionStorage.getItem(draftStorageKey);
      return raw ? (JSON.parse(raw) as DraftStorageShape) : null;
    } catch {
      return null;
    }
  }, [draftStorageKey]);

  const customerAccounts = useMemo(
    () => accountsWithBalances.filter((a) => isActiveAccount(a) && a.category === 'Customers'),
    [accountsWithBalances]
  );
  const salesAccounts = useMemo(
    () => accounts.filter(isEligibleSalesAccount),
    [accounts]
  );
  const cashBankAccounts = useMemo(
    () => accounts.filter((a) => isActiveAccount(a) && (a.category === 'Cash-in-hand' || a.category === 'Bank Accounts')),
    [accounts]
  );

  // Invoice Meta
  const [voucherNumber, setVoucherNumber] = useState(
    editDraft ? editDraft.voucherNumber : savedDraft?.voucherNumber || defaultNumber
  );
  const [date, setDate] = useState(
    editDraft ? editDraft.date : savedDraft?.date || todayISO()
  );
  const [dueDate, setDueDate] = useState(
    editDraft ? editDraft.dueDate || editDraft.date : savedDraft?.dueDate || todayISO()
  );
  const [poNumber, setPoNumber] = useState(
    seedDoc?.poNumber || savedDraft?.poNumber || ''
  );

  // Customer / Cash Selection ('unselected' initially unless prefilled, seeded, or drafted)
  const [partySelectionMode, setPartySelectionMode] = useState<'unselected' | 'cash' | 'customer'>(() => {
    if (prefillPartyId) return 'customer';
    if (seedDoc) return seedDoc.partyAccountId ? 'customer' : 'cash';
    return savedDraft?.partySelectionMode || 'unselected';
  });
  const [partyAccountId, setPartyAccountId] = useState<string>(
    prefillPartyId || seedDoc?.partyAccountId || savedDraft?.partyAccountId || ''
  );
  const [primaryAccountId, setPrimaryAccountId] = useState<string>(
    () =>
      (editDraft || duplicateFrom)?.primaryAccountId ||
      savedDraft?.primaryAccountId ||
      accounts.find((a) => a.systemCode === 'SALES_MAIN')?.id ||
      salesAccounts[0]?.id ||
      ''
  );
  const [paymentAccountId, setPaymentAccountId] = useState<string>(
    () =>
      (editDraft || duplicateFrom)?.paymentAccountId ||
      savedDraft?.paymentAccountId ||
      accounts.find((a) => a.systemCode === 'CASH_MAIN')?.id ||
      cashBankAccounts[0]?.id ||
      ''
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    (editDraft || duplicateFrom)?.paymentMethod || savedDraft?.paymentMethod || 'Cash'
  );
  const [paymentReference, setPaymentReference] = useState(
    (editDraft || duplicateFrom)?.paymentReference || savedDraft?.paymentReference || ''
  );

  // Items
  const [items, setItems] = useState<VoucherLineItem[]>(
    seedDoc?.items || savedDraft?.items || []
  );

  // Invoice-wise Discount State
  const [applyDiscount, setApplyDiscount] = useState(
    seedDoc
      ? Number(seedDoc.invoiceDiscountAmount || 0) > 0 ||
          (Number(seedDoc.discountAmount || 0) > 0 && Number(seedDoc.itemDiscountTotal || 0) === 0)
      : savedDraft?.applyDiscount ?? false
  );
  const [discountType, setDiscountType] = useState<'percent' | 'fixed'>(
    seedDoc?.discountType || savedDraft?.discountType || 'percent'
  );
  const [discountPercentInput, setDiscountPercentInput] = useState(
    seedDoc
      ? String(seedDoc.discountPercent || 0)
      : savedDraft?.discountPercentInput || '0'
  );
  const [discountFixedInput, setDiscountFixedInput] = useState(
    seedDoc
      ? String(seedDoc.invoiceDiscountAmount || seedDoc.discountAmount || 0)
      : savedDraft?.discountFixedInput || '0'
  );

  // Sales Tax State
  const [taxEnabled, setTaxEnabled] = useState(
    seedDoc ? Boolean(seedDoc.taxEnabled || (seedDoc.taxAmount || 0) > 0) : savedDraft?.taxEnabled ?? false
  );
  const [taxScope, setTaxScope] = useState<'item' | 'invoice'>(
    seedDoc?.taxScope || savedDraft?.taxScope || 'item'
  );
  const [taxMode, setTaxMode] = useState<'exclusive' | 'inclusive'>(
    seedDoc?.taxMode || savedDraft?.taxMode || 'exclusive'
  );
  const [selectedTaxIds, setSelectedTaxIds] = useState<string[]>(savedDraft?.selectedTaxIds || []);
  const [customTaxRateInput, setCustomTaxRateInput] = useState(
    seedDoc ? String(seedDoc.taxRatePercent || 0) : savedDraft?.customTaxRateInput || '0'
  );
  const [taxManuallyConfigured, setTaxManuallyConfigured] = useState(
    seedDoc ? true : savedDraft?.taxManuallyConfigured ?? false
  );

  // Other Charges State
  const [otherChargesList, setOtherChargesList] = useState<OtherChargeItem[]>(
    seedDoc?.otherChargesList || savedDraft?.otherChargesList || []
  );

  // Paid Amount (for credit customer invoices)
  const [paidAmountInput, setPaidAmountInput] = useState(
    editDraft ? String(editDraft.paidAmount || 0) : savedDraft?.paidAmountInput || '0'
  );

  // Narration, Attachment, Template & Terms
  const [narration, setNarration] = useState(seedDoc?.narration || savedDraft?.narration || '');
  const { warehouses, offerMessage } = useBook();
  const [warehouseName, setWarehouseName] = useState(seedDoc?.warehouseName || '');
  const [attachmentName, setAttachmentName] = useState(savedDraft?.attachmentName || '');
  const [templateId, setTemplateId] = useState(
    seedDoc?.templateId || business?.defaultTemplateId || ''
  );
  const [termsAndConditions, setTermsAndConditions] = useState(
    seedDoc?.termsAndConditions || business?.defaultTerms || ''
  );
  const [showTemplateStrip, setShowTemplateStrip] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sub-modals / panels
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [addCustomerSheetOpen, setAddCustomerSheetOpen] = useState(false);
  const [addCustomerInitialMode, setAddCustomerInitialMode] = useState<'choose' | 'manual' | 'contacts'>('choose');
  const [justCreatedCustomer, setJustCreatedCustomer] = useState<AccountWithBalance | null>(null);

  const [customerHistoryModalOpen, setCustomerHistoryModalOpen] = useState(false);
  const [salesAccountModalOpen, setSalesAccountModalOpen] = useState(false);

  // Item / Service Modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItemIdx, setEditingItemIdx] = useState<number | null>(null);
  const [itemKind, setItemKind] = useState<'product' | 'service'>('product');
  const [productSearch, setProductSearch] = useState('');
  const [showAllProductsInModal, setShowAllProductsInModal] = useState(false);
  const [draftProductId, setDraftProductId] = useState('');
  const [draftItemName, setDraftItemName] = useState('');
  const [draftItemUnit, setDraftItemUnit] = useState('Pcs');
  const [draftItemQty, setDraftItemQty] = useState('1');
  const [draftItemRate, setDraftItemRate] = useState('');
  const [draftItemDiscType, setDraftItemDiscType] = useState<'percent' | 'fixed'>('percent');
  const [draftItemDiscPct, setDraftItemDiscPct] = useState('');
  const [draftItemDiscFixed, setDraftItemDiscFixed] = useState('');
  const [draftItemTaxId, setDraftItemTaxId] = useState('');
  const [draftItemTaxRate, setDraftItemTaxRate] = useState('');

  // Inline Quick Add Product inside Item Modal
  const [quickAddProductOpen, setQuickAddProductOpen] = useState(false);
  const [newProdName, setNewProdName] = useState('');
  const [newProdUnit, setNewProdUnit] = useState('Pcs');
  const [newProdSaleRate, setNewProdSaleRate] = useState('');
  const [newProdPurchaseRate, setNewProdPurchaseRate] = useState('');
  const [newProdStock, setNewProdStock] = useState('');
  const [newProdTaxId, setNewProdTaxId] = useState('');
  const [creatingProduct, setCreatingProduct] = useState(false);

  // Discount & Tax Modal + Quick Menu + Preview Modal
  const [discountTaxModalOpen, setDiscountTaxModalOpen] = useState(false);
  const [discountTaxFocusTab, setDiscountTaxFocusTab] = useState<'all' | 'charges'>('all');
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [previewVoucher, setPreviewVoucher] = useState<Voucher | null>(null);
  const [closeAfterPreview, setCloseAfterPreview] = useState(false);

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  // Lock background page scroll while full-screen/overlay invoice form is open
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Persist draft in sessionStorage so navigating between sections/tabs never loses data
  useEffect(() => {
    if (!draftStorageKey || typeof window === 'undefined') return;
    try {
      const payload: DraftStorageShape = {
        voucherNumber,
        date,
        dueDate,
        poNumber,
        partySelectionMode,
        partyAccountId,
        primaryAccountId,
        paymentAccountId,
        paymentMethod,
        paymentReference,
        items,
        applyDiscount,
        discountType,
        discountPercentInput,
        discountFixedInput,
        taxEnabled,
        taxScope,
        taxMode,
        selectedTaxIds,
        customTaxRateInput,
        taxManuallyConfigured,
        otherChargesList,
        paidAmountInput,
        narration,
        attachmentName,
      };
      sessionStorage.setItem(draftStorageKey, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [
    draftStorageKey,
    voucherNumber,
    date,
    dueDate,
    poNumber,
    partySelectionMode,
    partyAccountId,
    primaryAccountId,
    paymentAccountId,
    paymentMethod,
    paymentReference,
    items,
    applyDiscount,
    discountType,
    discountPercentInput,
    discountFixedInput,
    taxEnabled,
    taxScope,
    taxMode,
    selectedTaxIds,
    customTaxRateInput,
    taxManuallyConfigured,
    otherChargesList,
    paidAmountInput,
    narration,
    attachmentName,
  ]);

  const clearDraftStorage = () => {
    if (!draftStorageKey || typeof window === 'undefined') return;
    sessionStorage.removeItem(draftStorageKey);
  };

  const resetInvoiceForm = () => {
    clearDraftStorage();
    setVoucherNumber(defaultNumber);
    setDate(todayISO());
    setDueDate(todayISO());
    dueDateTouchedRef.current = false;
    setPoNumber('');
    setPartySelectionMode('unselected');
    setPartyAccountId('');
    setPaymentMethod('Cash');
    setPaymentReference('');
    setItems([]);
    setApplyDiscount(false);
    setDiscountType('percent');
    setDiscountPercentInput('');
    setDiscountFixedInput('');
    setTaxEnabled(false);
    setTaxScope('item');
    setTaxMode('exclusive');
    setSelectedTaxIds([]);
    setCustomTaxRateInput('');
    setTaxManuallyConfigured(false);
    setOtherChargesList([]);
    setPaidAmountInput('');
    setNarration('');
    setAttachmentName('');
    setError(null);
  };

  const selectedCustomer = useMemo(() => {
    const found = customerAccounts.find((c) => c.id === partyAccountId);
    if (found) return found;
    if (justCreatedCustomer && justCreatedCustomer.id === partyAccountId) {
      return justCreatedCustomer;
    }
    return null;
  }, [customerAccounts, partyAccountId, justCreatedCustomer]);

  const selectedSalesAccount = useMemo(
    () => salesAccounts.find((s) => s.id === primaryAccountId) || salesAccounts[0] || null,
    [salesAccounts, primaryAccountId]
  );

  const selectedPaymentAccount = useMemo(
    () => cashBankAccounts.find((a) => a.id === paymentAccountId) || cashBankAccounts[0] || null,
    [cashBankAccounts, paymentAccountId]
  );

  // Due date follows the customer's payment terms (e.g. "Net 30") until the user picks one.
  const dueDateTouchedRef = useRef<boolean>(Boolean(editDraft));
  useEffect(() => {
    if (dueDateTouchedRef.current || partySelectionMode !== 'customer') return;
    const days = parsePaymentTermsDays(selectedCustomer?.paymentTerms);
    if (days === null || !date) return;
    setDueDate(addDaysToIsoDate(date, days));
  }, [date, partySelectionMode, selectedCustomer?.paymentTerms]);

  // One idempotency key per opened invoice form — a double-click/retry can never post twice.
  const idempotencyKeyRef = useRef<string>(generateSafeId('idem'));

  const handlePaymentAccountChange = (id: string) => {
    setPaymentAccountId(id);
    const acc = cashBankAccounts.find((a) => a.id === id);
    // Keep the payment method label consistent with the ledger account actually debited.
    if (acc?.category === 'Bank Accounts' && paymentMethod === 'Cash') setPaymentMethod('Bank Transfer');
    if (acc?.category === 'Cash-in-hand' && paymentMethod !== 'Cash') setPaymentMethod('Cash');
  };

  // Stock shortage warnings for items
  const stockWarnings = useMemo(() => {
    const warnings = new Map<string, { available: number; requested: number; name: string; unit: string }>();
    const qtyByProd = new Map<string, number>();
    for (const it of items) {
      if (!it.productId) continue;
      qtyByProd.set(it.productId, round2((qtyByProd.get(it.productId) || 0) + (Number(it.quantity) || 0)));
    }
    for (const [prodId, reqQty] of qtyByProd.entries()) {
      const prod = products.find((p) => p.id === prodId);
      if (prod && !isService(prod) && reqQty > prod.currentStock) {
        warnings.set(prodId, {
          available: prod.currentStock,
          requested: reqQty,
          name: prod.name,
          unit: prod.unit,
        });
      }
    }
    return warnings;
  }, [items, products]);

  // Customer recent payment history, open invoices, and previous sales transactions
  const customerHistory = useMemo(() => {
    if (!selectedCustomer) return { customerPayments: [], openInvoices: [], allCustomerInvoices: [] };
    const customerPayments = payments.filter((p) => p.partyAccountId === selectedCustomer.id);
    const allCustomerInvoices = vouchers.filter(
      (v) => v.partyAccountId === selectedCustomer.id && v.status !== 'cancelled'
    );
    const openInvoices = allCustomerInvoices.filter(
      (v) => v.voucherType === 'sales' && v.remainingAmount > 0.001
    );
    return { customerPayments, openInvoices, allCustomerInvoices };
  }, [selectedCustomer, payments, vouchers]);

  // Advanced Live Calculations (single source of truth, zero duplicate tax)
  const calc = useMemo(() => {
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
          lineTotal: taxMode === 'inclusive' ? entry.net : round2(entry.net + (invoiceDiscountAmount === 0 ? itemTax : 0)),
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
  }, [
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
  ]);

  // Synchronize invoice discount % and fixed amount inputs
  const handleDiscountPercentChange = (val: string) => {
    setDiscountPercentInput(val);
    const pct = Math.min(100, Math.max(0, Number(val) || 0));
    const amt = round2((calc.netAfterItemDiscounts * pct) / 100);
    setDiscountFixedInput(amt > 0 ? String(amt) : '');
    if (pct > 0 && !applyDiscount) setApplyDiscount(true);
  };

  const handleDiscountFixedChange = (val: string) => {
    setDiscountFixedInput(val);
    const amt = Math.min(
      calc.netAfterItemDiscounts || Number.MAX_SAFE_INTEGER,
      Math.max(0, Number(val) || 0)
    );
    const pct =
      calc.netAfterItemDiscounts > 0 ? round2((amt / calc.netAfterItemDiscounts) * 100) : 0;
    setDiscountPercentInput(pct > 0 ? String(pct) : '');
    if (amt > 0 && !applyDiscount) setApplyDiscount(true);
  };

  const handleTogglePresetTax = (tax: TaxRate) => {
    setTaxManuallyConfigured(true);
    setTaxScope('invoice');
    setSelectedTaxIds((prev) => {
      const exists = prev.includes(tax.id);
      const next = exists ? prev.filter((id) => id !== tax.id) : [...prev, tax.id];
      const totalRate = round2(
        Math.min(
          100,
          activeTaxes
            .filter((t) => next.includes(t.id))
            .reduce((sum, t) => sum + (Number(t.rate) || 0), 0)
        )
      );
      setCustomTaxRateInput(String(totalRate));
      setTaxEnabled(totalRate > 0);
      return next;
    });
  };

  const handlePaymentMethodSelect = (method: PaymentMethod) => {
    setPaymentMethod(method);
    if (
      method === 'Bank' ||
      method === 'Bank Transfer' ||
      method === 'Card' ||
      method === 'Cheque' ||
      method === 'Online Payment'
    ) {
      const current = cashBankAccounts.find((a) => a.id === paymentAccountId);
      const bankAcc =
        (current?.category === 'Bank Accounts' ? current : null) ||
        cashBankAccounts.find((a) => a.systemCode === 'BANK_MAIN') ||
        cashBankAccounts.find((a) => a.category === 'Bank Accounts');
      if (bankAcc) setPaymentAccountId(bankAcc.id);
    } else if (method === 'Cash') {
      const cashAcc =
        cashBankAccounts.find((a) => a.systemCode === 'CASH_MAIN') ||
        cashBankAccounts.find((a) => a.category === 'Cash-in-hand');
      if (cashAcc) setPaymentAccountId(cashAcc.id);
    }
  };

  // Filtered customers
  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customerAccounts;
    return customerAccounts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.businessName || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.whatsappNumber || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.ntn || '').toLowerCase().includes(q)
    );
  }, [customerAccounts, customerSearch]);

  const openAddCustomerSheet = (mode: 'choose' | 'manual' | 'contacts' = 'choose') => {
    setAddCustomerInitialMode(mode);
    setAddCustomerSheetOpen(true);
  };

  // Filtered products
  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
    );
  }, [products, productSearch]);

  const openAddItemModal = () => {
    setEditingItemIdx(null);
    setItemKind('product');
    setProductSearch('');
    setShowAllProductsInModal(false);
    setQuickAddProductOpen(false);
    setDraftProductId('');
    setDraftItemName('');
    setDraftItemUnit('Pcs');
    setDraftItemQty('1');
    setDraftItemRate('');
    setDraftItemDiscType('percent');
    setDraftItemDiscPct('');
    setDraftItemDiscFixed('');
    setDraftItemTaxId('');
    setDraftItemTaxRate('');
    setItemModalOpen(true);
  };

  const openEditItemModal = (idx: number) => {
    const it = items[idx];
    if (!it) return;
    setEditingItemIdx(idx);
    setItemKind(it.itemType === 'service' || !it.productId ? 'service' : 'product');
    setProductSearch('');
    setShowAllProductsInModal(false);
    setQuickAddProductOpen(false);
    setDraftProductId(it.productId);
    setDraftItemName(it.name);
    setDraftItemUnit(it.unit || 'Pcs');
    setDraftItemQty(String(it.quantity));
    setDraftItemRate(String(it.rate));
    setDraftItemDiscType(it.discountType || 'percent');
    setDraftItemDiscPct(String(it.discountPercent || 0));
    setDraftItemDiscFixed(String(it.discountAmount || 0));
    setDraftItemTaxId(it.taxRateId || '');
    setDraftItemTaxRate(String(it.taxRate || 0));
    setItemModalOpen(true);
  };

  const handleSelectProductInModal = (prod: Product) => {
    const taxObj = activeTaxes.find((tr) => tr.id === prod.taxRateId);
    setDraftProductId(prod.id);
    setDraftItemName(prod.name);
    setDraftItemUnit(prod.unit || 'Pcs');
    setDraftItemRate(String(prod.saleRate));
    setDraftItemTaxId(taxObj?.id || '');
    setDraftItemTaxRate(String(taxObj?.rate || 0));
  };

  // Opened from an item's screen: go straight to its quantity and rate.
  const prefilled = useRef(false);
  useEffect(() => {
    const product = products.find((p) => p.id === prefillProductId);
    if (!product || prefilled.current) return;
    prefilled.current = true;
    openAddItemModal();
    handleSelectProductInModal(product);
  }, [prefillProductId, products]);

  const handleCreateProductFromInvoice = async () => {
    if (!uid || !newProdName.trim() || creatingProduct) return;
    setCreatingProduct(true);
    try {
      const created = await saveProduct(uid, {
        name: newProdName.trim(),
        unit: newProdUnit.trim() || 'Pcs',
        saleRate: round2(Math.max(0, Number(newProdSaleRate) || 0)),
        purchaseRate: round2(Math.max(0, Number(newProdPurchaseRate) || 0)),
        openingStock: round2(Math.max(0, Number(newProdStock) || 0)),
        currentStock: round2(Math.max(0, Number(newProdStock) || 0)),
        minStock: 0,
        taxRateId: newProdTaxId,
      });
      handleSelectProductInModal(created);
      setNewProdName('');
      setNewProdUnit('Pcs');
      setNewProdSaleRate('');
      setNewProdPurchaseRate('');
      setNewProdStock('');
      setNewProdTaxId('');
      setQuickAddProductOpen(false);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Unable to create product right now. Please try again.'));
    } finally {
      setCreatingProduct(false);
    }
  };

  const draftSelectedProduct = useMemo(
    () => products.find((p) => p.id === draftProductId) || null,
    [products, draftProductId]
  );

  const draftItemPreview = useMemo(() => {
    const qty = Math.max(0, Number(draftItemQty) || 0);
    const rate = Math.max(0, Number(draftItemRate) || 0);
    const gross = round2(qty * rate);
    let discPct = 0;
    let discAmt = 0;
    if (draftItemDiscType === 'percent') {
      discPct = round2(Math.min(100, Math.max(0, Number(draftItemDiscPct) || 0)));
      discAmt = round2((gross * discPct) / 100);
    } else {
      discAmt = round2(Math.min(gross, Math.max(0, Number(draftItemDiscFixed) || 0)));
      discPct = gross > 0 ? round2((discAmt / gross) * 100) : 0;
    }
    const netAmount = round2(Math.max(0, gross - discAmt));
    const itemTaxRate = Math.min(100, Math.max(0, Number(draftItemTaxRate) || 0));
    const itemTaxAmt =
      taxMode === 'inclusive' && itemTaxRate > 0
        ? round2(netAmount - round2(netAmount / (1 + itemTaxRate / 100)))
        : round2((netAmount * itemTaxRate) / 100);
    const insufficientStock = Boolean(
      draftSelectedProduct && !isService(draftSelectedProduct) && qty > draftSelectedProduct.currentStock
    );
    return {
      qty,
      rate,
      gross,
      discPct,
      discAmt,
      netAmount,
      itemTaxRate,
      itemTaxAmt,
      insufficientStock,
    };
  }, [
    draftItemQty,
    draftItemRate,
    draftItemDiscType,
    draftItemDiscPct,
    draftItemDiscFixed,
    draftItemTaxRate,
    taxMode,
    draftSelectedProduct,
  ]);

  const handleSaveDraftItem = (addAnother: boolean) => {
    if (!draftItemName.trim() || draftItemPreview.qty <= 0) return;
    const taxObj = activeTaxes.find((tr) => tr.id === draftItemTaxId);
    const newItem: VoucherLineItem = {
      productId: itemKind === 'product' ? draftProductId : '',
      name: draftItemName.trim(),
      itemType: itemKind,
      unit: draftItemUnit.trim() || 'Pcs',
      quantity: draftItemPreview.qty,
      rate: draftItemPreview.rate,
      discountType: draftItemDiscType,
      discountPercent: draftItemPreview.discPct,
      discountAmount: draftItemPreview.discAmt,
      taxRateId: taxObj?.id || '',
      taxName:
        taxObj?.name ||
        (draftItemPreview.itemTaxRate > 0 ? `GST ${draftItemPreview.itemTaxRate}%` : 'No Tax'),
      taxRate: draftItemPreview.itemTaxRate,
      taxableAmount: draftItemPreview.netAmount,
      taxAmount: draftItemPreview.itemTaxAmt,
      lineTotal: draftItemPreview.netAmount,
    };

    if (editingItemIdx !== null) {
      setItems((prev) => prev.map((it, i) => (i === editingItemIdx ? newItem : it)));
    } else {
      setItems((prev) => [...prev, newItem]);
    }

    // Auto-enable item-wise tax breakdown when an item carries a tax rate and user hasn't manually turned tax off
    if (!taxManuallyConfigured && draftItemPreview.itemTaxRate > 0) {
      setTaxEnabled(true);
      setTaxScope('item');
    }

    if (addAnother) {
      setEditingItemIdx(null);
      setDraftProductId('');
      setDraftItemName('');
      setDraftItemQty('1');
      setDraftItemRate('');
      setDraftItemDiscType('percent');
      setDraftItemDiscPct('');
      setDraftItemDiscFixed('');
      setDraftItemTaxId('');
      setDraftItemTaxRate('');
    } else {
      setItemModalOpen(false);
    }
  };

  const addChargeRow = (category: OtherChargeItem['category']) => {
    const defaultLabels: Record<OtherChargeItem['category'], string> = {
      additional: 'Additional Charge',
      delivery: 'Delivery Charges',
      service: 'Service Charges',
      custom: 'Custom Charge',
    };
    setOtherChargesList((prev) => [
      ...prev,
      { label: defaultLabels[category], category, amount: 0 },
    ]);
  };

  const handleAttachmentPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setAttachmentName(file.name.slice(0, 160));
    }
    e.target.value = '';
  };

  const validateBeforeSubmit = (): string | null => {
    const trimmedNo = voucherNumber.trim();
    if (!trimmedNo) return 'Invoice No. is required.';
    if (!date) return 'Voucher Date is required.';
    if (partySelectionMode === 'unselected') {
      return 'Please select a Customer or Cash Sale.';
    }
    if (partySelectionMode === 'customer' && !selectedCustomer) {
      return 'Selected customer account not found.';
    }
    const dupLocal = vouchers.some(
      (v) =>
        (!editDraft || v.id !== editDraft.id) &&
        v.status !== 'cancelled' &&
        v.voucherType === 'sales' &&
        (v.voucherNumber || '').trim().toLowerCase() === trimmedNo.toLowerCase()
    );
    if (dupLocal) {
      return `Invoice No. "${trimmedNo}" already exists. Please use a unique invoice number.`;
    }
    if (items.length === 0) return 'Please add at least one Item or Service.';
    for (const it of items) {
      if (!it.name.trim()) return 'Each line item must have a name.';
      if (it.quantity <= 0) return `Quantity for "${it.name}" must be greater than zero.`;
      if (it.rate < 0) return `Price for "${it.name}" cannot be negative.`;
      if (it.taxRate < 0 || it.taxRate > 100) return `Tax rate for "${it.name}" must be between 0% and 100%.`;
    }
    if (calc.effectiveTaxRate < 0 || calc.effectiveTaxRate > 100) {
      return 'Tax rate must be between 0% and 100%.';
    }
    if (calc.grandTotal <= 0) return 'Grand Total must be greater than zero.';
    if (calc.paidAmount < 0 || calc.paidAmount > calc.grandTotal + 0.001) {
      return calc.paidAmount < 0
        ? 'Amount received cannot be negative.'
        : `Amount received (${formatNumber(calc.paidAmount)}) is more than the Grand Total (${formatNumber(calc.grandTotal)}). Enter at most ${formatNumber(calc.grandTotal)} and record the extra ${formatNumber(round2(calc.paidAmount - calc.grandTotal))} as an advance receipt from the customer.`;
    }
    return null;
  };

  const buildDraftPreviewVoucher = (): Voucher => {
    const validCharges = otherChargesList.filter((c) => Number(c.amount) > 0);
    return {
      id: editDraft?.id || 'preview_draft',
      userId: uid,
      voucherType: 'sales',
      voucherNumber: voucherNumber.trim() || defaultNumber,
      date,
      dueDate: dueDate || date,
      poNumber: poNumber.trim(),
      partyAccountId: partySelectionMode === 'customer' ? selectedCustomer?.id || '' : '',
      partyName:
        partySelectionMode === 'customer' && selectedCustomer
          ? selectedCustomer.name
          : 'Cash Sale',
      primaryAccountId: selectedSalesAccount?.id || '',
      primaryAccountName: selectedSalesAccount?.name || 'Sales',
      paymentAccountId: selectedPaymentAccount?.id || '',
      items: calc.computedItems,
      subtotal: calc.grossSubtotal,
      itemDiscountTotal: calc.itemDiscountTotal,
      invoiceDiscountAmount: calc.invoiceDiscountAmount,
      discountAmount: calc.totalDiscount,
      discountType,
      discountPercent: calc.invoiceDiscountPercent,
      taxAmount: calc.taxAmount,
      taxEnabled,
      taxScope,
      taxMode,
      taxRatePercent: calc.effectiveTaxRate,
      taxableAmount: calc.taxableAmount,
      taxBreakdown: calc.taxBreakdown,
      otherCharges: calc.otherCharges,
      otherChargeLabel: validCharges.map((c) => c.label).join(', ').slice(0, 80),
      otherChargesList: validCharges,
      attachmentName,
      paymentMethod,
      paymentAccountName: selectedPaymentAccount?.name || 'Cash-in-Hand',
      paymentReference: paymentReference.trim(),
      customerPhone: selectedCustomer?.phone || '',
      customerAddress: selectedCustomer?.address || '',
      customerNtn: selectedCustomer?.ntn || '',
      signatureName: business?.ownerName || '',
      grandTotal: calc.grandTotal,
      paidAmount: calc.paidAmount,
      remainingAmount: calc.balanceDue,
      status: calc.balanceDue <= 0.001 ? 'paid' : calc.paidAmount > 0 ? 'partial' : 'unpaid',
      templateId,
      termsAndConditions,
      narration: narration.trim(),
    };
  };

  const handleSaveInvoice = async (
    afterAction: 'close' | 'pdf' | 'print' | 'receipt' | 'preview' | 'draft'
  ) => {
    if (savingRef.current) return;
    if (!uid) {
      setError('Please sign in again to save this invoice.');
      return;
    }
    if (!business) {
      setError('Your business profile is still loading. Please wait a moment and try again.');
      return;
    }
    setError(null);

    const validationErr = validateBeforeSubmit();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    const saveAsDraft = afterAction === 'draft';
    savingRef.current = true;
    setSaving(true);
    try {
      const partyAccount =
        partySelectionMode === 'customer'
          ? accounts.find((a) => a.id === partyAccountId) ||
            (justCreatedCustomer?.id === partyAccountId ? justCreatedCustomer : null)
          : null;
      const primaryAccount = selectedSalesAccount;
      const paymentAccount = selectedPaymentAccount;

      const validCharges = otherChargesList.filter((c) => Number(c.amount) > 0);
      const otherChargeSummaryLabel =
        validCharges.length > 0
          ? validCharges.map((c) => c.label).join(', ').slice(0, 80)
          : '';

      const saved = await postVoucher(uid, {
        voucherType: 'sales',
        voucherNumber: voucherNumber.trim(),
        date,
        dueDate: dueDate || date,
        poNumber: poNumber.trim(),
        partyAccount,
        primaryAccount,
        paymentAccount,
        convertedFromId: convertedFromDoc?.id,
        convertedFromType: convertedFromDoc?.docType,
        items: calc.computedItems,
        subtotal: calc.grossSubtotal,
        itemDiscountTotal: calc.itemDiscountTotal,
        invoiceDiscountAmount: calc.invoiceDiscountAmount,
        discountAmount: calc.totalDiscount,
        discountType,
        discountPercent: calc.invoiceDiscountPercent,
        taxAmount: calc.taxAmount,
        taxEnabled,
        taxScope,
        taxMode,
        taxRatePercent: calc.effectiveTaxRate,
        taxableAmount: calc.taxableAmount,
        taxBreakdown: calc.taxBreakdown,
        otherCharges: calc.otherCharges,
        otherChargeLabel: otherChargeSummaryLabel,
        otherChargesList: validCharges,
        attachmentName,
        paymentMethod,
        paymentAccountName: paymentAccount?.name || 'Cash-in-Hand',
        paymentReference: paymentReference.trim(),
        customerPhone: partyAccount?.phone || '',
        customerAddress: partyAccount?.address || '',
        customerNtn: partyAccount?.ntn || '',
        signatureName: business.ownerName || '',
        grandTotal: calc.grandTotal,
        paidAmount: calc.paidAmount,
        narration: narration.trim(),
        accounts,
        products,
        business,
        knownVouchers: vouchers,
        isDraft: saveAsDraft,
        existingDraftId: editDraft?.id,
        warehouseName: warehouseName || defaultWarehouseName(warehouses),
        templateId,
        termsAndConditions,
        idempotencyKey: editDraft?.id ? undefined : idempotencyKeyRef.current,
      });

      clearDraftStorage();
      // The preview and the receipt screens have their own sharing.
      if (!saveAsDraft && afterAction !== 'preview' && afterAction !== 'receipt') offerMessage({ voucher: saved });
      const chosenTpl = invoiceTemplates.find((t) => t.id === templateId) || null;

      if (afterAction === 'pdf') {
        exportInvoicePDF(saved, business, [], chosenTpl);
        onClose();
      } else if (afterAction === 'print') {
        exportInvoicePDF(saved, business, [], chosenTpl);
        window.print();
        onClose();
      } else if (afterAction === 'receipt') {
        onOpenReceipt(saved);
      } else if (afterAction === 'preview') {
        setCloseAfterPreview(true);
        setPreviewVoucher(saved);
      } else {
        onClose();
      }
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Unable to save this invoice right now. Please try again.'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const customerDisplayText =
    partySelectionMode === 'customer' && selectedCustomer
      ? selectedCustomer.name
      : partySelectionMode === 'cash'
        ? 'Cash Sale'
        : 'Select';

  const hasActiveDiscountOrTax =
    calc.totalDiscount > 0 ||
    (taxEnabled && calc.taxAmount > 0) ||
    calc.otherCharges > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center sm:p-4 overflow-hidden">
      <div className="bg-white w-full h-[100dvh] sm:h-[92dvh] sm:max-h-[860px] sm:max-w-xl sm:rounded-xl flex flex-col overflow-hidden shadow-2xl">
        {/* 1. TOP HEADER - Book Keeper Add Invoice */}
        <header className="bg-[#00A86B] px-3 sm:px-4 py-2.5 flex items-center justify-between shrink-0 gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="w-10 h-10 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition cursor-pointer shrink-0"
          >
            <X className="w-6 h-6" strokeWidth={2.5} />
          </button>

          <h2 className="text-base sm:text-lg font-bold text-white tracking-tight truncate flex-1 text-left min-w-0">
            {editDraft ? 'Edit Draft Invoice' : 'Create Invoice'}
          </h2>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveInvoice('draft')}
              className="px-2.5 sm:px-3 py-1.5 rounded-full bg-white/20 text-white font-semibold text-xs hover:bg-white/30 transition disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Draft
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveInvoice('close')}
              className="px-3.5 sm:px-5 py-1.5 rounded-full bg-white text-[#087C46] uppercase font-bold text-sm sm:text-[15px] hover:brightness-95 transition disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </header>

        {/* Scrollable Invoice Form Body (single primary scroll container) */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain bg-white">
          {error && (
            <div className="mx-3 sm:mx-4 mt-3 bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2.5 rounded-lg flex items-start justify-between gap-2 leading-relaxed">
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="text-red-500 hover:text-red-700 shrink-0 p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 2. INVOICE INFORMATION */}
          <section className="px-3 sm:px-4 py-4 space-y-3 bg-white">
            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <label className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">
                Invoice No.
              </label>
              <input
                type="text"
                value={voucherNumber}
                onChange={(e) => setVoucherNumber(e.target.value)}
                className="text-left text-[14px] sm:text-[15px] text-black bg-transparent outline-none border-b border-transparent focus:border-[#087C46] py-0.5 w-full min-w-0"
              />
            </div>

            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <label className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">
                Voucher Date
              </label>
              <div className="relative flex items-center min-w-0">
                <span className="text-[14px] sm:text-[15px] text-black pointer-events-none truncate">
                  {formatDisplayDate(date)}
                </span>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) setDate(e.target.value);
                  }}
                  aria-label="Voucher Date"
                  className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <label className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">
                Due Date
              </label>
              <div className="relative flex items-center min-w-0">
                <span className="text-[14px] sm:text-[15px] text-black pointer-events-none truncate">
                  {formatDisplayDate(dueDate)}
                </span>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => {
                    if (e.target.value) {
                      dueDateTouchedRef.current = true;
                      setDueDate(e.target.value);
                    }
                  }}
                  aria-label="Due Date"
                  className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <label className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">
                Purchase Order No.
              </label>
              <input
                type="text"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                placeholder=""
                className="text-left text-[14px] sm:text-[15px] text-black bg-transparent outline-none border-b border-transparent focus:border-[#087C46] py-0.5 w-full min-w-0"
              />
            </div>

            {warehouses.length > 1 && (
              <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
                <label className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">Warehouse</label>
                <select
                  value={warehouseName || defaultWarehouseName(warehouses)}
                  onChange={(e) => setWarehouseName(e.target.value)}
                  aria-label="Warehouse"
                  className="w-full min-w-0 border border-slate-300 rounded px-2 py-1 text-sm bg-white text-black"
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.name}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </section>

          {/* Separator */}
          <div className="h-3.5 bg-[#F0F2F5] w-full" />

          {/* 3. CUSTOMER SECTION */}
          <section className="px-3 sm:px-4 py-4 space-y-3 bg-white">
            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <span className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">
                Customer or Cash
              </span>
              <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setCustomerSearch('');
                    setCustomerModalOpen(true);
                  }}
                  className={`text-left text-[14px] sm:text-[15px] truncate cursor-pointer flex-1 min-w-[60px] ${
                    partySelectionMode === 'unselected' ? 'text-[#9CA3AF]' : 'text-black font-normal'
                  }`}
                >
                  {customerDisplayText}
                </button>
                <button
                  type="button"
                  onClick={() => openAddCustomerSheet('choose')}
                  className="px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-[#087C46] text-[11px] font-bold flex items-center gap-1 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserPlus className="w-3 h-3 shrink-0" />
                  <span>Add Customer</span>
                </button>
              </div>
            </div>

            {partySelectionMode === 'customer' && selectedCustomer && (
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-3 py-2 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#17251D] truncate">
                      {selectedCustomer.name}
                      {selectedCustomer.businessName ? ` · ${selectedCustomer.businessName}` : ''}
                    </div>
                    <div className="text-slate-600 text-[11px] mt-0.5 truncate">
                      {[selectedCustomer.phone, selectedCustomer.email].filter(Boolean).join(' · ') ||
                        'No phone saved'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomerHistoryModalOpen(true)}
                    className="text-[11px] font-semibold text-[#087C46] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <History className="w-3 h-3" />
                    History ({customerHistory.allCustomerInvoices.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                  <span>
                    <span className="text-slate-600">Outstanding: </span>
                    <span className="font-bold font-mono-num text-[#087C46]">
                      {currency} {formatNumber(selectedCustomer.displayBalance)}{' '}
                      {selectedCustomer.balanceSide}
                    </span>
                  </span>
                  {Number(selectedCustomer.creditLimit || 0) > 0 && (
                    <span>
                      <span className="text-slate-600">Credit Limit: </span>
                      <span className="font-bold font-mono-num text-slate-800">
                        {currency} {formatNumber(Number(selectedCustomer.creditLimit))}
                      </span>
                    </span>
                  )}
                  {selectedCustomer.paymentTerms && (
                    <span className="text-slate-500">· {selectedCustomer.paymentTerms}</span>
                  )}
                </div>

                {selectedCustomer.address && (
                  <div className="text-[11px] text-slate-500 truncate">
                    {[selectedCustomer.address, selectedCustomer.city, selectedCustomer.country]
                      .filter(Boolean)
                      .join(', ')}
                  </div>
                )}

                {Number(selectedCustomer.creditLimit || 0) > 0 &&
                  (selectedCustomer.balanceSide === 'Dr' ? selectedCustomer.displayBalance : 0) +
                    calc.balanceDue >
                    Number(selectedCustomer.creditLimit) && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-[11px] px-2 py-1 rounded flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>
                        Projected balance exceeds customer credit limit ({currency}{' '}
                        {formatNumber(Number(selectedCustomer.creditLimit))}).
                      </span>
                    </div>
                  )}
              </div>
            )}

            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <span className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">
                Sales
              </span>
              <button
                type="button"
                onClick={() => setSalesAccountModalOpen(true)}
                className="text-left text-[14px] sm:text-[15px] text-black truncate w-full min-w-0 cursor-pointer"
              >
                {selectedSalesAccount?.name || 'Sales'}
              </button>
            </div>
          </section>

          {/* Separator */}
          <div className="h-3.5 bg-[#F0F2F5] w-full" />

          {/* 4. ITEM / SERVICE SECTION */}
          <section className="bg-white">
            {items.length > 0 && (
              <div className="divide-y divide-slate-100 border-b border-slate-100">
                {calc.computedItems.map((it, idx) => {
                  const stockWarn = it.productId ? stockWarnings.get(it.productId) : undefined;
                  return (
                    <div
                      key={`${it.name}_${idx}`}
                      className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50"
                    >
                      <button
                        type="button"
                        onClick={() => openEditItemModal(idx)}
                        className="flex-1 text-left cursor-pointer min-w-0"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] font-medium text-black truncate">
                            {it.name}
                          </span>
                          {stockWarn && (
                            <span
                              title={`Available stock: ${stockWarn.available} ${stockWarn.unit}`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold shrink-0"
                            >
                              <AlertTriangle className="w-2.5 h-2.5" /> Low Stock ({stockWarn.available})
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {it.quantity} {it.unit} × {formatNumber(it.rate)}
                          {it.discountAmount > 0 ? ` · Disc -${formatNumber(it.discountAmount)}` : ''}
                          {taxEnabled && taxScope === 'item' && it.taxRate > 0
                            ? ` · ${it.taxName} (${it.taxRate}%)`
                            : ''}
                        </div>
                      </button>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-[14px] font-semibold text-black font-mono-num">
                          {formatNumber(round2(it.quantity * it.rate - it.discountAmount))}
                        </span>
                        <button
                          type="button"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label="Remove item"
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {stockWarnings.size > 0 && (
              <div className="mx-4 mt-2.5 bg-amber-50 border border-amber-200 text-amber-800 text-[11px] px-3 py-1.5 rounded flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                <span>
                  Insufficient stock warning for {stockWarnings.size} item(s). Saving will record negative stock unless adjusted.
                </span>
              </div>
            )}

            <div className="px-3 sm:px-4 py-3">
              <button
                type="button"
                onClick={openAddItemModal}
                className="w-full py-4 border-2 border-dashed border-slate-300 rounded flex items-center gap-2 px-4 text-slate-600 text-[15px] font-medium hover:border-[#8BC34A] transition cursor-pointer"
              >
                <Plus className="w-5 h-5 text-[#8BC34A]" strokeWidth={2.5} />
                Add Item/Service
              </button>
            </div>
          </section>

          {/* Separator */}
          <div className="h-3.5 bg-[#F0F2F5] w-full" />

          {/* 5. TOTAL CALCULATION SECTION */}
          <section className="px-3 sm:px-4 py-4 space-y-2.5 bg-white">
            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <span className="text-right text-[14px] sm:text-[15px] font-medium text-[#087C46] min-w-0">
                Sub Total
              </span>
              <span className="text-left text-[14px] sm:text-[15px] text-black font-mono-num min-w-0 truncate">
                {formatNumber(calc.grossSubtotal)}
              </span>
            </div>

            {calc.totalDiscount > 0 && (
              <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
                <span className="text-right text-[13px] sm:text-[14px] font-medium text-[#087C46] min-w-0">
                  Total Discount
                  {calc.itemDiscountTotal > 0 && calc.invoiceDiscountAmount > 0
                    ? ' (Item+Inv)'
                    : applyDiscount && discountType === 'percent' && calc.invoiceDiscountPercent > 0
                      ? ` (${calc.invoiceDiscountPercent}%)`
                      : ''}
                </span>
                <span className="text-left text-[14px] sm:text-[15px] text-red-600 font-mono-num min-w-0 truncate">
                  - {formatNumber(calc.totalDiscount)}
                </span>
              </div>
            )}

            {taxEnabled && calc.taxAmount > 0 && (
              <>
                <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
                  <span className="text-right text-[13px] sm:text-[14px] font-medium text-[#087C46] min-w-0">
                    Taxable Amount
                  </span>
                  <span className="text-left text-[13px] sm:text-[14px] text-slate-700 font-mono-num min-w-0 truncate">
                    {formatNumber(calc.taxableAmount)}
                  </span>
                </div>
                {calc.taxBreakdown.map((tb, idx) => (
                  <div
                    key={`${tb.taxName}_${idx}`}
                    className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4"
                  >
                    <span className="text-right text-[13px] sm:text-[14px] font-medium text-[#087C46] min-w-0">
                      {tb.taxName} ({tb.rate}%{tb.taxMode === 'inclusive' ? ' Incl.' : ''})
                    </span>
                    <span className="text-left text-[14px] sm:text-[15px] text-black font-mono-num min-w-0 truncate">
                      {formatNumber(tb.taxAmount)}
                    </span>
                  </div>
                ))}
              </>
            )}

            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setDiscountTaxFocusTab('charges');
                    setDiscountTaxModalOpen(true);
                  }}
                  aria-label="Add Other Charge"
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#8BC34A] text-white flex items-center justify-center hover:brightness-95 transition cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2.5} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDiscountTaxFocusTab('charges');
                    setDiscountTaxModalOpen(true);
                  }}
                  className="text-right text-[13px] sm:text-[15px] font-medium text-[#087C46] leading-tight min-w-0 cursor-pointer"
                >
                  Add Other Charge
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDiscountTaxFocusTab('charges');
                  setDiscountTaxModalOpen(true);
                }}
                className="text-left text-[14px] sm:text-[15px] text-black font-mono-num min-w-0 truncate cursor-pointer"
              >
                {calc.otherCharges > 0 ? formatNumber(calc.otherCharges) : ''}
              </button>
            </div>

            {otherChargesList.filter((c) => Number(c.amount) > 0).length > 0 && (
              <div className="space-y-1">
                {otherChargesList
                  .filter((c) => Number(c.amount) > 0)
                  .map((c, idx) => (
                    <div
                      key={`${c.label}_${idx}`}
                      className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4 text-xs text-slate-500"
                    >
                      <span className="text-right truncate min-w-0">{c.label}</span>
                      <span className="text-left font-mono-num min-w-0 truncate">{formatNumber(c.amount)}</span>
                    </div>
                  ))}
              </div>
            )}

            <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4 pt-1">
              <span className="text-right text-[17px] sm:text-[19px] font-bold text-black min-w-0">
                {currency === 'PKR' ? 'Total (Rs=)' : `Total (${currency}=)`}
              </span>
              <span className="text-left text-[17px] sm:text-[19px] font-bold text-black font-mono-num min-w-0 truncate">
                {calc.grandTotal > 0 ? formatNumber(calc.grandTotal) : ''}
              </span>
            </div>

            {/* Payment Management Strip (when items exist or customer selected) */}
            {(calc.grandTotal > 0 || calc.isCustomerCredit) && (
              <div className="pt-3 mt-1 border-t border-slate-100 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <span className="text-xs font-semibold text-[#087C46]">Payment Method</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'Cash', icon: Banknote },
                        { id: 'Bank', icon: Landmark },
                        { id: 'Card', icon: CreditCard },
                        { id: 'Other', icon: Wallet },
                      ] as const
                    ).map(({ id, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handlePaymentMethodSelect(id)}
                        className={`px-2.5 py-1.5 rounded text-[11px] font-semibold border flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                          paymentMethod === id
                            ? 'bg-[#00A86B] text-white border-[#00A86B]'
                            : 'bg-white text-slate-600 border-slate-300'
                        }`}
                      >
                        <Icon className="w-3 h-3 shrink-0" />
                        {id}
                      </button>
                    ))}
                  </div>
                </div>

                {calc.isCustomerCredit ? (
                  <>
                    <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-start gap-3 sm:gap-4">
                      <span className="text-right text-[13px] sm:text-[14px] font-medium text-[#087C46] pt-1.5 min-w-0">
                        Amount Received
                      </span>
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <NumericInput
                            min={0}
                            value={paidAmountInput}
                            onValueChange={(raw) => setPaidAmountInput(raw)}
                            placeholder="0.00"
                            className="flex-1 min-w-[84px] sm:w-28 sm:flex-initial border border-slate-300 rounded px-2 py-1 text-sm font-mono-num text-black"
                          />
                          <select
                            value={paymentAccountId}
                            onChange={(e) => handlePaymentAccountChange(e.target.value)}
                            className="flex-1 min-w-[105px] max-w-full border border-slate-300 rounded px-1.5 py-1 text-xs text-slate-700 bg-white"
                          >
                            {cashBankAccounts.map((cb) => (
                              <option key={cb.id} value={cb.id}>
                                {cb.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPaidAmountInput('0')}
                            className="px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded hover:bg-slate-200 cursor-pointer"
                          >
                            Unpaid
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaidAmountInput(String(round2(calc.grandTotal * 0.5)))}
                            className="px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded hover:bg-slate-200 cursor-pointer"
                          >
                            50%
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaidAmountInput(String(calc.grandTotal))}
                            className="px-2 py-1 text-[10px] font-semibold bg-emerald-50 text-[#087C46] border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer"
                          >
                            Full Paid
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
                      <span className="text-right text-[13px] sm:text-[14px] font-medium text-[#087C46] min-w-0">
                        Remaining Balance
                      </span>
                      <span
                        className={`text-left text-[14px] sm:text-[15px] font-bold font-mono-num min-w-0 truncate ${
                          calc.balanceDue > 0 ? 'text-red-600' : 'text-[#087C46]'
                        }`}
                      >
                        {formatNumber(calc.balanceDue)}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
                    <span className="text-right text-[13px] sm:text-[14px] font-medium text-[#087C46] min-w-0">
                      Deposit Account
                    </span>
                    <select
                      value={paymentAccountId}
                      onChange={(e) => handlePaymentAccountChange(e.target.value)}
                      className="w-full max-w-full min-w-0 border border-slate-300 rounded px-2 py-1 text-xs text-slate-800 bg-white"
                    >
                      {cashBankAccounts.map((cb) => (
                        <option key={cb.id} value={cb.id}>
                          {cb.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {paymentMethod !== 'Cash' && (
                  <div className="grid grid-cols-[minmax(132px,45%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,44%)_minmax(0,1fr)] items-center gap-3 sm:gap-4">
                    <span className="text-right text-[13px] font-medium text-[#087C46] min-w-0">
                      Payment Ref #
                    </span>
                    <input
                      type="text"
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="Cheque / TXN / Card #"
                      className="w-full min-w-0 border-b border-slate-300 focus:border-[#087C46] outline-none text-xs py-1 text-black"
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Separator */}
          <div className="h-3.5 bg-[#F0F2F5] w-full" />

          {/* 6. NARRATION SECTION */}
          <section className="px-3 sm:px-4 py-4 bg-white space-y-3">
            <div>
              <label className="block text-[15px] font-medium text-[#087C46] mb-2">
                Narration
              </label>
              <input
                type="text"
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                className="w-full border-0 border-b border-slate-400 focus:border-[#087C46] outline-none pb-1.5 text-[15px] text-black bg-transparent"
              />
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowTemplateStrip((v) => !v)}
                className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer"
              >
                {showTemplateStrip ? 'Hide Template & Terms' : '+ Invoice Template & Terms'}
              </button>
              {showTemplateStrip && (
                <div className="mt-2 bg-slate-50 border border-slate-200 rounded p-2.5 space-y-2 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      PDF Template
                    </label>
                    <select
                      value={templateId}
                      onChange={(e) => setTemplateId(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
                    >
                      <option value="">Default Business Template</option>
                      {invoiceTemplates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name} ({tpl.paperSize === 'receipt_80mm' ? '80mm' : 'A4'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Terms &amp; Conditions
                    </label>
                    <textarea
                      rows={2}
                      value={termsAndConditions}
                      onChange={(e) => setTermsAndConditions(e.target.value)}
                      placeholder="Payment terms, warranty, return policy..."
                      className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {attachmentName && (
              <div className="inline-flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-[#087C46] text-xs px-2.5 py-1 rounded-full">
                <Paperclip className="w-3.5 h-3.5" />
                <span className="truncate max-w-[200px]">{attachmentName}</span>
                <button
                  type="button"
                  onClick={() => setAttachmentName('')}
                  className="hover:text-red-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {attachmentName && (
              <p className="text-[11px] text-amber-700">Only the file name is saved. Keep the file itself with you.</p>
            )}
          </section>
        </div>

        {/* 7. FIXED BOTTOM TOOLBAR */}
        <footer className="relative bg-white border-t border-slate-200 px-3 sm:px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] flex items-center justify-between gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"
            onChange={handleAttachmentPick}
            className="hidden"
          />

          {/* Left: Attachment / Paperclip */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach file"
            aria-label="Attach file"
            className="w-11 h-11 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center text-[#087C46] hover:bg-slate-50 shrink-0 cursor-pointer"
          >
            <Paperclip className="w-5 h-5" />
          </button>

          {/* Center: Plus (+) Quick Actions */}
          <div className="relative shrink-0">
            {plusMenuOpen && (
              <div className="absolute bottom-14 left-1/2 -translate-x-1/2 w-60 max-w-[calc(100vw-2rem)] max-h-[65dvh] overflow-y-auto overscroll-contain bg-white border border-slate-200 rounded-lg shadow-xl py-1.5 z-30">
                <button
                  type="button"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    openAddItemModal();
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-800 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-[#087C46]" />
                  Add Item/Service
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    setDiscountTaxFocusTab('charges');
                    setDiscountTaxModalOpen(true);
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-800 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-[#087C46]" />
                  Add Other Charge
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    setCloseAfterPreview(false);
                    setPreviewVoucher(buildDraftPreviewVoucher());
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-800 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                >
                  <Eye className="w-4 h-4 text-[#087C46]" />
                  Invoice Preview
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setPlusMenuOpen(false);
                    handleSaveInvoice('preview');
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-[#087C46] font-medium hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  Save &amp; Preview / WhatsApp
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setPlusMenuOpen(false);
                    handleSaveInvoice('pdf');
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-800 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                >
                  <FileDown className="w-4 h-4 text-[#087C46]" />
                  Save &amp; Download PDF
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setPlusMenuOpen(false);
                    handleSaveInvoice('print');
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-800 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-[#087C46]" />
                  Save &amp; Print
                </button>
                {calc.isCustomerCredit && calc.balanceDue > 0 && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleSaveInvoice('receipt');
                    }}
                    className="w-full px-3.5 py-2 text-left text-sm text-[#087C46] font-medium hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                  >
                    <Wallet className="w-4 h-4" />
                    Save &amp; Receive Payment
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setPlusMenuOpen(false);
                    handleSaveInvoice('draft');
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-amber-700 font-medium hover:bg-amber-50 flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Save as Draft
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    resetInvoiceForm();
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs text-red-600 hover:bg-red-50 flex items-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Clear / Reset Draft
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setPlusMenuOpen((v) => !v)}
              aria-label="Quick actions"
              className="w-11 h-11 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center text-[#00A86B] hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="w-6 h-6" strokeWidth={2.5} />
            </button>
          </div>

          {/* Right: Discount & Tax button */}
          <button
            type="button"
            onClick={() => {
              setDiscountTaxFocusTab('all');
              setDiscountTaxModalOpen(true);
            }}
            className="px-3.5 sm:px-5 py-2 min-h-[40px] rounded-full bg-white border border-slate-200 shadow-sm text-[#087C46] font-bold text-xs sm:text-[15px] hover:bg-emerald-50/60 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Discount &amp; Tax</span>
            {hasActiveDiscountOrTax && (
              <span className="w-2 h-2 rounded-full bg-[#00A86B] shrink-0" />
            )}
          </button>
        </footer>
      </div>

      {/* ============================================================
          MODAL A: SMART CUSTOMER SELECTION
      ============================================================ */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          <div className="bg-white w-full max-w-md max-h-[88dvh] rounded-lg flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#00A86B] text-white px-4 py-3 flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base">Select Customer or Cash</h3>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Search customer by name, phone, email, or NTN..."
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded text-sm outline-none focus:border-[#087C46]"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPartySelectionMode('cash');
                    setPartyAccountId('');
                    setCustomerModalOpen(false);
                  }}
                  className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer"
                >
                  Select Cash Sale (Walk-in)
                </button>
                <button
                  type="button"
                  onClick={() => openAddCustomerSheet('choose')}
                  className="px-3 py-1.5 rounded-lg bg-[#00A86B] text-white text-xs font-bold flex items-center gap-1 hover:bg-[#087C46] cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add Customer
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain divide-y divide-slate-100">
              <button
                type="button"
                onClick={() => {
                  setPartySelectionMode('cash');
                  setPartyAccountId('');
                  setCustomerModalOpen(false);
                }}
                className="w-full px-4 py-3 text-left hover:bg-emerald-50/50 flex items-center justify-between cursor-pointer"
              >
                <div>
                  <div className="text-sm font-semibold text-black">Cash Sale</div>
                  <div className="text-xs text-slate-500">Walk-in / Immediate full payment</div>
                </div>
                {partySelectionMode === 'cash' && <Check className="w-4 h-4 text-[#00A86B]" />}
              </button>

              {filteredCustomers.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-500 space-y-2">
                  <div>No customers found.</div>
                  <button
                    type="button"
                    onClick={() => openAddCustomerSheet('choose')}
                    className="px-3 py-1.5 rounded-md bg-emerald-50 text-[#087C46] border border-emerald-200 font-semibold cursor-pointer"
                  >
                    + Add Customer Manually or from Contacts
                  </button>
                </div>
              ) : (
                filteredCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setPartySelectionMode('customer');
                      setPartyAccountId(c.id);
                      setCustomerModalOpen(false);
                    }}
                    className="w-full px-4 py-3 text-left hover:bg-emerald-50/50 flex items-center justify-between cursor-pointer"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-sm font-medium text-black truncate">
                        {c.name}
                        {c.businessName ? ` · ${c.businessName}` : ''}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {[c.phone, c.email, c.city || c.address].filter(Boolean).join(' · ') ||
                          'Customer Account'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-mono-num font-semibold ${
                          c.displayBalance > 0 && c.balanceSide === 'Dr'
                            ? 'text-orange-600'
                            : 'text-slate-700'
                        }`}
                      >
                        {currency} {formatNumber(c.displayBalance)}{' '}
                        <span className="text-[10px]">{c.balanceSide}</span>
                      </div>
                      {Number(c.creditLimit || 0) > 0 && (
                        <div className="text-[10px] text-slate-400 font-mono-num">
                          Limit: {formatNumber(Number(c.creditLimit))}
                        </div>
                      )}
                      {partySelectionMode === 'customer' && partyAccountId === c.id && (
                        <Check className="w-4 h-4 text-[#00A86B] ml-auto mt-0.5" />
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {addCustomerSheetOpen && (
        <AddCustomerSheet
          uid={uid}
          currency={currency}
          defaultCountry={business?.country || 'Pakistan'}
          existingCustomers={customerAccounts}
          initialMode={addCustomerInitialMode}
          onClose={() => setAddCustomerSheetOpen(false)}
          onCustomerCreated={(createdAcc) => {
            const withBal: AccountWithBalance = {
              ...createdAcc,
              totalDebit: createdAcc.openingBalance,
              totalCredit: 0,
              netBalance: createdAcc.openingBalance,
              balanceSide: 'Dr',
              displayBalance: createdAcc.openingBalance,
              transactionCount: 0,
            };
            setJustCreatedCustomer(withBal);
            setPartySelectionMode('customer');
            setPartyAccountId(createdAcc.id);
            setAddCustomerSheetOpen(false);
            setCustomerModalOpen(false);
          }}
          onSelectExistingCustomer={(existingAcc) => {
            setPartySelectionMode('customer');
            setPartyAccountId(existingAcc.id);
            setAddCustomerSheetOpen(false);
            setCustomerModalOpen(false);
          }}
        />
      )}

      {/* ============================================================
          MODAL A2: CUSTOMER PAYMENT HISTORY & OPEN INVOICES
      ============================================================ */}
      {customerHistoryModalOpen && selectedCustomer && (
        <div className="fixed inset-0 z-[65] bg-black/50 flex items-center justify-center p-3 overflow-hidden">
          <div className="bg-white w-full max-w-md max-h-[85dvh] rounded-lg flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#00A86B] text-white px-4 py-3 flex items-center justify-between shrink-0">
              <div className="min-w-0">
                <h3 className="font-bold text-sm truncate">{selectedCustomer.name} — History</h3>
                <p className="text-[11px] text-emerald-100">
                  Outstanding: {currency} {formatNumber(selectedCustomer.displayBalance)}{' '}
                  {selectedCustomer.balanceSide}
                  {Number(selectedCustomer.creditLimit || 0) > 0
                    ? ` · Limit: ${currency} ${formatNumber(Number(selectedCustomer.creditLimit))}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomerHistoryModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 space-y-4 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded p-2.5 space-y-1 text-[11px]">
                <div className="font-semibold text-slate-800">
                  {selectedCustomer.businessName || selectedCustomer.name}
                </div>
                <div className="text-slate-600">
                  {[
                    selectedCustomer.phone && `Tel: ${selectedCustomer.phone}`,
                    selectedCustomer.whatsappNumber &&
                      selectedCustomer.whatsappNumber !== selectedCustomer.phone &&
                      `WA: ${selectedCustomer.whatsappNumber}`,
                    selectedCustomer.email,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No contact details'}
                </div>
                {(selectedCustomer.paymentTerms || selectedCustomer.city || selectedCustomer.country) && (
                  <div className="text-slate-500">
                    {[
                      selectedCustomer.paymentTerms,
                      selectedCustomer.city,
                      selectedCustomer.country,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>

              <div>
                <div className="font-bold text-[#087C46] mb-1.5">
                  Unpaid / Partial Invoices ({customerHistory.openInvoices.length})
                </div>
                {customerHistory.openInvoices.length === 0 ? (
                  <div className="text-slate-500">No pending invoices.</div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                    {customerHistory.openInvoices.map((inv) => (
                      <div key={inv.id} className="px-3 py-2 flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-slate-900">#{inv.voucherNumber}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatDate(inv.date)} · Due: {formatDate(inv.dueDate || inv.date)}
                          </div>
                        </div>
                        <div className="text-right font-mono-num">
                          <div className="text-red-600 font-bold">
                            Due: {formatCurrency(inv.remainingAmount, currency)}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Total: {formatCurrency(inv.grandTotal, currency)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="font-bold text-[#087C46] mb-1.5">
                  Previous Transactions ({customerHistory.allCustomerInvoices.length})
                </div>
                {customerHistory.allCustomerInvoices.length === 0 ? (
                  <div className="text-slate-500">No previous transactions yet.</div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                    {customerHistory.allCustomerInvoices.slice(0, 15).map((inv) => (
                      <div key={inv.id} className="px-3 py-2 flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-slate-900">
                            #{inv.voucherNumber} ({inv.voucherType.replace('_', ' ')})
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatDate(inv.date)} · {inv.status}
                          </div>
                        </div>
                        <div className="text-right font-mono-num font-bold text-slate-800">
                          {formatCurrency(inv.grandTotal, currency)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="font-bold text-[#087C46] mb-1.5">
                  Recent Payments ({customerHistory.customerPayments.length})
                </div>
                {customerHistory.customerPayments.length === 0 ? (
                  <div className="text-slate-500">No payments recorded yet.</div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                    {customerHistory.customerPayments.map((pmt) => (
                      <div key={pmt.id} className="px-3 py-2 flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-slate-900">
                            {pmt.paymentMethod} · #{pmt.voucherNumber}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatDate(pmt.date)} · {pmt.paymentAccountName || ''}
                            {pmt.reference ? ` · Ref: ${pmt.reference}` : ''}
                          </div>
                        </div>
                        <div className="font-mono-num font-bold text-[#087C46]">
                          {formatCurrency(pmt.amount, currency)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          MODAL B: SALES INCOME ACCOUNT SELECTOR
      ============================================================ */}
      {salesAccountModalOpen && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          <div className="bg-white w-full max-w-sm max-h-[80dvh] rounded-lg flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#00A86B] text-white px-4 py-3 flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base">Select Sales Account</h3>
              <button
                type="button"
                onClick={() => setSalesAccountModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {salesAccounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => {
                    setPrimaryAccountId(acc.id);
                    setSalesAccountModalOpen(false);
                  }}
                  className="w-full px-4 py-3 text-left hover:bg-emerald-50/50 flex items-center justify-between cursor-pointer"
                >
                  <span className="text-sm font-medium text-black">{acc.name}</span>
                  {selectedSalesAccount?.id === acc.id && (
                    <Check className="w-4 h-4 text-[#00A86B]" />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          MODAL C: SMART ITEM / SERVICE SELECTION SCREEN
      ============================================================ */}
      {itemModalOpen && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center sm:p-4 overflow-hidden">
          <div className="bg-white w-full h-[100dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-lg sm:rounded-lg flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#00A86B] text-white px-4 py-3 flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base">
                {editingItemIdx !== null ? 'Edit Item / Service' : 'Add Item / Service'}
              </h3>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain space-y-3.5">
              {/* Product vs Service Mode Tabs */}
              <div className="grid grid-cols-2 border border-[#00A86B] rounded overflow-hidden">
                <button
                  type="button"
                  onClick={() => setItemKind('product')}
                  className={`py-2 text-sm font-semibold cursor-pointer ${
                    itemKind === 'product'
                      ? 'bg-[#00A86B] text-white'
                      : 'bg-white text-[#087C46]'
                  }`}
                >
                  Product
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setItemKind('service');
                    setDraftProductId('');
                    if (draftItemUnit === 'Pcs') setDraftItemUnit('Service');
                  }}
                  className={`py-2 text-sm font-semibold cursor-pointer ${
                    itemKind === 'service'
                      ? 'bg-[#00A86B] text-white'
                      : 'bg-white text-[#087C46]'
                  }`}
                >
                  Service
                </button>
              </div>

              {/* Smart Product Search & Inline Create */}
              {itemKind === 'product' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={productSearch}
                        onChange={(e) => setProductSearch(e.target.value)}
                        placeholder="Search product, SKU or barcode..."
                        className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded text-sm outline-none focus:border-[#087C46]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setQuickAddProductOpen((v) => !v)}
                      className="px-2.5 py-2 text-xs font-semibold bg-emerald-50 text-[#087C46] border border-emerald-200 rounded flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <PackagePlus className="w-3.5 h-3.5" /> New
                    </button>
                  </div>

                  {quickAddProductOpen && (
                    <div className="bg-emerald-50/70 border border-emerald-200 rounded p-3 space-y-2">
                      <div className="text-xs font-bold text-[#087C46]">
                        Create New Product
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={newProdName}
                          onChange={(e) => setNewProdName(e.target.value)}
                          placeholder="Product Name *"
                          className="col-span-2 border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                        />
                        <input
                          type="text"
                          value={newProdUnit}
                          onChange={(e) => setNewProdUnit(e.target.value)}
                          placeholder="Unit (Pcs/Kg)"
                          className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                        />
                        <NumericInput
                          min={0}
                          value={newProdStock}
                          onValueChange={(raw) => setNewProdStock(raw)}
                          placeholder="Opening Stock"
                          className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white font-mono-num"
                        />
                        <NumericInput
                          min={0}
                          value={newProdSaleRate}
                          onValueChange={(raw) => setNewProdSaleRate(raw)}
                          placeholder="Selling Rate *"
                          className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white font-mono-num"
                        />
                        <NumericInput
                          min={0}
                          value={newProdPurchaseRate}
                          onValueChange={(raw) => setNewProdPurchaseRate(raw)}
                          placeholder="Purchase Rate"
                          className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white font-mono-num"
                        />
                        <select
                          value={newProdTaxId}
                          onChange={(e) => setNewProdTaxId(e.target.value)}
                          className="col-span-2 border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                        >
                          <option value="">Default Tax Rate (None)</option>
                          {activeTaxes.map((tr) => (
                            <option key={tr.id} value={tr.id}>
                              {tr.name} ({tr.rate}%)
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setQuickAddProductOpen(false)}
                          className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={!newProdName.trim() || creatingProduct}
                          onClick={handleCreateProductFromInvoice}
                          className="px-3 py-1 text-xs font-bold bg-[#00A86B] text-white rounded disabled:opacity-50 cursor-pointer"
                        >
                          {creatingProduct ? 'Saving...' : 'Save & Use Product'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="border border-slate-200 rounded divide-y divide-slate-100">
                    {filteredProducts.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-slate-500 text-center">
                        No products matched. Tap &ldquo;New&rdquo; above or type item details below.
                      </div>
                    ) : (
                      <>
                        {(showAllProductsInModal || productSearch.trim()
                          ? filteredProducts
                          : filteredProducts.slice(0, 6)
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleSelectProductInModal(p)}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-emerald-50 cursor-pointer ${
                              draftProductId === p.id ? 'bg-emerald-50 font-semibold' : ''
                            }`}
                          >
                            {p.imageUrl && (
                              <img src={p.imageUrl} alt="" className="w-10 h-10 rounded object-cover border border-slate-200 shrink-0" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-sm text-black truncate">{p.name}</div>
                              <div
                                className={`text-[11px] ${
                                  p.currentStock <= 0 && !isService(p)
                                    ? 'text-red-600 font-semibold'
                                    : p.currentStock <= p.minStock && !isService(p)
                                      ? 'text-amber-600'
                                      : 'text-slate-500'
                                }`}
                              >
                                {isService(p) ? 'Service' : `Available Stock: ${p.currentStock} ${p.unit}`}
                              </div>
                            </div>
                            <span className="font-mono-num text-sm text-[#087C46] shrink-0">
                              {currency} {formatNumber(p.saleRate)}
                            </span>
                          </button>
                        ))}
                        {!productSearch.trim() && filteredProducts.length > 6 && (
                          <button
                            type="button"
                            onClick={() => setShowAllProductsInModal((v) => !v)}
                            className="w-full px-3 py-2 text-xs font-semibold text-[#087C46] hover:bg-emerald-50/60 text-center cursor-pointer"
                          >
                            {showAllProductsInModal
                              ? 'Show fewer products'
                              : `Show all ${filteredProducts.length} products`}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Item / Service Fields */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#087C46] mb-1">
                    {itemKind === 'service' ? 'Service Description *' : 'Product / Item Name *'}
                  </label>
                  <input
                    type="text"
                    value={draftItemName}
                    onChange={(e) => setDraftItemName(e.target.value)}
                    placeholder={
                      itemKind === 'service'
                        ? 'e.g. Consulting / Delivery / Installation'
                        : 'Select above or type item name'
                    }
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm outline-none focus:border-[#087C46]"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 min-w-0">
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-[#087C46] mb-1">
                      Quantity
                    </label>
                    <NumericInput
                      min={0}
                      value={draftItemQty}
                      onValueChange={(raw) => setDraftItemQty(raw)}
                      placeholder="0"
                      className="w-full min-w-0 border border-slate-300 rounded px-2 py-2 text-sm font-mono-num outline-none focus:border-[#087C46]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-[#087C46] mb-1">
                      Unit
                    </label>
                    <input
                      list="hisabpro-units"
                      value={draftItemUnit}
                      onChange={(e) => setDraftItemUnit(e.target.value)}
                      className="w-full min-w-0 border border-slate-300 rounded px-2 py-2 text-sm outline-none focus:border-[#087C46]"
                    />
                    <datalist id="hisabpro-units">
                      {COMMON_UNITS.map((u) => (
                        <option key={u} value={u} />
                      ))}
                    </datalist>
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-[#087C46] mb-1 truncate">
                      Rate ({currency})
                    </label>
                    <NumericInput
                      min={0}
                      value={draftItemRate}
                      onValueChange={(raw) => setDraftItemRate(raw)}
                      placeholder="0.00"
                      className="w-full min-w-0 border border-slate-300 rounded px-2 py-2 text-sm font-mono-num outline-none focus:border-[#087C46]"
                    />
                  </div>
                </div>

                {draftItemPreview.insufficientStock && draftSelectedProduct && (
                  <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs px-3 py-2 rounded flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      Insufficient stock: Available{' '}
                      <strong>
                        {draftSelectedProduct.currentStock} {draftSelectedProduct.unit}
                      </strong>
                      , requested {draftItemPreview.qty} {draftItemUnit}.
                    </span>
                  </div>
                )}

                {/* Item-wise Discount (% or Fixed) + Tax Rate */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-[#087C46]">
                        Item Discount
                      </label>
                      <div className="flex border border-slate-300 rounded overflow-hidden text-[10px]">
                        <button
                          type="button"
                          onClick={() => setDraftItemDiscType('percent')}
                          className={`px-1.5 py-0.5 cursor-pointer ${
                            draftItemDiscType === 'percent'
                              ? 'bg-[#00A86B] text-white'
                              : 'bg-white text-slate-600'
                          }`}
                        >
                          %
                        </button>
                        <button
                          type="button"
                          onClick={() => setDraftItemDiscType('fixed')}
                          className={`px-1.5 py-0.5 cursor-pointer ${
                            draftItemDiscType === 'fixed'
                              ? 'bg-[#00A86B] text-white'
                              : 'bg-white text-slate-600'
                          }`}
                        >
                          {currency}
                        </button>
                      </div>
                    </div>
                    {draftItemDiscType === 'percent' ? (
                      <NumericInput
                        min={0}
                        max={100}
                        value={draftItemDiscPct}
                        onValueChange={(raw) => setDraftItemDiscPct(raw)}
                        placeholder="0"
                        className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm font-mono-num outline-none focus:border-[#087C46]"
                      />
                    ) : (
                      <NumericInput
                        min={0}
                        value={draftItemDiscFixed}
                        onValueChange={(raw) => setDraftItemDiscFixed(raw)}
                        placeholder="0.00"
                        className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm font-mono-num outline-none focus:border-[#087C46]"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#087C46] mb-1">
                      Item Tax Rate
                    </label>
                    <div className="relative">
                      <select
                        value={draftItemTaxId}
                        onChange={(e) => {
                          const tid = e.target.value;
                          setDraftItemTaxId(tid);
                          const tr = activeTaxes.find((x) => x.id === tid);
                          setDraftItemTaxRate(String(tr?.rate || 0));
                        }}
                        className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm outline-none focus:border-[#087C46] appearance-none bg-white"
                      >
                        <option value="">No Tax (0%)</option>
                        {activeTaxes.map((tr) => (
                          <option key={tr.id} value={tr.id}>
                            {tr.name} ({tr.rate}%)
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded p-3 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[#087C46]">Item Net Amount</div>
                    <div className="text-[11px] text-slate-500">
                      {draftItemPreview.discAmt > 0 && `Disc: -${formatNumber(draftItemPreview.discAmt)} `}
                      {draftItemPreview.itemTaxRate > 0 &&
                        `· Est. Tax (${draftItemPreview.itemTaxRate}%): ${formatNumber(draftItemPreview.itemTaxAmt)}`}
                    </div>
                  </div>
                  <div className="text-lg font-bold text-black font-mono-num">
                    {currency} {formatNumber(draftItemPreview.netAmount)}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              {editingItemIdx === null && (
                <button
                  type="button"
                  disabled={!draftItemName.trim() || draftItemPreview.qty <= 0}
                  onClick={() => handleSaveDraftItem(true)}
                  className="px-4 py-2 text-sm font-semibold text-[#087C46] border border-[#087C46] rounded bg-white hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
                >
                  Add &amp; Next
                </button>
              )}
              <button
                type="button"
                disabled={!draftItemName.trim() || draftItemPreview.qty <= 0}
                onClick={() => handleSaveDraftItem(false)}
                className="px-5 py-2 text-sm font-bold text-white bg-[#00A86B] rounded hover:brightness-95 disabled:opacity-50 cursor-pointer"
              >
                {editingItemIdx !== null ? 'Update Item' : 'Add to Invoice'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          MODAL D: ADVANCED DISCOUNT, TAX & ADDITIONAL CHARGES PANEL
      ============================================================ */}
      {discountTaxModalOpen && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center sm:p-4 overflow-hidden">
          <div className="bg-white w-full h-[100dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-lg sm:rounded-lg flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#00A86B] text-white px-4 py-3 flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base">
                {discountTaxFocusTab === 'charges' ? 'Additional Charges & Tax' : 'Discount & Tax'}
              </h3>
              <button
                type="button"
                onClick={() => setDiscountTaxModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 space-y-4 bg-[#F7F9FA]">
              {/* 1. DISCOUNT */}
              <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#087C46]">Discount</span>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyDiscount}
                      onChange={(e) => setApplyDiscount(e.target.checked)}
                      className="accent-[#00A86B] w-4 h-4"
                    />
                    Invoice-wise discount
                  </label>
                </div>

                {calc.itemDiscountTotal > 0 && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5 flex justify-between text-xs">
                    <span className="text-[#087C46]">Item-wise Discounts Total</span>
                    <span className="font-mono-num font-semibold">
                      {currency} {formatNumber(calc.itemDiscountTotal)}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 border border-slate-300 rounded overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setDiscountType('percent')}
                    className={`py-1.5 text-xs font-semibold cursor-pointer ${
                      discountType === 'percent'
                        ? 'bg-[#00A86B] text-white'
                        : 'bg-white text-slate-700'
                    }`}
                  >
                    Percentage (%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscountType('fixed')}
                    className={`py-1.5 text-xs font-semibold cursor-pointer ${
                      discountType === 'fixed'
                        ? 'bg-[#00A86B] text-white'
                        : 'bg-white text-slate-700'
                    }`}
                  >
                    Fixed Amount ({currency})
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Invoice Discount (%)
                    </label>
                    <NumericInput
                      min={0}
                      max={100}
                      value={discountPercentInput}
                      onValueChange={(raw) => handleDiscountPercentChange(raw)}
                      placeholder="0"
                      className={`w-full border rounded px-2.5 py-1.5 text-sm font-mono-num outline-none ${
                        discountType === 'percent'
                          ? 'border-[#087C46] bg-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Invoice Discount ({currency})
                    </label>
                    <NumericInput
                      min={0}
                      value={discountFixedInput}
                      onValueChange={(raw) => handleDiscountFixedChange(raw)}
                      placeholder="0.00"
                      className={`w-full border rounded px-2.5 py-1.5 text-sm font-mono-num outline-none ${
                        discountType === 'fixed'
                          ? 'border-[#087C46] bg-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* 2. ADVANCED SALES TAX */}
              <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#087C46]">Sales Tax (GST)</span>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taxEnabled}
                      onChange={(e) => {
                        setTaxManuallyConfigured(true);
                        setTaxEnabled(e.target.checked);
                      }}
                      className="accent-[#00A86B] w-4 h-4"
                    />
                    Enable Sales Tax
                  </label>
                </div>

                {/* Tax Scope (Item-wise vs Invoice-level) - Prevents Duplicate Tax */}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Tax Application Scope (No Duplicate Tax)
                  </label>
                  <div className="grid grid-cols-2 border border-slate-300 rounded overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        setTaxManuallyConfigured(true);
                        setTaxScope('item');
                      }}
                      className={`py-1.5 text-xs font-semibold cursor-pointer ${
                        taxScope === 'item'
                          ? 'bg-[#00A86B] text-white'
                          : 'bg-white text-slate-700'
                      }`}
                    >
                      Item-wise Tax
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTaxManuallyConfigured(true);
                        setTaxScope('invoice');
                      }}
                      className={`py-1.5 text-xs font-semibold cursor-pointer ${
                        taxScope === 'invoice'
                          ? 'bg-[#00A86B] text-white'
                          : 'bg-white text-slate-700'
                      }`}
                    >
                      Invoice-level Tax
                    </button>
                  </div>
                </div>

                {/* Tax Pricing Method */}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Pricing Method
                  </label>
                  <div className="grid grid-cols-2 border border-slate-300 rounded overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        setTaxManuallyConfigured(true);
                        setTaxMode('exclusive');
                      }}
                      className={`py-1.5 text-xs font-semibold cursor-pointer ${
                        taxMode === 'exclusive'
                          ? 'bg-[#00A86B] text-white'
                          : 'bg-white text-slate-700'
                      }`}
                    >
                      Tax-Exclusive
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTaxManuallyConfigured(true);
                        setTaxMode('inclusive');
                      }}
                      className={`py-1.5 text-xs font-semibold cursor-pointer ${
                        taxMode === 'inclusive'
                          ? 'bg-[#00A86B] text-white'
                          : 'bg-white text-slate-700'
                      }`}
                    >
                      Tax-Inclusive
                    </button>
                  </div>
                </div>

                {taxScope === 'invoice' && (
                  <>
                    {activeTaxes.length > 0 && (
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          Configured Tax Rates (tap to apply or combine)
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {activeTaxes.map((tr) => {
                            const selected = selectedTaxIds.includes(tr.id);
                            return (
                              <button
                                key={tr.id}
                                type="button"
                                onClick={() => handleTogglePresetTax(tr)}
                                className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer ${
                                  selected
                                    ? 'bg-[#00A86B] text-white border-[#00A86B]'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                {tr.name} ({tr.rate}%)
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 min-w-0">
                      <div className="min-w-0">
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          GST (%)
                        </label>
                        <NumericInput
                          min={0}
                          max={100}
                          value={customTaxRateInput}
                          onValueChange={(raw, num) => {
                            setTaxManuallyConfigured(true);
                            setSelectedTaxIds([]);
                            setCustomTaxRateInput(raw);
                            if (num > 0 && !taxEnabled) setTaxEnabled(true);
                          }}
                          placeholder="0"
                          className="w-full min-w-0 border border-slate-300 rounded px-2 py-1.5 text-sm font-mono-num outline-none focus:border-[#087C46]"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-medium text-slate-600 mb-1 truncate">
                          Taxable Amt
                        </label>
                        <div className="border border-slate-200 bg-slate-50 rounded px-2 py-1.5 text-sm font-mono-num text-slate-700 truncate">
                          {formatNumber(calc.taxableAmount)}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-medium text-slate-600 mb-1 truncate">
                          Tax Amount
                        </label>
                        <div className="border border-slate-200 bg-slate-50 rounded px-2 py-1.5 text-sm font-mono-num font-semibold text-black truncate">
                          {formatNumber(calc.taxAmount)}
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {calc.taxBreakdown.length > 0 && (
                  <div className="border border-slate-200 rounded overflow-hidden">
                    <div className="bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-[#087C46]">
                      Tax Breakdown
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {calc.taxBreakdown.map((tb, idx) => (
                        <div key={idx} className="px-2.5 py-1.5 flex justify-between">
                          <span>
                            {tb.taxName} ({tb.rate}%) on {formatNumber(tb.taxableAmount)}
                          </span>
                          <span className="font-mono-num font-semibold">
                            {currency} {formatNumber(tb.taxAmount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 3. ADDITIONAL CHARGES */}
              <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-sm font-bold text-[#087C46]">Additional Charges</span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => addChargeRow('additional')}
                      className="px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-[#087C46] border border-emerald-200 rounded cursor-pointer"
                    >
                      + Additional
                    </button>
                    <button
                      type="button"
                      onClick={() => addChargeRow('delivery')}
                      className="px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-[#087C46] border border-emerald-200 rounded cursor-pointer"
                    >
                      + Delivery
                    </button>
                    <button
                      type="button"
                      onClick={() => addChargeRow('service')}
                      className="px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-[#087C46] border border-emerald-200 rounded cursor-pointer"
                    >
                      + Service
                    </button>
                    <button
                      type="button"
                      onClick={() => addChargeRow('custom')}
                      className="px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-[#087C46] border border-emerald-200 rounded cursor-pointer"
                    >
                      + Custom
                    </button>
                  </div>
                </div>

                {otherChargesList.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Tap a charge type above to add Delivery, Service, Additional, or Custom charges.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {otherChargesList.map((charge, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-12 sm:grid-cols-[110px_minmax(0,1fr)_92px_30px] gap-1.5 items-center bg-slate-50/70 sm:bg-transparent p-2 sm:p-0 rounded border sm:border-0 border-slate-200"
                      >
                        <select
                          value={charge.category}
                          onChange={(e) => {
                            const cat = e.target.value as OtherChargeItem['category'];
                            setOtherChargesList((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, category: cat } : row))
                            );
                          }}
                          className="col-span-5 sm:col-span-1 min-w-0 w-full border border-slate-300 rounded px-1.5 py-1.5 text-xs bg-white"
                        >
                          <option value="additional">Additional</option>
                          <option value="delivery">Delivery</option>
                          <option value="service">Service</option>
                          <option value="custom">Custom</option>
                        </select>
                        <input
                          type="text"
                          value={charge.label}
                          onChange={(e) => {
                            const label = e.target.value;
                            setOtherChargesList((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, label } : row))
                            );
                          }}
                          placeholder="Charge label"
                          className="col-span-12 order-first sm:order-2 sm:col-span-1 min-w-0 w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                        />
                        <NumericInput
                          min={0}
                          value={charge.amount}
                          placeholder="0.00"
                          onChangeNumber={(val) => {
                            const safeVal = Math.max(0, val);
                            setOtherChargesList((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, amount: safeVal } : row))
                            );
                          }}
                          className="col-span-5 sm:order-3 sm:col-span-1 min-w-0 w-full border border-slate-300 rounded px-2 py-1.5 text-xs font-mono-num text-right bg-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setOtherChargesList((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove charge"
                          className="col-span-2 sm:order-4 sm:col-span-1 justify-self-end p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. LIVE CALCULATION SUMMARY */}
              <div className="bg-white border border-emerald-200 rounded-md p-3.5 space-y-1.5 text-xs">
                <div className="font-bold text-[#087C46] text-sm mb-1">Live Calculation Summary</div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Subtotal</span>
                  <span className="font-mono-num">{currency} {formatNumber(calc.grossSubtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Total Discount (Item + Invoice)</span>
                  <span className="font-mono-num text-red-600">
                    - {currency} {formatNumber(calc.totalDiscount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    Taxable Amount ({taxMode === 'inclusive' ? 'Extracted' : 'Excl.'})
                  </span>
                  <span className="font-mono-num">{currency} {formatNumber(calc.taxableAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    Sales Tax ({calc.effectiveTaxRate}%)
                  </span>
                  <span className="font-mono-num">{currency} {formatNumber(calc.taxAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Additional Charges</span>
                  <span className="font-mono-num">{currency} {formatNumber(calc.otherCharges)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold text-black">
                  <span>Grand Total</span>
                  <span className="font-mono-num">{currency} {formatNumber(calc.grandTotal)}</span>
                </div>
              </div>
            </div>

            <div className="p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-slate-200 bg-white flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setDiscountTaxModalOpen(false)}
                className="w-full py-2.5 bg-[#00A86B] text-white font-bold text-sm rounded hover:brightness-95 cursor-pointer"
              >
                Apply &amp; Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          MODAL E: PROFESSIONAL INVOICE PREVIEW
      ============================================================ */}
      {previewVoucher && (
        <InvoicePreviewModal
          voucher={previewVoucher}
          business={business}
          payments={payments}
          templates={invoiceTemplates}
          uid={uid}
          onClose={() => {
            setPreviewVoucher(null);
            if (closeAfterPreview) onClose();
          }}
          onReceivePayment={
            previewVoucher.id !== 'preview_draft'
              ? (v) => {
                  setPreviewVoucher(null);
                  onOpenReceipt(v);
                }
              : undefined
          }
        />
      )}
    </div>
  );
};

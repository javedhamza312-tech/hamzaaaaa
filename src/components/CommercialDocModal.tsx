import React, { useMemo, useState } from 'react';
import { isActiveAccount } from '../lib/chartOfAccounts';
import {
  ArrowRightCircle,
  FileDown,
  Plus,
  Search,
  Trash2,
  Truck,
  UserPlus,
  X,
} from 'lucide-react';
import { useBook } from '../context/BookContext';
import { formatCurrency, formatNumber } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportCommercialDocPDF } from '../lib/exportUtils';
import {
  convertCommercialDocToSalesInvoice,
  convertEstimateToQuotation,
  convertPurchaseOrderToPurchaseBill,
  createAccount,
  saveCommercialDocument,
} from '../services/firestoreService';
import {
  CommercialDocStatus,
  CommercialDocType,
  CommercialDocument,
  TaxBreakdownItem,
  VoucherLineItem,
  round2,
  todayISO,
} from '../types/accounting';
import { NumericInput } from './NumericInput';

const DOC_LABELS: Record<CommercialDocType, string> = {
  proforma: 'Proforma Invoice',
  quotation: 'Quotation',
  estimate: 'Estimate',
  delivery_challan: 'Delivery Challan',
  sales_order: 'Sales Order',
  purchase_order: 'Purchase Order',
};

const STATUS_OPTIONS: Record<CommercialDocType, CommercialDocStatus[]> = {
  proforma: ['draft', 'sent', 'pending', 'accepted', 'rejected', 'expired', 'converted', 'cancelled'],
  quotation: ['draft', 'sent', 'pending', 'accepted', 'rejected', 'expired', 'converted', 'cancelled'],
  estimate: ['draft', 'sent', 'pending', 'accepted', 'rejected', 'expired', 'converted', 'cancelled'],
  delivery_challan: ['draft', 'sent', 'pending', 'partial_delivered', 'delivered', 'converted', 'cancelled'],
  sales_order: ['draft', 'sent', 'pending', 'accepted', 'partial_delivered', 'delivered', 'converted', 'cancelled'],
  purchase_order: ['draft', 'sent', 'pending', 'accepted', 'partial_delivered', 'delivered', 'converted', 'cancelled'],
};

export const CommercialDocModal: React.FC = () => {
  const {
    activeBusinessId,
    business,
    accounts,
    taxRates,
    products,
    invoiceTemplates,
    activeCommercialModal,
    activeCommercialEdit,
    openCommercialModal,
    nextVoucherNumber,
  } = useBook();

  if (!activeCommercialModal) return null;

  return (
    <CommercialDocModalInner
      key={`${activeCommercialModal}_${activeBusinessId}_${activeCommercialEdit?.id || 'new'}`}
      uid={activeBusinessId}
      docType={activeCommercialModal}
      editDoc={activeCommercialEdit}
      business={business}
      accounts={accounts}
      taxRates={taxRates}
      products={products}
      invoiceTemplates={invoiceTemplates}
      defaultNumber={
        activeCommercialEdit?.docNumber || nextVoucherNumber(activeCommercialModal)
      }
      onClose={() => openCommercialModal(null)}
    />
  );
};

interface InnerProps {
  uid: string;
  docType: CommercialDocType;
  editDoc: CommercialDocument | null;
  business: ReturnType<typeof useBook>['business'];
  accounts: ReturnType<typeof useBook>['accounts'];
  taxRates: ReturnType<typeof useBook>['taxRates'];
  products: ReturnType<typeof useBook>['products'];
  invoiceTemplates: ReturnType<typeof useBook>['invoiceTemplates'];
  defaultNumber: string;
  onClose: () => void;
}

const CommercialDocModalInner: React.FC<InnerProps> = ({
  uid,
  docType,
  editDoc,
  business,
  accounts,
  taxRates,
  products,
  invoiceTemplates,
  defaultNumber,
  onClose,
}) => {
  const { offerMessage } = useBook();
  const currency = business?.currency || 'PKR';
  const isPurchaseOrder = docType === 'purchase_order';
  const activeTaxes = useMemo(() => taxRates.filter((t) => t.isActive), [taxRates]);
  const partyOptions = useMemo(
    () => accounts.filter((a) => isActiveAccount(a) && a.category === (isPurchaseOrder ? 'Suppliers' : 'Customers')),
    [accounts, isPurchaseOrder]
  );

  const [docNumber, setDocNumber] = useState(editDoc?.docNumber || defaultNumber);
  const [date, setDate] = useState(editDoc?.date || todayISO());
  const [validUntil, setValidUntil] = useState(editDoc?.validUntil || todayISO());
  const [poNumber, setPoNumber] = useState(editDoc?.poNumber || '');
  const [partyAccountId, setPartyAccountId] = useState(editDoc?.partyAccountId || '');
  const [status, setStatus] = useState<CommercialDocStatus>(editDoc?.status || 'draft');
  const [templateId, setTemplateId] = useState(
    editDoc?.templateId || business?.defaultTemplateId || ''
  );
  const [termsAndConditions, setTermsAndConditions] = useState(
    editDoc?.termsAndConditions || business?.defaultTerms || ''
  );
  const [narration, setNarration] = useState(editDoc?.narration || '');

  // Delivery Challan fields
  const [vehicleNumber, setVehicleNumber] = useState(editDoc?.vehicleNumber || '');
  const [driverName, setDriverName] = useState(editDoc?.driverName || '');
  const [warehouseName, setWarehouseName] = useState(editDoc?.warehouseName || 'Main Warehouse');
  const [receiverName, setReceiverName] = useState(editDoc?.receiverName || '');

  // Quick Add Customer
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [quickCustName, setQuickCustName] = useState('');
  const [quickCustPhone, setQuickCustPhone] = useState('');

  // Items
  const makeEmptyItem = (): VoucherLineItem => ({
    productId: '',
    name: '',
    itemType: 'product',
    unit: 'Pcs',
    quantity: 1,
    deliveredQty: 1,
    rate: 0,
    discountType: 'percent',
    discountPercent: 0,
    discountAmount: 0,
    taxRateId: '',
    taxName: 'No Tax',
    taxRate: 0,
    taxAmount: 0,
    lineTotal: 0,
  });

  const [items, setItems] = useState<VoucherLineItem[]>(
    editDoc?.items && editDoc.items.length > 0 ? editDoc.items : [makeEmptyItem()]
  );
  const [productSearch, setProductSearch] = useState('');
  const [discountType, setDiscountType] = useState<'percent' | 'fixed'>(
    editDoc?.discountType || 'percent'
  );
  const [discountInput, setDiscountInput] = useState(
    editDoc?.discountType === 'fixed'
      ? String(editDoc.discountAmount || 0)
      : String(editDoc?.discountPercent || 0)
  );
  const [otherChargesInput, setOtherChargesInput] = useState(
    String(editDoc?.otherCharges || 0)
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const recalcRow = (row: VoucherLineItem): VoucherLineItem => {
    const qty = Math.max(0, Number(row.quantity) || 0);
    const rate = Math.max(0, Number(row.rate) || 0);
    const gross = round2(qty * rate);
    const discPct = Math.min(100, Math.max(0, Number(row.discountPercent) || 0));
    const discAmt = round2((gross * discPct) / 100);
    const net = round2(Math.max(0, gross - discAmt));
    const taxAmt = round2((net * (Number(row.taxRate) || 0)) / 100);
    return {
      ...row,
      quantity: qty,
      deliveredQty:
        row.deliveredQty === undefined
          ? qty
          : Math.min(qty, Math.max(0, Number(row.deliveredQty) || 0)),
      rate,
      discountPercent: discPct,
      discountAmount: discAmt,
      taxableAmount: net,
      taxAmount: taxAmt,
      lineTotal: round2(net + taxAmt),
    };
  };

  const updateRow = (idx: number, patch: Partial<VoucherLineItem>) => {
    setItems((prev) => prev.map((r, i) => (i === idx ? recalcRow({ ...r, ...patch }) : r)));
  };

  const handleSelectProduct = (idx: number, prodId: string) => {
    const prod = products.find((p) => p.id === prodId);
    if (!prod) {
      updateRow(idx, { productId: '', itemType: 'service' });
      return;
    }
    const taxObj = activeTaxes.find((t) => t.id === prod.taxRateId);
    updateRow(idx, {
      productId: prod.id,
      itemType: 'product',
      name: prod.name,
      unit: prod.unit || 'Pcs',
      rate: isPurchaseOrder ? prod.purchaseRate : prod.saleRate,
      taxRateId: taxObj?.id || '',
      taxName: taxObj?.name || 'No Tax',
      taxRate: taxObj?.rate || 0,
    });
  };

  const handleSelectTax = (idx: number, taxId: string) => {
    const tr = activeTaxes.find((t) => t.id === taxId);
    updateRow(idx, {
      taxRateId: tr?.id || '',
      taxName: tr?.name || 'No Tax',
      taxRate: tr?.rate || 0,
    });
  };

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
    );
  }, [products, productSearch]);

  const totals = useMemo(() => {
    const subtotal = round2(items.reduce((s, r) => s + r.quantity * r.rate, 0));
    const itemDisc = round2(items.reduce((s, r) => s + r.discountAmount, 0));
    const netAfterItemDisc = round2(Math.max(0, subtotal - itemDisc));

    let invDisc = 0;
    let invDiscPct = 0;
    if (discountType === 'percent') {
      invDiscPct = round2(Math.min(100, Math.max(0, Number(discountInput) || 0)));
      invDisc = round2((netAfterItemDisc * invDiscPct) / 100);
    } else {
      invDisc = round2(Math.min(netAfterItemDisc, Math.max(0, Number(discountInput) || 0)));
      invDiscPct = netAfterItemDisc > 0 ? round2((invDisc / netAfterItemDisc) * 100) : 0;
    }

    const totalDiscount = round2(itemDisc + invDisc);
    const taxableAmount = round2(Math.max(0, subtotal - totalDiscount));
    const taxAmount = round2(items.reduce((s, r) => s + r.taxAmount, 0));
    const otherCharges = round2(Math.max(0, Number(otherChargesInput) || 0));
    const grandTotal = round2(taxableAmount + taxAmount + otherCharges);

    const breakdownMap = new Map<string, TaxBreakdownItem>();
    for (const r of items) {
      if (r.taxRate > 0 && r.taxAmount > 0) {
        const key = `${r.taxName}_${r.taxRate}`;
        const prev = breakdownMap.get(key);
        const rowTaxable = round2(Math.max(0, r.quantity * r.rate - r.discountAmount));
        if (prev) {
          prev.taxableAmount = round2(prev.taxableAmount + rowTaxable);
          prev.taxAmount = round2(prev.taxAmount + r.taxAmount);
        } else {
          breakdownMap.set(key, {
            taxRateId: r.taxRateId || '',
            taxName: r.taxName || `Tax ${r.taxRate}%`,
            rate: r.taxRate,
            taxMode: 'exclusive',
            taxableAmount: rowTaxable,
            taxAmount: r.taxAmount,
          });
        }
      }
    }

    return {
      subtotal,
      itemDisc,
      invDisc,
      invDiscPct,
      totalDiscount,
      taxableAmount,
      taxAmount,
      otherCharges,
      grandTotal,
      taxBreakdown: Array.from(breakdownMap.values()),
    };
  }, [items, discountType, discountInput, otherChargesInput]);

  const handleQuickAddParty = async () => {
    if (!uid || !quickCustName.trim()) return;
    const acc = await createAccount(uid, {
      name: quickCustName.trim(),
      category: isPurchaseOrder ? 'Suppliers' : 'Customers',
      openingBalance: 0,
      openingType: isPurchaseOrder ? 'Cr' : 'Dr',
      phone: quickCustPhone.trim(),
    });
    setPartyAccountId(acc.id);
    setQuickCustName('');
    setQuickCustPhone('');
    setQuickCustOpen(false);
  };

  const buildPayloadAndSave = async (): Promise<CommercialDocument | null> => {
    if (!uid || !business) return null;
    setError(null);
    const validItems = items.filter((it) => it.name.trim() && it.quantity > 0);
    if (validItems.length === 0) {
      setError('Add at least one item or service with quantity > 0.');
      return null;
    }

    let resolvedStatus = status;
    if (docType === 'delivery_challan' && status !== 'draft' && status !== 'cancelled' && status !== 'converted') {
      const totalOrdered = validItems.reduce((s, r) => s + r.quantity, 0);
      const totalDelivered = validItems.reduce(
        (s, r) => s + (r.deliveredQty ?? r.quantity),
        0
      );
      if (totalDelivered > 0 && totalDelivered < totalOrdered) {
        resolvedStatus = 'partial_delivered';
      } else if (totalDelivered >= totalOrdered && totalOrdered > 0) {
        resolvedStatus = 'delivered';
      }
    }

    const partyAccount = accounts.find((a) => a.id === partyAccountId) || null;
    return await saveCommercialDocument(uid, {
      id: editDoc?.id,
      docType,
      docNumber: docNumber.trim(),
      date,
      validUntil,
      poNumber: poNumber.trim(),
      partyAccount,
      items: validItems,
      subtotal: totals.subtotal,
      itemDiscountTotal: totals.itemDisc,
      invoiceDiscountAmount: totals.invDisc,
      discountAmount: totals.totalDiscount,
      discountType,
      discountPercent: totals.invDiscPct,
      taxAmount: totals.taxAmount,
      taxEnabled: totals.taxAmount > 0,
      taxScope: 'item',
      taxMode: 'exclusive',
      taxRatePercent:
        totals.taxableAmount > 0 ? round2((totals.taxAmount / totals.taxableAmount) * 100) : 0,
      taxableAmount: totals.taxableAmount,
      taxBreakdown: totals.taxBreakdown,
      otherCharges: totals.otherCharges,
      otherChargeLabel: totals.otherCharges > 0 ? 'Delivery / Other Charges' : '',
      grandTotal: totals.grandTotal,
      status: resolvedStatus,
      vehicleNumber: docType === 'delivery_challan' ? vehicleNumber : '',
      driverName: docType === 'delivery_challan' ? driverName : '',
      warehouseName: docType === 'delivery_challan' ? warehouseName : '',
      receiverName: docType === 'delivery_challan' ? receiverName : '',
      templateId,
      termsAndConditions,
      narration,
      business,
    });
  };

  const handleSave = async (downloadPdf: boolean) => {
    setSaving(true);
    try {
      const saved = await buildPayloadAndSave();
      if (!saved) return;
      if (downloadPdf) {
        const tpl = invoiceTemplates.find((t) => t.id === templateId) || null;
        exportCommercialDocPDF(saved, business, tpl);
      }
      offerMessage({ document: saved });
      onClose();
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to save document.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConvertToSales = async () => {
    if (!uid || !business) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await buildPayloadAndSave();
      if (!saved) return;
      const inv = await convertCommercialDocToSalesInvoice(uid, saved, {
        accounts,
        products,
        business,
        asDraft: false,
      });
      setInfoMsg(`Converted to Sales Invoice #${inv.voucherNumber}!`);
      setTimeout(() => onClose(), 800);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to convert to Sales Invoice.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConvertToPurchase = async () => {
    if (!uid || !business) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await buildPayloadAndSave();
      if (!saved) return;
      const bill = await convertPurchaseOrderToPurchaseBill(uid, saved, {
        accounts,
        products,
        business,
        asDraft: false,
      });
      setInfoMsg(`Converted to Purchase Bill #${bill.voucherNumber}!`);
      setTimeout(() => onClose(), 800);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to convert to Purchase Bill.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConvertEstimateToQuote = async () => {
    if (!uid || !business || docType !== 'estimate') return;
    setSaving(true);
    setError(null);
    try {
      const saved = await buildPayloadAndSave();
      if (!saved) return;
      const q = await convertEstimateToQuotation(uid, saved, accounts, business);
      setInfoMsg(`Converted to Quotation #${q.docNumber}!`);
      setTimeout(() => onClose(), 800);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to convert Estimate.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-md w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Green Book Keeper Header */}
        <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm font-bold">
              {editDoc ? `Edit ${DOC_LABELS[docType]}` : `New ${DOC_LABELS[docType]}`}
            </h3>
            <p className="text-[11px] text-emerald-100">
              {isPurchaseOrder
                ? 'Non-posting Purchase Order — convert to Purchase Bill in 1 click'
                : 'Non-posting commercial document — convert to Sales Invoice in 1 click'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 hover:bg-white/15 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded p-2.5">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="bg-emerald-50 border border-emerald-200 text-[#087C46] text-xs rounded p-2.5 font-semibold">
              {infoMsg}
            </div>
          )}

          {/* Header Metadata */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Doc #</label>
              <input
                type="text"
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {docType === 'delivery_challan' ? 'Delivery Date' : 'Valid Until'}
              </label>
              <input
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as CommercialDocStatus)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm bg-white capitalize"
              >
                {STATUS_OPTIONS[docType].map((st) => (
                  <option key={st} value={st}>
                    {st.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">PO / Ref #</label>
              <input
                type="text"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                placeholder="Optional"
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
              />
            </div>
          </div>

          {/* Party Selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-600">
                  {isPurchaseOrder ? 'Supplier / Vendor' : 'Customer'}
                </label>
                <button
                  type="button"
                  onClick={() => setQuickCustOpen((v) => !v)}
                  className="text-[11px] font-semibold text-[#087C46] flex items-center gap-1 cursor-pointer"
                >
                  <UserPlus className="w-3 h-3" />{' '}
                  {isPurchaseOrder ? 'Quick Add Supplier' : 'Quick Add Customer'}
                </button>
              </div>
              <select
                value={partyAccountId}
                onChange={(e) => setPartyAccountId(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm bg-white"
              >
                <option value="">
                  {isPurchaseOrder ? '-- Select Supplier --' : '-- Walk-in / General Customer --'}
                </option>
                {partyOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                PDF Template
              </label>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm bg-white"
              >
                <option value="">Classic Green (Default)</option>
                {invoiceTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.paperSize === 'receipt_80mm' ? '80mm' : 'A4'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {quickCustOpen && (
            <div className="bg-emerald-50 border border-emerald-200 rounded p-2.5 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={quickCustName}
                onChange={(e) => setQuickCustName(e.target.value)}
                placeholder={isPurchaseOrder ? 'Supplier Name *' : 'Customer Name *'}
                className="flex-1 min-w-[140px] border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
              />
              <input
                type="text"
                value={quickCustPhone}
                onChange={(e) => setQuickCustPhone(e.target.value)}
                placeholder="Phone"
                className="w-36 border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
              />
              <button
                type="button"
                onClick={handleQuickAddParty}
                className="px-3 py-1.5 bg-[#087C46] text-white rounded text-xs font-semibold cursor-pointer"
              >
                {isPurchaseOrder ? 'Save Supplier' : 'Save Customer'}
              </button>
            </div>
          )}

          {/* Delivery Challan Dispatch Details */}
          {docType === 'delivery_challan' && (
            <div className="bg-slate-50 border border-slate-200 rounded p-3 space-y-2">
              <div className="text-xs font-bold text-[#087C46] flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5" /> Dispatch &amp; Logistics Details
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value)}
                  placeholder="Vehicle / Plate #"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                />
                <input
                  type="text"
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder="Driver Name"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                />
                <input
                  type="text"
                  value={warehouseName}
                  onChange={(e) => setWarehouseName(e.target.value)}
                  placeholder="Warehouse"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                />
                <input
                  type="text"
                  value={receiverName}
                  onChange={(e) => setReceiverName(e.target.value)}
                  placeholder="Receiver Name"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                />
              </div>
            </div>
          )}

          {/* Line Items Table */}
          <div className="border border-slate-200 rounded overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">Line Items &amp; Services</span>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Filter catalog..."
                    className="pl-7 pr-2 py-1 text-xs border border-slate-300 rounded bg-white w-36"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setItems((prev) => [...prev, makeEmptyItem()])}
                  className="text-xs font-semibold text-[#087C46] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Row
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5 text-left">Product / Service</th>
                    <th className="px-2 py-1.5 text-right w-20">Qty</th>
                    {docType === 'delivery_challan' && (
                      <th className="px-2 py-1.5 text-right w-20">Delivered</th>
                    )}
                    <th className="px-2 py-1.5 text-left w-16">Unit</th>
                    <th className="px-2 py-1.5 text-right w-24">Rate</th>
                    <th className="px-2 py-1.5 text-right w-16">Disc %</th>
                    <th className="px-2 py-1.5 text-left w-28">Tax</th>
                    <th className="px-2 py-1.5 text-right w-24">Total</th>
                    <th className="px-2 py-1.5 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((row, idx) => (
                    <tr key={idx}>
                      <td className="p-1.5 space-y-1">
                        <select
                          value={row.productId}
                          onChange={(e) => handleSelectProduct(idx, e.target.value)}
                          className="w-full border border-slate-300 rounded px-1.5 py-1 text-xs bg-white"
                        >
                          <option value="">-- Custom Item / Service --</option>
                          {filteredProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatNumber(isPurchaseOrder ? p.purchaseRate : p.saleRate)})
                            </option>
                          ))}
                        </select>
                        {!row.productId && (
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) => updateRow(idx, { name: e.target.value })}
                            placeholder="Enter item or service name *"
                            className="w-full border border-slate-300 rounded px-2 py-1 text-xs"
                          />
                        )}
                      </td>
                      <td className="p-1.5">
                        <NumericInput
                          min={0}
                          value={row.quantity}
                          onChangeNumber={(val) => updateRow(idx, { quantity: val })}
                          placeholder="0"
                          className="w-full border border-slate-300 rounded px-1.5 py-1 text-right font-mono-num"
                        />
                      </td>
                      {docType === 'delivery_challan' && (
                        <td className="p-1.5">
                          <NumericInput
                            min={0}
                            value={row.deliveredQty ?? row.quantity}
                            onChangeNumber={(val) => updateRow(idx, { deliveredQty: val })}
                            placeholder="0"
                            className="w-full border border-emerald-300 rounded px-1.5 py-1 text-right font-mono-num bg-emerald-50/40"
                          />
                        </td>
                      )}
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.unit}
                          onChange={(e) => updateRow(idx, { unit: e.target.value })}
                          className="w-full border border-slate-300 rounded px-1.5 py-1"
                        />
                      </td>
                      <td className="p-1.5">
                        <NumericInput
                          min={0}
                          value={row.rate}
                          onChangeNumber={(val) => updateRow(idx, { rate: val })}
                          placeholder="0.00"
                          className="w-full border border-slate-300 rounded px-1.5 py-1 text-right font-mono-num"
                        />
                      </td>
                      <td className="p-1.5">
                        <NumericInput
                          min={0}
                          max={100}
                          value={row.discountPercent}
                          onChangeNumber={(val) => updateRow(idx, { discountPercent: val })}
                          placeholder="0"
                          className="w-full border border-slate-300 rounded px-1.5 py-1 text-right font-mono-num"
                        />
                      </td>
                      <td className="p-1.5">
                        <select
                          value={row.taxRateId}
                          onChange={(e) => handleSelectTax(idx, e.target.value)}
                          className="w-full border border-slate-300 rounded px-1 py-1 bg-white"
                        >
                          <option value="">No Tax (0%)</option>
                          {activeTaxes.map((tr) => (
                            <option key={tr.id} value={tr.id}>
                              {tr.name} ({tr.rate}%)
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1.5 text-right font-mono-num font-bold">
                        {formatNumber(row.lineTotal)}
                      </td>
                      <td className="p-1.5 text-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-red-500 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Discount, Charges, Terms & Totals */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Invoice Discount ({discountType === 'percent' ? '%' : currency})
                  </label>
                  <div className="flex gap-1">
                    <select
                      value={discountType}
                      onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed')}
                      className="border border-slate-300 rounded px-1.5 py-1 bg-white"
                    >
                      <option value="percent">%</option>
                      <option value="fixed">{currency}</option>
                    </select>
                    <NumericInput
                      min={0}
                      max={discountType === 'percent' ? 100 : undefined}
                      value={discountInput}
                      onValueChange={(raw) => setDiscountInput(raw)}
                      placeholder="0"
                      className="w-full border border-slate-300 rounded px-2 py-1 font-mono-num"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Other / Shipping Charges
                  </label>
                  <NumericInput
                    min={0}
                    value={otherChargesInput}
                    onValueChange={(raw) => setOtherChargesInput(raw)}
                    placeholder="0.00"
                    className="w-full border border-slate-300 rounded px-2 py-1 font-mono-num"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Narration / Notes</label>
                <input
                  type="text"
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Terms &amp; Conditions
                </label>
                <textarea
                  rows={2}
                  value={termsAndConditions}
                  onChange={(e) => setTermsAndConditions(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>

            <div className="bg-[#F5F8F6] border border-slate-200 rounded p-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal</span>
                <span className="font-mono-num">{formatCurrency(totals.subtotal, currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Total Discount</span>
                <span className="font-mono-num text-red-600">
                  - {formatCurrency(totals.totalDiscount, currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Taxable Amount</span>
                <span className="font-mono-num">
                  {formatCurrency(totals.taxableAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Tax</span>
                <span className="font-mono-num">{formatCurrency(totals.taxAmount, currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Other Charges</span>
                <span className="font-mono-num">
                  {formatCurrency(totals.otherCharges, currency)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-300 text-sm font-bold text-[#087C46]">
                <span>Grand Total</span>
                <span className="font-mono-num">{formatCurrency(totals.grandTotal, currency)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="bg-slate-50 border-t border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {docType === 'estimate' && editDoc?.status !== 'converted' && (
              <button
                type="button"
                disabled={saving}
                onClick={handleConvertEstimateToQuote}
                className="px-3 py-1.5 border border-blue-300 bg-blue-50 text-blue-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <ArrowRightCircle className="w-3.5 h-3.5" /> Convert → Quotation
              </button>
            )}
            {editDoc?.status !== 'converted' && (
              <button
                type="button"
                disabled={saving}
                onClick={isPurchaseOrder ? handleConvertToPurchase : handleConvertToSales}
                className="px-3 py-1.5 bg-emerald-50 border border-[#087C46] text-[#087C46] hover:bg-emerald-100 rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <ArrowRightCircle className="w-3.5 h-3.5" />{' '}
                {isPurchaseOrder ? 'Convert → Purchase Bill' : 'Convert → Sales Invoice'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(true)}
              className="px-3 py-1.5 border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" /> Save &amp; PDF
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(false)}
              className="px-4 py-1.5 bg-[#087C46] hover:bg-[#066237] text-white rounded text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Document'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import { isActiveAccount } from '../lib/chartOfAccounts';
import {
  ArrowRightCircle,
  FileDown,
  Search,
  Trash2,
} from 'lucide-react';
import { useBook } from '../context/BookContext';
import { formatNumber } from '../lib/accountingEngine';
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
import {
  ENTRY_CHIP,
  ENTRY_INPUT,
  EntryAddCard,
  EntryDate,
  EntryRow,
  EntryScreen,
  EntrySection,
  EntryTotal,
} from './EntryScreen';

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

  const partyLabel = isPurchaseOrder ? 'Supplier' : 'Customer';
  const totalLabel = currency === 'PKR' ? 'Total (Rs=)' : `Total (${currency}=)`;
  const convertButton =
    'px-3 py-2 border rounded-full text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer';
  const money = (label: string, amount: number, className = '') => (
    <EntryRow label={label}>
      <span className={`text-[15px] font-mono-num ${className}`}>{formatNumber(amount)}</span>
    </EntryRow>
  );
  const textRow = (label: string, value: string, onChange: (v: string) => void) => (
    <EntryRow label={label}>
      <input value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={ENTRY_INPUT} />
    </EntryRow>
  );

  return (
    <EntryScreen
      title={editDoc ? `Edit ${DOC_LABELS[docType]}` : `New ${DOC_LABELS[docType]}`}
      onClose={onClose}
      onSave={() => handleSave(false)}
      saving={saving}
      error={error}
      bottomBar={
        <>
          {docType === 'estimate' && editDoc?.status !== 'converted' && (
            <button
              type="button"
              disabled={saving}
              onClick={handleConvertEstimateToQuote}
              className={`${convertButton} border-blue-300 bg-blue-50 text-blue-700`}
            >
              <ArrowRightCircle className="w-3.5 h-3.5" /> Convert → Quotation
            </button>
          )}
          {editDoc?.status !== 'converted' && (
            <button
              type="button"
              disabled={saving}
              onClick={isPurchaseOrder ? handleConvertToPurchase : handleConvertToSales}
              className={`${convertButton} border-[#087C46] bg-emerald-50 text-[#087C46]`}
            >
              <ArrowRightCircle className="w-3.5 h-3.5" />
              {isPurchaseOrder ? 'Convert → Purchase Bill' : 'Convert → Sales Invoice'}
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            className={`${convertButton} border-slate-300 bg-white text-slate-700`}
          >
            <FileDown className="w-3.5 h-3.5" /> Save &amp; PDF
          </button>
        </>
      }
    >
      {infoMsg && (
        <div className="mx-3 sm:mx-4 mt-3 bg-emerald-50 border border-emerald-200 text-[#087C46] text-xs rounded-lg p-2.5 font-semibold">
          {infoMsg}
        </div>
      )}

      <EntrySection first>
        {textRow(`${DOC_LABELS[docType]} No.`, docNumber, setDocNumber)}
        <EntryRow label="Date">
          <EntryDate label="Date" value={date} onChange={setDate} />
        </EntryRow>
        <EntryRow label={docType === 'delivery_challan' ? 'Delivery Date' : 'Valid Until'}>
          <EntryDate
            label={docType === 'delivery_challan' ? 'Delivery Date' : 'Valid Until'}
            value={validUntil}
            onChange={setValidUntil}
          />
        </EntryRow>
        <EntryRow label="Status">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as CommercialDocStatus)}
            aria-label="Status"
            className={`${ENTRY_INPUT} capitalize`}
          >
            {STATUS_OPTIONS[docType].map((st) => (
              <option key={st} value={st}>
                {st.replace('_', ' ')}
              </option>
            ))}
          </select>
        </EntryRow>
        {textRow('PO / Ref No.', poNumber, setPoNumber)}
      </EntrySection>

      <EntrySection>
        <EntryRow label={partyLabel}>
          <div className="flex flex-col items-start gap-1.5">
            <select
              value={partyAccountId}
              onChange={(e) => setPartyAccountId(e.target.value)}
              aria-label={partyLabel}
              className={ENTRY_INPUT}
            >
              <option value="">{isPurchaseOrder ? '-- Select Supplier --' : '-- Walk-in / General Customer --'}</option>
              {partyOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${c.phone})` : ''}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => setQuickCustOpen((v) => !v)} className={ENTRY_CHIP}>
              + Add {partyLabel}
            </button>
          </div>
        </EntryRow>
        {quickCustOpen && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={quickCustName}
              onChange={(e) => setQuickCustName(e.target.value)}
              placeholder={`${partyLabel} Name *`}
              aria-label={`${partyLabel} Name`}
              className="flex-1 min-w-[140px] border border-slate-300 rounded px-2 py-1.5 text-sm bg-white"
            />
            <input
              type="tel"
              value={quickCustPhone}
              onChange={(e) => setQuickCustPhone(e.target.value)}
              placeholder="Phone"
              aria-label="Phone"
              className="w-32 border border-slate-300 rounded px-2 py-1.5 text-sm bg-white"
            />
            <button
              type="button"
              onClick={handleQuickAddParty}
              className="px-3 py-1.5 bg-[#087C46] text-white rounded text-sm font-semibold cursor-pointer"
            >
              Save {partyLabel}
            </button>
          </div>
        )}
        <EntryRow label="PDF Template">
          <select
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            aria-label="PDF Template"
            className={ENTRY_INPUT}
          >
            <option value="">Classic Green (Default)</option>
            {invoiceTemplates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name} ({tpl.paperSize === 'receipt_80mm' ? '80mm' : 'A4'})
              </option>
            ))}
          </select>
        </EntryRow>
        {docType === 'delivery_challan' && (
          <>
            {textRow('Vehicle No.', vehicleNumber, setVehicleNumber)}
            {textRow('Driver Name', driverName, setDriverName)}
            {textRow('Warehouse', warehouseName, setWarehouseName)}
            {textRow('Receiver Name', receiverName, setReceiverName)}
          </>
        )}
      </EntrySection>

      <EntrySection>
        {products.length > 8 && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute start-2 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              placeholder="Filter catalog..."
              aria-label="Filter catalog"
              className="w-full ps-8 pe-2 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>
        )}
        {items.map((row, idx) => (
          <div key={idx} className="border border-slate-200 rounded-lg p-2.5 space-y-2">
            <div className="flex items-center gap-2">
              <select
                value={row.productId}
                onChange={(e) => handleSelectProduct(idx, e.target.value)}
                aria-label={`Item ${idx + 1}`}
                className={ENTRY_INPUT}
              >
                <option value="">-- Custom Item / Service --</option>
                {/* The picked product stays listed even when the filter excludes it. */}
                {products
                  .filter((p) => p.id === row.productId || filteredProducts.includes(p))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatNumber(isPurchaseOrder ? p.purchaseRate : p.saleRate)})
                    </option>
                  ))}
              </select>
              {items.length > 1 && (
                <button
                  type="button"
                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label={`Remove item ${idx + 1}`}
                  className="p-2 text-red-500 hover:text-red-700 shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
            {!row.productId && (
              <input
                type="text"
                value={row.name}
                onChange={(e) => updateRow(idx, { name: e.target.value })}
                placeholder="Enter item or service name *"
                className={ENTRY_INPUT}
              />
            )}
            <div className="grid grid-cols-3 gap-2">
              <label className="text-[11px] text-slate-500">
                Qty
                <NumericInput
                  min={0}
                  value={row.quantity}
                  onChangeNumber={(val) => updateRow(idx, { quantity: val })}
                  className={`${ENTRY_INPUT} font-mono-num`}
                />
              </label>
              <label className="text-[11px] text-slate-500">
                Rate
                <NumericInput
                  min={0}
                  value={row.rate}
                  onChangeNumber={(val) => updateRow(idx, { rate: val })}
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
                  onChangeNumber={(val) => updateRow(idx, { discountPercent: val })}
                  className={`${ENTRY_INPUT} font-mono-num`}
                />
              </label>
              <label className="text-[11px] text-slate-500">
                Unit
                <input
                  type="text"
                  value={row.unit}
                  onChange={(e) => updateRow(idx, { unit: e.target.value })}
                  className={ENTRY_INPUT}
                />
              </label>
              {docType === 'delivery_challan' && (
                <label className="text-[11px] text-slate-500">
                  Delivered
                  <NumericInput
                    min={0}
                    value={row.deliveredQty ?? row.quantity}
                    onChangeNumber={(val) => updateRow(idx, { deliveredQty: val })}
                    className={`${ENTRY_INPUT} font-mono-num`}
                  />
                </label>
              )}
            </div>
            <div className="flex items-end justify-between gap-3">
              <label className="text-[11px] text-slate-500 min-w-0 flex-1">
                Tax
                <select value={row.taxRateId} onChange={(e) => handleSelectTax(idx, e.target.value)} className={ENTRY_INPUT}>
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
        ))}
        <EntryAddCard label="Add Item/Service" onClick={() => setItems((prev) => [...prev, makeEmptyItem()])} />
      </EntrySection>

      <EntrySection>
        {money('Sub Total', totals.subtotal)}
        <EntryRow label="Discount">
          <div className="flex items-center gap-2">
            <select
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed')}
              aria-label="Discount type"
              className="border-b border-slate-200 bg-transparent py-1 text-[15px]"
            >
              <option value="percent">%</option>
              <option value="fixed">{currency}</option>
            </select>
            <NumericInput
              min={0}
              max={discountType === 'percent' ? 100 : undefined}
              value={discountInput}
              onValueChange={(raw) => setDiscountInput(raw)}
              aria-label="Discount"
              className={`${ENTRY_INPUT} font-mono-num`}
            />
          </div>
        </EntryRow>
        <EntryRow label="Other / Shipping Charges">
          <NumericInput
            min={0}
            value={otherChargesInput}
            onValueChange={(raw) => setOtherChargesInput(raw)}
            placeholder="0.00"
            aria-label="Other / Shipping Charges"
            className={`${ENTRY_INPUT} font-mono-num`}
          />
        </EntryRow>
        {totals.totalDiscount > 0 && money('Total Discount', totals.totalDiscount, 'text-red-600')}
        {totals.taxAmount > 0 && (
          <>
            {money('Taxable Amount', totals.taxableAmount)}
            {money('Tax', totals.taxAmount)}
          </>
        )}
        <EntryTotal label={totalLabel}>{formatNumber(totals.grandTotal)}</EntryTotal>
      </EntrySection>

      <EntrySection>
        {textRow('Narration', narration, setNarration)}
        <EntryRow label="Terms & Conditions">
          <textarea
            rows={3}
            value={termsAndConditions}
            onChange={(e) => setTermsAndConditions(e.target.value)}
            aria-label="Terms & Conditions"
            className={`${ENTRY_INPUT} resize-y`}
          />
        </EntryRow>
      </EntrySection>
    </EntryScreen>
  );
};

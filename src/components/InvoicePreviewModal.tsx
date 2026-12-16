import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBackToClose, BackCloses } from '../lib/useBackToClose';
import { useBook, useFormatDate } from '../context/BookContext';
import { canChangeDueDate, confirmPaidMark, DueDatePanel, isMarkedPaid, isPastDue } from './DueDatePanel';
import {
  Check,
  Copy,
  Edit2,
  FileDown,
  History,
  ImagePlus,
  Mail,
  MessageCircle,
  PenTool,
  Share2,
  Printer,
  Receipt,
  Stamp,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { formatCurrency, formatNumber, numberToWords } from '../lib/accountingEngine';
import { canCorrectVoucher } from '../lib/correctVoucher';
import { splitLines } from '../lib/expenseLines';
import { buildInvoiceHistory } from '../lib/invoiceHistory';
import {
  compressImageFileToDataUrl,
  getBusinessLogo,
  getBusinessSignature,
  getBusinessStamp,
  getSignatoryName,
  setBusinessLogo,
  setBusinessSignature,
  setBusinessStamp,
  setSignatoryName,
} from '../lib/brandingStorage';
import {
  buildEmailShareUrl,
  buildVoucherQrPayload,
  exportInvoicePDF,
  exportPaymentReceiptPDF,
  generateQrDataUrl,
  resolveVoucherTitle,
} from '../lib/exportUtils';
import { messageUrl } from '../lib/messageTemplates';
import { useVoucherMessage } from '../lib/useMessageText';
import {
  BusinessProfile,
  InvoiceTemplateConfig,
  InvoiceTemplatePreset,
  PaymentRecord,
  Voucher,
} from '../types/accounting';

interface InvoicePreviewModalProps {
  voucher: Voucher;
  business: BusinessProfile | null;
  payments: PaymentRecord[];
  templates?: InvoiceTemplateConfig[];
  uid: string;
  onClose: () => void;
  onReceivePayment?: (voucher: Voucher) => void;
  /** Edit this entry (opens it in its form; the old one is replaced only when the new one is saved). */
  onEdit?: (voucher: Voucher) => void;
  /** Open the print dialog as soon as the invoice is drawn. */
  autoPrint?: boolean;
}

export const BUILTIN_TEMPLATE_PRESETS: Array<{
  preset: InvoiceTemplatePreset;
  label: string;
  accentColor: string;
  paperSize: 'a4' | 'receipt_80mm';
}> = [
  { preset: 'classic_green', label: 'Classic Green', accentColor: '#087C46', paperSize: 'a4' },
  { preset: 'modern_professional', label: 'Modern Professional', accentColor: '#00A86B', paperSize: 'a4' },
  { preset: 'minimal_white', label: 'Minimal White', accentColor: '#17251D', paperSize: 'a4' },
  { preset: 'corporate', label: 'Corporate', accentColor: '#1E293B', paperSize: 'a4' },
  { preset: 'international_tax', label: 'International Tax Invoice', accentColor: '#087C46', paperSize: 'a4' },
  { preset: 'compact', label: 'Compact 80mm Receipt', accentColor: '#087C46', paperSize: 'receipt_80mm' },
];

export const InvoicePreviewModal: React.FC<InvoicePreviewModalProps> = ({
  voucher,
  business,
  payments,
  templates = [],
  uid,
  onClose,
  onReceivePayment,
  onEdit,
  autoPrint = false,
}) => {
  useBackToClose(onClose);
  useEffect(() => {
    if (!autoPrint) return;
    const timer = setTimeout(() => window.print(), 400);
    return () => clearTimeout(timer);
  }, [autoPrint]);
  const formatDate = useFormatDate();
  const currency = business?.currency || 'PKR';
  const [logoUrl, setLogoUrl] = useState<string>(() => getBusinessLogo(uid));
  const [sigUrl, setSigUrl] = useState<string>(() => getBusinessSignature(uid));
  const [stampUrl, setStampUrl] = useState<string>(() => getBusinessStamp(uid));
  const [signatory, setSignatory] = useState<string>(() =>
    voucher.signatureName || getSignatoryName(uid, business?.ownerName || '')
  );
  const [copiedWa, setCopiedWa] = useState(false);
  const voucherMessage = useVoucherMessage();
  const [sigPadOpen, setSigPadOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const { can, accounts } = useBook();
  const [dueOpen, setDueOpen] = useState(false);
  const mayChangeDue = canChangeDueDate(voucher, can);
  const isOverdueNow = isPastDue(voucher);

  const qrUrl = useMemo(
    () => generateQrDataUrl(buildVoucherQrPayload(voucher, business), 120),
    [voucher, business]
  );

  const initialTemplateId = voucher.templateId || business?.defaultTemplateId || '';
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>(
    initialTemplateId || 'preset:classic_green'
  );
  const [paperSizeOverride, setPaperSizeOverride] = useState<'a4' | 'receipt_80mm'>('a4');

  const activeTemplate: InvoiceTemplateConfig | null = useMemo(() => {
    if (!selectedTemplateKey.startsWith('preset:')) {
      const saved = templates.find((t) => t.id === selectedTemplateKey);
      if (saved) return { ...saved, paperSize: paperSizeOverride || saved.paperSize };
    }
    const presetName = (selectedTemplateKey.replace('preset:', '') || 'classic_green') as InvoiceTemplatePreset;
    const presetMeta =
      BUILTIN_TEMPLATE_PRESETS.find((p) => p.preset === presetName) || BUILTIN_TEMPLATE_PRESETS[0];
    return {
      id: selectedTemplateKey,
      userId: uid,
      name: presetMeta.label,
      preset: presetMeta.preset,
      accentColor: presetMeta.accentColor,
      fontStyle: 'sans',
      paperSize: paperSizeOverride,
      invoiceTitle:
        presetMeta.preset === 'international_tax'
          ? 'TAX INVOICE'
          : voucher.voucherType === 'credit_note'
            ? 'CREDIT NOTE'
            : voucher.voucherType === 'debit_note'
              ? 'DEBIT NOTE'
              : voucher.voucherType === 'purchase'
                ? 'PURCHASE INVOICE'
                : 'SALES INVOICE',
      footerNote: business?.invoiceFooter || '',
      termsAndConditions: voucher.termsAndConditions || business?.defaultTerms || '',
      bankPaymentDetails: business?.bankDetails || '',
      showLogo: true,
      showSignature: true,
      showTaxBreakdown: true,
      showAmountInWords: true,
      showPaymentHistory: true,
      isDefault: false,
    };
  }, [selectedTemplateKey, templates, uid, paperSizeOverride, voucher.voucherType, voucher.termsAndConditions, business]);

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const stampInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);

  const voucherPayments = useMemo(() => {
    const matched = payments.filter(
      (p) => p.voucherId === voucher.id || p.linkedVoucherId === voucher.id
    );
    if (matched.length > 0) return matched;
    if (voucher.paidAmount > 0 && voucher.status !== 'draft' && voucher.status !== 'cancelled') {
      return [
        {
          id: 'initial',
          userId: uid,
          voucherId: voucher.id,
          voucherNumber: voucher.voucherNumber,
          date: voucher.date,
          amount: voucher.paidAmount,
          paymentMethod: voucher.paymentMethod || 'Cash',
          paymentAccountName: voucher.paymentAccountName || 'Cash-in-Hand',
          reference: voucher.paymentReference || '',
        } as PaymentRecord,
      ];
    }
    return [];
  }, [payments, voucher, uid]);

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 160);
      setBusinessLogo(uid, dataUrl);
      setLogoUrl(dataUrl);
    } catch {
      // ignore invalid image
    }
    e.target.value = '';
  };

  const handleUploadStamp = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 160);
      setBusinessStamp(uid, dataUrl);
      setStampUrl(dataUrl);
    } catch {
      // ignore invalid image
    }
    e.target.value = '';
  };

  const handleCopyWhatsApp = async () => {
    try {
      const text = voucherMessage(voucher);
      await navigator.clipboard.writeText(text);
      setCopiedWa(true);
      setTimeout(() => setCopiedWa(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleSigPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#0f172a';
  };

  const handleSigPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handleSigPointerUp = () => {
    isDrawingRef.current = false;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const saveCanvasSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    setBusinessSignature(uid, dataUrl);
    setSigUrl(dataUrl);
    setSignatoryName(uid, signatory.trim());
    setSigPadOpen(false);
  };

  const message = voucherMessage(voucher);
  const party = accounts.find((a) => a.id === voucher.partyAccountId);
  const waUrl = messageUrl('whatsapp', party?.whatsappNumber || party?.phone || voucher.customerPhone, message);
  const mailUrl = buildEmailShareUrl(voucher, business, undefined, message);
  const initials =
    (business?.businessName || 'HP')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'HP';

  // Payments, receipts and transfers are settled by themselves: "paid" and "remaining" say nothing on them.
  const isMoneyVoucher = ['payment', 'receipt', 'contra', 'journal'].includes(voucher.voucherType);
  const isMinimal = activeTemplate?.preset === 'minimal_white';
  const accentColor = activeTemplate?.accentColor || '#087C46';
  const fontClass =
    activeTemplate?.fontStyle === 'serif'
      ? 'font-serif'
      : activeTemplate?.fontStyle === 'mono'
        ? 'font-mono'
        : '';

  return (
    <div className="invoice-preview fixed inset-0 z-[70] bg-black/60 flex items-center justify-center sm:p-4">
      <div className="bg-white w-full h-full sm:h-auto sm:max-h-[94vh] sm:max-w-3xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        {/* Top Modal Header + Template Switcher */}
        <div className="bg-gradient-to-br from-[#064E2E] to-[#087C46] text-white px-3 sm:px-5 pt-2.5 pb-3 space-y-2.5 shrink-0 print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Preview"
              className="w-10 h-10 -ms-2 rounded-full flex items-center justify-center hover:bg-white/15 shrink-0 cursor-pointer"
            >
              <X className="w-6 h-6" strokeWidth={2.5} />
            </button>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm sm:text-base font-bold leading-tight">
              {voucher.voucherType === 'sales' ? activeTemplate?.invoiceTitle || 'Invoice Preview' : resolveVoucherTitle(voucher)} — <span className="whitespace-nowrap">#{voucher.voucherNumber}</span>
            </h3>
            <p className="text-[11px] text-emerald-100 truncate">
              {voucher.partyName || 'Cash Sale'} · {formatDate(voucher.date)}
            </p>
          </div>
            <div className="text-end shrink-0">
              <div className="text-[11px] text-emerald-100">Total</div>
              <div className="text-base sm:text-xl font-bold tabular-nums">{formatCurrency(voucher.grandTotal, currency)}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedTemplateKey}
              onChange={(e) => {
                const v = e.target.value;
                setSelectedTemplateKey(v);
                if (v === 'preset:compact') setPaperSizeOverride('receipt_80mm');
                else if (!v.startsWith('preset:')) {
                  const found = templates.find((t) => t.id === v);
                  if (found) setPaperSizeOverride(found.paperSize);
                } else {
                  setPaperSizeOverride('a4');
                }
              }}
              aria-label="Template"
              className="flex-1 sm:flex-none min-w-0 min-h-[36px] bg-white/15 border border-white/25 text-white text-xs rounded-xl px-3 outline-none"
            >
              {templates.length > 0 && (
                <optgroup label="Saved Custom Templates" className="text-slate-900">
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Standard Templates" className="text-slate-900">
                {BUILTIN_TEMPLATE_PRESETS.map((p) => (
                  <option key={p.preset} value={`preset:${p.preset}`}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            </select>

            <div className="flex shrink-0 bg-white/15 rounded-xl p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setPaperSizeOverride('a4')}
                className={`min-h-[32px] px-3.5 rounded-lg cursor-pointer ${
                  paperSizeOverride === 'a4' ? 'bg-white text-[#087C46] font-bold' : 'text-white'
                }`}
              >
                A4
              </button>
              <button
                type="button"
                onClick={() => setPaperSizeOverride('receipt_80mm')}
                className={`min-h-[32px] px-3.5 rounded-lg cursor-pointer ${
                  paperSizeOverride === 'receipt_80mm' ? 'bg-white text-[#087C46] font-bold' : 'text-white'
                }`}
              >
                80mm
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Invoice Document Sheet */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 bg-slate-100 print:bg-white print:p-0">
          <div
            className={`paper bg-white border border-slate-200 rounded-2xl print:rounded-none shadow-sm overflow-hidden mx-auto ${fontClass} ${
              paperSizeOverride === 'receipt_80mm' ? 'max-w-[320px]' : 'max-w-2xl'
            }`}
          >
            {/* Invoice Banner Header */}
            <div
              className="p-4 sm:p-5 flex items-start justify-between gap-3"
              style={
                isMinimal
                  ? { backgroundColor: '#F8FAFC', color: '#17251D', borderBottom: `2px solid ${accentColor}` }
                  : { backgroundColor: accentColor, color: '#FFFFFF' }
              }
            >
              <div className="flex items-center gap-3 min-w-0">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleUploadLogo}
                  className="hidden"
                />
                {activeTemplate?.showLogo !== false && (
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    title="Upload Business Logo"
                    className="w-12 h-12 rounded-lg bg-white text-[#087C46] flex items-center justify-center shrink-0 overflow-hidden border border-slate-200 hover:brightness-95 cursor-pointer"
                  >
                    {logoUrl ? (
                      <img src={logoUrl} alt="Business Logo" className="w-full h-full object-contain p-1" />
                    ) : (
                      <div className="flex flex-col items-center">
                        <span className="text-sm font-bold leading-none">{initials}</span>
                        <span className="text-[9px] text-slate-500 mt-0.5 flex items-center gap-0.5 print:hidden">
                          <ImagePlus className="w-2.5 h-2.5" /> Logo
                        </span>
                      </div>
                    )}
                  </button>
                )}
                <div className="min-w-0">
                  <h4 className="text-base font-bold truncate">
                    {business?.businessName || 'BOOK GENIUS'}
                  </h4>
                  <div className={`text-[11px] space-y-0.5 ${isMinimal ? 'text-slate-600' : 'text-white/90'}`}>
                    {(business?.address || business?.city || business?.country) && (
                      <div className="truncate">
                        {[business?.address, business?.city, business?.country].filter(Boolean).join(', ')}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-3">
                      {business?.phone && <span>Tel: {business.phone}</span>}
                      {business?.email && <span>{business.email}</span>}
                      {business?.website && <span>{business.website}</span>}
                      {business?.ntn && <span>Tax ID: {business.ntn}</span>}
                      {business?.strn && <span>VAT/STRN: {business.strn}</span>}
                    </div>
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="text-xs font-bold uppercase tracking-wider opacity-90">
                  {voucher.voucherType === 'sales' ? activeTemplate?.invoiceTitle || 'INVOICE' : resolveVoucherTitle(voucher)}
                </div>
                <div className="text-base font-bold font-mono-num">
                  #{voucher.voucherNumber}
                </div>
                <span
                  className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    voucher.status === 'paid' || (isMoneyVoucher && voucher.status === 'posted')
                      ? 'bg-[#6AD3A7] text-black'
                      : voucher.status === 'partial'
                        ? 'bg-amber-300 text-black'
                        : voucher.status === 'draft'
                          ? 'bg-slate-200 text-slate-800'
                          : voucher.status === 'cancelled'
                            ? 'bg-red-200 text-red-900'
                            : 'bg-red-100 text-red-800'
                  }`}
                >
                  {voucher.workflowStatus || voucher.status}
                </span>
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-4 text-xs">
              {/* Customer & Invoice Metadata */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-slate-50 p-3 min-w-0 break-words">
                  <div className="text-[11px] font-bold uppercase mb-1" style={{ color: accentColor }}>
                    {voucher.voucherType === 'purchase' || voucher.voucherType === 'debit_note'
                      ? 'Supplier / Vendor'
                      : voucher.voucherType === 'payment'
                        ? 'Paid To'
                        : voucher.voucherType === 'receipt'
                          ? 'Received From'
                          : 'Bill To'}
                  </div>
                  <div className="text-sm font-bold text-slate-900">
                    {voucher.partyName || 'Cash Sale'}
                  </div>
                  {voucher.customerPhone && <div className="text-slate-600">Phone: {voucher.customerPhone}</div>}
                  {voucher.customerAddress && <div className="text-slate-600">{voucher.customerAddress}</div>}
                  {voucher.customerNtn && <div className="text-slate-600">Tax ID / NTN: {voucher.customerNtn}</div>}
                </div>
                <div className="rounded-xl bg-slate-50 p-3 min-w-0 text-right space-y-1">
                  <div>
                    <span className="text-slate-500">Date: </span>
                    <span className="font-semibold text-slate-900">{formatDate(voucher.date)}</span>
                  </div>
                  {voucher.dueDate && (
                    <div>
                      <span className="text-slate-500">Due Date: </span>
                      <span className="font-semibold text-slate-900">{formatDate(voucher.dueDate)}</span>
                    </div>
                  )}
                  {voucher.poNumber && (
                    <div>
                      <span className="text-slate-500">PO / Ref #: </span>
                      <span className="font-semibold text-slate-900">{voucher.poNumber}</span>
                    </div>
                  )}
                  {voucher.linkedInvoiceNumber && (
                    <div>
                      <span className="text-slate-500">Original Invoice: </span>
                      <span className="font-semibold text-slate-900">#{voucher.linkedInvoiceNumber}</span>
                    </div>
                  )}
                  {voucher.paymentMethod && (
                    <div>
                      <span className="text-slate-500">Method: </span>
                      <span className="font-semibold" style={{ color: accentColor }}>
                        {voucher.paymentMethod}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* An expense with several items */}
              {splitLines(voucher).length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs" data-testid="expense-preview">
                    <thead className="bg-[#F0F2F5]" style={{ color: accentColor }}>
                      <tr>
                        <th className="px-3 py-1.5 text-left">Expense</th>
                        <th className="px-3 py-1.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {splitLines(voucher).map((l, i) => (
                        <tr key={i}>
                          <td className="px-3 py-1.5">{l.accountName}</td>
                          <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(l.debit, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Line Items Table */}
              {voucher.items && voucher.items.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F0F2F5]" style={{ color: accentColor }}>
                      <tr>
                        <th className="px-2.5 py-2 text-left font-bold">Item / Service</th>
                        <th className="px-2 py-2 text-right font-bold">Qty</th>
                        <th className="px-2 py-2 text-right font-bold">Rate</th>
                        {paperSizeOverride !== 'receipt_80mm' && (
                          <>
                            <th className="px-2 py-2 text-right font-bold">Disc</th>
                            <th className="px-2 py-2 text-right font-bold">Tax</th>
                          </>
                        )}
                        <th className="px-2.5 py-2 text-right font-bold">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {voucher.items.map((it, idx) => (
                        <tr key={idx}>
                          <td className="px-2.5 py-2 font-medium text-slate-900">{it.name}</td>
                          <td className="px-2 py-2 text-right font-mono-num whitespace-nowrap">
                            {it.quantity} {it.unit}
                          </td>
                          <td className="px-2 py-2 text-right font-mono-num">{formatNumber(it.rate)}</td>
                          {paperSizeOverride !== 'receipt_80mm' && (
                            <>
                              <td className="px-2 py-2 text-right font-mono-num text-red-600">
                                {it.discountAmount > 0 ? `-${formatNumber(it.discountAmount)}` : '-'}
                              </td>
                              <td className="px-2 py-2 text-right font-mono-num">
                                {it.taxRate > 0 ? `${it.taxRate}%` : '-'}
                              </td>
                            </>
                          )}
                          <td className="px-2.5 py-2 text-right font-mono-num font-semibold text-slate-900">
                            {formatNumber(it.lineTotal)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Tax Breakdown + Summary Totals Grid */}
              <div className={`grid gap-4 items-start ${paperSizeOverride === 'receipt_80mm' ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
                <div className="empty:hidden">
                  {activeTemplate?.showTaxBreakdown !== false && voucher.taxBreakdown && voucher.taxBreakdown.length > 0 && (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="bg-[#F0F2F5] px-2.5 py-1.5 font-bold text-[11px]" style={{ color: accentColor }}>
                        Tax Breakdown ({voucher.taxMode === 'inclusive' ? 'Tax-Inclusive' : 'Tax-Exclusive'})
                      </div>
                      <table className="w-full text-[11px]">
                        <thead className="border-b border-slate-100 text-slate-500">
                          <tr>
                            <th className="px-2 py-1 text-left">Tax</th>
                            <th className="px-2 py-1 text-right">Taxable</th>
                            <th className="px-2 py-1 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {voucher.taxBreakdown.map((tb, idx) => (
                            <tr key={idx}>
                              <td className="px-2 py-1 font-medium">
                                {tb.taxName} ({tb.rate}%)
                              </td>
                              <td className="px-2 py-1 text-right font-mono-num">
                                {formatNumber(tb.taxableAmount)}
                              </td>
                              <td className="px-2 py-1 text-right font-mono-num font-semibold">
                                {formatNumber(tb.taxAmount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className={`bg-slate-50 rounded-xl p-3 space-y-1.5 ${paperSizeOverride === 'receipt_80mm' ? '' : 'sm:col-start-2'}`}>
                  {(voucher.subtotal || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Subtotal</span>
                      <span className="font-mono-num">{formatCurrency(voucher.subtotal || 0, currency)}</span>
                    </div>
                  )}
                  {(voucher.discountAmount || 0) > 0 && (
                    <div className="flex justify-between text-red-600">
                      <span>Total Discount</span>
                      <span className="font-mono-num">- {formatCurrency(voucher.discountAmount || 0, currency)}</span>
                    </div>
                  )}
                  {voucher.taxableAmount !== undefined && (voucher.taxAmount || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Taxable Amount</span>
                      <span className="font-mono-num">{formatCurrency(voucher.taxableAmount, currency)}</span>
                    </div>
                  )}
                  {(voucher.taxAmount || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">
                        Tax {voucher.taxRatePercent ? `(${voucher.taxRatePercent}%)` : ''}
                      </span>
                      <span className="font-mono-num">{formatCurrency(voucher.taxAmount || 0, currency)}</span>
                    </div>
                  )}
                  {(voucher.otherCharges || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">{voucher.otherChargeLabel || 'Additional Charges'}</span>
                      <span className="font-mono-num">{formatCurrency(voucher.otherCharges || 0, currency)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t-2 text-base font-bold text-black" style={{ borderColor: accentColor }}>
                    <span>Grand Total</span>
                    <span className="font-mono-num">{formatCurrency(voucher.grandTotal, currency)}</span>
                  </div>
                  {!isMoneyVoucher && (
                  <>
                  <div className="flex justify-between font-semibold" style={{ color: accentColor }}>
                    <span>Amount Paid / Received</span>
                    <span className="font-mono-num">{formatCurrency(voucher.paidAmount, currency)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-slate-900">
                    <span>Remaining Balance</span>
                    <span className={`font-mono-num ${voucher.remainingAmount > 0 ? 'text-red-600' : 'text-[#087C46]'}`}>
                      {formatCurrency(voucher.remainingAmount, currency)}
                    </span>
                  </div>
                  </>
                  )}
                </div>
              </div>

              {/* Amount in Words */}
              {activeTemplate?.showAmountInWords !== false && (
                <div className="bg-slate-50 rounded-xl px-3 py-2 text-[11px] text-slate-700">
                  <span className="font-bold text-slate-900">Amount in Words: </span>
                  {numberToWords(voucher.grandTotal, currency)}
                </div>
              )}

              {/* Payment History */}
              {activeTemplate?.showPaymentHistory !== false && voucherPayments.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="bg-[#F0F2F5] px-3 py-1.5 font-bold text-[11px]" style={{ color: accentColor }}>
                    Payment Details &amp; History
                  </div>
                  <table className="w-full text-[11px]">
                    <thead className="border-b border-slate-100 text-slate-500">
                      <tr>
                        <th className="px-2.5 py-1.5 text-left">Date</th>
                        <th className="px-2 py-1.5 text-left">Method</th>
                        <th className="px-2 py-1.5 text-left">Account</th>
                        <th className="px-2 py-1.5 text-left">Ref</th>
                        <th className="px-2.5 py-1.5 text-right">Amount</th>
                        <th className="px-2 py-1.5 text-right print:hidden">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {voucherPayments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-2.5 py-1.5">{formatDate(p.date)}</td>
                          <td className="px-2 py-1.5 font-medium">
                            {p.paymentMethod}
                            {p.recordType === 'refund' && (
                              <span className="ml-1 text-[10px] text-red-600 font-bold">(Refund)</span>
                            )}
                          </td>
                          <td className="px-2 py-1.5">{p.paymentAccountName || '-'}</td>
                          <td className="px-2 py-1.5 text-slate-500">{p.reference || '-'}</td>
                          <td className="px-2.5 py-1.5 text-right font-mono-num font-semibold" style={{ color: accentColor }}>
                            {formatCurrency(p.amount, currency)}
                          </td>
                          <td className="px-2 py-1.5 text-right print:hidden">
                            <button
                              type="button"
                              onClick={() => exportPaymentReceiptPDF(p, voucher, business)}
                              className="text-[10px] font-semibold text-[#087C46] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              <Receipt className="w-3 h-3" /> PDF
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Terms, Bank Info, Narration & Signature */}
              <div className="pt-3 border-t border-slate-200 flex items-end justify-between gap-4">
                <div className="flex-1 min-w-0 space-y-1.5">
                  {voucher.narration && (
                    <div>
                      <div className="font-bold text-slate-600 text-[11px]">Narration</div>
                      <div className="text-slate-700">{voucher.narration}</div>
                    </div>
                  )}
                  {!isMoneyVoucher && (voucher.termsAndConditions || activeTemplate?.termsAndConditions || business?.defaultTerms) && (
                    <div>
                      <div className="font-bold text-slate-600 text-[11px]">Terms &amp; Conditions</div>
                      <div className="text-[11px] text-slate-600">
                        {voucher.termsAndConditions || activeTemplate?.termsAndConditions || business?.defaultTerms}
                      </div>
                    </div>
                  )}
                  {(activeTemplate?.bankPaymentDetails || business?.bankDetails) && (
                    <div>
                      <div className="font-bold text-slate-600 text-[11px]">Bank / Payment Details</div>
                      <div className="text-[11px] text-slate-600">
                        {activeTemplate?.bankPaymentDetails || business?.bankDetails}
                      </div>
                    </div>
                  )}
                  {(activeTemplate?.footerNote || business?.invoiceFooter) && (
                    <div className="text-[11px] text-slate-400 pt-1">
                      {activeTemplate?.footerNote || business?.invoiceFooter}
                    </div>
                  )}
                </div>

                <input
                  ref={stampInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleUploadStamp}
                  className="hidden"
                />
                <div className="flex items-end gap-3 shrink-0">
                  {qrUrl && (
                    <div className="text-center">
                      <img
                        src={qrUrl}
                        alt="Document Verification QR"
                        className="w-16 h-16 border border-slate-200 rounded p-0.5 bg-white"
                      />
                      <div className="text-[9px] text-slate-400 mt-0.5">Verify Doc</div>
                    </div>
                  )}
                  {stampUrl && (
                    <div className="text-center">
                      <img
                        src={stampUrl}
                        alt="Business Stamp"
                        className="h-14 w-14 object-contain opacity-90"
                      />
                      <div className="text-[9px] text-slate-400">Official Stamp</div>
                    </div>
                  )}
                  {activeTemplate?.showSignature !== false && (
                    <div className="text-center shrink-0 min-w-[140px]">
                      <button
                        type="button"
                        onClick={() => setSigPadOpen(true)}
                        className="group cursor-pointer flex flex-col items-center mx-auto"
                        title="Click to draw or update signature"
                      >
                        {sigUrl ? (
                          <img src={sigUrl} alt="Authorized Signature" className="h-12 object-contain mb-1" />
                        ) : (
                          <div className="h-10 flex items-center justify-center text-[11px] text-[#087C46] gap-1 print:hidden">
                            <PenTool className="w-3.5 h-3.5" /> Add Signature
                          </div>
                        )}
                      </button>
                      <div className="border-t border-slate-400 pt-1 text-[11px] font-semibold text-slate-800">
                        {signatory || 'Authorized Signature'}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {historyOpen && (
          <div className="bg-white border-t border-slate-200 max-h-56 overflow-y-auto shrink-0 px-4 py-3 print:hidden" aria-label="Invoice history">
            <h3 className="text-sm font-bold text-slate-900 mb-2">History of {voucher.voucherNumber}</h3>
            <ol className="space-y-3">
              {buildInvoiceHistory(voucher, voucherPayments).map((event, i) => (
                <li key={i} className="flex gap-3">
                  <span
                    className={`mt-1 w-3.5 h-3.5 rounded-full shrink-0 ${
                      { created: 'bg-slate-400', payment: 'bg-amber-400', refund: 'bg-orange-500', reversed: 'bg-red-400', paid: 'bg-green-600', cancelled: 'bg-red-600' }[event.kind]
                    }`}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm text-slate-900">
                      {event.title}
                      {event.amount !== undefined ? ` · ${formatCurrency(event.amount, currency)}` : ''}
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      {formatDate(event.date)}
                      {event.recordedAt ? ` · entered ${event.recordedAt.toLocaleString()}` : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {mayChangeDue && dueOpen && <DueDatePanel voucher={voucher} uid={uid} onCancel={() => setDueOpen(false)} onSaved={onClose} />}

        {/* Action Toolbar */}
        <div className="bg-white border-t border-slate-200 px-3 sm:px-4 py-2.5 space-y-2 shrink-0 print:hidden">
          {/* This entry and its extras; the less used ones are behind "More" on a phone */}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {mayChangeDue && (
              <button
                type="button"
                onClick={() => setDueOpen((open) => !open)}
                className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer border ${isOverdueNow ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-300 bg-white text-slate-700'}`}
              >
                {isOverdueNow ? 'Overdue - change date' : 'Mark Overdue'}
              </button>
            )}

            {(voucher.voucherType === 'sales' || voucher.voucherType === 'purchase') &&
              voucher.remainingAmount > 0.001 &&
              voucher.status !== 'draft' &&
              voucher.status !== 'cancelled' &&
              uid && can('recordPayments') && (
                <button
                  type="button"
                  data-testid="mark-paid"
                  onClick={() => void confirmPaidMark(uid, voucher, voucher.status !== 'paid').then((done) => done && onClose())}
                  title="Only the status changes. No payment, no account change."
                  className="min-h-[36px] px-3.5 bg-[#087C46] text-white rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" /> {voucher.status === 'paid' ? 'Mark Unpaid' : 'Mark as Paid'}
                </button>
              )}

            {voucher.remainingAmount > 0.001 &&
              voucher.status !== 'draft' &&
              voucher.status !== 'cancelled' &&
              voucher.status !== 'paid' &&
              onReceivePayment && (
                <button
                  type="button"
                  onClick={() => onReceivePayment(voucher)}
                  className="min-h-[36px] px-3.5 bg-blue-600 text-white rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5" /> Record Payment
                </button>
              )}

            {onEdit && canCorrectVoucher(voucher) && (can('createInvoices') || can('postJournals')) && (
              <button
                type="button"
                data-testid="preview-edit"
                onClick={() => onEdit(voucher)}
                className="min-h-[36px] px-3.5 border border-slate-300 bg-white text-slate-700 rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" /> Edit
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyWhatsApp}
              className={`${moreOpen ? 'flex' : 'hidden'} sm:flex min-h-[34px] px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-full text-xs font-medium text-slate-700 items-center gap-1.5 cursor-pointer`}
            >
              {copiedWa ? <Check className="w-3.5 h-3.5 text-[#087C46]" /> : <Copy className="w-3.5 h-3.5 text-[#087C46]" />}
              {copiedWa ? 'Copied' : 'Copy'}
            </button>
            <a href={mailUrl} className={`${moreOpen ? 'flex' : 'hidden'} sm:flex min-h-[34px] px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-full text-xs font-medium text-slate-700 items-center gap-1.5 cursor-pointer`}>
              <Mail className="w-3.5 h-3.5 text-blue-600" /> Email
            </a>
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              className={`${moreOpen ? 'flex' : 'hidden'} sm:flex min-h-[34px] px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-full text-xs font-medium text-slate-700 items-center gap-1.5 cursor-pointer`}
            >
              <ImagePlus className="w-3.5 h-3.5 text-[#087C46]" />
              {logoUrl ? 'Logo' : 'Add Logo'}
            </button>
            <button
              type="button"
              onClick={() => stampInputRef.current?.click()}
              className={`${moreOpen ? 'flex' : 'hidden'} sm:flex min-h-[34px] px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-full text-xs font-medium text-slate-700 items-center gap-1.5 cursor-pointer`}
            >
              <Stamp className="w-3.5 h-3.5 text-[#087C46]" />
              {stampUrl ? 'Stamp' : 'Add Stamp'}
            </button>
            <button
              type="button"
              onClick={() => setSigPadOpen(true)}
              className={`${moreOpen ? 'flex' : 'hidden'} sm:flex min-h-[34px] px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-full text-xs font-medium text-slate-700 items-center gap-1.5 cursor-pointer`}
            >
              <PenTool className="w-3.5 h-3.5 text-[#087C46]" /> Signature
            </button>
            <button
              type="button"
              onClick={() => setHistoryOpen((open) => !open)}
              aria-expanded={historyOpen}
              className={`${moreOpen ? 'flex' : 'hidden'} sm:flex min-h-[34px] px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-full text-xs font-medium text-slate-700 items-center gap-1.5 cursor-pointer`}
            >
              <History className="w-3.5 h-3.5 text-[#087C46]" /> History
            </button>
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
              className="sm:hidden min-h-[34px] px-4 border border-slate-300 bg-white text-slate-800 rounded-full text-xs font-semibold cursor-pointer"
            >
              {moreOpen ? 'Less' : 'More'}
            </button>
          </div>

          {/* Sending it out */}
          <div className="grid grid-flow-col auto-cols-fr gap-2">
            <a href={waUrl} target="_blank" rel="noopener noreferrer" className="min-h-[52px] rounded-2xl flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer bg-[#25D366] text-white hover:brightness-95">
              <MessageCircle className="w-5 h-5" /> WhatsApp
            </a>
            <button
              type="button"
              onClick={() => exportInvoicePDF(voucher, business, voucherPayments, activeTemplate)}
              className="min-h-[52px] rounded-2xl flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer border border-slate-200 bg-slate-50 text-slate-800"
            >
              <FileDown className="w-5 h-5 text-[#087C46]" /> PDF
            </button>
            {typeof navigator.share === 'function' && (
              <button
                type="button"
                data-testid="share-pdf"
                onClick={() =>
                  void exportInvoicePDF(voucher, business, voucherPayments, activeTemplate, async (file) => {
                    // The phone's own Share sheet (WhatsApp, Gmail, Drive...). If it cannot send files, the PDF is downloaded instead.
                    try {
                      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: voucher.voucherNumber });
                      else await navigator.share({ title: voucher.voucherNumber, text: message });
                    } catch (err) {
                      if ((err as { name?: string })?.name !== 'AbortError') await exportInvoicePDF(voucher, business, voucherPayments, activeTemplate);
                    }
                  })
                }
                className="min-h-[52px] rounded-2xl flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer border border-slate-200 bg-slate-50 text-slate-800"
              >
                <Share2 className="w-5 h-5 text-[#087C46]" /> Share
              </button>
            )}
            <button type="button" onClick={() => window.print()} className="min-h-[52px] rounded-2xl flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer bg-[#087C46] text-white hover:brightness-95">
              <Printer className="w-5 h-5" /> Print
            </button>
          </div>
        </div>
      </div>

      {/* Signature Pad Sub-Modal */}
      {sigPadOpen && (
        <div className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4">
          <BackCloses close={() => setSigPadOpen(false)} />
          <div className="bg-white rounded-lg w-full max-w-sm overflow-hidden shadow-2xl">
            <div className="bg-[#087C46] text-white px-4 py-2.5 flex items-center justify-between">
              <span className="text-sm font-bold">Authorized Signature</span>
              <button type="button" onClick={() => setSigPadOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#087C46] mb-1">Signatory Name</label>
                <input
                  type="text"
                  value={signatory}
                  onChange={(e) => setSignatory(e.target.value)}
                  placeholder="e.g. Owner / Manager Name"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm outline-none focus:border-[#087C46]"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#087C46]">Draw Signature Below</label>
                  <button
                    type="button"
                    onClick={clearCanvas}
                    className="text-xs text-slate-500 hover:text-red-600 flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" /> Clear
                  </button>
                </div>
                <canvas
                  ref={canvasRef}
                  width={320}
                  height={130}
                  onPointerDown={handleSigPointerDown}
                  onPointerMove={handleSigPointerMove}
                  onPointerUp={handleSigPointerUp}
                  onPointerLeave={handleSigPointerUp}
                  className="w-full h-32 border border-dashed border-slate-400 rounded bg-slate-50 touch-none cursor-crosshair"
                />
              </div>
              <div className="flex justify-end gap-2">
                {sigUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setBusinessSignature(uid, '');
                      setSigUrl('');
                      setSigPadOpen(false);
                    }}
                    className="px-3 py-1.5 text-xs text-red-600 border border-red-200 rounded cursor-pointer"
                  >
                    Remove Sig
                  </button>
                )}
                <button
                  type="button"
                  onClick={saveCanvasSignature}
                  className="px-4 py-1.5 bg-[#087C46] text-white text-xs font-bold rounded cursor-pointer"
                >
                  Save Signature
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

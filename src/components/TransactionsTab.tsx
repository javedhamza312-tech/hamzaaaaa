import { AccountLink } from './AccountLink';
import { BackCloses } from '../lib/useBackToClose';
import { DateField } from './DateField';
import { exportManufacturingPDF } from '../lib/manufacturingPdf';
import React, { useDeferredValue, useMemo, useState } from 'react';
import { confirmAndDelete, confirmDelete } from '../lib/confirmDelete';
import {
  ArrowRightCircle,
  Ban,
  CheckCircle2,
  Copy,
  Edit2,
  Eye,
  FileDown,
  FileSpreadsheet,
  LayoutTemplate,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Wallet,
  X,
  ArrowDownLeft,
  ArrowUpRight,
  Factory,
  FileText,
  ShoppingCart,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { useSubPage } from '../lib/useSubPage';
import { HeroStat, LIST_ROW_LAZY, ListHeading, TabHeader } from './TabHeader';
import { PopupHeader } from './EntryScreen';
import { formatCurrency, formatNumber } from '../lib/accountingEngine';
import { isManufacturing, voucherLabel } from '../lib/manufacturing';
import { isStockEntryVoucher, requestStockEntryEdit } from '../lib/pendingStockEdit';
import { canCorrectVoucher, correctVoucher, isEditedOut } from '../lib/correctVoucher';
import { splitLines } from '../lib/expenseLines';
import { ManufacturingJournal } from './ManufacturingJournal';
import { canChangeDueDate, confirmPaidMark, DueDatePanel, isMarkedPaid, isPastDue } from './DueDatePanel';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import {
  exportCommercialDocPDF,
  exportReportCSV,
  exportReportExcel,
  exportReportPDF,
} from '../lib/exportUtils';
import {
  cancelVoucherWithReversal,
  convertCommercialDocToSalesInvoice,
  convertEstimateToQuotation,
  convertPurchaseOrderToPurchaseBill,
  deleteCommercialDocument,
  deleteVoucherAndReverse,
  postVoucher,
  updateCommercialDocStatus,
  updateVoucherWorkflowStatus,
} from '../services/firestoreService';
import {
  COMMERCIAL_DOC_TYPES,
  CommercialDocStatus,
  CommercialDocType,
  CommercialDocument,
  DocumentWorkflowStatus,
  VOUCHER_TYPES,
  Voucher,
  todayISO,
} from '../types/accounting';
import { printInvoicePdf, saveInvoicePdf } from './AddInvoiceScreen';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { InvoiceTemplatesPanel } from './InvoiceTemplatesPanel';
import { PartialPaymentModal } from './PartialPaymentModal';
import { RecurringInvoicesPanel } from './RecurringInvoicesPanel';
import { SearchSelect } from './SearchSelect';

interface TransactionsTabProps {
  initialFilter?: { status?: string; type?: string };
}

type SubTab = 'invoices' | 'commercial' | 'recurring' | 'templates';

const COMMERCIAL_LABELS: Record<CommercialDocType, string> = {
  proforma: 'Proforma',
  quotation: 'Quotation',
  estimate: 'Estimate',
  delivery_challan: 'Delivery Challan',
  sales_order: 'Sales Order',
  purchase_order: 'Purchase Order',
};

const STATUS_URDU: Record<string, string> = {
  'All': 'تمام',
  'Unpaid': 'غیر ادا شدہ',
  'Overdue': 'زائد المیعاد',
  'Partially Paid': 'جزوی ادا',
  'Paid': 'ادا شدہ',
  'Draft': 'ڈرافٹ',
  'Pending': 'زیر التوا',
  'Approved': 'منظور شدہ',
  'Sent': 'بھیجا گیا',
  'Cancelled': 'منسوخ',
};

const STATUS_TABS: Array<{ key: string; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'unpaid', label: 'Unpaid' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'partial', label: 'Partially Paid' },
  { key: 'paid', label: 'Paid' },
  { key: 'draft', label: 'Draft' },
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'sent', label: 'Sent' },
];

export const TransactionsTab: React.FC<TransactionsTabProps> = ({ initialFilter }) => {
  const formatDate = useFormatDate();
  const {
    activeBusinessId,
    setActiveTab,
    can,
    business,
    accounts,
    vouchers,
    allCommercialDocs,
    invoiceTemplates,
    products,
    payments,
    openVoucherModal,
    openCommercialModal,
    t,
  } = useBook();

  const [subTab, setSubTab] = useSubPage<SubTab>('transactions', 'invoices');
  // Phones keep the long list of "create" buttons behind the "+" of the header.
  const [createOpen, setCreateOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Drawing thousands of rows at once freezes phones; search and exports still cover everything.
  const [rowLimit, setRowLimit] = useState(100);

  // Invoice Dashboard Filters
  const [typeFilter, setTypeFilter] = useState<string>(initialFilter?.type || 'all');
  const [statusFilter, setStatusFilter] = useState<string>(initialFilter?.status || 'all');
  const [customerFilter, setCustomerFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [search, setSearch] = useState('');
  const activeFilters = [typeFilter !== 'all', customerFilter !== 'all', dateFrom, dateTo].filter(Boolean).length;

  // Commercial Docs Filters
  const [commTypeFilter, setCommTypeFilter] = useState<string>('all');
  const [commStatusFilter, setCommStatusFilter] = useState<string>('all');
  const [commSearch, setCommSearch] = useState('');

  // Active Modals
  const [selectedVoucher, setSelectedVoucher] = useState<Voucher | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<Voucher | null>(null);
  const [paymentModalVoucher, setPaymentModalVoucher] = useState<Voucher | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Voucher | null>(null);
  const [cancelReason, setCancelReason] = useState('Cancelled by user');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const currency = business?.currency || 'PKR';
  const today = todayISO();

  const [detailDueOpen, setDetailDueOpen] = useState(false);
  const [manufacturing, setManufacturing] = useState<{ copyFrom?: Voucher; replaces?: Voucher } | null>(null);
  const canEditStock = can('manageInventory');
  const editStockEntry = (v: Voucher) => {
    requestStockEntryEdit(v);
    setActiveTab('inventory');
  };
  const canManufacture = can('manageInventory') && (can('postJournals') || can('createInvoices'));
  const mayCorrect = can('createInvoices') || can('postJournals');
  const editPosted = (v: Voucher) =>
    void correctVoucher(activeBusinessId!, v, openVoucherModal).then((msg) => msg && window.alert(msg));

  const partyAccounts = useMemo(
    () => accounts.filter((a) => a.category === 'Customers' || a.category === 'Suppliers'),
    [accounts]
  );

  // Compute effective status tag for an invoice/voucher
  const getEffectiveStatus = (v: Voucher): string => {
    if (v.status === 'cancelled') return 'cancelled';
    if (v.status === 'draft' || v.isDraft) return 'draft';
    if (
      (v.voucherType === 'sales' || v.voucherType === 'purchase') &&
      v.status !== 'paid' &&
      v.remainingAmount > 0.001 &&
      v.dueDate &&
      v.dueDate < today
    ) {
      return 'overdue';
    }
    if (v.status === 'paid') return 'paid';
    if (v.status === 'partial') return 'partial';
    if (v.workflowStatus === 'sent') return 'sent';
    if (v.workflowStatus === 'approved') return 'approved';
    if (v.workflowStatus === 'pending') return 'pending';
    return v.status === 'unpaid' ? 'pending' : v.status;
  };

  // 8 Invoice Management KPI Cards (computed across trade invoices)
  const kpi = useMemo(() => {
    const tradeInvoices = vouchers.filter(
      (v) => v.voucherType === 'sales' || v.voucherType === 'purchase'
    );
    const salesInvoices = vouchers.filter(
      (v) => v.voucherType === 'sales' && v.status !== 'draft' && v.status !== 'cancelled'
    );
    const totalSalesAmt = salesInvoices.reduce((s, v) => s + (v.grandTotal || 0), 0);
    const paidCount = tradeInvoices.filter((v) => v.status === 'paid').length;
    const unpaidCount = tradeInvoices.filter(
      (v) => v.status === 'unpaid' && !v.isDraft
    ).length;
    const partialCount = tradeInvoices.filter((v) => v.status === 'partial').length;
    const overdueCount = tradeInvoices.filter(
      (v) =>
        v.status !== 'draft' &&
        v.status !== 'cancelled' &&
        v.status !== 'paid' &&
        v.remainingAmount > 0.001 &&
        v.dueDate &&
        v.dueDate < today
    ).length;
    const draftCount = vouchers.filter((v) => v.status === 'draft' || v.isDraft).length;
    const openSales = salesInvoices.filter((v) => v.status !== 'paid' && (v.remainingAmount || 0) > 0.001);
    const toReceive = openSales.reduce((s, v) => s + v.remainingAmount, 0);
    const overdueAmt = openSales
      .filter((v) => v.dueDate && v.dueDate < today)
      .reduce((s, v) => s + v.remainingAmount, 0);
    const cancelledCount = vouchers.filter((v) => v.status === 'cancelled' && !isEditedOut(v)).length;

    return {
      toReceive,
      overdueAmt,
      totalInvoices: tradeInvoices.length,
      totalSalesAmt,
      paidCount,
      unpaidCount,
      partialCount,
      overdueCount,
      draftCount,
      cancelledCount,
    };
  }, [vouchers, today]);

  const deferredSearch = useDeferredValue(search);
  const filteredVouchers = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return vouchers.filter((v) => {
      if (isEditedOut(v)) return false;
      if (typeFilter === 'manufacturing' ? !isManufacturing(v) : typeFilter !== 'all' && v.voucherType !== typeFilter) {
        return false;
      }
      if (customerFilter !== 'all' && v.partyAccountId !== customerFilter) return false;
      if (dateFrom && v.date < dateFrom) return false;
      if (dateTo && v.date > dateTo) return false;

      const eff = getEffectiveStatus(v);
      if (statusFilter !== 'all') {
        if (statusFilter === 'unpaid') {
          if (v.status === 'draft' || v.status === 'cancelled' || v.status === 'paid' || v.remainingAmount <= 0.001) {
            return false;
          }
        } else if (statusFilter === 'pending') {
          if (eff !== 'pending' && eff !== 'overdue' && v.status !== 'unpaid') return false;
        } else if (eff !== statusFilter && v.status !== statusFilter && v.workflowStatus !== statusFilter) {
          return false;
        }
      }

      if (
        q &&
        !v.voucherNumber.toLowerCase().includes(q) &&
        !(v.partyName || '').toLowerCase().includes(q) &&
        !(v.narration || '').toLowerCase().includes(q) &&
        !splitLines(v).some((l) => l.accountName.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [vouchers, typeFilter, statusFilter, customerFilter, dateFrom, dateTo, deferredSearch, today]);

  const filteredCommercialDocs = useMemo(() => {
    const q = commSearch.trim().toLowerCase();
    return allCommercialDocs.filter((d) => {
      if (commTypeFilter !== 'all' && d.docType !== commTypeFilter) return false;
      if (commStatusFilter !== 'all' && d.status !== commStatusFilter) return false;
      if (
        q &&
        !d.docNumber.toLowerCase().includes(q) &&
        !(d.partyName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allCommercialDocs, commTypeFilter, commStatusFilter, commSearch]);

  const handleApproveAndIssueDraft = async (v: Voucher) => {
    if (!activeBusinessId || !business) return;
    if (!can('approveInvoices')) {
      setFeedback({ type: 'err', msg: 'You do not have permission to approve or issue invoices.' });
      return;
    }
    setBusyId(v.id);
    setFeedback(null);
    try {
      const partyAccount = accounts.find((a) => a.id === v.partyAccountId) || null;
      const primaryAccount = accounts.find((a) => a.id === v.primaryAccountId) || null;
      const paymentAccount = accounts.find((a) => a.id === v.paymentAccountId) || null;
      await postVoucher(activeBusinessId, {
        voucherType: v.voucherType,
        voucherNumber: v.voucherNumber,
        date: v.date,
        dueDate: v.dueDate,
        poNumber: v.poNumber,
        partyAccount,
        primaryAccount,
        paymentAccount,
        items: v.items || [],
        manualLines: v.journalLines,
        subtotal: v.subtotal || 0,
        itemDiscountTotal: v.itemDiscountTotal,
        invoiceDiscountAmount: v.invoiceDiscountAmount,
        discountAmount: v.discountAmount || 0,
        discountType: v.discountType,
        discountPercent: v.discountPercent,
        taxAmount: v.taxAmount || 0,
        taxEnabled: v.taxEnabled,
        taxScope: v.taxScope,
        taxMode: v.taxMode,
        taxRatePercent: v.taxRatePercent,
        taxableAmount: v.taxableAmount,
        taxBreakdown: v.taxBreakdown,
        otherCharges: v.otherCharges || 0,
        otherChargeLabel: v.otherChargeLabel,
        otherChargesList: v.otherChargesList,
        paymentMethod: v.paymentMethod,
        paymentAccountName: v.paymentAccountName,
        paymentReference: v.paymentReference,
        customerPhone: v.customerPhone,
        customerAddress: v.customerAddress,
        customerNtn: v.customerNtn,
        signatureName: v.signatureName,
        grandTotal: v.grandTotal,
        paidAmount: v.paidAmount,
        narration: v.narration,
        accounts,
        products,
        business,
        isDraft: false,
        workflowStatus: 'approved',
        existingDraftId: v.id,
        returnStock: v.returnStock,
        templateId: v.templateId,
        termsAndConditions: v.termsAndConditions,
      });
      setFeedback({ type: 'ok', msg: `Approved & issued #${v.voucherNumber} to ledger.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'Failed to issue draft.'),
      });
    } finally {
      setBusyId(null);
    }
  };

  /** Payments recorded after the invoice are separate entries and are not reversed with it. */
  const paymentsNote = (v: Voucher) => {
    if (v.voucherType !== 'sales' && v.voucherType !== 'purchase') return '';
    const count = vouchers.filter(
      (x) => x.linkedVoucherId === v.id && x.status !== 'cancelled' && (x.voucherType === 'receipt' || x.voucherType === 'payment')
    ).length;
    return count
      ? `${count} payment(s) recorded against this invoice will stay in the party's account as advance. Cancel them too if the money was not really paid.`
      : '';
  };

  const handleConfirmCancel = async () => {
    if (!activeBusinessId || !cancelTarget) return;
    if (!can('deleteInvoices')) {
      setFeedback({ type: 'err', msg: 'You do not have permission to cancel or reverse invoices.' });
      return;
    }
    setBusyId(cancelTarget.id);
    setFeedback(null);
    try {
      await cancelVoucherWithReversal(activeBusinessId, cancelTarget, cancelReason.trim() || 'Cancelled by user');
      setFeedback({
        type: 'ok',
        msg: `Cancelled #${cancelTarget.voucherNumber}. It no longer shows in lists and reports.`,
      });
      setSelectedVoucher(null);
      setCancelTarget(null);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'Failed to cancel voucher.'),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteDraft = async (v: Voucher) => {
    if (!activeBusinessId) return;
    if (!can('deleteInvoices')) {
      setFeedback({ type: 'err', msg: 'You do not have permission to delete invoices.' });
      return;
    }
    if (!(await confirmDelete(`Are you sure you want to delete #${v.voucherNumber}? ${paymentsNote(v)}`.trim()))) return;
    setBusyId(v.id);
    setFeedback(null);
    try {
      await deleteVoucherAndReverse(activeBusinessId, v);
      setSelectedVoucher(null);
      setFeedback({ type: 'ok', msg: `Deleted #${v.voucherNumber}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'Failed to delete invoice.'),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleExportRegisterPDF = () => {
    exportReportPDF({
      title: 'Invoices & Vouchers Register',
      subtitle: `${filteredVouchers.length} records · Currency: ${currency}`,
      columns: ['Number', 'Type', 'Customer / Party', 'Date', 'Due Date', 'Total', 'Paid', 'Balance', 'Status'],
      rows: filteredVouchers.map((v) => [
        v.voucherNumber,
        voucherLabel(v, t.vouchers),
        v.partyName || v.primaryAccountName || '-',
        v.date,
        v.dueDate || '-',
        formatNumber(v.grandTotal),
        formatNumber(v.paidAmount),
        formatNumber(v.remainingAmount),
        getEffectiveStatus(v).toUpperCase(),
      ]),
      business,
    });
  };

  const handleExportRegisterExcel = () => {
    exportReportExcel({
      filename: `BookGenius_Invoices_${today}`,
      sheetName: 'Invoices',
      columns: ['Number', 'Type', 'Customer / Party', 'Date', 'Due Date', 'Subtotal', 'Discount', 'Tax', 'Total', 'Paid', 'Balance', 'Status'],
      rows: filteredVouchers.map((v) => [
        v.voucherNumber,
        voucherLabel(v, t.vouchers),
        v.partyName || v.primaryAccountName || '-',
        v.date,
        v.dueDate || '-',
        v.subtotal || 0,
        v.discountAmount || 0,
        v.taxAmount || 0,
        v.grandTotal,
        v.paidAmount,
        v.remainingAmount,
        getEffectiveStatus(v).toUpperCase(),
      ]),
    });
  };

  const handleExportRegisterCSV = () => {
    exportReportCSV({
      filename: `BookGenius_Invoices_${today}`,
      columns: ['Number', 'Type', 'Customer / Party', 'Date', 'Due Date', 'Subtotal', 'Discount', 'Tax', 'Total', 'Paid', 'Balance', 'Status'],
      rows: filteredVouchers.map((v) => [
        v.voucherNumber,
        voucherLabel(v, t.vouchers),
        v.partyName || v.primaryAccountName || '-',
        v.date,
        v.dueDate || '-',
        v.subtotal || 0,
        v.discountAmount || 0,
        v.taxAmount || 0,
        v.grandTotal,
        v.paidAmount,
        v.remainingAmount,
        getEffectiveStatus(v).toUpperCase(),
      ]),
    });
  };

  const handleConvertCommercialToSales = async (cdoc: CommercialDocument) => {
    if (!activeBusinessId || !business) return;
    setBusyId(cdoc.id);
    setFeedback(null);
    try {
      const inv = await convertCommercialDocToSalesInvoice(activeBusinessId, cdoc, {
        accounts,
        products,
        business,
        asDraft: false,
      });
      setFeedback({
        type: 'ok',
        msg: `Converted ${COMMERCIAL_LABELS[cdoc.docType]} #${cdoc.docNumber} to Sales Invoice #${inv.voucherNumber}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'Conversion failed.'),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConvertPOToPurchase = async (cdoc: CommercialDocument) => {
    if (!activeBusinessId || !business) return;
    setBusyId(cdoc.id);
    setFeedback(null);
    try {
      const bill = await convertPurchaseOrderToPurchaseBill(activeBusinessId, cdoc, {
        accounts,
        products,
        business,
        asDraft: false,
      });
      setFeedback({
        type: 'ok',
        msg: `Converted Purchase Order #${cdoc.docNumber} to Purchase Bill #${bill.voucherNumber}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'PO conversion failed.'),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConvertEstimateToQuotation = async (cdoc: CommercialDocument) => {
    if (!activeBusinessId || !business) return;
    setBusyId(cdoc.id);
    setFeedback(null);
    try {
      const q = await convertEstimateToQuotation(activeBusinessId, cdoc, accounts, business);
      setFeedback({
        type: 'ok',
        msg: `Converted Estimate #${cdoc.docNumber} to Quotation #${q.docNumber}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'Conversion failed.'),
      });
    } finally {
      setBusyId(null);
    }
  };

  // Older versions let "converted" be picked by hand; without a voucher behind it the document is not converted.
  const isConverted = (cdoc: CommercialDocument) =>
    cdoc.status === 'converted' && Boolean(cdoc.convertedVoucherNumber || cdoc.convertedVoucherId);

  const commercialStatus = (cdoc: CommercialDocument) => (
    <select
        value={cdoc.status}
        disabled={isConverted(cdoc)}
        onChange={(e) => {
          if (e.target.value === 'converted') {
            window.alert(
              `To convert #${cdoc.docNumber}, use the "${cdoc.docType === 'purchase_order' ? '→ Purchase Bill' : '→ Sales Inv'}" button. Choosing the status alone creates nothing.`
            );
            return;
          }
          if (activeBusinessId) {
            void updateCommercialDocStatus(activeBusinessId, cdoc.docType, cdoc.id, e.target.value as CommercialDocStatus);
          }
        }}
        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border border-slate-200 ${statusBadgeClass(cdoc.status)}`}
      >
        <option value="draft">Draft</option>
        <option value="sent">Sent</option>
        <option value="pending">Pending</option>
        <option value="accepted">Accepted</option>
        <option value="rejected">Rejected</option>
        <option value="expired">Expired</option>
        <option value="partial_delivered">Partial Delivered</option>
        <option value="delivered">Delivered</option>
        <option value="converted">Converted</option>
        {cdoc.status === 'cancelled' && <option value="cancelled">Cancelled</option>}
      </select>
  );

  const commercialActions = (cdoc: CommercialDocument) => (
    <>
      {cdoc.docType === 'estimate' && !isConverted(cdoc) && (
        <button
          type="button"
          disabled={busyId === cdoc.id}
          onClick={() => handleConvertEstimateToQuotation(cdoc)}
          className="px-2 py-1 border border-blue-300 bg-blue-50 text-blue-700 rounded text-[11px] font-semibold cursor-pointer"
        >
          → Quote
        </button>
      )}
      {!isConverted(cdoc) && (
        <button
          type="button"
          disabled={busyId === cdoc.id}
          onClick={() =>
            cdoc.docType === 'purchase_order'
              ? handleConvertPOToPurchase(cdoc)
              : handleConvertCommercialToSales(cdoc)
          }
          className="px-2 py-1 bg-[#087C46] text-white rounded text-[11px] font-semibold cursor-pointer"
        >
          {cdoc.docType === 'purchase_order' ? '→ Purchase Bill' : '→ Sales Inv'}
        </button>
      )}
      <button
        type="button"
        onClick={() => openCommercialModal(cdoc.docType, cdoc)}
        title="Edit"
        className="p-1 border border-slate-200 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
      >
        <Edit2 className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => {
          const tpl =
            invoiceTemplates.find((t) => t.id === cdoc.templateId) || null;
          exportCommercialDocPDF(cdoc, business, tpl).catch(() => window.alert('The PDF could not be made. Check your internet connection and try again.'));
        }}
        title="Export PDF"
        className="p-1 border border-slate-200 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
      >
        <FileDown className="w-3.5 h-3.5" />
      </button>
      {can('deleteInvoices') && (
        <button
          type="button"
          onClick={() =>
            activeBusinessId && void confirmAndDelete(() => deleteCommercialDocument(activeBusinessId, cdoc.docType, cdoc.id))
          }
          title="Delete"
          className="p-1 border border-red-200 rounded text-red-600 hover:bg-red-50 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
      
    </>
  );

  // PDF / Excel / CSV of the register, shown once on laptops (beside the status chips) and in the filters on phones.
  const exportGroup = (cls: string) => (
    <div className={`${cls} rounded overflow-hidden border border-slate-300 divide-x divide-slate-300 rtl:divide-x-reverse shrink-0`}>
      <button type="button" onClick={handleExportRegisterPDF} className="px-2.5 py-1.5 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1 cursor-pointer">
        <FileDown className="w-3.5 h-3.5 text-red-600" /> PDF
      </button>
      <button type="button" onClick={handleExportRegisterExcel} className="px-2.5 py-1.5 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1 cursor-pointer">
        <FileSpreadsheet className="w-3.5 h-3.5 text-[#087C46]" /> Excel
      </button>
      <button type="button" onClick={handleExportRegisterCSV} className="px-2.5 py-1.5 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1 cursor-pointer">
        CSV
      </button>
    </div>
  );

  const statusBadgeClass = (st: string) => {
    if (st === 'paid' || st === 'delivered' || st === 'accepted') {
      return 'bg-emerald-100 text-[#087C46]';
    }
    if (st === 'partial' || st === 'partial_delivered' || st === 'sent') {
      return 'bg-blue-100 text-blue-700';
    }
    if (st === 'overdue' || st === 'rejected' || st === 'expired') {
      return 'bg-red-100 text-red-700';
    }
    if (st === 'draft') {
      return 'bg-amber-100 text-amber-800';
    }
    if (st === 'cancelled') {
      return 'bg-slate-200 text-slate-600 line-through';
    }
    return 'bg-orange-100 text-orange-700';
  };

  const isUrdu = business?.language === 'ur';
  const statusCounts: Record<string, number> = {
    paid: kpi.paidCount,
    unpaid: kpi.unpaidCount,
    partial: kpi.partialCount,
    overdue: kpi.overdueCount,
    draft: kpi.draftCount,
    cancelled: kpi.cancelledCount,
  };

  return (
    <div className="space-y-4">
      <TabHeader
        title={t.tabs.transactions}
        action={{ label: isUrdu ? 'نیا' : 'New', onClick: () => setCreateOpen((open) => !open) }}
        tabs={[
          ['invoices', `${isUrdu ? 'واؤچرز' : 'Vouchers'} (${vouchers.length})`],
          ['commercial', `${isUrdu ? 'آرڈر / کوٹیشن' : 'Orders / Quotes'} (${allCommercialDocs.length})`],
          ['recurring', isUrdu ? 'باقاعدہ' : 'Recurring'],
          ['templates', isUrdu ? 'ٹیمپلیٹس' : 'Templates'],
        ]}
        selected={subTab}
        onSelect={(key) => setSubTab(key as SubTab)}
        hero={
          subTab === 'invoices' ? (
            <div className="grid grid-cols-3 gap-2" data-testid="invoice-summary">
              {(
                [
                  [isUrdu ? 'کل فروخت' : 'Total sales', kpi.totalSalesAmt, 'all'],
                  [isUrdu ? 'وصول کرنا ہے' : 'To receive', kpi.toReceive, 'unpaid'],
                  [isUrdu ? 'مدت گزر گئی' : 'Overdue', kpi.overdueAmt, 'overdue'],
                ] as const
              ).map(([label, amount, filter]) => (
                <HeroStat key={label} label={label} value={formatCurrency(amount, currency)} onClick={() => setStatusFilter(filter)} />
              ))}
            </div>
          ) : null
        }
      />

      {feedback && (
        <div
          className={`px-3.5 py-2.5 rounded border text-xs flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-[#087C46]'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quick Create Bar (All 10 Voucher/Note Types + 4 Commercial Types) */}
      <div
        data-testid="create-menu"
        onClick={(e) => (e.target as HTMLElement).closest('button') && setCreateOpen(false)}
        className={`${createOpen ? 'block' : 'hidden'} bg-white border border-slate-200 rounded-md p-3 space-y-2`}
      >
        <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
          {isUrdu ? 'نئی انوائس / دستاویز' : 'Create Invoice / Document'}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {VOUCHER_TYPES.map((vt) => (
            <button
              key={vt}
              type="button"
              onClick={() => openVoucherModal(vt)}
              className="px-2.5 py-1.5 bg-emerald-50/70 hover:bg-[#087C46] text-[#087C46] hover:text-white border border-emerald-200 rounded text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>{t.vouchers[vt].replace(' Voucher', '')}</span>
            </button>
          ))}
          {COMMERCIAL_DOC_TYPES.map((ct) => (
            <button
              key={ct}
              type="button"
              onClick={() => openCommercialModal(ct)}
              className="px-2.5 py-1.5 bg-slate-50 hover:bg-[#087C46] text-slate-700 hover:text-white border border-slate-300 rounded text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>{COMMERCIAL_LABELS[ct]}</span>
            </button>
          ))}
          {canManufacture && (
            <button
              type="button"
              onClick={() => setManufacturing({})}
              className="px-2.5 py-1.5 bg-[#087C46] hover:bg-[#066638] text-white border border-[#087C46] rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>Manufacturing Journal</span>
            </button>
          )}
        </div>
      </div>

      {/* SUB-TAB 1: INVOICES & VOUCHERS DASHBOARD */}
      {subTab === 'invoices' && (
        <>
          {/* Status Filter Strip */}
          <div className="flex lg:flex-wrap gap-1.5 overflow-x-auto pb-1">
            {STATUS_TABS.map((st) => (
              <button
                key={st.key}
                type="button"
                onClick={() => setStatusFilter(st.key)}
                className={`px-3 py-1.5 pointer-coarse:min-h-[40px] rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  statusFilter === st.key
                    ? 'bg-[#087C46] text-white'
                    : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {isUrdu ? STATUS_URDU[st.label] || st.label : st.label}
                {statusCounts[st.key] ? <span className="ms-1 tabular-nums opacity-70">{statusCounts[st.key]}</span> : null}
              </button>
            ))}
            {exportGroup('hidden lg:flex lg:ms-auto')}
          </div>

          {/* Search, Customer, Type, Date Range & Export Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={createOpen}
              onClick={() => {
                setCreateOpen((open) => !open);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="hidden lg:flex min-h-[40px] px-4 rounded-full bg-[#087C46] hover:bg-[#066237] text-white text-xs font-bold items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> {isUrdu ? 'نئی انوائس' : 'New Invoice'}
            </button>
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Invoice #, Customer, Narration..."
                className="w-full ps-9 pe-3 min-h-[44px] text-sm border border-slate-200 rounded-2xl bg-white"
              />
            </div>
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((open) => !open)}
              className="lg:hidden min-h-[40px] px-3.5 rounded-full border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Filters{activeFilters > 0 ? ` (${activeFilters})` : ''}
            </button>
            <div className={`${filtersOpen ? 'flex' : 'hidden'} lg:contents w-full flex-wrap items-center gap-2`}>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
            >
              <option value="all">All Types</option>
              {VOUCHER_TYPES.map((vt) => (
                <option key={vt} value={vt}>
                  {t.vouchers[vt]}
                </option>
              ))}
              <option value="manufacturing">Manufacturing Journal</option>
            </select>
            <SearchSelect
              value={customerFilter}
              onChange={(e) => setCustomerFilter(e.target.value)}
              className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white max-w-[170px]"
            >
              <option value="all">All Customers / Suppliers</option>
              {partyAccounts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SearchSelect>
            <DateField value={dateFrom} onChange={setDateFrom} title="From Date" aria-label="From Date" allowEmpty className="border border-slate-300 rounded px-2 py-1.5 text-xs" />
            <DateField value={dateTo} onChange={setDateTo} title="To Date" aria-label="To Date" allowEmpty className="border border-slate-300 rounded px-2 py-1.5 text-xs" />
            {exportGroup('flex lg:hidden')}
            </div>
          </div>

          {/* Professional Invoice & Voucher Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            {filteredVouchers.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">{t.common.noRecords}</div>
            ) : (
              <>
              <div className="lg:hidden divide-y divide-slate-100">
                {filteredVouchers.slice(0, rowLimit).map((v, index, shown) => {
                  const effStatus = getEffectiveStatus(v);
                  const [KindIcon, kindTint] = isManufacturing(v)
                    ? ([Factory, 'bg-teal-50 text-teal-700'] as const)
                    : v.voucherType === 'sales'
                      ? ([FileText, 'bg-emerald-50 text-[#087C46]'] as const)
                      : v.voucherType === 'purchase'
                        ? ([ShoppingCart, 'bg-orange-50 text-orange-700'] as const)
                        : v.voucherType === 'receipt'
                          ? ([ArrowDownLeft, 'bg-blue-50 text-blue-700'] as const)
                          : v.voucherType === 'payment'
                            ? ([ArrowUpRight, 'bg-red-50 text-red-600'] as const)
                            : ([FileText, 'bg-slate-100 text-slate-700'] as const);
                  const newDay = index === 0 || shown[index - 1].date !== v.date;
                  return (
                    <React.Fragment key={v.id}>
                      {newDay && (
                        <div className="px-3 py-1.5 bg-slate-50 flex justify-between text-[11px] font-bold uppercase text-slate-500">
                          <span>{v.date === today ? (isUrdu ? 'آج' : 'Today') : formatDate(v.date)}</span>
                          <span>{v.date === today ? formatDate(v.date) : ''}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedVoucher(v)}
                        className={`w-full min-h-[64px] px-3 py-2.5 flex items-center gap-3 text-start hover:bg-slate-50 cursor-pointer ${LIST_ROW_LAZY}`}
                      >
                        <span className={`w-11 h-11 shrink-0 rounded-2xl flex items-center justify-center ${kindTint}`}>
                          <KindIcon className="w-5 h-5" />
                        </span>
                        <span className="flex-1 min-w-0">
                          <span dir="auto" className="block text-sm font-bold text-slate-900 truncate">
                            {v.partyName || v.primaryAccountName || 'Cash'}
                          </span>
                          <span className="block text-[11px] text-slate-500 truncate">
                            #{v.voucherNumber} · {voucherLabel(v, t.vouchers)} · {formatDate(v.date)}
                          </span>
                          {(v.voucherType === 'sales' || v.voucherType === 'purchase') &&
                            v.status !== 'draft' && v.status !== 'cancelled' && v.remainingAmount > 0.001 && (
                              <span className={`block text-[11px] font-semibold ${v.dueDate && v.dueDate < today ? 'text-red-600' : 'text-amber-700'}`}>
                                {isUrdu ? 'باقی' : 'Balance'} {formatCurrency(v.remainingAmount, currency)}
                                {v.dueDate ? ` · ${isUrdu ? 'آخری تاریخ' : 'due'} ${formatDate(v.dueDate)}` : ''}
                              </span>
                            )}
                        </span>
                        <span className="shrink-0 text-end">
                          <span className="block text-sm font-bold tabular-nums text-slate-900">
                            {formatCurrency(v.grandTotal, currency)}
                          </span>
                          <span className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase ${statusBadgeClass(effStatus)}`}>
                            {effStatus}
                          </span>
                        </span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-3 text-left">Invoice #</th>
                      <th className="px-3 py-2 text-left">Customer / Party</th>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-left">Due Date</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-right">Paid</th>
                      <th className="px-3 py-2 text-right">Balance</th>
                      <th className="px-3 py-2 text-center">Status</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredVouchers.slice(0, rowLimit).map((v) => {
                      const effStatus = getEffectiveStatus(v);
                      const isTradeInvoice =
                        v.voucherType === 'sales' || v.voucherType === 'purchase';
                      const relatedPayments = payments.filter(
                        (p) => p.voucherId === v.id || p.linkedVoucherId === v.id
                      );
                      const tpl = invoiceTemplates.find((tp) => tp.id === v.templateId) || null;

                      return (
                        <tr key={v.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => setSelectedVoucher(v)}
                              className="font-mono-num font-bold text-[#087C46] hover:underline cursor-pointer text-left"
                            >
                              #{v.voucherNumber}
                            </button>
                            <div className="text-[10px] text-slate-500">
                              {voucherLabel(v, t.vouchers)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-900">
                            <AccountLink
                              id={v.partyAccountId || v.primaryAccountId}
                              name={v.partyName || v.primaryAccountName || 'Cash'}
                            />
                          </td>
                          <td className="px-3 py-2.5 font-mono-num text-slate-600">{formatDate(v.date)}</td>
                          <td className="px-3 py-2.5 font-mono-num text-slate-600">
                            {v.dueDate ? formatDate(v.dueDate) : '-'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-bold text-slate-900">
                            {formatCurrency(v.grandTotal, currency)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-[#087C46]">
                            {isTradeInvoice ? formatNumber(v.paidAmount) : '-'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-orange-700">
                            {isTradeInvoice ? formatNumber(v.remainingAmount) : '-'}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span
                              className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase ${statusBadgeClass(effStatus)}`}
                            >
                              {effStatus}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedVoucher(v)}
                                title="View Details"
                                className="p-1 border border-slate-200 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {(v.status === 'draft' || v.isDraft) && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openVoucherModal(v.voucherType, { editDraft: v })
                                    }
                                    title="Edit Draft"
                                    className="p-1 border border-amber-300 rounded text-amber-700 hover:bg-amber-50 cursor-pointer"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyId === v.id}
                                    onClick={() => handleApproveAndIssueDraft(v)}
                                    title="Approve & Issue to Ledger"
                                    className="p-1 border border-emerald-300 rounded text-[#087C46] hover:bg-emerald-50 cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              {isTradeInvoice &&
                                v.status !== 'draft' &&
                                v.status !== 'cancelled' &&
                                v.remainingAmount > 0.001 && (
                                  <button
                                    type="button"
                                    onClick={() => setPaymentModalVoucher(v)}
                                    title="Record Payment"
                                    className="p-1 border border-blue-300 bg-blue-50 rounded text-blue-700 hover:bg-blue-100 cursor-pointer"
                                  >
                                    <Wallet className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              {!isManufacturing(v) && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewVoucher(v)}
                                  title="Preview / WhatsApp / Email"
                                  className="p-1 border border-emerald-200 rounded text-[#087C46] hover:bg-emerald-50 cursor-pointer"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  isManufacturing(v)
                                    ? exportManufacturingPDF(v, business, formatDate(v.date))
                                    : saveInvoicePdf(v, business, relatedPayments, tpl)
                                }
                                title="Download PDF"
                                className="p-1 border border-slate-200 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                <FileDown className="w-3.5 h-3.5" />
                              </button>
                              {((mayCorrect && canCorrectVoucher(v)) || (isStockEntryVoucher(v) && canEditStock) || (isManufacturing(v) && canManufacture && v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft)) && (
                                <button
                                  type="button"
                                  onClick={() => (isManufacturing(v) ? setManufacturing({ replaces: v }) : isStockEntryVoucher(v) ? editStockEntry(v) : editPosted(v))}
                                  title="Edit"
                                  aria-label="Edit entry"
                                  className="p-1 border border-slate-200 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {(!isManufacturing(v) || canManufacture) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    isManufacturing(v)
                                      ? setManufacturing({ copyFrom: v })
                                      : openVoucherModal(v.voucherType, { duplicateFrom: v })
                                  }
                                  title={isManufacturing(v) ? 'Duplicate' : 'Duplicate Invoice'}
                                  className="p-1 border border-slate-200 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filteredVouchers.length > rowLimit && (
                <button
                  type="button"
                  onClick={() => setRowLimit((n) => n + 200)}
                  className="w-full py-2.5 border-t border-slate-200 text-xs font-semibold text-[#087C46] hover:bg-slate-50 cursor-pointer"
                >
                  Show more ({filteredVouchers.length - rowLimit} older)
                </button>
              )}
              </>
            )}
          </div>
        </>
      )}

      {/* SUB-TAB 2: COMMERCIAL DOCUMENTS (PROFORMA, QUOTES, ESTIMATES, CHALLANS) */}
      {subTab === 'commercial' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={commSearch}
                onChange={(e) => setCommSearch(e.target.value)}
                placeholder="Search Document # or Customer..."
                className="w-full ps-9 pe-3 min-h-[40px] text-sm border border-slate-300 rounded-full bg-white"
              />
            </div>
            <select
              value={commTypeFilter}
              onChange={(e) => setCommTypeFilter(e.target.value)}
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
            >
              <option value="all">All Commercial Types</option>
              {COMMERCIAL_DOC_TYPES.map((ct) => (
                <option key={ct} value={ct}>
                  {COMMERCIAL_LABELS[ct]}
                </option>
              ))}
            </select>
            <select
              value={commStatusFilter}
              onChange={(e) => setCommStatusFilter(e.target.value)}
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="sent">Sent</option>
              <option value="pending">Pending</option>
              <option value="accepted">Accepted</option>
              <option value="partial_delivered">Partial Delivered</option>
              <option value="delivered">Delivered</option>
              <option value="converted">Converted</option>
              <option value="rejected">Rejected</option>
              <option value="expired">Expired</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            {filteredCommercialDocs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No commercial documents yet. Create a Proforma Invoice, Quotation, Estimate, or Delivery Challan above.
              </div>
            ) : (
              <>
              <div className="lg:hidden">
                <ListHeading start="Document" end="Amount" />
                <div className="divide-y divide-slate-200">
                  {filteredCommercialDocs.map((cdoc) => (
                    <div key={cdoc.id} className="px-3 py-2 space-y-1.5">
                      <div className="flex items-start gap-2">
                        <span className="flex-1 min-w-0">
                          <span dir="auto" className="block text-sm font-semibold text-slate-900 truncate">
                            {cdoc.partyName || 'Walk-in'}
                          </span>
                          <span className="block text-[11px] text-slate-500 truncate">
                            #{cdoc.docNumber} · {COMMERCIAL_LABELS[cdoc.docType]} · {formatDate(cdoc.date)}
                          </span>
                          {cdoc.convertedVoucherNumber && (
                            <span className="block text-[11px] text-slate-500">→ #{cdoc.convertedVoucherNumber}</span>
                          )}
                        </span>
                        <span className="shrink-0 text-sm font-bold font-mono-num text-slate-900">
                          {formatCurrency(cdoc.grandTotal, currency)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {commercialStatus(cdoc)}
                        <div className="flex items-center gap-1.5">{commercialActions(cdoc)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left">Doc #</th>
                      <th className="px-3 py-2 text-left">Type</th>
                      <th className="px-3 py-2 text-left">Customer</th>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2 text-center">Status</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCommercialDocs.map((cdoc) => (
                      <tr key={cdoc.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono-num font-bold text-[#087C46]">
                          #{cdoc.docNumber}
                          {cdoc.convertedVoucherNumber && (
                            <div className="text-[10px] text-slate-500">
                              → #{cdoc.convertedVoucherNumber}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">{COMMERCIAL_LABELS[cdoc.docType]}</td>
                        <td className="px-3 py-2.5 font-medium text-slate-900">
                          <AccountLink id={cdoc.partyAccountId} name={cdoc.partyName || 'Walk-in'} />
                        </td>
                        <td className="px-3 py-2.5 font-mono-num text-slate-600">{formatDate(cdoc.date)}</td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-bold">
                          {formatCurrency(cdoc.grandTotal, currency)}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {commercialStatus(cdoc)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {commercialActions(cdoc)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: RECURRING INVOICES */}
      {subTab === 'recurring' && <RecurringInvoicesPanel />}

      {/* SUB-TAB 4: INVOICE TEMPLATES */}
      {subTab === 'templates' && <InvoiceTemplatesPanel />}

      {/* DETAIL / INSPECTOR MODAL */}
      {selectedVoucher && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center sm:p-4">
          <BackCloses close={() => setSelectedVoucher(null)} />
          <div
            role="dialog"
            aria-label="Voucher details"
            className="bg-white w-full h-[100dvh] sm:h-auto sm:max-w-2xl sm:max-h-[92dvh] sm:rounded-xl flex flex-col overflow-hidden shadow-2xl"
          >
            <PopupHeader title={`${voucherLabel(selectedVoucher, t.vouchers)} #${selectedVoucher.voucherNumber}`} subtitle={`Date: ${formatDate(selectedVoucher.date)} · Status: ${getEffectiveStatus(selectedVoucher).toUpperCase()}`} onClose={() => setSelectedVoucher(null)} />

            <div className="p-4 overflow-y-auto space-y-3 text-xs flex-1">
              <div className="rounded-2xl bg-gradient-to-br from-[#064E2E] to-[#087C46] text-white p-4 flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-2xl font-bold tabular-nums break-words leading-tight">
                    {formatCurrency(selectedVoucher.grandTotal, selectedVoucher.currencyCode || currency)}
                  </div>
                  <div className="text-emerald-100 truncate">
                    {selectedVoucher.partyName || selectedVoucher.primaryAccountName || 'Cash'} · {formatDate(selectedVoucher.date)}
                  </div>
                </div>
                <span className={`shrink-0 px-2 py-1 rounded-lg text-[10px] font-bold uppercase ${statusBadgeClass(getEffectiveStatus(selectedVoucher))}`}>
                  {getEffectiveStatus(selectedVoucher)}
                </span>
              </div>
              {isManufacturing(selectedVoucher) ? (
                <>
                  <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded border border-slate-200">
                    {[
                      ['Cost Of Components', selectedVoucher.subtotal || 0],
                      ['Manufacturing Expenses', selectedVoucher.otherCharges || 0],
                      ['Total Cost', selectedVoucher.grandTotal],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <span className="text-slate-500">{label}</span>
                        <div className="font-bold font-mono-num text-slate-900">{formatNumber(Number(value))}</div>
                      </div>
                    ))}
                  </div>
                  {(['consumed', 'produced'] as const).map((role) => (
                    <div key={role} className="overflow-x-auto">
                      <div className="font-bold text-slate-600 mb-1">
                        {role === 'consumed' ? 'Consumed Items' : 'Produced Items'}
                      </div>
                      <table className="w-full border border-slate-200 text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="px-2 py-1.5 text-left">Item</th>
                            <th className="px-2 py-1.5 text-left">Location</th>
                            <th className="px-2 py-1.5 text-right">Qty</th>
                            <th className="px-2 py-1.5 text-right">Rate</th>
                            <th className="px-2 py-1.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {(selectedVoucher.items || [])
                            .filter((it) => it.role === role)
                            .map((it, idx) => (
                              <tr key={idx}>
                                <td className="px-2 py-1.5">{it.name}</td>
                                <td className="px-2 py-1.5">{it.location}</td>
                                <td className="px-2 py-1.5 text-right font-mono-num">
                                  {it.quantity} {it.unit}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono-num">{formatNumber(it.rate)}</td>
                                <td className="px-2 py-1.5 text-right font-mono-num font-semibold">
                                  {formatNumber(it.lineTotal)}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </>
              ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-slate-50 p-3 rounded border border-slate-200">
                <div>
                  <span className="text-slate-500">Party / Account:</span>
                  <div className="font-bold text-slate-900">
                    <AccountLink
                      id={selectedVoucher.partyAccountId || selectedVoucher.primaryAccountId}
                      name={selectedVoucher.partyName || selectedVoucher.primaryAccountName || 'Cash'}
                      onOpen={() => setSelectedVoucher(null)}
                    />
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Paid / Remaining:</span>
                  <div className="font-mono-num font-semibold text-slate-800">
                    {formatNumber(selectedVoucher.paidAmount)} /{' '}
                    <span className="text-orange-700">
                      {formatNumber(selectedVoucher.remainingAmount)}
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-slate-500">Total Amount:</span>
                  <div className="font-bold text-sm font-mono-num text-[#087C46]">
                    {formatCurrency(selectedVoucher.grandTotal, selectedVoucher.currencyCode || currency)}
                  </div>
                  {selectedVoucher.currencyCode &&
                    selectedVoucher.currencyCode !== currency &&
                    selectedVoucher.baseGrandTotal !== undefined && (
                      <div className="text-[10px] text-slate-500 font-mono-num">
                        Base: {formatCurrency(selectedVoucher.baseGrandTotal, currency)} (@{' '}
                        {selectedVoucher.exchangeRate || 1})
                      </div>
                    )}
                </div>
              </div>
              )}

              {(selectedVoucher.chequeNumber || selectedVoucher.chequeStatus) && (
                <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
                  {selectedVoucher.chequeNumber && (
                    <span>
                      <strong>Cheque #:</strong>{' '}
                      <span className="font-mono-num">{selectedVoucher.chequeNumber}</span>
                    </span>
                  )}
                  {selectedVoucher.chequeDate && (
                    <span>
                      <strong>Cheque Date:</strong> {selectedVoucher.chequeDate}
                    </span>
                  )}
                  {selectedVoucher.chequeStatus && (
                    <span className="uppercase font-bold text-[#087C46]">
                      Status: {selectedVoucher.chequeStatus}
                    </span>
                  )}
                </div>
              )}

              {selectedVoucher.status === 'draft' && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 p-2.5 rounded flex items-center justify-between">
                  <span>Draft invoice — not yet posted to double-entry ledger or inventory stock.</span>
                  <button
                    type="button"
                    disabled={busyId === selectedVoucher.id}
                    onClick={() => handleApproveAndIssueDraft(selectedVoucher)}
                    className="px-2.5 py-1 bg-[#087C46] text-white rounded font-bold cursor-pointer"
                  >
                    Approve &amp; Issue
                  </button>
                </div>
              )}

              {selectedVoucher.cancelledReason && (
                <div className="bg-red-50 border border-red-200 text-red-700 p-2.5 rounded">
                  <strong>Cancelled:</strong> {selectedVoucher.cancelledReason}
                </div>
              )}

              {!isManufacturing(selectedVoucher) && selectedVoucher.items && selectedVoucher.items.length > 0 && (
                <table className="w-full border border-slate-200 text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-2 py-1.5 text-left">Item</th>
                      <th className="px-2 py-1.5 text-right">Qty</th>
                      <th className="px-2 py-1.5 text-right">Rate</th>
                      <th className="px-2 py-1.5 text-right">Tax</th>
                      <th className="px-2 py-1.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedVoucher.items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="px-2 py-1.5">{it.name}</td>
                        <td className="px-2 py-1.5 text-right font-mono-num">
                          {it.quantity} {it.unit}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono-num">
                          {formatNumber(it.rate)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono-num">
                          {formatNumber(it.taxAmount)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono-num font-semibold">
                          {formatNumber(it.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {selectedVoucher.journalLines && selectedVoucher.journalLines.length > 0 && (
                <div>
                  <div className="font-bold text-slate-600 mb-1">Double-Entry Ledger Postings</div>
                  <table className="w-full border border-slate-200 text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-2 py-1.5 text-left">Account</th>
                        <th className="px-2 py-1.5 text-right">Debit</th>
                        <th className="px-2 py-1.5 text-right">Credit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedVoucher.journalLines.map((jl, idx) => (
                        <tr key={idx}>
                          <td className="px-2 py-1.5"><AccountLink id={jl.accountId} name={jl.accountName} onOpen={() => setSelectedVoucher(null)} />
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono-num">
                            {jl.debit > 0 ? formatNumber(jl.debit) : '-'}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono-num">
                            {jl.credit > 0 ? formatNumber(jl.credit) : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {selectedVoucher.narration && (
                <div className="text-slate-600">
                  <span className="font-semibold">Narration: </span>
                  {selectedVoucher.narration}
                </div>
              )}
            </div>

            {detailDueOpen && canChangeDueDate(selectedVoucher, can) && (
              <DueDatePanel
                key={selectedVoucher.id}
                voucher={selectedVoucher}
                uid={activeBusinessId!}
                onCancel={() => setDetailDueOpen(false)}
                onSaved={() => {
                  setDetailDueOpen(false);
                  setSelectedVoucher(null);
                }}
              />
            )}
            <div className="bg-slate-50 border-t border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {selectedVoucher.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelReason('Cancelled by user');
                      setCancelTarget(selectedVoucher);
                    }}
                    className="px-2.5 py-1.5 border border-red-200 text-red-600 hover:bg-red-50 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" /> Cancel &amp; Reverse
                  </button>
                )}
                {(selectedVoucher.status === 'draft' || selectedVoucher.status === 'cancelled') && (
                  <button
                    type="button"
                    disabled={busyId === selectedVoucher.id}
                    onClick={() => handleDeleteDraft(selectedVoucher)}
                    className="px-2.5 py-1.5 text-red-600 hover:bg-red-50 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(selectedVoucher.status === 'draft' || selectedVoucher.isDraft) && (
                  <button
                    type="button"
                    onClick={() => {
                      openVoucherModal(selectedVoucher.voucherType, { editDraft: selectedVoucher });
                      setSelectedVoucher(null);
                    }}
                    className="px-2.5 py-1.5 border border-amber-300 bg-white text-amber-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" /> Edit Draft
                  </button>
                )}
                {((mayCorrect && canCorrectVoucher(selectedVoucher)) || (isStockEntryVoucher(selectedVoucher) && canEditStock)) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedVoucher;
                      setSelectedVoucher(null);
                      if (isStockEntryVoucher(target)) editStockEntry(target);
                      else editPosted(target);
                    }}
                    className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" /> Edit
                  </button>
                )}
                {!isManufacturing(selectedVoucher) && (
                  <button
                    type="button"
                    onClick={() => {
                      openVoucherModal(selectedVoucher.voucherType, { duplicateFrom: selectedVoucher });
                      setSelectedVoucher(null);
                    }}
                    className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Duplicate
                  </button>
                )}
                {isManufacturing(selectedVoucher) ? (
                  <>
                    {canManufacture && selectedVoucher.status !== 'cancelled' && selectedVoucher.status !== 'draft' && !selectedVoucher.isDraft && (
                      <button
                        type="button"
                        onClick={() => {
                          setManufacturing({ replaces: selectedVoucher });
                          setSelectedVoucher(null);
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" /> Edit
                      </button>
                    )}
                    {canManufacture && (
                      <button
                        type="button"
                        onClick={() => {
                          setManufacturing({ copyFrom: selectedVoucher });
                          setSelectedVoucher(null);
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" /> Duplicate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => exportManufacturingPDF(selectedVoucher, business, formatDate(selectedVoucher.date))}
                      className="px-2.5 py-1.5 bg-[#087C46] text-white rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <FileDown className="w-3.5 h-3.5" /> PDF
                    </button>
                  </>
                ) : (
                <>
                {(selectedVoucher.voucherType === 'sales' ||
                  selectedVoucher.voucherType === 'purchase') &&
                  selectedVoucher.status !== 'draft' &&
                  selectedVoucher.status !== 'cancelled' && (
                    <>
                      {canChangeDueDate(selectedVoucher, can) && (
                        <button
                          type="button"
                          onClick={() => setDetailDueOpen((open) => !open)}
                          className={`px-2.5 py-1.5 rounded text-xs font-semibold cursor-pointer border ${isPastDue(selectedVoucher) ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-300 bg-white text-slate-700'}`}
                        >
                          {isPastDue(selectedVoucher) ? 'Overdue - change date' : 'Mark Overdue'}
                        </button>
                      )}
                      {(selectedVoucher.voucherType === 'sales' || selectedVoucher.voucherType === 'purchase') &&
                        selectedVoucher.remainingAmount > 0.001 && activeBusinessId && can('recordPayments') && (
                        <button
                          type="button"
                          data-testid="mark-paid"
                          onClick={() => {
                            const target = selectedVoucher;
                            void confirmPaidMark(activeBusinessId, target, target.status !== 'paid').then((done) => done && setSelectedVoucher(null));
                          }}
                          title="Only the status changes. No payment, no account change."
                          className="px-2.5 py-1.5 bg-[#087C46] text-white rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> {selectedVoucher.status === 'paid' ? 'Mark Unpaid' : 'Mark as Paid'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const target = selectedVoucher;
                          setSelectedVoucher(null);
                          setPaymentModalVoucher(target);
                        }}
                        className="px-2.5 py-1.5 bg-blue-600 text-white rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Wallet className="w-3.5 h-3.5" /> Record Payment
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const target = selectedVoucher;
                          setSelectedVoucher(null);
                          openVoucherModal(
                            target.voucherType === 'sales' ? 'credit_note' : 'debit_note',
                            {
                              partyId: target.partyAccountId || undefined,
                              linkedVoucher: target,
                            }
                          );
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold cursor-pointer"
                      >
                        {selectedVoucher.voucherType === 'sales' ? 'Credit Note' : 'Debit Note'}
                      </button>
                    </>
                  )}

                {selectedVoucher.status !== 'draft' &&
                  selectedVoucher.status !== 'cancelled' &&
                  selectedVoucher.workflowStatus !== 'sent' && (
                    <button
                      type="button"
                      onClick={() =>
                        activeBusinessId &&
                        updateVoucherWorkflowStatus(
                          activeBusinessId,
                          selectedVoucher.id,
                          'sent' as DocumentWorkflowStatus
                        )
                      }
                      className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold cursor-pointer"
                    >
                      Mark Sent
                    </button>
                  )}

                <button
                  type="button"
                  onClick={() => {
                    const target = selectedVoucher;
                    setSelectedVoucher(null);
                    setPreviewVoucher(target);
                  }}
                  className="px-2.5 py-1.5 border border-[#087C46] text-[#087C46] bg-emerald-50 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" /> Preview / Share
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const relPmts = payments.filter(
                      (p) =>
                        p.voucherId === selectedVoucher.id ||
                        p.linkedVoucherId === selectedVoucher.id
                    );
                    const tpl =
                      invoiceTemplates.find((tp) => tp.id === selectedVoucher.templateId) || null;
                    void saveInvoicePdf(selectedVoucher, business, relPmts, tpl);
                  }}
                  className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" /> PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const relPmts = payments.filter(
                      (p) =>
                        p.voucherId === selectedVoucher.id ||
                        p.linkedVoucherId === selectedVoucher.id
                    );
                    const tpl =
                      invoiceTemplates.find((tp) => tp.id === selectedVoucher.templateId) || null;
                    void printInvoicePdf(selectedVoucher, business, relPmts, tpl);
                  }}
                  className="px-2.5 py-1.5 bg-[#087C46] text-white rounded text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
                </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cancel / Reversal Confirmation Modal (No window.prompt) */}
      {cancelTarget && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <BackCloses close={() => setCancelTarget(null)} />
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-md overflow-hidden shadow-2xl">
            <PopupHeader danger title={`Cancel & Reverse #${cancelTarget.voucherNumber}`} onClose={() => setCancelTarget(null)} />
            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-600">
                Cancelling posts reversing double-entry journal lines and restores inventory stock cleanly for audit accuracy.
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Cancellation Reason *
                </label>
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              {paymentsNote(cancelTarget) && (
                <p className="text-xs font-semibold text-amber-700">{paymentsNote(cancelTarget)}</p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  className="px-3 py-1.5 border border-slate-300 rounded font-semibold bg-white cursor-pointer"
                >
                  Keep Invoice
                </button>
                <button
                  type="button"
                  disabled={busyId === cancelTarget.id}
                  onClick={handleConfirmCancel}
                  className="px-3.5 py-1.5 bg-red-600 text-white rounded font-bold cursor-pointer"
                >
                  {busyId === cancelTarget.id ? 'Reversing...' : 'Confirm Cancel & Reverse'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {manufacturing && (
        <ManufacturingJournal
          copyFrom={manufacturing.copyFrom}
          replaces={manufacturing.replaces}
          onClose={(saved) => {
            setManufacturing(null);
            if (saved) setFeedback({ type: 'ok', msg: manufacturing.replaces ? `Manufacturing journal #${saved} corrected. Stock and cost updated.` : `Saved manufacturing journal #${saved}. Stock and cost updated.` });
          }}
        />
      )}

      {previewVoucher && (
        <InvoicePreviewModal
          voucher={previewVoucher}
          business={business}
          payments={payments}
          templates={invoiceTemplates}
          uid={activeBusinessId}
          onClose={() => setPreviewVoucher(null)}
          onEdit={(target) => {
            setPreviewVoucher(null);
            editPosted(target);
          }}
          onReceivePayment={(target) => {
            setPreviewVoucher(null);
            setPaymentModalVoucher(target);
          }}
        />
      )}

      {paymentModalVoucher && activeBusinessId && (
        <PartialPaymentModal
          uid={activeBusinessId}
          invoice={paymentModalVoucher}
          business={business}
          accounts={accounts}
          payments={payments}
          onClose={() => setPaymentModalVoucher(null)}
        />
      )}
    </div>
  );
};

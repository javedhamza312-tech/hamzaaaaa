import React, { useEffect, useMemo, useState } from 'react';
import { confirmDelete } from '../lib/confirmDelete';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Coins,
  Copy,
  CreditCard,
  Download,
  Edit2,
  FileSpreadsheet,
  FileText,
  Landmark,
  BookUser,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Trash2,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { CashClosingPanel } from './CashClosingPanel';
import { buildAccountLedger, formatCurrency, formatNumber, isDebitNature } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportReportExcel, exportReportPDF } from '../lib/exportUtils';
import {
  createAccount,
  removeAccount,
  reconcileJournalEntries,
  setAccountActive,
  updateAccount,
  cancelVoucherWithReversal,
  updateChequeStatus,
} from '../services/firestoreService';
import {
  ACCOUNT_CATEGORIES,
  ACCOUNT_SUBGROUPS,
  AccountCategory,
  AccountWithBalance,
  round2,
  todayISO,
} from '../types/accounting';
import { NumericInput } from './NumericInput';
import { AddCustomerSheet } from './AddCustomerSheet';
import { PartyActivity } from './PartyActivity';
import { isReversibleCheque } from '../lib/cheques';
import { ChequePrintModal } from './ChequePrintModal';
import { voucherLabel } from '../lib/manufacturing';
import { detectContactPickerCapability, requestAndPickContacts } from '../lib/phoneContacts';

interface AccountsTabProps {
  initialCategory?: string;
  autoOpenCreate?: boolean;
  onAutoOpenConsumed?: () => void;
}

const CATEGORY_ICON: Record<AccountCategory, { icon: React.ReactNode; color: string }> = {
  'Cash-in-hand': { icon: <Wallet className="w-4 h-4" />, color: 'bg-emerald-50 text-[#087C46]' },
  'Bank Accounts': { icon: <Landmark className="w-4 h-4" />, color: 'bg-blue-50 text-blue-600' },
  Customers: { icon: <Users className="w-4 h-4" />, color: 'bg-orange-50 text-orange-600' },
  Suppliers: { icon: <Truck className="w-4 h-4" />, color: 'bg-red-50 text-red-600' },
  'Income Accounts': { icon: <ArrowUpRight className="w-4 h-4" />, color: 'bg-emerald-50 text-emerald-700' },
  'Expense Accounts': { icon: <ArrowDownLeft className="w-4 h-4" />, color: 'bg-red-50 text-red-600' },
  Assets: { icon: <Building2 className="w-4 h-4" />, color: 'bg-blue-50 text-blue-700' },
  Liabilities: { icon: <CreditCard className="w-4 h-4" />, color: 'bg-orange-50 text-orange-700' },
  'Capital Accounts': { icon: <Coins className="w-4 h-4" />, color: 'bg-teal-50 text-teal-700' },
};

export const AccountsTab: React.FC<AccountsTabProps> = ({
  initialCategory = 'All',
  autoOpenCreate = false,
  onAutoOpenConsumed,
}) => {
  const formatDate = useFormatDate();
  const {
    activeBusinessId,
    can,
    business,
    accountsWithBalances,
    journalEntries,
    vouchers,
    openVoucherModal,
    t,
    missingSystemAccounts,
    chartRepairing,
    chartReport,
    repairChartOfAccounts,
  } = useBook();
  const [viewMode, setViewMode] = useState<'coa' | 'reconcile' | 'cheques' | 'closing'>('coa');
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory);
  const [groupFilter, setGroupFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [reminderCopied, setReminderCopied] = useState(false);

  // Bank Reconciliation state
  const [reconAccountId, setReconAccountId] = useState<string>('');
  const [reconFilter, setReconFilter] = useState<'all' | 'unreconciled' | 'reconciled'>('all');
  const [pendingReconcile, setPendingReconcile] = useState<Record<string, boolean>>({});
  const [reconSaving, setReconSaving] = useState(false);

  // Cheque Register state
  const [chequeFilter, setChequeFilter] = useState<'all' | 'pending' | 'cleared' | 'bounced'>('all');
  const [printingCheque, setPrintingCheque] = useState<{
    voucherNumber: string;
    partyName: string;
    amount: number;
    chequeDate: string;
  } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [contactSheetOpen, setContactSheetOpen] = useState(false);
  // Only some phone browsers (mainly Chrome on Android) let a website open the contact list.
  const canPickContacts = useMemo(() => detectContactPickerCapability().mode !== 'unsupported', []);
  const [editingAccount, setEditingAccount] = useState<AccountWithBalance | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<AccountCategory>('Customers');
  const [subGroup, setSubGroup] = useState('');
  const [groupName, setGroupName] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [openingType, setOpeningType] = useState<'Dr' | 'Cr'>('Dr');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [ntn, setNtn] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  // Accounts being deleted right now: taken off the screen at once, before the server answers.
  const [removing, setRemoving] = useState<string[]>([]);

  const currency = business?.currency || 'PKR';

  const bankAndCashAccounts = useMemo(
    () =>
      accountsWithBalances.filter(
        (a) => a.category === 'Bank Accounts' || a.category === 'Cash-in-hand'
      ),
    [accountsWithBalances]
  );

  const activeReconAccount = useMemo(
    () =>
      bankAndCashAccounts.find((a) => a.id === reconAccountId) ||
      bankAndCashAccounts.find((a) => a.category === 'Bank Accounts') ||
      bankAndCashAccounts[0] ||
      null,
    [bankAndCashAccounts, reconAccountId]
  );

  const reconEntries = useMemo(() => {
    if (!activeReconAccount) return [];
    return journalEntries
      .filter((e) => e.accountId === activeReconAccount.id)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [journalEntries, activeReconAccount]);

  const reconStats = useMemo(() => {
    if (!activeReconAccount) {
      return { bookBalance: 0, clearedBalance: 0, unclearedDiff: 0, pendingCount: 0 };
    }
    const openingSigned =
      activeReconAccount.openingType === 'Dr'
        ? activeReconAccount.openingBalance
        : -activeReconAccount.openingBalance;
    let clearedDelta = 0;
    let pendingCount = 0;
    for (const e of reconEntries) {
      const isRec =
        pendingReconcile[e.id] !== undefined ? pendingReconcile[e.id] : Boolean(e.reconciled);
      const net = round2((Number(e.debit) || 0) - (Number(e.credit) || 0));
      if (isRec) clearedDelta = round2(clearedDelta + net);
      else pendingCount++;
    }
    const clearedBalance = round2(openingSigned + clearedDelta);
    const bookBalance =
      activeReconAccount.balanceSide === 'Dr'
        ? activeReconAccount.netBalance
        : -activeReconAccount.netBalance;
    return {
      bookBalance,
      clearedBalance,
      unclearedDiff: round2(bookBalance - clearedBalance),
      pendingCount,
    };
  }, [activeReconAccount, reconEntries, pendingReconcile]);

  const chequeRows = useMemo(() => {
    const voucherById = new Map(vouchers.map((v) => [v.id, v]));
    const byVoucherOrEntry = new Map<
      string,
      {
        key: string;
        voucherId?: string;
        voucherNumber: string;
        date: string;
        chequeNumber: string;
        chequeDate: string;
        chequeStatus: 'pending' | 'cleared' | 'bounced';
        partyName: string;
        accountName: string;
        amount: number;
        entryIds: string[];
        /** Money leaves the bank: a cheque we write and can print. */
        outgoing: boolean;
        cancelled: boolean;
        /** A receipt or payment still in the books: a bounce has to reverse it. */
        reversible: boolean;
      }
    >();

    for (const je of journalEntries) {
      const v = je.voucherId ? voucherById.get(je.voucherId) : undefined;
      const isCheque =
        Boolean(je.chequeNumber) ||
        Boolean(v?.chequeNumber) ||
        v?.paymentMethod === 'Cheque';
      if (!isCheque) continue;
      if (je.accountCategory !== 'Bank Accounts' && je.accountCategory !== 'Cash-in-hand') continue;

      const key = je.voucherId || je.id;
      const existing = byVoucherOrEntry.get(key);
      const amt = round2(Math.max(Number(je.debit) || 0, Number(je.credit) || 0));
      const status =
        je.chequeStatus || v?.chequeStatus || 'pending';
      const paysOut = je.accountCategory === 'Bank Accounts' && Number(je.credit) > 0 && v?.status !== 'cancelled';
      if (existing) {
        existing.entryIds.push(je.id);
        existing.outgoing = existing.outgoing || paysOut;
      } else {
        byVoucherOrEntry.set(key, {
          key,
          voucherId: v?.id || je.voucherId,
          voucherNumber: je.voucherNumber || v?.voucherNumber || '-',
          date: je.date,
          chequeNumber: je.chequeNumber || v?.chequeNumber || 'N/A',
          chequeDate: je.chequeDate || v?.chequeDate || je.date,
          chequeStatus: status,
          partyName: v?.partyName || je.narration || '-',
          accountName: je.accountName,
          amount: amt || Number(v?.grandTotal || 0),
          entryIds: [je.id],
          outgoing: paysOut,
          cancelled: v?.status === 'cancelled',
          reversible: isReversibleCheque(v),
        });
      }
    }

    for (const v of vouchers) {
      if (!v.chequeNumber && v.paymentMethod !== 'Cheque') continue;
      if (byVoucherOrEntry.has(v.id)) continue;
      byVoucherOrEntry.set(v.id, {
        key: v.id,
        voucherId: v.id,
        voucherNumber: v.voucherNumber,
        date: v.date,
        chequeNumber: v.chequeNumber || 'N/A',
        chequeDate: v.chequeDate || v.date,
        chequeStatus: v.chequeStatus || 'pending',
        partyName: v.partyName || v.primaryAccountName || '-',
        accountName: v.paymentAccountName || 'Bank / Cash',
        amount: v.paidAmount || v.grandTotal || 0,
        entryIds: [],
        outgoing: v.status !== 'cancelled' && (v.voucherType === 'payment' || v.voucherType === 'purchase'),
        cancelled: v.status === 'cancelled',
        reversible: isReversibleCheque(v),
      });
    }

    return Array.from(byVoucherOrEntry.values())
      .filter((r) => chequeFilter === 'all' || r.chequeStatus === chequeFilter)
      .sort((a, b) => (a.chequeDate < b.chequeDate ? 1 : -1));
  }, [journalEntries, vouchers, chequeFilter]);

  const listedAccounts = accountsWithBalances.filter((a) => a.isActive !== false);
  const deletedCount = accountsWithBalances.length - listedAccounts.length;

  const availableGroups = useMemo(() => {
    const set = new Set<string>();
    for (const a of accountsWithBalances) {
      if (selectedCategory !== 'All' && a.category !== selectedCategory) continue;
      if (a.groupName && a.groupName.trim()) set.add(a.groupName.trim());
    }
    return Array.from(set).sort();
  }, [accountsWithBalances, selectedCategory]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accountsWithBalances.filter((a) => {
      if (removing.includes(a.id)) return false;
      if ((a.isActive === false) !== showDeleted) return false;
      if (selectedCategory !== 'All' && a.category !== selectedCategory) return false;
      if (groupFilter !== 'All' && (a.groupName || '').trim() !== groupFilter) return false;
      if (
        q &&
        !a.name.toLowerCase().includes(q) &&
        !(a.phone || '').toLowerCase().includes(q) &&
        !(a.groupName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [accountsWithBalances, selectedCategory, groupFilter, search, showDeleted, removing]);

  // Long ledgers start with the latest entries; the id remembers which account was opened fully.
  const [showAllLedger, setShowAllLedger] = useState('');
  const selectedAccount = useMemo(
    () => accountsWithBalances.find((a) => a.id === selectedAccountId) || null,
    [accountsWithBalances, selectedAccountId]
  );

  const accountLedger = useMemo(() => {
    if (!selectedAccount) return null;
    return buildAccountLedger(selectedAccount, journalEntries);
  }, [selectedAccount, journalEntries]);

  const partyVouchers = useMemo(() => {
    if (!selectedAccount) return [];
    return vouchers.filter(
      (v) =>
        v.partyAccountId === selectedAccount.id ||
        v.primaryAccountId === selectedAccount.id ||
        v.paymentAccountId === selectedAccount.id
    );
  }, [selectedAccount, vouchers]);

  const openCreateModal = (presetCat?: AccountCategory) => {
    const cat =
      presetCat ||
      (selectedCategory !== 'All' ? (selectedCategory as AccountCategory) : 'Customers');
    setEditingAccount(null);
    setName('');
    setCategory(cat);
    setSubGroup(ACCOUNT_SUBGROUPS[cat]?.[0] || '');
    setGroupName('');
    setOpeningBalance('');
    setOpeningType(isDebitNature(cat) ? 'Dr' : 'Cr');
    setPhone('');
    setAddress('');
    setNtn('');
    setNotes('');
    setFormError(null);
    setFormOpen(true);
  };

  useEffect(() => {
    if (!autoOpenCreate) return;
    setViewMode('coa');
    openCreateModal();
    onAutoOpenConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenCreate]);

  // Fills the form from one contact chosen by the user; nothing is saved until they press Save.
  const fillFromPhoneContact = async () => {
    setFormError(null);
    const result = await requestAndPickContacts({ allowMultiple: false });
    if (result.status === 'picked') {
      const contact = result.contacts[0];
      setName((current) => contact.name || current);
      setPhone(contact.selectedPhone || contact.phones[0] || '');
      setAddress((current) => [contact.address, contact.city].filter(Boolean).join(', ') || current);
    } else if (result.status !== 'cancelled' && result.status !== 'empty') {
      setFormError(result.message);
    }
  };

  const openEditModal = (acc: AccountWithBalance) => {
    setEditingAccount(acc);
    setName(acc.name);
    setCategory(acc.category);
    setSubGroup(acc.subGroup || ACCOUNT_SUBGROUPS[acc.category]?.[0] || '');
    setGroupName(acc.groupName || '');
    setOpeningBalance(String(acc.openingBalance));
    setOpeningType(acc.openingType);
    setPhone(acc.phone || '');
    setAddress(acc.address || '');
    setNtn(acc.ntn || '');
    setNotes(acc.notes || '');
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !name.trim()) {
      setFormError('Account name is required.');
      return;
    }
    if (!can('manageAccounts') && !can('manageCustomers') && !can('manageSuppliers')) {
      setFormError('You do not have permission to create or modify accounts.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editingAccount) {
        await updateAccount(activeBusinessId, editingAccount.id, {
          name,
          category,
          subGroup: subGroup.trim(),
          groupName: groupName.trim(),
          openingBalance: Number(openingBalance) || 0,
          openingType,
          phone,
          address,
          ntn,
          notes,
        });
      } else {
        await createAccount(activeBusinessId, {
          name,
          category,
          subGroup: subGroup.trim(),
          groupName: groupName.trim(),
          openingBalance: Number(openingBalance) || 0,
          openingType,
          phone,
          address,
          ntn,
          notes,
        });
      }
      setFormOpen(false);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err, 'Failed to save account.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveReconciliation = async () => {
    if (!activeBusinessId) return;
    if (!can('postJournals') && !can('manageAccounts')) {
      setBannerNotice('You do not have permission to reconcile bank or ledger entries.');
      return;
    }
    const updates = Object.entries(pendingReconcile).map(([id, reconciled]) => ({
      id,
      reconciled,
      reconciledDate: reconciled ? todayISO() : '',
    }));
    if (updates.length === 0) return;
    setReconSaving(true);
    setBannerNotice(null);
    try {
      await reconcileJournalEntries(activeBusinessId, updates);
      setPendingReconcile({});
      setBannerNotice(`Saved reconciliation for ${updates.length} ledger entries.`);
    } catch (err) {
      setBannerNotice(getFriendlyErrorMessage(err, 'Failed to save bank reconciliation.'));
    } finally {
      setReconSaving(false);
    }
  };

  const handleChequeAction = async (
    nextStatus: 'pending' | 'cleared' | 'bounced',
    entryIds: string[],
    voucherId?: string
  ) => {
    if (!activeBusinessId) return;
    if (!can('postJournals') && !can('manageAccounts')) {
      setBannerNotice('You do not have permission to update cheque clearing status.');
      return;
    }
    setBannerNotice(null);
    const voucher = vouchers.find((v) => v.id === voucherId);
    const reverse = nextStatus === 'bounced' && isReversibleCheque(voucher);
    if (
      reverse &&
      !(await confirmDelete(
        `Cheque bounced? #${voucher!.voucherNumber} will be cancelled and reversed, so the amount is due again.`
      ))
    ) {
      return;
    }
    try {
      if (reverse) await cancelVoucherWithReversal(activeBusinessId, voucher!, 'Cheque bounced');
      await updateChequeStatus(activeBusinessId, nextStatus, entryIds, voucherId);
      setBannerNotice(
        reverse
          ? `Cheque bounced: #${voucher!.voucherNumber} is reversed.`
          : nextStatus === 'bounced' && voucher && voucher.status !== 'cancelled'
            ? `Marked as bounced. The accounts of #${voucher.voucherNumber} did not change: correct it in Transactions.`
            : `Cheque status updated to ${nextStatus.toUpperCase()}.`
      );
    } catch (err) {
      setBannerNotice(getFriendlyErrorMessage(err, 'Failed to update cheque status.'));
    }
  };

  const handleDelete = async (acc: AccountWithBalance) => {
    if (!activeBusinessId || acc.isSystem) return;
    // Also shown as an alert: the banner is off screen when scrolled down to the delete button.
    const refuse = (text: string) => {
      setBannerNotice(text);
      window.alert(text);
    };
    if (!can('manageAccounts')) {
      refuse('Only users with Manage Accounts permission can delete accounts.');
      return;
    }
    if (!(await confirmDelete(`Are you sure you want to delete "${acc.name}"?`))) return;
    setBannerNotice(null);
    setRemoving((ids) => [...ids, acc.id]);
    setSelectedAccountId(null);
    try {
      if ((await removeAccount(activeBusinessId, acc, acc.transactionCount > 0)) === 'hidden') {
        setBannerNotice(`"${acc.name}" deleted. Its old entries stay in reports.`);
      }
    } catch (err) {
      refuse(getFriendlyErrorMessage(err, 'Failed to delete account.'));
    } finally {
      setRemoving((ids) => ids.filter((id) => id !== acc.id));
    }
  };

  const handleRestore = async (acc: AccountWithBalance) => {
    if (!activeBusinessId || acc.isSystem) return;
    if (!can('manageAccounts')) {
      setBannerNotice('Only users with Manage Accounts permission can restore accounts.');
      return;
    }
    setBannerNotice(null);
    try {
      await setAccountActive(activeBusinessId, acc, true);
      setBannerNotice(`"${acc.name}" restored.`);
    } catch (err) {
      setBannerNotice(getFriendlyErrorMessage(err, 'Failed to restore account.'));
    }
  };

  const handleRepairChart = async () => {
    setBannerNotice(null);
    const report = await repairChartOfAccounts();
    if (!report) return;
    const parts: string[] = [];
    parts.push(report.created.length ? `Created: ${report.created.join(', ')}.` : 'No accounts needed creating.');
    if (report.linked.length) parts.push(`Linked existing: ${report.linked.join('; ')}.`);
    if (report.backfilled.length) parts.push(`Re-linked ${report.backfilled.length} older account(s) to this business.`);
    if (report.missingAfterRepair.length) parts.push(`NOT verified: ${report.missingAfterRepair.join(', ')}.`);
    if (report.conflicts.length) parts.push(`Needs review: ${report.conflicts.join(' | ')}`);
    setBannerNotice(parts.join(' '));
  };

  const handleExportLedgerPDF = () => {
    if (!selectedAccount || !accountLedger) return;
    exportReportPDF({
      title: `Account Ledger — ${selectedAccount.name}`,
      subtitle: `${selectedAccount.category} | Opening: ${formatCurrency(
        Math.abs(accountLedger.openingSigned),
        currency
      )} ${accountLedger.openingSigned >= 0 ? 'Dr' : 'Cr'}`,
      columns: ['Date', 'Voucher #', 'Type', 'Narration', 'Debit', 'Credit', 'Balance'],
      rows: accountLedger.rows.map((r) => [
        r.date,
        r.voucherNumber,
        r.voucherType,
        r.narration,
        r.debit > 0 ? formatNumber(r.debit) : '-',
        r.credit > 0 ? formatNumber(r.credit) : '-',
        `${formatNumber(r.runningBalance)} ${r.balanceSide}`,
      ]),
      business,
      summaryLines: [
        [
          'Closing Balance',
          `${formatCurrency(Math.abs(accountLedger.closingSigned), currency)} ${
            accountLedger.closingSigned >= 0 ? 'Dr' : 'Cr'
          }`,
        ],
      ],
    });
  };

  const handleExportLedgerExcel = () => {
    if (!selectedAccount || !accountLedger) return;
    exportReportExcel({
      filename: `ledger_${selectedAccount.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      sheetName: 'Account Ledger',
      columns: ['Date', 'Voucher #', 'Type', 'Narration', 'Debit', 'Credit', 'Balance', 'Dr/Cr'],
      rows: accountLedger.rows.map((r) => [
        r.date,
        r.voucherNumber,
        r.voucherType,
        r.narration,
        r.debit,
        r.credit,
        r.runningBalance,
        r.balanceSide,
      ]),
    });
  };

  const handlePrintPartyStatement = () => {
    if (!selectedAccount || !accountLedger) return;
    const isParty = selectedAccount.category === 'Customers' || selectedAccount.category === 'Suppliers';
    const unpaidCount = partyVouchers.filter(
      (v) => v.status !== 'draft' && v.status !== 'cancelled' && v.remainingAmount > 0
    ).length;
    exportReportPDF({
      title: `${isParty ? 'Party Statement' : 'Account Statement'} — ${selectedAccount.name}`,
      subtitle: [
        selectedAccount.category,
        selectedAccount.groupName ? `Group: ${selectedAccount.groupName}` : '',
        selectedAccount.phone ? `Tel: ${selectedAccount.phone}` : '',
        `As of ${todayISO()}`,
      ]
        .filter(Boolean)
        .join(' | '),
      columns: ['Date', 'Voucher #', 'Type', 'Particulars', 'Debit', 'Credit', 'Running Balance'],
      rows: [
        [
          '-',
          'OPENING',
          '-',
          'Opening Balance Brought Forward',
          '-',
          '-',
          `${formatNumber(Math.abs(accountLedger.openingSigned))} ${accountLedger.openingSigned >= 0 ? 'Dr' : 'Cr'}`,
        ],
        ...accountLedger.rows.map((r) => [
          r.date,
          r.voucherNumber,
          r.voucherType,
          r.narration,
          r.debit > 0 ? formatNumber(r.debit) : '-',
          r.credit > 0 ? formatNumber(r.credit) : '-',
          `${formatNumber(r.runningBalance)} ${r.balanceSide}`,
        ]),
      ],
      business,
      summaryLines: [
        ['Total Debit', formatCurrency(selectedAccount.totalDebit, currency)],
        ['Total Credit', formatCurrency(selectedAccount.totalCredit, currency)],
        ['Open Invoices / Bills', String(unpaidCount)],
        [
          'Net Closing Balance',
          `${formatCurrency(selectedAccount.netBalance, currency)} ${selectedAccount.balanceSide}`,
        ],
      ],
    });
  };

  const buildPartyReminderMessage = (acc: AccountWithBalance): string => {
    const unpaidInvoices = partyVouchers.filter(
      (v) => v.status !== 'draft' && v.status !== 'cancelled' && v.remainingAmount > 0
    );
    const lines = [
      `Dear ${acc.name},`,
      `This is a polite account statement reminder from ${business?.businessName || 'HISABPRO'}.`,
      `Current Outstanding Balance: ${formatCurrency(acc.netBalance, currency)} (${acc.balanceSide})`,
    ];
    if (unpaidInvoices.length > 0) {
      lines.push(`Open Documents (${unpaidInvoices.length}):`);
      for (const v of unpaidInvoices.slice(0, 5)) {
        lines.push(`• #${v.voucherNumber} (${formatDate(v.date)}): Due ${formatCurrency(v.remainingAmount, currency)}`);
      }
    }
    if (business?.phone) lines.push(`For queries call: ${business.phone}`);
    lines.push('Thank you for your business.');
    return lines.join('\n');
  };

  const buildWhatsAppPartyReminderUrl = (acc: AccountWithBalance): string => {
    const raw = (acc.whatsappNumber || acc.phone || '').replace(/[^0-9]/g, '');
    const normalized = raw.startsWith('0') && raw.length === 11 ? `92${raw.slice(1)}` : raw;
    const text = encodeURIComponent(buildPartyReminderMessage(acc));
    return normalized ? `https://wa.me/${normalized}?text=${text}` : `https://wa.me/?text=${text}`;
  };

  const handleCopyReminder = async (acc: AccountWithBalance) => {
    try {
      await navigator.clipboard.writeText(buildPartyReminderMessage(acc));
      setReminderCopied(true);
      setTimeout(() => setReminderCopied(false), 2000);
    } catch {
      setBannerNotice('Clipboard permission unavailable in browser. Use the WhatsApp link instead.');
    }
  };

  return (
    <div className="space-y-4">
      {bannerNotice && (
        <div className="bg-orange-50 border border-orange-200 text-orange-800 text-xs rounded px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span>{bannerNotice}</span>
          <button onClick={() => setBannerNotice(null)} className="font-bold underline cursor-pointer shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {(missingSystemAccounts.length > 0 || (chartReport && chartReport.conflicts.length > 0)) && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="space-y-1">
            {missingSystemAccounts.length > 0 && (
              <span className="block">
                Missing system ledger accounts: {missingSystemAccounts.join(', ')}. Sales/Purchase posting needs them.
              </span>
            )}
            {chartReport && (
              <span className="block text-[11px]">
                Last repair — created: {chartReport.created.join(', ') || 'none'}; re-linked:{' '}
                {chartReport.backfilled.length}; found by id: {chartReport.hiddenFound.join(', ') || 'none'}
                {chartReport.existedUnexpectedly.length > 0 &&
                  `; already existed but unreadable: ${chartReport.existedUnexpectedly.join(', ')}`}
                {chartReport.missingAfterRepair.length > 0 && `; not verified: ${chartReport.missingAfterRepair.join(', ')}`}
                {chartReport.conflicts.length > 0 && `. Needs review: ${chartReport.conflicts.join(' | ')}`}
              </span>
            )}
          </span>
          {can('manageAccounts') && (
            <button
              onClick={() => void handleRepairChart()}
              disabled={chartRepairing}
              className="px-2.5 py-1 bg-amber-600 text-white rounded font-semibold disabled:opacity-60 cursor-pointer shrink-0"
            >
              {chartRepairing ? 'Repairing…' : 'Repair Chart of Accounts'}
            </button>
          )}
        </div>
      )}

      {/* Accounts Sub-View Switcher */}
      <div className="bg-white border border-slate-200 rounded-md p-1.5 flex flex-wrap gap-1">
        {(
          [
            { id: 'coa', label: 'Chart of Accounts', icon: BookOpen },
            { id: 'reconcile', label: 'Bank Reconciliation', icon: CheckCircle2 },
            { id: 'cheques', label: 'Cheque Register', icon: CreditCard },
            { id: 'closing', label: 'Cash Closing', icon: Wallet },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setViewMode(id)}
            className={`px-3 py-1.5 rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              viewMode === id ? 'bg-[#087C46] text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {viewMode === 'coa' && (
        <>
      {/* Top Action & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-md p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.common.search}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded focus:outline-none focus:border-[#087C46]"
            />
          </div>
          {availableGroups.length > 0 && (
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="min-h-[40px] border border-slate-300 rounded px-2.5 py-2 text-xs bg-white"
            >
              <option value="All">All Groups</option>
              {availableGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={() => openCreateModal()}
            className="min-h-[40px] px-3.5 py-2 bg-[#087C46] hover:bg-[#066237] text-white text-xs font-semibold rounded flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Account
          </button>
          {selectedCategory === 'Customers' && can('manageCustomers') && (
            <button
              type="button"
              onClick={() => setContactSheetOpen(true)}
              className="min-h-[40px] px-3.5 py-2 border border-[#087C46] text-[#087C46] text-xs font-semibold rounded flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <BookUser className="w-4 h-4" />
              Phone Contacts
            </button>
          )}
        </div>

        {/* 9 Account Categories Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            onClick={() => {
              setSelectedCategory('All');
              setGroupFilter('All');
            }}
            className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
              selectedCategory === 'All'
                ? 'bg-[#087C46] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            All ({listedAccounts.length})
          </button>
          {ACCOUNT_CATEGORIES.map((cat) => {
            const count = listedAccounts.filter((a) => a.category === cat).length;
            return (
              <button
                key={cat}
                onClick={() => {
                  setSelectedCategory(cat);
                  setGroupFilter('All');
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-[#087C46] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t.categories[cat]} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {(deletedCount > 0 || showDeleted) && (
        <button
          type="button"
          onClick={() => {
            setShowDeleted((v) => !v);
            setSelectedAccountId(null);
          }}
          className="text-xs font-semibold text-slate-600 underline cursor-pointer"
        >
          {showDeleted ? 'Back to accounts' : `Show deleted (${deletedCount})`}
        </button>
      )}

      {/* Account List + Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={`${selectedAccount ? 'lg:col-span-5' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-md overflow-hidden`}>
          {filtered.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm text-slate-500">{t.common.noRecords}</p>
              <button
                onClick={() => openCreateModal()}
                className="px-3.5 py-2 bg-[#087C46] text-white text-xs font-semibold rounded cursor-pointer"
              >
                + Add Account in {selectedCategory === 'All' ? 'Chart of Accounts' : selectedCategory}
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filtered.map((acc) => {
                const iconMeta = CATEGORY_ICON[acc.category];
                const isSelected = acc.id === selectedAccountId;
                const isParty = acc.category === 'Customers' || acc.category === 'Suppliers';
                const owesUs = acc.category === 'Customers' && acc.balanceSide === 'Dr' && Math.abs(acc.netBalance) > 0.001;
                const initials = acc.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((word) => Array.from(word)[0] || '')
                  .join('')
                  .toUpperCase();
                return (
                  <div key={acc.id} className={`flex items-center ${isSelected ? 'bg-emerald-50' : ''}`}>
                    <button
                      onClick={() => setSelectedAccountId(acc.id)}
                      className="flex-1 min-w-0 px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {isParty ? (
                          <span className="w-11 h-11 rounded-full border-2 border-teal-500 text-teal-700 text-sm font-semibold flex items-center justify-center shrink-0">
                            {initials}
                          </span>
                        ) : (
                          <span className={`w-8 h-8 rounded flex items-center justify-center shrink-0 ${iconMeta.color}`}>
                            {iconMeta.icon}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">{acc.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {isParty ? acc.phone || 'No phone saved' : t.categories[acc.category]}
                            {!isParty && acc.subGroup ? ` · ${acc.subGroup}` : ''}
                            {acc.groupName ? ` (${acc.groupName})` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-2">
                        <div className="text-right">
                          <div className={`text-sm font-semibold font-mono-num ${owesUs ? 'text-red-600' : 'text-slate-900'}`}>
                            {formatCurrency(acc.netBalance, currency)}
                          </div>
                          <div className="text-[10px] font-semibold text-slate-500">
                            {acc.balanceSide} · {acc.transactionCount} txns
                          </div>
                        </div>
                        {!owesUs && <ChevronRight className="w-4 h-4 text-slate-400" />}
                      </div>
                    </button>
                    {owesUs && (
                      <a
                        href={buildWhatsAppPartyReminderUrl(acc)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Send WhatsApp reminder to ${acc.name}`}
                        title="WhatsApp reminder"
                        className="mr-2.5 w-10 h-10 shrink-0 rounded-full bg-[#25D366] text-white flex items-center justify-center hover:brightness-95"
                      >
                        <MessageCircle className="w-5 h-5" />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Account / Customer / Supplier Profile & Full Ledger */}
        {selectedAccount && accountLedger && (
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">{selectedAccount.name}</h3>
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 mt-0.5">
                  <span>{selectedAccount.category}</span>
                  {selectedAccount.subGroup && <span>· {selectedAccount.subGroup}</span>}
                  {selectedAccount.groupName && <span>· Group: {selectedAccount.groupName}</span>}
                  {selectedAccount.phone && (
                    <span className="flex items-center gap-1">
                      · <Phone className="w-3 h-3" /> {selectedAccount.phone}
                    </span>
                  )}
                  {selectedAccount.ntn && <span>· NTN: {selectedAccount.ntn}</span>}
                </div>
                {selectedAccount.address && (
                  <p className="text-xs text-slate-500 mt-0.5">{selectedAccount.address}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => openEditModal(selectedAccount)}
                  className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200 rounded cursor-pointer"
                  title="Edit Account"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
                {!selectedAccount.isSystem && selectedAccount.isActive === false && can('manageAccounts') && (
                  <button
                    onClick={() => void handleRestore(selectedAccount)}
                    className="px-2 py-1 text-[11px] font-semibold text-slate-600 border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
                    title="Restore account"
                  >
                    Restore
                  </button>
                )}
                {!selectedAccount.isSystem && selectedAccount.isActive !== false && (
                  <button
                    onClick={() => void handleDelete(selectedAccount)}
                    className="p-2 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    title="Delete Account"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={() => setSelectedAccountId(null)}
                  className="p-2 text-slate-500 hover:text-slate-800 rounded lg:hidden cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Balance Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 text-xs">
              <div className="p-3">
                <div className="text-slate-500">{t.common.openingBalance}</div>
                <div className="font-bold font-mono-num text-slate-900 mt-0.5">
                  {formatCurrency(selectedAccount.openingBalance, currency)} {selectedAccount.openingType}
                </div>
              </div>
              <div className="p-3">
                <div className="text-slate-500">{t.common.debit}</div>
                <div className="font-bold font-mono-num text-slate-900 mt-0.5">
                  {formatCurrency(selectedAccount.totalDebit, currency)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-slate-500">{t.common.credit}</div>
                <div className="font-bold font-mono-num text-slate-900 mt-0.5">
                  {formatCurrency(selectedAccount.totalCredit, currency)}
                </div>
              </div>
              <div className="p-3 bg-emerald-50/40">
                <div className="text-slate-600 font-semibold">{t.common.currentBalance}</div>
                <div className="font-bold font-mono-num text-[#087C46] mt-0.5">
                  {formatCurrency(selectedAccount.netBalance, currency)} {selectedAccount.balanceSide}
                </div>
              </div>
            </div>

            {(selectedAccount.category === 'Customers' || selectedAccount.category === 'Suppliers') && (
              <PartyActivity
                key={selectedAccount.id}
                account={selectedAccount}
                vouchers={partyVouchers}
                onShowLedger={() => document.getElementById('account-ledger')?.scrollIntoView({ behavior: 'smooth' })}
              />
            )}

            {/* Quick Party Actions + CRM Statement & Reminders */}
            <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-white">
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedAccount.category === 'Customers' && (
                  <button
                    onClick={() => openVoucherModal('receipt', { partyId: selectedAccount.id })}
                    className="px-3 py-1.5 bg-[#087C46] text-white text-xs font-semibold rounded cursor-pointer"
                  >
                    + Receive Payment
                  </button>
                )}
                {selectedAccount.category === 'Suppliers' && (
                  <button
                    onClick={() => openVoucherModal('payment', { partyId: selectedAccount.id })}
                    className="px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded cursor-pointer"
                  >
                    + Pay Supplier
                  </button>
                )}
                {(selectedAccount.category === 'Customers' || selectedAccount.category === 'Suppliers') && (
                  <>
                    <a
                      href={buildWhatsAppPartyReminderUrl(selectedAccount)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 border border-emerald-300 bg-emerald-50 text-[#087C46] text-xs font-semibold rounded flex items-center gap-1 hover:bg-emerald-100"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> WhatsApp Reminder
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopyReminder(selectedAccount)}
                      className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded flex items-center gap-1 hover:bg-slate-50 cursor-pointer"
                    >
                      {reminderCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#087C46]" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy Reminder
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={handlePrintPartyStatement}
                  className="px-2.5 py-1.5 border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#087C46]" /> Statement
                </button>
                <button
                  onClick={handleExportLedgerPDF}
                  className="px-2.5 py-1.5 border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
                <button
                  onClick={handleExportLedgerExcel}
                  className="px-2.5 py-1.5 border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded flex items-center gap-1 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
              </div>
            </div>

            {/* Account Ledger Table */}
            <div id="account-ledger" className="p-3 scroll-mt-4">
              <div className="text-xs font-bold text-slate-600 mb-2 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#087C46]" />
                Account Ledger ({accountLedger.rows.length} entries)
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-2.5 py-2 text-left">Date</th>
                      <th className="px-2.5 py-2 text-left">Voucher</th>
                      <th className="px-2.5 py-2 text-left">Narration</th>
                      <th className="px-2.5 py-2 text-right">Debit</th>
                      <th className="px-2.5 py-2 text-right">Credit</th>
                      <th className="px-2.5 py-2 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr className="bg-slate-50/50 text-slate-600">
                      <td className="px-2.5 py-1.5" colSpan={5}>
                        Opening Balance
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono-num font-semibold">
                        {formatNumber(Math.abs(accountLedger.openingSigned))}{' '}
                        {accountLedger.openingSigned >= 0 ? 'Dr' : 'Cr'}
                      </td>
                    </tr>
                    {accountLedger.rows.length > 200 && showAllLedger !== selectedAccount.id && (
                      <tr>
                        <td colSpan={6} className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => setShowAllLedger(selectedAccount.id)}
                            className="text-xs font-semibold text-[#087C46] underline cursor-pointer"
                          >
                            Show {accountLedger.rows.length - 200} earlier entries
                          </button>
                        </td>
                      </tr>
                    )}
                    {accountLedger.rows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-4 text-center text-slate-400">
                          No ledger postings yet
                        </td>
                      </tr>
                    ) : (
                      accountLedger.rows.slice(showAllLedger === selectedAccount.id ? 0 : -200).map((r) => (
                        <tr key={r.id} className="hover:bg-slate-50">
                          <td className="px-2.5 py-1.5 whitespace-nowrap">{formatDate(r.date)}</td>
                          <td className="px-2.5 py-1.5 font-medium whitespace-nowrap">
                            {r.voucherNumber}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-600 max-w-[160px] truncate">
                            {r.narration}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono-num">
                            {r.debit > 0 ? formatNumber(r.debit) : '-'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono-num">
                            {r.credit > 0 ? formatNumber(r.credit) : '-'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono-num font-semibold whitespace-nowrap">
                            {formatNumber(r.runningBalance)} {r.balanceSide}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Payment / Transaction History for Party */}
              {partyVouchers.length > 0 &&
                selectedAccount.category !== 'Customers' &&
                selectedAccount.category !== 'Suppliers' && (
                <div className="mt-4">
                  <div className="text-xs font-bold text-slate-600 mb-1.5">
                    Transaction History ({partyVouchers.length})
                  </div>
                  <div className="border border-slate-200 rounded divide-y divide-slate-100 max-h-48 overflow-y-auto">
                    {partyVouchers.map((v) => (
                      <div key={v.id} className="px-3 py-2 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-semibold text-slate-800">#{v.voucherNumber}</span>
                          <span className="text-slate-500 ml-2">
                            {formatDate(v.date)} · {voucherLabel(v, t.vouchers)}
                          </span>
                        </div>
                        <div className="font-mono-num font-semibold text-slate-900">
                          {formatCurrency(v.grandTotal, currency)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
        </>
      )}

      {/* VIEW 2: BANK RECONCILIATION */}
      {viewMode === 'reconcile' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeReconAccount?.id || ''}
                onChange={(e) => {
                  setReconAccountId(e.target.value);
                  setPendingReconcile({});
                }}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs font-semibold bg-white"
              >
                {bankAndCashAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.category})
                  </option>
                ))}
              </select>
              <select
                value={reconFilter}
                onChange={(e) => setReconFilter(e.target.value as 'all' | 'unreconciled' | 'reconciled')}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="all">All Entries</option>
                <option value="unreconciled">Unreconciled Only</option>
                <option value="reconciled">Reconciled Only</option>
              </select>
            </div>
            {Object.keys(pendingReconcile).length > 0 && (
              <button
                type="button"
                disabled={reconSaving}
                onClick={handleSaveReconciliation}
                className="px-3.5 py-1.5 bg-[#087C46] text-white rounded text-xs font-bold cursor-pointer"
              >
                {reconSaving
                  ? 'Saving...'
                  : `Save Reconciliation (${Object.keys(pendingReconcile).length})`}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="bg-white border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">Book Balance</div>
              <div className="font-bold font-mono-num text-sm text-slate-900">
                {formatCurrency(Math.abs(reconStats.bookBalance), currency)}{' '}
                {reconStats.bookBalance >= 0 ? 'Dr' : 'Cr'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">Cleared / Reconciled</div>
              <div className="font-bold font-mono-num text-sm text-[#087C46]">
                {formatCurrency(Math.abs(reconStats.clearedBalance), currency)}{' '}
                {reconStats.clearedBalance >= 0 ? 'Dr' : 'Cr'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">Unreconciled Difference</div>
              <div className="font-bold font-mono-num text-sm text-orange-600">
                {formatCurrency(Math.abs(reconStats.unclearedDiff), currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">Pending Items</div>
              <div className="font-bold font-mono-num text-sm text-slate-900">
                {reconStats.pendingCount}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            {reconEntries.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No ledger entries for this bank or cash account yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-center w-12">Cleared</th>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-left">Voucher #</th>
                      <th className="px-3 py-2 text-left">Narration / Cheque</th>
                      <th className="px-3 py-2 text-right">Debit (+)</th>
                      <th className="px-3 py-2 text-right">Credit (-)</th>
                      <th className="px-3 py-2 text-left">Reconciled Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reconEntries
                      .filter((e) => {
                        const isRec =
                          pendingReconcile[e.id] !== undefined
                            ? pendingReconcile[e.id]
                            : Boolean(e.reconciled);
                        if (reconFilter === 'reconciled') return isRec;
                        if (reconFilter === 'unreconciled') return !isRec;
                        return true;
                      })
                      .map((e) => {
                        const checked =
                          pendingReconcile[e.id] !== undefined
                            ? pendingReconcile[e.id]
                            : Boolean(e.reconciled);
                        return (
                          <tr key={e.id} className={checked ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}>
                            <td className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(ev) =>
                                  setPendingReconcile((prev) => ({
                                    ...prev,
                                    [e.id]: ev.target.checked,
                                  }))
                                }
                                className="accent-[#087C46] cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-2 font-mono-num whitespace-nowrap">{formatDate(e.date)}</td>
                            <td className="px-3 py-2 font-mono-num font-semibold text-[#087C46]">
                              #{e.voucherNumber}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {e.narration || e.voucherType}
                              {e.chequeNumber ? ` · Chq #${e.chequeNumber}` : ''}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-num">
                              {e.debit > 0 ? formatNumber(e.debit) : '-'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-num">
                              {e.credit > 0 ? formatNumber(e.credit) : '-'}
                            </td>
                            <td className="px-3 py-2 font-mono-num text-slate-500">
                              {checked ? e.reconciledDate || todayISO() : '-'}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: CHEQUE REGISTER */}
      {viewMode === 'closing' && <CashClosingPanel />}

      {viewMode === 'cheques' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-md p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {(['all', 'pending', 'cleared', 'bounced'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setChequeFilter(st)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold capitalize cursor-pointer ${
                    chequeFilter === st
                      ? 'bg-[#087C46] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="text-xs text-slate-500">
              Showing <strong className="font-mono-num">{chequeRows.length}</strong> cheque transactions
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            {chequeRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No cheque payments or receipts recorded yet. Choose Payment Method &ldquo;Cheque&rdquo; on any voucher.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left">Cheque Date</th>
                      <th className="px-3 py-2 text-left">Cheque #</th>
                      <th className="px-3 py-2 text-left">Voucher #</th>
                      <th className="px-3 py-2 text-left">Party / Narration</th>
                      <th className="px-3 py-2 text-left">Bank / Cash</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2 text-center">Status</th>
                      <th className="px-3 py-2 text-right">Update Clearing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {chequeRows.map((row) => (
                      <tr key={row.key} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono-num">{row.chequeDate}</td>
                        <td className="px-3 py-2 font-mono-num font-bold text-slate-900">
                          {row.chequeNumber}
                        </td>
                        <td className="px-3 py-2 font-mono-num text-[#087C46]">
                          #{row.voucherNumber}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{row.partyName}</td>
                        <td className="px-3 py-2 text-slate-600">{row.accountName}</td>
                        <td className="px-3 py-2 text-right font-mono-num font-bold">
                          {formatCurrency(row.amount, currency)}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              row.chequeStatus === 'cleared'
                                ? 'bg-emerald-100 text-[#087C46]'
                                : row.chequeStatus === 'bounced' || row.cancelled
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {row.cancelled && row.chequeStatus !== 'bounced' ? 'cancelled' : row.chequeStatus}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                          {row.outgoing && (
                            <button
                              type="button"
                              onClick={() => setPrintingCheque(row)}
                              className="px-2 py-1 border border-slate-300 text-slate-700 rounded text-[11px] font-semibold cursor-pointer"
                            >
                              Print
                            </button>
                          )}
                          {!row.cancelled && row.chequeStatus !== 'cleared' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleChequeAction('cleared', row.entryIds, row.voucherId)
                              }
                              className="px-2 py-1 bg-emerald-50 border border-emerald-300 text-[#087C46] rounded text-[11px] font-semibold cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                          {!row.cancelled && (row.chequeStatus !== 'bounced' || row.reversible) && (
                            <button
                              type="button"
                              onClick={() =>
                                handleChequeAction('bounced', row.entryIds, row.voucherId)
                              }
                              className="px-2 py-1 bg-red-50 border border-red-200 text-red-600 rounded text-[11px] font-semibold cursor-pointer"
                            >
                              Bounce
                            </button>
                          )}
                          {!row.cancelled && row.chequeStatus !== 'pending' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleChequeAction('pending', row.entryIds, row.voucherId)
                              }
                              className="px-2 py-1 border border-slate-300 text-slate-600 rounded text-[11px] font-semibold cursor-pointer"
                            >
                              Reset
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {printingCheque && (
        <ChequePrintModal
          voucherNumber={printingCheque.voucherNumber}
          payee={printingCheque.partyName}
          amount={printingCheque.amount}
          date={printingCheque.chequeDate}
          currency={currency}
          onClose={() => setPrintingCheque(null)}
        />
      )}

      {/* Add / Edit Account Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-md overflow-hidden shadow-xl">
            <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {editingAccount ? 'Edit Account' : 'Add New Account'}
              </h3>
              <button onClick={() => setFormOpen(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-4 space-y-3 text-sm max-h-[80vh] overflow-y-auto">
              {formError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-2 rounded">
                  {formError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Account Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                  placeholder="e.g., Al-Noor Traders / HBL Main"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Account Category *
                </label>
                <select
                  value={category}
                  disabled={Boolean(editingAccount?.isSystem)}
                  onChange={(e) => {
                    const cat = e.target.value as AccountCategory;
                    setCategory(cat);
                    setSubGroup(ACCOUNT_SUBGROUPS[cat]?.[0] || '');
                    setOpeningType(isDebitNature(cat) ? 'Dr' : 'Cr');
                  }}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm bg-white"
                >
                  {ACCOUNT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Subgroup
                  </label>
                  <select
                    value={subGroup}
                    onChange={(e) => setSubGroup(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-2 text-xs bg-white"
                  >
                    <option value="">-- Optional --</option>
                    {(ACCOUNT_SUBGROUPS[category] || []).map((sg) => (
                      <option key={sg} value={sg}>
                        {sg}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Custom Group / Segment
                  </label>
                  <input
                    type="text"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="e.g., Wholesale / VIP"
                    className="w-full border border-slate-300 rounded px-2.5 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Opening Balance
                  </label>
                  <NumericInput
                    min={0}
                    value={openingBalance}
                    onValueChange={(raw) => setOpeningBalance(raw)}
                    placeholder="0.00"
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Dr / Cr</label>
                  <select
                    value={openingType}
                    onChange={(e) => setOpeningType(e.target.value as 'Dr' | 'Cr')}
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm bg-white"
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>
                </div>
              </div>

              {(category === 'Customers' || category === 'Suppliers') &&
                (canPickContacts ? (
                  <button
                    type="button"
                    onClick={() => void fillFromPhoneContact()}
                    className="w-full min-h-[40px] border border-[#087C46] text-[#087C46] rounded text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <BookUser className="w-4 h-4" /> Choose from phone contacts
                  </button>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    This browser cannot open phone contacts. On Android use Chrome; otherwise type the number.
                  </p>
                ))}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                    placeholder="0300-0000000"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">NTN / Tax ID</label>
                  <input
                    type="text"
                    value={ntn}
                    onChange={(e) => setNtn(e.target.value)}
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#087C46] text-white rounded text-xs font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {contactSheetOpen && (
        <AddCustomerSheet
          uid={activeBusinessId}
          currency={currency}
          defaultCountry={business?.country || 'Pakistan'}
          existingCustomers={accountsWithBalances.filter((a) => a.category === 'Customers')}
          initialMode="contacts"
          onClose={() => setContactSheetOpen(false)}
          onCustomerCreated={() => setContactSheetOpen(false)}
          onSelectExistingCustomer={(existing) => {
            setContactSheetOpen(false);
            setSelectedAccountId(existing.id);
          }}
        />
      )}
    </div>
  );
};

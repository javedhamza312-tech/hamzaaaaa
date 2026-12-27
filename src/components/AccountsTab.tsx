import { templateText } from '../lib/messageTemplates';
import { AccountLink } from './AccountLink';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { confirmDelete } from '../lib/confirmDelete';
import { canCorrectVoucher, correctVoucher } from '../lib/correctVoucher';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Building2,
  CheckCircle2,
  Coins,
  Edit2,
  CreditCard,
  Landmark,
  BookUser,
  MessageCircle,
  Plus,
  Search,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { CashClosingPanel } from './CashClosingPanel';
import { formatCurrency, formatNumber, isDebitNature } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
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
  Voucher,
} from '../types/accounting';
import { NumericInput } from './NumericInput';
import { AddCustomerSheet } from './AddCustomerSheet';
import { ENTRY_INPUT, EntryAddCard, EntryRow, EntryScreen, EntrySection } from './EntryScreen';
import { BackCloses } from '../lib/useBackToClose';
import { HeroStat, LIST_ROW_LAZY, TabHeader } from './TabHeader';
import { useMediaQuery } from '../lib/useMediaQuery';
import { isReversibleCheque } from '../lib/cheques';
import { isUnpaid, reminderText, whatsAppUrl } from '../lib/accountActivity';
import { detectContactPickerCapability, requestAndPickContacts } from '../lib/phoneContacts';
import { SearchSelect } from './SearchSelect';

interface AccountsTabProps {
  initialCategory?: string;
  autoOpenCreate?: boolean;
  onAutoOpenConsumed?: () => void;
  /** Wide screens show the account beside the list, so the app must not open it over the page. */
  onInline?: (inline: boolean) => void;
}

const AccountScreen = React.lazy(() => import('./AccountScreen').then((m) => ({ default: m.AccountScreen })));
// Carries the PDF library, so it is fetched only when a cheque is printed.
const ChequePrintModal = React.lazy(() => import('./ChequePrintModal').then((m) => ({ default: m.ChequePrintModal })));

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
  onInline,
}) => {
  const formatDate = useFormatDate();
  const {
    activeBusinessId,
    can,
    business,
    accountsWithBalances,
    journalEntries,
    allJournalEntries,
    vouchers,
    allVouchers,
    openAccount,
    activeAccountId,
    openVoucherModal,
    messageSettings,
    accountRequest,
    clearAccountRequest,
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
  const wide = useMediaQuery('(min-width: 1280px)');
  const ur = business?.language === 'ur';
  const split = wide && viewMode === 'coa';
  useEffect(() => {
    onInline?.(split);
    return () => onInline?.(false);
  }, [split]);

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
  const accountFormRef = useRef<HTMLFormElement | null>(null);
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
    // A bounced cheque is cancelled in the books but stays in this register.
    const voucherById = new Map(allVouchers.map((v) => [v.id, v]));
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

    for (const je of allJournalEntries) {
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

    for (const v of allVouchers) {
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
      .filter((r) => !r.cancelled || r.chequeStatus === 'bounced')
      .filter((r) => chequeFilter === 'all' || r.chequeStatus === chequeFilter)
      .sort((a, b) => (a.chequeDate < b.chequeDate ? 1 : -1));
  }, [allJournalEntries, allVouchers, chequeFilter]);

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

  // Customers and suppliers first (the people you deal with), then cash and bank, then the rest.
  const CATEGORY_RANK: Partial<Record<AccountCategory, number>> = {
    Customers: 0,
    Suppliers: 1,
    'Cash-in-hand': 2,
    'Bank Accounts': 3,
  };
  const summary = useMemo(() => {
    const total = (cats: AccountCategory[], side: 'Dr' | 'Cr') =>
      round2(
        listedAccounts
          .filter((a) => cats.includes(a.category))
          .reduce((s, a) => s + (a.balanceSide === side ? 1 : -1) * Math.abs(a.netBalance), 0)
      );
    return {
      toReceive: total(['Customers'], 'Dr'),
      toPay: total(['Suppliers'], 'Cr'),
      cashBank: total(['Cash-in-hand', 'Bank Accounts'], 'Dr'),
    };
  }, [listedAccounts]);

  const deferredSearch = useDeferredValue(search);
  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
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
    }).sort((a, b) => {
      const rank = (CATEGORY_RANK[a.category] ?? 9) - (CATEGORY_RANK[b.category] ?? 9);
      return rank !== 0 ? rank : a.name.localeCompare(b.name);
    });
  }, [accountsWithBalances, selectedCategory, groupFilter, deferredSearch, showDeleted, removing]);

  const unpaidByParty = useMemo(() => {
    const map = new Map<string, Voucher[]>();
    for (const v of vouchers) {
      if (!v.partyAccountId || !isUnpaid(v)) continue;
      map.set(v.partyAccountId, [...(map.get(v.partyAccountId) || []), v]);
    }
    return map;
  }, [vouchers]);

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
    const voucher = allVouchers.find((v) => v.id === voucherId);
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
      if (reverse) await cancelVoucherWithReversal(activeBusinessId, voucher!, 'Cheque bounced', { datedToday: true });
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

  // Asked for from the account screen.
  const reopenAfterEdit = useRef('');
  useEffect(() => {
    if (!accountRequest) return;
    const account = accountsWithBalances.find((a) => a.id === accountRequest.id);
    if (!account) return;
    clearAccountRequest();
    setViewMode('coa');
    if (accountRequest.action === 'delete') void handleDelete(account);
    else if (accountRequest.action === 'restore') void handleRestore(account);
    else {
      reopenAfterEdit.current = account.id;
      openEditModal(account);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountRequest, accountsWithBalances]);

  useEffect(() => {
    if (formOpen || !reopenAfterEdit.current) return;
    openAccount(reopenAfterEdit.current);
    reopenAfterEdit.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOpen]);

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

      <TabHeader
        title={t.tabs.accounts}
        action={viewMode === 'coa' ? { label: 'Add Account', onClick: () => openCreateModal() } : undefined}
        tabs={[
          ['coa', 'Accounts'],
          ['reconcile', 'Bank Reconciliation'],
          ['cheques', 'Cheque Register'],
          ['closing', 'Cash Closing'],
        ]}
        selected={viewMode}
        onSelect={(key) => setViewMode(key as typeof viewMode)}
        hero={
          viewMode === 'coa' && !showDeleted ? (
            <div className="grid grid-cols-3 gap-2" data-testid="account-summary">
              {(
                [
                  ['Customers', 'To receive', summary.toReceive],
                  ['Suppliers', 'To pay', summary.toPay],
                  ['Cash-in-hand', 'Cash & bank', summary.cashBank],
                ] as const
              ).map(([cat, label, amount]) => (
                <HeroStat
                  key={label}
                  label={label}
                  value={formatCurrency(amount, currency)}
                  onClick={() => {
                    setSelectedCategory(cat);
                    setGroupFilter('All');
                  }}
                />
              ))}
            </div>
          ) : null
        }
      />

      {viewMode === 'coa' && (
        <div className={split ? 'grid grid-cols-[360px_minmax(0,1fr)] gap-4 items-start' : undefined}>
        <div className="space-y-3 min-w-0">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.common.search}
              aria-label="Search accounts"
              className="w-full ps-9 pe-3 min-h-[44px] text-sm border border-slate-200 rounded-2xl bg-white focus:outline-none focus:border-[#087C46]"
            />
          </div>
          {availableGroups.length > 0 && (
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              aria-label="Group filter"
              className="min-h-[40px] border border-slate-300 rounded px-2 text-xs bg-white"
            >
              <option value="All">All Groups</option>
              {availableGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          )}
          {selectedCategory === 'Customers' && can('manageCustomers') && (
            <button
              type="button"
              onClick={() => setContactSheetOpen(true)}
              className="min-h-[40px] px-3.5 border border-[#087C46] bg-white text-[#087C46] text-xs font-semibold rounded-full flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <BookUser className="w-4 h-4" />
              Phone Contacts
            </button>
          )}
        </div>

        {/* 9 Account Categories Filter */}
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(['All', ...ACCOUNT_CATEGORIES] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setSelectedCategory(cat);
                setGroupFilter('All');
              }}
              className={`px-3 py-1.5 pointer-coarse:min-h-[40px] text-xs font-semibold rounded-full whitespace-nowrap cursor-pointer ${
                selectedCategory === cat ? 'bg-[#087C46] text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {cat === 'All' ? 'All' : t.categories[cat]} (
              {cat === 'All' ? listedAccounts.length : listedAccounts.filter((a) => a.category === cat).length})
            </button>
          ))}
        </div>
      </div>

      {(deletedCount > 0 || showDeleted) && (
        <button
          type="button"
          onClick={() => {
            setShowDeleted((v) => !v);
          }}
          className="text-xs font-semibold text-slate-600 underline cursor-pointer"
        >
          {showDeleted ? 'Back to accounts' : `Show deleted (${deletedCount})`}
        </button>
      )}

      {/* Account list: tapping a row opens the account screen */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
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
                const isParty = acc.category === 'Customers' || acc.category === 'Suppliers';
                const owesUs = acc.category === 'Customers' && acc.balanceSide === 'Dr' && Math.abs(acc.netBalance) > 0.001;
                const initials = acc.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((word) => Array.from(word)[0] || '')
                  .join('')
                  .toUpperCase();
                const settled = Math.abs(acc.netBalance) <= 0.001;
                const word = settled
                  ? ur ? 'برابر' : 'settled'
                  : acc.category === 'Customers'
                    ? acc.balanceSide === 'Dr' ? (ur ? 'وصول کرنا ہے' : 'to receive') : ur ? 'پیشگی' : 'advance'
                    : acc.category === 'Suppliers'
                      ? acc.balanceSide === 'Cr' ? (ur ? 'ادا کرنا ہے' : 'to pay') : ur ? 'پیشگی' : 'advance'
                      : acc.balanceSide;
                const tone = settled
                  ? 'text-slate-500'
                  : owesUs
                    ? 'text-[#087C46]'
                    : acc.category === 'Suppliers' && acc.balanceSide === 'Cr'
                      ? 'text-red-600'
                      : 'text-slate-900';
                const open = split && acc.id === activeAccountId;
                return (
                  <div key={acc.id} className={`flex items-center ${open ? 'bg-emerald-50' : ''} ${LIST_ROW_LAZY}`}>
                    <button
                      onClick={() => openAccount(acc.id)}
                      aria-current={open ? 'true' : undefined}
                      className="flex-1 min-w-0 min-h-[64px] px-3 py-2.5 flex items-center justify-between gap-2 text-start hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`w-11 h-11 rounded-2xl text-sm font-bold flex items-center justify-center shrink-0 ${iconMeta.color}`}>
                          {isParty ? initials : iconMeta.icon}
                        </span>
                        <div className="min-w-0">
                          <div dir="auto" className="text-sm font-bold text-slate-900 truncate">{acc.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {isParty ? (acc.phone ? <bdi dir="ltr">{acc.phone}</bdi> : 'No phone saved') : t.categories[acc.category]}
                            {!isParty && acc.subGroup ? ` · ${acc.subGroup}` : ''}
                            {acc.groupName ? ` (${acc.groupName})` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                        <div className={`text-sm font-bold tabular-nums ${tone}`}>{formatCurrency(acc.netBalance, currency)}</div>
                        <div className="text-[10px] font-semibold text-slate-500">
                          {word} · {acc.transactionCount} {ur ? 'لین دین' : 'txns'}
                        </div>
                      </div>
                    </button>
                    {owesUs && (
                      <a
                        href={whatsAppUrl(acc, reminderText(acc, unpaidByParty.get(acc.id) || [], business, formatDate, templateText(messageSettings, 'outstanding')))}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Send WhatsApp reminder to ${acc.name}`}
                        title="WhatsApp reminder"
                        className="me-2.5 w-10 h-10 shrink-0 rounded-2xl bg-[#25D366] text-white flex items-center justify-center hover:brightness-95"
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
        </div>

        {split && (
          <div className="sticky top-14 max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100 min-w-0">
            {activeAccountId ? (
              <React.Suspense fallback={<p className="p-8 text-center text-sm text-slate-500">Loading...</p>}>
                <AccountScreen key={activeAccountId} accountId={activeAccountId} embedded />
              </React.Suspense>
            ) : (
              <p className="p-10 text-center text-sm text-slate-500">{ur ? 'اسٹیٹمنٹ دیکھنے کے لیے کوئی کھاتہ منتخب کریں۔' : 'Select an account to see its statement here.'}</p>
            )}
          </div>
        )}
        </div>
      )}

      {/* VIEW 2: BANK RECONCILIATION */}
      {viewMode === 'reconcile' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {activeReconAccount && (
                <button
                  type="button"
                  onClick={() => openAccount(activeReconAccount.id)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded text-xs font-semibold cursor-pointer"
                >
                  Open account
                </button>
              )}
              <SearchSelect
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
              </SearchSelect>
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
                        <td className="px-3 py-2 text-slate-700"><AccountLink name={row.partyName} />
                        </td>
                        <td className="px-3 py-2 text-slate-600"><AccountLink name={row.accountName} />
                        </td>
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
                          {(can('createInvoices') || can('postJournals')) &&
                            !row.cancelled &&
                            (() => {
                              const full = vouchers.find((x) => x.id === row.voucherId);
                              return full && canCorrectVoucher(full) ? (
                                <button
                                  type="button"
                                  title="Edit"
                                  aria-label="Edit entry"
                                  onClick={() => void correctVoucher(activeBusinessId || '', full, openVoucherModal)}
                                  className="px-2 py-1 border border-slate-300 text-slate-700 rounded text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                                >
                                  <Edit2 className="w-3 h-3" /> Edit
                                </button>
                              ) : null;
                            })()}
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
        <React.Suspense fallback={null}>
        <ChequePrintModal
          voucherNumber={printingCheque.voucherNumber}
          payee={printingCheque.partyName}
          amount={printingCheque.amount}
          date={printingCheque.chequeDate}
          currency={currency}
          onClose={() => setPrintingCheque(null)}
        />
        </React.Suspense>
      )}

      {/* Add / Edit Account */}
      {formOpen && (
        <>
        <BackCloses close={() => setFormOpen(false)} />
        <EntryScreen
          title={editingAccount ? 'Edit Account' : 'Add New Account'}
          onClose={() => setFormOpen(false)}
          onSave={() => accountFormRef.current?.requestSubmit()}
          saving={saving}
          error={formError}
        >
          <form ref={accountFormRef} onSubmit={handleSave}>
            <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
            <EntrySection first>
              <EntryRow label="Account Name *">
                <input
                  type="text"
                  required
                  aria-label="Account Name"
                  data-tour="account-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={ENTRY_INPUT}
                  placeholder="e.g., Al-Noor Traders"
                />
              </EntryRow>
              <EntryRow label="Category *">
                <select
                  aria-label="Account Category"
                  value={category}
                  disabled={Boolean(editingAccount?.isSystem)}
                  onChange={(e) => {
                    const cat = e.target.value as AccountCategory;
                    setCategory(cat);
                    setSubGroup(ACCOUNT_SUBGROUPS[cat]?.[0] || '');
                    setOpeningType(isDebitNature(cat) ? 'Dr' : 'Cr');
                  }}
                  className={ENTRY_INPUT}
                >
                  {ACCOUNT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </EntryRow>
              <EntryRow label="Subgroup">
                <select aria-label="Subgroup" value={subGroup} onChange={(e) => setSubGroup(e.target.value)} className={ENTRY_INPUT}>
                  <option value="">-- Optional --</option>
                  {(ACCOUNT_SUBGROUPS[category] || []).map((sg) => (
                    <option key={sg} value={sg}>
                      {sg}
                    </option>
                  ))}
                </select>
              </EntryRow>
              <EntryRow label="Group / Segment">
                <input
                  type="text"
                  aria-label="Custom Group"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g., Wholesale / VIP"
                  className={ENTRY_INPUT}
                />
              </EntryRow>
            </EntrySection>

            <EntrySection>
              <EntryRow label="Opening Balance">
                <div className="flex items-center gap-2">
                  <NumericInput
                    min={0}
                    aria-label="Opening Balance"
                    value={openingBalance}
                    onValueChange={(raw) => setOpeningBalance(raw)}
                    placeholder="0.00"
                    className={`${ENTRY_INPUT} font-mono-num`}
                  />
                  <select
                    aria-label="Dr / Cr"
                    value={openingType}
                    onChange={(e) => setOpeningType(e.target.value as 'Dr' | 'Cr')}
                    className="shrink-0 border border-slate-300 rounded-md px-2 py-1 text-sm bg-white"
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>
                </div>
              </EntryRow>
            </EntrySection>

            <EntrySection>
              {(category === 'Customers' || category === 'Suppliers') &&
                (canPickContacts ? (
                  <EntryAddCard label="Choose from phone contacts" onClick={() => void fillFromPhoneContact()} />
                ) : (
                  <p className="text-[11px] text-slate-500">
                    This browser cannot open phone contacts. On Android use Chrome; otherwise type the number.
                  </p>
                ))}
              <EntryRow label="Phone">
                <input
                  type="tel"
                  aria-label="Phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className={ENTRY_INPUT}
                  placeholder="0300-0000000"
                />
              </EntryRow>
              <EntryRow label="Address">
                <input type="text" aria-label="Address" value={address} onChange={(e) => setAddress(e.target.value)} className={ENTRY_INPUT} />
              </EntryRow>
              <EntryRow label="NTN / Tax ID">
                <input type="text" aria-label="NTN / Tax ID" value={ntn} onChange={(e) => setNtn(e.target.value)} className={ENTRY_INPUT} />
              </EntryRow>
              <EntryRow label="Notes">
                <textarea rows={2} aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} className={ENTRY_INPUT} />
              </EntryRow>
            </EntrySection>
          </form>
        </EntryScreen>
        </>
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
            openAccount(existing.id);
          }}
        />
      )}
    </div>
  );
};

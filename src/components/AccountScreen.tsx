import { messageUrl, templateText } from '../lib/messageTemplates';
import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  ChevronLeft,
  Eye,
  Pencil,
  MessageSquare,
  MoreHorizontal,
  Phone,
  Plus,
  Printer,
  Search,
  Share2,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import {
  accountVouchers,
  financialYearLabel,
  isUnpaid,
  matchesVoucher,
  reminderText,
  whatsAppUrl,
} from '../lib/accountActivity';
import { buildAccountLedger, formatCurrency, formatNumber, isDebitNature } from '../lib/accountingEngine';
import { confirmAndDelete, confirmDelete } from '../lib/confirmDelete';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportInvoicePDF, exportReportExcel, exportReportPDF } from '../lib/exportUtils';
import { isManufacturing, voucherLabel } from '../lib/manufacturing';
import { exportManufacturingPDF } from '../lib/manufacturingPdf';
import { cancelVoucherWithReversal, deleteVoucherAndReverse } from '../services/firestoreService';
import { canCorrectVoucher, correctVoucher, isEditedOut } from '../lib/correctVoucher';
import { AccountWithBalance, todayISO, Voucher, VoucherType } from '../types/accounting';
import { useBackToClose, BackCloses } from '../lib/useBackToClose';
import { StaffSalaryDetail } from './StaffSalaryDetail';
import { amountForAccount, splitLines } from '../lib/expenseLines';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { PartialPaymentModal } from './PartialPaymentModal';
import { MenuItem, ScreenMenu } from './ScreenMenu';
import { canChangeDueDate, confirmPaidMark, DueDatePanel, isMarkedPaid, isPastDue } from './DueDatePanel';
import { PortalLinkModal } from './PortalLinkModal';

type Choice = { label: string; type: VoucherType; mode?: 'expense' | 'supplier_payment' | 'customer_receipt' };

/** What can be started from an account, by its kind. */
function transactionChoices(category: AccountWithBalance['category']): Choice[] {
  switch (category) {
    case 'Customers':
      return [
        { label: 'Sales', type: 'sales' },
        { label: 'Receipt', type: 'receipt', mode: 'customer_receipt' },
        { label: 'Sales Return', type: 'sales_return' },
      ];
    case 'Suppliers':
      return [
        { label: 'Purchase', type: 'purchase' },
        { label: 'Payment', type: 'payment', mode: 'supplier_payment' },
        { label: 'Purchase Return', type: 'purchase_return' },
      ];
    case 'Cash-in-hand':
    case 'Bank Accounts':
      return [
        { label: 'Receipt', type: 'receipt' },
        { label: 'Payment', type: 'payment' },
        { label: 'Contra', type: 'contra' },
      ];
    case 'Expense Accounts':
      return [
        { label: 'Expense', type: 'payment', mode: 'expense' },
        { label: 'Journal', type: 'journal' },
      ];
    default:
      return [
        { label: 'Receipt', type: 'receipt' },
        { label: 'Payment', type: 'payment' },
        { label: 'Journal', type: 'journal' },
      ];
  }
}

const tint = (v: Voucher) =>
  v.status === 'cancelled'
    ? 'bg-slate-100 text-slate-500'
    : (
        {
          sales: 'bg-emerald-50 text-[#087C46]',
          receipt: 'bg-blue-50 text-blue-700',
          purchase: 'bg-orange-50 text-orange-700',
          payment: 'bg-red-50 text-red-600',
        } as Partial<Record<VoucherType, string>>
      )[v.voucherType] || 'bg-slate-100 text-slate-700';

const isInvoice = (v: Voucher) => v.voucherType === 'sales' || v.voucherType === 'purchase';
const isDraft = (v: Voucher) => Boolean(v.isDraft) || v.status === 'draft';

const badge = (v: Voucher): [string, string] | null => {
  if (v.status === 'cancelled') return ['Cancelled', 'bg-slate-200 text-slate-600'];
  if (isDraft(v)) return ['Draft', 'bg-amber-100 text-amber-800'];
  if (!isInvoice(v)) return null;
  if (v.remainingAmount <= 0.001 || v.status === 'paid') return ['Paid', 'bg-emerald-100 text-[#087C46]'];
  if (isPastDue(v)) return ['Overdue', 'bg-red-100 text-red-700'];
  return v.paidAmount > 0.001 ? ['Partial', 'bg-blue-100 text-blue-700'] : ['Unpaid', 'bg-orange-100 text-orange-700'];
};

/** Book Keeper style account screen, opened by tapping an account anywhere in the app. */
export const AccountScreen: React.FC<{ accountId: string; embedded?: boolean }> = ({ accountId, embedded }) => {
  const formatDate = useFormatDate();
  const {
    activeBusinessId,
    business,
    accounts,
    accountsWithBalances,
    vouchers,
    journalEntries,
    payments,
    invoiceTemplates,
    messageSettings,
    can,
    openAccount,
    requestAccountAction,
    openVoucherModal,
    employees,
    salaryPayments,
    salarySlips,
    t,
  } = useBook();

  const account = accountsWithBalances.find((a) => a.id === accountId);
  const currency = business?.currency || 'PKR';

  const [search, setSearch] = useState('');
  const [view, setView] = useState<'vouchers' | 'ledger'>('vouchers');
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  /** The invoice whose due date is being changed (Mark Overdue). */
  const [dueFor, setDueFor] = useState<Voucher | null>(null);
  const [limit, setLimit] = useState(30);
  const [showAllLedger, setShowAllLedger] = useState(false);
  const [menu, setMenu] = useState('');
  const [preview, setPreview] = useState<{ voucher: Voucher; print: boolean } | null>(null);
  const [paying, setPaying] = useState<Voucher | null>(null);
  const [message, setMessage] = useState('');

  useBackToClose(() => openAccount(null));

  const related = useMemo(
    () => accountVouchers(accountId, vouchers, journalEntries).filter((v) => !isEditedOut(v)),
    [accountId, vouchers, journalEntries]
  );
  const ledger = useMemo(
    () => (account ? buildAccountLedger(account, journalEntries) : null),
    [account, journalEntries]
  );

  if (!account || !ledger || !activeBusinessId) return null;

  const unpaid = related.filter(isUnpaid);
  const list = (unpaidOnly ? unpaid : related).filter((v) => matchesVoucher(v, search));
  const isParty = account.category === 'Customers' || account.category === 'Suppliers';
  // The salary account is read person by person, not voucher by voucher.
  const paysStaff =
    account.category === 'Expense Accounts' &&
    (/salar|wage|payroll/i.test(account.name) ||
      related.some((v) => salaryPayments.some((p) => p.voucherId === v.id) || salarySlips.some((x) => x.paidVoucherId === v.id)));
  const phone = (account.phone || '').replace(/[^\d+]/g, '');
  // Positive is the account's normal side; a customer who paid in advance shows a minus.
  const signedBalance = isDebitNature(account.category)
    ? account.balanceSide === 'Cr'
      ? -account.netBalance
      : account.netBalance
    : account.balanceSide === 'Dr'
      ? -account.netBalance
      : account.netBalance;

  const fail = (error: unknown, fallback: string) => window.alert(getFriendlyErrorMessage(error, fallback));

  const start = (choice: Choice) =>
    openVoucherModal(choice.type, {
      mode: choice.mode,
      ...(account.category === 'Cash-in-hand' || account.category === 'Bank Accounts'
        ? { paymentAccountId: account.id }
        : choice.type === 'journal'
          ? {}
          : { partyId: account.id }),
    });

  const statement = () =>
    exportReportPDF({
      title: `${isParty ? 'Party Statement' : 'Account Statement'} — ${account.name}`,
      subtitle: [account.category, account.phone ? `Tel: ${account.phone}` : '', `As of ${todayISO()}`]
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
          `${formatNumber(Math.abs(ledger.openingSigned))} ${ledger.openingSigned >= 0 ? 'Dr' : 'Cr'}`,
        ],
        ...ledger.rows.map((r) => [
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
        ['Total Debit', formatCurrency(account.totalDebit, currency)],
        ['Total Credit', formatCurrency(account.totalCredit, currency)],
        ['Open Invoices / Bills', String(unpaid.length)],
        ['Net Closing Balance', `${formatCurrency(account.netBalance, currency)} ${account.balanceSide}`],
      ],
    });

  const excel = () =>
    exportReportExcel({
      filename: `ledger_${account.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      sheetName: 'Account Ledger',
      columns: ['Date', 'Voucher #', 'Type', 'Narration', 'Debit', 'Credit', 'Balance', 'Dr/Cr'],
      rows: ledger.rows.map((r) => [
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

  const reminder = () =>
    reminderText(account, unpaid, business, formatDate, templateText(messageSettings, 'outstanding'));

  // Message button: a customer or supplier gets the outstanding amount message, by the chosen mode.
  const sendReminder = () => {
    const mode = messageSettings.mode;
    if (mode === 'share' && typeof navigator.share === 'function') {
      void navigator.share({ text: reminder() }).catch(() => undefined);
      return;
    }
    window.open(
      messageUrl(mode === 'sms' ? 'sms' : 'whatsapp', mode === 'sms' ? account.phone : account.whatsappNumber || account.phone, reminder()),
      '_blank',
      'noopener'
    );
  };

  const accountMenu: MenuItem[] = [
    { label: 'Statement PDF', run: statement },
    { label: 'Ledger Excel', run: excel },
    ...(isParty
      ? [
          {
            label: 'WhatsApp Reminder',
            run: () => void window.open(whatsAppUrl(account, reminder()), '_blank', 'noopener'),
          },
          {
            label: 'Copy Reminder',
            run: () =>
              void navigator.clipboard
                .writeText(reminder())
                .then(() => setMessage('Reminder copied.'))
                .catch(() => setMessage('Clipboard permission is unavailable in this browser.')),
          },
        ]
      : []),
    ...(account.category === 'Customers' && can('manageCustomers')
      ? [{ label: 'Share statement link', run: () => setPortalOpen(true) }]
      : []),
    ...(!account.isSystem && account.isActive === false && can('manageAccounts')
      ? [{ label: 'Restore account', run: () => requestAccountAction(account.id, 'restore') }]
      : []),
    ...(!account.isSystem && account.isActive !== false
      ? [{ label: 'Delete account', danger: true, run: () => requestAccountAction(account.id, 'delete') }]
      : []),
  ];

  const pdf = (v: Voucher) =>
    isManufacturing(v)
      ? exportManufacturingPDF(v, business, formatDate(v.date))
      : exportInvoicePDF(
          v,
          business,
          payments.filter((p) => p.voucherId === v.id || p.linkedVoucherId === v.id),
          invoiceTemplates.find((tp) => tp.id === v.templateId) || null
        );
  // A manufacturing journal has no invoice layout: its PDF is the view.
  const show = (voucher: Voucher, print = false) =>
    isManufacturing(voucher) ? pdf(voucher) : setPreview({ voucher, print });

  const mayCorrect = can('createInvoices') || can('postJournals');
  const edit = (v: Voucher) => void correctVoucher(activeBusinessId, v, openVoucherModal).then((msg) => msg && window.alert(msg));
  const voucherMenu = (v: Voucher): MenuItem[] => [
    ...(mayCorrect && canCorrectVoucher(v) ? [{ label: 'Edit', run: () => edit(v) }] : []),
    ...((unpaid.includes(v) || isMarkedPaid(v)) && can('recordPayments')
      ? [{ label: isMarkedPaid(v) ? 'Mark Unpaid' : 'Mark as Paid', run: () => void confirmPaidMark(activeBusinessId, v, !isMarkedPaid(v)) }]
      : []),
    ...(unpaid.includes(v) ? [{ label: 'Record Payment', run: () => setPaying(v) }] : []),
    ...(canChangeDueDate(v, can) ? [{ label: isPastDue(v) ? 'Overdue - change date' : 'Mark Overdue', run: () => setDueFor(v) }] : []),
    ...(isDraft(v) ? [{ label: 'Edit Draft', run: () => openVoucherModal(v.voucherType, { editDraft: v }) }] : []),
    ...(!isManufacturing(v)
      ? [{ label: 'Duplicate', run: () => openVoucherModal(v.voucherType, { duplicateFrom: v }) }]
      : []),
    { label: 'Download PDF', run: () => pdf(v) },
    ...(v.status !== 'cancelled' && !isDraft(v)
      ? [
          {
            label: 'Cancel & Reverse',
            danger: true,
            run: () =>
              void confirmDelete(`Cancel and reverse #${v.voucherNumber}?`).then((yes) =>
                yes
                  ? cancelVoucherWithReversal(activeBusinessId, v, 'Cancelled by user').catch((error) =>
                      fail(error, 'Could not cancel this entry.')
                    )
                  : undefined
              ),
          },
        ]
      : []),
    ...((v.status === 'cancelled' || isDraft(v)) && can('deleteInvoices')
      ? [
          {
            label: 'Delete',
            danger: true,
            run: () =>
              void confirmAndDelete(
                () => deleteVoucherAndReverse(activeBusinessId, v),
                `Delete #${v.voucherNumber} permanently?`
              ),
          },
        ]
      : []),
  ];

  const nameOf = (id?: string) => (id ? accounts.find((a) => a.id === id)?.name : '') || '';

  const live = 'w-full min-h-[44px] rounded-2xl flex items-center justify-center bg-white text-[#087C46] cursor-pointer';
  const off = 'w-full min-h-[44px] rounded-2xl flex items-center justify-center bg-white/25 text-white/70';
  const action = (label: string, child: React.ReactNode) => (
    <div className="flex flex-col items-center gap-1 relative min-w-0">
      {child}
      <span className="text-[11px] font-semibold text-white truncate max-w-full">{label}</span>
    </div>
  );
  const phoneAction = (scheme: 'tel' | 'sms', label: string, icon: React.ReactNode) =>
    action(
      label,
      phone ? (
        <a href={`${scheme}:${phone}`} aria-label={label} className={live}>
          {icon}
        </a>
      ) : (
        <span aria-label={`${label} (no phone number saved)`} title="No phone number saved" className={off}>
          {icon}
        </span>
      )
    );

  const iconButton = 'flex-1 h-11 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer';
  let year = '';
  const ledgerRows = ledger.rows.slice(showAllLedger ? 0 : -200);

  return (
    <div
      role={embedded ? 'region' : 'dialog'}
      aria-label={account.name}
      className={
        embedded
          ? 'min-w-0'
          : 'fixed inset-0 z-40 bg-slate-100 overflow-y-auto lg:top-12 lg:start-[calc(max(0px,(100%-80rem)/2)+14rem)]'
      }
    >
      <div className={`${embedded ? '' : 'max-w-2xl lg:max-w-5xl'} mx-auto min-h-full bg-slate-100`}>
        <div className="bg-gradient-to-br from-[#064E2E] to-[#087C46] text-white rounded-b-3xl p-3 sm:p-4 space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Back"
              onClick={() => (view === 'ledger' ? setView('vouchers') : openAccount(null))}
              className="w-11 h-11 rounded-2xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-6 h-6 rtl:rotate-180" />
            </button>
            <h2 dir="auto" className="flex-1 min-w-0 text-lg font-bold truncate">{account.name}</h2>
            <button
              type="button"
              onClick={() => requestAccountAction(account.id, 'edit')}
              className="min-h-[44px] px-3.5 rounded-2xl bg-white/15 hover:bg-white/25 text-sm font-semibold cursor-pointer"
            >
              Edit
            </button>
            <div className="relative">
              <button
                type="button"
                aria-label="Account options"
                onClick={() => setMenu(menu === 'account' ? '' : 'account')}
                className="w-11 h-11 rounded-2xl hover:bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <MoreHorizontal className="w-5 h-5" />
              </button>
              {menu === 'account' && <ScreenMenu items={accountMenu} onClose={() => setMenu('')} className="end-0 top-12" />}
            </div>
          </div>

          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-emerald-100">{isParty ? 'Outstanding Balance' : 'Current Balance'}</div>
              <div className="text-3xl font-bold tabular-nums break-words leading-tight">{formatCurrency(signedBalance, currency)}</div>
              <div className="text-[11px] text-emerald-100">
                {account.balanceSide} · {account.category}
                {account.phone ? <> · <bdi dir="ltr">{account.phone}</bdi></> : ''}
              </div>
            </div>
            {isParty ? (
              <button
                type="button"
                aria-pressed={unpaidOnly}
                onClick={() => {
                  setUnpaidOnly((v) => !v);
                  setView('vouchers');
                }}
                className={`shrink-0 rounded-2xl px-3 py-2 text-end cursor-pointer ${unpaidOnly ? 'bg-orange-100 text-orange-900' : 'bg-white/10 hover:bg-white/20'}`}
              >
                <div className="text-[11px] font-semibold">Unpaid Vouchers</div>
                <div className="text-xl font-bold">{unpaid.length}</div>
              </button>
            ) : (
              <div className="shrink-0 rounded-2xl bg-white/10 px-3 py-2 text-end">
                <div className="text-[11px] font-semibold">{paysStaff ? 'Staff' : 'Vouchers'}</div>
                <div className="text-xl font-bold">{paysStaff ? employees.length : related.length}</div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-4 gap-2">
            {phoneAction('tel', 'Call', <Phone className="w-5 h-5" />)}
            {isParty
              ? action(
                  'Message',
                  <button type="button" aria-label="Message" onClick={sendReminder} className={live}>
                    <MessageSquare className="w-5 h-5" />
                  </button>
                )
              : phoneAction('sms', 'Message', <MessageSquare className="w-5 h-5" />)}
            {action(
              'Ledger',
              <button
                type="button"
                aria-label="Ledger"
                aria-pressed={view === 'ledger'}
                onClick={() => setView(view === 'ledger' ? 'vouchers' : 'ledger')}
                className={live}
              >
                <BarChart3 className="w-5 h-5" />
              </button>
            )}
            {action(
              'Transaction',
              <>
                <button
                  type="button"
                  aria-label="Transaction"
                  onClick={() => setMenu(menu === 'new' ? '' : 'new')}
                  className={live}
                >
                  <Plus className="w-6 h-6" />
                </button>
                {menu === 'new' && (
                  <ScreenMenu
                    items={transactionChoices(account.category).map((c) => ({ label: c.label, run: () => start(c) }))}
                    onClose={() => setMenu('')}
                    className="end-0 top-14"
                  />
                )}
              </>
            )}
          </div>
        </div>

        <div className="px-3 pt-3">
          <label className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3">
            <Search className="w-4 h-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setView('vouchers');
              }}
              placeholder={paysStaff ? 'Search staff' : 'Search'}
              aria-label="Search this account"
              className="flex-1 min-w-0 h-11 bg-transparent outline-none text-sm text-slate-900"
            />
          </label>
        </div>

        {message && (
          <p role="status" className="mx-3 mt-2 rounded-xl bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-800">
            {message}
          </p>
        )}

        {view === 'ledger' ? (
          <div className="bg-white m-3 rounded-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200">
              <span className="text-sm font-bold text-slate-800">Account Ledger ({ledger.rows.length})</span>
              <button
                type="button"
                onClick={statement}
                className="px-3 py-1.5 border border-slate-300 rounded text-xs font-semibold cursor-pointer"
              >
                Statement PDF
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-2 text-start">Date</th>
                    <th className="px-2 py-2 text-start">Voucher</th>
                    <th className="px-2 py-2 text-end">Debit</th>
                    <th className="px-2 py-2 text-end">Credit</th>
                    <th className="px-2 py-2 text-end">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.rows.length > ledgerRows.length ? (
                    <tr>
                      <td colSpan={5} className="py-2 text-center">
                        <button
                          type="button"
                          onClick={() => setShowAllLedger(true)}
                          className="text-xs font-semibold text-[#087C46] underline cursor-pointer"
                        >
                          Show {ledger.rows.length - ledgerRows.length} earlier entries
                        </button>
                      </td>
                    </tr>
                  ) : (
                    <tr className="text-slate-600">
                      <td className="px-2 py-1.5" colSpan={4}>
                        Opening Balance
                      </td>
                      <td className="px-2 py-1.5 text-end font-mono-num font-semibold whitespace-nowrap">
                        {formatNumber(Math.abs(ledger.openingSigned))} {ledger.openingSigned >= 0 ? 'Dr' : 'Cr'}
                      </td>
                    </tr>
                  )}
                  {ledgerRows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-2 py-1.5 whitespace-nowrap">{formatDate(r.date)}</td>
                      <td className="px-2 py-1.5">
                        <div className="font-semibold">{r.voucherNumber}</div>
                        <div className="text-slate-500 max-w-[150px] truncate">{r.narration}</div>
                      </td>
                      <td className="px-2 py-1.5 text-end font-mono-num">{r.debit > 0 ? formatNumber(r.debit) : '-'}</td>
                      <td className="px-2 py-1.5 text-end font-mono-num">{r.credit > 0 ? formatNumber(r.credit) : '-'}</td>
                      <td className="px-2 py-1.5 text-end font-mono-num font-semibold whitespace-nowrap">
                        {formatNumber(r.runningBalance)} {r.balanceSide}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : paysStaff ? (
          <StaffSalaryDetail accountId={account.id} vouchers={related} search={search} onOpenVoucher={show} />
        ) : (
          <div className={`p-3 pb-6 grid gap-2.5 content-start items-start ${embedded ? '' : 'lg:grid-cols-2'}`}>
            {list.length === 0 && (
              <p className="col-span-full py-8 text-center text-sm text-slate-500">
                {search ? 'Nothing matches your search' : unpaidOnly ? 'No unpaid vouchers' : 'No transactions yet'}
              </p>
            )}
            {list.slice(0, limit).map((v) => {
              const label = financialYearLabel(v.date, business?.financialYearStart);
              const heading = label !== year;
              year = label;
              const status = badge(v);
              const money = v.voucherType === 'receipt' || v.voucherType === 'payment';
              const items = (v.items || []).map((i) => `${i.name}: ${i.quantity} ${i.unit || ''}`.trim()).join(', ');
              const party = v.partyName || v.primaryAccountName || nameOf(v.primaryAccountId) || '';
              // Receipts and payments name the cash or bank account first, then the other party.
              const second = money ? v.paymentAccountName || nameOf(v.paymentAccountId) : party;
              // An expense with several items lists each of them with its amount.
              const expenses = splitLines(v)
                .map((l) => `${l.accountName}: ${formatNumber(l.debit)}`)
                .join(', ');
              const third = money ? expenses || party : items || v.narration || '';
              return (
                <React.Fragment key={v.id}>
                  {heading && (
                    <div className="col-span-full flex justify-between px-1 pt-1 text-xs font-bold text-slate-500">
                      <span>Year</span>
                      <span>{label}</span>
                    </div>
                  )}
                  <div data-voucher={v.voucherNumber} className="bg-white rounded-2xl border border-slate-200 shadow-sm min-w-0">
                    <button type="button" onClick={() => show(v)} className="w-full px-3 py-2.5 flex items-start gap-3 text-start text-sm cursor-pointer">
                      <span className={`w-11 h-11 shrink-0 rounded-2xl flex items-center justify-center ${tint(v)}`}>
                        <span className="text-base font-bold leading-none">{v.date.slice(8, 10)}</span>
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="flex justify-between gap-2 font-bold text-slate-900">
                          <span className="truncate">{voucherLabel(v, t.vouchers)}</span>
                          <span className="shrink-0 tabular-nums">{formatCurrency(amountForAccount(v, account.id), v.currencyCode || currency)}</span>
                        </span>
                        <span className="flex justify-between gap-2 text-xs text-slate-600">
                          <span className="truncate">{v.voucherNumber} · {second}</span>
                          <span className="shrink-0">{formatDate(v.date)}</span>
                        </span>
                        <span className="flex justify-between gap-2 text-xs text-slate-600">
                          <span className="truncate">{third}</span>
                          {status && (
                            <span className={`shrink-0 rounded-lg px-1.5 py-0.5 text-[10px] font-bold uppercase ${status[1]}`}>{status[0]}</span>
                          )}
                        </span>
                      </span>
                    </button>
                    <div className="flex items-center border-t border-slate-100">
                      <button type="button" aria-label="View" title="View" onClick={() => show(v)} className={iconButton}>
                        <Eye className="w-5 h-5" />
                      </button>
                      {mayCorrect && canCorrectVoucher(v) && (
                        <button type="button" aria-label="Edit entry" title="Edit" onClick={() => edit(v)} className={iconButton}>
                          <Pencil className="w-5 h-5" />
                        </button>
                      )}
                      <button type="button" aria-label="Share" title="Share" onClick={() => show(v)} className={iconButton}>
                        <Share2 className="w-5 h-5" />
                      </button>
                      <button type="button" aria-label="Print" title="Print" onClick={() => show(v, true)} className={iconButton}>
                        <Printer className="w-5 h-5" />
                      </button>
                      <div className="relative flex-1 flex">
                        <button
                          type="button"
                          aria-label="More"
                          title="More"
                          onClick={() => setMenu(menu === v.id ? '' : v.id)}
                          className={iconButton}
                        >
                          <MoreHorizontal className="w-5 h-5" />
                        </button>
                        {menu === v.id && (
                          <ScreenMenu items={voucherMenu(v)} onClose={() => setMenu('')} className="end-0 bottom-11" />
                        )}
                      </div>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
            {list.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + 100)}
                className="col-span-full w-full py-3 text-sm font-semibold text-[#087C46] cursor-pointer"
              >
                Show more ({list.length - limit} older)
              </button>
            )}
          </div>
        )}
      </div>

      {preview && (
        <InvoicePreviewModal
          voucher={preview.voucher}
          autoPrint={preview.print}
          business={business}
          payments={payments}
          templates={invoiceTemplates}
          uid={activeBusinessId}
          onClose={() => setPreview(null)}
          onEdit={(target) => {
            setPreview(null);
            edit(target);
          }}
          onReceivePayment={(target) => {
            setPreview(null);
            setPaying(target);
          }}
        />
      )}
      {paying && (
        <PartialPaymentModal
          uid={activeBusinessId}
          invoice={vouchers.find((v) => v.id === paying.id) || paying}
          business={business}
          accounts={accounts}
          payments={payments}
          onClose={() => setPaying(null)}
        />
      )}
      {dueFor && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 sm:p-4" onClick={() => setDueFor(null)}>
          <BackCloses close={() => setDueFor(null)} />
          <div className="w-full sm:max-w-lg bg-white rounded-t-xl sm:rounded-xl overflow-hidden shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 text-sm font-bold text-slate-900">{dueFor.voucherNumber} · {formatCurrency(dueFor.remainingAmount, currency)} to receive</div>
            <DueDatePanel key={dueFor.id} voucher={dueFor} uid={activeBusinessId} onCancel={() => setDueFor(null)} onSaved={() => setDueFor(null)} />
          </div>
        </div>
      )}
      {portalOpen && <PortalLinkModal account={account} onClose={() => setPortalOpen(false)} />}
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { confirmAndDelete } from '../lib/confirmDelete';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { messageUrl } from '../lib/messageTemplates';
import {
  absenceDeduction,
  Employee,
  EmployeeMonth,
  employeeMonth,
  missingSlips,
  netSalary,
  nextMonth,
  PaymentKind,
  previousMonth,
  SalarySlip,
  slipState,
  suggestedWeekly,
} from '../lib/payroll';
import { cancelVoucherWithReversal, createAccount, deleteEmployee, deleteSalaryPayment, deleteSalarySlip, recordSalaryPayment, saveEmployee, saveSalarySlip } from '../services/firestoreService';
import { fromMinor, toMinor, todayISO } from '../types/accounting';
import { DateField } from './DateField';
import { ENTRY_INPUT, EntryRow, EntryScreen, EntrySection } from './EntryScreen';
import { BackCloses } from '../lib/useBackToClose';
import { NumericInput } from './NumericInput';
import { TabHeader } from './TabHeader';

const SALARY_ACCOUNT = /salar|wage|payroll/i;

const monthLabel = (month: string, ur: boolean): string => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(ur ? 'ur-PK' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** One salary slip: change the parts, see the net, pay it as an ordinary expense. */
const SlipEditor: React.FC<{ slip: SalarySlip; month: string; paid: boolean; em: EmployeeMonth; onChanged: (text: string, ok: boolean) => void }> = ({ slip, month, paid, em, onChanged }) => {
  const { activeBusinessId, business, vouchers, employees, can } = useBook();
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';
  const formatDate = useFormatDate();
  const [basic, setBasic] = useState(String(slip.basic));
  const [additions, setAdditions] = useState(String(slip.additions || ''));
  const [absent, setAbsent] = useState(String(slip.absentDays || ''));
  const [other, setOther] = useState(String(slip.otherDeductions || ''));
  const [notes, setNotes] = useState(slip.notes || '');
  const [busy, setBusy] = useState(false);
  const input = { basic: Number(basic) || 0, additions: Number(additions) || 0, absentDays: Number(absent) || 0, otherDeductions: Number(other) || 0, month };
  const net = netSalary(input);
  const lost = absenceDeduction(input.basic, input.absentDays, month);
  const dirty =
    input.basic !== slip.basic || input.additions !== slip.additions || input.absentDays !== slip.absentDays || input.otherDeductions !== slip.otherDeductions || notes !== (slip.notes || '');
  const employee: Pick<Employee, 'id' | 'name'> = employees.find((e) => e.id === slip.employeeId) || { id: slip.employeeId, name: slip.employeeName };
  const paidVoucher = slip.paidVoucherId ? vouchers.find((v) => v.id === slip.paidVoucherId) : undefined;

  const save = async () => {
    setBusy(true);
    try {
      await saveSalarySlip(activeBusinessId, { employee, ...input, notes });
      onChanged(ur ? 'تنخواہ کی پرچی محفوظ ہو گئی۔' : 'Salary slip saved.', true);
    } catch (err) {
      onChanged(getFriendlyErrorMessage(err, 'Could not save the slip.'), false);
    } finally {
      setBusy(false);
    }
  };

  const slipText = ur
    ? `${slip.employeeName}، ${monthLabel(month, true)} کی تنخواہ: ${formatCurrency(net, currency)}۔ اب تک دیے: ${formatCurrency(em.given, currency)}۔ ${em.balance >= 0 ? `باقی: ${formatCurrency(em.balance, currency)}` : `ایڈوانس: ${formatCurrency(-em.balance, currency)}`}۔ — ${business?.businessName || ''}`
    : `${slip.employeeName}, salary for ${monthLabel(month, false)}: ${formatCurrency(net, currency)} (basic ${formatCurrency(input.basic, currency)}${input.additions ? ` + ${formatCurrency(input.additions, currency)}` : ''}${lost ? ` − absence ${formatCurrency(lost, currency)}` : ''}${input.otherDeductions ? ` − ${formatCurrency(input.otherDeductions, currency)}` : ''}). Given so far: ${formatCurrency(em.given, currency)}. ${em.balance >= 0 ? `Left to give: ${formatCurrency(em.balance, currency)}` : `Advance with you: ${formatCurrency(-em.balance, currency)}`}. — ${business?.businessName || ''}`;

  const field = (label: string, value: string, set: (v: string) => void, decimals = true) => (
    <label className="block text-xs font-semibold text-slate-600">
      {label}
      <NumericInput
        allowDecimal={decimals}
        value={value}
        onValueChange={(raw) => set(raw)}
        disabled={paid}
        aria-label={label}
        className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-1.5 text-end font-mono-num font-normal text-slate-900 disabled:bg-slate-50"
      />
    </label>
  );

  return (
    <div className="border-t border-slate-100 px-3.5 py-3 space-y-3 text-sm">
      <div className="grid grid-cols-2 gap-2.5">
        {field(ur ? 'بنیادی تنخواہ' : 'Basic', basic, setBasic)}
        {field(ur ? 'الاؤنس / اضافی' : 'Allowances / Bonus', additions, setAdditions)}
        {field(ur ? 'غیر حاضر دن' : 'Days absent', absent, setAbsent)}
        {field(ur ? 'دیگر کٹوتی' : 'Other deductions', other, setOther)}
      </div>
      <input
        type="text"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        disabled={paid}
        placeholder={ur ? 'نوٹ (اختیاری)' : 'Note (optional)'}
        aria-label="Slip note"
        className="w-full border border-slate-300 rounded-xl px-3 py-1.5 disabled:bg-slate-50"
      />
      <div className="bg-slate-50 rounded-xl p-2.5 space-y-1 font-mono-num text-xs">
        <div className="flex justify-between"><span>{ur ? 'بنیادی + اضافی' : 'Basic + additions'}</span><span>{formatCurrency(input.basic + input.additions, currency)}</span></div>
        {lost > 0 && <div className="flex justify-between text-red-700"><span>{ur ? 'غیر حاضری کی کٹوتی' : 'Absence'}</span><span>− {formatCurrency(lost, currency)}</span></div>}
        {input.otherDeductions > 0 && <div className="flex justify-between text-red-700"><span>{ur ? 'دیگر کٹوتی' : 'Other deductions'}</span><span>− {formatCurrency(input.otherDeductions, currency)}</span></div>}
        <div className="flex justify-between font-bold text-slate-900 border-t border-slate-200 pt-1"><span>{ur ? 'خالص تنخواہ' : 'Net salary'}</span><span data-testid="slip-net">{formatCurrency(net, currency)}</span></div>
      </div>
      {paid && <p className="text-xs text-slate-500">{ur ? `یہ پرچی پرانے طریقے سے ایک ساتھ ادا ہوئی تھی (${formatDate(slip.paidDate)}, ${paidVoucher?.voucherNumber || ''})۔` : `This slip was paid in one go the old way (${formatDate(slip.paidDate)}, ${paidVoucher?.voucherNumber || ''}).`}</p>}
      <div className="flex flex-wrap gap-2">
        {!paid && (
          <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50">
            {ur ? 'تبدیلی محفوظ کریں' : 'Save changes'}
          </button>
        )}
        <a
          href={messageUrl('whatsapp', employees.find((e) => e.id === slip.employeeId)?.phone, slipText)}
          target="_blank"
          rel="noreferrer"
          className="px-3 py-1.5 rounded-xl bg-[#25D366] text-white text-xs font-semibold flex items-center gap-1"
        >
          <MessageCircle className="w-3.5 h-3.5" /> {ur ? 'واٹس ایپ پرچی' : 'WhatsApp slip'}
        </a>
        {!paid && can('deleteInvoices') && (
          <button
            type="button"
            onClick={() => void confirmAndDelete(() => deleteSalarySlip(activeBusinessId, slip.id), ur ? 'یہ پرچی حذف کریں؟' : 'Delete this salary slip?')}
            className="px-3 py-1.5 rounded-xl border border-red-300 text-red-700 text-xs font-semibold cursor-pointer"
          >
            {ur ? 'حذف کریں' : 'Delete'}
          </button>
        )}
      </div>
    </div>
  );
};

/** Staff list, monthly salary slips and paying them. Payments are normal expense vouchers, so the reports include them. */
export const PayrollPanel: React.FC<{ title: string; onBack: () => void }> = ({ title, onBack }) => {
  // Cancelled expenses too: a payment line must tell an edited expense from a cancelled one.
  const { activeBusinessId, business, accounts, allVouchers: vouchers, employees, salarySlips, salaryPayments, can, openVoucherModal } = useBook();
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';
  const mayEdit = can('manageExpenses');
  const formatDate = useFormatDate();
  const [giving, setGiving] = useState<{ employee: Employee; kind: PaymentKind } | null>(null);
  const [giveAmount, setGiveAmount] = useState('');
  const [giveNote, setGiveNote] = useState('');
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [staffForm, setStaffForm] = useState<Employee | 'new' | null>(null);
  const [showStaff, setShowStaff] = useState(false);

  // staff form state
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [salary, setSalary] = useState('');
  const [joinDate, setJoinDate] = useState('');
  const [status, setStatus] = useState<Employee['status']>('active');
  const [staffError, setStaffError] = useState('');

  // Everyone still working, plus anyone who has a slip or a payment this month or is still owed salary (so people who left are not lost).
  const voucherMap = useMemo(() => new Map(vouchers.map((v) => [v.id, v])), [vouchers]);
  const rows = useMemo(() => {
    const recorded = new Set<string>();
    for (const s of salarySlips) if (s.month === month) recorded.add(s.employeeId);
    for (const p of salaryPayments) if (p.month === month) recorded.add(p.employeeId);
    const ids = new Set<string>(recorded);
    for (const e of employees) ids.add(e.id);
    return [...ids].map((id) => {
      const emp = employees.find((e) => e.id === id);
      const slip = salarySlips.find((s) => s.employeeId === id && s.month === month);
      const pay = salaryPayments.find((p) => p.employeeId === id);
      const name = emp?.name || slip?.employeeName || pay?.employeeName || id;
      const employee: Employee = emp || { id, userId: '', name, monthlySalary: slip?.basic || 0, status: 'left' } as Employee;
      return { employee, slip, em: employeeMonth({ employeeId: id, month, slips: salarySlips, payments: salaryPayments, vouchers, voucherMap, employee: emp }) };
    })
      .filter((r) => r.employee.status === 'active' || recorded.has(r.employee.id) || r.em.balance > 0)
      .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
  }, [employees, salarySlips, salaryPayments, vouchers, voucherMap, month]);
  // Totals come from the rows already worked out (same numbers, no second pass over the books).
  const totals = useMemo(() => {
    let net = 0, given = 0, toGive = 0, advances = 0;
    for (const { em } of rows) {
      net += toMinor(em.net);
      given += toMinor(em.given);
      if (em.balance > 0) toGive += toMinor(em.balance);
      else if (em.balance < 0) advances += toMinor(-em.balance);
    }
    return { net: fromMinor(net), given: fromMinor(given), toGive: fromMinor(toGive), advances: fromMinor(advances) };
  }, [rows]);
  const salaryAccount = accounts.find((a) => isActiveAccount(a) && a.category === 'Expense Accounts' && SALARY_ACCOUNT.test(a.name));

  const startGiving = (employee: Employee, kind: PaymentKind, balance: number) => {
    setGiving({ employee, kind });
    setGiveNote('');
    const suggestion = kind === 'weekly' ? suggestedWeekly(employee.monthlySalary, balance) : kind === 'final' ? Math.max(0, balance) : 0;
    setGiveAmount(suggestion > 0 ? String(suggestion) : '');
  };

  const continueGiving = () => {
    if (!giving) return;
    const amount = Number(giveAmount) || 0;
    if (!(amount > 0)) { report(ur ? 'رقم صفر سے زیادہ لکھیں۔' : 'Enter an amount above zero.', false); return; }
    const { employee, kind } = giving;
    const label = kind === 'advance' ? 'Advance' : kind === 'final' ? 'Salary (rest)' : 'Weekly salary';
    const note = giveNote;
    setGiving(null);
    openVoucherModal('payment', {
      mode: 'expense',
      partyId: salaryAccount?.id,
      amount,
      narration: `${label} ${month} - ${employee.name}${note ? ` (${note})` : ''}`,
      onSaved: (voucher) => {
        void recordSalaryPayment(activeBusinessId, { employee, month, date: voucher.date, amount: voucher.grandTotal, kind, note, voucherId: voucher.id })
          .catch((err) => report(getFriendlyErrorMessage(err, 'The payment was saved as an expense, but it could not be added to payroll. Do not pay it again: reload and check.'), false));
      },
    });
  };

  /** Edit a payment: the normal payment form opens with its details; saving replaces the old expense and moves this payroll line to the corrected one. */
  const editPayment = (paymentId: string) => {
    const old = salaryPayments.find((p) => p.id === paymentId);
    const voucher = old && vouchers.find((v) => v.id === old.voucherId);
    if (!old || !voucher) { report(ur ? 'یہ ادائیگی نہیں مل سکی۔' : 'Could not find this payment to edit.', false); return; }
    const employee: Pick<Employee, 'id' | 'name'> = { id: old.employeeId, name: old.employeeName };
    openVoucherModal('payment', {
      duplicateFrom: voucher,
      keepDate: true,
      replaces: voucher,
      onSaved: (saved) => {
        void recordSalaryPayment(activeBusinessId, { employee, month: old.month, date: saved.date, amount: saved.grandTotal, kind: old.kind, note: old.note, voucherId: saved.id })
          .then(() => deleteSalaryPayment(activeBusinessId, old.id))
          .catch((err) => report(getFriendlyErrorMessage(err, 'The expense was corrected, but payroll could not be updated. Reload and check this staff member before paying again.'), false));
      },
    });
  };

  /** Delete a payment: its expense is cancelled with a reversal (the books stay clear) and the payroll line goes. */
  const deletePayment = (paymentId: string) => {
    const old = salaryPayments.find((p) => p.id === paymentId);
    const voucher = old && vouchers.find((v) => v.id === old.voucherId);
    if (!old) return;
    void confirmAndDelete(async () => {
      if (voucher) await cancelVoucherWithReversal(activeBusinessId, voucher, 'Payroll payment deleted');
      await deleteSalaryPayment(activeBusinessId, old.id);
    }, ur ? `${formatCurrency(old.amount, currency)} کی یہ ادائیگی حذف کریں؟ اس کا خرچ بھی منسوخ ہو جائے گا۔` : `Delete this payment of ${formatCurrency(old.amount, currency)}? Its expense will be cancelled too.`);
  };

  const prepareOne = async (employee: Employee) => {
    setBusy(true);
    try {
      await saveSalarySlip(activeBusinessId, { employee, month, basic: employee.monthlySalary, additions: 0, absentDays: 0, otherDeductions: 0, isNew: true });
    } catch (err) {
      report(getFriendlyErrorMessage(err, 'Could not prepare the salary.'), false);
    } finally {
      setBusy(false);
    }
  };
  const missing = useMemo(() => missingSlips(employees, salarySlips, month), [employees, salarySlips, month]);
  const hasSalaryAccount = accounts.some((a) => isActiveAccount(a) && a.category === 'Expense Accounts' && SALARY_ACCOUNT.test(a.name));

  const report = (text: string, ok: boolean) => setMessage({ kind: ok ? 'ok' : 'err', text });

  const openStaff = (e: Employee | 'new') => {
    setStaffForm(e);
    setStaffError('');
    setName(e === 'new' ? '' : e.name);
    setPhone(e === 'new' ? '' : e.phone || '');
    setJobTitle(e === 'new' ? '' : e.jobTitle || '');
    setSalary(e === 'new' ? '' : String(e.monthlySalary));
    setJoinDate(e === 'new' ? '' : e.joinDate || '');
    setStatus(e === 'new' ? 'active' : e.status);
  };

  const saveStaff = async () => {
    setBusy(true);
    setStaffError('');
    try {
      await saveEmployee(activeBusinessId, {
        id: staffForm !== 'new' && staffForm ? staffForm.id : undefined,
        name,
        phone,
        jobTitle,
        monthlySalary: Number(salary) || 0,
        joinDate,
        status,
        notes: staffForm !== 'new' && staffForm ? staffForm.notes : '',
      });
      setStaffForm(null);
    } catch (err) {
      setStaffError(getFriendlyErrorMessage(err, 'Could not save. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const prepare = async () => {
    setBusy(true);
    setMessage(null);
    try {
      for (const e of missing) {
        await saveSalarySlip(activeBusinessId, { employee: e, month, basic: e.monthlySalary, additions: 0, absentDays: 0, otherDeductions: 0, isNew: true });
      }
      report(ur ? `${missing.length} پرچیاں تیار ہو گئیں۔` : `${missing.length} salary slip${missing.length === 1 ? '' : 's'} prepared.`, true);
    } catch (err) {
      report(getFriendlyErrorMessage(err, 'Could not prepare the salaries. Please try again.'), false);
    } finally {
      setBusy(false);
    }
  };

  const createSalaryAccount = async () => {
    setBusy(true);
    try {
      await createAccount(activeBusinessId, { name: 'Salaries & Wages', category: 'Expense Accounts', groupName: 'Operating Expenses', openingBalance: 0, openingType: 'Dr' });
      report(ur ? 'تنخواہ کا خرچ کھاتہ بن گیا۔' : '"Salaries & Wages" expense account created.', true);
    } catch (err) {
      report(getFriendlyErrorMessage(err, 'Could not create the account.'), false);
    } finally {
      setBusy(false);
    }
  };

  if (!mayEdit) {
    return (
      <div className="space-y-3 max-w-3xl">
        <TabHeader title={title} onBack={onBack} hero={null} />
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 text-sm text-slate-600">{ur ? 'تنخواہوں کا صفحہ صرف اخراجات سنبھالنے والے دیکھ سکتے ہیں۔' : 'Only people who manage expenses can see payroll.'}</div>
      </div>
    );
  }

  // The month and its three totals sit in the green header, like the other pages.
  const summary = (
    <>
      <div className="flex items-center justify-between gap-2 rounded-2xl bg-white/10 p-1">
        <button type="button" aria-label="Previous month" onClick={() => setMonth(previousMonth(month))} className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"><ChevronLeft className="w-5 h-5 rtl:rotate-180" /></button>
        <span className="font-bold text-center" data-testid="payroll-month">{monthLabel(month, ur)}</span>
        <button type="button" aria-label="Next month" onClick={() => setMonth(nextMonth(month))} className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"><ChevronRight className="w-5 h-5 rtl:rotate-180" /></button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="min-w-0 rounded-2xl bg-white/10 px-2.5 py-2.5">
        <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{ur ? 'کل تنخواہ' : 'Salary'}</span>
        <span className="block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight">{formatCurrency(totals.net, currency)}</span>
      </div>
        <div className="min-w-0 rounded-2xl bg-white/10 px-2.5 py-2.5">
        <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{ur ? 'دیے' : 'Given'}</span>
        <span className="block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight">{formatCurrency(totals.given, currency)}</span>
      </div>
        <div className="min-w-0 rounded-2xl bg-white/10 px-2.5 py-2.5">
          <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{ur ? 'باقی دینے ہیں' : 'Left to give'}</span>
          <span className={`block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight ${totals.toGive > 0 ? 'text-amber-200' : ''}`}>{formatCurrency(totals.toGive, currency)}</span>
        </div>
      </div>
    </>
  );

  return (
    <div className="space-y-3 max-w-3xl">
      <TabHeader title={title} onBack={onBack} hero={summary} />
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3.5 space-y-3 text-sm">
        {totals.advances > 0 && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl p-3" data-testid="advances-total">
            {ur ? `عملے کے پاس کل ایڈوانس: ${formatCurrency(totals.advances, currency)} (اگلی تنخواہ سے خود کٹے گا)` : `Advances staff hold: ${formatCurrency(totals.advances, currency)} (taken off the next salary automatically)`}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {missing.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void prepare()} className="px-3.5 py-2 rounded-xl bg-[#087C46] text-white font-semibold cursor-pointer disabled:opacity-50">
              {ur ? `تنخواہیں تیار کریں (${missing.length})` : `Prepare salaries (${missing.length})`}
            </button>
          )}
          <button type="button" onClick={() => openStaff('new')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 font-semibold cursor-pointer">
            <Plus className="w-4 h-4" /> {ur ? 'عملہ شامل کریں' : 'Add staff'}
          </button>
          <button type="button" onClick={() => setShowStaff((s) => !s)} className="px-3.5 py-2 rounded-xl border border-slate-300 font-semibold cursor-pointer">
            {ur ? 'عملے کی فہرست' : 'Staff list'} ({employees.length})
          </button>
        </div>
        {!hasSalaryAccount && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl p-3">
            {ur ? 'تنخواہ کے لیے کوئی خرچ کھاتہ نہیں ملا۔ ادائیگی کرتے وقت آپ خود چن سکتے ہیں، یا ' : 'No salary expense account yet. You can pick one when paying, or '}
            <button type="button" disabled={busy} onClick={() => void createSalaryAccount()} className="underline font-semibold cursor-pointer">
              {ur ? '"Salaries & Wages" کھاتہ بنائیں' : 'create a "Salaries & Wages" account'}
            </button>
            .
          </p>
        )}
        <p className="text-xs text-slate-500">
          {ur
            ? 'ہر ہفتے کی ادائیگی یا ایڈوانس "ہفتے کی تنخواہ / ایڈوانس" سے لکھیں۔ یہ عام اخراجات کی ادائیگی بنتی ہے، اس لیے رپورٹس میں خود آ جاتی ہے، اور ایڈوانس اگلے مہینے کی تنخواہ سے خود منہا ہوتا ہے۔'
            : 'Record each weekly payment or advance with "Weekly pay / Advance". Each one is a normal expense payment, so the reports include it, and an advance is taken off the next salary automatically.'}
        </p>
        {message && <p className={message.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'}>{message.text}</p>}
      </div>

      {showStaff && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm divide-y divide-slate-100" data-testid="staff-list">
          {employees.length === 0 && <p className="p-3.5 text-sm text-slate-600">{ur ? 'ابھی کوئی عملہ نہیں۔' : 'No staff yet.'}</p>}
          {employees.map((e) => (
            <div key={e.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm">
              <button type="button" onClick={() => openStaff(e)} className="text-start min-w-0 cursor-pointer">
                <span className="font-medium text-slate-900">{e.name}</span>
                <span className="block text-xs text-slate-500">
                  {e.jobTitle ? `${e.jobTitle} · ` : ''}
                  {formatCurrency(e.monthlySalary, currency)}
                  {e.status === 'left' ? ` · ${ur ? 'چھوڑ چکے' : 'Left'}` : ''}
                </span>
              </button>
              {can('deleteInvoices') && (
                <button
                  type="button"
                  onClick={() => void confirmAndDelete(() => deleteEmployee(activeBusinessId, e.id), ur ? 'اس فرد کو حذف کریں؟ پرانی پرچیاں اور حساب نہیں بدلیں گے۔' : 'Delete this staff member? Their old slips and your books are not changed.')}
                  className="text-xs text-red-700 border border-red-300 rounded-xl px-3 py-1.5 cursor-pointer"
                >
                  {ur ? 'حذف' : 'Delete'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {rows.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 text-sm text-slate-600">
          {ur ? 'پہلے عملہ شامل کریں، پھر ہر مہینے "تنخواہیں تیار کریں" دبائیں۔' : 'Add your staff first, then press "Prepare salaries" each month.'}
        </div>
      )}

      {rows.map(({ employee, slip, em }) => {
        const open = openId === employee.id;
        const state = slip ? slipState(slip, vouchers) : 'unpaid';
        const pct = em.net > 0 ? Math.min(100, Math.round((em.given / em.net) * 100)) : 0;
        const advance = em.balance < 0;
        return (
          <div key={employee.id} className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden" data-testid="payroll-row">
            <button type="button" onClick={() => setOpenId(open ? null : employee.id)} className="w-full text-start px-3.5 py-3 space-y-2 cursor-pointer hover:bg-slate-50">
              <span className="flex items-center gap-2.5">
                <span aria-hidden="true" className="w-10 h-10 shrink-0 rounded-2xl bg-emerald-50 text-[#087C46] font-bold flex items-center justify-center">{Array.from(employee.name)[0]?.toUpperCase()}</span>
                <span className="flex-1 min-w-0 font-bold text-slate-900 truncate">{employee.name}{employee.status === 'left' ? ` (${ur ? 'چھوڑ چکے' : 'left'})` : ''}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${advance ? 'bg-amber-100 text-amber-800' : em.balance === 0 && em.net > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`} data-testid="row-status">
                  {advance ? (ur ? 'ایڈوانس' : 'Advance') : em.balance === 0 && em.net > 0 ? (ur ? 'پوری ادا' : 'Settled') : ur ? 'باقی' : 'Left'}
                </span>
              </span>
              <span className="grid grid-cols-3 gap-2 text-xs font-mono-num [&>span]:rounded-xl [&>span]:bg-slate-50 [&>span]:px-2 [&>span]:py-1.5 [&>span]:min-w-0 [&>span]:break-words">
                <span><span className="block text-slate-500 font-sans">{ur ? 'تنخواہ' : 'Salary'}</span><span data-testid="row-net">{formatCurrency(em.net, currency)}</span></span>
                <span><span className="block text-slate-500 font-sans">{ur ? 'دیے' : 'Given'}</span><span className="text-emerald-700" data-testid="row-given">{formatCurrency(em.given, currency)}</span></span>
                <span><span className="block text-slate-500 font-sans">{advance ? (ur ? 'ایڈوانس' : 'Advance') : ur ? 'باقی' : 'Left'}</span><span className={advance ? 'text-amber-700' : em.balance > 0 ? 'text-red-700' : ''} data-testid="row-left">{formatCurrency(Math.abs(em.balance), currency)}</span></span>
              </span>
              <span className="block h-1.5 rounded-full bg-slate-100 overflow-hidden"><span className="block h-full bg-emerald-500" style={{ width: `${pct}%` }} /></span>
            </button>
            {open && (
              <div className="border-t border-slate-100 px-3.5 py-3 space-y-3 text-sm">
                {em.carry !== 0 && (
                  <p className="text-xs text-slate-600" data-testid="row-carry">
                    {em.carry < 0
                      ? ur ? `پچھلے مہینوں کا ایڈوانس ${formatCurrency(-em.carry, currency)} اس مہینے کی تنخواہ سے کٹ رہا ہے۔` : `Advance of ${formatCurrency(-em.carry, currency)} from earlier months is being taken off this month.`
                      : ur ? `پچھلے مہینوں کی ${formatCurrency(em.carry, currency)} تنخواہ باقی ہے۔` : `${formatCurrency(em.carry, currency)} of earlier salary is still unpaid.`}
                  </p>
                )}
                <p className="text-xs text-slate-500">{ur ? 'ہر ہفتے "ہفتے کی تنخواہ" دبائیں۔ پہلے پیسے دینے ہوں تو "ایڈوانس" دبائیں۔' : 'Tap "Weekly pay" each week. Tap "Advance" if you give money early.'}</p>
                <div className="grid grid-cols-5 gap-1.5 text-center" data-testid="week-blocks">
                  {em.weeks.map((w) => (
                    <div key={w.week} className="bg-slate-50 rounded-xl p-1.5">
                      <div className="text-[10px] text-slate-500">{ur ? 'ہفتہ' : 'Week'} {w.week}</div>
                      <div className="text-[10px] text-slate-400">{w.fromDay}–{w.toDay}</div>
                      <div className="text-xs font-mono-num font-semibold">{w.amount ? formatCurrency(w.amount, currency) : '–'}</div>
                    </div>
                  ))}
                </div>
                <div className="space-y-1" data-testid="payment-lines">
                  {!em.lines.some((l) => l.live || l.editedElsewhere) && <p className="text-xs text-slate-500">{ur ? 'ابھی کوئی ادائیگی نہیں۔' : 'No payments yet this month.'}</p>}
                  {em.lines.filter((l) => l.live || l.editedElsewhere).map((l) => (
                    <div key={l.id} className={`flex flex-wrap items-center justify-between gap-2 text-sm border-b border-slate-100 pb-1.5 ${l.live ? '' : 'text-slate-400 line-through'}`}>
                      <span className="min-w-0 truncate">
                        {formatDate(l.date)} · {l.kind === 'advance' ? (ur ? 'ایڈوانس' : 'Advance') : l.kind === 'final' ? (ur ? 'باقی تنخواہ' : 'Rest of salary') : ur ? 'ہفتہ وار' : 'Weekly'}
                        {l.note ? ` · ${l.note}` : ''}{l.voucherNumber ? ` · ${l.voucherNumber}` : ''}{l.live ? '' : ` · ${ur ? 'ٹرانزیکشنز میں بدل دی گئی، یہاں دوبارہ لکھیں' : 'changed in Transactions - remove this line and add the payment again here'}`}
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-num">{formatCurrency(l.amount, currency)}</span>
                        {l.live && !l.legacy && (
                          <button type="button" aria-label="Edit payment" onClick={() => editPayment(l.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 border border-slate-300 rounded-xl px-2 py-1.5 cursor-pointer">
                            <Pencil className="w-3.5 h-3.5" /> {ur ? 'ترمیم' : 'Edit'}
                          </button>
                        )}
                        {l.live && !l.legacy && can('deleteInvoices') && (
                          <button type="button" aria-label="Delete payment" onClick={() => deletePayment(l.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 border border-red-300 rounded-xl px-2 py-1.5 cursor-pointer">
                            <Trash2 className="w-3.5 h-3.5" /> {ur ? 'حذف' : 'Delete'}
                          </button>
                        )}
                        {!l.live && !l.legacy && can('deleteInvoices') && (
                          <button type="button" aria-label="Remove cancelled payment" onClick={() => void confirmAndDelete(() => deleteSalaryPayment(activeBusinessId, l.id), ur ? 'یہ منسوخ ادائیگی کی لائن ہٹائیں؟' : 'Remove this cancelled payment line?')} className="text-xs font-semibold text-red-700 border border-red-300 rounded-xl px-2 py-1.5 cursor-pointer">{ur ? 'ہٹائیں' : 'Remove'}</button>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => startGiving(employee, 'weekly', em.balance)} className="px-4 py-2.5 rounded-xl bg-[#087C46] text-white text-sm font-semibold cursor-pointer">{ur ? 'ہفتے کی تنخواہ' : 'Weekly pay'}</button>
                  <button type="button" onClick={() => startGiving(employee, 'advance', em.balance)} className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold cursor-pointer">{ur ? 'ایڈوانس' : 'Advance'}</button>
                  {em.balance > 0 && <button type="button" onClick={() => startGiving(employee, 'final', em.balance)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer">{ur ? 'باقی ادا کریں' : 'Pay remaining'}</button>}
                  {employees.some((e) => e.id === employee.id) && <button type="button" onClick={() => openStaff(employee)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer">{ur ? 'عملے کی تفصیل بدلیں' : 'Edit staff'}</button>}
                  {!slip && <button type="button" disabled={busy} onClick={() => void prepareOne(employee)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50">{ur ? 'اس ماہ کی تنخواہ تیار کریں' : 'Prepare this month'}</button>}
                </div>
                {giving && giving.employee.id === employee.id && (
                  <div className="bg-slate-50 rounded-xl p-2.5 space-y-2" data-testid="give-box">
                    <div className="text-xs font-semibold text-slate-700">{giving.kind === 'advance' ? (ur ? 'ایڈوانس' : 'Advance') : giving.kind === 'final' ? (ur ? 'باقی تنخواہ' : 'Rest of salary') : ur ? 'ہفتے کی تنخواہ' : 'Weekly pay'} — {employee.name}</div>
                    <div className="text-xs text-slate-500">{em.balance >= 0 ? (ur ? `باقی دینا ہے: ${formatCurrency(em.balance, currency)}` : `Left to give: ${formatCurrency(em.balance, currency)}`) : ur ? `پہلے سے ایڈوانس: ${formatCurrency(-em.balance, currency)}` : `Already in advance: ${formatCurrency(-em.balance, currency)}`}</div>
                    <NumericInput value={giveAmount} onValueChange={(raw) => setGiveAmount(raw)} placeholder="0" aria-label="Amount to give" className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-end font-mono-num" />
                    <input type="text" value={giveNote} onChange={(e) => setGiveNote(e.target.value)} placeholder={ur ? 'نوٹ (اختیاری)' : 'Note (optional)'} aria-label="Payment note" className="w-full border border-slate-300 rounded-xl px-3 py-1.5" />
                    <div className="flex gap-2">
                      <button type="button" onClick={continueGiving} className="px-3 py-1.5 rounded-xl bg-[#087C46] text-white text-xs font-semibold cursor-pointer">{ur ? 'آگے بڑھیں' : 'Continue'}</button>
                      <button type="button" onClick={() => setGiving(null)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer">{ur ? 'منسوخ' : 'Cancel'}</button>
                    </div>
                  </div>
                )}
                {slip && <SlipEditor key={slip.id + slip.net + (slip.paidVoucherId || '')} slip={slip} month={month} paid={state === 'paid'} em={em} onChanged={report} />}
              </div>
            )}
          </div>
        );
      })}

      {staffForm && (
        <>
        <BackCloses close={() => setStaffForm(null)} />
        <EntryScreen title={staffForm === 'new' ? (ur ? 'نیا عملہ' : 'Add Staff') : ur ? 'عملے کی تفصیل' : 'Edit Staff'} onClose={() => setStaffForm(null)} onSave={() => void saveStaff()} saving={busy} error={staffError || null}>
          <EntrySection first>
            <EntryRow label="Name">
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Phone (Opt.)">
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92 300 1234567" aria-label="Phone" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Job (Opt.)">
              <input type="text" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} aria-label="Job" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Monthly Salary">
              <NumericInput value={salary} onValueChange={(raw) => setSalary(raw)} placeholder="0" aria-label="Monthly Salary" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
            <EntryRow label="Joined (Opt.)">
              <DateField value={joinDate} onChange={setJoinDate} allowEmpty aria-label="Joined" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Status">
              <select value={status} onChange={(e) => setStatus(e.target.value as Employee['status'])} aria-label="Status" className={ENTRY_INPUT}>
                <option value="active">Working</option>
                <option value="left">Left</option>
              </select>
            </EntryRow>
          </EntrySection>
        </EntryScreen>
        </>
      )}
    </div>
  );
};

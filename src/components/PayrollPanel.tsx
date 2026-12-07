import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageCircle, Plus } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { confirmAndDelete } from '../lib/confirmDelete';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { messageUrl } from '../lib/messageTemplates';
import {
  absenceDeduction,
  Employee,
  missingSlips,
  monthTotals,
  netSalary,
  nextMonth,
  previousMonth,
  SalarySlip,
  slipState,
} from '../lib/payroll';
import { createAccount, deleteEmployee, deleteSalarySlip, saveEmployee, saveSalarySlip } from '../services/firestoreService';
import { todayISO } from '../types/accounting';
import { DateField } from './DateField';
import { ENTRY_INPUT, EntryRow, EntryScreen, EntrySection } from './EntryScreen';
import { NumericInput } from './NumericInput';

const SALARY_ACCOUNT = /salar|wage|payroll/i;

const monthLabel = (month: string, ur: boolean): string => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(ur ? 'ur-PK' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** One salary slip: change the parts, see the net, pay it as an ordinary expense. */
const SlipEditor: React.FC<{ slip: SalarySlip; month: string; paid: boolean; onChanged: (text: string, ok: boolean) => void }> = ({ slip, month, paid, onChanged }) => {
  const { activeBusinessId, business, accounts, vouchers, employees, openVoucherModal, can } = useBook();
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
  const salaryAccount = accounts.find((a) => isActiveAccount(a) && a.category === 'Expense Accounts' && SALARY_ACCOUNT.test(a.name));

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

  const pay = () => {
    openVoucherModal('payment', {
      mode: 'expense',
      partyId: salaryAccount?.id,
      amount: slip.net,
      narration: `Salary ${month} - ${slip.employeeName}`,
      onSaved: (voucher) => {
        void saveSalarySlip(activeBusinessId, {
          employee,
          month,
          basic: slip.basic,
          additions: slip.additions,
          absentDays: slip.absentDays,
          otherDeductions: slip.otherDeductions,
          notes: slip.notes,
          paidVoucherId: voucher.id,
          paidDate: voucher.date,
        }).catch((err) => onChanged(getFriendlyErrorMessage(err, 'The payment was saved, but this slip could not be marked paid. Do not pay it again: check your expense payments, then reload.'), false));
      },
    });
  };

  const slipText = ur
    ? `${slip.employeeName}، ${monthLabel(month, true)} کی تنخواہ: ${formatCurrency(net, currency)}۔ — ${business?.businessName || ''}`
    : `${slip.employeeName}, salary for ${monthLabel(month, false)}: ${formatCurrency(net, currency)} (basic ${formatCurrency(input.basic, currency)}${input.additions ? ` + ${formatCurrency(input.additions, currency)}` : ''}${lost ? ` − absence ${formatCurrency(lost, currency)}` : ''}${input.otherDeductions ? ` − ${formatCurrency(input.otherDeductions, currency)}` : ''}). — ${business?.businessName || ''}`;

  const field = (label: string, value: string, set: (v: string) => void, decimals = true) => (
    <label className="block text-xs font-semibold text-slate-600">
      {label}
      <NumericInput
        allowDecimal={decimals}
        value={value}
        onValueChange={(raw) => set(raw)}
        disabled={paid}
        aria-label={label}
        className="mt-1 w-full border border-slate-300 rounded px-2 py-1.5 text-end font-mono-num font-normal text-slate-900 disabled:bg-slate-50"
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
        className="w-full border border-slate-300 rounded px-2 py-1.5 disabled:bg-slate-50"
      />
      <div className="bg-slate-50 rounded-md p-2.5 space-y-1 font-mono-num text-xs">
        <div className="flex justify-between"><span>{ur ? 'بنیادی + اضافی' : 'Basic + additions'}</span><span>{formatCurrency(input.basic + input.additions, currency)}</span></div>
        {lost > 0 && <div className="flex justify-between text-red-700"><span>{ur ? 'غیر حاضری کی کٹوتی' : 'Absence'}</span><span>− {formatCurrency(lost, currency)}</span></div>}
        {input.otherDeductions > 0 && <div className="flex justify-between text-red-700"><span>{ur ? 'دیگر کٹوتی' : 'Other deductions'}</span><span>− {formatCurrency(input.otherDeductions, currency)}</span></div>}
        <div className="flex justify-between font-bold text-slate-900 border-t border-slate-200 pt-1"><span>{ur ? 'خالص تنخواہ' : 'Net salary'}</span><span data-testid="slip-net">{formatCurrency(net, currency)}</span></div>
      </div>
      {paid && (
        <p className="text-xs text-emerald-700">
          {ur ? 'ادا کی گئی' : 'Paid on'} {formatDate(slip.paidDate)} · {paidVoucher?.voucherNumber}
        </p>
      )}
      {!paid && slip.paidVoucherId && (
        <p className="text-xs text-amber-700">{ur ? 'پچھلی ادائیگی منسوخ ہو گئی تھی، اس لیے پرچی دوبارہ غیر ادا ہے۔' : 'The earlier payment was cancelled, so this slip is unpaid again.'}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {!paid && (
          <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50">
            {ur ? 'تبدیلی محفوظ کریں' : 'Save changes'}
          </button>
        )}
        {!paid && can('manageExpenses') && (
          <button type="button" disabled={busy || dirty || slip.net <= 0} onClick={pay} className="px-3 py-1.5 rounded-md bg-[#087C46] text-white text-xs font-semibold cursor-pointer disabled:opacity-50">
            {ur ? 'تنخواہ ادا کریں' : 'Pay salary'}
          </button>
        )}
        <a
          href={messageUrl('whatsapp', employees.find((e) => e.id === slip.employeeId)?.phone, slipText)}
          target="_blank"
          rel="noreferrer"
          className="px-3 py-1.5 rounded-md bg-[#25D366] text-white text-xs font-semibold flex items-center gap-1"
        >
          <MessageCircle className="w-3.5 h-3.5" /> {ur ? 'واٹس ایپ پرچی' : 'WhatsApp slip'}
        </a>
        {!paid && can('deleteInvoices') && (
          <button
            type="button"
            onClick={() => void confirmAndDelete(() => deleteSalarySlip(activeBusinessId, slip.id), ur ? 'یہ پرچی حذف کریں؟' : 'Delete this salary slip?')}
            className="px-3 py-1.5 rounded-md border border-red-300 text-red-700 text-xs font-semibold cursor-pointer"
          >
            {ur ? 'حذف کریں' : 'Delete'}
          </button>
        )}
      </div>
      {!paid && dirty && <p className="text-xs text-slate-500">{ur ? 'ادا کرنے سے پہلے تبدیلی محفوظ کریں۔' : 'Save your changes before paying.'}</p>}
    </div>
  );
};

/** Staff list, monthly salary slips and paying them. Payments are normal expense vouchers, so the reports include them. */
export const PayrollPanel: React.FC = () => {
  const { activeBusinessId, business, accounts, vouchers, employees, salarySlips, can } = useBook();
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';
  const mayEdit = can('manageExpenses');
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

  const monthSlips = useMemo(() => salarySlips.filter((s) => s.month === month), [salarySlips, month]);
  const totals = useMemo(() => monthTotals(salarySlips, vouchers, month), [salarySlips, vouchers, month]);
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
    return <div className="bg-white border border-slate-200 rounded-md p-4 text-sm text-slate-600">{ur ? 'تنخواہوں کا صفحہ صرف اخراجات سنبھالنے والے دیکھ سکتے ہیں۔' : 'Only people who manage expenses can see payroll.'}</div>;
  }

  return (
    <div className="space-y-3 max-w-3xl">
      <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(previousMonth(month))} className="w-9 h-9 rounded-full border border-slate-200 flex items-center justify-center cursor-pointer"><ChevronLeft className="w-4 h-4 rtl:rotate-180" /></button>
          <span className="font-semibold text-slate-900" data-testid="payroll-month">{monthLabel(month, ur)}</span>
          <button type="button" aria-label="Next month" onClick={() => setMonth(nextMonth(month))} className="w-9 h-9 rounded-full border border-slate-200 flex items-center justify-center cursor-pointer"><ChevronRight className="w-4 h-4 rtl:rotate-180" /></button>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            [ur ? 'کل تنخواہ' : 'Total', totals.net, 'text-slate-900'],
            [ur ? 'ادا' : 'Paid', totals.paid, 'text-emerald-700'],
            [ur ? 'باقی' : 'Unpaid', totals.unpaid, totals.unpaid > 0 ? 'text-red-700' : 'text-slate-900'],
          ].map(([label, value, tone]) => (
            <div key={label as string} className="bg-slate-50 rounded-md py-2">
              <div className="text-xs text-slate-500">{label}</div>
              <div className={`font-mono-num font-bold ${tone}`}>{formatCurrency(value as number, currency)}</div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {missing.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void prepare()} className="px-3.5 py-2 rounded-md bg-[#087C46] text-white font-semibold cursor-pointer disabled:opacity-50">
              {ur ? `تنخواہیں تیار کریں (${missing.length})` : `Prepare salaries (${missing.length})`}
            </button>
          )}
          <button type="button" onClick={() => openStaff('new')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-300 font-semibold cursor-pointer">
            <Plus className="w-4 h-4" /> {ur ? 'عملہ شامل کریں' : 'Add staff'}
          </button>
          <button type="button" onClick={() => setShowStaff((s) => !s)} className="px-3.5 py-2 rounded-md border border-slate-300 font-semibold cursor-pointer">
            {ur ? 'عملے کی فہرست' : 'Staff list'} ({employees.length})
          </button>
        </div>
        {!hasSalaryAccount && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
            {ur ? 'تنخواہ کے لیے کوئی خرچ کھاتہ نہیں ملا۔ ادائیگی کرتے وقت آپ خود چن سکتے ہیں، یا ' : 'No salary expense account yet. You can pick one when paying, or '}
            <button type="button" disabled={busy} onClick={() => void createSalaryAccount()} className="underline font-semibold cursor-pointer">
              {ur ? '"Salaries & Wages" کھاتہ بنائیں' : 'create a "Salaries & Wages" account'}
            </button>
            .
          </p>
        )}
        <p className="text-xs text-slate-500">
          {ur
            ? 'تنخواہ ادا کرنے پر عام اخراجات کی ادائیگی بنتی ہے، اس لیے رپورٹس میں خود آ جاتی ہے۔ اگر پہلے ایڈوانس کو خرچ کے طور پر لکھ چکے ہیں تو اسے "دیگر کٹوتی" میں ڈالیں تاکہ خرچ دوبارہ نہ گنا جائے۔'
            : 'Paying a salary records a normal expense payment, so the reports include it. If you already booked an advance as an expense, put it under "Other deductions" so it is not counted twice.'}
        </p>
        {message && <p className={message.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'}>{message.text}</p>}
      </div>

      {showStaff && (
        <div className="bg-white border border-slate-200 rounded-md divide-y divide-slate-100" data-testid="staff-list">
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
                  className="text-xs text-red-700 border border-red-300 rounded px-2 py-1 cursor-pointer"
                >
                  {ur ? 'حذف' : 'Delete'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {monthSlips.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-md p-4 text-sm text-slate-600">
          {employees.length === 0
            ? ur ? 'پہلے عملہ شامل کریں، پھر ہر مہینے "تنخواہیں تیار کریں" دبائیں۔' : 'Add your staff first, then press "Prepare salaries" each month.'
            : ur ? 'اس مہینے کی کوئی پرچی نہیں۔' : 'No salary slips for this month.'}
        </div>
      )}

      {monthSlips.map((slip) => {
        const state = slipState(slip, vouchers);
        const open = openId === slip.id;
        return (
          <div key={slip.id} className="bg-white border border-slate-200 rounded-md overflow-hidden" data-testid="salary-slip">
            <button type="button" onClick={() => setOpenId(open ? null : slip.id)} className="w-full text-start px-3.5 py-3 flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-50">
              <span className="font-semibold text-slate-900 truncate">{slip.employeeName}</span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="font-mono-num text-sm">{formatCurrency(slip.net, currency)}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full ${state === 'paid' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                  {state === 'paid' ? (ur ? 'ادا' : 'Paid') : ur ? 'باقی' : 'Unpaid'}
                </span>
              </span>
            </button>
            {open && <SlipEditor key={slip.id + slip.net + (slip.paidVoucherId || '')} slip={slip} month={month} paid={state === 'paid'} onChanged={report} />}
          </div>
        );
      })}

      {staffForm && (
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
      )}
    </div>
  );
};

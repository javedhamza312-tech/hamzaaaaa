import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, FileDown, MessageCircle, Phone } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency, formatNumber } from '../lib/accountingEngine';
import { amountForAccount } from '../lib/expenseLines';
import { exportReportPDF } from '../lib/exportUtils';
import { messageUrl } from '../lib/messageTemplates';
import { requestMoreSection } from '../lib/moreSectionRequest';
import type { PaymentKind } from '../lib/payroll';
import { payrollVoucherIds, staffStatements, StaffStatement } from '../lib/staffStatement';
import { fromMinor, toMinor, todayISO, type Voucher } from '../types/accounting';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => Array.from(w)[0] || '')
    .join('')
    .toUpperCase();

/**
 * Shown on the salary account in place of the voucher list: each staff member with what they were given and what is
 * left; tapping a name opens that person's own statement. Entries that belong to no one are listed underneath, so
 * nothing posted to the account disappears.
 */
export const StaffSalaryDetail: React.FC<{
  /** The salary account being shown. */
  accountId: string;
  /** The account's vouchers, newest first. */
  vouchers: Voucher[];
  search: string;
  onOpenVoucher: (voucher: Voucher) => void;
}> = ({ accountId, vouchers: accountEntries, search, onOpenVoucher }) => {
  const { business, vouchers, employees, salarySlips, salaryPayments, pieceRecords, setActiveTab, openAccount } = useBook();
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';
  const formatDate = useFormatDate();
  const money = (value: number) => formatCurrency(value, currency);
  const [openId, setOpenId] = useState('');
  // Typing in the search box goes back to the list it searches.
  useEffect(() => {
    if (search) setOpenId('');
  }, [search]);

  const staff = useMemo(
    () => staffStatements({ employees, slips: salarySlips, payments: salaryPayments, vouchers, currentMonth: todayISO().slice(0, 7) }),
    [employees, salarySlips, salaryPayments, vouchers]
  );
  const byId = useMemo(() => new Map(vouchers.map((v) => [v.id, v])), [vouchers]);
  const voucherByNumber = useMemo(() => new Map(vouchers.map((v) => [v.voucherNumber, v])), [vouchers]);
  const linked = useMemo(() => payrollVoucherIds(salarySlips, salaryPayments, pieceRecords), [salarySlips, salaryPayments, pieceRecords]);
  const inAccount = useMemo(() => new Set(accountEntries.map((v) => v.id)), [accountEntries]);

  const counted = (v: Voucher | undefined): v is Voucher => Boolean(v) && v!.status !== 'cancelled' && v!.status !== 'draft' && !v!.isDraft;
  const piecePays = pieceRecords
    .filter((r) => r.kind === 'pay' && r.voucherId && inAccount.has(r.voucherId) && counted(byId.get(r.voucherId)))
    .sort((a, b) => b.date.localeCompare(a.date));
  const others = accountEntries.filter((v) => counted(v) && !linked.has(v.id));

  const monthName = (month: string) => {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(ur ? 'ur-PK' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  };
  const kindName = (kind: PaymentKind) =>
    kind === 'advance' ? (ur ? 'ایڈوانس' : 'Advance') : kind === 'final' ? (ur ? 'باقی تنخواہ' : 'Rest of salary') : ur ? 'ہفتہ وار' : 'Weekly';
  const standing = (balance: number) =>
    balance > 0 ? (ur ? 'باقی دینا ہے' : 'Left to give') : balance < 0 ? (ur ? 'ایڈوانس' : 'Advance') : ur ? 'حساب برابر' : 'Settled';
  const tone = (balance: number) => (balance > 0 ? 'text-red-600' : balance < 0 ? 'text-amber-700' : 'text-[#087C46]');

  const openPayroll = () => {
    requestMoreSection('payroll');
    openAccount(null);
    setActiveTab('more');
  };

  const pdf = (s: StaffStatement) =>
    exportReportPDF({
      title: `Salary Statement — ${s.name}`,
      subtitle: [s.jobTitle, s.phone ? `Tel: ${s.phone}` : '', `As of ${todayISO()}`].filter(Boolean).join(' | '),
      columns: ['Month', 'Date', 'Payment', 'Voucher #', 'Salary', 'Given', 'Balance'],
      rows: [...s.months].reverse().flatMap((m) => [
        [m.month, '-', 'Salary of the month', '-', formatNumber(m.net), '-', '-'],
        ...m.payments
          .filter((p) => p.live)
          .map((p) => [m.month, p.date, `${kindName(p.kind)}${p.note ? ` (${p.note})` : ''}`, p.voucherNumber, '-', formatNumber(p.amount), '-']),
        [m.month, '-', 'Month total', '-', formatNumber(m.net), formatNumber(m.given), formatNumber(m.balance)],
      ]),
      business,
      summaryLines: [
        ['Total Given', money(s.given)],
        [standing(s.balance), money(Math.abs(s.balance))],
      ],
    });

  const whatsApp = (s: StaffStatement) => {
    const latest = s.months[0];
    const month = latest ? `${monthName(latest.month)}: ${ur ? 'تنخواہ' : 'salary'} ${money(latest.net)}, ${ur ? 'دیے' : 'given'} ${money(latest.given)}. ` : '';
    return messageUrl(
      'whatsapp',
      s.phone,
      `${s.name} — ${month}${standing(s.balance)}: ${money(Math.abs(s.balance))}. — ${business?.businessName || ''}`
    );
  };

  const card = 'bg-white rounded-2xl border border-slate-200 shadow-sm';
  const person = staff.find((s) => s.employeeId === openId);

  if (person) {
    return (
      <div className="p-3 pb-6 space-y-3" data-testid="staff-statement">
        <button type="button" onClick={() => setOpenId('')} className="min-h-[40px] flex items-center gap-1 text-sm font-semibold text-[#087C46] cursor-pointer">
          <ChevronLeft className="w-5 h-5 rtl:rotate-180" /> {ur ? 'سارا عملہ' : 'All staff'}
        </button>

        <div className={`${card} p-3 space-y-3`}>
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 shrink-0 rounded-2xl bg-emerald-50 text-[#087C46] font-bold flex items-center justify-center">{initials(person.name)}</span>
            <div className="min-w-0 flex-1">
              <h3 dir="auto" className="font-bold text-slate-900 truncate">{person.name}</h3>
              <div className="text-xs text-slate-500 truncate">
                {[person.jobTitle, person.monthlySalary ? `${ur ? 'ماہانہ' : 'Monthly'} ${money(person.monthlySalary)}` : '', person.left ? (ur ? 'چھوڑ چکے' : 'Left') : ''].filter(Boolean).join(' · ')}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-slate-50 px-3 py-2">
              <div className="text-xs text-slate-500">{ur ? 'کل دیے' : 'Total given'}</div>
              <div className="font-bold tabular-nums text-slate-900 break-words">{money(person.given)}</div>
            </div>
            <div className="rounded-2xl bg-slate-50 px-3 py-2">
              <div className="text-xs text-slate-500">{standing(person.balance)}</div>
              <div className={`font-bold tabular-nums break-words ${tone(person.balance)}`}>{money(Math.abs(person.balance))}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {person.phone && (
              <>
                <a href={`tel:${person.phone.replace(/[^\d+]/g, '')}`} className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                  <Phone className="w-4 h-4" /> {ur ? 'کال' : 'Call'}
                </a>
                <a href={whatsApp(person)} target="_blank" rel="noreferrer" className="min-h-[40px] px-3 rounded-xl bg-[#25D366] text-white text-sm font-semibold flex items-center gap-1.5">
                  <MessageCircle className="w-4 h-4" /> WhatsApp
                </a>
              </>
            )}
            <button type="button" onClick={() => void pdf(person)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer">
              <FileDown className="w-4 h-4" /> PDF
            </button>
            <button type="button" onClick={openPayroll} className="min-h-[40px] px-3 rounded-xl bg-[#087C46] text-white text-sm font-semibold cursor-pointer">
              {ur ? 'ادائیگی / تبدیلی' : 'Pay or edit'}
            </button>
          </div>
        </div>

        {person.months.map((m) => (
          <section key={m.month} className={`${card} overflow-hidden`}>
            <div className="px-3 py-2 bg-slate-50 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">{monthName(m.month)}</h4>
              <div className="flex flex-wrap gap-x-4 text-xs text-slate-600 tabular-nums">
                <span>{ur ? 'تنخواہ' : 'Salary'} <b>{money(m.net)}</b></span>
                <span>{ur ? 'دیے' : 'Given'} <b className="text-[#087C46]">{money(m.given)}</b></span>
                <span>{standing(m.balance)} <b className={tone(m.balance)}>{money(Math.abs(m.balance))}</b></span>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {m.payments.length === 0 && <p className="px-3 py-3 text-xs text-slate-500">{ur ? 'کوئی ادائیگی نہیں۔' : 'No payments.'}</p>}
              {m.payments.map((p) => {
                const voucher = voucherByNumber.get(p.voucherNumber);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!voucher}
                    onClick={() => voucher && onOpenVoucher(voucher)}
                    className={`w-full min-h-[48px] px-3 py-2 flex items-center justify-between gap-2 text-start hover:bg-slate-50 cursor-pointer ${p.live ? '' : 'text-slate-400 line-through'}`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{kindName(p.kind)}{p.note ? ` · ${p.note}` : ''}</span>
                      <span className="block text-xs text-slate-500">{formatDate(p.date)}{p.voucherNumber ? ` · ${p.voucherNumber}` : ''}</span>
                    </span>
                    <span className="shrink-0 flex items-center gap-2 text-sm font-bold tabular-nums">
                      {money(p.amount)}
                      {voucher && <Eye className="w-4 h-4 text-slate-400" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    );
  }

  const q = search.trim().toLowerCase();
  const shown = staff.filter((s) => !q || `${s.name} ${s.jobTitle} ${s.phone}`.toLowerCase().includes(q));
  const total = (pick: (s: StaffStatement) => number) => fromMinor(staff.reduce((sum, s) => sum + toMinor(pick(s)), 0));
  const row = (key: string, title: string, sub: string, amount: number, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} className="w-full min-h-[52px] px-3 py-2 flex items-center justify-between gap-2 text-start hover:bg-slate-50 cursor-pointer">
      <span className="min-w-0">
        <span dir="auto" className="block text-sm font-semibold text-slate-900 truncate">{title}</span>
        <span className="block text-xs text-slate-500 truncate">{sub}</span>
      </span>
      <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">{money(amount)}</span>
    </button>
  );

  return (
    <div className="p-3 pb-6 space-y-3" data-testid="staff-detail">
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            [ur ? 'عملے کو دیے' : 'Given to staff', total((s) => s.given), 'text-[#087C46]'],
            [ur ? 'باقی دینا ہے' : 'Left to give', total((s) => Math.max(0, s.balance)), 'text-red-600'],
            [ur ? 'ایڈوانس' : 'Advances', total((s) => Math.max(0, -s.balance)), 'text-amber-700'],
          ] as const
        ).map(([label, value, color]) => (
          <div key={label} className={`${card} px-2.5 py-2 min-w-0`}>
            <div className="text-[11px] text-slate-500 leading-tight">{label}</div>
            <div className={`text-[13px] sm:text-base font-bold tabular-nums break-words leading-tight ${color}`}>{money(value)}</div>
          </div>
        ))}
      </div>

      {staff.length === 0 && (
        <div className={`${card} p-4 text-sm text-slate-600 space-y-2`}>
          <p>{ur ? 'ابھی کوئی عملہ شامل نہیں۔' : 'No staff added yet.'}</p>
          <button type="button" onClick={openPayroll} className="min-h-[40px] px-4 rounded-xl bg-[#087C46] text-white text-sm font-semibold cursor-pointer">
            {ur ? 'تنخواہ کا صفحہ کھولیں' : 'Open Staff Payroll'}
          </button>
        </div>
      )}
      {staff.length > 0 && shown.length === 0 && <p className="py-6 text-center text-sm text-slate-500">{ur ? 'کوئی نہیں ملا۔' : 'Nothing matches your search'}</p>}

      <div className="space-y-2">
        {shown.map((s) => {
          const latest = s.months[0];
          return (
            <button
              key={s.employeeId}
              type="button"
              data-staff={s.name}
              onClick={() => setOpenId(s.employeeId)}
              className={`${card} w-full min-h-[68px] px-3 py-2.5 flex items-center gap-3 text-start hover:border-[#087C46] cursor-pointer`}
            >
              <span className="w-11 h-11 shrink-0 rounded-2xl bg-emerald-50 text-[#087C46] font-bold flex items-center justify-center">{initials(s.name)}</span>
              <span className="flex-1 min-w-0">
                <span dir="auto" className="block text-sm font-bold text-slate-900 truncate">{s.name}</span>
                <span className="block text-xs text-slate-500">
                  {latest ? `${monthName(latest.month)}: ${money(latest.net)}` : s.jobTitle || (ur ? 'ابھی کوئی تنخواہ نہیں' : 'No salary yet')}
                </span>
                <span className="block text-xs text-slate-600">
                  {ur ? 'کل دیے' : 'Given'} <b className="tabular-nums">{money(s.given)}</b>
                </span>
              </span>
              <span className="shrink-0 text-end">
                <span className={`block text-sm font-bold tabular-nums ${tone(s.balance)}`}>{money(Math.abs(s.balance))}</span>
                <span className="block text-[11px] text-slate-500">{standing(s.balance)}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 rtl:rotate-180" />
            </button>
          );
        })}
      </div>

      {!q && piecePays.length > 0 && (
        <section className={`${card} overflow-hidden`}>
          <h4 className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
            {ur ? 'پیس ورک کی ادائیگیاں' : 'Piece work payments'}
          </h4>
          <div className="divide-y divide-slate-100">
            {piecePays.map((r) => {
              const voucher = byId.get(r.voucherId!)!;
              return row(r.id, `${ur ? 'ہفتہ' : 'Week of'} ${formatDate(r.weekStart)}`, `${formatDate(r.date)} · ${voucher.voucherNumber}${r.note ? ` · ${r.note}` : ''}`, r.amount || 0, () => onOpenVoucher(voucher));
            })}
          </div>
        </section>
      )}

      {!q && others.length > 0 && (
        <section className={`${card} overflow-hidden`}>
          <h4 className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
            {ur ? 'دیگر اندراج (کسی فرد سے جڑے نہیں)' : 'Other entries (not linked to a person)'}
          </h4>
          <div className="divide-y divide-slate-100">
            {others.map((v) => row(v.id, v.narration || v.voucherNumber, `${formatDate(v.date)} · ${v.voucherNumber}`, amountForAccount(v, accountId), () => onOpenVoucher(v)))}
          </div>
        </section>
      )}
    </div>
  );
};

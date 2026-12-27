import React, { useEffect, useMemo, useState } from 'react';
import { MessageCircle, Plus } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { confirmAndDelete } from '../lib/confirmDelete';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import {
  buildSchedule,
  computeProgress,
  InstallmentFrequency,
  InstallmentLine,
  InstallmentPlan,
  InstallmentState,
  MAX_INSTALLMENTS,
  planReceipts,
  validatePlan,
} from '../lib/installments';
import { messageUrl } from '../lib/messageTemplates';
import { deleteInstallmentPlan, saveInstallmentPlan } from '../services/firestoreService';
import { toMinor, todayISO } from '../types/accounting';
import { DateField } from './DateField';
import { ENTRY_INPUT, EntryRow, EntryScreen, EntrySection } from './EntryScreen';
import { BackCloses } from '../lib/useBackToClose';
import { NumericInput } from './NumericInput';
import { TabHeader } from './TabHeader';
import { SearchSelect } from './SearchSelect';

const STATE_STYLE: Record<InstallmentState, string> = {
  paid: 'bg-emerald-100 text-emerald-800',
  partial: 'bg-amber-100 text-amber-800',
  overdue: 'bg-red-100 text-red-700',
  due: 'bg-amber-100 text-amber-800',
  upcoming: 'bg-slate-100 text-slate-600',
};

/** Customer instalments (qist): split a customer's balance into dated parts and watch the receipts pay them off. */
export const InstallmentsPanel: React.FC<{ title: string; onBack: () => void }> = ({ title: heading, onBack }) => {
  const { activeBusinessId, business, accounts, vouchers, installmentPlans, can, openVoucherModal } = useBook();
  const formatDate = useFormatDate();
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';
  const mayEdit = can('createInvoices');
  const today = todayISO();
  const customers = useMemo(() => accounts.filter((a) => isActiveAccount(a) && a.category === 'Customers'), [accounts]);

  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // New plan form
  const [partyId, setPartyId] = useState('');
  const [title, setTitle] = useState('');
  const [total, setTotal] = useState('');
  const [count, setCount] = useState('6');
  const [frequency, setFrequency] = useState<InstallmentFrequency>('monthly');
  const [firstDue, setFirstDue] = useState(today);
  const [countFrom, setCountFrom] = useState(today);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InstallmentLine[]>([]);
  const [formError, setFormError] = useState('');

  const totalNum = Number(total) || 0;
  // The schedule follows the inputs; edits made to single lines last until one of the inputs changes again.
  useEffect(() => {
    setLines(buildSchedule({ total: totalNum, count: Number(count) || 0, firstDueDate: firstDue, frequency }));
  }, [totalNum, count, firstDue, frequency]);
  const linesSum = lines.reduce((s, l) => s + toMinor(l.amount), 0);
  const difference = toMinor(totalNum) - linesSum;

  const openForm = () => {
    setPartyId('');
    setTitle('');
    setTotal('');
    setCount('6');
    setFrequency('monthly');
    setFirstDue(today);
    setCountFrom(today);
    setNotes('');
    setFormError('');
    setCreating(true);
  };

  const create = async () => {
    const party = customers.find((c) => c.id === partyId);
    const problems = validatePlan({ partyAccountId: partyId, totalAmount: totalNum, installments: lines });
    if (!party || problems.length) {
      setFormError(problems[0] || 'Choose the customer.');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      await saveInstallmentPlan(activeBusinessId, { partyAccount: party, title, totalAmount: totalNum, startDate: countFrom, installments: lines, notes });
      setCreating(false);
      setMessage({ kind: 'ok', text: ur ? 'قسطوں کا منصوبہ محفوظ ہو گیا۔' : 'Instalment plan saved.' });
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err, 'Could not save the plan. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (plan: InstallmentPlan, status: InstallmentPlan['status']) => {
    const party = accounts.find((a) => a.id === plan.partyAccountId);
    if (!party) return;
    setBusy(true);
    setMessage(null);
    try {
      await saveInstallmentPlan(activeBusinessId, {
        id: plan.id,
        partyAccount: party,
        title: plan.title,
        totalAmount: plan.totalAmount,
        startDate: plan.startDate,
        installments: plan.installments,
        notes: plan.notes,
        status,
      });
    } catch (err) {
      setMessage({ kind: 'err', text: getFriendlyErrorMessage(err, 'Could not update the plan. Please try again.') });
    } finally {
      setBusy(false);
    }
  };

  const rows = useMemo(
    () =>
      installmentPlans
        .map((plan) => ({
          plan,
          progress: computeProgress(plan, planReceipts(plan, vouchers, installmentPlans).map((v) => v.grandTotal), today),
        }))
        .sort(
          (a, b) =>
            Number(a.plan.status === 'closed') - Number(b.plan.status === 'closed') ||
            b.progress.overdueCount - a.progress.overdueCount ||
            (a.progress.nextDue?.dueDate || '9').localeCompare(b.progress.nextDue?.dueDate || '9')
        ),
    [installmentPlans, vouchers, today]
  );

  const active = rows.filter((r) => r.plan.status === 'active' && !r.progress.complete);
  const toCollect = active.reduce((s, r) => s + r.progress.remainingTotal, 0);
  const overdueTotal = active.reduce((s, r) => s + r.progress.overdueAmount, 0);
  const stats = (
    <div className="grid grid-cols-3 gap-2" data-testid="installment-totals">
      {[
        [ur ? 'وصول کرنا ہے' : 'To Collect', formatCurrency(toCollect, currency)],
        [ur ? 'تاخیر سے' : 'Overdue', formatCurrency(overdueTotal, currency)],
        [ur ? 'چالو منصوبے' : 'Active Plans', String(active.length)],
      ].map(([label, value]) => (
        <div key={label} className="min-w-0 rounded-2xl bg-white/10 px-2.5 py-2.5">
          <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{label}</span>
          <span className="block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight">{value}</span>
        </div>
      ))}
    </div>
  );

  const reminder = (plan: InstallmentPlan, overdue: number, amount: number) => {
    const phone = accounts.find((a) => a.id === plan.partyAccountId)?.whatsappNumber || accounts.find((a) => a.id === plan.partyAccountId)?.phone;
    const text = ur
      ? `السلام علیکم ${plan.partyName}، آپ کی قسط کے ${formatCurrency(amount, currency)} واجب الادا ہیں۔ براہ کرم ادا کر دیں۔ شکریہ۔ — ${business?.businessName || ''}`
      : `Assalam o Alaikum ${plan.partyName}, ${formatCurrency(amount, currency)} of your instalments ${overdue > 1 ? `(${overdue} instalments) are` : 'is'} due. Please pay at your earliest. Thank you. — ${business?.businessName || ''}`;
    return messageUrl('whatsapp', phone, text);
  };

  return (
    <div className="space-y-3 max-w-3xl">
      <TabHeader title={heading} onBack={onBack} hero={stats} />

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3.5 text-sm text-slate-600 space-y-3">
        <p>
          {ur
            ? 'کسی گاہک کا بقایا قسطوں میں بانٹیں۔ جب گاہک سے رسید (Receipt) بنائی جاتی ہے تو رقم خود بخود سب سے پرانی قسط میں لگ جاتی ہے۔'
            : 'Split a customer\'s balance into dated instalments. When you record a receipt from the customer, the money is counted against the oldest unpaid instalment automatically.'}
        </p>
        {mayEdit && (
          <button
            type="button"
            onClick={openForm}
            className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-[#087C46] hover:bg-[#066237] text-white font-bold cursor-pointer"
          >
            <Plus className="w-4 h-4" /> {ur ? 'نئی قسطیں' : 'New instalment plan'}
          </button>
        )}
        {message && <p className={message.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'}>{message.text}</p>}
      </div>

      {rows.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 text-center text-sm text-slate-600">
          {ur ? 'ابھی کوئی قسطوں کا منصوبہ نہیں ہے۔' : 'No instalment plans yet.'}
        </div>
      )}

      {rows.map(({ plan, progress }) => {
        const open = openId === plan.id;
        const pct = plan.totalAmount > 0 ? Math.min(100, Math.round((progress.paidTotal / plan.totalAmount) * 100)) : 0;
        return (
          <div key={plan.id} className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden" data-testid="installment-plan">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpenId(open ? null : plan.id)}
              className="w-full text-start px-3.5 py-3 cursor-pointer hover:bg-slate-50 space-y-2"
            >
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 shrink-0 rounded-xl bg-emerald-100 text-[#087C46] font-bold flex items-center justify-center uppercase">
                  {plan.partyName.slice(0, 1)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-slate-900 truncate">
                    {plan.partyName}
                    {plan.title ? ` · ${plan.title}` : ''}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {ur ? 'باقی' : 'Left'} <strong className="font-mono-num text-slate-900">{formatCurrency(progress.remainingTotal, currency)}</strong>
                  </span>
                </span>
                {plan.status === 'closed' || progress.complete ? (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 shrink-0">
                    {progress.complete ? (ur ? 'مکمل' : 'Paid off') : ur ? 'بند' : 'Closed'}
                  </span>
                ) : progress.overdueCount > 0 ? (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-red-100 text-red-700 shrink-0">
                    {progress.overdueCount} {ur ? 'قسطیں تاخیر سے' : 'overdue'}
                  </span>
                ) : null}
              </div>
              <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div className={`h-full rounded-full ${progress.overdueCount > 0 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
              </div>
              <p className="text-xs text-slate-600">
                {ur ? 'ادا' : 'Paid'} {formatCurrency(progress.paidTotal, currency)} / {formatCurrency(plan.totalAmount, currency)}
                {progress.nextDue && plan.status === 'active' && (
                  <>
                    {' · '}
                    {ur ? 'اگلی قسط' : 'Next'} {formatDate(progress.nextDue.dueDate)}
                  </>
                )}
              </p>
            </button>

            {open && (
              <div className="border-t border-slate-100 px-3.5 py-3 space-y-3 text-sm">
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3">
                  {progress.lines.map((l, i) => (
                    <li key={l.dueDate + i} className="py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-700">
                        {i + 1}. {formatDate(l.dueDate)}
                      </span>
                      <span className="flex flex-wrap items-center justify-end gap-2">
                        <span className="font-mono-num">
                          {l.state === 'paid' ? formatCurrency(l.amount, currency) : `${formatCurrency(l.remaining, currency)}${l.paid > 0 ? ` / ${formatCurrency(l.amount, currency)}` : ''}`}
                        </span>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${STATE_STYLE[l.state]}`}>
                          {l.state === 'paid' ? (ur ? 'ادا' : 'Paid') : l.state === 'partial' ? (ur ? 'جزوی' : 'Part paid') : l.state === 'overdue' ? (ur ? 'تاخیر' : 'Overdue') : l.state === 'due' ? (ur ? 'آج' : 'Due today') : ur ? 'آنے والی' : 'Upcoming'}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                {progress.extra > 0 && (
                  <p className="text-xs text-slate-600">
                    {ur ? 'قسطوں سے زیادہ وصولی' : 'Received beyond the plan'}: {formatCurrency(progress.extra, currency)}
                  </p>
                )}
                <p className="text-xs text-slate-500">
                  {ur ? 'گنتی میں شامل رسیدیں' : 'Receipts counted'}: {ur ? 'اس گاہک سے' : 'from this customer on or after'} {formatDate(plan.startDate)}.
                </p>
                {plan.notes && <p className="text-xs text-slate-600">{plan.notes}</p>}
                <div className="flex flex-wrap gap-2">
                  {mayEdit && plan.status === 'active' && !progress.complete && (
                    <button
                      type="button"
                      onClick={() => openVoucherModal('receipt', { mode: 'customer_receipt', partyId: plan.partyAccountId })}
                      className="min-h-[40px] px-4 rounded-xl bg-[#087C46] text-white text-xs font-bold cursor-pointer"
                    >
                      {ur ? 'رقم وصول کریں' : 'Receive payment'}
                    </button>
                  )}
                  {progress.overdueCount > 0 && plan.status === 'active' && (
                    <a
                      href={reminder(plan, progress.overdueCount, progress.overdueAmount)}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-[40px] px-4 rounded-xl bg-[#25D366] text-white text-xs font-bold flex items-center gap-1"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> {ur ? 'واٹس ایپ یاد دہانی' : 'WhatsApp reminder'}
                    </a>
                  )}
                  {mayEdit && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void setStatus(plan, plan.status === 'active' ? 'closed' : 'active')}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {plan.status === 'active' ? (ur ? 'منصوبہ بند کریں' : 'Close plan') : ur ? 'دوبارہ کھولیں' : 'Reopen'}
                    </button>
                  )}
                  {can('deleteInvoices') && (
                    <button
                      type="button"
                      onClick={() => void confirmAndDelete(() => deleteInstallmentPlan(activeBusinessId, plan.id), ur ? 'یہ منصوبہ حذف کریں؟ حساب کتاب پر کوئی اثر نہیں پڑے گا۔' : 'Delete this plan? Your books are not affected.')}
                      className="min-h-[40px] px-4 rounded-xl border border-red-300 text-red-700 text-xs font-semibold cursor-pointer"
                    >
                      {ur ? 'حذف کریں' : 'Delete'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {creating && (
        <>
        <BackCloses close={() => setCreating(false)} />
        <EntryScreen
          title={ur ? 'نئی قسطیں' : 'New Instalment Plan'}
          onClose={() => setCreating(false)}
          onSave={() => void create()}
          saving={busy}
          error={formError || null}
        >
          <EntrySection first>
            <EntryRow label="Customer">
              <SearchSelect value={partyId} onChange={(e) => setPartyId(e.target.value)} aria-label="Customer" className={ENTRY_INPUT}>
                <option value="">-- Select Customer --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SearchSelect>
            </EntryRow>
            <EntryRow label="Title (Opt.)">
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Fridge" aria-label="Title" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Total Amount">
              <NumericInput value={total} onValueChange={(raw) => setTotal(raw)} placeholder="0" aria-label="Total Amount" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
          </EntrySection>
          <EntrySection>
            <EntryRow label="No. of Instalments">
              <NumericInput
                allowDecimal={false}
                value={count}
                onValueChange={(raw) => setCount(raw)}
                placeholder="6"
                aria-label="No. of Instalments"
                className={`${ENTRY_INPUT} font-mono-num`}
              />
            </EntryRow>
            <EntryRow label="Every">
              <select value={frequency} onChange={(e) => setFrequency(e.target.value as InstallmentFrequency)} aria-label="Every" className={ENTRY_INPUT}>
                <option value="monthly">Month</option>
                <option value="weekly">Week</option>
              </select>
            </EntryRow>
            <EntryRow label="First Due Date">
              <DateField value={firstDue} onChange={setFirstDue} aria-label="First Due Date" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Count Receipts From">
              <DateField value={countFrom} onChange={setCountFrom} aria-label="Count Receipts From" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Notes (Opt.)">
              <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" className={ENTRY_INPUT} />
            </EntryRow>
          </EntrySection>
          <EntrySection>
            {lines.length === 0 ? (
              <p className="text-sm text-slate-500">
                {ur ? 'کل رقم اور قسطوں کی تعداد (1 سے' : 'Enter the total and the number of instalments (1 to'} {MAX_INSTALLMENTS}
                {ur ? ') لکھیں۔' : ').'}
              </p>
            ) : (
              <>
                {lines.map((l, i) => (
                  <div key={i} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-slate-600 w-6">{i + 1}.</span>
                    <DateField
                      value={l.dueDate}
                      onChange={(iso) => setLines((cur) => cur.map((x, j) => (j === i ? { ...x, dueDate: iso } : x)))}
                      aria-label={`Instalment ${i + 1} date`}
                      className="border-b border-slate-200 py-1 flex-1"
                    />
                    <NumericInput
                      value={l.amount}
                      onValueChange={(_raw, num) => setLines((cur) => cur.map((x, j) => (j === i ? { ...x, amount: num } : x)))}
                      aria-label={`Instalment ${i + 1} amount`}
                      className="w-28 text-end font-mono-num border-b border-slate-200 py-1 bg-transparent outline-none"
                    />
                  </div>
                ))}
                <p className={`text-xs ${difference === 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                  {difference === 0
                    ? ur ? 'قسطوں کا مجموعہ کل رقم کے برابر ہے۔' : 'The instalments add up to the total.'
                    : `${ur ? 'فرق' : 'Difference'}: ${formatCurrency(difference / 100, currency)}`}
                </p>
              </>
            )}
          </EntrySection>
        </EntryScreen>
        </>
      )}
    </div>
  );
};

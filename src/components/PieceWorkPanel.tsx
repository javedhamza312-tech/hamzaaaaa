import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageCircle, Pencil, Trash2 } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { confirmAndDelete } from '../lib/confirmDelete';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { messageUrl } from '../lib/messageTemplates';
import { addDays, entryAmount, pieceWeek, PieceRecord, weekDates, weekStartOf, weekSummaries } from '../lib/pieceWork';
import {
  addPieceEntry,
  cancelVoucherWithReversal,
  deletePieceRecord,
  recordPiecePayment,
  updatePieceEntry,
} from '../services/firestoreService';
import { todayISO } from '../types/accounting';
import { NumericInput } from './NumericInput';
import { TabHeader } from './TabHeader';

const WAGE_ACCOUNT = /salar|wage|labou?r|piece|worker/i;
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const START_KEY = 'hisabpro.pieceWeekStart';

const fmtPieces = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Daily piece entries, a rate per piece for the week and the payments for it. Total = pieces x rate. */
export const PieceWorkPanel: React.FC<{ title: string; onBack: () => void }> = ({ title, onBack }) => {
  // Cancelled expenses too: a payment line must tell an edited expense from a cancelled one.
  const { activeBusinessId, business, accounts, allVouchers: vouchers, pieceRecords, can, openVoucherModal } = useBook();
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';
  const formatDate = useFormatDate();
  const mayEdit = can('manageExpenses');

  // The week's first day is chosen once. After that it is fixed by the records (changing it would split old weeks).
  const lockedStart = useMemo(() => {
    if (!pieceRecords.length) return null;
    const newest = pieceRecords.reduce((a, b) => (a.weekStart >= b.weekStart ? a : b));
    return new Date(`${newest.weekStart}T00:00:00Z`).getUTCDay();
  }, [pieceRecords]);
  const [chosenStart, setChosenStart] = useState<number>(() => {
    const saved = Number(localStorage.getItem(START_KEY));
    return Number.isInteger(saved) && saved >= 0 && saved <= 6 && localStorage.getItem(START_KEY) !== null ? saved : 1;
  });

  const [weekStart, setWeekStart] = useState<string>(() => weekStartOf(todayISO(), lockedStart ?? chosenStart));
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const addBox = useRef<HTMLDivElement>(null);
  const [newDate, setNewDate] = useState(todayISO());
  const [newPieces, setNewPieces] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newRate, setNewRate] = useState('');
  const [editRate, setEditRate] = useState('');
  const [editing, setEditing] = useState<PieceRecord | null>(null);
  const [editPieces, setEditPieces] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editDate, setEditDate] = useState('');
  const [giving, setGiving] = useState(false);
  const [giveAmount, setGiveAmount] = useState('');
  const [giveNote, setGiveNote] = useState('');

  // Once data exists the week's first day is fixed by it. Records load a moment after the screen opens, so line the shown week up with them.
  useEffect(() => {
    if (lockedStart === null) return;
    setWeekStart((current) => (new Date(`${current}T00:00:00Z`).getUTCDay() === lockedStart ? current : weekStartOf(current, lockedStart)));
  }, [lockedStart]);

  const voucherMap = useMemo(() => new Map(vouchers.map((v) => [v.id, v])), [vouchers]);
  const week = useMemo(() => pieceWeek({ weekStart, records: pieceRecords, vouchers, voucherMap }), [weekStart, pieceRecords, vouchers, voucherMap]);
  const summaries = useMemo(() => weekSummaries(pieceRecords, vouchers), [pieceRecords, vouchers]);
  const owedWeeks = summaries.weeks.filter((w) => w.balance > 0 && w.weekStart !== weekStart);
  const wageAccount = accounts.find((a) => isActiveAccount(a) && a.category === 'Expense Accounts' && WAGE_ACCOUNT.test(a.name));
  // The rate of the last entry is suggested for the next one (the user can change it any time).
  const lastRate = useMemo(() => {
    let best: PieceRecord | undefined;
    for (const r of pieceRecords) if (r.kind === 'day' && r.rate && (!best || r.date > best.date || (r.date === best.date && r.id > best.id))) best = r;
    return best?.rate ? String(best.rate) : '';
  }, [pieceRecords]);
  const rateField = newRate !== '' ? newRate : lastRate;
  const dates = weekDates(weekStart);
  const dayName = (iso: string) => {
    const label = new Date(`${iso}T00:00:00Z`).toLocaleDateString(ur ? 'ur-PK' : 'en-GB', { weekday: 'long', timeZone: 'UTC' });
    return label;
  };
  const report = (text: string, ok: boolean) => setMessage({ kind: ok ? 'ok' : 'err', text });

  const goToWeek = (start: string) => {
    setWeekStart(start);
    setEditing(null);
    setGiving(false);
  };

  if (!mayEdit) {
    return (
      <div className="space-y-3 max-w-3xl">
        <TabHeader title={title} onBack={onBack} hero={null} />
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 text-sm text-slate-600">{ur ? 'پیس ورک صرف اخراجات سنبھالنے والے دیکھ سکتے ہیں۔' : 'Only people who manage expenses can see piece work.'}</div>
      </div>
    );
  }

  const today = todayISO();
  const entryDate = dates.includes(newDate) ? newDate : dates.includes(today) ? today : weekStart;

  const addEntry = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await addPieceEntry(activeBusinessId, { date: entryDate, weekStart, pieces: Number(newPieces) || 0, rate: Number(rateField) || 0, note: newNote });
      setNewRate(rateField);
      setNewPieces('');
      setNewNote('');
      addBox.current?.querySelector<HTMLInputElement>('input[aria-label="Pieces"]')?.focus();
    } catch (err) {
      report(getFriendlyErrorMessage(err, 'Could not save the pieces.'), false);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await updatePieceEntry(activeBusinessId, editing.id, { pieces: Number(editPieces) || 0, rate: Number(editRate) || 0, note: editNote, date: editDate, weekStart });
      setEditing(null);
    } catch (err) {
      report(getFriendlyErrorMessage(err, 'Could not save the change.'), false);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const startGiving = () => {
    setGiving(true);
    setGiveNote('');
    setGiveAmount(week.balance > 0 ? String(week.balance) : '');
  };

  const continueGiving = () => {
    const amount = Number(giveAmount) || 0;
    if (!(amount > 0)) { report(ur ? 'رقم صفر سے زیادہ لکھیں۔' : 'Enter an amount above zero.', false); return; }
    const note = giveNote;
    const weekLabel = `${formatDate(week.weekStart)} - ${formatDate(week.weekEnd)}`;
    setGiving(false);
    openVoucherModal('payment', {
      mode: 'expense',
      partyId: wageAccount?.id,
      amount,
      narration: `Piece work ${weekLabel}${note ? ` (${note})` : ''}`,
      onSaved: (voucher) => {
        void recordPiecePayment(activeBusinessId, { weekStart, date: voucher.date, amount: voucher.grandTotal, note, voucherId: voucher.id })
          .catch((err) => report(getFriendlyErrorMessage(err, 'The payment was saved as an expense, but it could not be added here. Do not pay it again: reload and check.'), false));
      },
    });
  };

  /** Edit a payment: the normal payment form opens with its details; saving replaces the old expense and moves this line to the corrected one. */
  const editPayment = (id: string) => {
    const old = pieceRecords.find((r) => r.id === id);
    const voucher = old?.voucherId ? voucherMap.get(old.voucherId) : undefined;
    if (!old || !voucher) { report(ur ? 'یہ ادائیگی نہیں مل سکی۔' : 'Could not find this payment to edit.', false); return; }
    openVoucherModal('payment', {
      duplicateFrom: voucher,
      keepDate: true,
      replaces: voucher,
      onSaved: (saved) => {
        void recordPiecePayment(activeBusinessId, { weekStart: old.weekStart, date: saved.date, amount: saved.grandTotal, note: old.note, voucherId: saved.id })
          .then(() => deletePieceRecord(activeBusinessId, old.id))
          .catch((err) => report(getFriendlyErrorMessage(err, 'The expense was corrected, but this week could not be updated. Reload and check before paying again.'), false));
      },
    });
  };

  /** Delete a payment: its expense is cancelled with a reversal, so the books stay clear, and the line goes. */
  const deletePayment = (id: string) => {
    const old = pieceRecords.find((r) => r.id === id);
    if (!old) return;
    const voucher = old.voucherId ? voucherMap.get(old.voucherId) : undefined;
    void confirmAndDelete(async () => {
      if (voucher) await cancelVoucherWithReversal(activeBusinessId, voucher, 'Piece work payment deleted');
      await deletePieceRecord(activeBusinessId, old.id);
    }, ur ? `${formatCurrency(old.amount || 0, currency)} کی یہ ادائیگی حذف کریں؟ اس کا خرچ بھی منسوخ ہو جائے گا۔` : `Delete this payment of ${formatCurrency(old.amount || 0, currency)}? Its expense will be cancelled too.`);
  };

  const left = week.balance;
  const shareText = [
    `${business?.businessName || ''} - ${ur ? 'پیس ورک' : 'Piece work'} ${formatDate(week.weekStart)} - ${formatDate(week.weekEnd)}`,
    ...week.days.filter((d) => d.entries.length).map((d) => `${formatDate(d.date)}: ${d.entries.map((e) => `${fmtPieces(e.pieces || 0)} x ${e.rate || 0}`).join(' + ')} = ${formatCurrency(d.amount, currency)}`),
    `${ur ? 'کل پیس' : 'Total pieces'}: ${fmtPieces(week.pieces)}`,
    `${ur ? 'کل رقم' : 'Total amount'}: ${formatCurrency(week.total, currency)}`,
    `${ur ? 'دیے' : 'Paid'}: ${formatCurrency(week.paid, currency)}`,
    `${left < 0 ? (ur ? 'زیادہ دیے' : 'Overpaid') : ur ? 'باقی' : 'Left'}: ${formatCurrency(Math.abs(left), currency)}`,
  ].join('\n');

  // The week and what it came to sit in the green header, like the other pages.
  const summary = (
    <>
      <div className="flex items-center justify-between gap-2 rounded-2xl bg-white/10 p-1">
        <button type="button" aria-label="Previous week" onClick={() => goToWeek(addDays(weekStart, -7))} className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"><ChevronLeft className="w-5 h-5 rtl:rotate-180" /></button>
        <span className="font-bold text-center" data-testid="piece-week">{formatDate(week.weekStart)} – {formatDate(week.weekEnd)}</span>
        <button type="button" aria-label="Next week" onClick={() => goToWeek(addDays(weekStart, 7))} className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"><ChevronRight className="w-5 h-5 rtl:rotate-180" /></button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="min-w-0 rounded-2xl bg-white/10 px-2.5 py-2.5">
          <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{ur ? 'کل پیس' : 'Total pieces'}</span>
          <span className="block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight" data-testid="piece-pieces">{fmtPieces(week.pieces)}</span>
        </div>
        <div className="min-w-0 rounded-2xl bg-white/10 px-2.5 py-2.5">
          <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{ur ? 'کل رقم' : 'Total amount'}</span>
          <span className="block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight" data-testid="piece-total">{formatCurrency(week.total, currency)}</span>
        </div>
        <div className="min-w-0 rounded-2xl bg-white/10 px-2.5 py-2.5">
          <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{left < 0 ? (ur ? 'زیادہ دیے' : 'Overpaid') : ur ? 'باقی' : 'Left'}</span>
          <span className={`block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight ${left !== 0 ? 'text-amber-200' : ''}`} data-testid="piece-left">{formatCurrency(Math.abs(left), currency)}</span>
        </div>
      </div>
      <p className="text-xs text-emerald-100">
        {ur ? 'دیے گئے: ' : 'Paid: '}<span className="font-mono-num font-bold text-white" data-testid="piece-paid">{formatCurrency(week.paid, currency)}</span>
      </p>
    </>
  );

  return (
    <div className="space-y-3 max-w-3xl">
      <TabHeader title={title} onBack={onBack} hero={summary} />
      {(lockedStart === null || message) && (
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3.5 space-y-3 text-sm">
        {lockedStart === null && (
          <label className="block text-xs font-semibold text-slate-600">
            {ur ? 'ہفتہ کس دن سے شروع ہوتا ہے' : 'Week starts on'}
            <select
              value={chosenStart}
              onChange={(e) => {
                const d = Number(e.target.value);
                setChosenStart(d);
                localStorage.setItem(START_KEY, String(d));
                goToWeek(weekStartOf(todayISO(), d));
              }}
              aria-label="Week starts on"
              className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-1.5 font-normal text-slate-900"
            >
              {DAYS_EN.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
        )}

        {message && <p className={message.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'}>{message.text}</p>}
      </div>
      )}

      <div
        ref={addBox}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); void addEntry(); } }}
        className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3.5 space-y-2.5 text-sm"
      >
        <div className="font-semibold text-slate-900">{ur ? 'پیس لکھیں' : 'Add pieces'}</div>
        {pieceRecords.length === 0 && (
          <p className="text-xs text-slate-500">{ur ? 'دن چنیں، کتنے پیس بنے اور ایک پیس کا ریٹ لکھیں، پھر "شامل کریں" دبائیں (یا Enter)۔ کل رقم خود بن جائے گی۔' : 'Pick the day, write how many pieces and the rate per piece, then press Add (or Enter). The total comes by itself.'}</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <select value={entryDate} onChange={(e) => setNewDate(e.target.value)} aria-label="Day" className="col-span-2 sm:col-span-1 border border-slate-300 rounded-xl px-3 py-2">
            {dates.map((d) => <option key={d} value={d}>{dayName(d)} · {formatDate(d)}</option>)}
          </select>
          <NumericInput allowDecimal value={newPieces} onValueChange={(raw) => setNewPieces(raw)} placeholder={ur ? 'کتنے پیس' : 'How many pieces'} aria-label="Pieces" className="border border-slate-300 rounded-xl px-3 py-2 text-end font-mono-num" />
          <NumericInput allowDecimal value={rateField} onValueChange={(raw) => setNewRate(raw)} placeholder={ur ? 'ایک پیس کا ریٹ' : 'Rate per piece'} aria-label="Rate per piece" className="border border-slate-300 rounded-xl px-3 py-2 text-end font-mono-num" />
          <div className="col-span-2 sm:col-span-1 flex items-center justify-end text-sm font-mono-num text-slate-700" data-testid="piece-preview">= {formatCurrency(entryAmount(Number(newPieces) || 0, Number(rateField) || 0), currency)}</div>
        </div>
        <input type="text" value={newNote} onChange={(e) => setNewNote(e.target.value)} placeholder={ur ? 'نوٹ (اختیاری)' : 'Note (optional)'} aria-label="Pieces note" className="w-full border border-slate-300 rounded-xl px-3 py-2" />
        <button type="button" disabled={busy} onClick={() => void addEntry()} className="px-4 py-2.5 rounded-xl bg-[#087C46] text-white text-sm font-semibold cursor-pointer disabled:opacity-50">
          {ur ? 'شامل کریں' : 'Add'}
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm divide-y divide-slate-100" data-testid="piece-days">
        {week.days.map((d) => (
          <div key={d.date} className="px-3.5 py-2.5 text-sm space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-900">{dayName(d.date)} <span className="text-xs text-slate-500 font-normal">{formatDate(d.date)}</span></span>
              <span className="font-mono-num font-semibold">{d.pieces ? `${fmtPieces(d.pieces)} · ${formatCurrency(d.amount, currency)}` : '–'}</span>
            </div>
            {d.entries.map((e) =>
              editing?.id === e.id ? (
                <div key={e.id} className="bg-slate-50 rounded-xl p-2.5 space-y-2" data-testid="piece-edit-box">
                  <select value={editDate} onChange={(ev) => setEditDate(ev.target.value)} aria-label="Edit day" className="w-full border border-slate-300 rounded-xl px-3 py-2">
                    {dates.map((x) => <option key={x} value={x}>{dayName(x)} · {formatDate(x)}</option>)}
                  </select>
                  <NumericInput allowDecimal value={editPieces} onValueChange={(raw) => setEditPieces(raw)} aria-label="Edit pieces" className="w-full border border-slate-300 rounded-xl px-3 py-2 text-end font-mono-num" />
                  <NumericInput allowDecimal value={editRate} onValueChange={(raw) => setEditRate(raw)} aria-label="Edit rate" placeholder={ur ? 'ایک پیس کا ریٹ' : 'Rate per piece'} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-end font-mono-num" />
                  <input type="text" value={editNote} onChange={(ev) => setEditNote(ev.target.value)} aria-label="Edit note" placeholder={ur ? 'نوٹ' : 'Note'} className="w-full border border-slate-300 rounded-xl px-3 py-2" />
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => void saveEdit()} className="px-3 py-1.5 rounded-xl bg-[#087C46] text-white text-xs font-semibold cursor-pointer disabled:opacity-50">{ur ? 'محفوظ کریں' : 'Save'}</button>
                    <button type="button" onClick={() => setEditing(null)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer">{ur ? 'منسوخ' : 'Cancel'}</button>
                  </div>
                </div>
              ) : (
                <div key={e.id} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-1.5 text-xs text-slate-600" data-testid="piece-entry">
                  <span className="min-w-0 flex-1 basis-40 break-words">{fmtPieces(e.pieces || 0)} {ur ? 'پیس' : 'pieces'} × {formatCurrency(e.rate || 0, currency)} = {formatCurrency(entryAmount(e.pieces || 0, e.rate || 0), currency)}{e.note ? ` · ${e.note}` : ''}</span>
                  <span className="flex items-center gap-2 shrink-0">
                    <button type="button" aria-label="Edit pieces entry" onClick={() => { setEditing(e); setEditPieces(String(e.pieces || '')); setEditRate(String(e.rate || '')); setEditNote(e.note || ''); setEditDate(e.date); }} className="inline-flex items-center gap-1 font-semibold text-slate-700 border border-slate-300 rounded-xl px-2.5 py-2 min-h-[36px] cursor-pointer">
                      <Pencil className="w-3.5 h-3.5" /> {ur ? 'ترمیم' : 'Edit'}
                    </button>
                    {can('deleteInvoices') && (
                      <button type="button" aria-label="Delete pieces entry" onClick={() => void confirmAndDelete(() => deletePieceRecord(activeBusinessId, e.id), ur ? 'یہ اندراج حذف کریں؟' : 'Delete this entry?')} className="inline-flex items-center gap-1 font-semibold text-red-700 border border-red-300 rounded-xl px-2.5 py-2 min-h-[36px] cursor-pointer">
                        <Trash2 className="w-3.5 h-3.5" /> {ur ? 'حذف' : 'Delete'}
                      </button>
                    )}
                  </span>
                </div>
              )
            )}
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3.5 space-y-2.5 text-sm">
        <div className="font-semibold text-slate-900">{ur ? 'ادائیگیاں' : 'Payments'}</div>
        <div className="space-y-1.5" data-testid="piece-payments">
          {week.payments.length === 0 && <p className="text-xs text-slate-500">{ur ? 'ابھی کوئی ادائیگی نہیں۔' : 'No payments yet this week.'}</p>}
          {week.payments.filter((p) => p.live || p.editedElsewhere).map((p) => (
            <div key={p.id} className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-1.5 text-sm border-b border-slate-100 pb-1.5 ${p.live ? '' : 'text-slate-400 line-through'}`}>
              <span className="min-w-0 flex-1 basis-40 break-words">
                {formatDate(p.date)}{p.note ? ` · ${p.note}` : ''}{p.voucherNumber ? ` · ${p.voucherNumber}` : ''}
                {p.live ? '' : ` · ${ur ? 'ٹرانزیکشنز میں بدل دی گئی، یہاں دوبارہ لکھیں' : 'changed in Transactions - remove this line and add the payment again here'}`}
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="font-mono-num">{formatCurrency(p.amount, currency)}</span>
                {p.live && (
                  <button type="button" aria-label="Edit payment" onClick={() => editPayment(p.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 border border-slate-300 rounded-xl px-2.5 py-2 min-h-[36px] cursor-pointer">
                    <Pencil className="w-3.5 h-3.5" /> {ur ? 'ترمیم' : 'Edit'}
                  </button>
                )}
                {p.live && can('deleteInvoices') && (
                  <button type="button" aria-label="Delete payment" onClick={() => deletePayment(p.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 border border-red-300 rounded-xl px-2.5 py-2 min-h-[36px] cursor-pointer">
                    <Trash2 className="w-3.5 h-3.5" /> {ur ? 'حذف' : 'Delete'}
                  </button>
                )}
                {!p.live && can('deleteInvoices') && (
                  <button type="button" aria-label="Remove cancelled payment" onClick={() => void confirmAndDelete(() => deletePieceRecord(activeBusinessId, p.id), ur ? 'یہ منسوخ ادائیگی کی لائن ہٹائیں؟' : 'Remove this cancelled payment line?')} className="text-xs font-semibold text-red-700 border border-red-300 rounded-xl px-2.5 py-2 min-h-[36px] cursor-pointer">{ur ? 'ہٹائیں' : 'Remove'}</button>
                )}
              </span>
            </div>
          ))}
        </div>
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch gap-2">
        <a
          href={messageUrl('whatsapp', undefined, shareText)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#25D366] text-white text-sm font-semibold"
        >
          <MessageCircle className="w-4 h-4" /> {ur ? 'ہفتے کا حساب واٹس ایپ' : 'Share week on WhatsApp'}
        </a>
        {!giving && (
          <button type="button" onClick={startGiving} className="inline-flex items-center justify-center px-4 py-2.5 min-h-[44px] rounded-xl bg-[#087C46] text-white text-sm font-semibold cursor-pointer">{ur ? 'ادائیگی کریں' : 'Give payment'}</button>
        )}
        </div>
        {giving && (
          <div className="bg-slate-50 rounded-xl p-2.5 space-y-2" data-testid="piece-give-box">
            <div className="text-xs text-slate-500">{left > 0 ? (ur ? `باقی دینا ہے: ${formatCurrency(left, currency)}` : `Left to give: ${formatCurrency(left, currency)}`) : ur ? 'اس ہفتے کی رقم پوری ہو چکی۔' : 'This week is already fully paid.'}</div>
            <NumericInput allowDecimal value={giveAmount} onValueChange={(raw) => setGiveAmount(raw)} placeholder="0" aria-label="Payment amount" className="w-full border border-slate-300 rounded-xl px-3 py-2 text-end font-mono-num" />
            <input type="text" value={giveNote} onChange={(e) => setGiveNote(e.target.value)} placeholder={ur ? 'نوٹ (اختیاری)' : 'Note (optional)'} aria-label="Payment note" className="w-full border border-slate-300 rounded-xl px-3 py-2" />
            <div className="flex gap-2">
              <button type="button" onClick={continueGiving} className="px-3 py-1.5 rounded-xl bg-[#087C46] text-white text-xs font-semibold cursor-pointer">{ur ? 'آگے بڑھیں' : 'Continue'}</button>
              <button type="button" onClick={() => setGiving(false)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer">{ur ? 'منسوخ' : 'Cancel'}</button>
            </div>
          </div>
        )}
        <p className="text-xs text-slate-500">{ur ? 'ہر ادائیگی عام اخراجات کی ادائیگی بنتی ہے، اس لیے رپورٹس میں خود آ جاتی ہے۔' : 'Each payment is a normal expense payment, so the reports include it.'}</p>
      </div>

      {owedWeeks.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3.5 space-y-2 text-sm" data-testid="piece-owed-weeks">
          <div className="font-semibold text-slate-900">{ur ? 'دوسرے ہفتوں کا باقی' : 'Still to give from other weeks'}: <span className="font-mono-num text-red-700">{formatCurrency(owedWeeks.reduce((s, w) => s + w.balance, 0), currency)}</span></div>
          {owedWeeks.map((w) => (
            <button key={w.weekStart} type="button" onClick={() => goToWeek(w.weekStart)} className="w-full flex items-center justify-between gap-2 text-start border border-slate-200 rounded-xl px-3 py-2 cursor-pointer hover:bg-slate-50">
              <span>{formatDate(w.weekStart)} – {formatDate(addDays(w.weekStart, 6))} · {fmtPieces(w.pieces)} {ur ? 'پیس' : 'pieces'}</span>
              <span className="font-mono-num text-red-700">{formatCurrency(w.balance, currency)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

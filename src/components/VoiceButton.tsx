import React, { useEffect, useRef, useState } from 'react';
import { Mic, X } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { parseVoice, type VoiceAction, type VoiceForm } from '../lib/voiceCommands';
import { pagePath } from '../lib/routing';
import { CATEGORY_OF, freeNumber, parseEntries, type EntryKind, type HeardEntry } from '../lib/voiceEntries';

import { findSystemAccount } from '../lib/chartOfAccounts';
import { formatDocSequenceNumber, postVoucher } from '../services/firestoreService';
import { generateSafeId, todayISO } from '../types/accounting';
import { formatNumber } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';

const LANG_KEY = 'hp-voice-lang';

const DOCUMENTS = ['quotation', 'estimate', 'proforma', 'sales_order', 'purchase_order', 'delivery_challan'] as const;
const isDocument = (form: VoiceForm): form is (typeof DOCUMENTS)[number] => (DOCUMENTS as readonly string[]).includes(form);

interface Draft extends Omit<HeardEntry, 'amount'> {
  key: string;
  amount: string;
  error: string;
}

/* The browser's own speech recognition (Chrome, Edge, Safari and the Android app). Where there is none, no button. */
const Recognition: any = typeof window === 'undefined' ? undefined : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

interface Props {
  isUrdu: boolean;
  openAccounts: (category: string) => void;
  openTransactions: (filter: { status?: string; type?: string }) => void;
  addAccount: () => void;
}

export const VoiceButton: React.FC<Props> = ({ isUrdu, openAccounts, openTransactions, addAccount }) => {
  const { accounts, can, openVoucherModal, openCommercialModal, openAccount, activeBusinessId, business, products, vouchers } = useBook();
  // What was spoken, waiting to be checked. Kept until saved or removed, also while the panel is closed.
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(0);
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [message, setMessage] = useState('');
  const [lang, setLang] = useState<'ur-PK' | 'en-IN'>(() => {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved === 'ur-PK' || saved === 'en-IN') return saved;
    } catch {
      // Private mode: the app's language decides.
    }
    return isUrdu ? 'ur-PK' : 'en-IN';
  });
  const session = useRef<any>(null);
  const closing = useRef(0);

  const stop = () => {
    window.clearTimeout(closing.current);
    const current = session.current;
    session.current = null;
    current?.abort();
    setListening(false);
  };
  const close = () => {
    if (saving) return;
    stop();
    setOpen(false);
  };
  useEffect(() => stop, []);

  const say = (en: string, ur: string) => setMessage(isUrdu ? ur : en);

  const allowed = (form: VoiceForm): boolean => {
    if (form === 'sales' || form === 'sales_return' || isDocument(form)) return can('createInvoices');
    if (form === 'purchase_return') return can('createInvoices') || can('manageSuppliers');
    if (form === 'purchase') return can('createInvoices') || can('manageSuppliers');
    if (form === 'expense') return can('recordPayments') || can('manageExpenses');
    if (form === 'account') return can('manageAccounts');
    if (form === 'journal') return can('postJournals');
    return can('recordPayments');
  };

  const goTo = (path: string) => {
    window.history.pushState({ hpFrom: window.location.pathname }, '', path);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  };

  const mayEnter = (kind: EntryKind) => can('recordPayments') || (kind === 'expense' && can('manageExpenses'));

  const change = (key: string, patch: Partial<Draft>) => setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...patch, error: '' } : d)));

  const activeOf = (kind: EntryKind) => accounts.filter((a) => a.category === CATEGORY_OF[kind] && a.isActive !== false);

  // Saved one by one, exactly as the payment and receipt forms save them. Each line carries its own key,
  // so pressing Save again after a failure can never enter the same line twice.
  const saveAll = async () => {
    if (saving || !business) return;
    stop();
    setSaving(true);
    setSaved(0);
    setMessage('');
    const known = [...vouchers];
    const cash = findSystemAccount(accounts, 'CASH_MAIN') || accounts.find((a) => a.category === 'Cash-in-hand') || null;
    for (const draft of drafts) {
      const amount = Math.round((Number(draft.amount) || 0) * 100) / 100;
      const party = accounts.find((a) => a.id === draft.accountId);
      if (!(amount > 0) || !party || !cash) {
        setDrafts((list) => list.map((d) => (d.key === draft.key ? { ...d, error: isUrdu ? 'رقم اور کھاتہ چنیں۔' : 'Choose the account and enter the amount.' } : d)));
        continue;
      }
      const type = draft.kind === 'receipt' ? 'receipt' : 'payment';
      const used = new Set(known.filter((v) => v.voucherType === type).map((v) => (v.voucherNumber || '').trim().toLowerCase()));
      try {
        const voucher = await postVoucher(activeBusinessId, {
          voucherType: type,
          voucherNumber: freeNumber(formatDocSequenceNumber(business, type), used),
          date: todayISO(),
          partyAccount: party,
          primaryAccount: null,
          paymentAccount: cash,
          items: [],
          manualLines: [],
          subtotal: amount,
          discountAmount: 0,
          taxAmount: 0,
          otherCharges: 0,
          grandTotal: amount,
          paidAmount: amount,
          paymentMethod: 'Cash',
          paymentAccountName: cash.name,
          narration: draft.note,
          accounts,
          products,
          business,
          knownVouchers: known,
          idempotencyKey: draft.key,
        });
        known.push(voucher);
        setSaved((n) => n + 1);
        setDrafts((list) => list.filter((d) => d.key !== draft.key));
      } catch (err) {
        const text = getFriendlyErrorMessage(err, 'Failed to save voucher.');
        setDrafts((list) => list.map((d) => (d.key === draft.key ? { ...d, error: text } : d)));
      }
    }
    setSaving(false);
  };

  const run = (action: VoiceAction) => {
    if (action.kind === 'form') {
      const { form } = action;
      if (!allowed(form)) return say('You do not have permission for that.', 'آپ کو اس کی اجازت نہیں ہے۔');
      const party = action.partyId ? { partyId: action.partyId } : undefined;
      if (form === 'account') addAccount();
      else if (isDocument(form)) openCommercialModal(form);
      else if (form === 'expense') openVoucherModal('payment', { mode: 'expense', ...party });
      else if (form === 'receipt') openVoucherModal('receipt', { mode: 'customer_receipt', ...party });
      else if (form === 'supplier_payment') openVoucherModal('payment', { mode: 'supplier_payment', ...party });
      else openVoucherModal(form, party);
    } else if (action.kind === 'people') openAccounts(action.category);
    else if (action.kind === 'sales-list') openTransactions({ type: 'sales' });
    else if (action.kind === 'account') openAccount(action.id);
    else if (action.kind === 'back') window.history.back();
    else goTo(pagePath(action.tab, action.page));
    setOpen(false);
  };

  // The phone offers a few guesses of a sentence: the first one that means something is used.
  // Money with an amount goes into the list; everything else opens a screen or an empty form.
  const take = (guesses: string[]) => {
    setMessage('');
    const entries = guesses.map((g) => parseEntries(g, accounts)).find((list) => list.length > 0);
    const allowedEntries = entries?.filter((e) => mayEnter(e.kind));
    const action = entries ? null : guesses.map((g) => parseVoice(g, accounts)).find(Boolean);
    if (allowedEntries?.length) {
      setSaved(0);
      setDrafts((list) => [...list, ...allowedEntries.map((e) => ({ ...e, amount: String(e.amount), key: generateSafeId('idem'), error: '' }))]);
    } else if (entries) say('You do not have permission for that.', 'آپ کو اس کی اجازت نہیں ہے۔');
    else if (action) closing.current = window.setTimeout(() => run(action), 250);
    else say('I did not understand. Please say it again.', 'سمجھ نہیں آیا۔ دوبارہ بولیں۔');
  };

  const addTyped = (event: React.FormEvent) => {
    event.preventDefault();
    if (heard.trim()) take([heard.trim()]);
  };

  const start = (language: 'ur-PK' | 'en-IN') => {
    stop();
    setOpen(true);
    setHeard('');
    setMessage('');
    const recognition = new Recognition();
    recognition.lang = language;
    recognition.interimResults = true;
    recognition.maxAlternatives = 3;
    session.current = recognition;
    recognition.onresult = (event: any) => {
      if (session.current !== recognition) return;
      const result = event.results[event.results.length - 1];
      setHeard(result[0].transcript);
      if (!result.isFinal) return;
      take(Array.from(result as ArrayLike<{ transcript: string }>, (g) => g.transcript));
    };
    recognition.onerror = (event: any) => {
      if (session.current !== recognition) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') say('Allow the microphone to use voice.', 'آواز کے لیے مائیکروفون کی اجازت دیں۔');
      else if (event.error === 'network') say('Voice needs the internet.', 'آواز کے لیے انٹرنیٹ چاہیے۔');
      else say('I could not hear you. Tap the mic and try again.', 'آواز نہیں آئی۔ مائک دبا کر دوبارہ بولیں۔');
    };
    recognition.onend = () => {
      if (session.current === recognition) setListening(false);
    };
    try {
      recognition.start();
      setListening(true);
    } catch {
      say('Voice could not start.', 'آواز شروع نہیں ہو سکی۔');
    }
  };

  const changeLanguage = (language: 'ur-PK' | 'en-IN') => {
    setLang(language);
    try {
      localStorage.setItem(LANG_KEY, language);
    } catch {
      // Kept for this visit only.
    }
    start(language);
  };

  if (!Recognition) return null;

  return (
    <>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-slate-900/40 no-print" onClick={close}>
          <div
            role="dialog"
            aria-label="Voice assistant"
            dir={isUrdu ? 'rtl' : 'ltr'}
            onClick={(e) => e.stopPropagation()}
            className="w-full lg:max-w-lg max-h-[92dvh] flex flex-col bg-[#F5F8F6] rounded-t-3xl lg:rounded-3xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[#087C46] text-white">
              <p className="text-base font-bold">{isUrdu ? 'آواز اسسٹنٹ' : 'Voice Assistant'}</p>
              <div className="flex items-center gap-2" dir="ltr">
                {(
                  [
                    ['en-IN', 'English'],
                    ['ur-PK', 'اردو'],
                  ] as const
                ).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={lang === code}
                    onClick={() => changeLanguage(code)}
                    className={`px-3 h-8 rounded-full text-xs font-semibold border cursor-pointer ${lang === code ? 'bg-white border-white text-[#087C46]' : 'border-white/50 text-white'}`}
                  >
                    {label}
                  </button>
                ))}
                <button type="button" onClick={close} aria-label="Close voice" className="p-1 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => (listening ? stop() : start(lang))}
                  aria-label={listening ? (isUrdu ? 'سننا بند کریں' : 'Stop listening') : isUrdu ? 'دوبارہ بولیں' : 'Speak again'}
                  className={`w-20 h-20 rounded-full flex items-center justify-center text-white shadow-lg cursor-pointer disabled:opacity-60 ${listening ? 'bg-[#D9433B] animate-pulse' : 'bg-[#087C46]'}`}
                >
                  <Mic className="w-8 h-8" />
                </button>
                <p className="text-sm font-semibold text-[#087C46]" role="status">
                  {saving ? (isUrdu ? 'محفوظ ہو رہا ہے...' : 'Saving...') : listening ? (isUrdu ? 'سن رہا ہوں...' : 'Listening...') : isUrdu ? 'مائک دبا کر بولیں' : 'Tap the mic and speak'}
                </p>
              </div>

              <form onSubmit={addTyped} className="flex gap-2">
                <input
                  aria-label="Spoken text"
                  dir="auto"
                  value={heard}
                  onChange={(e) => setHeard(e.target.value)}
                  placeholder={lang === 'ur-PK' ? '500 خرچ چائے' : '500 expense tea'}
                  className="flex-1 min-w-0 h-11 px-3 bg-white border border-slate-300 rounded-xl text-sm"
                />
                <button type="submit" disabled={!heard.trim() || saving} className="h-11 px-4 rounded-xl border border-[#087C46] text-[#087C46] text-sm font-bold disabled:opacity-50 cursor-pointer">
                  {isUrdu ? 'شامل کریں' : 'Add'}
                </button>
              </form>
              {message && <p className="text-sm text-red-700" role="alert">{message}</p>}
              {saved > 0 && !saving && (
                <p className="text-sm font-semibold text-[#087C46] bg-emerald-50 rounded-xl p-3" role="status">
                  {isUrdu ? `${saved} اندراج محفوظ ہو گئے ✓` : `${saved} ${saved === 1 ? 'entry' : 'entries'} saved ✓`}
                </p>
              )}

              {drafts.length === 0 ? (
                <div className="text-xs text-slate-500 bg-white border border-dashed border-slate-300 rounded-xl p-3 space-y-1">
                  <p className="font-semibold">{isUrdu ? 'ایسے بولیں:' : 'Say things like:'}</p>
                  <p dir="auto">{lang === 'ur-PK' ? '«500 خرچ چائے» • «علی سے 2000 وصول»' : '"500 expense tea" • "2000 received from Ali"'}</p>
                  <p dir="auto">{lang === 'ur-PK' ? '«نیا انوائس» • «نیا گاہک» • «منافع کی رپورٹ»' : '"new invoice" • "new customer" • "profit report"'}</p>
                </div>
              ) : (
                <div className="space-y-2" data-testid="voice-list">
                  {drafts.map((d, index) => (
                    <div key={d.key} data-testid="voice-line" className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 shrink-0 rounded-full bg-emerald-100 text-[#087C46] text-xs font-bold flex items-center justify-center">{index + 1}</span>
                        <select aria-label="Entry type" value={d.kind} disabled={saving} onChange={(e) => change(d.key, { kind: e.target.value as EntryKind, accountId: '' })} className="h-10 border border-slate-300 rounded-lg text-sm bg-white">
                          <option value="expense">{isUrdu ? 'خرچ' : 'Expense'}</option>
                          <option value="receipt">{isUrdu ? 'وصولی' : 'Received'}</option>
                          <option value="payment">{isUrdu ? 'ادائیگی' : 'Paid'}</option>
                        </select>
                        <input aria-label="Amount" type="number" inputMode="decimal" value={d.amount} disabled={saving} onChange={(e) => change(d.key, { amount: e.target.value })} className="h-10 w-full min-w-0 border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                        <button type="button" aria-label="Remove entry" disabled={saving} onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))} className="p-2 text-slate-500 cursor-pointer">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <select aria-label="Account" value={d.accountId} disabled={saving} onChange={(e) => change(d.key, { accountId: e.target.value })} className={`h-10 w-full border rounded-lg text-sm ${d.accountId ? 'border-slate-300 bg-white' : 'border-amber-500 bg-amber-50'}`}>
                        <option value="">{isUrdu ? '— کھاتہ چنیں —' : '— Choose account —'}</option>
                        {activeOf(d.kind).map((a) => (
                          <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                      </select>
                      <p className="text-xs text-slate-500" dir="auto">{d.note}</p>
                      {d.error && <p className="text-xs text-red-700" role="alert">{d.error}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {drafts.length > 0 && (
              <div className="p-4 pt-2 bg-white border-t border-slate-200 space-y-2 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
                <p className="flex justify-between text-sm font-bold"><span>{isUrdu ? 'کل رقم' : 'Total'}</span><span>{formatNumber(drafts.reduce((sum, d) => sum + (Number(d.amount) || 0), 0))}</span></p>
                <button type="button" disabled={saving} onClick={() => void saveAll()} className="w-full h-12 rounded-xl bg-[#087C46] text-white text-base font-bold disabled:opacity-60 cursor-pointer">
                  {isUrdu ? `سب محفوظ کریں (${drafts.length})` : `Save all (${drafts.length})`}
                </button>
                <p className="text-xs text-slate-500 text-center">{isUrdu ? 'نقد میں، آج کی تاریخ پر محفوظ ہوگا۔ پہلے جانچ لیں۔' : 'Saved as cash, dated today. Check each line first.'}</p>
              </div>
            )}
          </div>
        </div>
      )}
      <button
        type="button"
        disabled={saving}
        onClick={() => (listening ? stop() : start(lang))}
        aria-label={isUrdu ? 'آواز سے حکم دیں' : 'Voice command'}
        className={`fixed bottom-[calc(9rem+env(safe-area-inset-bottom,0px))] lg:bottom-24 z-30 w-12 h-12 rounded-full flex items-center justify-center shadow-xl ring-2 ring-white/80 cursor-pointer no-print ${
          isUrdu ? 'left-5 lg:left-3' : 'right-5 lg:right-3'
        } ${listening ? 'bg-[#D9433B] text-white animate-pulse' : 'bg-[#087C46] text-white'}`}
      >
        <Mic className="w-5 h-5" />
        {drafts.length > 0 && !open && (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-[#D9433B] text-white text-[11px] font-bold flex items-center justify-center">{drafts.length}</span>
        )}
      </button>
    </>
  );
};

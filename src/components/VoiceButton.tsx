import React, { useEffect, useRef, useState } from 'react';
import { Mic, X } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { parseVoice, type VoiceAction, type VoiceForm } from '../lib/voiceCommands';
import { pagePath } from '../lib/routing';
import { isIosApp } from '../lib/appMode';
import { LANGUAGES, normalizeLanguage } from '../lib/languages';
import { SPEECH_CODE } from '../lib/voiceLanguages';
import type { AppLanguage } from '../types/accounting';
import { CATEGORY_OF, freeNumber, parseEntries, type EntryKind, type HeardEntry, type NewCategory } from '../lib/voiceEntries';

import { findSystemAccount } from '../lib/chartOfAccounts';
import { canCorrectVoucher, correctVoucher } from '../lib/correctVoucher';
import { cancelVoucherWithReversal, createAccount, deleteEmployee, deleteProduct, deleteVoucherAndReverse, formatDocSequenceNumber, postVoucher, recordSalaryPayment, removeAccount, saveEmployee, saveProduct, updateAccount } from '../services/firestoreService';
import { generateSafeId, todayISO, type Account } from '../types/accounting';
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
  const { accounts, can, openVoucherModal, openCommercialModal, openAccount, activeBusinessId, business, products, vouchers, employees, salaryPayments } = useBook();
  // What was spoken, waiting to be checked. Kept until saved or removed, also while the panel is closed.
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(0);
  const [removed, setRemoved] = useState('');
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [message, setMessage] = useState('');
  // The mic listens in the app's language until another one is picked here.
  const [picked, setPicked] = useState<AppLanguage | null>(() => {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved) return saved === 'ur-PK' ? 'ur' : saved === 'en-IN' ? 'en' : normalizeLanguage(saved);
    } catch {
      // Private mode: the app's language decides.
    }
    return null;
  });
  const lang: AppLanguage = picked || normalizeLanguage(business?.language || (isUrdu ? 'ur' : 'en'));
  const session = useRef<any>(null);
  const closing = useRef(0);

  const stop = () => {
    window.clearTimeout(closing.current);
    const current = session.current;
    session.current = null;
    current?.abort();
    setListening(false);
  };
  // The person has finished speaking: what was heard so far is still used.
  const finish = () => {
    session.current?.stop();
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

  const mayEnter = (kind: EntryKind) => {
    if (kind === 'employee' || kind === 'salary') return can('manageExpenses');
    if (kind === 'item') return can('manageInventory');
    if (kind === 'edit') return can('manageAccounts') || can('createInvoices') || can('postJournals') || can('manageInventory') || can('manageExpenses');
    if (kind === 'delete') return can('manageAccounts') || can('deleteInvoices') || can('manageInventory');
    if (kind === 'account') return can('manageAccounts');
    if (kind === 'sale') return can('createInvoices');
    if (kind === 'purchase') return can('createInvoices') || can('manageSuppliers');
    return can('recordPayments') || (kind === 'expense' && can('manageExpenses'));
  };

  const change = (key: string, patch: Partial<Draft>) => setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...patch, error: '' } : d)));

  // Goods can be bought from or sold to either; the usual side is listed first.
  const categoriesOf = (kind: EntryKind): string[] => {
    if (kind === 'sale') return ['Customers', 'Suppliers'];
    if (kind === 'purchase') return ['Suppliers', 'Customers'];
    return kind === 'expense' || kind === 'receipt' || kind === 'payment' ? [CATEGORY_OF[kind]] : [];
  };
  const activeOf = (kind: EntryKind) => categoriesOf(kind).flatMap((c) => accounts.filter((a) => a.category === c && a.isActive !== false));
  const newOnes = drafts.filter((d) => d.kind === 'account');
  const newFor = (kind: EntryKind) => newOnes.filter((d) => categoriesOf(kind).includes(d.category || ''));
  const same = (name: string, category: string) => accounts.find((a) => a.category === category && a.isActive !== false && a.name.trim().toLowerCase() === name.trim().toLowerCase());
  // What may be removed by voice, newest entry first. The app's own accounts are never offered.
  const live = vouchers.filter((v) => v.status !== 'cancelled').sort((a, b) => `${b.date}`.localeCompare(`${a.date}`) || ((b.createdAt as { seconds?: number } | undefined)?.seconds || 0) - ((a.createdAt as { seconds?: number } | undefined)?.seconds || 0));
  const targets = [
    ...(can('deleteInvoices') ? live.slice(0, 200).map((v) => ({ id: v.id, category: 'Voucher', name: v.voucherNumber || '', label: `${v.voucherNumber} • ${v.partyName || v.primaryAccountName || ''} • ${formatNumber(v.grandTotal)} • ${v.date}` })) : []),
    ...(can('manageAccounts') ? accounts.filter((a) => !a.isSystem && a.isActive !== false).map((a) => ({ id: a.id, category: 'Account', name: a.name, label: a.name })) : []),
    ...(can('deleteInvoices') && can('manageExpenses') ? employees.map((e) => ({ id: e.id, category: 'Staff', name: e.name, label: e.name })) : []),
    ...(can('manageInventory') ? products.map((p) => ({ id: p.id, category: 'Item', name: p.name, label: p.name })) : []),
  ];
  const groups = [
    ['Voucher', isUrdu ? 'اندراج' : 'Entries'],
    ['Account', isUrdu ? 'کھاتے' : 'Accounts'],
    ['Staff', isUrdu ? 'ملازم' : 'Staff'],
    ['Item', isUrdu ? 'آئٹمز' : 'Items'],
  ];

  const mayChange = (target: { category: string; id: string }) => {
    if (target.category === 'Voucher') return can('createInvoices') || can('postJournals');
    if (target.category === 'Account') return can('manageAccounts');
    if (target.category === 'Staff') return can('manageExpenses');
    return can('manageInventory');
  };
  // The person's own change to the name and figure shown; what was not touched stays as it is saved.
  const nowOf = (id: string) => {
    const account = accounts.find((a) => a.id === id);
    const employee = employees.find((e) => e.id === id);
    const product = products.find((p) => p.id === id);
    return { account, employee, product, name: account?.name || employee?.name || product?.name || '', figure: employee ? employee.monthlySalary : product ? product.saleRate : 0 };
  };
  const chooseForChange = (key: string, id: string, heardAmount: string) => {
    const now = nowOf(id);
    change(key, { accountId: id, name: now.name, amount: heardAmount || String(now.figure || '') });
  };

  const openEntry = (draft: Draft) => {
    const voucher = vouchers.find((v) => v.id === draft.accountId);
    if (!voucher) return;
    setDrafts((list) => list.filter((d) => d.key !== draft.key));
    setOpen(false);
    // A salary is corrected on the payroll page, which keeps the staff member's record right.
    if (salaryPayments.some((p) => p.voucherId === voucher.id)) goTo(pagePath('more', 'payroll'));
    else if (canCorrectVoucher(voucher)) void correctVoucher(activeBusinessId, voucher, openVoucherModal);
    else openTransactions({});
  };

  const changeNow = async (draft: Draft) => {
    const now = nowOf(draft.accountId);
    const name = (draft.name ?? now.name).trim();
    const figure = draft.amount === '' || draft.amount === undefined ? now.figure : Math.round((Number(draft.amount) || 0) * 100) / 100;
    if (saving) return;
    stop();
    setSaving(true);
    setRemoved('');
    try {
      if (!name) throw new Error('Enter the name.');
      if (now.account) await updateAccount(activeBusinessId, now.account.id, { ...now.account, name });
      else if (now.employee) await saveEmployee(activeBusinessId, { ...now.employee, name, monthlySalary: figure });
      else if (now.product) await saveProduct(activeBusinessId, { ...now.product, name, saleRate: figure });
      else throw new Error('Choose what to change.');
      setDrafts((list) => list.filter((d) => d.key !== draft.key));
      setSaved((n) => n + 1);
    } catch (err) {
      const text = getFriendlyErrorMessage(err, 'Could not save. Please try again.');
      setDrafts((list) => list.map((d) => (d.key === draft.key ? { ...d, error: text } : d)));
    }
    setSaving(false);
  };

  // Each removal has its own button, so it can never happen together with the things being saved.
  const removeNow = async (draft: Draft) => {
    const target = targets.find((x) => x.id === draft.accountId);
    if (!target || saving) return;
    stop();
    setSaving(true);
    setRemoved('');
    try {
      let hidden = false;
      if (target.category === 'Voucher') {
        const voucher = vouchers.find((v) => v.id === target.id)!;
        // A posted entry is cancelled, which keeps it in the history; a draft is erased.
        if (voucher.status === 'draft' || voucher.isDraft) await deleteVoucherAndReverse(activeBusinessId, voucher);
        else await cancelVoucherWithReversal(activeBusinessId, voucher, 'Removed by voice');
      } else if (target.category === 'Account') {
        hidden = (await removeAccount(activeBusinessId, accounts.find((a) => a.id === target.id)!)) === 'hidden';
      } else if (target.category === 'Staff') await deleteEmployee(activeBusinessId, target.id);
      else await deleteProduct(activeBusinessId, target.id);
      setDrafts((list) => list.filter((d) => d.key !== draft.key));
      setRemoved(hidden ? (isUrdu ? 'کھاتے میں اندراج ہیں، اس لیے وہ چھپا دیا گیا ہے۔' : 'This account has entries, so it was hidden instead.') : isUrdu ? `حذف ہو گیا ✓ ${target.name}` : `Deleted ✓ ${target.name}`);
    } catch (err) {
      const text = getFriendlyErrorMessage(err, 'Could not delete. Please try again.');
      setDrafts((list) => list.map((d) => (d.key === draft.key ? { ...d, error: text } : d)));
    }
    setSaving(false);
  };

  // Staff, items and salaries are saved as their own forms save them. True: the line was one of these.
  const saveOther = async (draft: Draft, chart: Account[], known: typeof vouchers): Promise<boolean> => {
    if (draft.kind !== 'employee' && draft.kind !== 'item' && draft.kind !== 'salary') return false;
    const fail = (text: string) => setDrafts((list) => list.map((d) => (d.key === draft.key ? { ...d, error: text } : d)));
    const amount = Math.round((Number(draft.amount) || 0) * 100) / 100;
    const name = (draft.name || '').trim();
    try {
      if (draft.kind === 'employee') {
        if (!name) throw new Error('Enter the staff member\'s name.');
        await saveEmployee(activeBusinessId, { name, monthlySalary: amount });
      } else if (draft.kind === 'item') {
        if (!name) throw new Error('Enter the item name.');
        await saveProduct(activeBusinessId, { name, unit: 'pcs', purchaseRate: 0, saleRate: amount, openingStock: 0, currentStock: 0, minStock: 0 });
      } else {
        const employee = employees.find((e) => e.id === draft.accountId);
        const cash = findSystemAccount(chart, 'CASH_MAIN') || chart.find((a) => a.category === 'Cash-in-hand') || null;
        if (!(amount > 0) || !employee || !cash || !business) throw new Error(isUrdu ? 'ملازم چنیں اور رقم لکھیں۔' : 'Choose the staff member and enter the amount.');
        let account = chart.find((a) => a.category === 'Expense Accounts' && a.isActive !== false && /salar|wage|تنخواہ/i.test(a.name));
        if (!account) {
          account = await createAccount(activeBusinessId, { name: 'Salaries & Wages', category: 'Expense Accounts', groupName: 'Operating Expenses', openingBalance: 0, openingType: 'Dr' });
          chart.push(account);
        }
        const used = new Set(known.filter((v) => v.voucherType === 'payment').map((v) => (v.voucherNumber || '').trim().toLowerCase()));
        const month = todayISO().slice(0, 7);
        const voucher = await postVoucher(activeBusinessId, {
          voucherType: 'payment', voucherNumber: freeNumber(formatDocSequenceNumber(business, 'payment'), used), date: todayISO(),
          partyAccount: account, primaryAccount: null, paymentAccount: cash, items: [], manualLines: [],
          subtotal: amount, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: amount, paidAmount: amount,
          paymentMethod: 'Cash', paymentAccountName: cash.name,
          narration: `${draft.advance ? 'Advance' : 'Weekly salary'} ${month} - ${employee.name}`,
          accounts: chart, products, business, knownVouchers: known, idempotencyKey: draft.key,
        });
        known.push(voucher);
        await recordSalaryPayment(activeBusinessId, { employee, month, date: voucher.date, amount, kind: draft.advance ? 'advance' : 'weekly', voucherId: voucher.id });
      }
      setSaved((n) => n + 1);
      setDrafts((list) => list.filter((d) => d.key !== draft.key));
    } catch (err) {
      fail(getFriendlyErrorMessage(err, 'Could not save. Please try again.'));
    }
    return true;
  };

  const remove = (key: string) => setDrafts((list) => list.filter((x) => x.key !== key).map((x) => (x.accountId === `new:${key}` && x.kind !== 'account' ? { ...x, accountId: '' } : x)));

  // Saved one by one, exactly as the payment and receipt forms save them. Each line carries its own key,
  // so pressing Save again after a failure can never enter the same line twice.
  const saveAll = async () => {
    if (saving || !business) return;
    stop();
    setSaving(true);
    setSaved(0);
    setMessage('');
    const known = [...vouchers];
    const chart: Account[] = [...accounts];
    // New accounts first, so that what goes into them can follow. A line that used one is pointed at the real account.
    const made = new Map<string, string>();
    for (const draft of drafts.filter((d) => d.kind === 'account')) {
      const name = (draft.name || '').trim();
      const category = draft.category || 'Customers';
      try {
        const account = same(name, category) || (await createAccount(activeBusinessId, { name, category, openingBalance: 0, openingType: category === 'Suppliers' ? 'Cr' : 'Dr' }));
        if (!chart.some((a) => a.id === account.id)) chart.push(account);
        const ref = `new:${draft.key}`;
        made.set(ref, account.id);
        setSaved((n) => n + 1);
        setDrafts((list) => list.filter((d) => d.key !== draft.key).map((d) => (d.accountId === ref ? { ...d, accountId: account.id } : d)));
      } catch (err) {
        const text = getFriendlyErrorMessage(err, 'Failed to save account.');
        setDrafts((list) => list.map((d) => (d.key === draft.key ? { ...d, error: text } : d)));
      }
    }
    const cash = findSystemAccount(accounts, 'CASH_MAIN') || accounts.find((a) => a.category === 'Cash-in-hand') || null;
    for (const draft of drafts.filter((d) => d.kind !== 'account' && d.kind !== 'delete' && d.kind !== 'edit')) {
      if (await saveOther(draft, chart, known)) continue;
      const amount = Math.round((Number(draft.amount) || 0) * 100) / 100;
      const party = chart.find((a) => a.id === (made.get(draft.accountId) || draft.accountId));
      const trade = draft.kind === 'sale' || draft.kind === 'purchase';
      const noName = trade && draft.accountId === 'cash';
      if (!(amount > 0) || (!party && !noName) || !cash) {
        setDrafts((list) => list.map((d) => (d.key === draft.key ? { ...d, error: isUrdu ? 'رقم اور کھاتہ چنیں۔' : 'Choose the account and enter the amount.' } : d)));
        continue;
      }
      const type = trade ? (draft.kind === 'sale' ? 'sales' : 'purchase') : draft.kind === 'receipt' ? 'receipt' : 'payment';
      const goodsAccount = trade ? findSystemAccount(chart, draft.kind === 'sale' ? 'SALES_MAIN' : 'PURCHASE_MAIN') : null;
      const paid = !trade || noName || draft.paid ? amount : 0;
      const itemName = draft.kind === 'sale' ? (isUrdu ? 'فروخت' : 'Sale') : isUrdu ? 'خریداری' : 'Purchase';
      const used = new Set(known.filter((v) => v.voucherType === type).map((v) => (v.voucherNumber || '').trim().toLowerCase()));
      try {
        const voucher = await postVoucher(activeBusinessId, {
          voucherType: type,
          voucherNumber: freeNumber(formatDocSequenceNumber(business, type), used),
          date: todayISO(),
          partyAccount: party || null,
          primaryAccount: goodsAccount,
          paymentAccount: paid > 0 ? cash : null,
          items: trade ? [{ productId: '', name: itemName, unit: 'pcs', quantity: 1, rate: amount, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: '', taxRate: 0, taxAmount: 0, lineTotal: amount }] : [],
          manualLines: [],
          subtotal: amount,
          discountAmount: 0,
          taxAmount: 0,
          otherCharges: 0,
          grandTotal: amount,
          paidAmount: paid,
          paymentMethod: 'Cash',
          paymentAccountName: paid > 0 ? cash.name : '',
          narration: draft.note,
          accounts: chart,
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
    // Accounts already waiting in the list can be named again ("us mein 500 aur").
    const waiting = newOnes.map((d) => ({ id: `new:${d.key}`, name: d.name || '', category: d.category || 'Customers' }));
    const everyone = [...accounts, ...waiting, ...employees.map((e) => ({ id: e.id, name: e.name, category: 'Staff' })), ...products.map((p) => ({ id: p.id, name: p.name, category: 'Item' })), ...live.map((v) => ({ id: v.id, name: v.voucherNumber || '', category: 'Voucher' }))];
    const entries = guesses.map((g) => parseEntries(g, everyone, lang)).find((list) => list.length > 0);
    const allowedEntries = entries?.filter((e) => mayEnter(e.kind));
    const action = entries ? null : guesses.map((g) => parseVoice(g, accounts, lang)).find(Boolean);
    if (allowedEntries?.length) {
      setSaved(0);
      setRemoved('');
      // "new:2" in what was heard means the third thing in it; in the list it is named after that line's own key.
      const keys = entries!.map(() => generateSafeId('idem'));
      const added = entries!
        .map((e, i) => ({ ...e, amount: e.amount > 0 ? String(e.amount) : '', key: keys[i], error: '', accountId: e.accountId.replace(/^new:(\d+)$/, (_, n) => `new:${keys[Number(n)]}`) }))
        .filter((d) => mayEnter(d.kind));
      setDrafts((list) => [...list, ...added]);
    } else if (entries) say('You do not have permission for that.', 'آپ کو اس کی اجازت نہیں ہے۔');
    else if (action) closing.current = window.setTimeout(() => run(action), 250);
    else say('I did not understand. Please say it again.', 'سمجھ نہیں آیا۔ دوبارہ بولیں۔');
  };

  const addTyped = (event: React.FormEvent) => {
    event.preventDefault();
    if (heard.trim()) take([heard.trim()]);
  };

  const start = (language: AppLanguage) => {
    stop();
    setOpen(true);
    setHeard('');
    setMessage('');
    const recognition = new Recognition();
    recognition.lang = SPEECH_CODE[language];
    recognition.interimResults = true;
    recognition.maxAlternatives = 3;
    session.current = recognition;
    // Many phones end without ever marking a result as final; the words heard are then used when listening ends.
    let pending = '';
    let failed = false;
    recognition.onresult = (event: any) => {
      if (session.current !== recognition) return;
      const result = event.results[event.results.length - 1];
      setHeard(result[0]?.transcript || '');
      if (!result.isFinal) {
        pending = result[0]?.transcript || '';
        return;
      }
      pending = '';
      take(Array.from(result as ArrayLike<{ transcript: string }>, (g) => g.transcript || ''));
    };
    recognition.onerror = (event: any) => {
      if (session.current !== recognition) return;
      // Stopping is not a fault, and words already heard are better than a message.
      if (event.error === 'aborted' || (event.error === 'no-speech' && pending)) return;
      failed = true;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') say('The microphone is blocked. Tap the lock next to the address, allow Microphone, then try again. In the app: phone Settings > Apps > Chrome > Permissions.', 'مائیکروفون بند ہے۔ ایڈریس کے ساتھ تالے کو دبا کر مائیکروفون کی اجازت دیں۔ ایپ میں: فون سیٹنگز > ایپس > کروم > اجازتیں۔');
      else if (event.error === 'audio-capture') say('No microphone was found. Close other apps that are using it.', 'مائیکروفون نہیں ملا۔ اسے استعمال کرنے والی دوسری ایپس بند کریں۔');
      else if (event.error === 'language-not-supported') say('This phone cannot hear this language. Choose another one above.', 'یہ فون یہ زبان نہیں سن سکتا۔ اوپر سے دوسری زبان چنیں۔');
      else if (event.error === 'network') say('Voice needs the internet.', 'آواز کے لیے انٹرنیٹ چاہیے۔');
      else setMessage(`${isUrdu ? 'آواز نہیں آئی۔ مائک دبا کر دوبارہ بولیں۔' : 'I could not hear you. Tap the mic and try again.'} (${event.error})`);
    };
    recognition.onend = () => {
      if (session.current !== recognition) return;
      setListening(false);
      if (pending && !failed) take([pending]);
      pending = '';
    };
    try {
      recognition.start();
      setListening(true);
    } catch {
      say('Voice could not start. Tap the mic again.', 'آواز شروع نہیں ہو سکی۔ مائک دوبارہ دبائیں۔');
    }
  };

  const changeLanguage = (language: AppLanguage) => {
    setPicked(language);
    try {
      localStorage.setItem(LANG_KEY, language);
    } catch {
      // Kept for this visit only.
    }
    start(language);
  };

  // Not in the iPhone app: speech recognition is refused inside its web view.
  if (!Recognition || isIosApp()) return null;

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
                <select
                  aria-label="Voice language"
                  value={lang}
                  disabled={saving}
                  onChange={(e) => changeLanguage(normalizeLanguage(e.target.value))}
                  className="h-8 px-2 rounded-full text-xs font-semibold bg-white text-[#087C46] cursor-pointer"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>{l.native}</option>
                  ))}
                </select>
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
                  onClick={() => (listening ? finish() : start(lang))}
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
                  onFocus={() => listening && stop()}
onChange={(e) => setHeard(e.target.value)}
                  placeholder={lang === 'ur' ? '500 خرچ چائے' : '500 expense tea'}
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

              {removed && !saving && <p className="text-sm font-semibold text-red-800 bg-red-50 rounded-xl p-3" role="status">{removed}</p>}

              {drafts.length === 0 ? (
                <div className="text-xs text-slate-500 bg-white border border-dashed border-slate-300 rounded-xl p-3 space-y-1">
                  <p className="font-semibold">{isUrdu ? 'ایسے بولیں:' : 'Say things like:'}</p>
                  <p dir="auto">{lang === 'ur' ? '«علی نام کا نیا اکاؤنٹ بناؤ اور اس میں 5000 کی خریداری» • «500 خرچ چائے»' : '"Ali naam ka account banao aur us mein 5000 ki purchase" • "500 expense tea"'}</p>
                  <p dir="auto">{lang === 'ur' ? '«نیا انوائس» • «نیا گاہک» • «منافع کی رپورٹ»' : '"new invoice" • "new customer" • "profit report"'}</p>
                </div>
              ) : (
                <div className="space-y-2" data-testid="voice-list">
                  {drafts.map((d, index) => (
                    <div key={d.key} data-testid="voice-line" className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 shrink-0 rounded-full bg-emerald-100 text-[#087C46] text-xs font-bold flex items-center justify-center">{index + 1}</span>
                        {d.kind === 'edit' ? (
                          <span className="flex-1 text-sm font-bold text-[#087C46]">{isUrdu ? 'تبدیلی' : 'Change'}</span>
                        ) : d.kind === 'delete' ? (
                          <span className="flex-1 text-sm font-bold text-red-700">{isUrdu ? 'حذف کرنا' : 'Delete'}</span>
                        ) : d.kind === 'employee' || d.kind === 'item' ? (
                          <span className="flex-1 text-sm font-bold text-[#087C46]">{d.kind === 'employee' ? (isUrdu ? 'نیا ملازم' : 'New staff member') : isUrdu ? 'نیا آئٹم' : 'New item'}</span>
                        ) : d.kind === 'salary' ? (
                          <input aria-label="Amount" type="number" inputMode="decimal" value={d.amount} disabled={saving} onChange={(e) => change(d.key, { amount: e.target.value })} className="h-10 flex-1 min-w-0 border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                        ) : d.kind === 'account' ? (
                          <span className="flex-1 text-sm font-bold text-[#087C46]">{isUrdu ? 'نیا کھاتہ' : 'New account'}</span>
                        ) : (
                          <>
                        <select aria-label="Entry type" value={d.kind} disabled={saving} onChange={(e) => change(d.key, { kind: e.target.value as EntryKind, accountId: '' })} className="h-10 border border-slate-300 rounded-lg text-sm bg-white">
                          <option value="sale">{isUrdu ? 'فروخت' : 'Sale'}</option>
                          <option value="purchase">{isUrdu ? 'خریداری' : 'Purchase'}</option>
                          <option value="expense">{isUrdu ? 'خرچ' : 'Expense'}</option>
                          <option value="receipt">{isUrdu ? 'وصولی' : 'Received'}</option>
                          <option value="payment">{isUrdu ? 'ادائیگی' : 'Paid'}</option>
                        </select>
                        <input aria-label="Amount" type="number" inputMode="decimal" value={d.amount} disabled={saving} onChange={(e) => change(d.key, { amount: e.target.value })} className="h-10 w-full min-w-0 border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                          </>
                        )}
                        <button type="button" aria-label="Remove entry" disabled={saving} onClick={() => remove(d.key)} className="p-2 text-slate-500 cursor-pointer">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      {d.kind === 'edit' ? (
                        <>
                          <select aria-label="What to change" value={d.accountId} disabled={saving} onChange={(e) => chooseForChange(d.key, e.target.value, '')} className="h-10 w-full border border-slate-300 rounded-lg text-sm bg-white">
                            <option value="">{isUrdu ? '— کیا بدلنا ہے؟ —' : '— Choose what to change —'}</option>
                            {groups.map(([category, title]) => (
                              <optgroup key={category} label={title}>
                                {targets.filter((x) => x.category === category && mayChange(x)).map((x) => (
                                  <option key={x.id} value={x.id}>{x.label}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          {vouchers.some((v) => v.id === d.accountId) ? (
                            <button type="button" disabled={saving} onClick={() => openEntry(d)} className="w-full h-11 rounded-xl bg-[#087C46] text-white text-sm font-bold cursor-pointer">
                              {isUrdu ? 'اندراج کھول کر بدلیں' : 'Open the entry to change it'}
                            </button>
                          ) : nowOf(d.accountId).name ? (
                            <>
                              <input aria-label="New name" dir="auto" value={d.name ?? nowOf(d.accountId).name} disabled={saving} onChange={(e) => change(d.key, { name: e.target.value })} className="h-10 w-full border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                              {!nowOf(d.accountId).account && (
                                <label className="block text-xs text-slate-600">
                                  {nowOf(d.accountId).employee ? (isUrdu ? 'ماہانہ تنخواہ' : 'Monthly salary') : isUrdu ? 'فروخت کا ریٹ' : 'Sale rate'}
                                  <input aria-label="New amount" type="number" inputMode="decimal" value={d.amount || String(nowOf(d.accountId).figure || '')} disabled={saving} onChange={(e) => change(d.key, { amount: e.target.value })} className="mt-1 h-10 w-full border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                                </label>
                              )}
                              <button type="button" disabled={saving} onClick={() => void changeNow(d)} className="w-full h-11 rounded-xl bg-[#087C46] text-white text-sm font-bold disabled:opacity-50 cursor-pointer">
                                {isUrdu ? 'تبدیلی محفوظ کریں' : 'Save change'}
                              </button>
                            </>
                          ) : null}
                        </>
                      ) : d.kind === 'delete' ? (
                        <>
                          <select aria-label="What to delete" value={d.accountId} disabled={saving} onChange={(e) => change(d.key, { accountId: e.target.value })} className="h-10 w-full border border-red-300 rounded-lg text-sm bg-red-50">
                            <option value="">{isUrdu ? '— کیا حذف کرنا ہے؟ —' : '— Choose what to delete —'}</option>
                            {groups.map(([category, title]) => (
                              <optgroup key={category} label={title}>
                                {targets.filter((x) => x.category === category).map((x) => (
                                  <option key={x.id} value={x.id}>{x.label}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          <button type="button" disabled={saving || !targets.some((x) => x.id === d.accountId)} onClick={() => void removeNow(d)} className="w-full h-11 rounded-xl bg-red-700 text-white text-sm font-bold disabled:opacity-50 cursor-pointer">
                            {isUrdu ? 'ہاں، حذف کریں' : 'Yes, delete'}
                          </button>
                        </>
                      ) : d.kind === 'employee' || d.kind === 'item' ? (
                        <>
                          <input aria-label="Name" dir="auto" value={d.name || ''} disabled={saving} onChange={(e) => change(d.key, { name: e.target.value })} className="h-10 w-full border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                          <label className="block text-xs text-slate-600">
                            {d.kind === 'employee' ? (isUrdu ? 'ماہانہ تنخواہ' : 'Monthly salary') : isUrdu ? 'فروخت کا ریٹ' : 'Sale rate'}
                            <input aria-label="Amount" type="number" inputMode="decimal" value={d.amount} disabled={saving} onChange={(e) => change(d.key, { amount: e.target.value })} className="mt-1 h-10 w-full border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                          </label>
                        </>
                      ) : d.kind === 'salary' ? (
                        <>
                          <select aria-label="Staff member" value={d.accountId} disabled={saving} onChange={(e) => change(d.key, { accountId: e.target.value })} className={`h-10 w-full border rounded-lg text-sm ${d.accountId ? 'border-slate-300 bg-white' : 'border-amber-500 bg-amber-50'}`}>
                            <option value="">{isUrdu ? '— ملازم چنیں —' : '— Choose staff member —'}</option>
                            {employees.map((e) => (
                              <option key={e.id} value={e.id}>{e.name}</option>
                            ))}
                          </select>
                          <select aria-label="Salary kind" value={d.advance ? 'advance' : 'weekly'} disabled={saving} onChange={(e) => change(d.key, { advance: e.target.value === 'advance' })} className="h-10 w-full border border-slate-300 rounded-lg text-sm bg-white">
                            <option value="weekly">{isUrdu ? 'تنخواہ' : 'Salary'}</option>
                            <option value="advance">{isUrdu ? 'ایڈوانس' : 'Advance'}</option>
                          </select>
                        </>
                      ) : d.kind === 'account' ? (
                        <>
                          <input aria-label="Account name" dir="auto" value={d.name || ''} disabled={saving} onChange={(e) => change(d.key, { name: e.target.value })} className="h-10 w-full border border-slate-300 rounded-lg px-2 text-sm font-bold" />
                          <select aria-label="Account kind" value={d.category} disabled={saving} onChange={(e) => change(d.key, { category: e.target.value as NewCategory })} className="h-10 w-full border border-slate-300 rounded-lg text-sm bg-white">
                            <option value="Customers">{isUrdu ? 'گاہک' : 'Customer'}</option>
                            <option value="Suppliers">{isUrdu ? 'سپلائر' : 'Supplier'}</option>
                            <option value="Expense Accounts">{isUrdu ? 'خرچ کا کھاتہ' : 'Expense account'}</option>
                          </select>
                          {same(d.name || '', d.category || '') && <p className="text-xs text-amber-700">{isUrdu ? 'یہ کھاتہ پہلے سے موجود ہے، وہی استعمال ہوگا۔' : 'This account already exists; it will be used.'}</p>}
                        </>
                      ) : (
                      <select aria-label="Account" value={d.accountId} disabled={saving} onChange={(e) => change(d.key, { accountId: e.target.value })} className={`h-10 w-full border rounded-lg text-sm ${d.accountId ? 'border-slate-300 bg-white' : 'border-amber-500 bg-amber-50'}`}>
                        <option value="">{isUrdu ? '— کھاتہ چنیں —' : '— Choose account —'}</option>
                        {(d.kind === 'sale' || d.kind === 'purchase') && <option value="cash">{isUrdu ? 'نقد (بغیر نام)' : 'Cash (no name)'}</option>}
                        {newFor(d.kind).map((n) => (
                          <option key={n.key} value={`new:${n.key}`}>{n.name} ({isUrdu ? 'نیا' : 'new'})</option>
                        ))}
                        {activeOf(d.kind).map((a) => (
                          <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                      </select>
                      )}
                      {(d.kind === 'sale' || d.kind === 'purchase') && d.accountId !== 'cash' && (
                        <select aria-label="Payment" value={d.paid ? 'cash' : 'credit'} disabled={saving} onChange={(e) => change(d.key, { paid: e.target.value === 'cash' })} className="h-10 w-full border border-slate-300 rounded-lg text-sm bg-white">
                          <option value="credit">{isUrdu ? 'ادھار' : 'On credit (udhar)'}</option>
                          <option value="cash">{isUrdu ? 'نقد ادا' : 'Paid in cash'}</option>
                        </select>
                      )}
                      <p className="text-xs text-slate-500" dir="auto">{d.note}</p>
                      {d.error && <p className="text-xs text-red-700" role="alert">{d.error}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {drafts.some((d) => d.kind !== 'delete' && d.kind !== 'edit') && (
              <div className="p-4 pt-2 bg-white border-t border-slate-200 space-y-2 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
                <p className="flex justify-between text-sm font-bold"><span>{isUrdu ? 'کل رقم' : 'Total'}</span><span>{formatNumber(drafts.reduce((sum, d) => sum + (d.kind === 'account' || d.kind === 'delete' || d.kind === 'edit' || d.kind === 'employee' || d.kind === 'item' ? 0 : Number(d.amount) || 0), 0))}</span></p>
                <button type="button" disabled={saving} onClick={() => void saveAll()} className="w-full h-12 rounded-xl bg-[#087C46] text-white text-base font-bold disabled:opacity-60 cursor-pointer">
                  {isUrdu ? `سب محفوظ کریں (${drafts.filter((d) => d.kind !== 'delete' && d.kind !== 'edit').length})` : `Save all (${drafts.filter((d) => d.kind !== 'delete' && d.kind !== 'edit').length})`}
                </button>
                <p className="text-xs text-slate-500 text-center">{isUrdu ? 'آج کی تاریخ پر، ٹیکس کے بغیر محفوظ ہوگا۔ پہلے جانچ لیں۔' : 'Saved with today’s date, without tax. Check each line first.'}</p>
              </div>
            )}
          </div>
        </div>
      )}
      <button
        type="button"
        disabled={saving}
        data-tour="mic"
        onClick={() => (listening ? finish() : start(lang))}
        aria-label={isUrdu ? 'آواز سے حکم دیں' : 'Voice command'}
        className={`app-mic fixed bottom-[calc(9rem+env(safe-area-inset-bottom,0px))] lg:bottom-24 z-30 w-12 h-12 rounded-full flex items-center justify-center shadow-xl ring-2 ring-white/80 cursor-pointer no-print ${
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

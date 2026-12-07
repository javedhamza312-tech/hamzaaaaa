import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, type Timestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatCurrency, formatDateDisplay } from '../lib/accountingEngine';
import { isPortalToken, portalIsConsistent, portalRunningRows, type PortalSnapshot } from '../lib/portal';

type Loaded = PortalSnapshot & { expiresAt?: Timestamp };

const TEXT = {
  en: {
    statement: 'Account statement',
    asOf: 'As of',
    youOwe: 'Amount due from you',
    inFavour: 'In your favour',
    settled: 'Your account is settled',
    opening: 'Balance before these entries',
    earlier: 'Earlier entries are included in this balance.',
    date: 'Date',
    entry: 'Entry',
    debit: 'Billed',
    credit: 'Paid',
    balance: 'Balance',
    noEntries: 'No entries yet.',
    plans: 'Instalments',
    due: 'Due',
    paid: 'Paid',
    left: 'Left',
    overdue: 'Overdue',
    contact: 'Questions? Contact',
    call: 'Call',
    print: 'Print',
    invalid: 'This link is not valid or has expired.',
    invalidHelp: 'Please ask the business to send you a new link.',
    broken: 'This statement could not be verified.',
    brokenHelp: 'Please ask the business to send the link again.',
    loading: 'Loading your statement…',
    private: 'This page is private to you. Do not share the link.',
  },
  ur: {
    statement: 'حساب کا گوشوارہ',
    asOf: 'تاریخ',
    youOwe: 'آپ کے ذمے رقم',
    inFavour: 'آپ کے حق میں',
    settled: 'آپ کا حساب برابر ہے',
    opening: 'ان اندراجات سے پہلے کا بقایا',
    earlier: 'پرانے اندراجات اس بقایا میں شامل ہیں۔',
    date: 'تاریخ',
    entry: 'اندراج',
    debit: 'بل',
    credit: 'ادا',
    balance: 'بقایا',
    noEntries: 'ابھی کوئی اندراج نہیں۔',
    plans: 'قسطیں',
    due: 'تاریخ',
    paid: 'ادا',
    left: 'باقی',
    overdue: 'تاخیر',
    contact: 'کوئی سوال؟ رابطہ کریں',
    call: 'کال کریں',
    print: 'پرنٹ',
    invalid: 'یہ لنک درست نہیں یا ختم ہو چکا ہے۔',
    invalidHelp: 'براہ کرم کاروبار سے نیا لنک مانگیں۔',
    broken: 'یہ گوشوارہ تصدیق نہیں ہو سکا۔',
    brokenHelp: 'براہ کرم کاروبار سے لنک دوبارہ منگوائیں۔',
    loading: 'آپ کا گوشوارہ کھل رہا ہے…',
    private: 'یہ صفحہ صرف آپ کے لیے ہے۔ لنک کسی کو نہ دیں۔',
  },
} as const;

/** The public page a customer opens from their link. No sign-in; it reads one document by its secret token. */
export const PortalView: React.FC = () => {
  const token = useMemo(() => (window.location.pathname.match(/^\/portal\/([^/?#]+)/)?.[1] || '').trim(), []);
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'invalid' } | { kind: 'ok'; data: Loaded }>({ kind: 'loading' });
  const [lang, setLang] = useState<'en' | 'ur'>('en');

  useEffect(() => {
    // A private page must not be indexed or kept in a search engine.
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(meta);
    document.title = 'Account statement';
    return () => meta.remove();
  }, []);

  useEffect(() => {
    if (!isPortalToken(token)) {
      setState({ kind: 'invalid' });
      return;
    }
    let alive = true;
    getDoc(doc(db, 'customerPortals', token))
      .then((snap) => {
        if (!alive) return;
        if (!snap.exists()) return setState({ kind: 'invalid' });
        const data = snap.data() as Loaded;
        setLang(data.language === 'ur' ? 'ur' : 'en');
        setState({ kind: 'ok', data });
      })
      .catch(() => alive && setState({ kind: 'invalid' }));
    return () => {
      alive = false;
    };
  }, [token]);

  const t = TEXT[lang];
  const rtl = lang === 'ur';

  return (
    <div dir={rtl ? 'rtl' : 'ltr'} className="min-h-screen bg-slate-100 text-slate-900">
      <div className="max-w-3xl mx-auto p-3 sm:p-6 space-y-3">
        {state.kind === 'loading' && <p className="text-center text-slate-500 py-16">{t.loading}</p>}
        {state.kind === 'invalid' && (
          <div className="bg-white rounded-lg border border-slate-200 p-8 text-center space-y-2" data-testid="portal-invalid">
            <p className="text-lg font-semibold">{t.invalid}</p>
            <p className="text-slate-600">{t.invalidHelp}</p>
          </div>
        )}
        {state.kind === 'ok' && <Statement data={state.data} lang={lang} setLang={setLang} />}
      </div>
    </div>
  );
};

const Statement: React.FC<{ data: Loaded; lang: 'en' | 'ur'; setLang: (l: 'en' | 'ur') => void }> = ({ data, lang, setLang }) => {
  const t = TEXT[lang];
  const fmt = (n: number) => formatCurrency(n, data.currency);
  const date = (iso: string) => formatDateDisplay(iso, 'DD-MM-YYYY');
  const rows = useMemo(() => portalRunningRows(data), [data]);
  if (!portalIsConsistent(data)) {
    return (
      <div className="bg-white rounded-lg border border-slate-200 p-8 text-center space-y-2" data-testid="portal-broken">
        <p className="text-lg font-semibold">{t.broken}</p>
        <p className="text-slate-600">{t.brokenHelp}</p>
      </div>
    );
  }
  const closing = data.closingBalance;
  const today = new Date().toISOString().slice(0, 10);
  const phoneDigits = data.businessPhone.replace(/[^\d+]/g, '');

  return (
    <>
      <header className="bg-[#087C46] text-white rounded-lg p-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold truncate" data-testid="portal-business">{data.businessName}</h1>
          <p className="text-sm opacity-90">{t.statement}</p>
        </div>
        <div className="flex gap-1.5 shrink-0 print:hidden">
          <button type="button" onClick={() => setLang(lang === 'en' ? 'ur' : 'en')} className="px-2.5 py-1 rounded bg-white/15 text-xs font-semibold cursor-pointer">
            {lang === 'en' ? 'اردو' : 'English'}
          </button>
          <button type="button" onClick={() => window.print()} className="px-2.5 py-1 rounded bg-white/15 text-xs font-semibold cursor-pointer">
            {t.print}
          </button>
        </div>
      </header>

      <section className="bg-white rounded-lg border border-slate-200 p-4 space-y-1">
        <p className="font-semibold" data-testid="portal-customer">{data.customerName}</p>
        <p className="text-xs text-slate-500">
          {t.asOf} {date(data.asOf)}
        </p>
        <div className={`mt-2 rounded-md p-3 ${closing > 0 ? 'bg-red-50' : closing < 0 ? 'bg-emerald-50' : 'bg-slate-50'}`}>
          <p className="text-xs text-slate-600">{closing > 0 ? t.youOwe : closing < 0 ? t.inFavour : t.settled}</p>
          <p className={`text-2xl font-bold font-mono-num ${closing > 0 ? 'text-red-700' : closing < 0 ? 'text-emerald-700' : 'text-slate-800'}`} data-testid="portal-balance">
            {fmt(Math.abs(closing))}
          </p>
        </div>
      </section>

      {data.plans.map((plan, i) => (
        <section key={i} className="bg-white rounded-lg border border-slate-200 p-4 space-y-2">
          <h2 className="font-semibold">
            {t.plans}
            {plan.title ? ` · ${plan.title}` : ''}
          </h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {plan.lines.map((l, j) => {
              const left = Math.round((l.amount - l.paid) * 100) / 100;
              const late = left > 0 && l.dueDate < today;
              return (
                <li key={j} className="py-1.5 flex items-center justify-between gap-2">
                  <span>{date(l.dueDate)}</span>
                  <span className="font-mono-num">
                    {left <= 0 ? `${fmt(l.amount)} · ${t.paid}` : `${t.left} ${fmt(left)}`}
                    {late && <span className="ms-2 text-xs px-1.5 py-0.5 rounded-full bg-red-100 text-red-700">{t.overdue}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <section className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm" data-testid="portal-table">
          <thead className="bg-slate-50 text-slate-600 text-xs">
            <tr>
              <th className="px-3 py-2 text-start">{t.date}</th>
              <th className="px-3 py-2 text-start">{t.entry}</th>
              <th className="px-3 py-2 text-end">{t.debit}</th>
              <th className="px-3 py-2 text-end">{t.credit}</th>
              <th className="px-3 py-2 text-end">{t.balance}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-slate-100 text-slate-600">
              <td className="px-3 py-2" colSpan={4}>
                {t.opening}
                {data.truncated && <span className="block text-xs">{t.earlier}</span>}
              </td>
              <td className="px-3 py-2 text-end font-mono-num whitespace-nowrap">{fmt(data.openingBalance)}</td>
            </tr>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-slate-100">
                <td className="px-3 py-2 whitespace-nowrap">{date(r.d)}</td>
                <td className="px-3 py-2">{r.v}</td>
                <td className="px-3 py-2 text-end font-mono-num whitespace-nowrap">{r.dr ? fmt(r.dr) : ''}</td>
                <td className="px-3 py-2 text-end font-mono-num whitespace-nowrap">{r.cr ? fmt(r.cr) : ''}</td>
                <td className="px-3 py-2 text-end font-mono-num whitespace-nowrap">{fmt(r.balance)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td className="px-3 py-4 text-center text-slate-500" colSpan={5}>
                  {t.noEntries}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <footer className="text-center text-xs text-slate-500 space-y-1 pb-6">
        {data.businessPhone && (
          <p>
            {t.contact}{' '}
            <a href={`tel:${phoneDigits}`} className="font-semibold text-[#087C46]" dir="ltr">
              {data.businessPhone}
            </a>
          </p>
        )}
        <p>{t.private}</p>
      </footer>
    </>
  );
};

export default PortalView;

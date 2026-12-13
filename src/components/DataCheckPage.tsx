import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { dataCheckWords, runDataCheck, type FindingKind } from '../lib/dataCheck';
import { URDU } from '../lib/autoTranslate';
import { isRtlLanguage, normalizeLanguage } from '../lib/languages';
import { loadWords } from '../lib/loadLanguage';
import type { Voucher } from '../types/accounting';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { TabHeader } from './TabHeader';

const PAGE = 50;

/** Lists entries that may be wrong. It only reads what the app has loaded; it saves and changes nothing. */
const DataCheckPage: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { business, allVouchers, allJournalEntries, products, stockMovements, payments, auditLogs, loadAuditLogs, invoiceTemplates, activeBusinessId } =
    useBook();
  const showDate = useFormatDate();
  const [limit, setLimit] = useState(PAGE);
  const [preview, setPreview] = useState<Voucher | null>(null);
  const lang = normalizeLanguage(business?.language);
  const [words, setWords] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    let current = true;
    setWords(lang === 'ur' ? URDU : null);
    if (lang !== 'en' && lang !== 'ur') void loadWords(lang).then((list) => current && setWords(list));
    return () => {
      current = false;
    };
  }, [lang]);
  const text = dataCheckWords(words);
  const currency = business?.currency || 'PKR';

  // The audit history tells an entry deleted on purpose from a lost one; it is only read when asked for.
  useEffect(() => loadAuditLogs(), [loadAuditLogs]);

  const findings = useMemo(
    () => runDataCheck({ allVouchers, allJournalEntries, products, stockMovements, payments, auditLogs }),
    [allVouchers, allJournalEntries, products, stockMovements, payments, auditLogs]
  );

  const counts = new Map<FindingKind, number>();
  findings.forEach((f) => counts.set(f.kind, (counts.get(f.kind) || 0) + 1));
  const amount = (n: number) => formatCurrency(n, currency);

  return (
    <div className="space-y-3">
      <TabHeader title="Data check" onBack={onBack} hero={null} />

      {/* This page translates itself (figures sit inside its sentences), so the automatic translation leaves it alone. */}
      <div className="space-y-3" data-no-translate="" dir={isRtlLanguage(lang) ? 'rtl' : 'ltr'} data-testid="data-check">
        <p data-testid="report-heading" className="bg-white border border-slate-200 rounded-2xl p-3 text-xs text-slate-700 leading-relaxed">
          {text.page('intro')}
        </p>

        {findings.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 flex flex-col items-center gap-2 text-center">
            <CheckCircle2 className="w-8 h-8 text-[#087C46]" />
            <p className="text-sm font-bold text-slate-800">{text.page('clear')}</p>
            <p className="text-xs text-slate-600 leading-relaxed">{text.page('checked')}</p>
          </div>
        ) : (
          <>
            <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <p className="text-sm font-bold text-slate-900">{text.page('total', { n: findings.length })}</p>
              <ul className="space-y-1">
                {[...counts].map(([kind, count]) => (
                  <li key={kind} className="flex justify-between gap-3 text-xs text-slate-700">
                    <span className="min-w-0 break-words">{text.title(kind)}</span>
                    <span className="font-bold font-mono-num">{count}</span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs font-semibold text-amber-900 leading-relaxed">
              {text.page('backup')}
            </p>
            <ul className="space-y-2">
              {findings.slice(0, limit).map((f) => {
                const info = text.describe(f, amount);
                const name = f.voucher?.partyName || f.item;
                return (
                  <li key={f.id} className="bg-white border border-amber-300 rounded-2xl p-3 space-y-2 text-start">
                    <p className="text-sm font-bold text-slate-900">{info.title}</p>
                    {(name || f.number || f.date) && (
                      <p className="flex flex-wrap gap-x-2 text-xs font-semibold text-[#003E6E] break-words">
                        {name && <bdi className="font-bold">{name}</bdi>}
                        {f.number && <bdi>{f.number}</bdi>}
                        {f.date && <bdi>{showDate(f.date)}</bdi>}
                      </p>
                    )}
                    <div>
                      <p className="text-[11px] font-bold text-slate-500">{text.page('what')}</p>
                      <p className="text-xs text-slate-800 leading-relaxed break-words">{info.what}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-500">{text.page('todo')}</p>
                      <ol className="list-decimal ps-5 space-y-1 text-xs text-slate-700 leading-relaxed break-words">
                        {info.steps.map((step) => (
                          <li key={step}>{step}</li>
                        ))}
                      </ol>
                    </div>
                    {f.voucher && (
                      <button
                        type="button"
                        onClick={() => setPreview(f.voucher || null)}
                        className="px-3 min-h-[36px] border border-[#087C46] text-[#087C46] rounded-xl text-xs font-semibold cursor-pointer hover:bg-emerald-50"
                      >
                        {text.open()}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {findings.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + PAGE)}
                className="w-full py-2.5 bg-white border border-slate-200 rounded-2xl text-xs font-semibold text-[#087C46] cursor-pointer"
              >
                {text.page('more', { n: findings.length - limit })}
              </button>
            )}
          </>
        )}
      </div>

      {preview && (
        <InvoicePreviewModal
          voucher={preview}
          business={business}
          payments={payments}
          templates={invoiceTemplates}
          uid={activeBusinessId}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
};

export default DataCheckPage;

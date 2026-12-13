import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { describeFinding, runDataCheck } from '../lib/dataCheck';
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
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';

  // The audit history tells an entry deleted on purpose from a lost one; it is only read when asked for.
  useEffect(() => loadAuditLogs(), [loadAuditLogs]);

  const findings = useMemo(
    () => runDataCheck({ allVouchers, allJournalEntries, products, stockMovements, payments, auditLogs }),
    [allVouchers, allJournalEntries, products, stockMovements, payments, auditLogs]
  );

  return (
    <div className="space-y-3">
      <TabHeader title="Data check" onBack={onBack} hero={null} />

      {/* Written in both languages here, so the automatic translation leaves it alone. */}
      <div className="space-y-3" data-no-translate={ur ? '' : undefined} dir={ur ? 'rtl' : undefined} data-testid="data-check">
        <p data-testid="report-heading" className="bg-white border border-slate-200 rounded-2xl p-3 text-xs text-slate-700 leading-relaxed">
          {ur
            ? 'یہ صفحہ صرف پڑھتا ہے، کچھ تبدیل نہیں کرتا۔ یہاں وہ اندراج دکھائے جاتے ہیں جو غلط ہو سکتے ہیں۔ یہ ہر غلطی نہیں پکڑ سکتا۔ اگر ایپ ابھی لوڈ ہو رہی ہو یا انٹرنیٹ بند ہو تو کچھ دیر بعد دوبارہ دیکھیں۔'
            : 'This page only reads; it changes nothing. It lists entries that may be wrong, and it cannot catch every mistake. If the app is still loading or you are offline, look again after a moment.'}
        </p>

        {findings.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 flex flex-col items-center gap-2 text-center text-sm text-slate-600">
            <CheckCircle2 className="w-8 h-8 text-[#087C46]" />
            {ur ? 'چیک کرنے کے لیے کچھ نہیں ملا۔' : 'Nothing to check was found.'}
          </div>
        ) : (
          <>
            <p className="px-1 text-xs font-bold text-slate-600">
              {ur ? `چیک کرنے والے اندراج: ${findings.length}` : `To check: ${findings.length}`}
            </p>
            <ul className="space-y-2">
              {findings.slice(0, limit).map((f) => {
                const words = describeFinding(f, ur, (n) => formatCurrency(n, currency));
                return (
                  <li key={f.id} className="bg-white border border-amber-300 rounded-2xl p-3 space-y-1.5 text-start">
                    <p className="text-sm font-bold text-slate-900">{words.title}</p>
                    {(f.number || f.date) && (
                      <p className="text-xs font-semibold text-[#003E6E] break-words">
                        <bdi>{f.number}</bdi>
                        {f.date && <> · <bdi>{showDate(f.date)}</bdi></>}
                        {f.voucher?.partyName && <> · <bdi>{f.voucher.partyName}</bdi></>}
                      </p>
                    )}
                    <p className="text-xs text-slate-700 leading-relaxed break-words">{words.why}</p>
                    <p className="text-[11px] text-slate-500">{words.open}</p>
                    {f.voucher && (
                      <button
                        type="button"
                        onClick={() => setPreview(f.voucher || null)}
                        className="px-3 min-h-[36px] border border-[#087C46] text-[#087C46] rounded-xl text-xs font-semibold cursor-pointer hover:bg-emerald-50"
                      >
                        {ur ? 'اندراج کھولیں' : 'Open entry'}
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
                {ur ? `مزید دکھائیں (${findings.length - limit} باقی)` : `Show more (${findings.length - limit} left)`}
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

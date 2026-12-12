import React, { useEffect, useState } from 'react';
import { useBackToClose } from '../lib/useBackToClose';
import { Copy, MessageCircle } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { buildPortalSnapshot, PORTAL_VALID_DAYS } from '../lib/portal';
import { messageUrl } from '../lib/messageTemplates';
import { getPortalLink, publishPortalLink, stopPortalLink, type PortalLinkInfo } from '../services/firestoreService';
import { todayISO } from '../types/accounting';
import type { Account } from '../types/accounting';
import { PopupHeader } from './EntryScreen';

/** Make, refresh or stop the private statement link of one customer. */
export const PortalLinkModal: React.FC<{ account: Account; onClose: () => void }> = ({ account, onClose }) => {
  const { activeBusinessId, business, journalEntries, vouchers, installmentPlans } = useBook();
  const formatDate = useFormatDate();
  const ur = business?.language === 'ur';
  useBackToClose(onClose);
  const [link, setLink] = useState<PortalLinkInfo | null | undefined>(undefined);
  const [validDays, setValidDays] = useState<number>(90);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    getPortalLink(activeBusinessId, account.id)
      .then((l) => alive && setLink(l))
      .catch((err) => {
        if (!alive) return;
        setLink(null);
        setNote({ kind: 'err', text: getFriendlyErrorMessage(err, 'Could not check the link.') });
      });
    return () => {
      alive = false;
    };
  }, [activeBusinessId, account.id]);

  const expired = Boolean(link && link.expiresAt.getTime() <= Date.now());
  const url = link && !expired ? `${window.location.origin}/portal/${link.token}` : '';

  const publish = async (days: number, keep: boolean) => {
    if (!business) return;
    setBusy(true);
    setNote(null);
    try {
      const snapshot = buildPortalSnapshot({ account, business, journalEntries, vouchers, plans: installmentPlans, today: todayISO() });
      const made = await publishPortalLink(activeBusinessId, { accountId: account.id, snapshot, validDays: days, existing: keep ? link : null });
      setLink(made);
      setNote({ kind: 'ok', text: keep ? (ur ? 'لنک کا ڈیٹا تازہ ہو گیا۔' : 'The link now shows the latest statement.') : ur ? 'لنک بن گیا۔' : 'Link created.' });
    } catch (err) {
      setNote({ kind: 'err', text: getFriendlyErrorMessage(err, 'Could not save the link. Please try again.') });
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!link) return;
    if (!window.confirm(ur ? 'لنک بند کریں؟ پرانا لنک فوراً کام کرنا چھوڑ دے گا۔' : 'Stop sharing? The old link stops working at once.')) return;
    setBusy(true);
    setNote(null);
    try {
      await stopPortalLink(activeBusinessId, account.id, link.token);
      setLink(null);
      setNote({ kind: 'ok', text: ur ? 'شیئرنگ بند ہو گئی۔' : 'Sharing stopped.' });
    } catch (err) {
      setNote({ kind: 'err', text: getFriendlyErrorMessage(err, 'Could not stop sharing. Please try again.') });
    } finally {
      setBusy(false);
    }
  };

  const message = ur
    ? `السلام علیکم ${account.name}، آپ کا حساب یہاں دیکھیں: ${url} — ${business?.businessName || ''}`
    : `Assalam o Alaikum ${account.name}, you can see your account statement here: ${url} — ${business?.businessName || ''}`;

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center sm:p-4">
      <div role="dialog" aria-label="Customer statement link" className="bg-white w-full max-w-md sm:rounded-xl overflow-hidden shadow-2xl max-h-[100dvh] overflow-y-auto">
        <PopupHeader title={ur ? 'گاہک کا اسٹیٹمنٹ لنک' : 'Customer Statement Link'} subtitle={account.name} onClose={onClose} />
        <div className="p-4 space-y-3 text-sm">
          <p className="text-slate-600">
            {ur
              ? 'اس لنک سے گاہک بغیر لاگ اِن کیے اپنا حساب (بقایا اور لین دین) دیکھ سکتا ہے۔ لنک پر صرف اسی گاہک کا حساب ہوتا ہے، آپ کے کاروبار کا اور کچھ نہیں۔'
              : 'With this link the customer can see their own account (balance and entries) without signing in. The page holds only this customer\'s statement, nothing else of your business.'}
          </p>
          {link === undefined && <p className="text-slate-500">{ur ? 'دیکھ رہے ہیں…' : 'Checking…'}</p>}

          {link !== undefined && !url && (
            <div className="space-y-3">
              {expired && <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded p-2 text-xs">{ur ? 'پرانا لنک ختم ہو چکا ہے۔ نیا بنائیں۔' : 'The old link has expired. Make a new one.'}</p>}
              <label className="block text-xs font-semibold text-slate-600">
                {ur ? 'لنک کتنے دن چلے' : 'Link works for'}
                <select value={validDays} onChange={(e) => setValidDays(Number(e.target.value))} aria-label="Link works for" className="mt-1 w-full border border-slate-300 rounded px-2 py-2 font-normal text-slate-900">
                  {PORTAL_VALID_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d} {ur ? 'دن' : 'days'}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={busy} onClick={() => void publish(validDays, false)} className="w-full px-4 py-2.5 rounded-md bg-[#087C46] text-white font-semibold disabled:opacity-50 cursor-pointer">
                {busy ? (ur ? 'بن رہا ہے…' : 'Creating…') : ur ? 'لنک بنائیں' : 'Create link'}
              </button>
            </div>
          )}

          {url && link && (
            <div className="space-y-3">
              <input readOnly value={url} aria-label="Statement link" onFocus={(e) => e.currentTarget.select()} className="w-full border border-slate-300 rounded px-2 py-2 text-xs font-mono bg-slate-50" dir="ltr" />
              <p className="text-xs text-slate-500">
                {ur ? 'یہ لنک چلتا ہے' : 'Works until'} {formatDate(link.expiresAt.toISOString().slice(0, 10))}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(url).then(() => setNote({ kind: 'ok', text: ur ? 'لنک کاپی ہو گیا۔' : 'Link copied.' })).catch(() => setNote({ kind: 'err', text: 'Clipboard permission is unavailable in this browser.' }))}
                  className="px-3 py-2 rounded-md border border-slate-300 font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-4 h-4" /> {ur ? 'کاپی' : 'Copy'}
                </button>
                <a href={messageUrl('whatsapp', account.whatsappNumber || account.phone, message)} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-md bg-[#25D366] text-white font-semibold flex items-center gap-1.5">
                  <MessageCircle className="w-4 h-4" /> WhatsApp
                </a>
                <button type="button" disabled={busy} onClick={() => void publish(validDays, true)} className="px-3 py-2 rounded-md border border-slate-300 font-semibold disabled:opacity-50 cursor-pointer">
                  {ur ? 'ڈیٹا تازہ کریں' : 'Update now'}
                </button>
                <button type="button" disabled={busy} onClick={() => void stop()} className="px-3 py-2 rounded-md border border-red-300 text-red-700 font-semibold disabled:opacity-50 cursor-pointer">
                  {ur ? 'شیئرنگ بند کریں' : 'Stop sharing'}
                </button>
              </div>
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                {ur
                  ? 'جس کے پاس یہ لنک ہو وہ اس گاہک کا حساب دیکھ سکتا ہے۔ اسے عام جگہ پر نہ لگائیں۔ لنک پر جو حساب ہے وہ آخری بار "ڈیٹا تازہ کریں" یا لنک بنانے کے وقت کا ہے، اپنے آپ نہیں بدلتا۔'
                  : 'Anyone who has this link can see this customer\'s statement, so send it only to the customer. The page shows the statement as of the last time you created or pressed "Update now"; it does not change by itself.'}
              </p>
            </div>
          )}
          {note && <p className={note.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'}>{note.text}</p>}
        </div>
      </div>
    </div>
  );
};

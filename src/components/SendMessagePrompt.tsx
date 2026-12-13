import React, { useState } from 'react';
import { BackCloses } from '../lib/useBackToClose';
import { say } from '../lib/say';
import { FileDown, MessageCircle, MessageSquare, Share2 } from 'lucide-react';
import { PendingMessage, useBook, useFormatDate } from '../context/BookContext';
import {
  documentTemplateKey,
  documentValues,
  fillTemplate,
  MessageMode,
  messageUrl,
  templateText,
  voucherTemplateKey,
  voucherValues,
} from '../lib/messageTemplates';

/**
 * "Send message after saving". A website cannot send by itself: it opens WhatsApp or the SMS app
 * with the message ready, and the user presses send there.
 */
export const SendMessagePrompt: React.FC<{ pending: PendingMessage }> = ({ pending }) => {
  const { business, accounts, accountsWithBalances, messageSettings, closeMessage, payments, invoiceTemplates } = useBook();
  const formatDate = useFormatDate();
  const ur = business?.language === 'ur';
  const [edited, setEdited] = useState<string | null>(null);

  const entry = 'voucher' in pending ? pending.voucher : pending.document;
  const party = accounts.find((a) => a.id === entry.partyAccountId);
  const balance = accountsWithBalances.find((a) => a.id === entry.partyAccountId);
  const key =
    'voucher' in pending ? voucherTemplateKey(pending.voucher.voucherType) : documentTemplateKey(pending.document.docType);
  if (!key) return null;

  // Follows the live balance until the user types their own text.
  const text =
    edited ??
    fillTemplate(
      templateText(messageSettings, key),
      'voucher' in pending
        ? voucherValues(pending.voucher, business, balance, formatDate)
        : documentValues(pending.document, business, balance, formatDate)
    );
  const phone = party?.whatsappNumber || party?.phone || entry.customerPhone || '';
  const canShare = typeof navigator.share === 'function';

  const send = (mode: MessageMode) => {
    if (mode === 'share') {
      // Closing the share sheet is not an error.
      if (canShare) void navigator.share({ text }).then(closeMessage, () => undefined);
      else void navigator.clipboard.writeText(text).then(closeMessage, () => undefined);
      return;
    }
    window.open(messageUrl(mode, mode === 'sms' ? party?.phone || phone : phone, text), '_blank', 'noopener');
    closeMessage();
  };

  // The bill itself as a file, where the device can share files. The message goes with it as its caption.
  const canSharePdf =
    'voucher' in pending &&
    Boolean(navigator.canShare?.({ files: [new File(['%PDF'], 'bill.pdf', { type: 'application/pdf' })] }));
  const sharePdf = async () => {
    if (!('voucher' in pending)) return;
    const { voucher } = pending;
    const template = invoiceTemplates.find((t) => t.id === (voucher.templateId || business?.defaultTemplateId));
    const paid = payments.filter((p) => p.voucherId === voucher.id || p.linkedVoucherId === voucher.id);
    // Loaded on demand, so the PDF code is not part of the app's first download.
    const { exportInvoicePDF } = await import('../lib/exportUtils');
    await exportInvoicePDF(voucher, business, paid, template, async (file) => {
      try {
        await navigator.share({ files: [file], title: voucher.voucherNumber, text });
      } catch (error) {
        // Closing the share sheet keeps this box open; if the phone refuses the file, it is downloaded.
        if ((error as { name?: string })?.name === 'AbortError') return;
        await exportInvoicePDF(voucher, business, paid, template);
      }
      closeMessage();
    });
  };

  const modes: { mode: MessageMode; label: string; icon: React.ReactNode }[] = [
    { mode: 'whatsapp', label: 'WhatsApp', icon: <MessageCircle className="w-4 h-4" /> },
    { mode: 'sms', label: 'SMS', icon: <MessageSquare className="w-4 h-4" /> },
    {
      mode: 'share',
      label: canShare ? (ur ? 'شیئر' : 'Share') : ur ? 'کاپی' : 'Copy',
      icon: <Share2 className="w-4 h-4" />,
    },
  ];
  // The chosen mode comes first and stands out.
  modes.sort((a, b) => Number(b.mode === messageSettings.mode) - Number(a.mode === messageSettings.mode));

  return (
    <div className="fixed inset-0 z-[75] bg-black/50 flex items-end sm:items-center justify-center p-3 no-print">
      <BackCloses close={closeMessage} />
      <div role="dialog" aria-label="Send message" className="bg-white rounded-xl w-full max-w-md shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="p-4 space-y-2">
          <h3 className="text-base font-bold text-slate-900">
            {ur ? 'پیغام بھیجیں؟' : 'Send message?'} — {entry.partyName}
          </h3>
          <p className="text-xs text-slate-500" dir="auto">
            {phone || (ur ? 'نمبر محفوظ نہیں: ایپ میں رابطہ چنیں' : 'No number saved: pick the contact in the app')}
          </p>
          <textarea
            value={text}
            onChange={(e) => setEdited(e.target.value)}
            rows={8}
            dir="auto"
            aria-label="Message"
            className="w-full border border-slate-300 rounded p-2 text-sm text-slate-900"
          />
          <div className="grid grid-cols-3 gap-2">
            {modes.map(({ mode, label, icon }, index) => (
              <button
                key={mode}
                type="button"
                onClick={() => send(mode)}
                className={`min-h-[44px] rounded-md text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  index === 0 ? 'bg-[#087C46] text-white' : 'border border-slate-300 text-slate-700'
                }`}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>
          {canSharePdf && (
            <button
              type="button"
              onClick={() => void sharePdf().catch(() => window.alert(say('The PDF could not be made. Please try again.')))}
              className="w-full min-h-[44px] rounded-md text-sm font-bold flex items-center justify-center gap-1.5 border border-slate-300 text-slate-700 cursor-pointer"
            >
              <FileDown className="w-4 h-4" />
              {ur ? 'پی ڈی ایف شیئر کریں' : 'Share PDF'}
            </button>
          )}
          <button type="button" onClick={closeMessage} className="w-full min-h-[40px] text-sm font-semibold text-slate-600 cursor-pointer">
            {ur ? 'ابھی نہیں' : 'Not now'}
          </button>
        </div>
      </div>
    </div>
  );
};

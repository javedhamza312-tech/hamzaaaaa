import React, { useRef, useState } from 'react';
import { BackCloses } from '../lib/useBackToClose';
import { ChevronRight } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { PopupHeader } from './EntryScreen';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import {
  DEFAULT_TEMPLATES,
  fillTemplate,
  MAX_TEMPLATE_LENGTH,
  MESSAGE_TAGS,
  MessageMode,
  MessageSettings,
  TEMPLATE_KEYS,
  TEMPLATE_LABELS,
  TemplateKey,
  templateText,
} from '../lib/messageTemplates';
import { saveMessageSettings } from '../services/firestoreService';
import { todayISO } from '../types/accounting';

/** Book Keeper's "Miscellaneous" page: send-after-saving, message mode and the message templates. */
export const MiscSettings: React.FC = () => {
  const { activeBusinessId, business, can, messageSettings } = useBook();
  const formatDate = useFormatDate();
  const ur = business?.language === 'ur';
  const mayEdit = can('manageBusiness');

  const [editing, setEditing] = useState<TemplateKey | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const textRef = useRef<HTMLTextAreaElement>(null);

  const save = async (changes: Partial<MessageSettings>) => {
    if (!activeBusinessId) return;
    setError('');
    setSaved('');
    try {
      await saveMessageSettings(activeBusinessId, { ...messageSettings, ...changes });
      setSaved(ur ? 'محفوظ ہو گیا۔' : 'Saved.');
    } catch (problem) {
      setError(getFriendlyErrorMessage(problem, 'Could not save. Please try again.'));
    }
  };

  const open = (key: TemplateKey) => {
    setDraft(templateText(messageSettings, key));
    setEditing(key);
  };

  const finish = () => {
    if (!editing) return;
    const templates = { ...messageSettings.templates };
    // The built-in text is not stored, so it keeps improving with the app.
    if (!draft.trim() || draft === DEFAULT_TEMPLATES[editing]) delete templates[editing];
    else templates[editing] = draft;
    setEditing(null);
    void save({ templates });
  };

  const insert = (tag: string) => {
    const box = textRef.current;
    const text = `%%${tag}%%`;
    const at = box ? box.selectionStart : draft.length;
    const end = box ? box.selectionEnd : draft.length;
    setDraft((draft.slice(0, at) + text + draft.slice(end)).slice(0, MAX_TEMPLATE_LENGTH));
    window.requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(at + text.length, at + text.length);
    });
  };

  const sample: Record<string, string> = {
    company: business?.businessName || 'My Business',
    phone: business?.phone || '0300 1234567',
    name: 'Ali Traders',
    number: 'INV-0001',
    date: formatDate(todayISO()),
    due: formatDate(todayISO()),
    amount: `${business?.currency || 'PKR'} 1,000.00`,
    paid: `${business?.currency || 'PKR'} 400.00`,
    balance: `${business?.currency || 'PKR'} 600.00`,
    outstanding: `${business?.currency || 'PKR'} 600.00 Dr`,
    narration: 'Delivery by Monday',
    item: '• Prayer Mat (2 Pcs × 500.00) = 1,000.00',
  };

  const row = 'w-full min-h-[54px] px-4 flex items-center justify-between gap-3 text-start text-sm font-semibold text-slate-900';

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-2 rounded-xl">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="bg-emerald-50 border border-emerald-200 text-[#087C46] text-xs font-semibold px-4 py-2 rounded-xl">
          {saved}
        </p>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm divide-y divide-slate-100">
        <div className={row}>
          <span>{ur ? 'لین دین محفوظ کرنے کے بعد پیغام بھیجیں؟' : 'Send message after saving transaction?'}</span>
          <button
            type="button"
            role="switch"
            aria-checked={messageSettings.sendAfterSave}
            aria-label="Send message after saving transaction"
            disabled={!mayEdit}
            onClick={() => void save({ sendAfterSave: !messageSettings.sendAfterSave })}
            dir="ltr"
            className={`w-14 h-8 rounded-full p-1 shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              messageSettings.sendAfterSave ? 'bg-[#087C46]' : 'bg-slate-300'
            }`}
          >
            <span
              className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                messageSettings.sendAfterSave ? 'translate-x-6' : ''
              }`}
            />
          </button>
        </div>
        <label className={row}>
          <span>{ur ? 'پیغام کا طریقہ' : 'Message mode'}</span>
          <select
            value={messageSettings.mode}
            disabled={!mayEdit}
            onChange={(e) => void save({ mode: e.target.value as MessageMode })}
            className="border border-slate-300 rounded-xl px-2 py-2 text-sm bg-white font-normal"
          >
            <option value="whatsapp">WhatsApp</option>
            <option value="sms">SMS</option>
            <option value="share">{ur ? 'ہر بار ایپ چنیں' : 'Choose app each time'}</option>
          </select>
        </label>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm divide-y divide-slate-100">
        {TEMPLATE_KEYS.map((key) => (
          <button key={key} type="button" onClick={() => open(key)} className={`${row} cursor-pointer hover:bg-slate-50`}>
            <span>{TEMPLATE_LABELS[key][ur ? 1 : 0]}</span>
            <ChevronRight className="w-5 h-5 text-slate-400 rtl:rotate-180" />
          </button>
        ))}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 overflow-y-auto">
          <BackCloses close={() => setEditing(null)} />
          <div role="dialog" aria-label={TEMPLATE_LABELS[editing][0]} className="bg-white rounded-xl w-full max-w-md shadow-xl my-auto overflow-hidden">
            <PopupHeader title={TEMPLATE_LABELS[editing][ur ? 1 : 0]} onClose={() => setEditing(null)} />
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-600">
                {ur
                  ? 'نیچے والے ٹیگ دبا کر پیغام میں شامل کریں:'
                  : 'You can customize the message with these tags. Tap one to add it:'}
              </p>
              <div className="flex flex-wrap gap-1.5" dir="ltr">
                {MESSAGE_TAGS.map(([tag, meaning]) => (
                  <button
                    key={tag}
                    type="button"
                    disabled={!mayEdit}
                    onClick={() => insert(tag)}
                    title={meaning}
                    className="px-2 py-1 rounded-xl border border-slate-200 bg-slate-50 text-[11px] text-slate-700 cursor-pointer"
                  >
                    <span className="font-mono font-semibold">%%{tag}%%</span> {meaning}
                  </button>
                ))}
              </div>
              <textarea
                ref={textRef}
                value={draft}
                readOnly={!mayEdit}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={MAX_TEMPLATE_LENGTH}
                rows={7}
                aria-label="Message text"
                dir="auto"
                className="w-full border border-slate-300 rounded-xl p-2 text-sm text-slate-900"
              />
              <div>
                <div className="text-[11px] font-semibold text-slate-500 mb-1">{ur ? 'نمونہ' : 'Preview'}</div>
                <p dir="auto" className="bg-emerald-50 rounded-xl p-2 text-xs whitespace-pre-wrap max-h-36 overflow-y-auto">
                  {fillTemplate(draft, sample)}
                </p>
              </div>
              {mayEdit && (
                <button
                  type="button"
                  onClick={() => setDraft(DEFAULT_TEMPLATES[editing])}
                  className="text-xs font-semibold text-[#087C46] underline cursor-pointer"
                >
                  {ur ? 'اصل پیغام واپس لائیں' : 'Reset to default'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 p-3 border-t border-slate-200">
              <button type="button" onClick={() => setEditing(null)} className="min-h-[44px] rounded-full bg-slate-200 text-sm font-bold cursor-pointer">
                {ur ? 'منسوخ' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={finish}
                disabled={!mayEdit}
                className="min-h-[44px] rounded-full bg-[#087C46] text-white text-sm font-bold cursor-pointer disabled:opacity-50"
              >
                {ur ? 'ٹھیک ہے' : 'Ok'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { useBook } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { BudgetLevel, cleanLimits, computeBudgetLines, isBudgetable } from '../lib/budgets';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { saveBudgetLimits } from '../services/firestoreService';
import { todayISO } from '../types/accounting';
import { NumericInput } from './NumericInput';

const BAR: Record<BudgetLevel, string> = { ok: 'bg-emerald-500', near: 'bg-amber-500', over: 'bg-red-600' };
const TEXT: Record<BudgetLevel, string> = { ok: 'text-slate-600', near: 'text-amber-700', over: 'text-red-700' };

/** Monthly spending limit per expense account, with this month's spending next to it. */
export const BudgetsPanel: React.FC = () => {
  const { activeBusinessId, business, accounts, journalEntries, budgetSettings, can } = useBook();
  const ur = business?.language === 'ur';
  const currency = business?.currency || 'PKR';
  const mayEdit = can('manageBusiness');
  const month = todayISO().slice(0, 7);

  const expenseAccounts = useMemo(
    () => accounts.filter((a) => isActiveAccount(a) && isBudgetable(a)).sort((a, b) => a.name.localeCompare(b.name)),
    [accounts]
  );
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Show what is saved; typing is kept until it is saved or the saved limits change.
  useEffect(() => {
    setDraft(Object.fromEntries(Object.entries(budgetSettings.limits).map(([id, n]) => [id, String(n)])));
  }, [budgetSettings.limits]);

  const draftLimits = useMemo(() => {
    const raw: Record<string, number> = {};
    for (const [id, text] of Object.entries(draft)) raw[id] = Number(text);
    return cleanLimits(raw, accounts);
  }, [draft, accounts]);
  const lineById = useMemo(
    () => new Map(computeBudgetLines({ accounts, journalEntries, limits: draftLimits, month }).map((l) => [l.accountId, l])),
    [accounts, journalEntries, draftLimits, month]
  );
  const changed = JSON.stringify(draftLimits) !== JSON.stringify(cleanLimits(budgetSettings.limits, accounts));

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await saveBudgetLimits(activeBusinessId, draftLimits, accounts);
      setMessage({ kind: 'ok', text: ur ? 'حدیں محفوظ ہو گئیں۔' : 'Limits saved.' });
    } catch (err) {
      setMessage({ kind: 'err', text: getFriendlyErrorMessage(err, 'Could not save the limits. Please try again.') });
    } finally {
      setSaving(false);
    }
  };

  if (expenseAccounts.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 text-sm text-slate-600">
        {ur ? 'ابھی کوئی خرچ کھاتہ نہیں ہے۔' : 'There are no expense accounts yet.'}
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-4 text-sm max-w-2xl">
      <p className="text-slate-600">
        {ur
          ? 'ہر خرچ کھاتے کی ماہانہ حد لکھیں۔ خرچ حد کے 80٪ تک پہنچے تو ہوشیار کیا جاتا ہے، حد پار ہو تو لال نشان آتا ہے۔ خالی چھوڑیں تو اس پر کوئی حد نہیں۔'
          : 'Set a monthly limit for each expense account. You are warned at 80% of the limit and flagged in red when it is passed. Leave it empty for no limit.'}
      </p>
      <ul className="divide-y divide-slate-100">
        {expenseAccounts.map((a) => {
          const line = lineById.get(a.id);
          return (
            <li key={a.id} className="py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-slate-800 truncate">{a.name}</span>
                <NumericInput
                  value={draft[a.id] ?? ''}
                  onValueChange={(raw) => setDraft((d) => ({ ...d, [a.id]: raw }))}
                  disabled={!mayEdit}
                  placeholder={ur ? 'حد' : 'Limit'}
                  aria-label={`${a.name} ${ur ? 'ماہانہ حد' : 'monthly limit'}`}
                  className="w-32 border border-slate-300 rounded-xl px-2 py-1.5 text-end font-mono-num disabled:bg-slate-50"
                />
              </div>
              {line && (
                <div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className={`h-full ${BAR[line.level]}`} style={{ width: `${Math.min(100, Math.round(line.ratio * 100))}%` }} />
                  </div>
                  <p className={`text-xs mt-1 ${TEXT[line.level]}`}>
                    {ur ? 'اس مہینے خرچ' : 'Spent this month'}: {formatCurrency(line.spent, currency)} / {formatCurrency(line.limit, currency)} (
                    {Math.round(line.ratio * 100)}%)
                    {line.level === 'over' && (ur ? ' — حد پار' : ' — over the limit')}
                    {line.level === 'near' && (ur ? ' — حد کے قریب' : ' — close to the limit')}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {mayEdit ? (
        <button
          type="button"
          disabled={saving || !changed}
          onClick={() => void save()}
          className="px-4 py-2.5 rounded-xl bg-[#087C46] text-white font-semibold disabled:opacity-50 cursor-pointer"
        >
          {saving ? (ur ? 'محفوظ ہو رہا ہے…' : 'Saving…') : ur ? 'حدیں محفوظ کریں' : 'Save limits'}
        </button>
      ) : (
        <p className="text-xs text-slate-500">{ur ? 'حدیں صرف کاروبار کا انتظام کرنے والے بدل سکتے ہیں۔' : 'Only people who manage the business can change the limits.'}</p>
      )}
      {message && <p className={message.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'}>{message.text}</p>}
    </div>
  );
};

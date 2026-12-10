import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { formatCurrency, formatNumber } from '../lib/accountingEngine';
import type { BalanceSheet, BalanceSheetGroup } from '../lib/balanceSheet';

export const BalanceSheetView: React.FC<{ sheet: BalanceSheet; currency: string }> = ({ sheet, currency }) => {
  const { openAccount } = useBook();
  const [closed, setClosed] = useState<string[]>([]);

  const renderGroup = (g: BalanceSheetGroup) => {
    const open = !closed.includes(g.key);
    return (
      <div key={g.key} className="border-b border-slate-100 last:border-b-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setClosed((prev) => (open ? [...prev, g.key] : prev.filter((k) => k !== g.key)))}
          className="w-full flex items-center gap-2 px-3 py-2.5 text-start cursor-pointer hover:bg-slate-50"
        >
          <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition ${open ? '' : '-rotate-90'}`} />
          <span className="flex-1 min-w-0 text-sm font-bold text-[#087C46]">{g.title}</span>
          <span className="text-sm font-bold font-mono-num text-slate-900">{formatNumber(g.total)}</span>
        </button>
        {open && (
          <ul className="pb-1.5">
            {g.lines.map((line) => {
              const row = (
                <>
                  <span className="flex-1 min-w-0 break-words text-sm text-slate-700">{line.name}</span>
                  <span className={`text-sm font-mono-num ${line.amount < 0 ? 'text-red-600' : 'text-slate-700'}`}>
                    {formatNumber(line.amount)}
                  </span>
                </>
              );
              const rowClass = 'w-full flex items-start gap-3 ps-9 pe-3 py-1.5 text-start';
              return (
                <li key={line.accountId || line.name}>
                  {line.accountId ? (
                    <button
                      type="button"
                      onClick={() => openAccount(line.accountId as string)}
                      className={`${rowClass} cursor-pointer hover:bg-emerald-50`}
                    >
                      {row}
                    </button>
                  ) : (
                    <div className={rowClass}>{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  const heading = (title: string) => (
    <h4 className="bg-[#087C46] text-white text-sm font-bold px-3 py-2">{title}</h4>
  );
  const subHeading = (title: string) => (
    <h5 className="bg-slate-100 text-[11px] font-bold uppercase tracking-wide text-slate-600 px-3 py-1.5">{title}</h5>
  );
  const totalLine = (label: string, amount: number) => (
    <div className="mt-auto flex items-center justify-between gap-3 border-t-2 border-slate-300 bg-emerald-50 px-3 py-3">
      <span className="text-sm font-bold text-slate-900">{label}</span>
      <span className="text-base font-bold font-mono-num text-slate-900">{formatCurrency(amount, currency)}</span>
    </div>
  );
  const empty = <p className="px-3 py-4 text-sm text-slate-500">Nothing to show</p>;
  const card = (label: string, amount: number) => (
    <div className="bg-white border border-slate-200 rounded-2xl px-3 py-2 min-w-0">
      <div className="text-[11px] font-semibold text-slate-500">{label}</div>
      <div className="text-sm sm:text-lg font-bold font-mono-num text-slate-900 break-words">{formatNumber(amount)}</div>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {card('Assets', sheet.totalAssets)}
        {card('Liabilities', sheet.totalLiabilities)}
        {card('Equity', sheet.totalEquity)}
      </div>

      {sheet.difference === 0 ? (
        <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-2xl px-3 py-2 text-sm font-semibold text-[#087C46]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          Balanced: Assets = Liabilities + Equity
        </div>
      ) : (
        <div role="alert" className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-2xl px-3 py-2 text-sm text-red-700">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Not balanced: difference of {formatCurrency(sheet.difference, currency)}. Check the Trial Balance for an entry
            whose debit and credit do not match.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch">
        <section aria-label="Assets" className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
          {heading('Assets')}
          {sheet.assets.length ? sheet.assets.map(renderGroup) : empty}
          {totalLine('Total Assets', sheet.totalAssets)}
        </section>

        <section
          aria-label="Liabilities and Equity"
          className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col"
        >
          {heading('Liabilities & Equity')}
          {subHeading('Liabilities')}
          {sheet.liabilities.length ? sheet.liabilities.map(renderGroup) : empty}
          {subHeading("Owner's Equity")}
          {sheet.equity.length ? sheet.equity.map(renderGroup) : empty}
          {totalLine('Total Liabilities & Equity', sheet.totalLiabilitiesAndEquity)}
        </section>
      </div>
    </div>
  );
};

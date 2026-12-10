import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { formatNumber } from '../lib/accountingEngine';
import type { Statement } from '../lib/statements';
import { AccountLink } from './AccountLink';
import { LIST_ROW_LAZY } from './TabHeader';

/** How the columns of a report are to be shown. Numbers are column positions. */
export interface ReportLayout {
  /** The column that names the row; the heading of its card on phones. */
  name: number;
  /** The column shown large at the end of the card on phones. */
  amount?: number;
  /** Columns that hold figures: aligned to the end. */
  numeric?: number[];
  /** Column whose value splits the rows into folding groups. */
  group?: number;
  /** A totals line under the table, one text per column. */
  footer?: string[];
}

/** The totals of a report as cards; the last one is the headline. */
export const SummaryCards: React.FC<{ items: Array<[string, string]> }> = ({ items }) => (
  <div className="grid grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2">
    {items.map(([label, value], i) => {
      const headline = i === items.length - 1;
      // An odd card out takes the whole row on phones.
      const wide = headline && items.length % 2 === 1 ? 'col-span-2 lg:col-span-1' : '';
      return (
        <div
          key={label}
          className={`min-w-0 rounded-2xl border px-3 py-2 ${wide} ${
            headline ? 'bg-[#087C46] border-[#087C46] text-white' : 'bg-white border-slate-200 text-slate-900'
          }`}
        >
          <div className={`text-[11px] font-semibold ${headline ? 'text-emerald-100' : 'text-slate-500'}`}>{label}</div>
          <div className="text-sm sm:text-lg font-bold font-mono-num break-words">{value}</div>
        </div>
      );
    })}
  </div>
);

const PAGE = 150;

const Cell: React.FC<{ value: string | number }> = ({ value }) =>
  typeof value === 'string' ? <AccountLink name={value} /> : <>{value}</>;

export const ReportTable: React.FC<{
  columns: string[];
  rows: (string | number)[][];
  layout: ReportLayout;
  empty: string;
}> = ({ columns, rows, layout, empty }) => {
  const [closed, setClosed] = useState<string[]>([]);
  // Thousands of rows at once freeze phones; exports still hold everything.
  const [limit, setLimit] = useState(PAGE);
  const numeric = new Set(layout.numeric || []);

  if (rows.length === 0) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">{empty}</div>;
  }

  const groups: Array<{ title: string; rows: (string | number)[][] }> = [];
  for (const row of rows.slice(0, limit)) {
    const title = layout.group === undefined ? '' : String(row[layout.group]);
    const found = groups.find((g) => g.title === title);
    if (found) found.rows.push(row);
    else groups.push({ title, rows: [row] });
  }
  const shown = columns.map((_, i) => i).filter((i) => i !== layout.group);
  const toggle = (title: string) =>
    setClosed((prev) => (prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title]));

  const groupButton = (title: string, count: number) => (
    <button
      type="button"
      aria-expanded={!closed.includes(title)}
      onClick={() => toggle(title)}
      className="w-full flex items-center gap-2 px-3 py-2 text-start text-sm font-bold text-[#087C46] cursor-pointer"
    >
      <ChevronDown className={`w-4 h-4 text-slate-400 transition ${closed.includes(title) ? '-rotate-90' : ''}`} />
      <span className="flex-1 min-w-0">{title}</span>
      <span className="text-xs text-slate-500 font-semibold">{count}</span>
    </button>
  );

  const card = (row: (string | number)[], key: number) => {
    const details = shown.filter((i) => i !== layout.name && i !== layout.amount);
    const text = details.filter((i) => !numeric.has(i) && row[i] !== '-' && row[i] !== '');
    const figures = details.filter((i) => numeric.has(i) && row[i] !== '-');
    return (
      <li key={key} className={`px-3 py-2.5 ${LIST_ROW_LAZY}`}>
        <div className="flex items-start gap-3">
          <span dir="auto" className="flex-1 min-w-0 break-words text-sm font-semibold text-slate-900">
            <Cell value={row[layout.name]} />
          </span>
          {layout.amount !== undefined && (
            <span className="shrink-0 text-end">
              <span className="block text-sm font-bold font-mono-num text-slate-900">{row[layout.amount]}</span>
              <span className="block text-[10px] text-slate-500">{columns[layout.amount]}</span>
            </span>
          )}
        </div>
        {text.length > 0 && (
          <div className="text-[11px] text-slate-500 break-words">
            {text.map((i, n) => (
              <React.Fragment key={i}>
                {n > 0 && ' · '}
                <Cell value={row[i]} />
              </React.Fragment>
            ))}
          </div>
        )}
        {figures.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px]">
            {figures.map((i) => (
              <span key={i} className="text-slate-500">
                {columns[i]}: <span className="font-mono-num font-semibold text-slate-800">{row[i]}</span>
              </span>
            ))}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl">
      {/* Phones and tablets: one card per line */}
      <div className="lg:hidden">
        {groups.map((g) => (
          <div key={g.title} className="border-b border-slate-200 last:border-b-0">
            {g.title && <div className="bg-slate-100">{groupButton(g.title, g.rows.length)}</div>}
            {!closed.includes(g.title) && <ul className="divide-y divide-slate-100">{g.rows.map(card)}</ul>}
          </div>
        ))}
        {layout.footer && (
          <div className="border-t-2 border-slate-300 bg-emerald-50 px-3 py-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <span className="font-bold text-slate-900 w-full">Total</span>
            {layout.footer.map((value, i) =>
              value && numeric.has(i) ? (
                <span key={i} className="text-slate-600">
                  {columns[i]}: <span className="font-mono-num font-bold text-slate-900">{value}</span>
                </span>
              ) : null
            )}
          </div>
        )}
      </div>

      {/* Laptops: a table whose headings stay in view while scrolling */}
      <table className="hidden lg:table w-full text-xs">
        <thead>
          <tr>
            {shown.map((i) => (
              <th
                key={i}
                className={`sticky top-12 z-10 bg-[#087C46] text-white px-3 py-2.5 font-bold ${numeric.has(i) ? 'text-end' : 'text-start'}`}
              >
                {columns[i]}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.title} className="divide-y divide-slate-100">
            {g.title && (
              <tr className="bg-slate-100">
                <td colSpan={shown.length}>{groupButton(g.title, g.rows.length)}</td>
              </tr>
            )}
            {!closed.includes(g.title) &&
              g.rows.map((row, r) => (
                <tr key={r} className="even:bg-slate-50/60 hover:bg-emerald-50">
                  {shown.map((i) => (
                    <td
                      key={i}
                      className={`px-3 py-2 align-top ${numeric.has(i) ? 'text-end font-mono-num whitespace-nowrap' : 'text-start break-words'} ${
                        i === layout.name ? 'font-semibold text-slate-900' : 'text-slate-700'
                      }`}
                    >
                      <Cell value={row[i]} />
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        ))}
        {layout.footer && (
          <tfoot>
            <tr className="bg-emerald-50 border-t-2 border-slate-300 font-bold text-slate-900">
              {shown.map((i, n) => (
                <td key={i} className={`px-3 py-2.5 ${numeric.has(i) ? 'text-end font-mono-num whitespace-nowrap' : 'text-start'}`}>
                  {n === 0 ? 'Total' : layout.footer![i]}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>

      {rows.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((n) => n + PAGE * 2)}
          className="w-full py-2.5 border-t border-slate-200 text-xs font-semibold text-[#087C46] hover:bg-slate-50 cursor-pointer"
        >
          Show more ({rows.length - limit} left)
        </button>
      )}
    </div>
  );
};

/** Profit & Loss and the like: folding sections with their totals and one result at the end. */
export const StatementView: React.FC<{ statement: Statement; currency: string }> = ({ statement, currency }) => {
  const { openAccount } = useBook();
  const [closed, setClosed] = useState<string[]>([]);
  const loss = statement.result.amount < 0;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden lg:max-w-3xl lg:mx-auto">
      {statement.sections.map((section) => {
        const open = !closed.includes(section.title);
        return (
          <section key={section.title} aria-label={section.title} className="border-b border-slate-200">
            <button
              type="button"
              aria-expanded={open}
              onClick={() =>
                setClosed((prev) => (open ? [...prev, section.title] : prev.filter((t) => t !== section.title)))
              }
              className="w-full flex items-center gap-2 px-3 py-2.5 bg-slate-100 text-start cursor-pointer"
            >
              <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition ${open ? '' : '-rotate-90'}`} />
              <span className="flex-1 min-w-0 text-sm font-bold text-[#087C46]">{section.title}</span>
            </button>
            {open && (
              <ul className="py-1">
                {section.lines.length === 0 && <li className="ps-9 pe-3 py-1.5 text-sm text-slate-400">Nothing recorded</li>}
                {section.lines.map((line) => (
                  <li key={line.accountId || line.label}>
                    <button
                      type="button"
                      disabled={!line.accountId}
                      onClick={() => line.accountId && openAccount(line.accountId)}
                      className="w-full flex items-start gap-3 ps-9 pe-3 py-1.5 text-start enabled:cursor-pointer enabled:hover:bg-emerald-50"
                    >
                      <span dir="auto" className="flex-1 min-w-0 break-words text-sm text-slate-700">{line.label}</span>
                      <span className={`text-sm font-mono-num ${line.amount < 0 ? 'text-red-600' : 'text-slate-700'}`}>
                        {formatNumber(line.amount)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {section.total && (
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 ps-9 pe-3 py-2 text-sm font-bold text-slate-900">
                <span>{section.total.label}</span>
                <span className="font-mono-num">{formatNumber(section.total.amount)}</span>
              </div>
            )}
          </section>
        );
      })}
      <div
        className={`flex items-center justify-between gap-3 px-3 py-3.5 text-white ${loss ? 'bg-red-600' : 'bg-[#087C46]'}`}
      >
        <span className="text-base font-bold">{statement.result.label}</span>
        <span className="text-lg font-bold font-mono-num">
          {currency} {formatNumber(statement.result.amount)}
        </span>
      </div>
    </div>
  );
};

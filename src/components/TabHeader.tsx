import React from 'react';
import { ChevronLeft, Plus } from 'lucide-react';
import { useBook } from '../context/BookContext';

/** The green bar every section opens with: Back, title, "+" and an optional row of pill tabs. */
export function TabHeader<K extends string>({
  title,
  onBack,
  action,
  tabs,
  selected,
  onSelect,
}: {
  title: string;
  /** Defaults to going back to the dashboard. */
  onBack?: () => void;
  action?: { label: string; onClick: () => void };
  tabs?: ReadonlyArray<readonly [K, React.ReactNode]>;
  selected?: K;
  onSelect?: (key: K) => void;
}) {
  const { business, setActiveTab } = useBook();
  const ur = business?.language === 'ur';
  return (
    <div className="bg-[#087C46] text-white rounded-md overflow-hidden">
      <div className="h-14 px-2 flex items-center gap-2">
        <button
          type="button"
          onClick={onBack || (() => setActiveTab('dashboard'))}
          className="min-h-[36px] ps-2 pe-3 rounded-full bg-white/15 hover:bg-white/25 text-sm font-semibold flex items-center shrink-0 cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5 rtl:rotate-180" /> {ur ? 'واپس' : 'Back'}
        </button>
        <h2 className="flex-1 min-w-0 line-clamp-2 break-words text-center text-base leading-tight font-bold">{title}</h2>
        {action ? (
          <button
            type="button"
            aria-label={action.label}
            title={action.label}
            onClick={action.onClick}
            className="w-10 h-10 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Plus className="w-6 h-6" />
          </button>
        ) : (
          // Keeps the title in the middle.
          <span className="w-[76px] shrink-0" />
        )}
      </div>
      {tabs && (
        <div role="tablist" className="bg-slate-100 p-1 flex gap-1">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={selected === key}
              onClick={() => onSelect?.(key)}
              className={`flex-1 min-w-0 min-h-[40px] px-1 rounded-full text-[11px] sm:text-xs leading-tight font-bold cursor-pointer ${
                selected === key ? 'bg-white text-slate-900 shadow' : 'text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The green "Name … Amount" line above a list. */
export const ListHeading: React.FC<{ start: string; end: string }> = ({ start, end }) => (
  <div className="px-4 py-3 flex justify-between gap-3 bg-emerald-100 border-b border-emerald-300 text-sm text-[#087C46]">
    <span>{start}</span>
    <span>{end}</span>
  </div>
);

/** Rows off screen are not drawn until scrolled to, so long lists stay quick. */
export const LIST_ROW_LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_60px]';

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
  hero,
}: {
  title: string;
  /** Defaults to going back to the dashboard. */
  onBack?: () => void;
  action?: { label: string; onClick: () => void };
  tabs?: ReadonlyArray<readonly [K, React.ReactNode]>;
  selected?: K;
  onSelect?: (key: K) => void;
  /** The section's headline numbers. With it the header takes the taller, rounded look. */
  hero?: React.ReactNode;
}) {
  const { business, setActiveTab } = useBook();
  const ur = business?.language === 'ur';
  if (hero !== undefined) {
    return (
      <div className="space-y-3">
        <div className="rounded-t-xl rounded-b-3xl bg-gradient-to-br from-[#064E2E] to-[#087C46] text-white p-3 sm:p-4 space-y-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label={ur ? 'واپس' : 'Back'}
              onClick={onBack || (() => setActiveTab('dashboard'))}
              className="w-11 h-11 rounded-2xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-6 h-6 rtl:rotate-180" />
            </button>
            <h2 className="flex-1 min-w-0 break-words text-xl leading-tight font-bold">{title}</h2>
            {action && (
              <button
                type="button"
                data-tour="header-add"
                aria-label={action.label}
                title={action.label}
                onClick={action.onClick}
                className="w-11 h-11 rounded-2xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Plus className="w-6 h-6" />
              </button>
            )}
          </div>
          {hero}
        </div>
        {tabs && (
          <div role="tablist" className="bg-slate-200/70 rounded-2xl p-1 flex gap-1">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={selected === key}
                onClick={() => onSelect?.(key)}
                className={`flex-1 min-w-0 min-h-[40px] px-1 rounded-xl text-[11px] sm:text-xs leading-tight font-bold cursor-pointer ${
                  selected === key ? 'bg-white text-[#087C46] shadow-sm' : 'text-slate-700'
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
            data-tour="header-add"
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

/** One headline number inside the header. */
export const HeroStat: React.FC<{ label: string; value: string; onClick: () => void }> = ({ label, value, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="min-w-0 rounded-2xl bg-white/10 hover:bg-white/20 px-2.5 py-2.5 text-start cursor-pointer"
  >
    <span className="block text-[11px] sm:text-xs leading-tight font-semibold text-emerald-100">{label}</span>
    <span className="block mt-0.5 text-[13px] sm:text-lg font-bold tabular-nums break-words leading-tight">{value}</span>
  </button>
);

/** The green "Name … Amount" line above a list. */
export const ListHeading: React.FC<{ start: string; end: string }> = ({ start, end }) => (
  <div className="px-4 py-3 flex justify-between gap-3 bg-emerald-100 border-b border-emerald-300 text-sm text-[#087C46]">
    <span>{start}</span>
    <span>{end}</span>
  </div>
);

/** Rows off screen are not drawn until scrolled to, so long lists stay quick. */
export const LIST_ROW_LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_60px]';

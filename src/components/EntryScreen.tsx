import React from 'react';
import { Plus, X } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';

/**
 * The shared look of every entry form, matching the invoice screen: green header with X and SAVE,
 * rows of "green label : value", grey separators and an optional bottom bar.
 */
export const EntryScreen: React.FC<{
  title: string;
  onClose: () => void;
  onSave: () => void;
  saving?: boolean;
  saveLabel?: string;
  onDraft?: () => void;
  error?: React.ReactNode;
  bottomBar?: React.ReactNode;
  /** Pop-ups that belong to the form, drawn above it. */
  overlay?: React.ReactNode;
  zClass?: string;
  children: React.ReactNode;
}> = ({ title, onClose, onSave, saving, saveLabel, onDraft, error, bottomBar, overlay, zClass = 'z-50', children }) => {
  const { business } = useBook();
  const ur = business?.language === 'ur';
  const errorRef = React.useRef<HTMLDivElement>(null);
  // The save button is at the top, so a message must be brought into view from anywhere in the form.
  React.useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  // Escape closes a form nobody has typed in yet. Once something is typed it stays open, so a slip never loses work.
  const touched = React.useRef(false);
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  const hasOverlay = Boolean(overlay);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || hasOverlay || touched.current) return;
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasOverlay]);

  return (
    <div
      onInputCapture={() => {
        touched.current = true;
      }}
      onChangeCapture={() => {
        touched.current = true;
      }}
      className={`fixed inset-0 ${zClass} bg-black/50 flex items-center justify-center sm:p-4 overflow-hidden`}
    >
      <div
        role="dialog"
        aria-label={title}
        className="bg-white w-full h-[100dvh] sm:h-[92dvh] sm:max-h-[860px] sm:max-w-xl sm:rounded-xl flex flex-col overflow-hidden shadow-2xl"
      >
        <header className="bg-[#087C46] px-3 sm:px-4 py-2.5 flex items-center justify-between shrink-0 gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label={ur ? 'بند کریں' : 'Close'}
            className="w-10 h-10 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition cursor-pointer shrink-0"
          >
            <X className="w-6 h-6" strokeWidth={2.5} />
          </button>
          <h2 className="text-base sm:text-lg font-bold text-white tracking-tight truncate flex-1 text-start min-w-0">
            {title}
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            {onDraft && (
              <button
                type="button"
                disabled={saving}
                onClick={onDraft}
                className="px-2.5 sm:px-3 py-1.5 rounded-full bg-white/20 text-white font-semibold text-xs hover:bg-white/30 transition disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {ur ? 'ڈرافٹ' : 'Draft'}
              </button>
            )}
            <button
              data-tour="entry-save"
              type="button"
              disabled={saving}
              onClick={onSave}
              className="px-3.5 sm:px-5 py-1.5 rounded-full bg-white text-[#087C46] uppercase font-bold text-sm sm:text-[15px] hover:brightness-95 transition disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {saving ? (ur ? 'محفوظ ہو رہا ہے' : 'Saving...') : saveLabel || (ur ? 'محفوظ' : 'Save')}
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain bg-white">
          {error && (
            <div
              ref={errorRef}
              role="alert"
              className="mx-3 sm:mx-4 mt-3 bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2.5 rounded-lg leading-relaxed break-words"
            >
              {error}
            </div>
          )}
          {children}
        </div>

        {bottomBar && (
          <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex flex-wrap items-center justify-end gap-2">
            {bottomBar}
          </div>
        )}
      </div>
      {overlay}
    </div>
  );
};

/** The same green top bar for pop-ups that are not entry forms. */
export const PopupHeader: React.FC<{
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  danger?: boolean;
}> = ({ title, subtitle, onClose, danger }) => (
  <header
    className={`px-3 sm:px-4 py-2.5 flex items-center gap-2 shrink-0 text-white ${danger ? 'bg-red-600' : 'bg-[#087C46]'}`}
  >
    <button
      type="button"
      onClick={onClose}
      aria-label="Close"
      className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/15 shrink-0 cursor-pointer"
    >
      <X className="w-6 h-6" strokeWidth={2.5} />
    </button>
    <div className="min-w-0 flex-1 text-start">
      <h3 className="text-base sm:text-lg font-bold tracking-tight truncate">{title}</h3>
      {subtitle && <p className="text-[11px] text-white/85 truncate">{subtitle}</p>}
    </div>
  </header>
);

const ROW =
  'grid grid-cols-[minmax(112px,38%)_minmax(0,1fr)] sm:grid-cols-[minmax(170px,40%)_minmax(0,1fr)] gap-3 sm:gap-4';

/** Text inputs and selects inside a row. */
export const ENTRY_INPUT =
  'w-full min-w-0 text-start text-[15px] text-black bg-transparent outline-none border-b border-slate-200 focus:border-[#087C46] py-1';

export const EntrySection: React.FC<{ children: React.ReactNode; first?: boolean }> = ({ children, first }) => (
  <>
    {!first && <div className="h-3.5 bg-[#F0F2F5] w-full" />}
    <section className="px-3 sm:px-4 py-4 space-y-3">{children}</section>
  </>
);

export const EntryRow: React.FC<{ label: React.ReactNode; children: React.ReactNode }> = ({ label, children }) => (
  <div className={`${ROW} items-center`}>
    <span className="text-end text-[14px] sm:text-[15px] font-medium text-[#087C46] leading-tight min-w-0">{label}</span>
    <div className="min-w-0">{children}</div>
  </div>
);

/** The large "Total" line. */
export const EntryTotal: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className={`${ROW} items-center pt-1`}>
    <span className="text-end text-[17px] sm:text-[19px] font-bold text-black min-w-0">{label}</span>
    <div className="min-w-0 text-[17px] sm:text-[19px] font-bold text-black font-mono-num">{children}</div>
  </div>
);

/** The date in the business's format; the whole text opens the date picker. */
export const EntryDate: React.FC<{ label: string; value: string; onChange: (iso: string) => void }> = ({
  label,
  value,
  onChange,
}) => {
  const formatDate = useFormatDate();
  return (
    <div className="relative flex items-center min-w-0 border-b border-slate-200 focus-within:border-[#087C46] py-1">
      <span className="text-[15px] text-black pointer-events-none truncate">{value ? formatDate(value) : '—'}</span>
      <input
        type="date"
        value={value}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            // Browsers that refuse still open their own picker.
          }
        }}
        aria-label={label}
        className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
      />
    </div>
  );
};

/** Dashed "+ Add …" card. */
export const EntryAddCard: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full border-2 border-dashed border-slate-300 rounded-lg py-3.5 flex items-center justify-center gap-2 text-[15px] font-medium text-[#087C46] hover:bg-emerald-50/50 cursor-pointer"
  >
    <span className="w-7 h-7 rounded-full bg-[#8BC34A] text-white flex items-center justify-center">
      <Plus className="w-4 h-4" strokeWidth={2.5} />
    </span>
    {label}
  </button>
);

/** Small green "add new" button next to a select. */
export const ENTRY_CHIP =
  'min-h-[34px] lg:min-h-0 px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-[#087C46] text-[11px] font-bold hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer';

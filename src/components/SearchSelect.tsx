import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

/**
 * A drop-in for a long `<select>` (customers, suppliers, accounts, items…): the same props and the
 * same <option>/<optgroup> children, but the list that opens has a search box. `onChange` receives an
 * event-like object, so existing `e.target.value` handlers keep working.
 */
interface Opt {
  value: string;
  label: string;
  group: string;
  disabled: boolean;
}

const textOf = (node: React.ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement(node)) return textOf((node.props as { children?: React.ReactNode }).children);
  return '';
};

const collect = (children: React.ReactNode, group: string, out: Opt[]) => {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as { value?: string | number; label?: string; disabled?: boolean; children?: React.ReactNode };
    if (child.type === 'option') {
      const label = textOf(props.children).trim();
      out.push({ value: String(props.value ?? label), label, group, disabled: !!props.disabled });
    } else if (child.type === 'optgroup') {
      collect(props.children, props.label || '', out);
    } else {
      // A fragment, or a helper that returns options.
      collect(props.children, group, out);
    }
  });
};

export const SearchSelect: React.FC<{
  value: string;
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  'aria-label'?: string;
  title?: string;
  id?: string;
  /** Show the search box only when there are at least this many choices. */
  searchFrom?: number;
}> = ({ value, onChange, children, className = '', disabled, 'aria-label': ariaLabel, title, id, searchFrom = 6 }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const options = useMemo(() => {
    const out: Opt[] = [];
    collect(children, '', out);
    return out;
  }, [children]);
  const current = options.find((o) => o.value === value);
  const showSearch = options.length >= searchFrom;

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    const t = window.setTimeout(() => searchRef.current?.focus(), 30);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.clearTimeout(t);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;

  const pick = (v: string) => {
    setOpen(false);
    if (v === value) return;
    onChange({ target: { value: v }, currentTarget: { value: v } } as unknown as React.ChangeEvent<HTMLSelectElement>);
  };

  let lastGroup: string | null = null;
  return (
    <>
      <button
        type="button"
        id={id}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(true)}
        className={`${className} flex items-center justify-between gap-1 text-start cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <span className="truncate min-w-0">{current?.label || '—'}</span>
        <ChevronDown className="w-4 h-4 shrink-0 text-slate-500" aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-label={ariaLabel || 'Choose'}
              className="bg-white w-full sm:max-w-md max-h-[80vh] sm:max-h-[70vh] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden"
            >
              <div className="flex items-center gap-2 px-3 py-2.5 border-b border-slate-200">
                {showSearch ? (
                  <div className="flex-1 min-w-0 flex items-center gap-2 border border-slate-300 rounded-lg px-2.5 focus-within:border-[#087C46]">
                    <Search className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    <input
                      ref={searchRef}
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search"
                      aria-label="Search"
                      className="flex-1 min-w-0 py-2 text-sm outline-none bg-transparent"
                    />
                  </div>
                ) : (
                  <span className="flex-1 min-w-0 truncate text-sm font-semibold text-slate-700">{ariaLabel || ''}</span>
                )}
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setOpen(false)}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ul role="listbox" aria-label={ariaLabel} className="flex-1 overflow-y-auto overscroll-contain py-1">
                {shown.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">—</li>}
                {shown.map((o, i) => {
                  const header = o.group && o.group !== lastGroup ? o.group : '';
                  lastGroup = o.group;
                  return (
                    <React.Fragment key={`${o.value}-${i}`}>
                      {header && (
                        <li role="presentation" className="px-4 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          {header}
                        </li>
                      )}
                      <li role="option" aria-selected={o.value === value}>
                        <button
                          type="button"
                          disabled={o.disabled}
                          onClick={() => pick(o.value)}
                          className={`w-full text-start px-4 py-2.5 text-sm flex items-center gap-2 hover:bg-emerald-50 disabled:opacity-40 cursor-pointer ${
                            o.value === value ? 'bg-emerald-50 font-semibold text-[#087C46]' : 'text-slate-800'
                          }`}
                        >
                          <span className="flex-1 min-w-0 break-words">{o.label || '—'}</span>
                          {o.value === value && <Check className="w-4 h-4 shrink-0" />}
                        </button>
                      </li>
                    </React.Fragment>
                  );
                })}
              </ul>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

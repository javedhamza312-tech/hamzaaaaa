import React from 'react';
import { X } from 'lucide-react';
import { useFormatDate } from '../context/BookContext';

/**
 * A date box that always reads in the business's date format (DD-MM-YYYY by default), whatever the
 * browser's language is. The value stays an ISO date (YYYY-MM-DD); the browser's own date picker
 * opens when the box is tapped. `className` styles the visible box, like it did the old input.
 */
export const DateField: React.FC<{
  value: string;
  onChange: (iso: string) => void;
  className?: string;
  'aria-label'?: string;
  title?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  /** Optional dates: shows a clear button and calls onChange('') when it is used. */
  allowEmpty?: boolean;
  placeholder?: string;
}> = ({ value, onChange, className = '', 'aria-label': ariaLabel, title, min, max, disabled, allowEmpty, placeholder = '—' }) => {
  const formatDate = useFormatDate();
  return (
    <span
      className={`relative inline-flex items-center gap-1 min-w-[8.5rem] focus-within:ring-2 focus-within:ring-[#087C46]/40 ${
        disabled ? 'opacity-60' : ''
      } ${className}`}
    >
      <span className="truncate pointer-events-none">{value ? formatDate(value) : placeholder}</span>
      <input
        type="date"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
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
        className="absolute inset-0 opacity-0 w-full h-full cursor-pointer disabled:cursor-not-allowed"
      />
      {allowEmpty && value && !disabled && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear date"
          className="relative z-10 ms-auto shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </span>
  );
};

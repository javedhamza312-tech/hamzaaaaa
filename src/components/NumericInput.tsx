import React, { useEffect, useRef, useState } from 'react';

export interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step'
  > {
  /** Controlled numeric or string value from parent state */
  value: string | number | null | undefined;
  /** Called with raw editable string (may be '') and parsed numeric value (0 when empty) */
  onValueChange?: (rawValue: string, numericValue: number) => void;
  /** Convenience handler for parents storing a numeric field directly */
  onChangeNumber?: (numericValue: number, rawValue: string) => void;
  /** Allow decimal point (default: true) */
  allowDecimal?: boolean;
  /** Allow leading minus sign for negative numbers (default: false) */
  allowNegative?: boolean;
  /** Optional minimum numeric bound applied on blur */
  min?: number;
  /** Optional maximum numeric bound applied on blur */
  max?: number;
  /** Keep an explicit '0' visible instead of placeholder when initially zero (default: false) */
  preserveZero?: boolean;
}

/**
 * Sanitizes raw user typing for a numeric field:
 * - Allows empty string '' so Backspace and full clearing always work
 * - Strips commas/spaces (helpful on paste)
 * - Rejects non-numeric characters
 * - Replaces redundant leading zeros before digits ('010' -> '10', '-05' -> '-5', '00' -> '0')
 *   while preserving valid decimal prefixes ('0', '0.', '0.75', '.75', '10.50')
 */
export function sanitizeNumericInput(
  raw: string,
  options: { allowDecimal?: boolean; allowNegative?: boolean } = {}
): string | null {
  const { allowDecimal = true, allowNegative = false } = options;
  let cleaned = raw.replace(/[,\s]/g, '');
  if (cleaned === '') return '';

  const pattern = allowNegative
    ? allowDecimal
      ? /^-?\d*\.?\d*$/
      : /^-?\d*$/
    : allowDecimal
      ? /^\d*\.?\d*$/
      : /^\d*$/;

  if (!pattern.test(cleaned)) return null;

  // Replace redundant leading zeros before another digit (never affects '0', '0.', '0.75')
  cleaned = cleaned.replace(/^(-?)0+(\d)/, '$1$2');
  return cleaned;
}

export function parseNumericString(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
    return 0;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isZeroString(val: string): boolean {
  const t = val.trim();
  if (!t) return false;
  return /^-?0+(\.0+)?$/.test(t);
}

function formatExternalValue(
  value: string | number | null | undefined,
  preserveZero: boolean
): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    if (value === 0 && !preserveZero) return '';
    return String(value);
  }
  const str = String(value);
  if (!preserveZero && isZeroString(str)) return '';
  return str;
}

/**
 * Shared accounting numeric input:
 * - Uses editable string draft state with mobile decimal keyboard (`inputMode="decimal"`)
 * - Never traps or concatenates a default '0' (typing 10 into a 0 field yields '10', never '010')
 * - Never forces empty inputs back to '0' while editing
 * - Preserves decimals ('10.50', '0.75') and focus stability across parent re-renders
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onValueChange,
  onChangeNumber,
  allowDecimal = true,
  allowNegative = false,
  min,
  max,
  preserveZero = false,
  placeholder = '0',
  onFocus,
  onBlur,
  inputMode,
  autoComplete = 'off',
  ...rest
}) => {
  const [draft, setDraft] = useState<string>(() => formatExternalValue(value, preserveZero));
  const isFocusedRef = useRef(false);
  const lastEmittedNumRef = useRef<number | null>(null);
  const lastEmittedRawRef = useRef<string | null>(null);

  useEffect(() => {
    // When user is actively editing this input, ignore parent re-renders echoing back our own emitted value
    if (isFocusedRef.current) {
      if (typeof value === 'string' && value === lastEmittedRawRef.current) return;
      if (
        typeof value === 'number' &&
        lastEmittedNumRef.current !== null &&
        Math.abs(value - lastEmittedNumRef.current) < 1e-9
      ) {
        return;
      }
      if (
        (value === '' || value === null || value === undefined) &&
        lastEmittedRawRef.current === ''
      ) {
        return;
      }
      // Also guard numeric-string echo (e.g. parent normalized '10.50' -> '10.5' or '' -> '0')
      const extNum =
        value === '' || value === null || value === undefined ? 0 : Number(value);
      if (
        Number.isFinite(extNum) &&
        lastEmittedNumRef.current !== null &&
        Math.abs(extNum - lastEmittedNumRef.current) < 1e-9
      ) {
        return;
      }
    }

    const formatted = formatExternalValue(value, preserveZero);
    setDraft(formatted);
    lastEmittedRawRef.current = formatted;
    lastEmittedNumRef.current = parseNumericString(formatted);
  }, [value, preserveZero]);

  const emitChange = (nextRaw: string) => {
    const parsed = parseNumericString(nextRaw);
    lastEmittedRawRef.current = nextRaw;
    lastEmittedNumRef.current = parsed;
    onValueChange?.(nextRaw, parsed);
    onChangeNumber?.(parsed, nextRaw);
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = true;
    // Immediately clear a default '0' on focus so the user's very first keystroke replaces it cleanly
    if (isZeroString(draft)) {
      setDraft('');
      lastEmittedRawRef.current = '';
      lastEmittedNumRef.current = 0;
    }
    onFocus?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const sanitized = sanitizeNumericInput(e.target.value, { allowDecimal, allowNegative });
    if (sanitized === null) return;
    setDraft(sanitized);
    emitChange(sanitized);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = false;
    let normalized = draft.trim();

    if (normalized === '' || normalized === '-' || normalized === '.' || normalized === '-.') {
      normalized = '';
      setDraft('');
      if (draft !== '') {
        emitChange('');
      }
      onBlur?.(e);
      return;
    }

    // Normalize leading/trailing decimal dots cleanly on blur ('.75' -> '0.75', '10.' -> '10')
    if (normalized.startsWith('.')) normalized = `0${normalized}`;
    if (normalized.startsWith('-.')) normalized = `-0${normalized.slice(1)}`;
    if (normalized.endsWith('.')) normalized = normalized.slice(0, -1);

    let parsed = parseNumericString(normalized);
    let clamped = false;
    if (min !== undefined && parsed < min) {
      parsed = min;
      clamped = true;
    }
    if (max !== undefined && parsed > max) {
      parsed = max;
      clamped = true;
    }

    const finalStr = clamped ? String(parsed) : normalized;
    if (finalStr !== draft) {
      setDraft(finalStr);
      emitChange(finalStr);
    }
    onBlur?.(e);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={inputMode ?? (allowDecimal ? 'decimal' : 'numeric')}
      autoComplete={autoComplete}
      placeholder={placeholder}
      value={draft}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );
};

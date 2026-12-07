/**
 * How money is written on screen, in PDFs and in exports: the number of decimals and the short symbol
 * the owner chose in Business Settings. It only changes how an amount READS. Amounts are always stored and
 * added up to 2 decimals, so the books never change when someone changes this.
 */
export interface DisplayFormat {
  /** 0, 1 or 2 decimals for money. */
  decimals: 0 | 1 | 2;
  /** Written in front of amounts of the business currency instead of its code; empty = the code. */
  symbol: string;
  /** The business currency the symbol belongs to. */
  currency: string;
}

const DEFAULT_FORMAT: DisplayFormat = { decimals: 2, symbol: '', currency: '' };
let current: DisplayFormat = DEFAULT_FORMAT;

export function setDisplayFormat(next: Partial<DisplayFormat> | null | undefined): void {
  const decimals = next?.decimals === 0 || next?.decimals === 1 || next?.decimals === 2 ? next.decimals : 2;
  current = {
    decimals,
    symbol: (next?.symbol || '').trim().slice(0, 6),
    currency: (next?.currency || '').trim().toUpperCase(),
  };
}

export const getDisplayFormat = (): DisplayFormat => current;

/** The text in front of an amount: the owner's symbol for the business currency, otherwise the currency code. */
export function currencyLabel(code: string): string {
  return current.symbol && current.currency && code.toUpperCase() === current.currency ? current.symbol : code;
}

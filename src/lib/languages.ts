import type { AppLanguage } from '../types/accounting';

export interface LanguageInfo {
  code: AppLanguage;
  /** The language written in itself, shown in the picker. */
  native: string;
  english: string;
  rtl: boolean;
}

/** Every language the app can be switched to. English is the app's own text; the others are word lists loaded on demand. */
export const LANGUAGES: LanguageInfo[] = [
  { code: 'en', native: 'English', english: 'English', rtl: false },
  { code: 'ur', native: 'اردو', english: 'Urdu', rtl: true },
  { code: 'ar', native: 'العربية', english: 'Arabic', rtl: true },
  { code: 'hi', native: 'हिन्दी', english: 'Hindi', rtl: false },
  { code: 'bn', native: 'বাংলা', english: 'Bengali', rtl: false },
  { code: 'fa', native: 'فارسی', english: 'Persian', rtl: true },
  { code: 'ps', native: 'پښتو', english: 'Pashto', rtl: true },
  { code: 'sd', native: 'سنڌي', english: 'Sindhi', rtl: true },
  { code: 'pa', native: 'پنجابی', english: 'Punjabi', rtl: true },
  { code: 'tr', native: 'Türkçe', english: 'Turkish', rtl: false },
  { code: 'id', native: 'Bahasa Indonesia', english: 'Indonesian', rtl: false },
  { code: 'fr', native: 'Français', english: 'French', rtl: false },
  { code: 'es', native: 'Español', english: 'Spanish', rtl: false },
  { code: 'zh', native: '中文', english: 'Chinese', rtl: false },
];

export const LANGUAGE_CODES: AppLanguage[] = LANGUAGES.map((l) => l.code);

/** Anything unknown (old data, a typo) is English, so a bad value can never break the app. */
export const normalizeLanguage = (value: unknown): AppLanguage =>
  LANGUAGE_CODES.includes(value as AppLanguage) ? (value as AppLanguage) : 'en';

export const isRtlLanguage = (code: unknown): boolean => LANGUAGES.find((l) => l.code === code)?.rtl === true;

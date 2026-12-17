import React from 'react';
import { normalizeLanguage } from '../lib/languages';
import type { AppLanguage } from '../types/accounting';

const WORDS: Record<AppLanguage, string> = {
  en: 'Privacy Policy',
  ur: 'رازداری کی پالیسی',
  ar: 'سياسة الخصوصية',
  bn: 'গোপনীয়তা নীতি',
  es: 'Política de privacidad',
  fa: 'سیاست حفظ حریم خصوصی',
  fr: 'Politique de confidentialité',
  hi: 'गोपनीयता नीति',
  id: 'Kebijakan Privasi',
  pa: 'رازداری دی پالیسی',
  ps: 'د محرمیت تګلاره',
  sd: 'رازداري پاليسي',
  tr: 'Gizlilik Politikası',
  zh: '隐私政策',
};

/** The privacy page, reachable from inside the site and the app (the stores require it). */
export const PrivacyLink: React.FC<{ language?: unknown; className?: string }> = ({ language, className = '' }) => (
  <a href="/privacy" target="_blank" rel="noopener" data-no-translate className={`block text-center text-xs font-semibold text-[#087C46] underline py-3 ${className}`}>
    {WORDS[normalizeLanguage(language)]}
  </a>
);

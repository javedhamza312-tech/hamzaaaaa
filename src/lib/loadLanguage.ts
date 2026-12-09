import type { AppLanguage } from '../types/accounting';

// One small word list per language, downloaded only when that language is in use.
const files = import.meta.glob<Record<string, string>>('./lang/*.json', { import: 'default' });

/** The word list (English text -> that language) or null when there is none, so the app simply stays in English. */
export async function loadWords(code: AppLanguage): Promise<Record<string, string> | null> {
  const load = files[`./lang/${code}.json`];
  if (!load) return null;
  try {
    const words = await load();
    return words && typeof words === 'object' ? words : null;
  } catch {
    return null;
  }
}

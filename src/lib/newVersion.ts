import { useEffect, useState } from 'react';

/** The hashed main script of a page, e.g. /assets/index-AbC123.js. */
export const mainScriptOf = (html: string): string => html.match(/\/assets\/index-[\w-]+\.js/)?.[0] || '';

/**
 * True when the site has been updated since this page was opened. An open tab keeps running the old
 * code (and the old screens) until it is refreshed, which looks like "the fix is not there".
 * Checked when the tab is shown again, at most every 5 minutes. Never reloads by itself, so nothing typed is lost.
 */
export function useNewVersionAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!import.meta.env?.PROD) return;
    const current = mainScriptOf(Array.from(document.scripts).map((s) => s.src).join(' '));
    if (!current) return;
    let last = Date.now();
    const check = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - last < 5 * 60 * 1000) return;
      last = Date.now();
      try {
        const res = await fetch('/', { cache: 'no-store' });
        if (!res.ok) return;
        const latest = mainScriptOf(await res.text());
        if (latest && !current.endsWith(latest)) setAvailable(true);
      } catch {
        /* offline or blocked: try again next time */
      }
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  return available;
}

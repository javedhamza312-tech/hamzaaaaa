import { useEffect, useRef, useState } from 'react';
import { useBook } from '../context/BookContext';
import { MainTab } from '../types/accounting';
import { parsePath, syncPageUrl } from './routing';
import { afterOwnBacks } from './useBackToClose';

/** The page named by the address, if the address is in this section. */
export const pageInUrl = (tab: MainTab): string => {
  const current = parsePath(window.location.pathname);
  return current?.tab === tab ? current.page : '';
};

/**
 * The page open inside a section, kept in the address.
 * `home` is the section's first page. `fallbackFor` names the page to show instead of one this person may not open.
 */
export function useSubPage<T extends string>(
  tab: MainTab,
  home: T,
  options: { start?: () => T | null | undefined; fallbackFor?: (page: T) => T | null } = {}
): [T, (page: T) => void] {
  const { user, activeBusinessId, currentMember } = useBook();
  const [page, setPage] = useState<T>(() => options.start?.() || (pageInUrl(tab) as T) || home);
  const fallback = options.fallbackFor?.(page);
  const shown = fallback || page;
  // A team member's permissions arrive a moment after a refresh: the address is left alone until then.
  const waiting = Boolean(fallback) && !currentMember && activeBusinessId !== user?.uid;
  const justOpened = useRef(true);

  useEffect(() => {
    if (waiting) return;
    afterOwnBacks(() => {
      syncPageUrl(tab, shown, justOpened.current);
      justOpened.current = false;
    });
  }, [shown, waiting, tab]);

  useEffect(() => {
    const onPop = () => {
      const current = parsePath(window.location.pathname);
      if (current?.tab === tab) setPage((current.page as T) || home);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [tab, home]);

  return [shown, setPage];
}

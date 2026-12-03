/**
 * Recovery when a screen's file cannot be loaded (an update was just published, or a download failed).
 * A failed answer can sit in the browser cache, where a plain reload would keep finding it, so the
 * files are first fetched again past the cache.
 */
export const isChunkError = (error: unknown) =>
  /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(
    error instanceof Error ? error.message : String(error)
  );

export async function repairAndReload(error: unknown): Promise<void> {
  const named = String(error instanceof Error ? error.message : error).match(/(https?:\/\/\S+)?\/assets\/\S+\.(js|css)/);
  const used = performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(`${window.location.origin}/assets/`));
  const files = new Set(named ? [named[0], ...used] : used);
  await Promise.all([...files].map((url) => fetch(url, { cache: 'reload' }).catch(() => undefined)));
  window.location.reload();
}

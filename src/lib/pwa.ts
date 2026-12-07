/** Registers the service worker that makes the site installable and openable offline. */
export function registerAppShell(): void {
  if (!import.meta.env?.PROD || !('serviceWorker' in navigator)) return;
  // Saving the whole app for offline use downloads over a megabyte. Do it only once the page is open and the phone
  // is idle, so a new visitor's sign-in and first screen never wait behind it.
  window.addEventListener('load', () => {
    const start = () => navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('Service worker not registered:', err));
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    window.setTimeout(() => (ric ? ric(start, { timeout: 10000 }) : start()), 6000);
  });
}

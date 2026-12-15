import {createRoot} from 'react-dom/client';
import Root from './Root.tsx';
import './index.css';
import {registerAppShell} from './lib/pwa';
import {repairAndReload} from './lib/chunkRecovery';
import {startErrorReporting} from './lib/errorReport';
import {applyAppMode} from './lib/appMode';

// After a new deployment an open page may ask for a file that no longer exists: load the new
// version, at most once a minute so a real outage cannot cause a reload loop.
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('hp-reload-at') || 0);
  if (navigator.onLine && Date.now() - last > 60000) {
    sessionStorage.setItem('hp-reload-at', String(Date.now()));
    void repairAndReload((event as Event & {payload?: unknown}).payload);
  }
});

startErrorReporting();
applyAppMode();
// Someone who signed in on this device before is about to see the dashboard: start fetching it now, alongside the
// sign-in check, instead of after it. (A first-time visitor never downloads it until they sign in.)
try {
  if (localStorage.getItem('hp-returning') === '1' && !window.location.pathname.startsWith('/portal/')) void import('./components/DashboardTab');
} catch {
  // Private browsing: no hint, no early download.
}
const root = createRoot(document.getElementById('root')!);
if (window.location.pathname.startsWith('/portal/')) {
  // A customer's statement link: a small public page, no sign-in, none of the app is loaded.
  void import('./components/PortalView.tsx').then(({PortalView}) => root.render(<PortalView />));
} else {
  root.render(<Root />);
  registerAppShell();
}

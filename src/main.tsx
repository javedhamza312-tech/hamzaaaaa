import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {registerAppShell} from './lib/pwa';
import {repairAndReload} from './lib/chunkRecovery';
import {startErrorReporting} from './lib/errorReport';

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
const root = createRoot(document.getElementById('root')!);
if (window.location.pathname.startsWith('/portal/')) {
  // A customer's statement link: a small public page, no sign-in, none of the app is loaded.
  void import('./components/PortalView.tsx').then(({PortalView}) => root.render(<PortalView />));
} else {
  root.render(<App />);
  registerAppShell();
}

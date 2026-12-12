import React, { Suspense, useCallback, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginGate } from './components/LoginGate';

// The accounting app (database, screens, everything) is its own download. A visitor who has never signed in on this
// device first sees only the small sign-in page; the app is fetched in the background and opens right after sign-in.
const loadApp = () => import('./App');
const App = React.lazy(loadApp);

const hasSignedInBefore = (): boolean => {
  try {
    return localStorage.getItem('hp-returning') === '1';
  } catch {
    return false;
  }
};

const loading = (
  <div className="min-h-screen bg-[#F5F8F6] flex items-center justify-center text-sm text-[#17251D]">Loading HISABPRO GLOBAL...</div>
);

export default function Root() {
  // A device that has signed in before goes straight to the app (it shows the sign-in page itself if the session ended).
  const [enterApp, setEnterApp] = useState(hasSignedInBefore);
  // Fetch the app and the first screen it shows (the dashboard) together, so nothing is left to download after sign-in.
  const warmUp = useCallback(() => {
    void loadApp().catch(() => undefined);
    void import('./components/DashboardTab').catch(() => undefined);
  }, []);
  // A sign-in that completes on page load (redirect, restored session) has not warmed up yet: ask for both files now,
  // not for the dashboard only after the data is ready.
  const onSignedIn = useCallback(() => {
    warmUp();
    setEnterApp(true);
  }, [warmUp]);
  return (
    <ErrorBoundary>
      <Suspense fallback={loading}>
        {enterApp ? <App /> : <LoginGate onSignedIn={onSignedIn} warmUp={warmUp} />}
      </Suspense>
    </ErrorBoundary>
  );
}

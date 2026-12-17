import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getRedirectResult, onAuthStateChanged, type User } from 'firebase/auth';
import { USE_REDIRECT_SIGN_IN, AUTH_FEATURES } from '../lib/authConfig';
import { authErrorMessage, isProviderConfigured, startOAuthSignIn, type OAuthMethod } from '../lib/authCore';
import { auth } from '../lib/firebaseAuth';
import { savePendingLink } from '../lib/pendingLink';
import { useReleaseSignIn } from '../lib/useReleaseSignIn';
import { AuthScreen } from './AuthScreen';

/**
 * What a visitor who is not signed in sees first. It needs only the sign-in part of Firebase, so the page opens
 * without waiting for the database and the accounting screens. The moment someone is signed in, `onSignedIn` is called
 * and the real app takes over (it has usually been fetched quietly in the meantime).
 */
export const LoginGate: React.FC<{ onSignedIn: () => void; warmUp: () => void }> = ({ onSignedIn, warmUp }) => {
  const [checked, setChecked] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inFlight = useRef(false);
  const attempt = useRef(0);
  const appleReady = useRef(true);
  const facebookReady = useRef(true);

  useEffect(() => {
    // Completes a redirect sign-in and shows its error, if there is one.
    getRedirectResult(auth).catch((err) => {
      savePendingLink(err);
      setErrorMsg(authErrorMessage(err));
    });
    const unsub = onAuthStateChanged(auth, (u: User | null) => {
      if (u) onSignedIn();
      else setChecked(true);
    });
    return () => unsub();
  }, [onSignedIn]);

  // Fetch the real app quietly once the page is up, and at once when the visitor starts to type or tap,
  // so signing in is followed by the app opening straight away.
  useEffect(() => {
    if (!checked) return;
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const timer = window.setTimeout(() => (ric ? ric(warmUp, { timeout: 4000 }) : warmUp()), 1500);
    const early = () => warmUp();
    window.addEventListener('pointerdown', early, { once: true });
    window.addEventListener('keydown', early, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', early);
      window.removeEventListener('keydown', early);
    };
  }, [checked, warmUp]);

  useEffect(() => {
    // Asked only once the form is up, so it never competes with it.
    if (!checked || auth.currentUser || import.meta.env?.DEV) return;
    const key = auth.app.options.apiKey || '';
    if (AUTH_FEATURES.apple) void isProviderConfigured(key, 'apple.com').then((ok) => {
      appleReady.current = ok;
    });
    if (AUTH_FEATURES.facebook) void isProviderConfigured(key, 'facebook.com').then((ok) => {
      facebookReady.current = ok;
    });
  }, [checked]);

  const signInWithOAuth = useCallback(async (method: OAuthMethod) => {
    if (inFlight.current) return; // ignore double taps
    inFlight.current = true;
    const mine = ++attempt.current;
    setSigningIn(true);
    setErrorMsg(null);
    try {
      await startOAuthSignIn(auth, method, USE_REDIRECT_SIGN_IN);
    } catch (err) {
      savePendingLink(err);
      // A late answer from an attempt the visitor already gave up on is not shown.
      if (mine === attempt.current) setErrorMsg(authErrorMessage(err));
    } finally {
      if (mine === attempt.current) {
        inFlight.current = false;
        setSigningIn(false);
      }
    }
  }, []);

  const release = useCallback(() => {
    attempt.current++;
    inFlight.current = false;
    setSigningIn(false);
  }, []);
  useReleaseSignIn(signingIn, release);

  if (!checked) {
    return (
      <div className="min-h-screen bg-[#F5F8F6] flex items-center justify-center text-sm text-[#17251D]">
        Loading BOOK GENIUS...
      </div>
    );
  }

  return (
    <AuthScreen
      signInWithGoogle={() => signInWithOAuth('google.com')}
      signInWithFacebook={async () => {
        if (!facebookReady.current) {
          setErrorMsg('Sign in with Facebook is not enabled yet. Please use another sign-in option.');
          return;
        }
        await signInWithOAuth('facebook.com');
      }}
      signInWithApple={async () => {
        if (!appleReady.current) {
          setErrorMsg('Sign in with Apple is not enabled yet. Please use another sign-in option.');
          return;
        }
        await signInWithOAuth('apple.com');
      }}
      signingIn={signingIn}
      errorMsg={errorMsg}
      clearError={() => setErrorMsg(null)}
    />
  );
};

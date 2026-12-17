import React from 'react';
import { BookOpen, CheckCircle2, Globe2, ShieldCheck, Smartphone } from 'lucide-react';
import { AUTH_FEATURES, IS_EMBEDDED_ANDROID_BROWSER } from '../lib/authConfig';
import { EmailPhoneSignIn } from './EmailPhoneSignIn';
import { PrivacyLink } from './PrivacyLink';
import { InstallAppButton } from './InstallAppButton';

const FEATURES = [
  { icon: CheckCircle2, text: 'Double-entry accounting with 8 voucher types & live Trial Balance' },
  { icon: Globe2, text: 'International invoicing, configurable GST/VAT taxes, PDF & Excel exports' },
  { icon: Smartphone, text: 'Automatic inventory stock ledger, barcodes & low-stock alerts' },
  { icon: ShieldCheck, text: 'Private per-user cloud books with English & Urdu RTL support' },
];

const Brand: React.FC = () => (
  <div className="flex items-center gap-3">
    <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center border border-white/25">
      <BookOpen className="w-6 h-6 text-white" />
    </div>
    <div>
      <h1 className="text-xl font-bold tracking-tight leading-none text-white">BOOK GENIUS</h1>
      <p className="text-xs text-emerald-100 mt-1">Complete Business Accounting &amp; Management.</p>
    </div>
  </div>
);

export interface AuthScreenProps {
  signInWithGoogle: () => Promise<void>;
  signInWithFacebook: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signingIn: boolean;
  errorMsg: string | null;
  clearError: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ signInWithGoogle, signInWithFacebook, signInWithApple, signingIn, errorMsg, clearError }) => {

  return (
    <div className="min-h-screen bg-[#F5F8F6] text-[#17251D] flex flex-col lg:flex-row">
      {/* Brand panel: a short banner on phones, a full side panel on laptops. */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#087C46] via-[#066237] to-[#044A29] text-white px-6 pt-8 pb-16 sm:px-10 lg:w-[46%] lg:max-w-[640px] lg:px-14 lg:py-14 lg:flex lg:flex-col lg:justify-between">
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-white/5" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-white/5" />

        <div className="relative">
          <Brand />
        </div>

        <div className="relative hidden lg:block">
          <h2 className="text-3xl xl:text-4xl font-bold leading-tight">Your whole business, one clear set of books.</h2>
          <ul className="mt-8 space-y-4">
            {FEATURES.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-3 text-sm text-emerald-50 leading-relaxed">
                <span className="mt-0.5 w-7 h-7 shrink-0 rounded-lg bg-white/15 border border-white/20 flex items-center justify-center">
                  <Icon className="w-4 h-4" />
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative hidden lg:block text-xs font-medium text-emerald-100/90 tracking-wide">
          PKR · USD · AED · SAR · GBP · EUR
        </p>
      </section>

      {/* Sign-in card: pulled up over the banner on phones, centred beside the panel on laptops. */}
      <main className="relative z-10 flex-1 flex flex-col items-center px-4 pb-10 -mt-10 lg:mt-0 lg:justify-center lg:px-10 lg:py-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-lg lg:shadow-md p-6 sm:p-8">
          <h2 className="text-2xl font-bold text-[#17251D]">Sign in to BOOK GENIUS</h2>
          <p className="text-sm text-slate-600 mt-1.5 mb-6">
            Your books are private to your account and update in real time.
          </p>

          <div className="space-y-5">
            {errorMsg && (
              <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg p-3 flex items-start justify-between gap-2">
                <span>{errorMsg}</span>
                <button onClick={clearError} className="font-semibold underline shrink-0 cursor-pointer">
                  Dismiss
                </button>
              </div>
            )}

            {IS_EMBEDDED_ANDROID_BROWSER && (
              <div className="text-xs rounded-lg p-3 bg-amber-50 border border-amber-200 text-amber-800">
                Google does not allow sign-in inside this in-app browser. Tap the menu and choose “Open in Chrome”.
              </div>
            )}

            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={signingIn}
              className="w-full min-h-[48px] disabled:opacity-70 bg-[#087C46] hover:bg-[#066237] text-white font-semibold text-sm rounded-lg px-4 py-2.5 flex items-center justify-center gap-2.5 transition-colors cursor-pointer shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#087C46] focus-visible:ring-offset-2"
            >
              <svg className="w-5 h-5 bg-white rounded-full p-0.5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              Continue with Google
            </button>

            {AUTH_FEATURES.facebook && (
              <button
                type="button"
                onClick={() => void signInWithFacebook()}
                disabled={signingIn}
                className="w-full min-h-[48px] disabled:opacity-70 bg-[#1877F2] hover:bg-[#0F66D6] text-white font-semibold text-sm rounded-lg px-4 py-2.5 flex items-center justify-center gap-2.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2] focus-visible:ring-offset-2"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.69.24 2.69.24v2.97h-1.52c-1.49 0-1.95.93-1.95 1.89v2.25h3.32l-.53 3.49h-2.79V24C19.61 23.1 24 18.1 24 12.07z" />
                </svg>
                Continue with Facebook
              </button>
            )}

            {AUTH_FEATURES.apple && (
              <button
                type="button"
                onClick={() => void signInWithApple()}
                disabled={signingIn}
                className="web-only w-full min-h-[48px] disabled:opacity-70 bg-black hover:bg-neutral-800 text-white font-semibold text-sm rounded-lg px-4 py-2.5 flex items-center justify-center gap-2 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-2"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.029 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
                </svg>
                Continue with Apple
              </button>
            )}

            {(AUTH_FEATURES.email || AUTH_FEATURES.phone) && (
              <div className="flex items-center gap-3" aria-hidden="true">
                <span className="h-px flex-1 bg-slate-200" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">or</span>
                <span className="h-px flex-1 bg-slate-200" />
              </div>
            )}

            <EmailPhoneSignIn />

            <InstallAppButton />

            <PrivacyLink />
          </div>
        </div>

        {/* On phones the feature list sits under the card; laptops already show it in the side panel. */}
        <ul className="web-only lg:hidden mt-8 w-full max-w-md space-y-3 text-sm text-slate-700">
          {FEATURES.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-2.5">
              <Icon className="w-4 h-4 text-[#087C46] shrink-0 mt-0.5" />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <p className="web-only lg:hidden mt-5 text-[11px] font-medium text-slate-400 tracking-wide">PKR · USD · AED · SAR · GBP · EUR</p>
      </main>
    </div>
  );
};

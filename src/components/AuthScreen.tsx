import React from 'react';
import { BookOpen, CheckCircle2, Globe2, ShieldCheck, Smartphone } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { AUTH_FEATURES, IS_EMBEDDED_ANDROID_BROWSER } from '../lib/authConfig';
import { EmailPhoneSignIn } from './EmailPhoneSignIn';
import { InstallAppButton } from './InstallAppButton';

export const AuthScreen: React.FC = () => {
  const { signInWithGoogle, signInWithApple, signingIn, errorMsg, clearError } = useBook();

  return (
    <div className="min-h-screen bg-[#F5F8F6] text-[#17251D] flex flex-col">
      {/* Classic Book Keeper Green Top Header */}
      <header className="bg-[#087C46] text-white px-6 py-4 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center border border-white/20">
              <BookOpen className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight leading-none">HISABPRO GLOBAL</h1>
              <p className="text-[11px] text-emerald-100 mt-0.5">
                Complete Business Accounting &amp; Management.
              </p>
            </div>
          </div>
          <span className="text-xs font-medium text-emerald-100 hidden sm:inline">
            PKR · USD · AED · SAR · GBP · EUR
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md lg:max-w-4xl bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
          <div className="bg-[#087C46]/5 border-b border-slate-200 px-6 py-5">
            <h2 className="text-xl font-bold text-[#17251D]">Sign in to HISABPRO GLOBAL</h2>
            <p className="text-sm text-slate-600 mt-1">
              Every account starts with an isolated, real-time double-entry business ledger. Zero sample data.
            </p>
          </div>

          <div className="p-6 flex flex-col gap-5 lg:grid lg:grid-cols-2 lg:gap-8 lg:items-start">
            <ul className="order-last lg:order-none space-y-3 text-sm text-slate-700 border-t border-slate-100 pt-4 lg:border-t-0 lg:pt-0">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#087C46] shrink-0 mt-0.5" />
                <span>Double-entry accounting with 8 voucher types &amp; live Trial Balance</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Globe2 className="w-4 h-4 text-[#087C46] shrink-0 mt-0.5" />
                <span>International invoicing, configurable GST/VAT taxes, PDF &amp; Excel exports</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Smartphone className="w-4 h-4 text-[#087C46] shrink-0 mt-0.5" />
                <span>Automatic inventory stock ledger, barcodes &amp; low-stock alerts</span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#087C46] shrink-0 mt-0.5" />
                <span>Private per-user cloud books with English &amp; Urdu RTL support</span>
              </li>
            </ul>

            <div className="space-y-4">
            {errorMsg && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded p-3 flex items-start justify-between gap-2">
                <span>{errorMsg}</span>
                <button onClick={clearError} className="font-semibold underline shrink-0 cursor-pointer">
                  Dismiss
                </button>
              </div>
            )}

            {IS_EMBEDDED_ANDROID_BROWSER && (
              <div className="text-xs rounded p-3 bg-amber-50 border border-amber-200 text-amber-800">
                Google does not allow sign-in inside this in-app browser. Tap the menu and choose “Open in Chrome”.
              </div>
            )}

            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={signingIn}
              className="w-full min-h-[44px] disabled:opacity-70 bg-[#087C46] hover:bg-[#066237] text-white font-semibold text-sm rounded-md px-4 py-2.5 flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
            >
              <svg className="w-4 h-4 bg-white rounded-full p-0.5" viewBox="0 0 24 24">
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

            {AUTH_FEATURES.apple && (
              <button
                type="button"
                onClick={() => void signInWithApple()}
                disabled={signingIn}
                className="w-full min-h-[44px] disabled:opacity-70 bg-black hover:bg-neutral-800 text-white font-semibold text-sm rounded-md px-4 py-2.5 flex items-center justify-center gap-2 cursor-pointer"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.029 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
                </svg>
                Continue with Apple
              </button>
            )}

            <EmailPhoneSignIn />

            <InstallAppButton />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

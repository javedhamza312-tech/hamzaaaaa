import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { getFriendlyErrorMessage } from '../lib/errorUtils';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: getFriendlyErrorMessage(
        error,
        'An unexpected display error occurred. Reload the app to continue safely.'
      ),
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#EEF1F5] flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="bg-[#2878C0] text-white px-5 py-4 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="font-bold text-base">Something went wrong</h1>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-700 leading-relaxed">{this.state.message}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full min-h-[44px] bg-[#3F8FD4] hover:bg-[#2878C0] text-white font-bold text-sm rounded-lg px-4 py-2.5 flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Reload HISABPRO GLOBAL
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

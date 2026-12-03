import { Download } from 'lucide-react';
import React, { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

/** "Install app" on Android/desktop Chrome; short instructions on iPhone. Hidden once installed. */
export const InstallAppButton: React.FC = () => {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const installed =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (installed) return null;

  const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);

  if (prompt) {
    return (
      <button
        type="button"
        onClick={() => void prompt.prompt().finally(() => setPrompt(null))}
        className="w-full min-h-[44px] border border-[#2878C0] text-[#2878C0] font-semibold text-sm rounded-md flex items-center justify-center gap-2 cursor-pointer"
      >
        <Download className="w-4 h-4" /> Install HisabPro app
      </button>
    );
  }
  if (isIos) {
    return (
      <p className="text-[11px] text-center text-slate-500">
        To use it like an app on iPhone: open in Safari, tap <span className="font-semibold">Share</span>, then{' '}
        <span className="font-semibold">Add to Home Screen</span>.
      </p>
    );
  }
  return null;
};

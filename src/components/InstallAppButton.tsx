import { Download } from 'lucide-react';
import React, { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

// The browser offers installing once, soon after the page loads: keep it for screens opened later.
let offered: InstallPromptEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offered = event as InstallPromptEvent;
  });
}

/** "Install app" on Android/desktop Chrome; short instructions on iPhone. Hidden once installed. */
export const InstallAppButton: React.FC = () => {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(offered);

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
        onClick={() => void prompt.prompt().finally(() => {
          offered = null;
          setPrompt(null);
        })}
        className="w-full min-h-[44px] border border-[#087C46] text-[#087C46] font-semibold text-sm rounded-md flex items-center justify-center gap-2 cursor-pointer"
      >
        <Download className="w-4 h-4" /> Install Book Genius app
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

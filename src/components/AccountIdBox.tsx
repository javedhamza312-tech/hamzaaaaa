import React, { useState } from 'react';
import { Copy } from 'lucide-react';

/** The account's own ID. The customer sends it with the payment so the owner knows which account to switch on. */
export const AccountIdBox: React.FC<{ uid: string }> = ({ uid }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the ID is shown, so it can still be selected by hand */
    }
  };
  return (
    <div className="text-start text-xs bg-slate-50 border border-slate-200 rounded p-2.5 space-y-1.5" data-testid="account-id">
      <p className="font-semibold text-slate-700">Your Account ID (send it with your payment)</p>
      <div className="flex items-center gap-2">
        <span className="flex-1 min-w-0 break-all font-mono-num text-slate-900 select-all" data-no-translate>
          {uid}
        </span>
        <button
          type="button"
          onClick={copy}
          className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded border border-slate-300 bg-white font-semibold text-slate-700"
        >
          <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
};

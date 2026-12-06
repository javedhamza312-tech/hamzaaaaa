import React from 'react';
import { MessageCircle } from 'lucide-react';
import { formatCurrency } from '../lib/accountingEngine';
import { manualPaymentMethods, readManualPaymentConfig, whatsappLink } from '../lib/manualPayment';

/** How to pay by hand until online payment is connected. Shows only what the owner has filled in. */
export const ManualPaymentInfo: React.FC<{ amount: number; devices: number; accountId?: string }> = ({ amount, devices, accountId }) => {
  const config = readManualPaymentConfig();
  const methods = manualPaymentMethods(config);
  const message = `Hello, I paid ${formatCurrency(amount, 'PKR')} for ${devices} device${devices > 1 ? 's' : ''} (1 year HISABPRO subscription). Payment screenshot attached.${accountId ? ` My Account ID: ${accountId}` : ''}`;
  const link = whatsappLink(config.whatsapp, message);
  return (
    <div className="text-start text-sm bg-emerald-50 border border-emerald-200 rounded p-3 space-y-2" data-testid="manual-payment">
      <p className="font-semibold text-slate-800">
        {`Pay ${formatCurrency(amount, 'PKR')} to one of these, then send the payment screenshot on WhatsApp. We will activate your account.`}
      </p>
      {methods.map((m) => (
        <p key={m.label} className="text-slate-700">
          <span className="font-semibold">{m.label}:</span> <span className="font-mono-num" data-no-translate>{m.detail}</span>
        </p>
      ))}
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 h-10 px-4 rounded bg-[#25D366] text-white font-semibold"
        >
          <MessageCircle className="w-4 h-4" /> Send screenshot on WhatsApp
        </a>
      )}
    </div>
  );
};

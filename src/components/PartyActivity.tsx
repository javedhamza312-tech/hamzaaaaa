import React, { useState } from 'react';
import { BookOpen, Download, Eye, FilePlus2, MessageSquare, Phone, Share2, Wallet } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { exportInvoicePDF } from '../lib/exportUtils';
import { voucherLabel } from '../lib/manufacturing';
import type { AccountWithBalance, Voucher } from '../types/accounting';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { PartialPaymentModal } from './PartialPaymentModal';

const isInvoice = (v: Voucher) => v.voucherType === 'sales' || v.voucherType === 'purchase';
const barColor = (v: Voucher) =>
  v.status === 'cancelled'
    ? 'border-l-slate-300'
    : v.voucherType === 'sales' || v.voucherType === 'receipt'
      ? 'border-l-emerald-500'
      : v.voucherType === 'purchase' || v.voucherType === 'payment'
        ? 'border-l-red-500'
        : 'border-l-blue-500';

const badge = (v: Voucher): [string, string] | null => {
  if (v.status === 'cancelled') return ['Cancelled', 'bg-slate-100 text-slate-500'];
  if (v.isDraft || v.status === 'draft') return ['Draft', 'bg-amber-100 text-amber-800'];
  if (!isInvoice(v)) return null;
  if (v.remainingAmount <= 0.001) return ['Paid', 'bg-emerald-100 text-emerald-800'];
  return v.paidAmount > 0.001 ? ['Partial', 'bg-blue-100 text-blue-800'] : ['Unpaid', 'bg-orange-100 text-orange-800'];
};

/** Book Keeper style party screen: quick actions, outstanding balance and the party's vouchers. */
export const PartyActivity: React.FC<{
  account: AccountWithBalance;
  vouchers: Voucher[];
  onShowLedger: () => void;
}> = ({ account, vouchers, onShowLedger }) => {
  const formatDate = useFormatDate();
  const { activeBusinessId, business, accounts, payments, invoiceTemplates, openVoucherModal, t } = useBook();
  const [preview, setPreview] = useState<Voucher | null>(null);
  const [paying, setPaying] = useState<Voucher | null>(null);
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  const [limit, setLimit] = useState(20);
  const currency = business?.currency || 'PKR';

  const unpaid = vouchers.filter(
    (v) => isInvoice(v) && !v.isDraft && v.status !== 'draft' && v.status !== 'cancelled' && v.remainingAmount > 0.001
  );
  const list = [...(unpaidOnly ? unpaid : vouchers)].sort((a, b) => b.date.localeCompare(a.date));
  const phone = (account.phone || '').replace(/[^\d+]/g, '');

  const round = 'w-12 h-12 rounded-full flex items-center justify-center border';
  const active = `${round} border-emerald-200 bg-emerald-50 text-[#087C46] hover:bg-emerald-100 cursor-pointer`;
  const off = `${round} border-slate-200 bg-slate-50 text-slate-300`;
  const caption = 'text-[11px] font-semibold text-slate-600';

  const contact = (href: string, label: string, icon: React.ReactNode) => (
    <div className="flex flex-col items-center gap-1">
      {phone ? (
        <a href={`${href}:${phone}`} aria-label={label} className={active}>
          {icon}
        </a>
      ) : (
        <span aria-label={`${label} (no phone number saved)`} title="No phone number saved" className={off}>
          {icon}
        </span>
      )}
      <span className={caption}>{label}</span>
    </div>
  );

  return (
    <div className="border-b border-slate-200">
      <div className="flex justify-around gap-2 px-4 py-3">
        {contact('tel', 'Call', <Phone className="w-5 h-5" />)}
        {contact('sms', 'Message', <MessageSquare className="w-5 h-5" />)}
        <div className="flex flex-col items-center gap-1">
          <button type="button" aria-label="Ledger" onClick={onShowLedger} className={active}>
            <BookOpen className="w-5 h-5" />
          </button>
          <span className={caption}>Ledger</span>
        </div>
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            aria-label="Transaction"
            onClick={() =>
              openVoucherModal(account.category === 'Suppliers' ? 'purchase' : 'sales', { partyId: account.id })
            }
            className={active}
          >
            <FilePlus2 className="w-5 h-5" />
          </button>
          <span className={caption}>Transaction</span>
        </div>
      </div>

      <div className="grid grid-cols-2 border-t border-slate-200 text-center text-xs">
        <div className="p-2.5 border-r border-slate-200">
          <div className="text-slate-500">Outstanding Balance</div>
          <div className="text-sm font-bold font-mono-num text-slate-900">
            {formatCurrency(account.netBalance, currency)} {account.balanceSide}
          </div>
        </div>
        <button
          type="button"
          aria-pressed={unpaidOnly}
          onClick={() => setUnpaidOnly((v) => !v)}
          className={`p-2.5 cursor-pointer ${unpaidOnly ? 'bg-orange-50' : 'hover:bg-slate-50'}`}
        >
          <div className="text-slate-500">Unpaid Vouchers</div>
          <div className="text-sm font-bold text-orange-700">{unpaid.length}</div>
        </button>
      </div>

      <div className="bg-slate-100 p-2 space-y-2 max-h-96 overflow-y-auto">
        {list.length === 0 && (
          <p className="py-3 text-center text-xs text-slate-500">
            {unpaidOnly ? 'No unpaid vouchers' : 'No transactions yet'}
          </p>
        )}
        {list.slice(0, limit).map((v) => {
          const status = badge(v);
          const items = (v.items || []).map((i) => `${i.name}: ${i.quantity} ${i.unit || ''}`.trim()).join(', ');
          const related = payments.filter((p) => p.voucherId === v.id || p.linkedVoucherId === v.id);
          const icon = 'w-8 h-8 rounded-full border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer';
          return (
            <div key={v.id} className={`bg-white rounded-md border-l-4 ${barColor(v)} px-3 py-2 text-xs shadow-sm`}>
              <div className="flex justify-between gap-2">
                <span className="font-bold text-slate-800">
                  {voucherLabel(v, t.vouchers)} #{v.voucherNumber}
                </span>
                <span className="text-slate-500 shrink-0">{formatDate(v.date)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-1">
                <span className="text-base font-bold font-mono-num text-slate-900">
                  {formatCurrency(v.grandTotal, v.currencyCode || currency)}
                </span>
                {status && <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${status[1]}`}>{status[0]}</span>}
              </div>
              {items && <div className="mt-0.5 text-slate-500 truncate">{items}</div>}
              <div className="mt-1.5 flex justify-end gap-1.5">
                {isInvoice(v) && unpaid.includes(v) && (
                  <button type="button" title="Record Payment" aria-label="Record Payment" onClick={() => setPaying(v)} className={icon}>
                    <Wallet className="w-4 h-4" />
                  </button>
                )}
                <button type="button" title="View" aria-label="View" onClick={() => setPreview(v)} className={icon}>
                  <Eye className="w-4 h-4" />
                </button>
                <button type="button" title="Share" aria-label="Share" onClick={() => setPreview(v)} className={icon}>
                  <Share2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Download PDF"
                  aria-label="Download PDF"
                  onClick={() =>
                    exportInvoicePDF(v, business, related, invoiceTemplates.find((tp) => tp.id === v.templateId) || null)
                  }
                  className={icon}
                >
                  <Download className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
        {list.length > limit && (
          <button
            type="button"
            onClick={() => setLimit((n) => n + 50)}
            className="w-full py-2 text-xs font-semibold text-[#087C46] cursor-pointer"
          >
            Show more ({list.length - limit})
          </button>
        )}
      </div>

      {preview && (
        <InvoicePreviewModal
          voucher={preview}
          business={business}
          payments={payments}
          templates={invoiceTemplates}
          uid={activeBusinessId}
          onClose={() => setPreview(null)}
          onReceivePayment={(target) => {
            setPreview(null);
            setPaying(target);
          }}
        />
      )}
      {paying && activeBusinessId && (
        <PartialPaymentModal
          uid={activeBusinessId}
          invoice={paying}
          business={business}
          accounts={accounts}
          payments={payments}
          onClose={() => setPaying(null)}
        />
      )}
    </div>
  );
};

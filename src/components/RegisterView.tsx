import React, { useState } from 'react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatNumber } from '../lib/accountingEngine';
import type { buildRegister, RegisterRow, RegisterSide } from '../lib/registers';
import { AccountLink } from './AccountLink';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import type { Voucher } from '../types/accounting';

const PAGE = 100;

/** The Sales / Purchase Register on screen: each invoice with its items below, and the totals at the end. */
export const RegisterView: React.FC<{
  side: RegisterSide;
  data: ReturnType<typeof buildRegister>;
  empty: string;
}> = ({ side, data, empty }) => {
  const { business, payments, invoiceTemplates, activeBusinessId } = useBook();
  const showDate = useFormatDate();
  const [limit, setLimit] = useState(PAGE);
  const [preview, setPreview] = useState<Voucher | null>(null);
  /** Phones: which invoice card is open. */
  const [openId, setOpenId] = useState('');
  const sales = side === 'sales';

  if (data.rows.length === 0) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">{empty}</div>;
  }

  const th = 'px-2 py-2 text-start font-bold uppercase align-bottom';
  const thNum = 'px-2 py-2 text-end font-bold uppercase align-bottom';
  const td = 'px-2 py-1.5 align-top font-semibold';
  const tdNum = 'px-2 py-1.5 align-top font-semibold text-end font-mono-num whitespace-nowrap';
  const span = sales ? 13 : 9;

  const items = (r: RegisterRow) => (
    <tr key={`${r.voucher.id}-items`}>
      <td colSpan={span} className="px-2 pb-3">
        <table className="text-[11px] italic font-semibold text-slate-800">
          <thead>
            <tr className="underline">
              <th className="text-start pe-4 font-bold">ITEM/SERVICE</th>
              <th className="text-end px-3 font-bold">QUANTITY</th>
              <th className="text-end px-3 font-bold">RATE</th>
              {sales && <th className="text-end ps-3 font-bold">COST</th>}
            </tr>
          </thead>
          <tbody>
            {r.items.map((i, n) => (
              <tr key={n}>
                <td className="pe-4 max-w-[220px] break-words align-top">{i.name}</td>
                <td className="text-end px-3 font-mono-num whitespace-nowrap align-top">{formatNumber(i.quantity)}</td>
                <td className="text-end px-3 font-mono-num whitespace-nowrap align-top">{formatNumber(i.rate)}</td>
                {sales && <td className="text-end ps-3 font-mono-num whitespace-nowrap align-top">{formatNumber(i.cost)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </td>
    </tr>
  );

  const t = data.totals;
  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden" data-testid="register">
      {/* PHONES: one card per invoice, tap it for the items. */}
      <div className="md:hidden divide-y divide-slate-200" data-testid="register-cards">
        {data.rows.slice(0, limit).map((r) => {
          const open = openId === r.voucher.id;
          const detail: Array<[string, string]> = [
            [sales ? 'Received' : 'Paid', formatNumber(r.paid)],
            ['Outstanding', formatNumber(r.outstanding)],
            ['Quantity', formatNumber(r.quantity)],
            ...(sales
              ? ([
                  ['Revenue', formatNumber(r.revenue)],
                  ['Cost', formatNumber(r.cost)],
                  ['Profit %', r.profitPercent === null ? '-' : formatNumber(r.profitPercent)],
                ] as Array<[string, string]>)
              : []),
            ...(r.poNumber ? ([['PO No.', r.poNumber]] as Array<[string, string]>) : []),
          ];
          return (
            <div key={r.voucher.id}>
              <button
                type="button"
                onClick={() => setOpenId(open ? '' : r.voucher.id)}
                aria-expanded={open}
                className="w-full min-h-[60px] px-3 py-2.5 flex items-center justify-between gap-3 text-start cursor-pointer"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-bold break-words">{r.particulars}</span>
                  <span className="block text-xs text-slate-600">{r.voucherNumber} · {showDate(r.date)}</span>
                </span>
                <span className="shrink-0 text-end">
                  <span className="block text-sm font-bold font-mono-num">{formatNumber(r.value)}</span>
                  {sales && (
                    <span className={`block text-xs font-bold font-mono-num ${r.profit < 0 ? 'text-red-600' : 'text-[#087C46]'}`}>
                      Profit {formatNumber(r.profit)}
                    </span>
                  )}
                </span>
              </button>
              {open && (
                <div className="px-3 pb-3 space-y-2 text-xs">
                  {r.items.map((i, n) => (
                    <div key={n} className="flex justify-between gap-3 border-t border-slate-100 pt-1.5">
                      <span className="min-w-0">
                        <span className="block font-semibold break-words">{i.name}</span>
                        <span className="block text-slate-600 font-mono-num">{formatNumber(i.quantity)} x {formatNumber(i.rate)}</span>
                      </span>
                      {sales && <span className="shrink-0 text-slate-600 font-mono-num">Cost {formatNumber(i.cost)}</span>}
                    </div>
                  ))}
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-slate-200 pt-2">
                    {detail.map(([label, value]) => (
                      <div key={label} className="flex justify-between gap-2">
                        <dt className="text-slate-600">{label}</dt>
                        <dd className="font-semibold font-mono-num">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  {r.narration && <p className="text-slate-600 break-words">{r.narration}</p>}
                  <button
                    type="button"
                    onClick={() => setPreview(r.voucher)}
                    className="w-full min-h-[40px] rounded-2xl border border-[#087C46] text-[#087C46] font-bold cursor-pointer"
                  >
                    View invoice
                  </button>
                </div>
              )}
            </div>
          );
        })}
        <div className="px-3 py-2.5 bg-slate-100 flex items-center justify-between gap-3 text-sm font-bold">
          <span>Total ({data.rows.length})</span>
          <span className="text-end">
            <span className="block font-mono-num">{formatNumber(data.totals.value)}</span>
            {sales && <span className="block text-xs text-[#087C46] font-mono-num">Profit {formatNumber(data.totals.profit)}</span>}
          </span>
        </div>
      </div>

      {/* TABLETS AND LAPTOPS: the full register. */}
      <p className="hidden md:block lg:hidden px-3 pt-2 text-[11px] text-slate-500">Slide sideways to see every column.</p>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[1000px] text-xs text-slate-900">
          <thead>
            <tr className="bg-slate-600 text-white">
              <th className={th}>Date</th>
              <th className={th}>Particulars</th>
              <th className={th}>Vch No.</th>
              <th className={th}>Purchase Order No.</th>
              <th className={thNum}>Quantity</th>
              <th className={thNum}>{sales ? 'Received Amount' : 'Paid Amount'}</th>
              <th className={thNum}>Outstanding Amount</th>
              <th className={thNum}>Transaction Value</th>
              {sales && (
                <>
                  <th className={thNum}>Gross Revenue</th>
                  <th className={thNum}>Cost</th>
                  <th className={thNum}>Gross Profit</th>
                  <th className={thNum}>Profit %</th>
                </>
              )}
              <th className={th}>Narration</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.slice(0, limit).map((r) => (
              <React.Fragment key={r.voucher.id}>
                <tr className="border-t border-slate-200">
                  <td className={`${td} whitespace-nowrap`}>{showDate(r.date)}</td>
                  <td className={`${td} break-words max-w-[190px]`}><AccountLink name={r.particulars} /></td>
                  <td className={`${td} whitespace-nowrap`}>
                    <button type="button" onClick={() => setPreview(r.voucher)} className="underline font-bold text-start cursor-pointer">
                      {r.voucherNumber}
                    </button>
                  </td>
                  <td className={td}>{r.poNumber}</td>
                  <td className={tdNum}>{formatNumber(r.quantity)}</td>
                  <td className={tdNum}>{formatNumber(r.paid)}</td>
                  <td className={tdNum}>{formatNumber(r.outstanding)}</td>
                  <td className={tdNum}>{formatNumber(r.value)}</td>
                  {sales && (
                    <>
                      <td className={tdNum}>{formatNumber(r.revenue)}</td>
                      <td className={tdNum}>{formatNumber(r.cost)}</td>
                      <td className={`${tdNum} ${r.profit < 0 ? 'text-red-600' : ''}`}>{formatNumber(r.profit)}</td>
                      <td className={tdNum}>{r.profitPercent === null ? '-' : formatNumber(r.profitPercent)}</td>
                    </>
                  )}
                  <td className={`${td} break-words max-w-[180px]`}>{r.narration}</td>
                </tr>
                {r.items.length > 0 && items(r)}
              </React.Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-400 bg-slate-100 font-bold">
              <td className={td} colSpan={4}>Total ({data.rows.length})</td>
              <td className={tdNum}>{formatNumber(t.quantity)}</td>
              <td className={tdNum}>{formatNumber(t.paid)}</td>
              <td className={tdNum}>{formatNumber(t.outstanding)}</td>
              <td className={tdNum}>{formatNumber(t.value)}</td>
              {sales && (
                <>
                  <td className={tdNum}>{formatNumber(t.revenue)}</td>
                  <td className={tdNum}>{formatNumber(t.cost)}</td>
                  <td className={tdNum}>{formatNumber(t.profit)}</td>
                  <td className={tdNum}>{t.profitPercent === null ? '-' : formatNumber(t.profitPercent)}</td>
                </>
              )}
              <td className={td} />
            </tr>
          </tfoot>
        </table>
      </div>
      {data.rows.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((n) => n + PAGE * 2)}
          className="w-full py-2.5 border-t border-slate-200 text-xs font-semibold text-[#087C46] hover:bg-slate-50 cursor-pointer"
        >
          Show more ({data.rows.length - limit} left)
        </button>
      )}
      {preview && (
        <InvoicePreviewModal
          voucher={preview}
          business={business}
          payments={payments}
          templates={invoiceTemplates}
          uid={activeBusinessId}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
};

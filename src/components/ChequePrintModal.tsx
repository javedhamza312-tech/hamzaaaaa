import React, { useState } from 'react';
import { Printer, X } from 'lucide-react';
import { buildChequePdf, chequeWords, loadChequeOffset, PAYEE_FONT, saveChequeOffset } from '../lib/chequePrint';
import { NumericInput } from './NumericInput';

interface Props {
  voucherNumber: string;
  payee: string;
  amount: number;
  date: string;
  currency: string;
  onClose: () => void;
}

/** Only creates a PDF: nothing is saved to the books from here. */
export const ChequePrintModal: React.FC<Props> = (props) => {
  const [payee, setPayee] = useState(props.payee === '-' ? '' : props.payee);
  const [amount, setAmount] = useState(String(props.amount));
  const [date, setDate] = useState(props.date);
  const [accountPayeeOnly, setAccountPayeeOnly] = useState(true);
  const [offset, setOffset] = useState(() => {
    const saved = loadChequeOffset();
    return { x: String(saved.x), y: String(saved.y) };
  });
  const [error, setError] = useState('');

  const value = Number(amount) || 0;
  const input = 'mt-1 block w-full border border-slate-300 rounded px-2.5 py-2 text-sm';

  const download = async () => {
    setError('');
    const shift = { x: Number(offset.x) || 0, y: Number(offset.y) || 0 };
    try {
      // An Urdu name is drawn with a web font: wait for it, or the first print uses a fallback.
      await document.fonts?.load(PAYEE_FONT, payee).catch(() => undefined);
      const doc = buildChequePdf({ payee, amount: value, date, currency: props.currency, accountPayeeOnly }, shift);
      saveChequeOffset(shift);
      doc.save(`Cheque_${props.voucherNumber.replace(/[^\w-]+/g, '_')}.pdf`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The cheque could not be created.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="Print cheque"
        className="bg-white rounded-md w-full max-w-md max-h-[90vh] overflow-y-auto shadow-xl text-xs text-slate-700"
      >
        <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between">
          <h3 className="text-sm font-bold">Print cheque</h3>
          <button type="button" aria-label="Close" onClick={props.onClose} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <label className="block font-semibold">
            Pay to
            <input value={payee} onChange={(e) => setPayee(e.target.value)} className={input} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block font-semibold">
              Amount
              <NumericInput value={amount} onValueChange={(raw) => setAmount(raw)} className={input} />
            </label>
            <label className="block font-semibold">
              Cheque date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={input} />
            </label>
          </div>
          <p className="bg-slate-50 border border-slate-200 rounded p-2">
            {value > 0 ? chequeWords(value, props.currency) : 'Enter an amount'}
          </p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={accountPayeeOnly} onChange={(e) => setAccountPayeeOnly(e.target.checked)} />
            Mark “A/C Payee Only”
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block font-semibold">
              Move right (mm)
              <input
                inputMode="decimal"
                value={offset.x}
                onChange={(e) => setOffset({ ...offset, x: e.target.value })}
                className={input}
              />
            </label>
            <label className="block font-semibold">
              Move down (mm)
              <input
                inputMode="decimal"
                value={offset.y}
                onChange={(e) => setOffset({ ...offset, y: e.target.value })}
                className={input}
              />
            </label>
          </div>
          <p className="text-slate-500">
            Every bank places the boxes differently. Print on plain paper first, at 100% size, and hold it against a
            cheque. Use the two boxes above to adjust (minus moves left or up).
          </p>
          {error && (
            <div role="alert" className="rounded p-2 bg-red-50 border border-red-200 text-red-700">
              {error}
            </div>
          )}
          <button
            type="button"
            onClick={() => void download()}
            className="w-full min-h-[40px] bg-[#087C46] text-white font-bold rounded flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" /> Download cheque PDF
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useMemo, useRef, useState } from 'react';
import { useBackToClose } from '../lib/useBackToClose';
import { DateField } from './DateField';
import { Copy, Minus, Plus, X } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { defaultWarehouseName, formatNumber, isService } from '../lib/accountingEngine';
import { confirmDelete } from '../lib/confirmDelete';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { computeManufacturing, findRecipe, isManufacturing, nextManufacturingNumber } from '../lib/manufacturing';
import { postManufacturingJournal } from '../services/firestoreService';
import { generateSafeId, round2, todayISO, type Voucher } from '../types/accounting';
import { NumericInput } from './NumericInput';
import { SearchSelect } from './SearchSelect';

interface ItemRow {
  key: string;
  productId: string;
  location: string;
  quantity: string;
  rate: string;
}
interface ExpenseRow {
  key: string;
  accountId: string;
  amount: string;
}

const EXPENSE_SOURCES = ['Cash-in-hand', 'Bank Accounts', 'Suppliers', 'Expense Accounts'];
// Accounts the system posts to by itself; picking one here would distort profit.
const NOT_AN_EXPENSE = ['COST_OF_GOODS_SOLD', 'INVENTORY_ADJ', 'DISCOUNT_ALLOWED'];
const field = 'w-full min-w-0 min-h-[40px] border border-slate-200 rounded-md px-2.5 text-sm font-semibold bg-white';
const blankRow = (): ItemRow => ({ key: generateSafeId('row'), productId: '', location: '', quantity: '', rate: '' });

/** Raw materials in, finished goods out. `copyFrom` starts from an earlier journal (like a bill of materials). */
export const ManufacturingJournal: React.FC<{
  copyFrom?: Voucher | null;
  /** An entry being corrected: it is replaced (same number and date) only when the corrected one is saved. */
  replaces?: Voucher | null;
  onClose: (savedNumber?: string) => void;
}> = ({ copyFrom, replaces: replacesProp, onClose }) => {
  useBackToClose(() => onClose());
  // "Duplicate" turns a correction into a brand-new journal with the same items.
  const [duplicated, setDuplicated] = useState(false);
  const replaces = duplicated ? null : replacesProp;
  const startFrom = replacesProp || copyFrom;
  const { activeBusinessId, accounts, products, warehouses, vouchers, allVouchers } = useBook();
  const home = defaultWarehouseName(warehouses);
  const locations = [...new Set([home, ...warehouses.map((w) => w.name)])];

  /** Rows of an earlier journal, with quantities multiplied by `factor`. */
  const rowsFrom = (source: Voucher | null | undefined, role: 'consumed' | 'produced', factor = 1): ItemRow[] => {
    const rows = (source?.items || [])
      .filter((i) => i.role === role)
      .map((i) => ({
        key: generateSafeId('row'),
        productId: i.productId,
        location: i.location || home,
        quantity: String(round2(i.quantity * factor)),
        // Materials are taken at today's cost, not at the cost of the earlier journal.
        rate: role === 'consumed' ? String(products.find((p) => p.id === i.productId)?.purchaseRate ?? i.rate) : '',
      }));
    return rows.length ? rows : [blankRow()];
  };
  const expensesFrom = (source: Voucher | null | undefined, factor = 1): ExpenseRow[] =>
    (source?.journalLines || [])
      .filter((l) => l.narration === 'Manufacturing expense')
      .map((l) => ({ key: generateSafeId('row'), accountId: l.accountId, amount: String(round2(l.credit * factor)) }));

  const [date, setDate] = useState(replaces?.date || todayISO());
  const [number, setNumber] = useState(() => replaces?.voucherNumber || nextManufacturingNumber(allVouchers));
  const [consumed, setConsumed] = useState<ItemRow[]>(() => rowsFrom(startFrom, 'consumed'));
  const [produced, setProduced] = useState<ItemRow[]>(() => rowsFrom(startFrom, 'produced'));
  const [expenses, setExpenses] = useState<ExpenseRow[]>(() => expensesFrom(startFrom));
  const [recipeItem, setRecipeItem] = useState('');
  const [recipeQty, setRecipeQty] = useState('');
  const [narration, setNarration] = useState(startFrom?.narration || '');
  const [multiplier, setMultiplier] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const voucherId = useRef(generateSafeId('vch'));
  const dirty = useRef(false);

  const duplicate = () => {
    setDuplicated(true);
    setDate(todayISO());
    setNumber(nextManufacturingNumber(allVouchers));
    dirty.current = true;
  };

  const expenseAccounts = useMemo(
    () =>
      accounts.filter(
        (a) => a.isActive !== false && EXPENSE_SOURCES.includes(a.category) && !NOT_AN_EXPENSE.includes(a.systemCode || '')
      ),
    [accounts]
  );

  // Items made before: their last journal can be reused for any quantity.
  const recipeProducts = useMemo(() => {
    const made = new Set(
      vouchers
        .filter((v) => isManufacturing(v) && v.status !== 'cancelled')
        .flatMap((v) => (v.items || []).filter((i) => i.role === 'produced').map((i) => i.productId))
    );
    return products.filter((p) => made.has(p.id));
  }, [vouchers, products]);
  const recipe = recipeItem ? findRecipe(vouchers, recipeItem, Number(recipeQty) || undefined) : null;

  const useRecipe = async () => {
    if (!recipe) return;
    const started = consumed.some((r) => r.productId) || produced.some((r) => r.productId);
    if (started && !(await confirmDelete('Replace the items already entered with this recipe?'))) return;
    change(setConsumed, rowsFrom(recipe.journal, 'consumed', recipe.factor));
    change(setProduced, rowsFrom(recipe.journal, 'produced', recipe.factor));
    change(setExpenses, expensesFrom(recipe.journal, recipe.factor));
  };

  const filled = (rows: ItemRow[]) => rows.filter((r) => r.productId || r.quantity);
  const input = () => ({
    consumed: filled(consumed).map((r) => ({
      productId: r.productId,
      location: r.location || home,
      quantity: Number(r.quantity) || 0,
      rate: Number(r.rate) || 0,
    })),
    produced: filled(produced).map((r) => ({
      productId: r.productId,
      location: r.location || home,
      quantity: Number(r.quantity) || 0,
      rate: r.rate === '' ? undefined : Number(r.rate),
    })),
    expenses: expenses
      .filter((e) => e.accountId || e.amount)
      .map((e) => ({ accountId: e.accountId, amount: Number(e.amount) || 0 })),
  });

  const componentsCost = round2(
    consumed.reduce((s, r) => s + round2((Number(r.quantity) || 0) * (Number(r.rate) || 0)), 0)
  );
  const expenseTotal = round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const totalCost = round2(componentsCost + expenseTotal);

  // Live cost of each produced line, shown once the lines are complete enough to calculate.
  const calculation = (() => {
    try {
      const { consumed: c, produced: p, expenses: x } = input();
      return computeManufacturing(c, p, x.filter((e) => e.amount > 0));
    } catch {
      return null;
    }
  })();
  const preview = calculation?.produced || [];

  const change = <T,>(setter: React.Dispatch<React.SetStateAction<T>>, next: React.SetStateAction<T>) => {
    dirty.current = true;
    setError('');
    setter(next);
  };

  const updateRow = (setter: typeof setConsumed, key: string, patch: Partial<ItemRow>) =>
    change(setter, (rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const applyMultiplier = () => {
    const times = Number(multiplier);
    if (!(times > 0)) return;
    const scale = (rows: ItemRow[]) =>
      rows.map((r) => (r.quantity ? { ...r, quantity: String(round2(Number(r.quantity) * times)) } : r));
    change(setConsumed, scale);
    change(setProduced, scale);
    change(setExpenses, (rows) => rows.map((e) => (e.amount ? { ...e, amount: String(round2(Number(e.amount) * times)) } : e)));
    setMultiplier('');
  };

  const close = async () => {
    if (busy) return;
    if (dirty.current && !(await confirmDelete('Leave without saving this manufacturing journal?'))) return;
    onClose();
  };

  const save = async () => {
    if (busy || !activeBusinessId) return;
    if (!navigator.onLine) {
      setError('Connect to the internet to save.');
      return;
    }
    const data = input();
    try {
      computeManufacturing(data.consumed, data.produced, data.expenses);
      if (data.expenses.some((e) => !e.accountId)) throw new Error('Select the account for every manufacturing expense.');
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    const short = [...new Set(data.consumed.map((c) => c.productId))]
      .map((id) => {
        const product = products.find((p) => p.id === id);
        const needed = data.consumed.filter((c) => c.productId === id).reduce((s, c) => s + c.quantity, 0);
        // The entry being corrected gives its own materials back first.
        const back = (replaces?.items || []).filter((i) => i.role === 'consumed' && i.productId === id).reduce((s, i) => s + i.quantity, 0);
        const gone = (replaces?.items || []).filter((i) => i.role === 'produced' && i.productId === id).reduce((s, i) => s + i.quantity, 0);
        const have = (product?.currentStock ?? 0) + back - gone;
        return product && needed > have ? `${product.name} (stock ${round2(have)}, using ${round2(needed)})` : '';
      })
      .filter(Boolean);
    if (short.length && !(await confirmDelete(`Not enough stock of ${short.join(', ')}. Save anyway?`))) return;

    setBusy(true);
    setError('');
    try {
      await postManufacturingJournal(activeBusinessId, {
        voucherId: voucherId.current,
        voucherNumber: number,
        date,
        ...data,
        narration,
        accounts,
        // The old entry is replaced in the same write; closing the form instead changes nothing.
        replaces,
      });
      onClose(number.trim());
    } catch (err) {
      const plain = err instanceof Error && !('code' in err) && !err.message.startsWith('{') ? err.message : '';
      setError(plain || getFriendlyErrorMessage(err, 'Could not save the manufacturing journal.'));
      setBusy(false);
    }
  };

  const itemRows = (rows: ItemRow[], setter: typeof setConsumed, role: 'consumed' | 'produced') => {
    const filledKeys = filled(rows).map((r) => r.key);
    return (
      <div className="bg-white divide-y divide-slate-200">
        {rows.map((row, index) => {
          const product = products.find((p) => p.id === row.productId);
          const computed = preview[filledKeys.indexOf(row.key)];
          const label = `${role === 'consumed' ? 'Consumed' : 'Produced'} item ${index + 1}`;
          return (
            <div key={row.key} className="flex items-center gap-2 px-3 py-3">
              <button
                type="button"
                aria-label={`Remove ${label}`}
                onClick={() => change(setter, (list) => (list.length > 1 ? list.filter((r) => r.key !== row.key) : [blankRow()]))}
                className="w-8 h-8 shrink-0 rounded-full bg-red-600 text-white flex items-center justify-center cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </button>
              <div className="flex-1 min-w-0">
                <div className="grid grid-cols-2 gap-1.5">
                  <SearchSelect
                    aria-label={label}
                    value={row.productId}
                    onChange={(e) => {
                      const next = products.find((p) => p.id === e.target.value);
                      updateRow(setter, row.key, {
                        productId: e.target.value,
                        location: row.location || next?.location || home,
                        rate: role === 'consumed' ? String(next?.purchaseRate ?? '') : '',
                      });
                    }}
                    className={field}
                  >
                    <option value="">Select item</option>
                    {products.filter((p) => !isService(p)).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </SearchSelect>
                  <select
                    aria-label={`${label} location`}
                    value={row.location || home}
                    onChange={(e) => updateRow(setter, row.key, { location: e.target.value })}
                    className={field}
                  >
                    {[...new Set([...locations, row.location || home])].map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <NumericInput
                    aria-label={`${label} quantity`}
                    placeholder="Qty"
                    value={row.quantity}
                    onValueChange={(raw) => updateRow(setter, row.key, { quantity: raw })}
                    className={`${field} text-right`}
                  />
                  <NumericInput
                    aria-label={`${label} rate`}
                    // Produced items: left empty, the rate is worked out from the cost (shown in grey).
                    placeholder={role === 'produced' && computed ? String(round2(computed.unitCost)) : 'Rate'}
                    value={row.rate}
                    preserveZero
                    onValueChange={(raw) => updateRow(setter, row.key, { rate: raw })}
                    className={`${field} text-right`}
                  />
                </div>
                {product && (
                  <div className="mt-1 flex justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      In stock: {product.currentStock} {product.unit}
                    </span>
                    <span className="font-mono-num">
                      Amount:{' '}
                      {formatNumber(
                        role === 'consumed'
                          ? round2((Number(row.quantity) || 0) * (Number(row.rate) || 0))
                          : computed?.value || 0
                      )}
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => change(setter, (list) => [...list, blankRow()])}
          className="w-full flex items-center gap-3 px-3 py-3 text-sm font-semibold text-slate-800 cursor-pointer"
        >
          <span className="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center">
            <Plus className="w-4 h-4" />
          </span>
          Add Item
        </button>
      </div>
    );
  };

  const heading = (text: string) => <h3 className="px-4 pt-5 pb-2 text-lg font-bold text-slate-500">{text}</h3>;

  return (
    <div className="fixed inset-0 z-50 bg-slate-100 flex justify-center" role="dialog" aria-label="Manufacturing Journal">
      <div className="w-full max-w-2xl flex flex-col h-full bg-slate-100 shadow-xl">
        <div className="bg-[#087C46] text-white px-3 sm:px-4 py-2.5 flex items-center gap-2">
          <button
            type="button"
            aria-label="Close"
            onClick={() => void close()}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/15 shrink-0 cursor-pointer"
          >
            <X className="w-6 h-6" strokeWidth={2.5} />
          </button>
          <h2 className="flex-1 min-w-0 text-start text-base sm:text-lg font-bold tracking-tight truncate">{replaces ? `Edit Manufacturing Journal #${replaces.voucherNumber}` : 'Manufacturing Journal'}</h2>
          {replacesProp && !duplicated && (
            <button
              type="button"
              disabled={busy}
              onClick={duplicate}
              className="px-3 py-1.5 rounded-full border border-white/60 text-white font-bold text-sm flex items-center gap-1.5 disabled:opacity-60 shrink-0 cursor-pointer hover:bg-white/15"
            >
              <Copy className="w-4 h-4" /> Duplicate
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void save()}
            className="px-3.5 sm:px-5 py-1.5 rounded-full bg-white text-[#087C46] uppercase font-bold text-sm disabled:opacity-60 shrink-0 cursor-pointer"
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pb-8">
          {replaces && (
            <p role="status" className="m-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5 leading-relaxed">
              Nothing changes until you press Save, and then this entry is replaced by the corrected one. Closing this screen leaves the old entry as it is.
            </p>
          )}
          {error && (
            <div role="alert" className="m-3 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="bg-white divide-y divide-slate-200 mt-2">
            <label className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span className="text-[#087C46] font-semibold">Voucher Date</span>
              <DateField value={date} onChange={(iso) => change(setDate, iso)} aria-label="Voucher Date" className="font-bold bg-transparent justify-end" />
            </label>
            <label className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span className="text-[#087C46] font-semibold">Manufacturing Journal No.</span>
              <input
                value={number}
                maxLength={50}
                onChange={(e) => change(setNumber, e.target.value)}
                className="font-bold bg-transparent text-right min-w-0"
              />
            </label>
            {copyFrom && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="text-slate-600">Copied from #{copyFrom.voucherNumber}. Multiply by</span>
                <span className="flex gap-2">
                  <NumericInput
                    aria-label="Multiplier"
                    value={multiplier}
                    onValueChange={(raw) => setMultiplier(raw)}
                    placeholder="e.g. 10"
                    className="w-24 border border-slate-300 rounded px-2 text-right"
                  />
                  <button type="button" onClick={applyMultiplier} className="px-3 py-1 rounded bg-slate-200 font-semibold cursor-pointer">
                    Apply
                  </button>
                </span>
              </div>
            )}
          </div>

          {products.length === 0 && (
            <p className="px-4 pt-3 text-xs text-amber-700">
              Add your raw materials and finished goods in Inventory first.
            </p>
          )}

          {!copyFrom && recipeProducts.length > 0 && (
            <div className="bg-white mt-3 px-3 py-3 space-y-2">
              <div className="text-sm font-semibold text-[#087C46]">Recipe: fill materials from last time</div>
              <div className="flex gap-1.5">
                <SearchSelect
                  aria-label="Recipe item"
                  value={recipeItem}
                  onChange={(e) => setRecipeItem(e.target.value)}
                  className={field}
                >
                  <option value="">What are you making?</option>
                  {recipeProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </SearchSelect>
                <NumericInput
                  aria-label="Recipe quantity"
                  placeholder={recipe ? String(recipe.madeThen) : 'Qty'}
                  value={recipeQty}
                  onValueChange={(raw) => setRecipeQty(raw)}
                  className={`${field} text-right !w-24 shrink-0`}
                />
                <button
                  type="button"
                  disabled={!recipe}
                  onClick={() => void useRecipe()}
                  className="shrink-0 min-h-[40px] px-4 rounded-md bg-[#087C46] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Fill
                </button>
              </div>
              {recipe && (
                <p className="text-[11px] text-slate-500">
                  From #{recipe.journal.voucherNumber}, which made {recipe.madeThen}.
                </p>
              )}
            </div>
          )}

          {heading('Consumed Items')}
          {itemRows(consumed, setConsumed, 'consumed')}

          <div className="bg-white mt-3 divide-y divide-slate-200">
            <div className="flex justify-between px-4 py-3 text-sm">
              <span className="text-[#087C46] font-semibold">Cost Of Components</span>
              <span className="font-bold font-mono-num text-slate-600">{formatNumber(componentsCost)}</span>
            </div>
            <div className="px-4 py-3 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-[#087C46] font-semibold">Manufacturing Expenses</span>
                <span className="font-bold font-mono-num text-slate-600">{formatNumber(expenseTotal)}</span>
              </div>
              {expenses.map((row, index) => (
                <div key={row.key} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Remove expense ${index + 1}`}
                    onClick={() => change(setExpenses, (list) => list.filter((e) => e.key !== row.key))}
                    className="w-8 h-8 shrink-0 rounded-full bg-red-600 text-white flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <SearchSelect
                    aria-label={`Expense ${index + 1} account`}
                    value={row.accountId}
                    onChange={(e) =>
                      change(setExpenses, (list) => list.map((x) => (x.key === row.key ? { ...x, accountId: e.target.value } : x)))
                    }
                    className={field}
                  >
                    <option value="">Labour / expense / paid from…</option>
                    {EXPENSE_SOURCES.map((category) => (
                      <optgroup key={category} label={category}>
                        {expenseAccounts
                          .filter((a) => a.category === category)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </SearchSelect>
                  <NumericInput
                    aria-label={`Expense ${index + 1} amount`}
                    placeholder="Amount"
                    value={row.amount}
                    onValueChange={(raw) =>
                      change(setExpenses, (list) => list.map((x) => (x.key === row.key ? { ...x, amount: raw } : x)))
                    }
                    className={`${field} text-right !w-32 shrink-0`}
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() => change(setExpenses, (list) => [...list, { key: generateSafeId('row'), accountId: '', amount: '' }])}
                className="text-xs font-semibold text-[#087C46] underline cursor-pointer"
              >
                + Add expense
              </button>
            </div>
            <div className="flex justify-between px-4 py-3 text-sm bg-emerald-50">
              <span className="font-bold text-slate-800">Total Cost</span>
              <span className="font-bold font-mono-num text-[#087C46]">{formatNumber(totalCost)}</span>
            </div>
          </div>

          {heading('Produced Items')}
          <p className="px-4 -mt-1 pb-2 text-[11px] text-slate-500">
            Leave the rate empty to share the cost by quantity. A rate you type only decides how the cost is shared; making goods never creates profit.
          </p>
          {itemRows(produced, setProduced, 'produced')}

          <div className="bg-white mt-3 px-4 py-3">
            <input
              aria-label="Narration"
              value={narration}
              maxLength={400}
              onChange={(e) => change(setNarration, e.target.value)}
              placeholder="Narration / notes"
              className="w-full text-sm outline-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default ManufacturingJournal;

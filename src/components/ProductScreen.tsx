import React, { useMemo, useState } from 'react';
import { BarChart3, Boxes, ChevronLeft, Eye, MoreHorizontal, PackageMinus, PackagePlus, Pencil, Plus, Printer, Search } from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { financialYearLabel, matchesVoucher } from '../lib/accountActivity';
import { computeInventoryValuation, formatCurrency, formatNumber, isService } from '../lib/accountingEngine';
import { exportInvoicePDF, exportReportExcel, exportReportPDF } from '../lib/exportUtils';
import { isManufacturing, voucherLabel } from '../lib/manufacturing';
import { canCorrectVoucher, correctVoucher } from '../lib/correctVoucher';
import { exportManufacturingPDF } from '../lib/manufacturingPdf';
import { ProductEntry, productEntries, productLedger } from '../lib/productActivity';
import { useBackToClose } from '../lib/useBackToClose';
import { confirmDelete } from '../lib/confirmDelete';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { cancelVoucherWithReversal } from '../services/firestoreService';
import { Product, round2, StockMovement, Voucher } from '../types/accounting';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { PartialPaymentModal } from './PartialPaymentModal';
import { MenuItem, ScreenMenu } from './ScreenMenu';

export type StockOperation = 'in' | 'out' | 'adjustment' | 'transfer' | 'damaged' | 'count';

const MOVEMENT_LABELS: Record<StockMovement['movementType'], string> = {
  in: 'Stock In',
  out: 'Stock Out',
  adjustment: 'Adjustment',
  transfer: 'Transfer',
  sale: 'Sales',
  purchase: 'Purchase',
  sales_return: 'Sales Return',
  purchase_return: 'Purchase Return',
  damaged: 'Damaged',
  count: 'Stock Count',
};
const movementLabel = (m: StockMovement) =>
  m.voucherNumber === 'OPENING' ? 'Opening Stock' : MOVEMENT_LABELS[m.movementType] || m.movementType;

interface Props {
  product: Product;
  /** Result of the last stock operation. */
  notice: string | null;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onStockOperation: (operation: StockOperation) => void;
  /** The old entry has been cancelled: open the form again with its details, to save the corrected entry. */
  onEditEntry: (movement: StockMovement) => void;
}

/** Manual stock entries that can be corrected: the ones with a ledger entry that can be cancelled. */
const EDITABLE_MOVEMENTS = new Set<StockMovement['movementType']>(['in', 'out', 'damaged', 'adjustment']);

/** Book Keeper style item screen: what is left, and every entry the item appears in. */
export const ProductScreen: React.FC<Props> = ({ product, notice, onClose, onEdit, onDelete, onStockOperation, onEditEntry }) => {
  const formatDate = useFormatDate();
  const {
    activeBusinessId,
    business,
    accounts,
    vouchers,
    stockMovements,
    payments,
    invoiceTemplates,
    can,
    openVoucherModal,
    t,
    inventoryValuationMethod,
  } = useBook();
  const currency = business?.currency || 'PKR';
  const service = isService(product);
  const mayEdit = can('manageInventory');
  // Correcting an entry cancels its ledger entry, so it needs the same right as posting one.
  const mayCorrect = mayEdit && (can('postJournals') || can('createInvoices'));
  const [editError, setEditError] = useState('');
  const [editing, setEditing] = useState(false);

  /** The entry is cancelled first (stock and ledger go back), then the form opens with its details. */
  const correctEntry = async (movement: StockMovement, ledgerVoucher: Voucher) => {
    if (!activeBusinessId || editing) return;
    setEditError('');
    const ok = await confirmDelete(
      `Edit this entry? It will be cancelled first (the stock and the ledger are put back), then the form opens with its details so you can save the corrected entry.`
    );
    if (!ok) return;
    setEditing(true);
    try {
      await cancelVoucherWithReversal(activeBusinessId, ledgerVoucher, 'Edited: replaced by a corrected entry');
      onEditEntry(movement);
    } catch (error) {
      setEditError(getFriendlyErrorMessage(error, 'Could not cancel this entry, so nothing was changed.'));
    } finally {
      setEditing(false);
    }
  };

  const [search, setSearch] = useState('');
  const [view, setView] = useState<'entries' | 'ledger'>('entries');
  const [menu, setMenu] = useState('');
  const [limit, setLimit] = useState(30);
  const [preview, setPreview] = useState<{ voucher: Voucher; print: boolean } | null>(null);
  const [paying, setPaying] = useState<Voucher | null>(null);

  useBackToClose(onClose);

  const entries = useMemo(
    () => productEntries(product.id, vouchers, stockMovements),
    [product.id, vouchers, stockMovements]
  );
  const ledger = useMemo(() => productLedger(product.id, stockMovements), [product.id, stockMovements]);

  const query = search.trim().toLowerCase();
  const list = entries.filter((e) => {
    if (!query) return true;
    if (e.voucher) return matchesVoucher(e.voucher, query);
    const m = e.movement!;
    return `${movementLabel(m)} ${m.voucherNumber || ''} ${m.notes || ''} ${formatDate(m.date)}`.toLowerCase().includes(query);
  });

  const quantity = (value: number) => `${formatNumber(value)} ${product.unit}`;
  const ledgerColumns = ['Date', 'Entry', 'Ref', 'In / Out', 'Balance'];
  const ledgerRows = () =>
    ledger.map((r) => [r.date, movementLabel(r), r.voucherNumber || '', r.delta, r.running]);
  const fileName = `item_${product.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;

  const optionsMenu: MenuItem[] = [
    ...(service
      ? []
      : [
          {
            label: 'Ledger PDF',
            run: () =>
              exportReportPDF({
                title: `Item Ledger — ${product.name}`,
                subtitle: `Units left: ${quantity(product.currentStock)}`,
                columns: ledgerColumns,
                rows: ledgerRows(),
                business,
              }),
          },
          {
            label: 'Ledger Excel',
            run: () =>
              exportReportExcel({ filename: fileName, sheetName: 'Item Ledger', columns: ledgerColumns, rows: ledgerRows() }),
          },
        ]),
    ...(mayEdit ? [{ label: service ? 'Delete service' : 'Delete item', danger: true, run: onDelete }] : []),
  ];

  const stockChoices: MenuItem[] =
    service || !mayEdit
      ? []
      : [
          { label: 'Adjustment', run: () => onStockOperation('adjustment') },
          { label: 'Transfer', run: () => onStockOperation('transfer') },
          { label: 'Damaged', run: () => onStockOperation('damaged') },
          { label: 'Stock Count', run: () => onStockOperation('count') },
        ];
  const newChoices: MenuItem[] = [
    { label: 'Sales', run: () => openVoucherModal('sales', { productId: product.id }) },
    { label: 'Purchase', run: () => openVoucherModal('purchase', { productId: product.id }) },
    ...stockChoices,
  ];

  const pdf = (v: Voucher) =>
    isManufacturing(v)
      ? exportManufacturingPDF(v, business, formatDate(v.date))
      : exportInvoicePDF(
          v,
          business,
          payments.filter((p) => p.voucherId === v.id || p.linkedVoucherId === v.id),
          invoiceTemplates.find((tp) => tp.id === v.templateId) || null
        );
  // A manufacturing journal has no invoice layout: its PDF is the view.
  const show = (voucher: Voucher, print = false) =>
    isManufacturing(voucher) ? pdf(voucher) : setPreview({ voucher, print });

  const editInvoice = async (v: Voucher) => {
    if (!activeBusinessId || editing) return;
    setEditing(true);
    const msg = await correctVoucher(activeBusinessId, v, openVoucherModal);
    setEditing(false);
    setEditError(msg);
  };
  const nameOf = (id?: string) => (id ? accounts.find((a) => a.id === id)?.name : '') || '';
  const round = 'w-12 h-12 rounded-full flex items-center justify-center bg-white text-[#087C46] cursor-pointer';
  const action = (label: string, child: React.ReactNode) => (
    <div className="flex flex-col items-center gap-1.5 relative">
      {child}
      <span className="text-xs text-white">{label}</span>
    </div>
  );
  const circle = (label: string, icon: React.ReactNode, run: () => void) =>
    action(
      label,
      <button type="button" aria-label={label} onClick={run} className={round}>
        {icon}
      </button>
    );
  const iconButton = 'w-11 h-10 flex items-center justify-center text-slate-800 hover:bg-slate-200 cursor-pointer';

  const card = (entry: ProductEntry) => {
    const v = entry.voucher;
    const m = entry.movement;
    const title = v ? voucherLabel(v, t.vouchers) : movementLabel(m!);
    const reference = v ? v.voucherNumber : m!.voucherNumber === 'OPENING' ? '' : m!.voucherNumber || '';
    const second = v
      ? v.partyName || nameOf(v.primaryAccountId)
      : m!.movementType === 'transfer'
        ? `${m!.fromLocation} → ${m!.toLocation}`
        : m!.fromLocation || m!.toLocation || '';
    const status = !v
      ? entry.cancelled
        ? 'Cancelled'
        : ''
      : v.status === 'cancelled'
        ? 'Cancelled'
        : v.isDraft || v.status === 'draft'
          ? 'Draft'
          : '';
    const ledgerVoucher = m?.voucherId ? vouchers.find((x) => x.id === m.voucherId) : undefined;
    const canCorrect =
      Boolean(m) &&
      !service &&
      mayCorrect &&
      !entry.cancelled &&
      EDITABLE_MOVEMENTS.has(m!.movementType) &&
      m!.voucherNumber !== 'OPENING' &&
      !(m!.notes || '').startsWith('Cancelled #') &&
      Boolean(ledgerVoucher) &&
      ledgerVoucher!.status !== 'cancelled';
    const signed = entry.movedStock && !service && m?.movementType !== 'transfer';
    const bar = status
      ? 'border-l-slate-300'
      : entry.movedStock && entry.quantity < 0
        ? 'border-l-red-500'
        : 'border-l-lime-500';
    const body = (
      <>
        <div className="flex justify-between gap-2 font-bold text-slate-900">
          <span className="truncate">{title}</span>
          <span className="shrink-0">{reference}</span>
        </div>
        <div className="flex justify-between gap-2 text-slate-800">
          <span className="truncate">{second}</span>
          <span className="shrink-0">{formatDate(entry.date)}</span>
        </div>
        <div className="flex justify-between gap-2 text-slate-800">
          <span className="truncate">
            {entry.rate > 0 ? `@ ${formatCurrency(entry.rate, v?.currencyCode || currency)}` : m?.notes || ''}
          </span>
          <span
            className={`shrink-0 font-bold font-mono-num ${
              !signed ? '' : entry.quantity < 0 ? 'text-red-600' : 'text-green-700'
            }`}
          >
            {signed && entry.quantity > 0 ? '+' : ''}
            {quantity(entry.quantity)}
          </span>
        </div>
      </>
    );
    return (
      <div data-entry={reference || title} className={`mt-2 mx-1 bg-white shadow-sm border-s-[7px] ${bar}`}>
        {v ? (
          <>
            <button type="button" onClick={() => show(v)} className="w-full px-2.5 py-1.5 text-start text-sm cursor-pointer">
              {body}
            </button>
            <div className="flex items-center justify-between bg-slate-100">
              <span className="px-2.5 text-xs font-bold uppercase text-slate-500">{status}</span>
              <div className="flex border-s border-slate-300">
                <button type="button" aria-label="View" title="View" onClick={() => show(v)} className={iconButton}>
                  <Eye className="w-5 h-5" />
                </button>
                {(can('createInvoices') || can('postJournals')) && canCorrectVoucher(v) && (
                  <button
                    type="button"
                    aria-label="Edit entry"
                    title="Edit"
                    disabled={editing}
                    onClick={() => void editInvoice(v)}
                    className={`${iconButton} disabled:opacity-50`}
                  >
                    <Pencil className="w-5 h-5" />
                  </button>
                )}
                <button type="button" aria-label="Print" title="Print" onClick={() => show(v, true)} className={iconButton}>
                  <Printer className="w-5 h-5" />
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="px-2.5 py-1.5 text-sm">{body}</div>
            {(canCorrect || status) && (
              <div className="flex items-center justify-between bg-slate-100">
                <span className="px-2.5 text-xs font-bold uppercase text-slate-500">{status}</span>
                {canCorrect && (
                  <div className="flex border-s border-slate-300">
                    <button
                      type="button"
                      aria-label="Edit entry"
                      title="Edit"
                      disabled={editing}
                      onClick={() => void correctEntry(m!, ledgerVoucher!)}
                      className={`${iconButton} disabled:opacity-50`}
                    >
                      <Pencil className="w-5 h-5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  let year = '';

  return (
    <div role="dialog" aria-label={product.name} className="fixed inset-0 z-40 bg-slate-100 overflow-y-auto lg:top-12 lg:start-[calc(max(0px,(100%-80rem)/2)+14rem)]">
      <div className="max-w-2xl lg:max-w-5xl mx-auto min-h-full bg-slate-100">
        <div className="sticky top-0 z-30 bg-[#087C46] text-white">
          <div className="h-14 px-2 flex items-center gap-2">
            <button
              type="button"
              aria-label="Back"
              onClick={() => (view === 'ledger' ? setView('entries') : onClose())}
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-6 h-6 rtl:rotate-180" />
            </button>
            <h2 className="flex-1 min-w-0 text-base font-bold truncate text-center">{product.name}</h2>
            {mayEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="min-h-[36px] px-3 rounded-full bg-white/15 hover:bg-white/25 text-sm font-semibold cursor-pointer"
              >
                Edit
              </button>
            )}
            {optionsMenu.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  aria-label="Item options"
                  onClick={() => setMenu(menu === 'options' ? '' : 'options')}
                  className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer"
                >
                  <MoreHorizontal className="w-5 h-5" />
                </button>
                {menu === 'options' && (
                  <ScreenMenu items={optionsMenu} onClose={() => setMenu('')} className="end-0 top-10" />
                )}
              </div>
            )}
          </div>
          <div className="bg-white border-b border-slate-200 p-2">
            <label className="flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setView('entries');
                }}
                placeholder="Search"
                aria-label="Search this item"
                className="flex-1 min-w-0 h-10 bg-transparent outline-none text-sm text-slate-900"
              />
            </label>
          </div>
        </div>

        {notice && (
          <p role="status" className="m-2 rounded bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-800">
            {notice}
          </p>
        )}
        {editError && (
          <p role="alert" className="m-2 rounded bg-red-50 border border-red-200 p-2 text-xs text-red-700">
            {editError}
          </p>
        )}

        <div className="bg-[#087C46] px-3 py-5 flex justify-around gap-2">
          {!service && mayEdit && circle('Stock In', <PackagePlus className="w-5 h-5" />, () => onStockOperation('in'))}
          {!service && mayEdit && circle('Stock Out', <PackageMinus className="w-5 h-5" />, () => onStockOperation('out'))}
          {!service &&
            circle('Ledger', <BarChart3 className="w-5 h-5" />, () => setView(view === 'ledger' ? 'entries' : 'ledger'))}
          {action(
            'Transaction',
            <>
              <button
                type="button"
                aria-label="Transaction"
                onClick={() => setMenu(menu === 'new' ? '' : 'new')}
                className={round}
              >
                <Plus className="w-6 h-6" />
              </button>
              {menu === 'new' && (
                <ScreenMenu
                  items={newChoices}
                  onClose={() => setMenu('')}
                  className={service ? 'start-1/2 -translate-x-1/2 top-14' : 'end-0 top-14'}
                />
              )}
            </>
          )}
        </div>

        <div className="bg-emerald-50 flex items-stretch justify-between">
          <div className="p-3 flex items-center gap-3 min-w-0">
            {product.imageUrl ? (
              <img src={product.imageUrl} alt="" className="w-14 h-14 rounded border border-slate-200 object-cover bg-white" />
            ) : (
              <Boxes className="w-8 h-8 text-slate-400 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-xs text-slate-500">{service ? 'Sale Rate' : 'Units Left'}</div>
              <div
                data-testid="item-balance"
                className={`text-2xl font-bold font-mono-num ${!service && product.currentStock < 0 ? 'text-red-600' : 'text-slate-900'}`}
              >
                {service ? formatCurrency(product.saleRate, currency) : quantity(product.currentStock)}
              </div>
              {!service && product.secondaryUnit && product.conversionFactor ? (
                <div className="text-[11px] text-slate-500">
                  = {formatNumber(round2(product.currentStock / product.conversionFactor))} {product.secondaryUnit}
                </div>
              ) : null}
            </div>
          </div>
          <div className="p-3 text-end">
            <div className="text-xs text-slate-500">{service ? 'Entries' : 'Stock Value'}</div>
            <div className="text-lg font-bold font-mono-num text-slate-900">
              {service
                ? entries.length
                : formatCurrency(
                    computeInventoryValuation(
                      [product],
                      stockMovements.filter((m) => m.productId === product.id),
                      inventoryValuationMethod
                    ).totalSelectedValue,
                    currency
                  )}
            </div>
          </div>
        </div>

        <div className="bg-white border-b border-slate-200 px-3 py-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          <span>Purchase Rate: {formatNumber(product.purchaseRate)}</span>
          <span>Sale Rate: {formatNumber(product.saleRate)}</span>
          {(product.wholesaleRate || 0) > 0 && <span>Wholesale: {formatNumber(product.wholesaleRate!)}</span>}
          {!service && product.category && <span>Category: {product.category}</span>}
          {product.variant && <span>Variant: {product.variant}</span>}
          {product.sku && <span>SKU: {product.sku}</span>}
          {product.barcode && <span>Barcode: {product.barcode}</span>}
          {!service && product.minStock > 0 && <span>Min Stock: {formatNumber(product.minStock)}</span>}
          {product.batchNumber && <span>Batch: {product.batchNumber}</span>}
          {product.expiryDate && <span>Expiry: {formatDate(product.expiryDate)}</span>}
        </div>

        {view === 'ledger' ? (
          <div className="bg-white overflow-x-auto">
            <div className="px-3 py-2 border-b border-slate-200 text-sm font-bold text-slate-800">
              Item Ledger ({ledger.length})
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-2 text-start">Date</th>
                  <th className="px-2 py-2 text-start">Entry</th>
                  <th className="px-2 py-2 text-end">In / Out</th>
                  <th className="px-2 py-2 text-end">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.map((r) => (
                  <tr key={r.id}>
                    <td className="px-2 py-1.5 whitespace-nowrap">{formatDate(r.date)}</td>
                    <td className="px-2 py-1.5">
                      <div className="font-semibold">{movementLabel(r)}</div>
                      <div className="text-slate-500">{r.voucherNumber === 'OPENING' ? '' : r.voucherNumber}</div>
                    </td>
                    <td className={`px-2 py-1.5 text-end font-mono-num ${r.delta < 0 ? 'text-red-600' : 'text-green-700'}`}>
                      {r.delta > 0 ? '+' : ''}
                      {formatNumber(r.delta)}
                    </td>
                    <td className="px-2 py-1.5 text-end font-mono-num font-semibold">{formatNumber(r.running)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="pb-6 lg:grid lg:grid-cols-2 lg:items-start lg:content-start">
            {list.length === 0 && (
              <p className="lg:col-span-2 py-8 text-center text-sm text-slate-500">
                {search ? 'Nothing matches your search' : 'No transactions yet'}
              </p>
            )}
            {list.slice(0, limit).map((entry) => {
              const label = financialYearLabel(entry.date, business?.financialYearStart);
              const heading = label !== year;
              year = label;
              return (
                <React.Fragment key={entry.key}>
                  {heading && (
                    <div className="lg:col-span-2 mt-2 px-3 py-2 flex justify-between bg-emerald-100 border-y border-emerald-300 text-sm text-[#087C46]">
                      <span>Year</span>
                      <span>{label}</span>
                    </div>
                  )}
                  {card(entry)}
                </React.Fragment>
              );
            })}
            {list.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + 100)}
                className="lg:col-span-2 w-full py-3 text-sm font-semibold text-[#087C46] cursor-pointer"
              >
                Show more ({list.length - limit} older)
              </button>
            )}
          </div>
        )}
      </div>

      {preview && (
        <InvoicePreviewModal
          voucher={preview.voucher}
          autoPrint={preview.print}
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
      {paying && (
        <PartialPaymentModal
          uid={activeBusinessId}
          invoice={vouchers.find((v) => v.id === paying.id) || paying}
          business={business}
          accounts={accounts}
          payments={payments}
          onClose={() => setPaying(null)}
        />
      )}
    </div>
  );
};

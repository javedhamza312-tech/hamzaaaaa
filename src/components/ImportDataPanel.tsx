import React, { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { loadExcel } from '../lib/exportLibs';
import { useBook } from '../context/BookContext';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { IMPORT_COLUMNS, ImportKind, ImportRow, parseImportTable } from '../lib/importData';
import { createCustomerWithAccount, createSupplierWithAccount, saveProduct } from '../services/firestoreService';

const LABELS: Record<ImportKind, string> = { products: 'Products', customers: 'Customers', suppliers: 'Suppliers' };

/** Bring existing products, customers and suppliers in from an Excel or CSV file. */
export const ImportDataPanel: React.FC = () => {
  const { activeBusinessId, products, accounts, can } = useBook();
  const [kind, setKind] = useState<ImportKind>('products');
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [message, setMessage] = useState('');

  const allowed: Record<ImportKind, boolean> = {
    products: can('manageInventory'),
    customers: can('manageCustomers'),
    suppliers: can('manageSuppliers'),
  };
  if (!Object.values(allowed).some(Boolean)) return null;

  const reset = () => {
    setRows([]);
    setFileName('');
    setProgress('');
  };

  const downloadTemplate = async () => {
    const XLSX = await loadExcel();
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([IMPORT_COLUMNS[kind]]), LABELS[kind]);
    XLSX.writeFile(book, `book-genius-${kind}-template.xlsx`);
  };

  const readFile = async (file: File) => {
    setMessage('');
    reset();
    try {
      const XLSX = await loadExcel();
      const book = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const table = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: '' });
      const category = kind === 'customers' ? 'Customers' : 'Suppliers';
      const existing =
        kind === 'products'
          ? {
              names: new Set(products.map((p) => p.name.toLowerCase())),
              codes: new Set(products.flatMap((p) => [p.sku, p.barcode]).filter(Boolean).map((c) => c!.toLowerCase())),
            }
          : { names: new Set(accounts.filter((a) => a.category === category).map((a) => a.name.toLowerCase())) };
      setRows(parseImportTable(kind, table, existing));
      setFileName(file.name);
    } catch (error) {
      setMessage(getFriendlyErrorMessage(error, 'Could not read this file.'));
    }
  };

  const importRow = async (row: ImportRow) => {
    const t = row.text;
    const n = row.numbers;
    if (kind === 'products') {
      await saveProduct(activeBusinessId, {
        name: t.Name,
        sku: t.SKU,
        barcode: t.Barcode,
        category: t.Category,
        unit: t.Unit || 'Pcs',
        purchaseRate: n['Purchase Rate'],
        saleRate: n['Sale Rate'],
        openingStock: n['Opening Stock'],
        currentStock: n['Opening Stock'],
        minStock: n['Minimum Stock'],
      });
    } else if (kind === 'customers') {
      await createCustomerWithAccount(activeBusinessId, {
        customerName: t.Name,
        phone: t.Phone,
        email: t.Email,
        address: t.Address,
        city: t.City,
        taxNumber: t.NTN,
        openingBalance: n['Opening Balance'],
        creditLimit: n['Credit Limit'],
        source: 'manual',
      });
    } else {
      await createSupplierWithAccount(activeBusinessId, {
        supplierName: t.Name,
        phone: t.Phone,
        email: t.Email,
        address: t.Address,
        city: t.City,
        taxNumber: t.NTN,
        openingBalance: n['Opening Balance'],
      });
    }
  };

  const good = rows.filter((r) => !r.error);
  const bad = rows.filter((r) => r.error);

  const runImport = async () => {
    if (busy || good.length === 0 || !allowed[kind]) return;
    setBusy(true);
    setMessage('');
    let done = 0;
    const failed: string[] = [];
    // One at a time: each record is saved completely or not at all.
    for (const row of good) {
      try {
        await importRow(row);
        done += 1;
      } catch (error) {
        failed.push(`Row ${row.line} (${row.text.Name}): ${getFriendlyErrorMessage(error, 'not saved')}`);
      }
      setProgress(`${done + failed.length} of ${good.length}`);
    }
    setBusy(false);
    reset();
    setMessage(
      `Imported ${done} ${LABELS[kind].toLowerCase()}.` +
        (failed.length ? ` ${failed.length} failed — ${failed.slice(0, 3).join(' | ')}` : '')
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Import from Excel / CSV</h3>
        <p className="text-xs text-slate-500">
          Download the template, fill one row per record, then upload it. Existing names are skipped.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <select
          value={kind}
          disabled={busy}
          onChange={(e) => {
            setKind(e.target.value as ImportKind);
            reset();
            setMessage('');
          }}
          aria-label="What to import"
          className="min-h-[40px] border border-slate-300 rounded-xl px-2.5 text-sm bg-white"
        >
          {(Object.keys(LABELS) as ImportKind[]).map((k) => (
            <option key={k} value={k} disabled={!allowed[k]}>
              {LABELS[k]}
            </option>
          ))}
        </select>
        <button type="button" onClick={downloadTemplate} className="min-h-[40px] px-3 border border-slate-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
          <Download className="w-3.5 h-3.5" /> Template
        </button>
        <label className="min-h-[40px] px-3 border border-[#087C46] text-[#087C46] rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
          <Upload className="w-3.5 h-3.5" /> Choose file
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            aria-label="Choose file"
            className="sr-only"
            disabled={busy || !allowed[kind]}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void readFile(file);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {message && <div role="status" className="text-xs rounded-xl p-2.5 bg-slate-50 border border-slate-200 text-slate-700">{message}</div>}

      {rows.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-slate-700">
            <span className="font-semibold">{fileName}</span>: {good.length} ready to import, {bad.length} with problems.
          </p>
          {bad.length > 0 && (
            <ul className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-2.5 max-h-32 overflow-y-auto">
              {bad.slice(0, 50).map((r) => (
                <li key={r.line}>
                  Row {r.line} {r.text.Name ? `(${r.text.Name})` : ''}: {r.error}
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || good.length === 0}
              onClick={() => void runImport()}
              className="min-h-[40px] px-4 bg-[#087C46] text-white text-xs font-semibold rounded-xl disabled:opacity-50 cursor-pointer"
            >
              {busy ? `Importing ${progress}…` : `Import ${good.length} ${LABELS[kind].toLowerCase()}`}
            </button>
            <button type="button" disabled={busy} onClick={reset} className="min-h-[40px] px-3 text-xs font-semibold text-slate-600 cursor-pointer">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

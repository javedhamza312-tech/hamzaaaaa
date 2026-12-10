import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { computeWarehouseStock, defaultWarehouseName, formatNumber, isService } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { saveWarehouse } from '../services/firestoreService';
import { Product } from '../types/accounting';

/** Stock of every product in every warehouse, with transfer and quick "add warehouse". */
export const WarehouseStockPanel: React.FC<{ onTransfer: (product: Product) => void }> = ({ onTransfer }) => {
  const { activeBusinessId, products, stockMovements, warehouses, can } = useBook();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const home = defaultWarehouseName(warehouses);

  const rows = useMemo(
    () =>
      products
        .filter((p) => !isService(p) && p.name.toLowerCase().includes(search.trim().toLowerCase()))
        .map((product) => ({
          product,
          split: computeWarehouseStock({ product, movements: stockMovements, defaultWarehouse: home }),
        })),
    [products, stockMovements, home, search]
  );

  // Configured warehouses first, plus any other location that already holds stock.
  const columns = useMemo(() => {
    const names = [home, ...warehouses.map((w) => w.name)];
    for (const row of rows) for (const [key, qty] of row.split) if (qty !== 0) names.push(key);
    return [...new Set(names)];
  }, [home, warehouses, rows]);

  const addWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || !can('manageInventory') || saving) return;
    if (columns.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setMessage(`A warehouse named "${clean}" already exists.`);
      return;
    }
    setSaving(true);
    setMessage('');
    try {
      // Keep a default warehouse: if none is saved yet, save the current one first.
      if (warehouses.length === 0) await saveWarehouse(activeBusinessId, { name: home, isDefault: true });
      await saveWarehouse(activeBusinessId, { name: clean, isDefault: false });
      setName('');
      setMessage(`Warehouse "${clean}" added.`);
    } catch (error) {
      setMessage(getFriendlyErrorMessage(error, 'Could not add the warehouse.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search product"
          aria-label="Search product"
          className="flex-1 min-w-[140px] min-h-[40px] border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        />
        {can('manageInventory') && (
          <form onSubmit={addWarehouse} className="flex gap-2 flex-1 min-w-[220px]">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="New warehouse name"
              aria-label="New warehouse name"
              maxLength={80}
              className="flex-1 min-w-0 min-h-[40px] border border-slate-300 rounded px-2.5 py-1.5 text-sm"
            />
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="min-h-[40px] px-3 bg-[#087C46] text-white text-xs font-semibold rounded flex items-center gap-1 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" /> Add Warehouse
            </button>
          </form>
        )}
      </div>

      {message && <div role="status" className="text-xs rounded p-2.5 bg-slate-50 border border-slate-200 text-slate-700">{message}</div>}
      {columns.length < 2 && (
        <p className="text-xs text-slate-500">Add a second warehouse to keep separate stock and transfer between them.</p>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-3 py-2">Product</th>
              {columns.map((column) => (
                <th key={column} className="text-right px-3 py-2 whitespace-nowrap">
                  {column}
                  {column === home ? ' (Main)' : ''}
                </th>
              ))}
              <th className="text-right px-3 py-2">Total</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 3} className="px-3 py-6 text-center text-slate-500">
                  No products found.
                </td>
              </tr>
            )}
            {rows.map(({ product, split }) => (
              <tr key={product.id}>
                <td className="px-3 py-2 font-semibold text-slate-900 whitespace-nowrap">{product.name}</td>
                {columns.map((column) => {
                  const qty = split.get(column) || 0;
                  return (
                    <td key={column} className={`px-3 py-2 text-right font-mono-num ${qty < 0 ? 'text-red-600' : 'text-slate-700'}`}>
                      {formatNumber(qty)}
                    </td>
                  );
                })}
                <td className="px-3 py-2 text-right font-mono-num font-bold text-slate-900">
                  {formatNumber(product.currentStock)} {product.unit}
                </td>
                <td className="px-3 py-2 text-right">
                  {can('manageInventory') && columns.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onTransfer(product)}
                      className="min-h-[36px] px-2.5 border border-[#087C46] text-[#087C46] rounded font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" /> Transfer
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

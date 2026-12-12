import React, { useState } from 'react';
import { Printer, Wand2 } from 'lucide-react';
import type jsPDF from 'jspdf';
import { loadPdfLibs } from '../lib/exportLibs';
import { withUrduText } from '../lib/pdfUrdu';
import { useBook } from '../context/BookContext';
import { canEncodeBarcode, code128Widths, generateProductCode } from '../lib/barcode';
import { formatCurrency } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { setProductBarcode } from '../services/firestoreService';
import { Product } from '../types/accounting';

const codeOf = (p: Product) => (p.barcode || p.sku || '').trim();

/** Keeps what the PDF can draw: Latin characters, and Urdu (see lib/pdfUrdu). */
const latin = (text: string) => text.replace(/[^\x20-\x7e\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFC]/g, '').trim();

async function buildLabelPdf(
  labels: Array<{ product: Product; code: string }>,
  businessName: string,
  currency: string
): Promise<jsPDF> {
  const { jsPDF } = await loadPdfLibs();
  // A4 sheet, 3 columns x 8 rows (70 x 37 mm labels).
  const doc = withUrduText(new jsPDF({ unit: 'mm', format: 'a4' }));
  labels.forEach(({ product, code }, index) => {
    if (index > 0 && index % 24 === 0) doc.addPage();
    const cell = index % 24;
    const x = (cell % 3) * 70;
    const y = Math.floor(cell / 3) * 37 + 0.5;
    const center = x + 35;

    doc.setFont('helvetica', 'normal').setFontSize(7);
    doc.text(latin(businessName).slice(0, 40), center, y + 5, { align: 'center' });
    doc.setFont('helvetica', 'bold').setFontSize(8.5);
    doc.text(latin(product.name).slice(0, 34) || code, center, y + 9.5, { align: 'center' });

    const widths = code128Widths(code);
    const modules = widths.reduce((a, b) => a + b, 0);
    const module = Math.min(60 / modules, 0.5);
    let barX = center - (modules * module) / 2;
    doc.setFillColor(0, 0, 0);
    widths.forEach((width, i) => {
      if (i % 2 === 0) doc.rect(barX, y + 12, width * module, 13, 'F');
      barX += width * module;
    });

    doc.setFont('courier', 'normal').setFontSize(8);
    doc.text(code, center, y + 28.5, { align: 'center' });
    doc.setFont('helvetica', 'bold').setFontSize(9);
    doc.text(formatCurrency(product.saleRate, currency).replace(/[^\x20-\x7e]/g, ' '), center, y + 33, { align: 'center' });
  });
  return doc;
}

/** Choose products and quantities, then download a printable sheet of barcode labels. */
export const BarcodeLabelsPanel: React.FC = () => {
  const { activeBusinessId, business, products, can } = useBook();
  const [search, setSearch] = useState('');
  const [copies, setCopies] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const visible = products.filter((p) =>
    `${p.name} ${p.sku || ''} ${p.barcode || ''}`.toLowerCase().includes(search.trim().toLowerCase())
  );
  const missing = products.filter((p) => !codeOf(p));
  const total = Object.values(copies).reduce((a, b) => a + b, 0);

  const setCopy = (id: string, value: string) =>
    setCopies((current) => ({ ...current, [id]: Math.min(240, Math.max(0, Math.floor(Number(value) || 0))) }));

  const generate = async () => {
    if (busy || !can('manageInventory')) return;
    setBusy(true);
    setMessage('');
    const used = new Set(products.map((p) => p.barcode || '').filter(Boolean));
    let done = 0;
    try {
      for (const product of missing) {
        const code = generateProductCode(used);
        used.add(code);
        await setProductBarcode(activeBusinessId, product.id, code);
        done += 1;
      }
      setMessage(`Created barcodes for ${done} products.`);
    } catch (error) {
      setMessage(`${done} created. ${getFriendlyErrorMessage(error, 'The rest could not be saved.')}`);
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    setMessage('');
    const labels = products.flatMap((product) => {
      const code = codeOf(product);
      return canEncodeBarcode(code) ? Array.from({ length: copies[product.id] || 0 }, () => ({ product, code })) : [];
    });
    if (labels.length === 0) {
      setMessage('Enter how many labels you need next to at least one product that has a barcode.');
      return;
    }
    if (labels.length > 480) {
      setMessage('Print up to 480 labels at a time.');
      return;
    }
    void buildLabelPdf(labels, business?.businessName || '', business?.currency || 'PKR').then((doc) =>
      doc.save('barcode-labels.pdf')
    );
    setMessage(`${labels.length} labels saved to barcode-labels.pdf. Print it at 100% (actual size).`);
  };

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search product, SKU or barcode"
          aria-label="Search product, SKU or barcode"
          className="flex-1 min-w-[160px] min-h-[40px] border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        />
        {missing.length > 0 && can('manageInventory') && (
          <button type="button" disabled={busy} onClick={() => void generate()} className="min-h-[40px] px-3 border border-[#087C46] text-[#087C46] rounded text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer">
            <Wand2 className="w-3.5 h-3.5" /> {busy ? 'Creating…' : `Create barcodes (${missing.length})`}
          </button>
        )}
        <button type="button" onClick={download} disabled={total === 0} className="min-h-[40px] px-3 bg-[#087C46] text-white rounded text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer">
          <Printer className="w-3.5 h-3.5" /> Download labels PDF ({total})
        </button>
      </div>

      {message && <div role="status" className="text-xs rounded p-2.5 bg-slate-50 border border-slate-200 text-slate-700">{message}</div>}

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {visible.length === 0 && <p className="p-6 text-center text-xs text-slate-500">No products found.</p>}
        {visible.map((product) => {
          const code = codeOf(product);
          const printable = canEncodeBarcode(code);
          return (
            <div key={product.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">{product.name}</div>
                <div className="text-[11px] text-slate-500 font-mono-num truncate">
                  {code ? (printable ? code : `${code} — cannot be printed, use English letters/numbers`) : 'No barcode yet'}
                </div>
              </div>
              <input
                type="number"
                min={0}
                max={240}
                inputMode="numeric"
                disabled={!printable}
                value={copies[product.id] || ''}
                onChange={(e) => setCopy(product.id, e.target.value)}
                placeholder="Qty"
                aria-label={`Labels for ${product.name}`}
                className="w-20 min-h-[38px] border border-slate-300 rounded px-2 text-sm text-right disabled:opacity-40"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

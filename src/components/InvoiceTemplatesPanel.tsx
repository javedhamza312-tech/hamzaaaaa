import React, { useMemo, useState } from 'react';
import { confirmDelete } from '../lib/confirmDelete';
import {
  Check,
  Edit2,
  LayoutTemplate,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useBook } from '../context/BookContext';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { deleteInvoiceTemplate, saveInvoiceTemplate } from '../services/firestoreService';
import {
  InvoiceTemplateConfig,
  InvoiceTemplatePreset,
} from '../types/accounting';
import { BUILTIN_TEMPLATE_PRESETS } from './InvoicePreviewModal';

const ACCENT_SWATCHES = [
  '#087C46',
  '#00A86B',
  '#0F766E',
  '#1D4ED8',
  '#1E293B',
  '#7C2D12',
];

export const InvoiceTemplatesPanel: React.FC = () => {
  const { activeBusinessId, can, business, invoiceTemplates } = useBook();
  const [editing, setEditing] = useState<InvoiceTemplateConfig | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('Custom Classic Green');
  const [preset, setPreset] = useState<InvoiceTemplatePreset>('classic_green');
  const [accentColor, setAccentColor] = useState('#087C46');
  const [fontStyle, setFontStyle] = useState<'sans' | 'serif' | 'mono'>('sans');
  const [paperSize, setPaperSize] = useState<'a4' | 'receipt_80mm'>('a4');
  const [invoiceTitle, setInvoiceTitle] = useState('SALES INVOICE');
  const [headerNote, setHeaderNote] = useState('');
  const [footerNote, setFooterNote] = useState('');
  const [termsAndConditions, setTermsAndConditions] = useState('');
  const [bankPaymentDetails, setBankPaymentDetails] = useState('');
  const [showLogo, setShowLogo] = useState(true);
  const [showSignature, setShowSignature] = useState(true);
  const [showTaxBreakdown, setShowTaxBreakdown] = useState(true);
  const [showAmountInWords, setShowAmountInWords] = useState(true);
  const [showPaymentHistory, setShowPaymentHistory] = useState(true);
  const [isDefault, setIsDefault] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openNewFromPreset = (presetItem?: (typeof BUILTIN_TEMPLATE_PRESETS)[number]) => {
    setEditing(null);
    const p = presetItem || BUILTIN_TEMPLATE_PRESETS[0];
    setName(`${p.label} Template`);
    setPreset(p.preset);
    setAccentColor(p.accentColor);
    setFontStyle('sans');
    setPaperSize(p.paperSize);
    setInvoiceTitle(p.preset === 'international_tax' ? 'TAX INVOICE' : 'SALES INVOICE');
    setHeaderNote('');
    setFooterNote(business?.invoiceFooter || 'Thank you for your business!');
    setTermsAndConditions(business?.defaultTerms || '');
    setBankPaymentDetails(business?.bankDetails || '');
    setShowLogo(true);
    setShowSignature(true);
    setShowTaxBreakdown(true);
    setShowAmountInWords(true);
    setShowPaymentHistory(true);
    setIsDefault(invoiceTemplates.length === 0);
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (tpl: InvoiceTemplateConfig) => {
    setEditing(tpl);
    setName(tpl.name);
    setPreset(tpl.preset);
    setAccentColor(tpl.accentColor || '#087C46');
    setFontStyle(tpl.fontStyle || 'sans');
    setPaperSize(tpl.paperSize || 'a4');
    setInvoiceTitle(tpl.invoiceTitle || 'SALES INVOICE');
    setHeaderNote(tpl.headerNote || '');
    setFooterNote(tpl.footerNote || '');
    setTermsAndConditions(tpl.termsAndConditions || '');
    setBankPaymentDetails(tpl.bankPaymentDetails || '');
    setShowLogo(tpl.showLogo);
    setShowSignature(tpl.showSignature);
    setShowTaxBreakdown(tpl.showTaxBreakdown);
    setShowAmountInWords(tpl.showAmountInWords);
    setShowPaymentHistory(tpl.showPaymentHistory);
    setIsDefault(tpl.isDefault);
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !can('manageBusiness')) return;
    if (!name.trim()) {
      setError('Template name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveInvoiceTemplate(activeBusinessId, {
        id: editing?.id,
        name: name.trim(),
        preset,
        accentColor,
        fontStyle,
        paperSize,
        invoiceTitle: invoiceTitle.trim() || 'SALES INVOICE',
        headerNote: headerNote.trim(),
        footerNote: footerNote.trim(),
        termsAndConditions: termsAndConditions.trim(),
        bankPaymentDetails: bankPaymentDetails.trim(),
        showLogo,
        showSignature,
        showTaxBreakdown,
        showAmountInWords,
        showPaymentHistory,
        isDefault,
      });
      setModalOpen(false);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to save template.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefault = async (tpl: InvoiceTemplateConfig) => {
    if (!activeBusinessId || !can('manageBusiness')) return;
    await saveInvoiceTemplate(activeBusinessId, {
      ...tpl,
      isDefault: true,
    });
  };

  const handleDelete = async (tplId: string) => {
    if (!activeBusinessId || !can('manageBusiness')) return;
    if (!(await confirmDelete())) return;
    await deleteInvoiceTemplate(activeBusinessId, tplId);
  };

  const fontClass = useMemo(
    () =>
      fontStyle === 'serif' ? 'font-serif' : fontStyle === 'mono' ? 'font-mono' : 'font-sans',
    [fontStyle]
  );

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-md p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[#17251D] flex items-center gap-1.5">
            <LayoutTemplate className="w-4 h-4 text-[#087C46]" />
            Invoice Template Designer
          </h3>
          <p className="text-xs text-slate-500">
            Customize invoice styles, branding, 80mm receipt or A4 layouts, terms &amp; bank details.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openNewFromPreset()}
          className="px-3.5 py-2 bg-[#087C46] hover:bg-[#066237] text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> New Custom Template
        </button>
      </div>

      {/* 6 Built-in Standard Presets */}
      <div className="bg-white border border-slate-200 rounded-md p-3.5">
        <div className="text-xs font-bold text-slate-600 uppercase tracking-wide mb-2.5">
          6 Built-in Professional Presets (Click to Customize)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {BUILTIN_TEMPLATE_PRESETS.map((p) => (
            <button
              key={p.preset}
              type="button"
              onClick={() => openNewFromPreset(p)}
              className="border border-slate-200 hover:border-[#087C46] rounded p-3 text-left transition-colors bg-[#F5F8F6]/60 hover:bg-emerald-50/40 cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">{p.label}</span>
                <span
                  className="w-4 h-4 rounded-full border border-white shadow-xs shrink-0"
                  style={{ backgroundColor: p.accentColor }}
                />
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Paper: {p.paperSize === 'receipt_80mm' ? '80mm Thermal Receipt' : 'A4 Standard'}
              </div>
              <div className="mt-2 text-[11px] font-semibold text-[#087C46]">
                + Customize &amp; Save
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Saved Custom Templates */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
          Your Saved Templates ({invoiceTemplates.length})
        </div>
        {invoiceTemplates.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No custom templates saved yet. Pick a preset above or create a new template.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {invoiceTemplates.map((tpl) => {
              const isDef = tpl.isDefault || business?.defaultTemplateId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-6 h-6 rounded border border-slate-200 shrink-0"
                      style={{ backgroundColor: tpl.accentColor }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {tpl.name}
                        </span>
                        {isDef && (
                          <span className="px-1.5 py-0.5 bg-emerald-100 text-[#087C46] rounded text-[10px] font-bold flex items-center gap-0.5">
                            <Check className="w-3 h-3" /> Default
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Preset: {tpl.preset} · Paper: {tpl.paperSize === 'receipt_80mm' ? '80mm' : 'A4'} · Font: {tpl.fontStyle} · Title: {tpl.invoiceTitle}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {!isDef && (
                      <button
                        type="button"
                        onClick={() => handleSetDefault(tpl)}
                        className="px-2.5 py-1 border border-slate-300 rounded text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                      >
                        <Star className="w-3 h-3 text-amber-500" /> Set Default
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(tpl)}
                      className="px-2.5 py-1 border border-slate-300 rounded text-xs font-semibold text-[#087C46] hover:bg-emerald-50 flex items-center gap-1 cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(tpl.id)}
                      className="p-1.5 border border-red-200 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                      title="Delete Template"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Template Designer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between shrink-0">
              <h3 className="text-sm font-bold">
                {editing ? 'Edit Invoice Template' : 'Customize Invoice Template'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-4">
              {error && (
                <div className="mb-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded p-2">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Left: Settings Controls */}
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Template Name *
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Base Preset
                      </label>
                      <select
                        value={preset}
                        onChange={(e) => setPreset(e.target.value as InvoiceTemplatePreset)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                      >
                        {BUILTIN_TEMPLATE_PRESETS.map((p) => (
                          <option key={p.preset} value={p.preset}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Document Title
                      </label>
                      <input
                        type="text"
                        value={invoiceTitle}
                        onChange={(e) => setInvoiceTitle(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Font Family
                      </label>
                      <select
                        value={fontStyle}
                        onChange={(e) => setFontStyle(e.target.value as 'sans' | 'serif' | 'mono')}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                      >
                        <option value="sans">Sans-Serif</option>
                        <option value="serif">Classic Serif</option>
                        <option value="mono">Monospace</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Paper Size
                      </label>
                      <select
                        value={paperSize}
                        onChange={(e) => setPaperSize(e.target.value as 'a4' | 'receipt_80mm')}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                      >
                        <option value="a4">A4 Standard</option>
                        <option value="receipt_80mm">80mm Receipt</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      {ACCENT_SWATCHES.map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => setAccentColor(col)}
                          className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                            accentColor === col ? 'border-black scale-110' : 'border-white'
                          }`}
                          style={{ backgroundColor: col }}
                        />
                      ))}
                      <input
                        type="color"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="w-8 h-7 border border-slate-300 rounded cursor-pointer"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Header Note</label>
                    <input
                      type="text"
                      value={headerNote}
                      onChange={(e) => setHeaderNote(e.target.value)}
                      placeholder="Optional tagline or branch info"
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      Terms &amp; Conditions
                    </label>
                    <textarea
                      rows={2}
                      value={termsAndConditions}
                      onChange={(e) => setTermsAndConditions(e.target.value)}
                      placeholder="Goods once sold cannot be returned after 7 days..."
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      Bank / Payment Instructions
                    </label>
                    <textarea
                      rows={2}
                      value={bankPaymentDetails}
                      onChange={(e) => setBankPaymentDetails(e.target.value)}
                      placeholder="Bank Name, Account Title, IBAN / SWIFT..."
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Footer Note</label>
                    <input
                      type="text"
                      value={footerNote}
                      onChange={(e) => setFooterNote(e.target.value)}
                      placeholder="Thank you for your business!"
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={showLogo} onChange={(e) => setShowLogo(e.target.checked)} className="accent-[#087C46]" />
                      Show Business Logo
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={showSignature} onChange={(e) => setShowSignature(e.target.checked)} className="accent-[#087C46]" />
                      Show Signature
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={showTaxBreakdown} onChange={(e) => setShowTaxBreakdown(e.target.checked)} className="accent-[#087C46]" />
                      Show Tax Breakdown
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={showAmountInWords} onChange={(e) => setShowAmountInWords(e.target.checked)} className="accent-[#087C46]" />
                      Show Amount in Words
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={showPaymentHistory} onChange={(e) => setShowPaymentHistory(e.target.checked)} className="accent-[#087C46]" />
                      Show Payment History
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-bold text-[#087C46] cursor-pointer">
                      <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} className="accent-[#087C46]" />
                      Set as Default Template
                    </label>
                  </div>
                </div>

                {/* Right: Live Mini Preview */}
                <div className="bg-slate-100 border border-slate-200 rounded p-3 flex flex-col items-center justify-center">
                  <div className="text-[11px] font-bold text-slate-500 mb-2 uppercase">
                    Live Preview ({paperSize === 'receipt_80mm' ? '80mm Receipt' : 'A4 Sheet'})
                  </div>
                  <div
                    className={`bg-white border border-slate-300 shadow-sm overflow-hidden ${fontClass} ${
                      paperSize === 'receipt_80mm' ? 'w-60' : 'w-full'
                    }`}
                  >
                    <div
                      className="px-3 py-2.5 flex items-center justify-between"
                      style={{
                        backgroundColor: preset === 'minimal_white' ? '#F8FAFC' : accentColor,
                        color: preset === 'minimal_white' ? '#0F172A' : '#FFFFFF',
                        borderBottom: preset === 'minimal_white' ? `2px solid ${accentColor}` : 'none',
                      }}
                    >
                      <div>
                        <div className="font-bold text-xs">{business?.businessName || 'HISABPRO GLOBAL'}</div>
                        <div className="text-[9px] opacity-85">{business?.phone || '+92-300-0000000'}</div>
                        {headerNote && <div className="text-[9px] italic opacity-85">{headerNote}</div>}
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-xs">{invoiceTitle || 'SALES INVOICE'}</div>
                        <div className="text-[9px]">#INV-0001</div>
                      </div>
                    </div>
                    <div className="p-3 space-y-2 text-[10px]">
                      <div className="flex justify-between">
                        <span><strong>Bill To:</strong> Sample Customer</span>
                        <span><strong>Date:</strong> 2026-11-16</span>
                      </div>
                      <div className="border border-slate-200 rounded overflow-hidden">
                        <div
                          className="px-2 py-1 text-white font-bold grid grid-cols-4"
                          style={{ backgroundColor: accentColor }}
                        >
                          <span className="col-span-2">Item</span>
                          <span className="text-right">Qty</span>
                          <span className="text-right">Total</span>
                        </div>
                        <div className="px-2 py-1 grid grid-cols-4 border-t border-slate-100">
                          <span className="col-span-2">Standard Product</span>
                          <span className="text-right">2 Pcs</span>
                          <span className="text-right font-mono-num">2,000</span>
                        </div>
                      </div>
                      {showTaxBreakdown && (
                        <div className="text-right text-[9px] text-slate-600">Tax (18%): 360.00</div>
                      )}
                      <div className="text-right font-bold text-xs" style={{ color: accentColor }}>
                        Total: {business?.currency || 'PKR'} 2,360.00
                      </div>
                      {showAmountInWords && (
                        <div className="text-[9px] bg-slate-50 px-2 py-1 rounded">
                          In Words: Two Thousand Three Hundred Sixty Only
                        </div>
                      )}
                      {termsAndConditions && (
                        <div className="text-[9px] text-slate-500 border-t border-slate-100 pt-1">
                          <strong>Terms:</strong> {termsAndConditions}
                        </div>
                      )}
                      {bankPaymentDetails && (
                        <div className="text-[9px] text-slate-500">
                          <strong>Bank:</strong> {bankPaymentDetails}
                        </div>
                      )}
                      <div className="flex justify-between items-end pt-2 border-t border-slate-100 text-[9px] text-slate-500">
                        <span>{footerNote || 'Thank you!'}</span>
                        {showSignature && <span className="border-t border-slate-400 pt-0.5">Authorized Sign</span>}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 border border-slate-300 rounded text-xs font-semibold bg-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#087C46] hover:bg-[#066237] text-white rounded text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

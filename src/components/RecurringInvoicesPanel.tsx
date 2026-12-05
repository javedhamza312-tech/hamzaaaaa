import { AccountLink } from './AccountLink';
import React, { useMemo, useState } from 'react';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { confirmAndDelete } from '../lib/confirmDelete';
import {
  AlertCircle,
  Bell,
  Edit2,
  History,
  Mail,
  MessageCircle,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { buildEmailShareUrl } from '../lib/exportUtils';
import { messageUrl } from '../lib/messageTemplates';
import { useVoucherMessage } from '../lib/useMessageText';
import {
  deleteRecurringRule,
  generateInvoiceFromRecurringRule,
  saveRecurringRule,
  updateRecurringRuleStatus,
} from '../services/firestoreService';
import {
  RecurringFrequency,
  RecurringInvoiceRule,
  VoucherLineItem,
  round2,
  todayISO,
} from '../types/accounting';
import { NumericInput } from './NumericInput';

const FREQ_LABELS: Record<RecurringFrequency, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly (3 Months)',
  half_yearly: 'Half-Yearly (6 Months)',
  yearly: 'Yearly',
  custom: 'Custom Interval (Days)',
};

export const RecurringInvoicesPanel: React.FC = () => {
  const formatDate = useFormatDate();
  const {
    activeBusinessId,
    can,
    business,
    accounts,
    products,
    taxRates,
    vouchers,
    recurringRules,
    invoiceTemplates,
    nextVoucherNumber,
  } = useBook();
  const voucherMessage = useVoucherMessage();

  const currency = business?.currency || 'PKR';
  const today = todayISO();
  const customers = useMemo(() => accounts.filter((a) => isActiveAccount(a) && a.category === 'Customers'), [accounts]);
  const activeTaxes = useMemo(() => taxRates.filter((t) => t.isActive), [taxRates]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringInvoiceRule | null>(null);
  const [historyRule, setHistoryRule] = useState<RecurringInvoiceRule | null>(null);

  // Form states
  const [ruleNumber, setRuleNumber] = useState('');
  const [title, setTitle] = useState('');
  const [partyAccountId, setPartyAccountId] = useState('');
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [customIntervalDays, setCustomIntervalDays] = useState('30');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState('');
  const [autoMode, setAutoMode] = useState<'draft' | 'issued'>('issued');
  const [templateId, setTemplateId] = useState('');
  const [termsAndConditions, setTermsAndConditions] = useState('');
  const [narration, setNarration] = useState('');
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [discountPct, setDiscountPct] = useState('');
  const [otherChargesInput, setOtherChargesInput] = useState('');
  const [items, setItems] = useState<VoucherLineItem[]>([]);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const makeEmptyItem = (): VoucherLineItem => ({
    productId: '',
    name: '',
    itemType: 'service',
    unit: 'Month',
    quantity: 1,
    rate: 0,
    discountPercent: 0,
    discountAmount: 0,
    taxRateId: '',
    taxName: 'No Tax',
    taxRate: 0,
    taxAmount: 0,
    lineTotal: 0,
  });

  const openNew = () => {
    setEditingRule(null);
    setRuleNumber(nextVoucherNumber('recurring'));
    setTitle('');
    setPartyAccountId(customers[0]?.id || '');
    setFrequency('monthly');
    setCustomIntervalDays('30');
    setStartDate(today);
    setEndDate('');
    setAutoMode('issued');
    setTemplateId(business?.defaultTemplateId || '');
    setTermsAndConditions(business?.defaultTerms || '');
    setNarration('');
    setTaxRatePct('0');
    setDiscountPct('');
    setOtherChargesInput('');
    setItems([makeEmptyItem()]);
    setModalOpen(true);
  };

  const openEdit = (rule: RecurringInvoiceRule) => {
    setEditingRule(rule);
    setRuleNumber(rule.ruleNumber);
    setTitle(rule.title);
    setPartyAccountId(rule.partyAccountId || '');
    setFrequency(rule.frequency);
    setCustomIntervalDays(String(rule.customIntervalDays || 30));
    setStartDate(rule.startDate);
    setEndDate(rule.endDate || '');
    setAutoMode(rule.autoMode);
    setTemplateId(rule.templateId || '');
    setTermsAndConditions(rule.termsAndConditions || '');
    setNarration(rule.narration || '');
    setTaxRatePct(String(rule.taxRatePercent || 0));
    setDiscountPct(rule.discountPercent ? String(rule.discountPercent) : '');
    setOtherChargesInput(rule.otherCharges ? String(rule.otherCharges) : '');
    setItems(rule.items && rule.items.length > 0 ? rule.items : [makeEmptyItem()]);
    setModalOpen(true);
  };

  const totals = useMemo(() => {
    const subtotal = round2(items.reduce((s, r) => s + r.quantity * r.rate, 0));
    const discP = Math.min(100, Math.max(0, Number(discountPct) || 0));
    const discountAmount = round2((subtotal * discP) / 100);
    const taxable = round2(Math.max(0, subtotal - discountAmount));
    const taxP = Math.min(100, Math.max(0, Number(taxRatePct) || 0));
    const taxAmount = round2((taxable * taxP) / 100);
    const otherCharges = round2(Math.max(0, Number(otherChargesInput) || 0));
    const grandTotal = round2(taxable + taxAmount + otherCharges);
    return { subtotal, discP, discountAmount, taxable, taxP, taxAmount, otherCharges, grandTotal };
  }, [items, discountPct, taxRatePct, otherChargesInput]);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !business || !can('createInvoices')) return;
    const customer = customers.find((c) => c.id === partyAccountId);
    if (!customer) {
      setFeedback({ type: 'err', msg: 'Please select a Customer account.' });
      return;
    }
    const validItems = items
      .filter((it) => it.name.trim() && it.quantity > 0)
      .map((it) => ({
        ...it,
        lineTotal: round2(it.quantity * it.rate),
      }));
    if (validItems.length === 0 || totals.grandTotal <= 0) {
      setFeedback({ type: 'err', msg: 'Add at least one item/service with amount > 0.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await saveRecurringRule(activeBusinessId, {
        id: editingRule?.id,
        ruleNumber: ruleNumber.trim() || nextVoucherNumber('recurring'),
        title: title.trim() || `${customer.name} ${FREQ_LABELS[frequency]}`,
        partyAccount: customer,
        items: validItems,
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        discountType: 'percent',
        discountPercent: totals.discP,
        taxAmount: totals.taxAmount,
        taxEnabled: totals.taxAmount > 0,
        taxMode: 'exclusive',
        taxRatePercent: totals.taxP,
        taxBreakdown:
          totals.taxAmount > 0
            ? [
                {
                  taxName: `Tax ${totals.taxP}%`,
                  rate: totals.taxP,
                  taxMode: 'exclusive',
                  taxableAmount: totals.taxable,
                  taxAmount: totals.taxAmount,
                },
              ]
            : [],
        otherCharges: totals.otherCharges,
        grandTotal: totals.grandTotal,
        frequency,
        customIntervalDays: Number(customIntervalDays) || 30,
        startDate,
        endDate: endDate || undefined,
        nextRunDate: editingRule ? editingRule.nextRunDate : startDate,
        autoMode,
        templateId,
        termsAndConditions,
        narration,
        business,
      });
      setModalOpen(false);
      setFeedback({ type: 'ok', msg: 'Recurring invoice schedule saved.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'Failed to save recurring rule.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateNow = async (rule: RecurringInvoiceRule) => {
    if (!activeBusinessId || !business || !can('createInvoices')) return;
    setBusyId(rule.id);
    setFeedback(null);
    try {
      const inv = await generateInvoiceFromRecurringRule(activeBusinessId, rule, {
        accounts,
        products,
        business,
        runDateOverride: today,
      });
      setFeedback({
        type: 'ok',
        msg: `Generated ${inv.isDraft ? 'Draft' : 'Issued'} Invoice #${inv.voucherNumber} for ${rule.partyName}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: getFriendlyErrorMessage(err, 'Failed to generate invoice.'),
      });
    } finally {
      setBusyId(null);
    }
  };

  const overdueInvoices = useMemo(() => {
    return vouchers.filter(
      (v) =>
        v.voucherType === 'sales' &&
        v.status !== 'draft' &&
        v.status !== 'cancelled' &&
        v.remainingAmount > 0.001 &&
        v.dueDate &&
        v.dueDate < today
    );
  }, [vouchers, today]);

  const dueCount = useMemo(
    () =>
      recurringRules.filter(
        (r) =>
          r.status === 'active' &&
          r.nextRunDate <= today &&
          (!r.endDate || r.nextRunDate <= r.endDate)
      ).length,
    [recurringRules, today]
  );

  const historyVouchers = useMemo(() => {
    if (!historyRule) return [];
    return vouchers.filter((v) => v.convertedFromId === historyRule.id);
  }, [historyRule, vouchers]);

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`px-3.5 py-2.5 rounded border text-xs flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-[#087C46]'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary KPIs + Header */}
      <div className="bg-white border border-slate-200 rounded-md p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[#17251D] flex items-center gap-1.5">
            <RefreshCw className="w-4 h-4 text-[#087C46]" />
            Recurring Invoices &amp; Automated Reminders
          </h3>
          <p className="text-xs text-slate-500">
            Active: <strong>{recurringRules.filter((r) => r.status === 'active').length}</strong> · Due Today:{' '}
            <strong className="text-orange-600">{dueCount}</strong> · Overdue Receivables:{' '}
            <strong className="text-red-600">{overdueInvoices.length}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="px-3.5 py-2 bg-[#087C46] hover:bg-[#066237] text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> New Recurring Schedule
        </button>
      </div>

      {/* Recurring Rules Table */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
          Recurring Schedules ({recurringRules.length})
        </div>
        {recurringRules.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No recurring invoice rules configured yet. Create subscriptions, retainers, or monthly rent billing rules.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left">Schedule</th>
                  <th className="px-3 py-2 text-left">Customer</th>
                  <th className="px-3 py-2 text-left">Frequency</th>
                  <th className="px-3 py-2 text-left">Next Run</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-center">Runs</th>
                  <th className="px-3 py-2 text-center">Status</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recurringRules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{rule.title}</div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        #{rule.ruleNumber} · Mode: {rule.autoMode}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-800">
                      <AccountLink name={rule.partyName} />
                    </td>
                    <td className="px-3 py-2.5">{FREQ_LABELS[rule.frequency]}</td>
                    <td className="px-3 py-2.5 font-mono-num">
                      <div>{formatDate(rule.nextRunDate)}</div>
                      {rule.lastRunDate && (
                        <div className="text-[10px] text-slate-400">Last: {rule.lastRunDate}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num font-bold text-[#087C46]">
                      {formatCurrency(rule.grandTotal, currency)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono-num">{rule.generatedCount}</td>
                    <td className="px-3 py-2.5 text-center">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          rule.status === 'active'
                            ? 'bg-emerald-100 text-[#087C46]'
                            : rule.status === 'paused'
                              ? 'bg-amber-100 text-amber-800'
                              : rule.status === 'completed'
                                ? 'bg-blue-100 text-blue-700'
                                : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {rule.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {rule.status === 'active' && (
                          <button
                            type="button"
                            disabled={busyId === rule.id}
                            onClick={() => handleGenerateNow(rule)}
                            title="Generate Invoice Now"
                            className="px-2 py-1 bg-[#087C46] text-white rounded text-[11px] font-semibold hover:bg-[#066237] cursor-pointer"
                          >
                            {busyId === rule.id ? '...' : 'Generate'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setHistoryRule(rule)}
                          title="Generated Invoice History"
                          className="p-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(rule)}
                          title="Edit Schedule"
                          className="p-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        {rule.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => activeBusinessId && updateRecurringRuleStatus(activeBusinessId, rule.id, 'paused')}
                            title="Pause Schedule"
                            className="p-1 border border-amber-300 rounded text-amber-700 hover:bg-amber-50 cursor-pointer"
                          >
                            <Pause className="w-3.5 h-3.5" />
                          </button>
                        ) : rule.status === 'paused' ? (
                          <button
                            type="button"
                            onClick={() => activeBusinessId && updateRecurringRuleStatus(activeBusinessId, rule.id, 'active')}
                            title="Resume Schedule"
                            className="p-1 border border-emerald-300 rounded text-[#087C46] hover:bg-emerald-50 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                        {rule.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => activeBusinessId && updateRecurringRuleStatus(activeBusinessId, rule.id, 'cancelled')}
                            title="Cancel Schedule"
                            className="p-1 border border-slate-300 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => activeBusinessId && void confirmAndDelete(() => deleteRecurringRule(activeBusinessId, rule.id))}
                          title="Delete Rule"
                          className="p-1 border border-red-200 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Overdue Payment Reminders */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-3.5 py-2.5 bg-amber-50/80 border-b border-amber-200 flex items-center justify-between">
          <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-amber-600" />
            Overdue Invoice Reminders ({overdueInvoices.length})
          </span>
        </div>
        {overdueInvoices.length === 0 ? (
          <div className="p-4 text-xs text-slate-500 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-[#087C46]" /> All issued invoices are current! No overdue reminders pending.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {overdueInvoices.map((inv) => (
              <div
                key={inv.id}
                className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900">#{inv.voucherNumber}</span>
                  <span className="text-slate-600 ml-2">{inv.partyName}</span>
                  <span className="text-red-600 font-semibold ml-2">
                    Due {formatDate(inv.dueDate)} · Balance: {formatCurrency(inv.remainingAmount, currency)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <a
                    href={messageUrl('whatsapp', inv.customerPhone, voucherMessage(inv))}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 bg-[#25D366] text-white rounded text-[11px] font-bold flex items-center gap-1"
                  >
                    <MessageCircle className="w-3 h-3" /> WhatsApp Reminder
                  </a>
                  <a
                    href={buildEmailShareUrl(inv, business, undefined, voucherMessage(inv))}
                    className="px-2.5 py-1 border border-slate-300 bg-white text-slate-700 rounded text-[11px] font-semibold flex items-center gap-1"
                  >
                    <Mail className="w-3 h-3" /> Email
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Rule Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {editingRule ? 'Edit Recurring Schedule' : 'Create Recurring Invoice Rule'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-600 mb-1">Schedule Title *</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Monthly Retainer / Subscription"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Rule #</label>
                  <input
                    type="text"
                    value={ruleNumber}
                    onChange={(e) => setRuleNumber(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Customer *</label>
                  <select
                    value={partyAccountId}
                    onChange={(e) => setPartyAccountId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                  >
                    <option value="">-- Select Customer --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Auto Generation Mode</label>
                  <select
                    value={autoMode}
                    onChange={(e) => setAutoMode(e.target.value as 'draft' | 'issued')}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                  >
                    <option value="issued">Issued (Posts Ledger &amp; Receivable)</option>
                    <option value="draft">Draft (Requires Review &amp; Approval)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Frequency</label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
                  >
                    {Object.entries(FREQ_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
                {frequency === 'custom' && (
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Every (Days)</label>
                    <NumericInput
                      allowDecimal={false}
                      min={1}
                      value={customIntervalDays}
                      onValueChange={(raw) => setCustomIntervalDays(raw)}
                      placeholder="30"
                      className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-num"
                    />
                  </div>
                )}
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">End Date (Opt.)</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5"
                  />
                </div>
              </div>

              {/* Recurring Items */}
              <div className="border border-slate-200 rounded overflow-hidden">
                <div className="bg-slate-50 px-3 py-1.5 border-b border-slate-200 flex items-center justify-between">
                  <span className="font-bold text-slate-700">Recurring Items / Services</span>
                  <button
                    type="button"
                    onClick={() => setItems((prev) => [...prev, makeEmptyItem()])}
                    className="font-semibold text-[#087C46] flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Item
                  </button>
                </div>
                <div className="p-2 space-y-2">
                  {items.map((it, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                      <select
                        value={it.productId}
                        onChange={(e) => {
                          const p = products.find((x) => x.id === e.target.value);
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? p
                                  ? { ...row, productId: p.id, name: p.name, unit: p.unit, rate: p.saleRate }
                                  : { ...row, productId: '' }
                                : row
                            )
                          );
                        }}
                        className="col-span-4 border border-slate-300 rounded px-1.5 py-1 bg-white"
                      >
                        <option value="">Custom Service</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={it.name}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                          )
                        }
                        placeholder="Description"
                        className="col-span-4 border border-slate-300 rounded px-2 py-1"
                      />
                      <NumericInput
                        min={0}
                        value={it.quantity}
                        onChangeNumber={(num) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, quantity: num } : row
                            )
                          )
                        }
                        placeholder="0"
                        className="col-span-1 border border-slate-300 rounded px-1 py-1 text-right font-mono-num"
                      />
                      <NumericInput
                        min={0}
                        value={it.rate}
                        onChangeNumber={(num) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, rate: num } : row
                            )
                          )
                        }
                        placeholder="0"
                        className="col-span-2 border border-slate-300 rounded px-1.5 py-1 text-right font-mono-num"
                      />
                      <div className="col-span-1 text-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Discount (%)</label>
                  <NumericInput
                    min={0}
                    max={100}
                    value={discountPct}
                    onValueChange={(raw) => setDiscountPct(raw)}
                    placeholder="0"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Tax Rate (%)</label>
                  <select
                    value={taxRatePct}
                    onChange={(e) => setTaxRatePct(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
                  >
                    <option value="0">No Tax (0%)</option>
                    {activeTaxes.map((tr) => (
                      <option key={tr.id} value={String(tr.rate)}>
                        {tr.name} ({tr.rate}%)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Template</label>
                  <select
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white"
                  >
                    <option value="">Default Template</option>
                    {invoiceTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="bg-[#F5F8F6] border border-slate-200 rounded p-2.5 flex items-center justify-between font-bold">
                <span>Scheduled Invoice Total:</span>
                <span className="text-sm font-mono-num text-[#087C46]">
                  {formatCurrency(totals.grandTotal, currency)}
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 border border-slate-300 rounded font-semibold bg-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#087C46] text-white rounded font-bold cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Recurring Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyRule && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3">
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-lg max-h-[80vh] flex flex-col overflow-hidden shadow-xl">
            <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Generated History — {historyRule.title}
              </h3>
              <button type="button" onClick={() => setHistoryRule(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2 text-xs">
              {historyVouchers.length === 0 ? (
                <div className="text-slate-500 text-center py-6">
                  No invoices have been generated from this schedule yet.
                </div>
              ) : (
                historyVouchers.map((hv) => (
                  <div
                    key={hv.id}
                    className="border border-slate-200 rounded p-2.5 flex items-center justify-between"
                  >
                    <div>
                      <div className="font-bold text-slate-900">#{hv.voucherNumber}</div>
                      <div className="text-[11px] text-slate-500">
                        Date: {formatDate(hv.date)} · Status: {hv.status.toUpperCase()}
                      </div>
                    </div>
                    <div className="font-mono-num font-bold text-[#087C46]">
                      {formatCurrency(hv.grandTotal, currency)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

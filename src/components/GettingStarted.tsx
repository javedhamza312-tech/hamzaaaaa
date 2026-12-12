import React, { Suspense, useState } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { requestNewItem } from '../lib/firstSteps';
// Downloaded when "Add a customer" is tapped, so the dashboard opens sooner.
const AddCustomerSheet = React.lazy(() => import('./AddCustomerSheet').then((m) => ({ default: m.AddCustomerSheet })));

const hiddenKey = (businessId: string) => `hisabpro_guide_hidden_${businessId}`;

/** Three steps for someone new: a customer, an item, the first bill. It goes away once a bill is made. */
export const GettingStarted: React.FC = () => {
  const { activeBusinessId, business, accounts, accountsWithBalances, products, vouchers, setActiveTab, openVoucherModal, can } = useBook();
  const ur = business?.language === 'ur';
  const [hidden, setHidden] = useState('');
  const [addingCustomer, setAddingCustomer] = useState(false);

  const billed = vouchers.some((v) => v.voucherType === 'sales' && v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft);
  if (billed || !can('createInvoices') || hidden === activeBusinessId || localStorage.getItem(hiddenKey(activeBusinessId))) return null;

  const steps = [
    {
      key: 'customer',
      allowed: can('manageCustomers') || can('manageAccounts'),
      done: accounts.some((a) => a.category === 'Customers' && !a.systemCode),
      title: ur ? 'گاہک کا کھاتہ بنائیں' : 'Add a customer',
      help: ur ? 'جس کو مال بیچتے ہیں اس کا نام اور فون۔' : 'The name and phone of someone you sell to.',
      run: () => setAddingCustomer(true),
    },
    {
      key: 'item',
      allowed: can('manageInventory'),
      done: products.length > 0,
      title: ur ? 'چیز شامل کریں' : 'Add an item',
      help: ur ? 'جو بیچتے ہیں: نام، ریٹ اور موجود تعداد۔' : 'What you sell: its name, price and quantity.',
      run: () => {
        requestNewItem();
        setActiveTab('inventory');
      },
    },
    {
      key: 'bill',
      allowed: true,
      done: false,
      title: ur ? 'پہلا بل بنائیں' : 'Make your first bill',
      help: ur ? 'گاہک اور چیز چنیں، پھر محفوظ کریں۔' : 'Pick the customer and the item, then Save.',
      run: () => openVoucherModal('sales'),
    },
  ].filter((s) => s.allowed);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);

  return (
    <section className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden" data-testid="getting-started">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-bold text-slate-900">{ur ? 'شروع کریں' : 'Getting started'}</h2>
          <p className="text-xs text-slate-600">{ur ? `${steps.length} میں سے ${done} قدم مکمل` : `${done} of ${steps.length} steps done`}</p>
        </div>
        <button
          type="button"
          aria-label={ur ? 'رہنمائی چھپائیں' : 'Hide guide'}
          title={ur ? 'رہنمائی چھپائیں' : 'Hide guide'}
          onClick={() => {
            localStorage.setItem(hiddenKey(activeBusinessId), '1');
            setHidden(activeBusinessId);
          }}
          className="w-9 h-9 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <ol className="divide-y divide-slate-100">
        {steps.map((step, i) => (
          <li key={step.key}>
            <button
              type="button"
              onClick={step.run}
              data-testid={`step-${step.key}`}
              data-done={step.done}
              className={`w-full min-h-[60px] px-4 py-2.5 flex items-center gap-3 text-start cursor-pointer hover:bg-slate-50 ${step === next ? 'bg-emerald-50/60' : ''}`}
            >
              <span
                className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-sm font-bold ${
                  step.done || step === next ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {step.done ? <Check className="w-5 h-5" /> : i + 1}
              </span>
              <span className="flex-1 min-w-0">
                <span className={`block text-sm font-bold ${step.done ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{step.title}</span>
                <span className="block text-xs text-slate-600">{step.help}</span>
              </span>
              <ChevronRight className="w-5 h-5 shrink-0 text-slate-400 rtl:rotate-180" />
            </button>
          </li>
        ))}
      </ol>

      {addingCustomer && (
        <Suspense fallback={null}>
        <AddCustomerSheet
          uid={activeBusinessId}
          currency={business?.currency || 'PKR'}
          defaultCountry={business?.country || 'Pakistan'}
          existingCustomers={accountsWithBalances.filter((a) => a.category === 'Customers')}
          initialMode="manual"
          onClose={() => setAddingCustomer(false)}
          onCustomerCreated={() => setAddingCustomer(false)}
          onSelectExistingCustomer={() => setAddingCustomer(false)}
        />
        </Suspense>
      )}
    </section>
  );
};

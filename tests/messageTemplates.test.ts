import assert from 'node:assert/strict';
import {
  DEFAULT_MESSAGE_SETTINGS,
  DEFAULT_TEMPLATES,
  documentTemplateKey,
  fillTemplate,
  MESSAGE_TAGS,
  messageUrl,
  TEMPLATE_KEYS,
  templateText,
  voucherTemplateKey,
  voucherValues,
} from '../src/lib/messageTemplates';
import type { BusinessProfile, Voucher } from '../src/types/accounting';

assert.equal(fillTemplate('Dear %%name%%, %% AMOUNT %%', { name: 'Ali', amount: 'Rs 5' }), 'Dear Ali, Rs 5');
// a line with nothing to show is left out, an unknown tag stays visible
assert.equal(fillTemplate('A\nDue: %%due%%\n\n\n\nB %%nmae%%', { due: '' }), 'A\n\nB %%nmae%%');
assert.equal(fillTemplate('%%name%% %%due%%', { name: 'Ali', due: '' }), 'Ali');
// a value that looks like a tag is not filled again
assert.equal(fillTemplate('%%narration%%', { narration: '%%name%%', name: 'x' }), '%%name%%');

assert.equal(voucherTemplateKey('sales'), 'invoice');
assert.equal(voucherTemplateKey('receipt'), 'receipt');
assert.equal(voucherTemplateKey('journal'), null);
assert.equal(documentTemplateKey('quotation'), 'estimate');
assert.equal(documentTemplateKey('purchase_order'), 'purchaseOrder');
assert.equal(documentTemplateKey('delivery_challan'), null);

assert.equal(templateText(DEFAULT_MESSAGE_SETTINGS, 'invoice'), DEFAULT_TEMPLATES.invoice);
assert.equal(templateText({ ...DEFAULT_MESSAGE_SETTINGS, templates: { invoice: '  ' } }, 'invoice'), DEFAULT_TEMPLATES.invoice);
assert.equal(templateText({ ...DEFAULT_MESSAGE_SETTINGS, templates: { invoice: 'Hi' } }, 'invoice'), 'Hi');

const values = voucherValues(
  { voucherType: 'sales', voucherNumber: 'INV-1', date: '2026-08-01', partyName: 'Ali', grandTotal: 900, paidAmount: 0, remainingAmount: 900, items: [] } as unknown as Voucher,
  { businessName: 'Shop', currency: 'PKR' } as BusinessProfile,
  { category: 'Customers', netBalance: 900, balanceSide: 'Dr' },
  (d) => d
);
// every tag offered in the editor has a value, so none is ever sent as typed
for (const [tag] of MESSAGE_TAGS) assert.ok(tag in values, tag);
for (const key of TEMPLATE_KEYS) assert.ok(!fillTemplate(DEFAULT_TEMPLATES[key], values).includes('%%'), key);

assert.equal(messageUrl('whatsapp', '0300-1234567', 'a b'), 'https://wa.me/923001234567?text=a%20b');
assert.equal(messageUrl('whatsapp', undefined, 'a'), 'https://wa.me/?text=a');
assert.equal(messageUrl('sms', '+92 300 1234567', 'a&b'), 'sms:+923001234567?&body=a%26b');
assert.equal(messageUrl('sms', '', 'a'), 'sms:?&body=a');

assert.equal(messageUrl('whatsapp', '0092 300 1234567', 'a'), 'https://wa.me/923001234567?text=a');
assert.equal(messageUrl('whatsapp', '+92 (0) 300-1234567', 'a'), 'https://wa.me/923001234567?text=a');

console.log('messageTemplates: all checks passed');

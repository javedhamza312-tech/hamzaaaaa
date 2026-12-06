import assert from 'node:assert/strict';
import { hasManualPayment, manualPaymentMethods, readManualPaymentConfig, whatsappLink } from '../src/lib/manualPayment.ts';

assert.equal(hasManualPayment({}), false, 'nothing is shown until the owner fills something in');
assert.deepEqual(manualPaymentMethods({ jazzcash: ' 0300 1234567 (Ali) ', easypaisa: '  ' }), [{ label: 'JazzCash', detail: '0300 1234567 (Ali)' }]);
assert.equal(hasManualPayment({ whatsapp: '+92 300 1234567' }), true);
assert.equal(whatsappLink('+92 300-1234567', 'Hi & bye'), 'https://wa.me/923001234567?text=Hi%20%26%20bye');
assert.equal(whatsappLink('', 'x'), '');
// A number typed the way it is dialled needs the country code for wa.me
assert.equal(whatsappLink('03001234567', 'x'), 'https://wa.me/923001234567?text=x');
assert.equal(whatsappLink('0092 300 1234567', 'x'), 'https://wa.me/923001234567?text=x');
assert.equal(whatsappLink('923001234567', 'x'), 'https://wa.me/923001234567?text=x');
assert.deepEqual(readManualPaymentConfig({ VITE_PAY_SHOW: 'true', VITE_PAY_BANK: 'HBL 123', VITE_PAY_WHATSAPP: 5 }), { jazzcash: undefined, easypaisa: undefined, bank: 'HBL 123', whatsapp: undefined });
// Without the switch nothing is shown, even when the details are saved
assert.deepEqual(readManualPaymentConfig({ VITE_PAY_JAZZCASH: '0300 1234567', VITE_PAY_WHATSAPP: '03001234567' }), {});
assert.equal(hasManualPayment(readManualPaymentConfig({ VITE_PAY_SHOW: 'false', VITE_PAY_JAZZCASH: 'x' })), false);
console.log('manualPayment: all checks passed');

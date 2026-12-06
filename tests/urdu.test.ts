import assert from 'node:assert/strict';
import { translateText } from '../src/lib/autoTranslate.ts';
import { URDU as BASE } from '../src/lib/urduDictionary.ts';
import { URDU_MORE } from '../src/lib/urduDictionaryMore.ts';
import { URDU_ERRORS } from '../src/lib/urduDictionaryErrors.ts';
const URDU = { ...BASE, ...URDU_MORE, ...URDU_ERRORS };

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

check('every translation has Urdu letters (or is meant to stay English)', () => {
  const stay = new Set(['English']);
  for (const [en, ur] of Object.entries(URDU)) {
    assert.ok(ur.trim().length > 0, `empty: ${en}`);
    if (stay.has(en)) continue;
    assert.ok(/[؀-ۿ]/.test(ur), `no Urdu letters for "${en}" -> "${ur}"`);
  }
});
check('exact phrases, with spaces around them kept out of the lookup', () => {
  assert.equal(translateText('Dashboard'), 'ڈیش بورڈ');
  assert.equal(translateText('  Save \n'), 'محفوظ کریں');
});
check('names the user typed are not changed', () => {
  assert.equal(translateText('Ali Traders'), null);
  assert.equal(translateText('Cotton Fabric 40s'), null);
  assert.equal(translateText('PKR 900.00'), null);
  assert.equal(translateText('12-06-2026'), null);
  assert.equal(translateText(''), null);
});
check('counts and numbers inside phrases', () => {
  assert.equal(translateText('Cash-in-hand (1)'), 'نقد رقم (1)');
  assert.equal(translateText('Vouchers (12)'), 'واؤچرز (12)');
  assert.equal(translateText('Unpaid 3'), 'غیر ادا شدہ 3');
  assert.equal(translateText('Free trial: 5 days left.'), 'مفت آزمائش: 5 دن باقی');
  assert.equal(translateText('1 txns'), '1 اندراج');
  assert.equal(translateText('Dr · 4 txns'), 'ڈیبٹ · 4 اندراج');
  assert.equal(translateText('1 year subscription for 3 devices'), '3 ڈیوائس کے لیے 1 سال کی سبسکرپشن');
  assert.ok(translateText('Produced items are valued 100 more than cost. The difference will be counted as profit in your reports. Leave the produced rate empty to use the real cost.')?.includes('منافع'));
  assert.ok(translateText('Pay PKR 12,000.00 to one of these, then send the payment screenshot on WhatsApp. We will activate your account.')?.includes('واٹس ایپ'));
  assert.equal(translateText('Date: 06-12-2026 · Status: PAID'), 'تاریخ: 06-12-2026 · حالت: ادا شدہ');
  assert.equal(translateText('Subscribed until 2027-12-06.'), 'سبسکرپشن 2027-12-06 تک ہے');
  assert.ok(/2/.test(translateText('This subscription is for 2 devices, and all of them are already in use on other devices. To use this device too, buy more devices or ask us to free one.') ?? ''));
  assert.equal(translateText('Device limit reached'), 'ڈیوائسز کی حد پوری ہو گئی');
  assert.equal(translateText('Subscribed until 2027-12-06'), 'سبسکرپشن 2027-12-06 تک ہے');
  assert.equal(translateText('Subscription: 3 days left. Renew from More > Buy Subscription.'), 'سبسکرپشن: 3 دن باقی۔ مزید > سبسکرپشن خریدیں سے تجدید کریں۔');
  assert.equal(translateText('Price: PKR 12,000.00'), 'قیمت: PKR 12,000.00');
  assert.equal(translateText('Balance PKR 900.00 · due 06-12-2026'), 'باقی PKR 900.00 · آخری تاریخ 06-12-2026');
});
check('error messages are translated', () => {
  assert.ok(translateText('Please enter a valid email address.')?.includes('ای میل'));
  assert.ok(translateText('Unable to connect to the server. Please check your internet connection and try again.'));
});
console.log(`${n} passed`);

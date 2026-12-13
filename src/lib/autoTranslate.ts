import { URDU as BASE } from './urduDictionary';
import { URDU_APP_LOCK } from './urduDictionaryAppLock';
import { setSayer } from './say';
import { URDU_RECENT } from './urduDictionaryRecent';
import { SIDE_LABELS, URDU_MORE } from './urduDictionaryMore';
import { URDU_ERRORS } from './urduDictionaryErrors';
import { INVOICE_LABELS_UR } from './urduInvoiceLabels';

export const URDU: Record<string, string> = { ...URDU_RECENT, ...URDU_APP_LOCK, ...BASE, ...URDU_MORE, ...URDU_ERRORS };

/** Sentences with a figure or name in them. The word lists hold them with the same {blanks}. */
export const SENTENCES = [
  'Too many wrong tries. Wait {n} seconds.',
  'Backup downloaded: {n}',
  'Refunded {n} and restored invoice balance.',
  'Money was already refunded on this invoice. At most {n} can be paid back now; enter that or less as paid. The goods still come back.',
  'Restore complete: {a} records restored, {b} existing skipped. {c} not restored, see below.',
  'Restore complete: {a} records restored, {b} existing skipped.',
  'Cancel return #{n} first. It was recorded for less because of this refund, so without the refund the sale would stay in the books although the goods went back. After that, cancel the refund and enter the return again.',
  'Cancel return #{n} first. It was recorded for less because of this refund, so without the refund the purchase would stay in the books although the goods went back. After that, cancel the refund and enter the return again.',
];

const MATCHERS = SENTENCES.map((sentence) => {
  const names: string[] = [];
  const source = sentence.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, name: string) => {
    names.push(name);
    return '(.+?)';
  });
  return { sentence, names, pattern: new RegExp(`^${source}$`) };
});

function filled(text: string, dict: Record<string, string>): string | null {
  for (const { sentence, names, pattern } of MATCHERS) {
    const found = dict[sentence] && text.match(pattern);
    if (found) return dict[sentence].replace(/\{(\w+)\}/g, (whole, name: string) => found[names.indexOf(name) + 1] ?? whole);
  }
  // Restore results: "Salary slips: 3" and "Salary slips: 3 — this payment is already recorded".
  const counted = text.match(/^(.+?): (\d+)(?: — (.+))?$/);
  if (counted && dict[counted[1]]) {
    return `${dict[counted[1]]}: ${counted[2]}${counted[3] ? ` — ${dict[counted[3]] || counted[3]}` : ''}`;
  }
  return null;
}

/** Translates one piece of fixed text to Urdu, or returns null when it should stay as it is. */
export function translateText(input: string, dict: Record<string, string> = URDU, urduRules = true): string | null {
  const text = input.replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const exact = dict[text];
  if (exact) return exact;
  const sentence = filled(text, dict);
  if (sentence) return sentence;

  let m: RegExpMatchArray | null;
  // "Cash-in-hand (1)", "Vouchers (3)": a label followed by a count
  if ((m = text.match(/^(.+?) \((\d+)\)$/))) {
    const base = dict[m[1]];
    if (base) return `${base} (${m[2]})`;
  }
  // "Customers 3": a label followed by a number
  if ((m = text.match(/^(\w[\w &/-]*?) (\d+)$/))) {
    const base = dict[m[1]];
    if (base) return `${base} ${m[2]}`;
  }
  // The sentence patterns below are written in Urdu; other languages use their word list only.
  if (!urduRules) return null;
  // "Sales: 900.00", "Expenses: 400.00"
  if ((m = text.match(/^Money was already refunded on this invoice\. At most (.+) can be paid back now; enter that or less as paid\. The goods still come back\.$/)))
    return `اس انوائس کی رقم پہلے ہی واپس ہو چکی ہے۔ اب زیادہ سے زیادہ ${m[1]} واپس کی جا سکتی ہے؛ ادا شدہ رقم اتنی یا اس سے کم لکھیں۔ مال پھر بھی واپس آئے گا۔`;
  if ((m = text.match(/^Cancel return #(.+) first\. It was recorded for less because of this refund, so without the refund the (sale|purchase) would stay in the books although the goods went back\. After that, cancel the refund and enter the return again\.$/)))
    return `پہلے واپسی #${m[1]} منسوخ کریں۔ اس رقم واپسی کی وجہ سے وہ کم رقم پر درج ہوئی تھی، اس لیے رقم واپسی ہٹانے سے ${m[2] === 'sale' ? 'فروخت' : 'خریداری'} حساب میں رہ جائے گی حالانکہ مال واپس ہو چکا ہے۔ اس کے بعد رقم واپسی منسوخ کریں اور مال کی واپسی دوبارہ درج کریں۔`;
  if ((m = text.match(/^(Sales|Expenses): (.+)$/))) return `${SIDE_LABELS[m[1]]}: ${m[2]}`;
  if ((m = text.match(/^Send WhatsApp reminder to (.+)$/))) return `${m[1]} کو واٹس ایپ یاد دہانی بھیجیں`;
  if ((m = text.match(/^Backup reminder: your last backup was (\d+) days? ago\.?$/))) return `بیک اپ کی یاد دہانی: آپ کا آخری بیک اپ ${m[1]} دن پہلے کا ہے۔`;
  if ((m = text.match(/^Free trial: (\d+) days? left\.?$/))) return `مفت آزمائش: ${m[1]} دن باقی`;
  if ((m = text.match(/^Produced items are valued (.+) (more|less) than cost\. The difference will be counted as (profit|a loss) in your reports\. Leave the produced rate empty to use the real cost\.$/)))
    return `تیار مال کی قیمت لاگت سے ${m[1]} ${m[2] === 'more' ? 'زیادہ' : 'کم'} لگائی گئی ہے۔ یہ فرق آپ کی رپورٹس میں ${m[3] === 'profit' ? 'منافع' : 'نقصان'} گنا جائے گا۔ اصل لاگت لینے کے لیے تیار مال کا ریٹ خالی چھوڑیں۔`;
  if ((m = text.match(/^Pay (.+) to one of these, then send the payment screenshot on WhatsApp. We will activate your account.$/)))
    return `${m[1]} ان میں سے کسی ایک پر بھیجیں، پھر ادائیگی کا سکرین شاٹ واٹس ایپ پر بھیجیں۔ ہم آپ کا اکاؤنٹ چالو کر دیں گے۔`;
  if ((m = text.match(/^Date: (.+) · Status: (.+)$/))) return `تاریخ: ${m[1]} · حالت: ${translateText(m[2].toLowerCase()) ?? m[2]}`;
  if ((m = text.match(/^This subscription is for (\d+) devices?, and (?:all of them are|it is) already in use on other devices\. To use this device too, buy more devices or ask us to free one\.$/))) return `یہ سبسکرپشن ${m[1]} ڈیوائس کے لیے ہے اور وہ سب دوسری ڈیوائسز پر استعمال ہو رہی ہیں۔ اس ڈیوائس پر چلانے کے لیے مزید ڈیوائسز خریدیں یا ہم سے ایک خالی کروائیں۔`;
  if ((m = text.match(/^(\d) devices?$/))) return `${m[1]} ڈیوائس`;
  if ((m = text.match(/^Your (\d+)-day free trial is over\. Purchase\/Renew subscription to continue using the app\. Your data is safe and will not be deleted\.$/))) return `آپ کی ${m[1]} دن کی مفت آزمائش ختم ہو گئی ہے۔ ایپ جاری رکھنے کے لیے سبسکرپشن خریدیں یا تجدید کریں۔ آپ کا ڈیٹا محفوظ ہے اور ڈیلیٹ نہیں ہوگا۔`;
  if ((m = text.match(/^Subscribed until (.+?)\.?$/))) return `سبسکرپشن ${m[1]} تک ہے`;
  if ((m = text.match(/^Your subscription ended on (.+?)\.?$/))) return `آپ کی سبسکرپشن ${m[1]} کو ختم ہو گئی۔`;
  if ((m = text.match(/^Subscription: (\d+) days? left\. Renew from More > Buy Subscription\.$/))) return `سبسکرپشن: ${m[1]} دن باقی۔ مزید > سبسکرپشن خریدیں سے تجدید کریں۔`;
  if ((m = text.match(/^(\d+) txns?$/))) return `${m[1]} اندراج`;
  if ((m = text.match(/^(Dr|Cr) · (\d+) txns?$/))) return `${URDU[m[1]]} · ${m[2]} اندراج`;
  if ((m = text.match(/^(\d+) items? tracked$/))) return `${m[1]} آئٹمز`;
  if ((m = text.match(/^1 year subscription for (\d+) devices?$/))) return `${m[1]} ڈیوائس کے لیے 1 سال کی سبسکرپشن`;
  if ((m = text.match(/^Price: (.+)$/))) return `قیمت: ${m[1]}`;
  if ((m = text.match(/^Balance (.+?) · due (.+)$/))) return `باقی ${m[1]} · آخری تاریخ ${m[2]}`;
  if ((m = text.match(/^Balance (.+)$/))) return `باقی ${m[1]}`;
  if ((m = text.match(/^Total Sales (.+)$/))) return `کل فروخت ${m[1]}`;
  return null;
}

const ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'CODE']);

/** @param attrOnly the element's own placeholder / title is being looked at, so its tag does not matter. */
function skipped(el: Element | null, attrOnly = false): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (!(attrOnly && e === el) && SKIP_TAGS.has(e.tagName)) return e.tagName !== 'SELECT';
    // The printed invoice keeps its own language; anything marked data-no-translate is left alone.
    if (e.classList?.contains('paper') || e.hasAttribute('data-no-translate')) return true;
    if ((e as HTMLElement).isContentEditable) return true;
  }
  return false;
}

interface Tracked {
  original: string;
  translated: string;
}

/**
 * Keeps the whole app in Urdu while it runs: fixed English text and placeholders are replaced by
 * their Urdu, also on screens that open later. The returned function puts the English back.
 */
export function startAutoTranslate(root: HTMLElement = document.body, words?: Record<string, string>): () => void {
  // Urdu has its own sentence rules and printed-invoice labels; every other language is a plain word list.
  const urdu = !words;
  const dict = words ?? URDU;
  const textNodes = new WeakMap<Text, Tracked>();
  const attrs = new WeakMap<Element, Record<string, Tracked>>();
  const live = new Set<Text>();
  const liveEls = new Set<Element>();

  const doText = (node: Text) => {
    const known = textNodes.get(node);
    const value = node.nodeValue ?? '';
    if (known && value === known.translated) return;
    // Inside the printed invoice only its fixed labels are translated, never what the user typed.
    const inInvoice = Boolean(node.parentElement?.closest('.paper'));
    if (inInvoice ? node.parentElement?.closest('[data-no-translate]') : skipped(node.parentElement)) return;
    const out = inInvoice ? (urdu ? (INVOICE_LABELS_UR[value.trim()] ?? null) : null) : translateText(value, dict, urdu);
    if (out === null) {
      if (known) textNodes.delete(node);
      return;
    }
    // Keep the spaces around the text so the layout does not shift.
    const lead = value.match(/^\s*/)?.[0] ?? '';
    const trail = value.match(/\s*$/)?.[0] ?? '';
    const translated = lead + out + trail;
    textNodes.set(node, { original: value, translated });
    live.add(node);
    node.nodeValue = translated;
  };

  const doAttrs = (el: Element) => {
    if (skipped(el, true)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v) continue;
      const rec = attrs.get(el)?.[a];
      if (rec && v === rec.translated) continue;
      const out = translateText(v, dict, urdu);
      if (out === null) continue;
      attrs.set(el, { ...(attrs.get(el) || {}), [a]: { original: v, translated: out } });
      liveEls.add(el);
      el.setAttribute(a, out);
    }
  };

  const scan = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) return doText(node as Text);
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (SKIP_TAGS.has(el.tagName) && el.tagName !== 'SELECT' && el.tagName !== 'INPUT') return;
    doAttrs(el);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) doText(n as Text);
      else doAttrs(n as Element);
    }
  };

  let queue = new Set<Node>();
  let scheduled = false;
  let stopped = false;
  const flush = () => {
    scheduled = false;
    // A flush that was already waiting for the next frame must not undo the switch back to English.
    if (stopped) return;
    const nodes = queue;
    queue = new Set();
    nodes.forEach((n) => n.isConnected && scan(n));
  };
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'childList') r.addedNodes.forEach((n) => queue.add(n));
      else if (r.type === 'characterData') queue.add(r.target);
      else if (r.type === 'attributes') queue.add(r.target);
    }
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(flush);
    }
  });

  setSayer((english) => translateText(english, dict, urdu) ?? english);
  scan(root);
  observer.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });

  return () => {
    setSayer();
    stopped = true;
    queue = new Set();
    observer.disconnect();
    live.forEach((n) => {
      const rec = textNodes.get(n);
      if (rec && n.nodeValue === rec.translated) n.nodeValue = rec.original;
    });
    liveEls.forEach((el) => {
      const rec = attrs.get(el);
      if (!rec) return;
      for (const [a, r] of Object.entries(rec)) if (el.getAttribute(a) === r.translated) el.setAttribute(a, r.original);
    });
  };
}

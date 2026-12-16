import React, { useEffect, useLayoutEffect, useState } from 'react';
import { useBook } from '../context/BookContext';
import { isRtlLanguage, normalizeLanguage } from '../lib/languages';
import type { AppLanguage } from '../types/accounting';

/**
 * A short guide for a new person: a ring and an arrow on the real buttons, one at a time; the person presses them
 * and makes their first account while it watches. Nothing is pressed or written for them. Shown once, on an account
 * made in the last few days; it can be opened again from Help. Its words are here, one list per language.
 */

const STEPS = ['welcome', 'add', 'mic', 'accounts', 'newAccount', 'name', 'save', 'reports', 'more'] as const;
type Step = (typeof STEPS)[number];

/** Where each step points. The first one on screen is used: the phone's bar or the laptop's side menu. */
const TARGETS: Partial<Record<Step, string[]>> = {
  add: ['add'],
  mic: ['mic'],
  accounts: ['nav-accounts', 'side-accounts'],
  newAccount: ['header-add'],
  name: ['account-name'],
  save: ['entry-save'],
  reports: ['nav-reports', 'side-reports'],
  more: ['nav-more', 'side-more'],
};

const at_ = (page: string) => () => window.location.pathname.startsWith(page);
const nameBox = () => Boolean(document.querySelector('[data-tour="account-name"]'));
/** Steps the person does themselves: the next one comes when this is true. The others have a Next button. */
const DONE: Partial<Record<Step, () => boolean>> = {
  accounts: at_('/accounts'),
  newAccount: nameBox,
  save: () => !nameBox(),
  reports: at_('/reports'),
};

/** In order: the steps, then Next, Skip, Start, and the button that shows the guide again. */
const WORDS: Record<AppLanguage, string[]> = {
  en: ["Welcome! Let’s set up your books together. It takes one minute.","This + button adds a sale, purchase, receipt or expense.","Tap the mic any time and say what you want. Check the list, then press Save.","Now your first account. Tap “Accounts”.","Tap here to add an account.","Write the name of a customer here, then press Next.","Now press Save.","Tap “Reports” to see your profit and balance.","Language, backup, payroll, settings and help are under “More”.","Next","Skip","Start","Show the app guide"],
  ur: ["خوش آمدید! آئیں مل کر آپ کا حساب شروع کریں۔ ایک منٹ لگے گا۔","اس + بٹن سے فروخت، خریداری، وصولی یا خرچ درج کریں۔","جب چاہیں مائک دبا کر بولیں۔ فہرست جانچیں، پھر محفوظ کریں۔","اب پہلا کھاتہ۔ «کھاتے» دبائیں۔","کھاتہ بنانے کے لیے یہاں دبائیں۔","یہاں گاہک کا نام لکھیں، پھر آگے دبائیں۔","اب محفوظ کریں دبائیں۔","منافع اور بیلنس دیکھنے کے لیے «رپورٹس» دبائیں۔","زبان، بیک اپ، تنخواہیں، ترتیبات اور مدد «مزید» میں ہیں۔","آگے","چھوڑیں","شروع کریں","ایپ کی رہنمائی دیکھیں"],
  ar: ["أهلاً! لنُعدّ دفاترك معاً. دقيقة واحدة.","زر + يضيف بيعاً أو شراءً أو قبضاً أو مصروفاً.","اضغط الميكروفون في أي وقت وقل ما تريد، ثم راجع واحفظ.","الآن أول حساب. اضغط «الحسابات».","اضغط هنا لإضافة حساب.","اكتب اسم العميل هنا ثم اضغط التالي.","الآن اضغط حفظ.","اضغط «التقارير» لرؤية الأرباح والرصيد.","اللغة والنسخ والرواتب والإعدادات والمساعدة في «المزيد».","التالي","تخطي","ابدأ","عرض دليل التطبيق"],
  hi: ["स्वागत है! आइए साथ मिलकर हिसाब शुरू करें। एक मिनट लगेगा।","इस + बटन से बिक्री, खरीद, रसीद या खर्च जोड़ें।","कभी भी माइक दबाकर बोलें। सूची जाँचें, फिर सेव करें।","अब पहला खाता। «खाते» दबाएँ।","खाता जोड़ने के लिए यहाँ दबाएँ।","यहाँ ग्राहक का नाम लिखें, फिर आगे दबाएँ।","अब सेव दबाएँ।","मुनाफ़ा और बैलेंस देखने के लिए «रिपोर्ट» दबाएँ।","भाषा, बैकअप, वेतन, सेटिंग और मदद «और» में हैं।","आगे","छोड़ें","शुरू करें","ऐप गाइड देखें"],
  bn: ["স্বাগতম! চলুন একসাথে আপনার হিসাব শুরু করি। এক মিনিট লাগবে।","এই + বোতামে বিক্রি, ক্রয়, আদায় বা খরচ যোগ করুন।","যেকোনো সময় মাইক চেপে বলুন। তালিকা দেখে সেভ করুন।","এবার প্রথম অ্যাকাউন্ট। «অ্যাকাউন্ট» চাপুন।","অ্যাকাউন্ট যোগ করতে এখানে চাপুন।","এখানে গ্রাহকের নাম লিখে পরের চাপুন।","এবার সেভ চাপুন।","লাভ ও ব্যালেন্স দেখতে «রিপোর্ট» চাপুন।","ভাষা, ব্যাকআপ, বেতন, সেটিংস ও সাহায্য «আরও»-তে।","পরের","বাদ দিন","শুরু করুন","অ্যাপ গাইড দেখুন"],
  fa: ["خوش آمدید! بیایید با هم دفترتان را راه بیندازیم. یک دقیقه.","دکمه + فروش، خرید، دریافت یا هزینه ثبت می‌کند.","هر وقت خواستید میکروفون را بزنید و بگویید، سپس بررسی و ذخیره کنید.","حالا اولین حساب. «حساب‌ها» را بزنید.","برای افزودن حساب اینجا بزنید.","نام مشتری را اینجا بنویسید، سپس بعدی را بزنید.","حالا ذخیره را بزنید.","برای دیدن سود و مانده «گزارش‌ها» را بزنید.","زبان، پشتیبان، حقوق، تنظیمات و راهنما در «بیشتر» است.","بعدی","رد کردن","شروع","نمایش راهنمای برنامه"],
  ps: ["ښه راغلاست! راځئ ستاسو حساب یوځای پیل کړو. یوه دقیقه.","د + تڼۍ پلور، پیر، ترلاسه یا لګښت زیاتوي.","هر وخت مایک کېکاږئ او ووایاست، بیا وګورئ او خوندي کړئ.","اوس لومړی حساب. «حسابونه» کېکاږئ.","د حساب زیاتولو لپاره دلته کېکاږئ.","دلته د پیرودونکي نوم ولیکئ، بیا بل کېکاږئ.","اوس خوندي کول کېکاږئ.","د ګټې او بیلانس لیدو لپاره «راپورونه» کېکاږئ.","ژبه، بیک اپ، معاشونه، تنظیمات او مرسته په «نور» کې دي.","بل","پرېږده","پیل","د اپ لارښود وښایه"],
  sd: ["ڀليڪار! اچو گڏجي توهان جو حساب شروع ڪريون. هڪ منٽ.","هي + بٽڻ وڪرو، خريداري، وصولي يا خرچ شامل ڪري ٿو.","ڪنهن به وقت مائيڪ دٻايو ۽ ڳالهايو، پوءِ جانچي محفوظ ڪريو.","هاڻي پهريون کاتو. «کاتا» دٻايو.","کاتو شامل ڪرڻ لاءِ هتي دٻايو.","هتي گراهڪ جو نالو لکو، پوءِ اڳيون دٻايو.","هاڻي محفوظ ڪريو دٻايو.","نفعو ۽ بيلنس ڏسڻ لاءِ «رپورٽون» دٻايو.","ٻولي، بيڪ اپ، پگهارون، سيٽنگون ۽ مدد «وڌيڪ» ۾ آهن.","اڳيون","ڇڏيو","شروع ڪريو","ايپ جي رهنمائي ڏيکاريو"],
  pa: ["جی آیاں نوں! آؤ رل کے تہاڈا حساب شروع کریے۔ اک منٹ لگے گا۔","ایس + بٹن نال وکری، خریداری، وصولی یا خرچہ پاؤ۔","جدوں چاہو مائک دبا کے بولو، فیر ویکھ کے محفوظ کرو۔","ہن پہلا کھاتہ۔ «کھاتے» دباؤ۔","کھاتہ بناؤن لئی ایتھے دباؤ۔","ایتھے گاہک دا ناں لکھو، فیر اگے دباؤ۔","ہن محفوظ کرو دباؤ۔","نفع تے بیلنس ویکھن لئی «رپورٹاں» دباؤ۔","زبان، بیک اپ، تنخواہاں، ترتیباں تے مدد «ہور» وچ نیں۔","اگے","چھڈو","شروع کرو","ایپ دی رہنمائی ویکھو"],
  tr: ["Hoş geldiniz! Defterlerinizi birlikte kuralım. Bir dakika sürer.","+ düğmesi satış, alış, tahsilat veya gider ekler.","İstediğiniz zaman mikrofona dokunup söyleyin, kontrol edip kaydedin.","Şimdi ilk hesabınız. “Hesaplar”a dokunun.","Hesap eklemek için buraya dokunun.","Müşterinin adını buraya yazıp İleri’ye basın.","Şimdi Kaydet’e basın.","Kâr ve bakiye için “Raporlar”a dokunun.","Dil, yedek, maaşlar, ayarlar ve yardım “Diğer”de.","İleri","Atla","Başla","Uygulama rehberini göster"],
  id: ["Selamat datang! Mari siapkan pembukuan Anda. Hanya satu menit.","Tombol + menambah penjualan, pembelian, penerimaan, atau biaya.","Kapan saja ketuk mikrofon dan ucapkan, lalu periksa dan Simpan.","Sekarang akun pertama. Ketuk “Akun”.","Ketuk di sini untuk menambah akun.","Tulis nama pelanggan di sini, lalu tekan Lanjut.","Sekarang tekan Simpan.","Ketuk “Laporan” untuk melihat laba dan saldo.","Bahasa, cadangan, gaji, pengaturan, dan bantuan ada di “Lainnya”.","Lanjut","Lewati","Mulai","Lihat panduan aplikasi"],
  fr: ["Bienvenue ! Préparons vos comptes ensemble. Une minute.","Le bouton + ajoute une vente, un achat, un reçu ou une dépense.","Touchez le micro à tout moment et parlez, vérifiez puis enregistrez.","Votre premier compte : touchez « Comptes ».","Touchez ici pour ajouter un compte.","Écrivez ici le nom d’un client, puis Suivant.","Appuyez maintenant sur Enregistrer.","Touchez « Rapports » pour voir résultat et soldes.","Langue, sauvegarde, paie, réglages et aide sont dans « Plus ».","Suivant","Passer","Commencer","Voir le guide de l’application"],
  es: ["¡Bienvenido! Preparemos sus libros juntos. Un minuto.","El botón + añade una venta, compra, cobro o gasto.","Toque el micrófono cuando quiera y hable; revise y guarde.","Su primera cuenta: toque “Cuentas”.","Toque aquí para añadir una cuenta.","Escriba aquí el nombre de un cliente y pulse Siguiente.","Ahora pulse Guardar.","Toque “Informes” para ver ganancias y saldos.","Idioma, copia, nómina, ajustes y ayuda están en “Más”.","Siguiente","Omitir","Empezar","Ver la guía de la aplicación"],
  zh: ["欢迎！我们一起开始记账，只需一分钟。","点 + 可记录销售、采购、收款或支出。","随时点麦克风说出要做的事，核对后保存。","现在建第一个账户，请点“账户”。","点这里添加账户。","在这里写客户名称，然后点下一步。","现在点保存。","点“报表”查看利润和余额。","语言、备份、工资、设置和帮助在“更多”里。","下一步","跳过","开始","查看使用指南"],
};

export const tourAgainLabel = (language: unknown): string => WORDS[normalizeLanguage(language)][STEPS.length + 3];
export const showTour = () => window.dispatchEvent(new Event('hp-tour'));

const NEW_FOR = 3 * 24 * 60 * 60 * 1000;

const targetOf = (step: Step): Element | null => {
  for (const name of TARGETS[step] || []) {
    for (const el of document.querySelectorAll(`[data-tour="${name}"]`)) {
      const box = el.getBoundingClientRect();
      if (box.width && box.height) return el;
    }
  }
  return null;
};

export const AppTour: React.FC = () => {
  const { user, business } = useBook();
  const [at, setAt] = useState(-1);
  const [box, setBox] = useState<DOMRect | null>(null);
  // The screen a step points at may still be opening: nothing is dimmed or blamed for a moment.
  const [looking, setLooking] = useState(false);
  const language = normalizeLanguage(business?.language);
  const words = WORDS[language];
  const key = `hp-tour-${user?.uid || ''}`;

  useEffect(() => {
    if (!user?.uid || !business) return;
    try {
      const made = Date.parse(user.metadata?.creationTime || '');
      if (localStorage.getItem(key) || localStorage.getItem('hp-tour-off') || !(Date.now() - made < NEW_FOR)) return;
    } catch {
      return; // Without storage it would come back on every visit.
    }
    const timer = window.setTimeout(() => setAt(0), 300);
    return () => window.clearTimeout(timer);
  }, [user?.uid, Boolean(business)]);

  useEffect(() => {
    const again = () => {
      // The buttons it points at are all on the first page.
      window.history.pushState({ hpFrom: window.location.pathname }, '', '/dashboard');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      window.setTimeout(() => setAt(0), 100);
    };
    window.addEventListener('hp-tour', again);
    return () => window.removeEventListener('hp-tour', again);
  }, []);

  const step = at >= 0 ? STEPS[at] : null;
  // Looks again a few times a second: the screens it points at open and close as the person presses things.
  useLayoutEffect(() => {
    if (!step) return;
    const began = Date.now();
    setBox(null);
    const look = () => {
      // A form closed (or saved) from the name step is past the Save step too.
      if (step === 'name' && !nameBox()) return setAt(STEPS.indexOf('reports'));
      if (DONE[step]?.()) return setAt((i) => (STEPS[i] === step ? i + 1 : i));
      const found = targetOf(step)?.getBoundingClientRect() ?? null;
      setLooking(!found && Boolean(TARGETS[step]) && Date.now() - began < 2500);
      setBox((old) => (old && found && old.top === found.top && old.left === found.left && old.width === found.width && old.height === found.height ? old : found));
    };
    look();
    const every = window.setInterval(look, 100);
    return () => window.clearInterval(every);
  }, [step]);

  if (!step || looking) return null;

  const finish = () => {
    try {
      localStorage.setItem(key, '1');
    } catch {
      // Shown again next time.
    }
    setAt(-1);
  };
  // On a step the person does themselves, Next presses the same button for them, so nobody is left stuck.
  // Save is never pressed for anyone.
  const next = () => {
    const button = DONE[step] && step !== 'save' ? targetOf(step) : null;
    if (button instanceof HTMLElement) return button.click();
    if (at + 1 >= STEPS.length) finish();
    else setAt(at + 1);
  };
  const last = at === STEPS.length - 1;
  // A button this person does not have (no permission, no microphone) can always be passed with Next.
  const waiting = step === 'save' && Boolean(box);

  const wide = window.innerWidth;
  const tall = window.innerHeight;
  const width = Math.min(300, wide - 24);
  const beside = Boolean(box) && wide >= 1024 && box!.right < wide / 4;
  const below = box ? box.top + box.height / 2 < tall / 2 : false;
  const left = !box ? (wide - width) / 2 : beside ? box.right + 18 : Math.min(Math.max(12, box.left + box.width / 2 - width / 2), wide - width - 12);
  const bubble: React.CSSProperties = !box
    ? { width, left, top: tall / 2 - 90 }
    : beside
      ? { width, left, top: Math.min(Math.max(12, box.top - 12), tall - 180) }
      : { width, left, ...(below ? { top: box.bottom + 16 } : { bottom: tall - box.top + 16 }) };
  // Four plain panels around the button: a huge shadow made slower phones stutter.
  const dim = 'absolute bg-slate-900/60';

  return (
    <div className="fixed inset-0 z-[70] no-print pointer-events-none" role="dialog" aria-label="App guide" data-no-translate>
      {box ? (
        <>
          <div className={dim} style={{ left: 0, right: 0, top: 0, height: Math.max(0, box.top - 4) }} />
          <div className={dim} style={{ left: 0, right: 0, top: box.bottom + 4, bottom: 0 }} />
          <div className={dim} style={{ left: 0, width: Math.max(0, box.left - 4), top: box.top - 4, height: box.height + 8 }} />
          <div className={dim} style={{ left: box.right + 4, right: 0, top: box.top - 4, height: box.height + 8 }} />
          <div className="absolute rounded-xl ring-4 ring-amber-400" style={{ left: box.left - 4, top: box.top - 4, width: box.width + 8, height: box.height + 8 }} />
        </>
      ) : (
        <div className={`${dim} inset-0`} />
      )}
      <div className="absolute bg-white rounded-2xl shadow-2xl p-4 pointer-events-auto" style={bubble} dir={isRtlLanguage(language) ? 'rtl' : 'ltr'}>
        {box && (
          <span aria-hidden="true" className="absolute w-4 h-4 bg-white rotate-45" style={beside ? { left: -8, top: Math.min(Math.max(16, box.top + box.height / 2 - (bubble.top as number) - 8), 100) } : { left: Math.min(Math.max(16, box.left + box.width / 2 - left - 8), width - 32), ...(below ? { top: -8 } : { bottom: -8 }) }} />
        )}
        <p className="text-sm font-semibold text-slate-900 leading-relaxed">{words[at]}</p>
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500" dir="ltr">{at + 1} / {STEPS.length}</span>
          <div className="flex gap-2">
            {!last && (
              <button type="button" data-testid="tour-skip" onClick={finish} className="min-h-[40px] px-3 rounded-xl text-sm text-slate-600 cursor-pointer">
                {words[STEPS.length + 1]}
              </button>
            )}
            {!waiting && (
              <button type="button" data-testid="tour-next" onClick={next} className="min-h-[40px] px-5 rounded-xl bg-[#087C46] text-white text-sm font-bold cursor-pointer">
                {words[last ? STEPS.length + 2 : STEPS.length]}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

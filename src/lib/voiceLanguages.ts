/**
 * The words people say to the mic in the app's other languages. The phone or browser does the hearing; here the
 * words that matter are turned into the English ones the two voice readers already understand. English, Roman Urdu
 * and Urdu are understood by those readers directly. Names and amounts are left as they were said.
 */
import type { AppLanguage } from '../types/accounting';

/** What the speech recogniser is asked to listen for. */
export const SPEECH_CODE: Record<AppLanguage, string> = {
  en: 'en-IN', ur: 'ur-PK', ar: 'ar-SA', hi: 'hi-IN', bn: 'bn-BD', fa: 'fa-IR', ps: 'ps-AF', sd: 'sd-PK',
  // Punjabi here is written like Urdu, which the Urdu listener writes; the Indian one would answer in another script.
  pa: 'ur-PK', tr: 'tr-TR', id: 'id-ID', fr: 'fr-FR', es: 'es-ES', zh: 'zh-CN',
};

type Word =
  | 'new' | 'account' | 'customer' | 'supplier' | 'sale' | 'purchase' | 'expense' | 'received' | 'paid' | 'cash' | 'name' | 'and' | 'open' | 'report'
  | 'profit' | 'trial balance' | 'balance sheet' | 'dashboard' | 'settings' | 'stock' | 'back' | 'thousand' | 'hundred' | 'delete' | 'edit' | 'employee' | 'salary' | 'advance' | 'item' | 'last' | 'filler';

/** Ways of saying each word, separated by "|". "filler" words belong to the request, never to a name. */
const WORDS: Partial<Record<AppLanguage, Partial<Record<Word, string>>>> = {
  ar: {
    new: 'جديد|جديدة|أنشئ|انشئ|افتح حساب', account: 'حساب|الحساب', customer: 'عميل|العميل|زبون|العملاء', supplier: 'مورد|المورد|الموردين',
    sale: 'بيع|مبيعات|المبيعات|فاتورة', purchase: 'شراء|مشتريات|المشتريات', expense: 'مصروف|مصاريف|المصاريف|مصروفات', received: 'استلمت|استلام|قبض', paid: 'دفعت|دفع|سداد',
    cash: 'نقدا|نقد|كاش', name: 'باسم|اسمه|اسم', and: 'ثم', open: 'افتح|اعرض', report: 'تقرير|التقارير', profit: 'الأرباح|الربح|ربح', 'trial balance': 'ميزان المراجعة', 'balance sheet': 'الميزانية العمومية|الميزانية',
    dashboard: 'الرئيسية|لوحة التحكم', settings: 'الإعدادات|إعدادات', stock: 'المخزون', back: 'رجوع', thousand: 'ألف|الف|آلاف', hundred: 'مئة|مائة', filler: 'في|فيه|من|إلى|الى|على|أضف|اضف|قم|لي',
  },
  hi: {
    new: 'नया|नयी|नई|बनाओ|बनाएं|खोलो खाता', account: 'खाता|अकाउंट|एकाउंट', customer: 'ग्राहक|कस्टमर', supplier: 'सप्लायर|आपूर्तिकर्ता',
    sale: 'बिक्री|सेल|इनवॉइस|बेचा', purchase: 'खरीद|ख़रीद|खरीदारी|खरीदा|परचेज़|परचेज', expense: 'खर्च|ख़र्च|खर्चा|एक्सपेंस', received: 'मिले|मिला|वसूल|प्राप्त', paid: 'दिए|दिया|भुगतान|पेमेंट',
    cash: 'नकद|नक़द|कैश', name: 'नाम', and: 'और|फिर', open: 'खोलो|खोलें|दिखाओ|दिखाएं', report: 'रिपोर्ट', profit: 'मुनाफ़ा|मुनाफा|लाभ|प्रॉफिट', 'trial balance': 'ट्रायल बैलेंस', 'balance sheet': 'बैलेंस शीट',
    dashboard: 'डैशबोर्ड|होम', settings: 'सेटिंग|सेटिंग्स', stock: 'स्टॉक|माल', back: 'वापस|पीछे', thousand: 'हज़ार|हजार', hundred: 'सौ', filler: 'का|के|की|को|से|में|उस|उसमें|जोड़ो|करो|कर|दो|एक',
  },
  bn: {
    new: 'নতুন|তৈরি করুন|তৈরি করো|বানাও', account: 'অ্যাকাউন্ট|একাউন্ট|হিসাব|খাতা', customer: 'গ্রাহক|কাস্টমার|ক্রেতা', supplier: 'সরবরাহকারী|সাপ্লায়ার',
    sale: 'বিক্রয়|বিক্রি|সেল|চালান', purchase: 'ক্রয়|কেনা|কিনলাম|পারচেজ', expense: 'খরচ|ব্যয়', received: 'পেলাম|পেয়েছি|আদায়', paid: 'দিলাম|দিয়েছি|পরিশোধ|পেমেন্ট',
    cash: 'নগদ|ক্যাশ', name: 'নামে|নাম|নামের', and: 'এবং|আর|তারপর', open: 'খোলো|খুলুন|দেখাও|দেখান', report: 'রিপোর্ট|প্রতিবেদন', profit: 'লাভ|মুনাফা', 'trial balance': 'ট্রায়াল ব্যালেন্স', 'balance sheet': 'ব্যালেন্স শিট',
    dashboard: 'ড্যাশবোর্ড|হোম', settings: 'সেটিংস', stock: 'স্টক|মজুদ', back: 'ফিরে যাও|পিছনে', thousand: 'হাজার', hundred: 'শত|শো', filler: 'এর|এ|তে|একটি|একটা|যোগ|করুন|করো|দাও|তাতে',
  },
  fa: {
    new: 'جدید|بساز|ایجاد کن', account: 'حساب', customer: 'مشتری', supplier: 'تأمین کننده|تامین کننده|فروشنده',
    sale: 'فروش|فاکتور', purchase: 'خرید', expense: 'هزینه|خرج', received: 'دریافت|گرفتم', paid: 'پرداخت|دادم',
    cash: 'نقد|نقدی', name: 'به نام|بنام|اسم', and: 'سپس|بعد', open: 'باز کن|نشان بده', report: 'گزارش', profit: 'سود', 'trial balance': 'تراز آزمایشی', 'balance sheet': 'ترازنامه',
    dashboard: 'داشبورد|خانه', settings: 'تنظیمات', stock: 'موجودی|انبار', back: 'برگرد|بازگشت', thousand: 'هزار', hundred: 'صد', filler: 'یک|در|از|به|را|اضافه|کن|آن',
  },
  ps: {
    new: 'نوی|نوې|جوړ کړه|جوړه کړه', account: 'حساب|کھاته|اکاونټ', customer: 'پیرودونکی|مشتري|ګاهک', supplier: 'عرضه کوونکی|سپلائر',
    sale: 'پلور|خرڅلاو|انوایس', purchase: 'پیر|پېر|رانیول|خرید', expense: 'لګښت|مصرف|خرچه', received: 'ترلاسه|وصول', paid: 'ورکړل|تادیه',
    cash: 'نغدې|نقد|کیش', name: 'په نوم|نوم', and: 'او|بیا', open: 'پرانیزه|وښایه', report: 'راپور', profit: 'ګټه', dashboard: 'ډشبورډ|کور', settings: 'ترتیبات|تنظیمات', stock: 'ذخیره|سټاک', back: 'شاته', thousand: 'زره|زر', hundred: 'سوه|سل', filler: 'یو|یوه|په|کې|ته|د|ور|زیات|کړه',
  },
  sd: {
    new: 'نئون|نئين|ٺاهيو|ٺاهه', account: 'کاتو|اڪائونٽ|کاتي', customer: 'گراهڪ|ڪسٽمر', supplier: 'سپلائر',
    sale: 'وڪرو|سيل|انوائس', purchase: 'خريداري|خريد', expense: 'خرچ|خرچو', received: 'وصول|مليا', paid: 'ڏنا|ادائيگي',
    cash: 'نقد|روڪ', name: 'نالي|نالو', and: '۽|پوءِ', open: 'کوليو|ڏيکاريو', report: 'رپورٽ', profit: 'نفعو|منافعو', dashboard: 'ڊيش بورڊ', settings: 'سيٽنگون|سيٽنگ', stock: 'اسٽاڪ|مال', back: 'واپس|پوئتي', thousand: 'هزار', hundred: 'سؤ', filler: 'جو|جي|۾|کي|کان|هڪ|ان|ڪريو|شامل',
  },
  pa: {
    new: 'نواں|نویں|بناؤ|بنا دے', account: 'کھاتہ|اکاؤنٹ', customer: 'گاہک', supplier: 'سپلائر',
    sale: 'وکری|ویچیا|سیل', purchase: 'خریداری|خرید', expense: 'خرچہ|خرچ', received: 'لبھے|وصول', paid: 'دتے|ادائیگی',
    cash: 'نقد', name: 'ناں|نام', and: 'تے فیر|فیر', open: 'کھولو|وکھاؤ', report: 'رپورٹ', thousand: 'ہزار', hundred: 'سو', filler: 'دا|دے|دی|نوں|وچ|اوہدے|پاؤ|کرو|اک',
  },
  tr: {
    new: 'yeni|oluştur|aç hesap', account: 'hesap|hesabı', customer: 'müşteri|müşterisi|müşteriler', supplier: 'tedarikçi|tedarikçisi|tedarikçiler',
    sale: 'satış|satışı|fatura', purchase: 'alış|alım|satın alma|alışı', expense: 'gider|masraf|harcama', received: 'tahsilat|aldım|alındı', paid: 'ödeme|ödedim|ödendi',
    cash: 'nakit|peşin', name: 'adında|adlı|isimli|adıyla|adı', and: 've|sonra', open: 'aç|göster', report: 'rapor|raporu|raporlar', profit: 'kâr|kar', 'trial balance': 'mizan', 'balance sheet': 'bilanço',
    dashboard: 'ana sayfa|panel', settings: 'ayarlar', stock: 'stok|envanter', back: 'geri', thousand: 'bin', hundred: 'yüz', filler: 'bir|için|ona|içine|ekle|yap|lira|tl',
  },
  id: {
    new: 'baru|buat|buatkan', account: 'akun|rekening', customer: 'pelanggan', supplier: 'pemasok|supplier',
    sale: 'penjualan|jual|faktur', purchase: 'pembelian|beli', expense: 'pengeluaran|biaya|beban', received: 'terima|diterima|penerimaan', paid: 'bayar|dibayar|pembayaran',
    cash: 'tunai|kontan', name: 'bernama|atas nama|nama', and: 'dan|lalu|kemudian', open: 'buka|tampilkan|lihat', report: 'laporan', profit: 'laba|keuntungan', 'trial balance': 'neraca saldo', 'balance sheet': 'neraca',
    dashboard: 'beranda|dasbor', settings: 'pengaturan', stock: 'stok|persediaan', back: 'kembali', thousand: 'ribu', hundred: 'ratus', filler: 'sebuah|satu|di|ke|dari|untuk|tambahkan|tambah|itu|rupiah',
  },
  fr: {
    new: 'nouveau|nouvel|nouvelle|créer|crée|créez', account: 'compte', customer: 'client|clients|cliente', supplier: 'fournisseur|fournisseurs',
    sale: 'vente|ventes|facture', purchase: 'achat|achats', expense: 'dépense|dépenses|frais', received: 'reçu|encaissement|encaissé', paid: 'payé|paiement|versé',
    cash: 'espèces|comptant', name: 'nommé|nommée|appelé|au nom de|nom', and: 'et|puis', open: 'ouvre|ouvrir|affiche|montre', report: 'rapport|rapports', profit: 'bénéfice|résultat', 'trial balance': 'balance de vérification|balance générale', 'balance sheet': 'bilan',
    dashboard: 'tableau de bord|accueil', settings: 'paramètres|réglages', stock: 'stock|inventaire', back: 'retour', thousand: 'mille', hundred: 'cent|cents', filler: 'un|une|le|la|les|de|du|des|à|au|pour|dans|ajoute|ajouter|dedans|euros',
  },
  es: {
    new: 'nuevo|nueva|crear|crea|cree', account: 'cuenta', customer: 'cliente|clientes', supplier: 'proveedor|proveedores|proveedora',
    sale: 'venta|ventas|factura', purchase: 'compra|compras', expense: 'gasto|gastos', received: 'recibido|recibí|cobro|cobré', paid: 'pagado|pagué|pago',
    cash: 'efectivo|contado', name: 'llamado|llamada|a nombre de|nombre', and: 'y|luego', open: 'abre|abrir|muestra|muéstrame', report: 'informe|reporte|informes', profit: 'ganancia|ganancias|beneficio', 'trial balance': 'balance de comprobación', 'balance sheet': 'balance general',
    dashboard: 'inicio|panel', settings: 'ajustes|configuración', stock: 'inventario|existencias', back: 'atrás|volver', thousand: 'mil', hundred: 'cien|ciento', filler: 'un|una|el|la|los|de|del|a|al|para|en|agrega|añade|agregar|pesos|euros',
  },
  zh: {
    new: '新建|创建|新增|添加新|开一个', account: '账户|帐户|账号', customer: '客户|顾客', supplier: '供应商|供货商',
    sale: '销售|发票|卖出', purchase: '采购|购买|进货', expense: '支出|费用|开支', received: '收款|收到', paid: '付款|支付',
    cash: '现金', name: '名叫|名为|叫做|叫', and: '然后|并且|并|和|，', open: '打开|显示|查看', report: '报告|报表', profit: '利润|损益', 'trial balance': '试算平衡表|试算表', 'balance sheet': '资产负债表',
    dashboard: '首页|仪表板', settings: '设置', stock: '库存', back: '返回', filler: '一个|一笔|给他|给她|在里面|里面|添加|记一笔|元|块|的|个',
  },
};

/** Removing, staff, salary and item words, added to each language's list above. */
const MORE: Partial<Record<AppLanguage, Partial<Record<Word, string>>>> = {
  ar: { delete: 'احذف|امسح|حذف', edit: 'عدل|تعديل|غير', employee: 'موظف|الموظف|عامل', salary: 'راتب|الراتب', advance: 'سلفة', item: 'منتج|صنف', last: 'آخر|الأخير' },
  hi: { delete: 'हटाओ|हटा|मिटाओ|डिलीट', edit: 'बदलो|बदलें|संपादित|सुधारो|एडिट', employee: 'कर्मचारी|मज़दूर|मजदूर|स्टाफ', salary: 'तनख्वाह|तनख़्वाह|वेतन|सैलरी', advance: 'एडवांस|पेशगी', item: 'आइटम|प्रोडक्ट|वस्तु', last: 'आखिरी|पिछली' },
  bn: { delete: 'মুছুন|মুছে ফেলো|ডিলিট|বাদ দাও', edit: 'পরিবর্তন|সম্পাদনা|বদলাও|এডিট', employee: 'কর্মচারী|শ্রমিক|স্টাফ', salary: 'বেতন', advance: 'অগ্রিম', item: 'পণ্য|আইটেম', last: 'শেষ' },
  fa: { delete: 'حذف کن|پاک کن|حذف', edit: 'ویرایش|تغییر|اصلاح', employee: 'کارمند|کارگر', salary: 'حقوق|دستمزد', advance: 'مساعده|پیش پرداخت', item: 'کالا|محصول', last: 'آخرین' },
  ps: { delete: 'ړنګ کړه|لرې کړه|ډیلیټ', edit: 'بدل کړه|سم کړه|ایډیټ', employee: 'کارمند|کارکوونکی|مزدور', salary: 'معاش|تنخوا', advance: 'پیشکي|اډوانس', item: 'توکی|جنس', last: 'وروستی|وروستۍ' },
  sd: { delete: 'ڊاهيو|هٽايو|ڊليٽ', edit: 'بدلايو|درست ڪريو|ايڊٽ', employee: 'ملازم|مزدور', salary: 'پگهار', advance: 'ايڊوانس', item: 'شيءِ|آئٽم', last: 'آخري' },
  pa: { delete: 'مٹاؤ|ہٹاؤ|ڈیلیٹ', edit: 'بدلو|ٹھیک کرو|ایڈٹ', employee: 'ملازم|کامے', salary: 'تنخواہ', advance: 'ایڈوانس', item: 'آئٹم', last: 'آخری|پچھلی' },
  tr: { delete: 'sil|kaldır', edit: 'düzenle|değiştir|düzelt', employee: 'çalışan|personel|işçi', salary: 'maaş|maaşı', advance: 'avans', item: 'ürün|mal', last: 'son' },
  id: { delete: 'hapus|buang', edit: 'ubah|edit|ganti|perbaiki', employee: 'karyawan|pegawai', salary: 'gaji', advance: 'kasbon|uang muka', item: 'barang|produk', last: 'terakhir' },
  fr: { delete: 'supprime|supprimer|efface|effacer', edit: 'modifie|modifier|corrige|corriger', employee: 'employé|employée|salarié', salary: 'salaire', advance: 'avance', item: 'article|produit', last: 'dernière|dernier' },
  es: { delete: 'elimina|eliminar|borra|borrar', edit: 'edita|editar|cambia|cambiar|corrige|corregir', employee: 'empleado|empleada|trabajador', salary: 'sueldo|salario', advance: 'adelanto|anticipo', item: 'artículo|producto', last: 'última|último' },
  zh: { delete: '删除|删掉|移除', edit: '修改|编辑|更改', employee: '员工|工人', salary: '工资|薪水', advance: '预支|预付', item: '商品|产品|物品', last: '最后|上一笔' },
};

const clean = (text: string): string => text.toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The longest ways of saying things first, so "neraca saldo" is not read as "neraca". */
function phrases(language: AppLanguage): Array<[RegExp, Word]> {
  const list: Array<[string, Word]> = [];
  for (const [word, ways] of [...Object.entries(WORDS[language] || {}), ...Object.entries(MORE[language] || {})] as Array<[Word, string]>) for (const way of ways.split('|')) list.push([clean(way), word]);
  return list
    .sort((a, b) => b[0].length - a[0].length)
    .map(([way, word]) => [language === 'zh' ? new RegExp(escape(way), 'g') : new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escape(way)}(?![\\p{L}\\p{M}\\p{N}])`, 'gu'), word]);
}

/** Digits of other scripts as 0-9. */
const digits = (text: string): string =>
  text
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .replace(/(\d+(?:\.\d+)?)\s*万/g, (_, n) => String(Number(n) * 10000))
    .replace(/(\d+(?:\.\d+)?)\s*千/g, (_, n) => String(Number(n) * 1000));

/** The sentence with its important words in English. Anything else, names too, stays. */
export function inCommonWords(text: string, language: AppLanguage = 'en'): string {
  let out = clean(digits(text));
  for (const [way, word] of phrases(language)) out = out.replace(way, word === 'filler' ? (language === 'zh' ? ' ' : '$&') : ` ${word} `);
  return out;
}

/** The sentence with every request word taken out: what is left is the name. */
export function withoutRequestWords(text: string, language: AppLanguage = 'en'): string {
  let out = digits(text);
  for (const [way] of phrases(language)) {
    // Matched on the tidied text, cut from the original, so a name keeps its own letters.
    let match: RegExpExecArray | null;
    way.lastIndex = 0;
    while ((match = way.exec(clean(out)))) {
      out = out.slice(0, match.index) + ' ' + out.slice(match.index + match[0].length);
      way.lastIndex = match.index + 1;
    }
  }
  return out;
}

/** The words that join two requests in one sentence. */
export const joiners = (language: AppLanguage): string[] => (WORDS[language]?.and || '').split('|').filter(Boolean);

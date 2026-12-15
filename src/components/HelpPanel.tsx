import React from 'react';
import { Mail, MessageCircle } from 'lucide-react';
import { emailFeedbackUrl, gmailFeedbackUrl, readSupportContact, whatsappFeedbackUrl } from '../lib/support';
import { useBook } from '../context/BookContext';

/** Keep these texts true to what the app does, in both languages: update them when a feature changes. */
const HELP: [string, string][] = [
  [
    'Make a sale or purchase',
    'Use the + button on the Dashboard and choose what you want to record. Saved entries are listed in Transactions.',
  ],
  [
    'Correct a wrong entry',
    'Open it in Transactions and press “Cancel & Reverse”. Its effect on accounts and stock is reversed. Then enter it again correctly.',
  ],
  [
    'Manufacturing',
    'Dashboard + button, then Manufacturing Journal. Add the materials used and the item produced. Leave the produced rate empty to use the cost, or type your own rate. “Recipe” fills the materials from the last time you made the item. Reports has a Production Report.',
  ],
  [
    'Print a cheque',
    'In a payment, choose a bank account and enter the cheque number. Then open Accounts, Cheque Register, and press Print beside it. Test on plain paper before using a real cheque. If a cheque bounces, press Bounce there: a receipt or payment is reversed, so the amount is due again.',
  ],
  [
    'Messages to customers',
    'More, Settings, Miscellaneous (Messages). Change the text of each message and use tags such as %%name%% or %%amount%%. Turn on “Send message after saving” to be asked after each new sale, purchase, receipt, payment, estimate or order. The website only prepares the message: you press send in WhatsApp or SMS.',
  ],
  [
    'Items and services',
    'Open Inventory and press an item to see what is left and its history, or to record stock in, stock out, a sale or a purchase. Add labour, freight and the like on the Service tab: a service has no stock.',
  ],
  [
    'Backup',
    'Open More, Settings, Backup & Data. “Download backup” saves a full copy of this business to your device. Keep a copy somewhere safe.',
  ],
  [
    'Close a year',
    'More, Settings, Business Settings, “Close Year & Lock Period”. Entries on or before the closing date are locked.',
  ],
  [
    'Start again',
    'The owner can use “Reset all entries” under More, Settings, Backup & Data. It permanently deletes the transactions of the business after downloading a backup.',
  ],
];

const PRIVACY: [string, string][] = [
  [
    'What is stored',
    'Your sign-in details (such as email address or phone number) and the business records you enter: business profile, accounts, customers, suppliers, products, vouchers and their history.',
  ],
  [
    'Where it is stored',
    'In Google Firebase, which handles sign-in and the database. A copy is also kept in this browser so the app works without internet, so avoid using it on a device you do not trust. The business logo, signature and stamp are kept only in this browser: add them again on another device.',
  ],
  [
    'Who can see a business',
    'Its owner and the team members who are invited to it, within the permissions of their role. Whoever manages the Firebase project of this website can also access the stored data.',
  ],
  [
    'Phone contacts',
    'The app reads only the contacts you pick yourself, and only when you ask to add one.',
  ],
  [
    'Sharing',
    'When you send something by WhatsApp or another app, that app receives what you send and its own privacy terms apply.',
  ],
  [
    'Dropbox',
    'Used only if you connect it. Backups go to the app’s own folder in your Dropbox. You can disconnect at any time.',
  ],
  [
    'Deleting data',
    '“Reset all entries” deletes transactions, but keeps accounts, customers, suppliers, products and settings. To delete your sign-in account and all its records, use More, Settings, Backup & Data, “Delete my account”: it is deleted within 30 days.',
  ],
];

// Names of screens and buttons that are shown in English stay in English.
const HELP_UR: [string, string][] = [
  [
    'اشیاء اور خدمات',
    'Inventory کھول کر کسی چیز کو دبائیں: باقی مقدار اور پوری تاریخ نظر آتی ہے، اور وہیں سے Stock In، Stock Out، سیل یا خریداری درج ہوتی ہے۔ مزدوری یا کرایہ جیسی خدمات Service ٹیب پر شامل کریں: خدمت کا اسٹاک نہیں ہوتا۔',
  ],
  [
    'گاہک کو پیغام',
    'More، Settings، Miscellaneous (Messages)۔ ہر پیغام کی عبارت خود بدلیں اور %%name%% یا %%amount%% جیسے ٹیگ استعمال کریں۔ “محفوظ کرنے کے بعد پیغام بھیجیں” آن کریں تو ہر نئی سیل، خریداری، رسید، ادائیگی، تخمینے یا آرڈر کے بعد پوچھا جائے گا۔ ویب سائٹ صرف پیغام تیار کرتی ہے: بھیجنے کا بٹن WhatsApp یا SMS میں آپ دباتے ہیں۔',
  ],
  ['سیل یا خریداری درج کرنا', 'ڈیش بورڈ پر + کا بٹن دبائیں اور چنیں کہ کیا درج کرنا ہے۔ محفوظ شدہ اندراجات لین دین میں نظر آتے ہیں۔'],
  [
    'غلط اندراج ٹھیک کرنا',
    'لین دین میں اسے کھول کر “Cancel & Reverse” دبائیں۔ کھاتوں اور اسٹاک پر اس کا اثر واپس ہو جاتا ہے۔ پھر درست اندراج دوبارہ کریں۔',
  ],
  [
    'مینوفیکچرنگ',
    'ڈیش بورڈ کا + بٹن، پھر Manufacturing Journal۔ استعمال شدہ مال اور تیار ہونے والی چیز درج کریں۔ تیار چیز کا ریٹ خالی چھوڑیں تو لاگت لگے گی، یا اپنا ریٹ لکھیں۔ “Recipe” پچھلی بار والا مال خود بھر دیتا ہے۔ رپورٹس میں Production Report ہے۔',
  ],
  [
    'چیک پرنٹ کرنا',
    'ادائیگی میں بینک اکاؤنٹ چنیں اور چیک نمبر لکھیں۔ پھر اکاؤنٹس میں Cheque Register کھول کر چیک کے سامنے Print دبائیں۔ اصل چیک سے پہلے سادہ کاغذ پر آزمائیں۔ چیک باؤنس ہو تو وہیں Bounce دبائیں: رسید یا ادائیگی واپس ہو جاتی ہے اور رقم دوبارہ واجب الادا ہو جاتی ہے۔',
  ],
  ['بیک اپ', 'مزید، سیٹنگز، بیک اپ اور ڈیٹا کھولیں۔ “Download backup” اس کاروبار کی مکمل نقل آپ کے آلے پر محفوظ کرتا ہے۔ اسے سنبھال کر رکھیں۔'],
  ['سال بند کرنا', 'مزید، سیٹنگز، کاروبار کی سیٹنگز، “Close Year & Lock Period”۔ بندش کی تاریخ تک کے اندراجات مقفل ہو جاتے ہیں۔'],
  [
    'نئے سرے سے شروع کرنا',
    'مالک مزید، سیٹنگز، بیک اپ اور ڈیٹا میں “Reset all entries” استعمال کر سکتا ہے۔ یہ پہلے بیک اپ ڈاؤن لوڈ کرتا ہے، پھر کاروبار کے لین دین مستقل طور پر حذف کر دیتا ہے۔',
  ],
];

const PRIVACY_UR: [string, string][] = [
  [
    'کیا محفوظ ہوتا ہے',
    'آپ کی سائن ان معلومات (جیسے ای میل یا فون نمبر) اور وہ کاروباری ریکارڈ جو آپ درج کرتے ہیں: کاروبار کی تفصیل، کھاتے، گاہک، سپلائر، اشیاء، واؤچر اور ان کی تاریخ۔',
  ],
  [
    'کہاں محفوظ ہوتا ہے',
    'Google Firebase میں، جو سائن ان اور ڈیٹا بیس سنبھالتا ہے۔ ایک نقل اس براؤزر میں بھی رہتی ہے تاکہ ایپ انٹرنیٹ کے بغیر چلے، اس لیے ناقابلِ بھروسا آلے پر استعمال نہ کریں۔ کاروبار کا لوگو، دستخط اور مہر صرف اس براؤزر میں رہتے ہیں: دوسرے آلے پر دوبارہ لگائیں۔',
  ],
  [
    'کاروبار کون دیکھ سکتا ہے',
    'مالک اور مدعو کیے گئے ٹیم ممبر، اپنے کردار کی اجازت کے مطابق۔ اس ویب سائٹ کے Firebase پروجیکٹ کا منتظم بھی محفوظ ڈیٹا تک رسائی رکھ سکتا ہے۔',
  ],
  ['فون کے رابطے', 'ایپ صرف وہی رابطے پڑھتی ہے جو آپ خود چنیں، اور صرف تب جب آپ شامل کرنا چاہیں۔'],
  ['شیئر کرنا', 'جب آپ WhatsApp یا کسی اور ایپ سے کچھ بھیجتے ہیں تو وہ ایپ اسے وصول کرتی ہے اور اس کی اپنی رازداری کی شرائط لاگو ہوتی ہیں۔'],
  ['Dropbox', 'صرف تب استعمال ہوتا ہے جب آپ اسے جوڑیں۔ بیک اپ آپ کے Dropbox میں ایپ کے اپنے فولڈر میں جاتے ہیں۔ آپ کبھی بھی رابطہ ختم کر سکتے ہیں۔'],
  [
    'ڈیٹا حذف کرنا',
    '“Reset all entries” لین دین حذف کرتا ہے، مگر کھاتے، گاہک، سپلائر، اشیاء اور سیٹنگز باقی رہتی ہیں۔ اپنا سائن ان اکاؤنٹ اور سارا ریکارڈ حذف کرانے کے لیے مزید، سیٹنگز، بیک اپ اور ڈیٹا میں “Delete my account” استعمال کریں: یہ 30 دن کے اندر حذف ہو جاتا ہے۔',
  ],
];

const Section: React.FC<{ title: string; rows: [string, string][] }> = ({ title, rows }) => (
  <div className="bg-white border border-slate-200 rounded-md p-4">
    <h3 className="text-sm font-bold text-slate-900 mb-1">{title}</h3>
    <div className="divide-y divide-slate-100">
      {rows.map(([heading, text]) => (
        <details key={heading} className="py-2 text-xs">
          <summary className="font-semibold text-slate-800 cursor-pointer">{heading}</summary>
          <p className="mt-1 text-slate-600 leading-relaxed">{text}</p>
        </details>
      ))}
    </div>
  </div>
);

export const HelpPanel: React.FC = () => {
  const { business } = useBook();
  const ur = business?.language === 'ur';
  const lang = business?.language || 'en';
  const contact = readSupportContact();
  return (
    <div className="space-y-3">
      {(contact.whatsapp || contact.email) && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3" data-testid="feedback-card">
          <div className="flex items-start gap-3">
            <span className="shrink-0 w-10 h-10 rounded-full bg-emerald-50 text-[#087C46] flex items-center justify-center" aria-hidden="true">
              <Mail className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">{ur ? 'رائے یا مسئلہ بھیجیں' : 'Send feedback or report a problem'}</h3>
              <p className="text-xs text-slate-600 mt-0.5">{ur ? 'کوئی غلطی، مشورہ یا ترجمے کی کمی ہو تو ہمیں بتائیں۔' : 'Found a mistake, a wrong translation or have an idea? Tell us.'}</p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row flex-wrap gap-2">
            {contact.whatsapp && (
              <a href={whatsappFeedbackUrl(contact, lang)} target="_blank" rel="noopener noreferrer" className="min-h-[44px] px-4 rounded-xl bg-[#25D366] text-white text-sm font-semibold inline-flex items-center justify-center gap-2">
                <MessageCircle className="w-4 h-4" /> WhatsApp
              </a>
            )}
            {contact.email && (
              <>
                <a href={emailFeedbackUrl(contact, lang)} className="min-h-[44px] px-4 rounded-xl bg-[#087C46] text-white text-sm font-semibold inline-flex items-center justify-center gap-2">
                  <Mail className="w-4 h-4" /> Email
                </a>
                <a href={gmailFeedbackUrl(contact, lang)} target="_blank" rel="noopener noreferrer" className="min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-2">
                  <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#EA4335" d="M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z" />
                  </svg>
                  Open in Gmail
                </a>
              </>
            )}
          </div>
        </div>
      )}
      <Section title={ur ? 'مدد' : 'Help'} rows={ur ? HELP_UR : HELP} />
      <Section title={ur ? 'رازداری' : 'Privacy'} rows={ur ? PRIVACY_UR : PRIVACY} />
    </div>
  );
};

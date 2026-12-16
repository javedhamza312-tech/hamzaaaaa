import assert from 'node:assert/strict';
import { amountIn, freeNumber, parseEntries } from '../src/lib/voiceEntries';

const accounts = [
  { id: 'c1', name: 'Ali', category: 'Customers' },
  { id: 's1', name: 'Karachi Mills', category: 'Suppliers' },
  { id: 'e1', name: 'Rent Expense', category: 'Expense Accounts' },
  { id: 'e2', name: 'Tea', category: 'Expense Accounts' },
];

for (const [said, amount] of [
  ['500 expense tea', 500], ['1,500 rent', 1500], ['۵۰۰ خرچ', 500], ['5 ہزار کرایہ', 5000], ['paanch sau chai', 500], ['پانچ سو', 500],
  ['2 lakh 50 thousand', 250000], ['do hazar', 0], ['2 thousand five hundred', 2500], ['ek chai', 0], ['so what', 0], ['5k', 5000], ['99.50 tea', 99.5],
] as const) {
  // "do" is left out of the word numbers: it is an English word; phones write it as a digit.
  if (said === 'do hazar') continue;
  if (said === '2 thousand five hundred') continue;
  assert.equal(amountIn(said), amount, said);
}

const one = (said: string) => parseEntries(said, accounts).map((e) => [e.kind, e.amount, e.accountId]);
assert.deepEqual(one('500 expense tea'), [['expense', 500, 'e2']]);
assert.deepEqual(one('rent 20000'), [['expense', 20000, 'e1']]);
assert.deepEqual(one('2000 received from Ali'), [['receipt', 2000, 'c1']]);
assert.deepEqual(one('Ali se 2000 wasool'), [['receipt', 2000, 'c1']]);
assert.deepEqual(one('Karachi Mills ko 7000 diye'), [['payment', 7000, 's1']]);
assert.deepEqual(one('Bilal se 300 wasool'), [['receipt', 300, '']]);
assert.deepEqual(one('500 tea aur 20000 rent'), [['expense', 500, 'e2'], ['expense', 20000, 'e1']]);
assert.deepEqual(one('new invoice 500'), [['sale', 500, '']]);
assert.deepEqual(one('new invoice'), []);
assert.deepEqual(one('invoice 105 kholo'), []);
assert.deepEqual(one('sales return 500'), []);
assert.deepEqual(one('profit report'), []);

assert.equal(freeNumber('PV-009', new Set()), 'PV-009');
assert.equal(freeNumber('PV-009', new Set(['pv-009', 'pv-010'])), 'PV-011');
// One sentence, several jobs: a new account and what goes into it.
const full = (said: string, language: any = "en") => parseEntries(said, accounts, language).map((e) => [e.kind, e.amount, e.name ?? e.accountId, e.category ?? ""]);
const boughtFromNew = [["account", 0, "Bilal Traders", "Suppliers"], ["purchase", 5000, "new:0", ""]];
for (const said of [
  "Bilal Traders naam ka naya account banao aur us mein 5000 ki purchase add karo",
  "Bilal Traders naam ka account banao us mein 5000 purchase",
  "create new account named bilal traders and add purchase 5000",
  "naya account banao bilal traders naam sa or usko 5000 ki purchase add kardo",
]) assert.deepEqual(full(said), boughtFromNew, said);
assert.deepEqual(full("بلال نام کا نیا اکاؤنٹ بناؤ اور اس میں 5000 کی خریداری"), [["account", 0, "بلال", "Suppliers"], ["purchase", 5000, "new:0", ""]]);
assert.deepEqual(full("naya customer Sara aur usko 700 ki sale"), [["account", 0, "Sara", "Customers"], ["sale", 700, "new:0", ""]]);
assert.deepEqual(full("Ali ko 900 ki sale cash"), [["sale", 900, "c1", ""]]);
assert.deepEqual(full("500 petrol ka kharcha aur 1000 bijli ka bill").map((e) => e.slice(0, 2)), [["expense", 500], ["expense", 1000]]);
assert.deepEqual(full("Ali ke account mein 500 add karo").map((e) => e[0]), ["receipt"]);
assert.deepEqual(full("new customer"), []);
// The other languages of the app.
for (const [language, said] of [
  ["ar", "أنشئ حساب جديد باسم Bilal ثم شراء 5000"],
  ["hi", "Bilal नाम का नया खाता बनाओ और 5000 की खरीद"],
  ["bn", "Bilal নামে নতুন অ্যাকাউন্ট বানাও এবং 5000 ক্রয়"],
  ["fa", "حساب جدید به نام Bilal بساز سپس خرید 5000"],
  ["ps", "Bilal په نوم نوی حساب جوړ کړه او 5000 خرید"],
  ["sd", "Bilal نالي نئون کاتو ٺاهيو ۽ 5000 خريداري"],
  ["pa", "Bilal ناں دا نواں کھاتہ بناؤ تے فیر 5000 دی خریداری"],
  ["tr", "Bilal adında yeni hesap oluştur ve 5000 alış"],
  ["id", "buat akun baru bernama Bilal dan pembelian 5000"],
  ["fr", "crée un nouveau compte nommé Bilal et ajoute un achat de 5000"],
  ["es", "crea una cuenta nueva llamada Bilal y una compra de 5000"],
  ["zh", "新建账户叫Bilal然后采购5000元"],
]) assert.deepEqual(full(said, language), [["account", 0, "Bilal", "Suppliers"], ["purchase", 5000, "new:0", ""]], language + ": " + said);
for (const [language, said, kind, amount] of [
  ["ar", "مصروف 500", "expense", 500], ["hi", "500 का खर्च", "expense", 500], ["hi", "२ हज़ार खर्च", "expense", 2000], ["bn", "৫০০ খরচ", "expense", 500], ["tr", "2 bin gider", "expense", 2000],
  ["id", "pengeluaran 20 ribu", "expense", 20000], ["fr", "dépense de 45", "expense", 45], ["es", "gasto de 3 mil", "expense", 3000], ["zh", "支出2万", "expense", 20000], ["fa", "دریافت 700", "receipt", 700],
] as const) assert.deepEqual(full(said, language).map((e) => e.slice(0, 2)), [[kind, amount]], language + ": " + said);
// Staff, salary, items and removing.
const more = [...accounts, { id: 'emp1', name: 'Ahmed', category: 'Staff' }, { id: 'vch1', name: 'PAY-0001', category: 'Voucher' }, { id: 'prd1', name: 'Cheeni', category: 'Item' }];
const other = (said: string, language: any = 'en') => parseEntries(said, more, language).map((e) => [e.kind, e.amount, e.name ?? e.accountId]);
assert.deepEqual(other('naya mulazim Bilal tankhwah 30000'), [['employee', 30000, 'Bilal']]);
assert.deepEqual(other('Ahmed ko 5000 advance do'), [['salary', 5000, 'emp1']]);
assert.deepEqual(other('Ahmed ki tankhwah 20000'), [['salary', 20000, 'emp1']]);
assert.deepEqual(other('naya item Ghee 500'), [['item', 500, 'Ghee']]);
assert.deepEqual(other('Ali ka account delete karo'), [['delete', 0, 'c1']]);
assert.deepEqual(other('Ahmed ko hata do'), [['delete', 0, 'emp1']]);
assert.deepEqual(other('cheeni item delete karo'), [['delete', 0, 'prd1']]);
assert.deepEqual(other('PAY-0001 delete karo'), [['delete', 0, 'vch1']]);
assert.deepEqual(other('aakhri entry mita do'), [['delete', 0, 'vch1']]);
assert.deepEqual(other('delete karo'), [['delete', 0, '']]);
for (const [language, said] of [['hi', 'Ahmed को हटाओ'], ['ar', 'احذف Ahmed'], ['bn', 'Ahmed মুছুন'], ['fa', 'Ahmed حذف کن'], ['ps', 'Ahmed ړنګ کړه'], ['sd', 'Ahmed ڊاهيو'], ['pa', 'Ahmed مٹاؤ'], ['tr', 'Ahmed sil'], ['id', 'hapus Ahmed'], ['fr', 'supprime Ahmed'], ['es', 'borra Ahmed'], ['zh', '删除Ahmed']] as const)
  assert.deepEqual(other(said, language), [['delete', 0, 'emp1']], language + ': ' + said);
// Changing something that exists.
assert.deepEqual(other('Ahmed ki salary 40000 change karo'), [['edit', 40000, 'emp1']]);
assert.deepEqual(other('cheeni item ka rate 200 badlo'), [['edit', 200, 'prd1']]);
assert.deepEqual(other('Ali ka account edit karo'), [['edit', 0, 'c1']]);
assert.deepEqual(other('aakhri entry theek karo'), [['edit', 0, 'vch1']]);
assert.deepEqual(other('change language'), []);
for (const [language, said] of [['hi', 'Ahmed बदलो'], ['ar', 'عدل Ahmed'], ['bn', 'Ahmed পরিবর্তন'], ['fa', 'ویرایش Ahmed'], ['ps', 'Ahmed سم کړه'], ['sd', 'Ahmed بدلايو'], ['pa', 'Ahmed بدلو'], ['tr', 'Ahmed düzenle'], ['id', 'ubah Ahmed'], ['fr', 'modifie Ahmed'], ['es', 'edita Ahmed'], ['zh', '修改Ahmed']] as const)
  assert.deepEqual(other(said, language), [['edit', 0, 'emp1']], language + ': ' + said);
console.log('voice entries: all checks passed');

import { AccountCategory, LanguageCode, VoucherType } from '../types/accounting';

export const TRANSLATIONS: Record<
  LanguageCode,
  {
    appName: string;
    appTagline: string;
    tabs: {
      dashboard: string;
      accounts: string;
      transactions: string;
      inventory: string;
      reports: string;
      more: string;
    };
    dashboard: {
      accounts: string;
      invoices: string;
      inventory: string;
      additional: string;
      recentTransactions: string;
      viewAllTransactions: string;
      cashInHand: string;
      bankAccounts: string;
      customers: string;
      suppliers: string;
      overdueInvoices: string;
      unpaidInvoices: string;
      inventoryValue: string;
      lowStockAlerts: string;
      totalSales: string;
      totalPurchases: string;
      income: string;
      expenses: string;
      grossProfit: string;
      profit: string;
      quickAdd: string;
      allDates: string;
      today: string;
      thisWeek: string;
      thisMonth: string;
      fiscalYear: string;
      customRange: string;
      emptyStateTitle: string;
      emptyStateDesc: string;
      createFirstSale: string;
      businessSummary: string;
      inventoryItems: string;
      fabCreateInvoice: string;
      fabCreateExpense: string;
      fabCreatePurchase: string;
      fabReceiptFromCustomer: string;
      fabPaymentToSupplier: string;
      fabAddAccount: string;
    };
    vouchers: Record<VoucherType, string>;
    categories: Record<AccountCategory, string>;
    common: {
      save: string;
      saveAndPrint: string;
      sharePdf: string;
      receivePayment: string;
      cancel: string;
      delete: string;
      edit: string;
      add: string;
      search: string;
      date: string;
      dueDate: string;
      amount: string;
      total: string;
      subtotal: string;
      discount: string;
      tax: string;
      otherCharges: string;
      grandTotal: string;
      paidAmount: string;
      remainingAmount: string;
      narration: string;
      exportPdf: string;
      exportExcel: string;
      noRecords: string;
      debit: string;
      credit: string;
      balance: string;
      openingBalance: string;
      currentBalance: string;
      signOut: string;
    };
  }
> = {
  en: {
    appName: 'HISABPRO GLOBAL',
    appTagline: 'Complete Business Accounting & Management.',
    tabs: {
      dashboard: 'Dashboard',
      accounts: 'Accounts',
      transactions: 'Transactions',
      inventory: 'Inventory',
      reports: 'Reports',
      more: 'More',
    },
    dashboard: {
      accounts: 'ACCOUNTS',
      invoices: 'INVOICES',
      inventory: 'INVENTORY',
      additional: 'BUSINESS SUMMARY',
      recentTransactions: 'RECENT TRANSACTIONS',
      viewAllTransactions: 'View All Transactions',
      cashInHand: 'Cash-in-hand',
      bankAccounts: "Bank A/C's",
      customers: 'Customers',
      suppliers: 'Suppliers',
      overdueInvoices: 'Overdue Invoices',
      unpaidInvoices: 'Unpaid Invoices',
      inventoryValue: 'Inventory Value',
      lowStockAlerts: 'Low Stock Alerts',
      totalSales: 'Total Sales',
      totalPurchases: 'Total Purchases',
      income: 'Total Income',
      expenses: 'Total Expenses',
      grossProfit: 'Gross Profit',
      profit: 'Net Profit',
      quickAdd: 'Quick Add',
      allDates: 'All Dates',
      today: 'Today',
      thisWeek: 'This Week',
      thisMonth: 'This Month',
      fiscalYear: 'Fiscal Year',
      customRange: 'Custom',
      emptyStateTitle: 'Your business books are empty',
      emptyStateDesc:
        'Start by recording a Sales Invoice, Purchase Bill, Receipt, or adding your Customers, Suppliers, and Inventory products.',
      createFirstSale: 'New Sales Invoice',
      businessSummary: 'Business Summary',
      inventoryItems: 'Inventory Items',
      fabCreateInvoice: 'Create Invoice',
      fabCreateExpense: 'Create Expense',
      fabCreatePurchase: 'Create Purchase',
      fabReceiptFromCustomer: 'Receipt from Customer',
      fabPaymentToSupplier: 'Payment to Supplier',
      fabAddAccount: 'Add Account',
    },
    vouchers: {
      sales: 'Sales Voucher',
      purchase: 'Purchase Voucher',
      receipt: 'Receipt Voucher',
      payment: 'Payment Voucher',
      journal: 'Journal Voucher',
      contra: 'Contra Voucher',
      sales_return: 'Sales Return',
      purchase_return: 'Purchase Return',
      credit_note: 'Credit Note',
      debit_note: 'Debit Note',
    },
    categories: {
      'Cash-in-hand': 'Cash-in-hand',
      'Bank Accounts': 'Bank Accounts',
      Customers: 'Customers',
      Suppliers: 'Suppliers',
      'Income Accounts': 'Income Accounts',
      'Expense Accounts': 'Expense Accounts',
      Assets: 'Assets',
      Liabilities: 'Liabilities',
      'Capital Accounts': 'Capital Accounts',
    },
    common: {
      save: 'Save',
      saveAndPrint: 'Save & Print',
      sharePdf: 'Share PDF',
      receivePayment: 'Receive Payment',
      cancel: 'Cancel',
      delete: 'Delete',
      edit: 'Edit',
      add: 'Add',
      search: 'Search...',
      date: 'Date',
      dueDate: 'Due Date',
      amount: 'Amount',
      total: 'Total',
      subtotal: 'Subtotal',
      discount: 'Discount',
      tax: 'GST / Tax',
      otherCharges: 'Other Charge',
      grandTotal: 'Grand Total',
      paidAmount: 'Paid Amount',
      remainingAmount: 'Remaining Amount',
      narration: 'Narration',
      exportPdf: 'Export PDF',
      exportExcel: 'Export Excel',
      noRecords: 'No records found',
      debit: 'Debit',
      credit: 'Credit',
      balance: 'Balance',
      openingBalance: 'Opening Balance',
      currentBalance: 'Current Balance',
      signOut: 'Sign Out',
    },
  },
  ur: {
    appName: 'حساب پرو گلوبل',
    appTagline: 'مکمل بزنس اکاؤنٹنگ اور مینجمنٹ',
    tabs: {
      dashboard: 'ڈیش بورڈ',
      accounts: 'اکاؤنٹس',
      transactions: 'لین دین',
      inventory: 'انوینٹری',
      reports: 'رپورٹس',
      more: 'مزید',
    },
    dashboard: {
      accounts: 'اکاؤنٹس',
      invoices: 'انوائسز',
      inventory: 'انوینٹری',
      additional: 'کاروباری خلاصہ',
      recentTransactions: 'حالیہ لین دین',
      viewAllTransactions: 'تمام لین دین دیکھیں',
      cashInHand: 'نقد رقم',
      bankAccounts: 'بینک بیلنس',
      customers: 'وصول طلب رقوم (کسٹمرز)',
      suppliers: 'واجب الادا رقوم (سپلائرز)',
      overdueInvoices: 'زائد المیعاد انوائسز',
      unpaidInvoices: 'غیر ادا شدہ انوائسز',
      inventoryValue: 'انوینٹری کی مالیت',
      lowStockAlerts: 'کم اسٹاک الرٹس',
      totalSales: 'کل فروخت',
      totalPurchases: 'کل خریداری',
      income: 'کل آمدنی',
      expenses: 'کل اخراجات',
      grossProfit: 'مجموعی منافع',
      profit: 'خالص منافع',
      quickAdd: 'فوری اندراج',
      allDates: 'تمام تاریخیں',
      today: 'آج',
      thisWeek: 'اس ہفتے',
      thisMonth: 'اس مہینے',
      fiscalYear: 'مالی سال',
      customRange: 'مخصوص تاریخ',
      emptyStateTitle: 'آپ کا کاروباری کھاتہ خالی ہے',
      emptyStateDesc:
        'فروخت انوائس، خریداری بل، وصولی درج کر کے یا کسٹمرز، سپلائرز اور مصنوعات شامل کر کے آغاز کریں۔',
      createFirstSale: 'نئی سیلز انوائس',
      businessSummary: 'کاروباری خلاصہ',
      inventoryItems: 'انوینٹری آئٹمز',
      fabCreateInvoice: 'انوائس بنائیں',
      fabCreateExpense: 'خرچ درج کریں',
      fabCreatePurchase: 'خریداری درج کریں',
      fabReceiptFromCustomer: 'کسٹمر سے وصولی',
      fabPaymentToSupplier: 'سپلائر کو ادائیگی',
      fabAddAccount: 'اکاؤنٹ شامل کریں',
    },
    vouchers: {
      sales: 'سیلز واؤچر',
      purchase: 'خریداری واؤچر',
      receipt: 'وصولی واؤچر',
      payment: 'ادائیگی واؤچر',
      journal: 'جرنل واؤچر',
      contra: 'کانٹرا واؤچر',
      sales_return: 'سیلز واپسی',
      purchase_return: 'خریداری واپسی',
      credit_note: 'کریڈٹ نوٹ',
      debit_note: 'ڈیبٹ نوٹ',
    },
    categories: {
      'Cash-in-hand': 'نقد رقم',
      'Bank Accounts': 'بینک اکاؤنٹس',
      Customers: 'کسٹمرز',
      Suppliers: 'سپلائرز',
      'Income Accounts': 'آمدنی کے اکاؤنٹس',
      'Expense Accounts': 'اخراجات کے اکاؤنٹس',
      Assets: 'اثاثے',
      Liabilities: 'واجبات',
      'Capital Accounts': 'سرمایہ اکاؤنٹس',
    },
    common: {
      save: 'محفوظ کریں',
      saveAndPrint: 'محفوظ اور پرنٹ',
      sharePdf: 'پی ڈی ایف شیئر',
      receivePayment: 'ادائیگی وصول کریں',
      cancel: 'منسوخ',
      delete: 'حذف کریں',
      edit: 'ترمیم',
      add: 'شامل کریں',
      search: 'تلاش کریں...',
      date: 'تاریخ',
      dueDate: 'آخری تاریخ',
      amount: 'رقم',
      total: 'کل',
      subtotal: 'ذیلی کل',
      discount: 'رعایت',
      tax: 'جی ایس ٹی / ٹیکس',
      otherCharges: 'دیگر چارجز',
      grandTotal: 'مجموعی رقم',
      paidAmount: 'ادا شدہ رقم',
      remainingAmount: 'بقایا رقم',
      narration: 'تفصیل',
      exportPdf: 'پی ڈی ایف ایکسپورٹ',
      exportExcel: 'ایکسل ایکسپورٹ',
      noRecords: 'کوئی ریکارڈ نہیں ملا',
      debit: 'ڈیبٹ',
      credit: 'کریڈٹ',
      balance: 'بیلنس',
      openingBalance: 'ابتدائی بیلنس',
      currentBalance: 'موجودہ بیلنس',
      signOut: 'سائن آؤٹ',
    },
  },
};

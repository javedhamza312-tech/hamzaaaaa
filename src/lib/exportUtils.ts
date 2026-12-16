import { loadExcel, loadPdfLibs } from './exportLibs';
import { withUrduText } from './pdfUrdu';
import QRCode from 'qrcode';
import {
  BusinessProfile,
  CommercialDocument,
  InvoiceTemplateConfig,
  PaymentRecord,
  Voucher,
} from '../types/accounting';
import { formatCurrency, formatDateDisplay, numberToWords } from './accountingEngine';
import { splitLines } from './expenseLines';

/** Human-readable date in the business's chosen format (default DD-MM-YYYY). */
function fdate(iso: string | undefined, business: { dateFormat?: 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'MM/DD/YYYY' } | null | undefined): string {
  return formatDateDisplay(iso, business?.dateFormat || 'DD-MM-YYYY');
}
import { getBusinessLogo, getBusinessSignature, getBusinessStamp, getSignatoryName } from './brandingStorage';

export function generateQrDataUrl(text: string, sizePx = 128): string {
  try {
    if (typeof document === 'undefined' || !text) return '';
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const data = qr.modules.data;
    const margin = 2;
    const totalModules = count + margin * 2;
    const scale = Math.max(2, Math.floor(sizePx / totalModules));
    const dim = totalModules * scale;
    const canvas = document.createElement('canvas');
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (data[r * count + c]) {
          ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
        }
      }
    }
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

export function buildVoucherQrPayload(voucher: Voucher, business: BusinessProfile | null): string {
  const currency = voucher.currencyCode || business?.currency || 'PKR';
  return [
    `BOOK GENIUS`,
    `Seller: ${business?.businessName || 'BOOK GENIUS'}`,
    business?.ntn ? `Tax ID: ${business.ntn}` : '',
    `Doc: ${voucher.voucherType.toUpperCase()} #${voucher.voucherNumber}`,
    `Date: ${voucher.date}`,
    `Party: ${voucher.partyName || 'Cash'}`,
    `Total: ${currency} ${Number(voucher.grandTotal || 0).toFixed(2)}`,
    `Tax: ${currency} ${Number(voucher.taxAmount || 0).toFixed(2)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#087C46').replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return [8, 124, 70];
}

function getTemplateAccent(template?: InvoiceTemplateConfig | null): [number, number, number] {
  if (!template) return [8, 124, 70];
  if (template.preset === 'minimal_white') return [30, 41, 59];
  if (template.preset === 'corporate') return [15, 23, 42];
  return hexToRgb(template.accentColor || '#087C46');
}

export function resolveVoucherTitle(voucher: Voucher, template?: InvoiceTemplateConfig | null): string {
  if (voucher.voucherType === 'sales') {
    return template?.invoiceTitle || (template?.preset === 'international_tax' ? 'TAX INVOICE' : 'SALES INVOICE');
  }
  const map: Record<string, string> = {
    purchase: 'PURCHASE INVOICE',
    credit_note: 'CREDIT NOTE',
    debit_note: 'DEBIT NOTE',
    sales_return: 'SALES RETURN',
    purchase_return: 'PURCHASE RETURN',
    receipt: 'RECEIPT VOUCHER',
    payment: 'PAYMENT VOUCHER',
    journal: 'JOURNAL VOUCHER',
    contra: 'CONTRA VOUCHER',
  };
  return map[voucher.voucherType] || voucher.voucherType.toUpperCase();
}

export async function exportInvoicePDF(
  voucher: Voucher,
  business: BusinessProfile | null,
  paymentsForVoucher?: PaymentRecord[],
  template?: InvoiceTemplateConfig | null,
  /** When given, the PDF is handed over as a file (for the phone's Share sheet) instead of being downloaded. */
  onFile?: (file: File) => void | Promise<void>
): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const isReceipt80 = template?.paperSize === 'receipt_80mm';
  const doc = withUrduText(
    isReceipt80 ? new jsPDF({ unit: 'mm', format: [80, 220] }) : new jsPDF({ unit: 'mm', format: 'a4' })
  );

  const currency = voucher.currencyCode || business?.currency || 'PKR';
  // Logo, stamp and signature are uploaded per business. userId is the owner, which is the same id only for the
  // owner's first business, so it is used just for old records that carry no businessId.
  const uid = business?.businessId || business?.userId || voucher.userId || '';
  const logoDataUrl = template?.showLogo === false ? '' : getBusinessLogo(uid);
  const sigDataUrl = template?.showSignature === false ? '' : getBusinessSignature(uid);
  const stampDataUrl = getBusinessStamp(uid);
  const qrDataUrl = generateQrDataUrl(buildVoucherQrPayload(voucher, business));
  const signatoryName = voucher.signatureName || getSignatoryName(uid, business?.ownerName || '');
  const accent = getTemplateAccent(template);
  const fontFam = template?.fontStyle === 'serif' ? 'times' : template?.fontStyle === 'mono' ? 'courier' : 'helvetica';
  doc.setFont(fontFam, 'normal');

  if (isReceipt80) {
    // 80mm POS / Thermal Receipt PDF Layout
    let y = 8;
    doc.setFontSize(11);
    doc.setFont(fontFam, 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(business?.businessName || 'BOOK GENIUS', 40, y, { align: 'center' });
    y += 4.5;
    doc.setFontSize(7.5);
    doc.setFont(fontFam, 'normal');
    if (business?.address) {
      doc.text(`${business.address}${business.city ? `, ${business.city}` : ''}`.slice(0, 42), 40, y, { align: 'center' });
      y += 3.5;
    }
    if (business?.phone) {
      doc.text(`Tel: ${business.phone}`, 40, y, { align: 'center' });
      y += 3.5;
    }
    if (business?.ntn || business?.strn) {
      doc.text([business.ntn ? `Tax ID: ${business.ntn}` : '', business.strn ? `VAT/STRN: ${business.strn}` : ''].filter(Boolean).join(' '), 40, y, { align: 'center' });
      y += 3.5;
    }
    doc.setDrawColor(148, 163, 184);
    doc.line(4, y, 76, y);
    y += 4;
    doc.setFont(fontFam, 'bold');
    doc.setFontSize(9);
    doc.text(`${resolveVoucherTitle(voucher, template)} #${voucher.voucherNumber}`, 40, y, { align: 'center' });
    y += 4;
    doc.setFont(fontFam, 'normal');
    doc.setFontSize(7.5);
    doc.text(`Date: ${fdate(voucher.date, business)}   Status: ${voucher.status.toUpperCase()}`, 4, y);
    y += 3.5;
    doc.text(`Party: ${(voucher.partyName || 'Cash').slice(0, 32)}`, 4, y);
    y += 4;

    if (splitLines(voucher).length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: 3, right: 3 },
        head: [['Expense', 'Amount']],
        body: splitLines(voucher).map((l) => [l.accountName, formatCurrency(l.debit, '')]),
        headStyles: { fillColor: accent, textColor: 255, fontSize: 7, cellPadding: 1.2 },
        bodyStyles: { fontSize: 6.8, cellPadding: 1.2 },
        columnStyles: { 1: { halign: 'right' } },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 3;
    }

    if (voucher.items && voucher.items.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: 3, right: 3 },
        head: [['Item', 'Qty', 'Total']],
        body: voucher.items.map((it) => [
          `${it.name}\n@${formatCurrency(it.rate, '')}`.trim(),
          `${it.quantity} ${it.unit}`,
          formatCurrency(it.lineTotal, ''),
        ]),
        headStyles: { fillColor: accent, textColor: 255, fontSize: 7, cellPadding: 1.2 },
        bodyStyles: { fontSize: 6.8, cellPadding: 1.2 },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 3;
    }

    doc.setFontSize(7.5);
    if ((voucher.discountAmount || 0) > 0) {
      doc.text(`Discount:`, 4, y);
      doc.text(`-${formatCurrency(voucher.discountAmount || 0, currency)}`, 76, y, { align: 'right' });
      y += 3.5;
    }
    if ((voucher.taxAmount || 0) > 0) {
      doc.text(`Tax:`, 4, y);
      doc.text(formatCurrency(voucher.taxAmount || 0, currency), 76, y, { align: 'right' });
      y += 3.5;
    }
    doc.setFont(fontFam, 'bold');
    doc.setFontSize(9);
    doc.text(`TOTAL:`, 4, y);
    doc.text(formatCurrency(voucher.grandTotal, currency), 76, y, { align: 'right' });
    y += 4;
    doc.setFontSize(7.5);
    doc.setFont(fontFam, 'normal');
    doc.text(`Paid: ${formatCurrency(voucher.paidAmount, currency)}`, 4, y);
    doc.text(`Bal: ${formatCurrency(voucher.remainingAmount, currency)}`, 76, y, { align: 'right' });
    y += 5;
    if (template?.footerNote || business?.invoiceFooter) {
      doc.setFontSize(7);
      doc.text((template?.footerNote || business?.invoiceFooter || '').slice(0, 60), 40, y, { align: 'center' });
    }
    if (onFile) await onFile(new File([doc.output('blob')], `${voucher.voucherNumber}_receipt.pdf`, { type: 'application/pdf' }));
    else doc.save(`${voucher.voucherNumber}_receipt.pdf`);
    return;
  }

  // A4 Layouts (Classic Green / Modern / Minimal White / Corporate / International Tax / Compact)
  const isMinimal = template?.preset === 'minimal_white';
  if (isMinimal) {
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, 210, 34, 'F');
    doc.setDrawColor(accent[0], accent[1], accent[2]);
    doc.setLineWidth(0.7);
    doc.line(12, 34, 198, 34);
  } else {
    doc.setFillColor(accent[0], accent[1], accent[2]);
    doc.rect(0, 0, 210, 34, 'F');
  }

  let textLeftX = 14;
  if (logoDataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(12, 5, 23, 23, 2, 2, 'F');
      doc.addImage(logoDataUrl, 'PNG', 13, 6, 21, 21);
      textLeftX = 39;
    } catch {
      textLeftX = 14;
    }
  } else {
    doc.setFillColor(isMinimal ? accent[0] : 255, isMinimal ? accent[1] : 255, isMinimal ? accent[2] : 255);
    doc.roundedRect(12, 6, 18, 18, 3, 3, 'F');
    doc.setTextColor(isMinimal ? 255 : accent[0], isMinimal ? 255 : accent[1], isMinimal ? 255 : accent[2]);
    doc.setFontSize(12);
    doc.setFont(fontFam, 'bold');
    const initials =
      (business?.businessName || 'HP')
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'HP';
    doc.text(initials, 21, 17, { align: 'center' });
    textLeftX = 34;
  }

  doc.setTextColor(isMinimal ? 15 : 255, isMinimal ? 23 : 255, isMinimal ? 42 : 255);
  doc.setFontSize(15);
  doc.setFont(fontFam, 'bold');
  doc.text(business?.businessName || 'BOOK GENIUS', textLeftX, 13);

  doc.setFontSize(8);
  doc.setFont(fontFam, 'normal');
  const subParts1 = [
    business?.address,
    business?.city,
    business?.country,
    business?.phone ? `Tel: ${business.phone}` : '',
  ].filter(Boolean);
  const subParts2 = [
    business?.email ? `Email: ${business.email}` : '',
    business?.website ? `Web: ${business.website}` : '',
    business?.ntn ? `Tax ID/NTN: ${business.ntn}` : '',
    business?.strn ? `VAT/STRN: ${business.strn}` : '',
  ].filter(Boolean);
  doc.text(subParts1.join('  |  ').slice(0, 88), textLeftX, 19);
  if (subParts2.length > 0) {
    doc.text(subParts2.join('  |  ').slice(0, 88), textLeftX, 24.5);
  }
  if (template?.headerNote) {
    doc.setFontSize(7.5);
    doc.text(template.headerNote.slice(0, 88), textLeftX, 30);
  }

  const voucherTitle = resolveVoucherTitle(voucher, template);
  doc.setFontSize(12.5);
  doc.setFont(fontFam, 'bold');
  doc.text(voucherTitle, 196, 13, { align: 'right' });
  doc.setFontSize(10);
  doc.text(`#${voucher.voucherNumber}`, 196, 19.5, { align: 'right' });
  doc.setFontSize(8);
  doc.text(`Status: ${(voucher.workflowStatus || voucher.status).toUpperCase()}`, 196, 25.5, { align: 'right' });

  // Customer & Meta Info
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(9.5);
  doc.setFont(fontFam, 'bold');
  doc.text(
    voucher.voucherType === 'purchase' || voucher.voucherType === 'debit_note' || voucher.voucherType === 'purchase_return'
      ? 'Supplier / Vendor:'
      : 'Bill To:',
    14,
    43
  );
  doc.text(voucher.partyName || 'Cash Sale', 14, 48);
  doc.setFont(fontFam, 'normal');
  doc.setFontSize(8.5);
  let custY = 53;
  if (voucher.customerPhone) {
    doc.text(`Phone: ${voucher.customerPhone}`, 14, custY);
    custY += 4.5;
  }
  if (voucher.customerAddress) {
    doc.text(`Address: ${voucher.customerAddress}`, 14, custY, { maxWidth: 105 });
    custY += 4.5;
  }
  if (voucher.customerNtn) {
    doc.text(`Tax ID / NTN: ${voucher.customerNtn}`, 14, custY);
    custY += 4.5;
  }

  doc.setFontSize(9);
  doc.setFont(fontFam, 'bold');
  doc.text('Date:', 135, 43);
  doc.setFont(fontFam, 'normal');
  doc.text(fdate(voucher.date, business), 196, 43, { align: 'right' });

  let metaY = 48;
  if (voucher.dueDate) {
    doc.setFont(fontFam, 'bold');
    doc.text('Due Date:', 135, metaY);
    doc.setFont(fontFam, 'normal');
    doc.text(fdate(voucher.dueDate, business), 196, metaY, { align: 'right' });
    metaY += 5;
  }
  if (voucher.poNumber) {
    doc.setFont(fontFam, 'bold');
    doc.text('PO / Ref #:', 135, metaY);
    doc.setFont(fontFam, 'normal');
    doc.text(voucher.poNumber, 196, metaY, { align: 'right' });
    metaY += 5;
  }
  if (voucher.linkedInvoiceNumber) {
    doc.setFont(fontFam, 'bold');
    doc.text('Orig. Invoice:', 135, metaY);
    doc.setFont(fontFam, 'normal');
    doc.text(voucher.linkedInvoiceNumber, 196, metaY, { align: 'right' });
    metaY += 5;
  }
  if (voucher.paymentMethod) {
    doc.setFont(fontFam, 'bold');
    doc.text('Payment Method:', 135, metaY);
    doc.setFont(fontFam, 'normal');
    doc.text(voucher.paymentMethod, 196, metaY, { align: 'right' });
    metaY += 5;
  }

  let startY = Math.max(custY, metaY) + 5;

  if (voucher.items && voucher.items.length > 0) {
    autoTable(doc, {
      startY,
      head: [['Item / Service', 'Qty', 'Unit', 'Rate', 'Disc', 'Tax', 'Amount']],
      body: voucher.items.map((it) => [
        it.name,
        String(it.quantity),
        it.unit,
        formatCurrency(it.rate, currency),
        it.discountAmount > 0 ? formatCurrency(it.discountAmount, currency) : '-',
        it.taxRate > 0 ? `${it.taxRate}% (${formatCurrency(it.taxAmount, currency)})` : '-',
        formatCurrency(it.lineTotal, currency),
      ]),
      headStyles: { fillColor: accent, textColor: 255, fontSize: 8.5, font: fontFam },
      bodyStyles: { fontSize: template?.preset === 'compact' ? 7.5 : 8, textColor: [30, 41, 59], font: fontFam },
      columnStyles: {
        1: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
    startY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  } else if (voucher.journalLines && voucher.journalLines.length > 0) {
    autoTable(doc, {
      startY,
      head: [['Account', 'Category', 'Debit', 'Credit']],
      body: voucher.journalLines.map((l) => [
        l.accountName,
        l.accountCategory,
        l.debit > 0 ? formatCurrency(l.debit, currency) : '-',
        l.credit > 0 ? formatCurrency(l.credit, currency) : '-',
      ]),
      headStyles: { fillColor: accent, textColor: 255, fontSize: 9, font: fontFam },
      bodyStyles: { fontSize: 9, font: fontFam },
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' } },
    });
    startY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  }

  if (template?.showTaxBreakdown !== false && voucher.taxBreakdown && voucher.taxBreakdown.length > 0) {
    autoTable(doc, {
      startY,
      margin: { right: 105 },
      head: [['Tax Summary', 'Rate', 'Taxable', 'Tax']],
      body: voucher.taxBreakdown.map((tb) => [
        `${tb.taxName}${tb.taxMode === 'inclusive' ? ' (Incl.)' : ''}`,
        `${tb.rate}%`,
        formatCurrency(tb.taxableAmount, currency),
        formatCurrency(tb.taxAmount, currency),
      ]),
      headStyles: { fillColor: [240, 242, 245], textColor: accent, fontSize: 7.5 },
      bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
    });
  }

  const summaryRows: Array<[string, string]> = [];
  if (voucher.subtotal !== undefined && voucher.items && voucher.items.length > 0) {
    summaryRows.push(['Subtotal', formatCurrency(voucher.subtotal || 0, currency)]);
  }
  if ((voucher.discountAmount || 0) > 0) {
    const discLabel =
      voucher.discountType === 'percent' && (voucher.discountPercent || 0) > 0
        ? `Total Discount (${voucher.discountPercent}%)`
        : 'Total Discount';
    summaryRows.push([discLabel, `- ${formatCurrency(voucher.discountAmount || 0, currency)}`]);
  }
  if ((voucher.taxAmount || 0) > 0 || (voucher.taxRatePercent || 0) > 0) {
    if (voucher.taxableAmount !== undefined) {
      summaryRows.push(['Taxable Amount', formatCurrency(voucher.taxableAmount, currency)]);
    }
    const taxLabel = voucher.taxRatePercent
      ? `Tax (${voucher.taxRatePercent}%${voucher.taxMode === 'inclusive' ? ' Incl.' : ''})`
      : 'Tax / GST / VAT';
    summaryRows.push([taxLabel, formatCurrency(voucher.taxAmount || 0, currency)]);
  }
  if ((voucher.otherCharges || 0) > 0) {
    summaryRows.push([
      voucher.otherChargeLabel || 'Additional Charges',
      formatCurrency(voucher.otherCharges || 0, currency),
    ]);
  }
  summaryRows.push(['Grand Total', formatCurrency(voucher.grandTotal, currency)]);
  summaryRows.push(['Amount Paid / Received', formatCurrency(voucher.paidAmount, currency)]);
  summaryRows.push(['Balance Due', formatCurrency(voucher.remainingAmount, currency)]);

  autoTable(doc, {
    startY,
    margin: { left: 115 },
    body: summaryRows,
    theme: 'plain',
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59], font: fontFam },
    columnStyles: { 0: { fontStyle: 'bold' }, 1: { halign: 'right', fontStyle: 'bold' } },
  });

  let afterTotalsY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

  if (template?.showAmountInWords !== false) {
    doc.setFontSize(8);
    doc.setFont(fontFam, 'bold');
    doc.text('Amount in Words: ', 14, afterTotalsY);
    doc.setFont(fontFam, 'normal');
    doc.text(numberToWords(voucher.grandTotal, currency), 43, afterTotalsY, { maxWidth: 152 });
    afterTotalsY += 6;
  }

  const relevantPayments =
    paymentsForVoucher && paymentsForVoucher.length > 0
      ? paymentsForVoucher
      : voucher.paidAmount > 0
        ? [
            {
              id: 'initial',
              userId: uid,
              voucherId: voucher.id,
              voucherNumber: voucher.voucherNumber,
              date: voucher.date,
              amount: voucher.paidAmount,
              paymentMethod: voucher.paymentMethod || 'Cash',
              paymentAccountName: voucher.paymentAccountName || 'Cash-in-Hand',
              reference: voucher.paymentReference || '',
            } as PaymentRecord,
          ]
        : [];

  if (template?.showPaymentHistory !== false && relevantPayments.length > 0) {
    autoTable(doc, {
      startY: afterTotalsY,
      head: [['Payment Date', 'Method', 'Account', 'Reference', 'Amount']],
      body: relevantPayments.map((p) => [
        fdate(p.date, business),
        `${p.paymentMethod}${p.recordType === 'refund' ? ' (Refund)' : ''}`,
        p.paymentAccountName || '-',
        p.reference || '-',
        formatCurrency(p.amount, currency),
      ]),
      headStyles: { fillColor: [240, 242, 245], textColor: accent, fontSize: 8 },
      bodyStyles: { fontSize: 8, textColor: [30, 41, 59] },
      columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } },
    });
    afterTotalsY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  }

  if (voucher.narration) {
    doc.setFontSize(8);
    doc.setFont(fontFam, 'bold');
    doc.text('Notes / Narration:', 14, afterTotalsY);
    doc.setFont(fontFam, 'normal');
    doc.text(voucher.narration, 14, afterTotalsY + 4, { maxWidth: 120 });
    afterTotalsY += 10;
  }

  // The business's terms are about its sales: a payment, receipt or transfer does not carry them.
  const terms = ['payment', 'receipt', 'contra', 'journal'].includes(voucher.voucherType)
    ? ''
    : voucher.termsAndConditions || template?.termsAndConditions || business?.defaultTerms;
  if (terms) {
    doc.setFontSize(7.5);
    doc.setFont(fontFam, 'bold');
    doc.text('Terms & Conditions:', 14, afterTotalsY);
    doc.setFont(fontFam, 'normal');
    doc.text(terms, 14, afterTotalsY + 3.5, { maxWidth: 120 });
    afterTotalsY += 11;
  }

  const bankInfo = template?.bankPaymentDetails || business?.bankDetails;
  if (bankInfo) {
    doc.setFontSize(7.5);
    doc.setFont(fontFam, 'bold');
    doc.text('Bank / Payment Details:', 14, afterTotalsY);
    doc.setFont(fontFam, 'normal');
    doc.text(bankInfo, 14, afterTotalsY + 3.5, { maxWidth: 120 });
  }

  const footerBlockY = Math.min(252, Math.max(afterTotalsY + 4, 224));
  if (qrDataUrl) {
    try {
      doc.addImage(qrDataUrl, 'PNG', 14, footerBlockY, 22, 22);
      doc.setFontSize(6.5);
      doc.setFont(fontFam, 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text('Verify Doc', 25, footerBlockY + 25, { align: 'center' });
    } catch {
      // ignore invalid qr image
    }
  }

  if (stampDataUrl) {
    try {
      doc.addImage(stampDataUrl, 'PNG', 110, footerBlockY - 1, 26, 26);
    } catch {
      // ignore invalid stamp image
    }
  }

  if (template?.showSignature !== false) {
    const sigY = footerBlockY;
    if (sigDataUrl) {
      try {
        doc.addImage(sigDataUrl, 'PNG', 148, sigY, 44, 16);
      } catch {
        // ignore invalid image
      }
    }
    doc.setDrawColor(148, 163, 184);
    doc.line(145, sigY + 18, 196, sigY + 18);
    doc.setFontSize(8);
    doc.setFont(fontFam, 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text(signatoryName || 'Authorized Signature', 170.5, sigY + 23, { align: 'center' });
  }

  const footer = template?.footerNote || business?.invoiceFooter;
  if (footer) {
    doc.setFontSize(8);
    doc.setFont(fontFam, 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(footer, 105, 285, { align: 'center' });
  }

  if (onFile) await onFile(new File([doc.output('blob')], `${voucher.voucherNumber}.pdf`, { type: 'application/pdf' }));
  else doc.save(`${voucher.voucherNumber}.pdf`);
}

export async function exportCommercialDocPDF(
  cdoc: CommercialDocument,
  business: BusinessProfile | null,
  template?: InvoiceTemplateConfig | null
): Promise<void> {
  const pseudoVoucher: Voucher = {
    id: cdoc.id,
    userId: cdoc.userId,
    voucherType: cdoc.docType === 'purchase_order' ? 'purchase' : 'sales',
    voucherNumber: cdoc.docNumber,
    date: cdoc.date,
    dueDate: cdoc.validUntil,
    poNumber: cdoc.poNumber,
    partyAccountId: cdoc.partyAccountId,
    partyName: cdoc.partyName,
    customerPhone: cdoc.customerPhone,
    customerAddress: cdoc.customerAddress,
    customerNtn: cdoc.customerNtn,
    items: cdoc.items,
    subtotal: cdoc.subtotal,
    discountAmount: cdoc.discountAmount,
    discountType: cdoc.discountType,
    discountPercent: cdoc.discountPercent,
    taxAmount: cdoc.taxAmount,
    taxMode: cdoc.taxMode,
    taxRatePercent: cdoc.taxRatePercent,
    taxableAmount: cdoc.taxableAmount,
    taxBreakdown: cdoc.taxBreakdown,
    otherCharges: cdoc.otherCharges,
    otherChargeLabel: cdoc.otherChargeLabel,
    grandTotal: cdoc.grandTotal,
    paidAmount: 0,
    remainingAmount: cdoc.grandTotal,
    status: 'unpaid',
    termsAndConditions: cdoc.termsAndConditions,
    narration: [
      cdoc.vehicleNumber ? `Vehicle: ${cdoc.vehicleNumber}` : '',
      cdoc.driverName ? `Driver: ${cdoc.driverName}` : '',
      cdoc.warehouseName ? `Warehouse: ${cdoc.warehouseName}` : '',
      cdoc.receiverName ? `Receiver: ${cdoc.receiverName}` : '',
      cdoc.narration || '',
    ]
      .filter(Boolean)
      .join(' | '),
  };

  const titles: Record<CommercialDocument['docType'], string> = {
    proforma: 'PROFORMA INVOICE',
    quotation: 'QUOTATION',
    estimate: 'ESTIMATE',
    delivery_challan: 'DELIVERY CHALLAN',
    sales_order: 'SALES ORDER',
    purchase_order: 'PURCHASE ORDER',
  };

  await exportInvoicePDF(
    pseudoVoucher,
    business,
    [],
    {
      id: template?.id || 'tmp',
      userId: cdoc.userId,
      name: titles[cdoc.docType],
      preset: template?.preset || 'classic_green',
      accentColor: template?.accentColor || '#087C46',
      fontStyle: template?.fontStyle || 'sans',
      paperSize: template?.paperSize || 'a4',
      invoiceTitle: titles[cdoc.docType],
      headerNote: template?.headerNote,
      footerNote: template?.footerNote,
      termsAndConditions: template?.termsAndConditions,
      bankPaymentDetails: template?.bankPaymentDetails,
      showLogo: template?.showLogo ?? true,
      showSignature: template?.showSignature ?? true,
      showTaxBreakdown: template?.showTaxBreakdown ?? true,
      showAmountInWords: template?.showAmountInWords ?? true,
      showPaymentHistory: false,
      isDefault: false,
    }
  );
}

export async function exportPaymentReceiptPDF(
  payment: PaymentRecord,
  invoice: Voucher | undefined,
  business: BusinessProfile | null
): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = withUrduText(new jsPDF({ unit: 'mm', format: 'a4' }));
  const currency = business?.currency || 'PKR';

  doc.setFillColor(8, 124, 70);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(business?.businessName || 'BOOK GENIUS', 14, 13);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('OFFICIAL PAYMENT RECEIPT', 196, 13, { align: 'right' });
  doc.text(`Ref #${payment.id.slice(-8).toUpperCase()}`, 196, 20, { align: 'right' });

  doc.setTextColor(30, 41, 59);
  autoTable(doc, {
    startY: 38,
    body: [
      ['Payment Date', fdate(payment.date, business)],
      ['Customer / Party', payment.partyName || invoice?.partyName || 'General'],
      ['Invoice Number', `#${payment.voucherNumber}`],
      ['Payment Method', payment.paymentMethod],
      ['Deposit / Payment Account', payment.paymentAccountName || '-'],
      ['Reference / Cheque #', payment.reference || '-'],
      ['Type', (payment.recordType || 'payment').toUpperCase()],
      ['Amount Paid', formatCurrency(payment.amount, currency)],
      ['Amount in Words', numberToWords(payment.amount, currency)],
      ['Remaining Invoice Balance', invoice ? formatCurrency(invoice.remainingAmount, currency) : '-'],
    ],
    theme: 'grid',
    bodyStyles: { fontSize: 9.5 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } },
  });

  doc.save(`PaymentReceipt_${payment.voucherNumber}_${payment.date}.pdf`);
}

export function buildWhatsAppInvoiceText(
  voucher: Voucher,
  business: BusinessProfile | null
): string {
  const currency = business?.currency || 'PKR';
  const lines: string[] = [];
  lines.push(`*${business?.businessName || 'BOOK GENIUS'}*`);
  lines.push(`*${resolveVoucherTitle(voucher)} #${voucher.voucherNumber}*`);
  lines.push(`Date: ${fdate(voucher.date, business)}${voucher.dueDate ? ` | Due: ${fdate(voucher.dueDate, business)}` : ''}`);
  lines.push(`Party: ${voucher.partyName || 'Cash Sale'}`);
  if (splitLines(voucher).length > 0) {
    lines.push('');
    lines.push('*Expenses:*');
    for (const l of splitLines(voucher)) lines.push(`• ${l.accountName}: ${formatCurrency(l.debit, currency)}`);
  }
  if (voucher.items && voucher.items.length > 0) {
    lines.push('');
    lines.push('*Items:*');
    for (const it of voucher.items) {
      lines.push(
        `• ${it.name} (${it.quantity} ${it.unit} × ${formatCurrency(it.rate, currency)}) = ${formatCurrency(it.lineTotal, currency)}`
      );
    }
  }
  lines.push('');
  if ((voucher.subtotal || 0) > 0) {
    lines.push(`Subtotal: ${formatCurrency(voucher.subtotal || 0, currency)}`);
  }
  if ((voucher.discountAmount || 0) > 0) {
    lines.push(`Discount: -${formatCurrency(voucher.discountAmount || 0, currency)}`);
  }
  if ((voucher.taxAmount || 0) > 0) {
    lines.push(`Tax: ${formatCurrency(voucher.taxAmount || 0, currency)}`);
  }
  if ((voucher.otherCharges || 0) > 0) {
    lines.push(`Other Charges: ${formatCurrency(voucher.otherCharges || 0, currency)}`);
  }
  lines.push(`*Grand Total: ${formatCurrency(voucher.grandTotal, currency)}*`);
  lines.push(`Paid (${voucher.paymentMethod || 'Cash'}): ${formatCurrency(voucher.paidAmount, currency)}`);
  lines.push(`Balance Due: ${formatCurrency(voucher.remainingAmount, currency)}`);
  if (business?.phone) {
    lines.push(`Contact: ${business.phone}`);
  }
  return lines.join('\n');
}

export function buildEmailShareUrl(
  voucher: Voucher,
  business: BusinessProfile | null,
  emailTo?: string,
  message: string = buildWhatsAppInvoiceText(voucher, business)
): string {
  const subject = encodeURIComponent(
    `${resolveVoucherTitle(voucher)} #${voucher.voucherNumber} from ${business?.businessName || 'BOOK GENIUS'}`
  );
  const body = encodeURIComponent(message.replace(/\*/g, ''));
  return `mailto:${emailTo || ''}?subject=${subject}&body=${body}`;
}

export async function exportReportPDF(params: {
  title: string;
  /** The dates the report covers, e.g. "05-12-2026 To 10-12-2026". */
  subtitle: string;
  columns: string[];
  rows: (string | number)[][];
  business: BusinessProfile | null;
  summaryLines?: Array<[string, string]>;
  /** Totals line under the table, one text per column. */
  footer?: string[];
}): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const { title, subtitle, columns, rows, business, summaryLines, footer } = params;
  const doc = withUrduText(new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait' }));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(0, 62, 110);
  doc.text((business?.businessName || 'BOOK GENIUS').toUpperCase(), 14, 12);
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(title.toUpperCase(), 14, 18);
  doc.setFontSize(10);
  doc.text(subtitle, 14, 24);

  autoTable(doc, {
    startY: 28,
    head: [columns],
    body: rows.map((r) => r.map((c) => String(c))),
    ...(footer ? { foot: [footer.map((c, i) => (i === 0 && !c ? 'Total' : c))], showFoot: 'lastPage' as const } : {}),
    headStyles: { fillColor: [100, 100, 100], textColor: 255, fontSize: columns.length > 9 ? 7 : 8.5, valign: 'bottom' },
    footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontSize: columns.length > 9 ? 7 : 8 },
    bodyStyles: { fontSize: columns.length > 9 ? 7 : 8, textColor: [30, 41, 59] },
    styles: { cellPadding: columns.length > 9 ? 1.2 : 1.8, overflow: 'linebreak' },
    margin: { left: 8, right: 8 },
  });

  if (summaryLines && summaryLines.length > 0) {
    const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
    autoTable(doc, {
      startY: finalY,
      body: summaryLines,
      theme: 'grid',
      bodyStyles: { fontSize: 9, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right' } },
    });
  }

  const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  doc.save(`book-genius_${safeName}.pdf`);
}

/** The name, report title and dates above the table, and the totals line below it. */
function sheetLines(params: { columns: string[]; rows: (string | number)[][]; heading?: string[]; footer?: string[] }) {
  const { columns, rows, heading, footer } = params;
  return [
    ...(heading?.length ? [...heading.map((h) => [h]), []] : []),
    columns,
    ...rows,
    ...(footer ? [footer.map((c, i) => (i === 0 && !c ? 'Total' : c))] : []),
  ];
}

export async function exportReportExcel(params: {
  filename: string;
  sheetName: string;
  columns: string[];
  rows: (string | number)[][];
  heading?: string[];
  footer?: string[];
}): Promise<void> {
  const XLSX = await loadExcel();
  const { filename, sheetName } = params;
  const ws = XLSX.utils.aoa_to_sheet(sheetLines(params));
  const wb = XLSX.utils.book_new();
  // Excel refuses these characters in a sheet name, and names over 31 letters.
  XLSX.utils.book_append_sheet(wb, ws, sheetName.replace(/[:\\/?*[\]]/g, '-').slice(0, 31));
  XLSX.writeFile(wb, `${filename}.xlsx`);
}

export function exportReportCSV(params: {
  filename: string;
  columns: string[];
  rows: (string | number)[][];
  heading?: string[];
  footer?: string[];
}): void {
  const { filename } = params;
  const escapeCell = (val: string | number): string => {
    const s = String(val ?? '');
    if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csvLines = sheetLines(params).map((row) => row.map(escapeCell).join(','));
  const blob = new Blob([`\uFEFF${csvLines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

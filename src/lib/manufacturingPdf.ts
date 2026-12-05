import type { BusinessProfile, Voucher } from '../types/accounting';
import { formatNumber } from './accountingEngine';
import { exportReportPDF } from './exportUtils';

export function exportManufacturingPDF(v: Voucher, business: BusinessProfile | null, dateText: string) {
  exportReportPDF({
    title: `Manufacturing Journal #${v.voucherNumber}`,
    subtitle: `Date: ${dateText} · Currency: ${business?.currency || 'PKR'}`,
    columns: ['', 'Item', 'Location', 'Quantity', 'Rate', 'Amount'],
    rows: (v.items || []).map((it) => [
      it.role === 'produced' ? 'Produced' : 'Consumed',
      it.name,
      it.location || '-',
      `${it.quantity} ${it.unit || ''}`,
      formatNumber(it.rate),
      formatNumber(it.lineTotal),
    ]),
    summaryLines: [
      ['Cost Of Components', formatNumber(v.subtotal || 0)],
      ['Manufacturing Expenses', formatNumber(v.otherCharges || 0)],
      ['Total Cost', formatNumber(v.grandTotal)],
    ],
    business,
  });
}

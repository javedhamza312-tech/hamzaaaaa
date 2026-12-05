import { useBook, useFormatDate } from '../context/BookContext';
import type { Voucher } from '../types/accounting';
import { buildWhatsAppInvoiceText } from './exportUtils';
import { fillTemplate, templateText, voucherTemplateKey, voucherValues } from './messageTemplates';

/** The message of a voucher: the business's template, or the detailed text for types without one. */
export function useVoucherMessage() {
  const { business, accountsWithBalances, messageSettings } = useBook();
  const formatDate = useFormatDate();
  return (voucher: Voucher): string => {
    const key = voucherTemplateKey(voucher.voucherType);
    if (!key) return buildWhatsAppInvoiceText(voucher, business);
    const party = accountsWithBalances.find((a) => a.id === voucher.partyAccountId);
    return fillTemplate(templateText(messageSettings, key), voucherValues(voucher, business, party, formatDate));
  };
}

/** Turns spreadsheet rows into validated products / customers / suppliers. Pure and testable. */
export type ImportKind = 'products' | 'customers' | 'suppliers';

export const IMPORT_COLUMNS: Record<ImportKind, string[]> = {
  products: ['Name', 'SKU', 'Barcode', 'Category', 'Unit', 'Purchase Rate', 'Sale Rate', 'Opening Stock', 'Minimum Stock'],
  customers: ['Name', 'Phone', 'Email', 'Address', 'City', 'NTN', 'Opening Balance', 'Credit Limit'],
  suppliers: ['Name', 'Phone', 'Email', 'Address', 'City', 'NTN', 'Opening Balance'],
};

const NUMBER_COLUMNS = new Set(['Purchase Rate', 'Sale Rate', 'Opening Stock', 'Minimum Stock', 'Opening Balance', 'Credit Limit']);
export const MAX_IMPORT_ROWS = 500;

export interface ImportRow {
  /** Row number as the user sees it in the spreadsheet. */
  line: number;
  text: Record<string, string>;
  numbers: Record<string, number>;
  error: string;
}

const norm = (value: unknown) => String(value ?? '').trim();
const key = (value: string) => value.toLowerCase().replace(/[^a-z]/g, '');

/**
 * @param table first row = headers (any order, case-insensitive), following rows = data
 * @param existing lower-cased names (and for products, SKUs/barcodes) already in the business
 */
export function parseImportTable(
  kind: ImportKind,
  table: unknown[][],
  existing: { names: Set<string>; codes?: Set<string> }
): ImportRow[] {
  if (table.length < 2) throw new Error('The file has no data rows.');
  const headers = table[0].map((h) => key(norm(h)));
  const columns = IMPORT_COLUMNS[kind];
  if (!headers.includes('name')) throw new Error('The first row must contain a "Name" column. Download the template to see the format.');

  const data = table.slice(1).map((cells, i) => ({ cells, line: i + 2 })).filter((r) => r.cells.some((c) => norm(c) !== ''));
  if (data.length === 0) throw new Error('The file has no data rows.');
  if (data.length > MAX_IMPORT_ROWS) throw new Error(`Import up to ${MAX_IMPORT_ROWS} rows at a time.`);

  const seenNames = new Set<string>();
  const seenCodes = new Set<string>();

  return data.map(({ cells, line }) => {
    const row: ImportRow = { line, text: {}, numbers: {}, error: '' };
    const problems: string[] = [];
    for (const column of columns) {
      const index = headers.indexOf(key(column));
      const raw = index >= 0 ? norm(cells[index]) : '';
      if (NUMBER_COLUMNS.has(column)) {
        const value = raw === '' ? 0 : Number(raw.replace(/,/g, ''));
        if (!Number.isFinite(value) || value < 0) problems.push(`${column} must be a number (0 or more)`);
        else row.numbers[column] = Math.round(value * 100) / 100;
      } else {
        row.text[column] = raw;
      }
    }

    const name = (row.text.Name || '').toLowerCase();
    if (!name) problems.push('Name is required');
    else if (existing.names.has(name)) problems.push('already exists');
    else if (seenNames.has(name)) problems.push('repeated in this file');
    seenNames.add(name);

    for (const column of ['SKU', 'Barcode']) {
      const code = (row.text[column] || '').toLowerCase();
      if (!code) continue;
      if (existing.codes?.has(code) || seenCodes.has(code)) problems.push(`${column} is already used`);
      seenCodes.add(code);
    }

    row.error = problems.join('; ');
    return row;
  });
}

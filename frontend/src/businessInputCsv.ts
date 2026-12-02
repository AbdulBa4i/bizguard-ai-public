import { businessInputGroups } from './businessInputFields';
import type { BusinessInput } from './types/bizguard';

const fields = businessInputGroups.flatMap(group => group.fields);
const headers: ReadonlySet<string> = new Set(fields.map(field => field.name));
export const BUSINESS_INPUT_CSV_MAX_BYTES = 64 * 1024;
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

type CsvRow = { line: number; cells: string[] };

function readRows(source: string): CsvRow[] {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let value = '';
  let quoted = false;
  let closedQuote = false;
  let line = 1;
  let rowStart = 1;
  const location = () => `Row ${line}, column ${cells.length + 1}`;

  for (let i = 0; i <= text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (character === undefined) throw new Error(`${location()}: a quoted cell was not closed.`);
      if (character === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (character === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        value += character;
        if (character === '\n') line++;
      }
    } else if (character === ',' || character === '\n' || character === undefined) {
      cells.push(value);
      value = '';
      closedQuote = false;
      if (character !== ',') {
        rows.push({ line: rowStart, cells });
        cells = [];
        rowStart = ++line;
      }
    } else if (closedQuote) {
      throw new Error(`${location()}: expected a comma or end of row after the closing quote.`);
    } else if (character === '"') {
      if (value) throw new Error(`${location()}: unexpected quote in an unquoted cell.`);
      quoted = true;
    } else {
      value += character;
    }
  }
  return rows;
}

export function parseBusinessInputCsv(text: string): BusinessInput {
  if (!text.trim()) throw new Error('The CSV file is empty.');
  const [header, row, extra] = readRows(text);
  const locations = new Map<string, number>();
  for (const [column, cell] of header.cells.entries()) {
    const name = cell.trim();
    const location = `Row 1, column ${column + 1}`;
    if (!headers.has(name)) {
      throw new Error(`${location}: unsupported column. Use the Business Input template. UCI research CSVs use a different schema.`);
    }
    if (locations.has(name)) throw new Error(`${location}: duplicate column "${name}".`);
    locations.set(name, column);
  }
  const missing = fields.filter(field => !locations.has(field.name)).map(field => field.name);
  if (missing.length) throw new Error(`Row 1: missing required columns: ${missing.join(', ')}.`);
  if (!row) throw new Error('Row 2: add one business record below the header.');
  if (extra) throw new Error(`Row ${extra.line}: import one business record at a time.`);
  if (row.cells.length !== header.cells.length) {
    const column = Math.min(row.cells.length, header.cells.length) + 1;
    throw new Error(`Row ${row.line}, column ${column}: expected ${header.cells.length} cells, found ${row.cells.length}.`);
  }

  const entries = fields.map(({ name, min, max, step }) => {
    const column = locations.get(name)!;
    const raw = row.cells[column];
    const cell = raw.trim();
    const location = `Row ${row.line}, column ${column + 1} (${name})`;
    if (!cell) throw new Error(`${location}: enter a value.`);
    if (min === undefined || max === undefined) {
      if (/[\u0000-\u001F\u007F]/.test(raw)) {
        throw new Error(`${location}: enter single-line text without control characters.`);
      }
      if (cell.length > 128) throw new Error(`${location}: use 128 characters or fewer.`);
      return [name, cell];
    }

    const number = Number(cell);
    if (!numberPattern.test(cell) || !Number.isFinite(number)) {
      throw new Error(`${location}: enter a finite number without currency symbols or grouping separators.`);
    }
    if (number < min || number > max) {
      throw new Error(`${location}: enter a value from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`);
    }
    if (step === 1 && !Number.isInteger(number)) throw new Error(`${location}: enter a whole number.`);
    if (number === 0 && /[1-9]/.test(cell.split(/[eE]/, 1)[0])) {
      throw new Error(`${location}: this number is too small to represent without becoming zero.`);
    }
    return [name, number];
  });
  return Object.fromEntries(entries) as BusinessInput;
}

export function validateCsvFile(file: File) {
  if (!/\.csv$/i.test(file.name)) throw new Error('Choose a .csv file.');
  if (file.size > BUSINESS_INPUT_CSV_MAX_BYTES) throw new Error('Choose a CSV file of 64 KiB or less.');
  if (file.size === 0) throw new Error('The CSV file is empty.');
}

export async function readBusinessInputCsv(file: File): Promise<BusinessInput> {
  validateCsvFile(file);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error('The file could not be read as UTF-8 CSV. Save it as UTF-8 and try again.');
  }
  return parseBusinessInputCsv(text);
}

export function businessInputCsvTemplate(example: BusinessInput): string {
  const values = fields.map(({ name }) => {
    const value = example[name];
    return typeof value === 'string' ? `"${value.replace(/"/g, '""')}"` : String(value);
  });
  return `${fields.map(field => field.name).join(',')}\r\n${values.join(',')}\r\n`;
}

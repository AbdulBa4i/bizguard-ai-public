const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');

let server, parseBusinessInputCsv, readBusinessInputCsv, businessInputCsvTemplate, BUSINESS_INPUT_CSV_MAX_BYTES;
const fields = 'company_name,industry,revenue,operating_expenses,net_profit,operating_cash_flow,total_assets,total_liabilities,total_debt,working_capital,inventory,employee_count,sales_growth_yoy,business_age,ar_turnover';
const row = '"Example, ""Retail""",Retail,4200000.123456,3100000,-350000.125,-180000.12345,6000000,5100000,3900000,-120000.01,0,48,-4.5,6,8.5';
const csv = `${fields}\r\n${row}\r\n`;

before(async () => {
  const {createServer} = await import('vite');
  server = await createServer({server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
  ({parseBusinessInputCsv, readBusinessInputCsv, businessInputCsvTemplate, BUSINESS_INPUT_CSV_MAX_BYTES} =
    await server.ssrLoadModule('/src/businessInputCsv.ts'));
});
after(async () => { if (server) await server.close(); });

test('reads a quoted UTF-8 business record, signed decimals and zero', () => {
  const values = parseBusinessInputCsv('\uFEFF' + csv);
  assert.deepEqual(values, {
    company_name: 'Example, "Retail"', industry: 'Retail', revenue: 4200000.123456,
    operating_expenses: 3100000, net_profit: -350000.125, operating_cash_flow: -180000.12345,
    total_assets: 6000000, total_liabilities: 5100000, total_debt: 3900000, working_capital: -120000.01,
    inventory: 0, employee_count: 48, sales_growth_yoy: -4.5, business_age: 6, ar_turnover: 8.5,
  });
  assert.equal(businessInputCsvTemplate(values), csv.replace(',Retail,', ',"Retail",'));
  assert.deepEqual(parseBusinessInputCsv(businessInputCsvTemplate(values)), values);
  const moved = fields.split(',').slice(1).concat('company_name').join(',');
  const reordered = row.replace(/^"Example, ""Retail""",/, '') + ',"Example, ""Retail"""';
  assert.deepEqual(parseBusinessInputCsv(`${moved}\n${reordered}`), values);
});

test('identifies missing, duplicate and unsupported headers before applying values', () => {
  assert.throws(() => parseBusinessInputCsv(csv.replace(',ar_turnover', '')), /Row 1: missing required columns: ar_turnover/);
  assert.throws(() => parseBusinessInputCsv(csv.replace('ar_turnover', 'inventory')), /Row 1, column 15: duplicate column "inventory"/);
  assert.throws(() => parseBusinessInputCsv(csv.replace('ar_turnover', 'ROA')), /Row 1, column 15: unsupported column/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(fields, fields + ',altman_z_score')), /Row 1, column 16: unsupported column/);
  assert.throws(() => parseBusinessInputCsv('Bankrupt?,ROA\n0,1\n'), /Row 1, column 1: unsupported column.*UCI/);
});

test('rejects empty cells, formula-like numbers, invalid ranges and fractional headcounts', () => {
  for (const invalid of ['', '1_000', 'NaN', '0x10', '1e9999', '=10+5', '"$1,000"']) {
    const changed = csv.replace('4200000.123456', invalid);
    assert.throws(() => parseBusinessInputCsv(changed), /Row 2, column 3 \(revenue\)/);
  }
  assert.throws(() => parseBusinessInputCsv(csv.replace(',Retail,', ', ,')), /Row 2, column 2 \(industry\): enter a value/);
  assert.throws(() => parseBusinessInputCsv(csv.replace('4200000.123456', '-1')), /Row 2, column 3 \(revenue\): enter a value from/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(',48,', ',48.5,')), /Row 2, column 12 \(employee_count\): enter a whole number/);
  assert.throws(() => parseBusinessInputCsv(csv.replace('4200000.123456', '1e-999')), /too small to represent/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(',Retail,', ',"Retail\nGroup",')), /Row 2, column 2 \(industry\): enter single-line text/);
});

test('rejects malformed quotes, ragged rows, missing records and multiple records', () => {
  assert.throws(() => parseBusinessInputCsv('\r\n '), /CSV file is empty/);
  assert.throws(() => parseBusinessInputCsv(fields), /Row 2: add one business record/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(',Retail,', ',Ret"ail,')), /Row 2, column 2: unexpected quote/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(',Retail,', ',"Retail"x,')), /Row 2, column 2: expected a comma/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(',Retail,', ',"Retail,')), /Row 2, column 2: a quoted cell was not closed/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(',8.5', '')), /Row 2, column 15: expected 15 cells, found 14/);
  assert.throws(() => parseBusinessInputCsv(csv.replace(',8.5', ',8.5,9')), /Row 2, column 16: expected 15 cells, found 16/);
  assert.throws(() => parseBusinessInputCsv(csv + row), /Row 3: import one business record at a time/);
});

test('accepts .csv only, rejects oversized, empty and invalid UTF-8 files', async () => {
  const file = (payload, name) => new File([payload], name);
  assert.deepEqual(await readBusinessInputCsv(file(csv, 'example.CSV')), parseBusinessInputCsv(csv));
  await assert.rejects(readBusinessInputCsv(file(csv, 'example.csv.xlsx')), /Choose a .csv file/);
  await assert.rejects(readBusinessInputCsv(file('x'.repeat(BUSINESS_INPUT_CSV_MAX_BYTES + 1), 'large.csv')), /64 KiB/);
  await assert.rejects(readBusinessInputCsv(file('', 'empty.csv')), /CSV file is empty/);
  await assert.rejects(readBusinessInputCsv(file(Uint8Array.of(255, 255), 'binary.csv')), /UTF-8 CSV/);
});

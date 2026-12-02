import type { BusinessInput } from './types/bizguard';

type InputField = {
  name: keyof BusinessInput;
  label: string;
  help?: string;
  min?: number;
  max?: number;
  step?: number;
};

const moneyLimit = 1e12;
export const businessInputGroups: { title: string; fields: InputField[] }[] = [
  {
    title: 'Company details',
    fields: [
      { name: 'company_name', label: 'Company / Entity Name' },
      { name: 'industry', label: 'Industry Sector' },
    ],
  },
  {
    title: 'Income and cash flow',
    fields: [
      { name: 'revenue', label: 'Gross Annual Revenue ($)', min: 0, max: moneyLimit },
      { name: 'operating_expenses', label: 'Operating Expenses ($)', min: 0, max: moneyLimit },
      { name: 'net_profit', label: 'Net Profit / Loss ($)', help: 'Enter losses as negative amounts.', min: -moneyLimit, max: moneyLimit },
      { name: 'operating_cash_flow', label: 'Operating Cash Flow ($)', help: 'Cash from core operations. Use a negative amount for net outflow.', min: -moneyLimit, max: moneyLimit },
    ],
  },
  {
    title: 'Balance sheet',
    fields: [
      { name: 'total_assets', label: 'Total Assets ($)', min: 0.01, max: moneyLimit },
      { name: 'total_liabilities', label: 'Total Liabilities ($)', min: 0, max: moneyLimit },
      { name: 'total_debt', label: 'Total Debt ($)', help: 'Include interest-bearing loans, credit lines and bonds.', min: 0, max: moneyLimit },
      { name: 'working_capital', label: 'Net Working Capital ($)', help: 'Current assets minus current liabilities.', min: -moneyLimit, max: moneyLimit },
      { name: 'inventory', label: 'Inventory Valuation ($)', min: 0, max: moneyLimit },
    ],
  },
  {
    title: 'Operations and growth',
    fields: [
      { name: 'employee_count', label: 'Total Employees (Headcount)', help: 'Full-time equivalent staff. Enter a whole number.', min: 1, max: 10_000_000, step: 1 },
      { name: 'sales_growth_yoy', label: 'YoY Revenue Growth Rate (%)', help: 'Annual revenue change as a percentage.', min: -100, max: 1000 },
      { name: 'business_age', label: 'Business Operating Age (Years)', min: 0.1, max: 200 },
      { name: 'ar_turnover', label: 'Accounts Receivable Turnover', help: 'How many times per year receivables convert to cash.', min: 0.1, max: 1000 },
    ],
  },
];

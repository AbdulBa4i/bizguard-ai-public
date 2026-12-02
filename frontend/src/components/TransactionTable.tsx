import type { TransactionCsv } from '../services/api';

export const TRANSACTIONS_PER_PAGE = 25;

export function TransactionTable({ data, title, offset, total, onPage }: {
  data: TransactionCsv; title: string; offset: number; total: number; onPage: (offset: number) => void;
}) {
  const end = offset + data.rows.length;
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      <p aria-live="polite">{total.toLocaleString('en-US')} records · Showing {offset + 1}–{end}</p>
      <div className="table-scroll" tabIndex={0} aria-label="Transaction records" role="region">
        <table className="data-table" aria-label="Transaction CSV records">
          <thead><tr>{data.columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>
            {data.rows.map((row, index) => (
              <tr key={offset + index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > TRANSACTIONS_PER_PAGE && (
        <div className="business-input-import-actions">
          <button type="button" className="btn-secondary" disabled={offset === 0}
            onClick={() => onPage(offset - TRANSACTIONS_PER_PAGE)}>Previous rows</button>
          <button type="button" className="btn-secondary" disabled={end === total}
            onClick={() => onPage(end)}>Next rows</button>
        </div>
      )}
    </section>
  );
}

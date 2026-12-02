import { useEffect, useState } from 'react';
import { deleteTransactionDataset, getTransactionDataset, listTransactionDatasets,
  type TransactionDataset } from '../services/api';
import { TransactionTable, TRANSACTIONS_PER_PAGE } from './TransactionTable';

const DATASETS_PER_PAGE = 10;

export function TransactionDatasetHistory({ importedId }: { importedId: string | null }) {
  const [page, setPage] = useState(0);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof listTransactionDatasets>> | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [selected, setSelected] = useState(importedId ? {id: importedId, offset: 0} : null);
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof getTransactionDataset>> | null>(null);
  const [detailError, setDetailError] = useState('');
  const [revision, setRevision] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState('');
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    let current = true;
    setHistory(null);
    setHistoryError('');
    listTransactionDatasets(page * DATASETS_PER_PAGE, DATASETS_PER_PAGE)
      .then(result => { if (current) setHistory(result); })
      .catch(error => { if (current) setHistoryError(error.message); });
    return () => { current = false; };
  }, [page, revision]);

  useEffect(() => {
    if (!selected) return;
    let current = true;
    setDetail(null);
    setDetailError('');
    getTransactionDataset(selected.id, selected.offset, TRANSACTIONS_PER_PAGE)
      .then(result => { if (current) setDetail(result); })
      .catch(error => { if (current) setDetailError(error.message); });
    return () => { current = false; };
  }, [selected, revision]);

  function view(id: string, offset = 0) {
    setDetail(null);
    setDetailError('');
    setSelected({id, offset});
  }

  async function remove(dataset: TransactionDataset) {
    if (!window.confirm(`Delete “${dataset.name}” and its ${dataset.record_count} transaction records?`)) return;
    setDeleting(true);
    setMessage('');
    setDeleteError('');
    try {
      await deleteTransactionDataset(dataset.id);
      if (selected?.id === dataset.id) {
        setSelected(null);
        setDetail(null);
      }
      if (page > 0 && history?.items.length === 1) setPage(page - 1);
      setRevision(value => value + 1);
      setMessage('Dataset deleted.');
    } catch (error) {
      setDeleteError((error as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section aria-labelledby="transaction-dataset-history">
      <h2 id="transaction-dataset-history">Dataset history</h2>
      {message && <p role="status">{message}</p>}
      {deleteError && <p className="business-input-feedback" role="alert">{deleteError}</p>}
      {historyError && (
        <p role="alert" className="business-input-feedback">{historyError}{' '}
          <button type="button" className="btn-secondary" onClick={() => setRevision(value => value + 1)}>Retry history</button>
        </p>
      )}
      {!history && !historyError && <p role="status">Loading dataset history…</p>}
      {history?.total === 0 && <p>There are no saved transaction datasets.</p>}
      {history && history.total > 0 && (
        <>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Saved datasets">
            <table className="data-table" aria-label="Dataset history">
              <thead><tr>
                <th scope="col">Dataset</th><th scope="col">Business</th><th scope="col">Imported</th>
                <th scope="col">Records</th><th scope="col">Status</th><th scope="col">Actions</th>
              </tr></thead>
              <tbody>{history.items.map(dataset => (
                <tr key={dataset.id}>
                  <th scope="row">{dataset.name}</th><td>{dataset.business_name ?? 'Account'}</td>
                  <td><time dateTime={dataset.imported_at}>{new Date(dataset.imported_at).toLocaleString()}</time></td>
                  <td>{dataset.record_count.toLocaleString('en-US')}</td><td>Ready</td>
                  <td className="business-input-import-actions">
                    <button type="button" className="btn-secondary" disabled={deleting}
                      onClick={() => view(dataset.id)}
                      aria-label={`View ${dataset.name}`}>View</button>
                    <button type="button" className="btn-secondary" disabled={deleting}
                      onClick={() => void remove(dataset)} aria-label={`Delete ${dataset.name}`}>Delete</button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {history.total > DATASETS_PER_PAGE && (
            <div className="business-input-import-actions">
              <button type="button" className="btn-secondary" disabled={deleting || page === 0}
                onClick={() => setPage(page - 1)}>Previous datasets</button>
              <button type="button" className="btn-secondary" disabled={deleting || (page + 1) * DATASETS_PER_PAGE >= history.total}
                onClick={() => setPage(page + 1)}>Next datasets</button>
            </div>
          )}
        </>
      )}
      {selected && !detail && !detailError && <p role="status">Loading transaction records…</p>}
      {selected && detailError && (
        <p role="alert" className="business-input-feedback">{detailError}{' '}
          <button type="button" className="btn-secondary"
            onClick={() => view(selected.id, selected.offset)}>Retry dataset</button>
        </p>
      )}
      {selected && detail && (
        <>
          <p>Viewing {detail.dataset.name}</p>
          <TransactionTable data={detail} title="Imported transactions" offset={selected.offset}
            total={detail.dataset.record_count} onPage={offset => view(selected.id, offset)} />
        </>
      )}
    </section>
  );
}

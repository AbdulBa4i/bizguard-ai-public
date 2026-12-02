import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { businessInputCsvTemplate, readBusinessInputCsv, validateCsvFile } from '../businessInputCsv';
import { businessInputGroups } from '../businessInputFields';
import { PRESET_PROFILES, previewTransactionCsv, saveTransactionDataset, type TransactionCsv } from '../services/api';
import { listInsightBusinesses } from '../services/insights';
import type { BusinessInput } from '../types/bizguard';
import type { InsightBusiness } from '../types/insights';
import { TransactionTable, TRANSACTIONS_PER_PAGE } from './TransactionTable';
import { TransactionDatasetHistory } from './TransactionDatasetHistory';

const templateDownload = `data:text/csv;charset=utf-8,${encodeURIComponent(businessInputCsvTemplate(PRESET_PROFILES[0].data))}`;
const transactionTemplate = 'transaction_id,date,product,category,quantity,unit_price,revenue,region\r\n1001,2026-01-01,Laptop,Electronics,2,50000,100000,South\r\n';
const transactionDownload = `data:text/csv;charset=utf-8,${encodeURIComponent(transactionTemplate)}`;

export function BusinessInputCsvImport({ onApply, disabled }: {
  onApply: (data: BusinessInput) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'assessment' | 'transactions'>('assessment');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<BusinessInput | null>(null);
  const [transactionPreview, setTransactionPreview] = useState<TransactionCsv | null>(null);
  const [previewOffset, setPreviewOffset] = useState(0);
  const [importedId, setImportedId] = useState<string | null>(null);
  const [datasetName, setDatasetName] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [businesses, setBusinesses] = useState<InsightBusiness[]>([]);
  const [businessError, setBusinessError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const readSequence = useRef(0);

  useEffect(() => {
    if (open) upload.current?.focus();
    else if (announcement) trigger.current?.focus();
  }, [open, announcement]);

  useEffect(() => {
    if (!open || kind !== 'transactions') return;
    let current = true;
    setBusinessError('');
    listInsightBusinesses()
      .then(rows => { if (current) setBusinesses(rows); })
      .catch(() => {
        if (current) {
          setBusinesses([]);
          setBusinessId('');
          setBusinessError('Business list unavailable. You can still save to your account.');
        }
      });
    return () => { current = false; };
  }, [open, kind]);

  function clearSelection() {
    readSequence.current++;
    setFile(null);
    setPreview(null);
    setTransactionPreview(null);
    setPreviewOffset(0);
    setBusinessId('');
    setError('');
    setReading(false);
  }

  function close() {
    clearSelection();
    setOpen(false);
    trigger.current?.focus();
  }

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    if (!selected) return;
    clearSelection();
    setFile(selected);
    setDatasetName(selected.name.replace(/\.csv$/i, '').slice(0, 128));
    if (kind === 'assessment') void readFile(selected);
  }

  async function readFile(selected: File) {
    const sequence = ++readSequence.current;
    setError('');
    setReading(true);
    try {
      if (kind === 'transactions') {
        validateCsvFile(selected);
        const data = await previewTransactionCsv(selected);
        if (sequence === readSequence.current) setTransactionPreview(data);
      } else {
        const values = await readBusinessInputCsv(selected);
        if (sequence === readSequence.current) setPreview(values);
      }
    } catch (err) {
      if (sequence === readSequence.current) setError((err as Error).message);
    } finally {
      if (sequence === readSequence.current) setReading(false);
    }
  }

  async function confirmDataset() {
    if (!file || saving) return;
    setSaving(true);
    setError('');
    try {
      const dataset = await saveTransactionDataset(file, datasetName.trim(), businessId);
      setImportedId(dataset.id);
      close();
      setAnnouncement('Transaction dataset saved.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="business-input-import" aria-label="CSV import">
      <div className="business-input-import-actions">
        <button
          ref={trigger}
          type="button"
          className="btn-secondary"
          aria-expanded={open}
          aria-controls="business-input-import-panel"
          disabled={disabled || saving}
          onClick={() => {
            if (open) close();
            else {
              setAnnouncement('');
              setOpen(true);
            }
          }}
        >
          Import CSV
        </button>
        <a className="btn-secondary" href={templateDownload} download="bizguard-business-input-template.csv">
          Download Sample CSV Template
        </a>
      </div>
      <p role="status">{announcement}</p>
      <div id="business-input-import-panel" hidden={!open}>
        {open && (
          <>
            <p id="business-input-import-guide">
              Use a UTF-8 CSV up to 64 KiB. Choose Business assessment for one record in USD or Transactions for a file with sales rows.
              UCI research CSVs use a different format.
            </p>
            <label htmlFor="business-input-import-kind">CSV type</label>
            <select id="business-input-import-kind" value={kind} disabled={disabled || saving} onChange={event => {
              clearSelection();
              if (upload.current) upload.current.value = '';
              setKind(event.currentTarget.value as typeof kind);
            }}>
              <option value="assessment">Business assessment</option>
              <option value="transactions">Transactions</option>
            </select>
            {kind === 'transactions' && (
              <p><a href={transactionDownload} download="bizguard-transaction-template.csv">Download transaction CSV template</a></p>
            )}
            <label htmlFor="business-input-import-file">Upload CSV</label>
            <input
              ref={upload}
              id="business-input-import-file"
              type="file"
              accept=".csv,text/csv"
              disabled={disabled || saving}
              aria-describedby="business-input-import-guide"
              onChange={selectFile}
            />
            {file && <p role="status">Selected file <strong>{file.name}</strong> · {file.size.toLocaleString('en-US')} bytes</p>}
            {reading && <p role="status">{kind === 'transactions' ? 'Uploading and validating CSV…' : 'Reading CSV…'}</p>}
            {saving && <p role="status">Saving transaction dataset…</p>}
            {error && <p className="business-input-feedback" role="alert">{error}</p>}
            {preview && (
              <section aria-labelledby="business-input-import-preview">
                <h2 id="business-input-import-preview">Preview imported values</h2>
                <p role="status">CSV validated. Confirm import to replace the values in the form.</p>
                <dl className="business-input-import-values">
                  {businessInputGroups.flatMap(group => group.fields).map(({ name, label }) => (
                    <div key={name}>
                      <dt>{label}</dt>
                      <dd>{String(preview[name])}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            {transactionPreview && (
              <>
                <label htmlFor="transaction-dataset-name">Dataset name</label>
                <input id="transaction-dataset-name" value={datasetName} maxLength={128} disabled={saving}
                  onChange={event => setDatasetName(event.currentTarget.value)} />
                <label htmlFor="transaction-dataset-business">Business</label>
                <select id="transaction-dataset-business" value={businessId} disabled={saving}
                  onChange={event => setBusinessId(event.currentTarget.value)}>
                  <option value="">Account only</option>
                  {businesses.map(business => <option key={business.id} value={business.id}>{business.name}</option>)}
                </select>
                {businessError && <p role="status">{businessError}</p>}
                <TransactionTable title="Preview transaction records" offset={previewOffset} onPage={setPreviewOffset}
                  total={transactionPreview.rows.length}
                  data={{columns: transactionPreview.columns,
                    rows: transactionPreview.rows.slice(previewOffset, previewOffset + TRANSACTIONS_PER_PAGE)}} />
              </>
            )}
            <div className="business-input-import-actions">
              {kind === 'transactions' && !transactionPreview && (
                <button type="button" className="btn-secondary" disabled={disabled || reading || !file}
                  onClick={() => file && void readFile(file)}>Preview transactions</button>
              )}
              {transactionPreview && (
                <button type="button" className="btn-secondary" disabled={disabled || saving || !datasetName.trim()}
                  onClick={() => void confirmDataset()}>Confirm import</button>
              )}
              {preview && (
                <button type="button" className="btn-secondary" disabled={disabled} onClick={() => {
                  onApply(preview);
                  close();
                  setAnnouncement('CSV imported. Review or edit the form before running the analysis.');
                }}>
                  Confirm import
                </button>
              )}
              <button type="button" className="btn-secondary" disabled={saving} onClick={close}>Cancel import</button>
            </div>
          </>
        )}
      </div>
      <div hidden={!!transactionPreview}>
        <TransactionDatasetHistory key={importedId} importedId={importedId} />
      </div>
    </section>
  );
}

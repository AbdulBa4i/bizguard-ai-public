import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import type { ActivePage, BusinessInput as BusinessInputType } from '../types/bizguard';
import { PRESET_PROFILES } from '../services/api';
import { businessInputGroups as groups } from '../businessInputFields';
import { BusinessInputCsvImport } from '../components/BusinessInputCsvImport';
import './business-input.css';

interface BusinessInputProps {
  initialData?: BusinessInputType;
  setActivePage: (page: ActivePage) => void;
  onSubmitAnalysis: (data: BusinessInputType) => Promise<void>;
}

type Field = keyof BusinessInputType;
type FieldErrors = Partial<Record<Field, string>>;
function fieldError(input: HTMLInputElement) {
  const { validity } = input;
  if (input.type === 'text') {
    const length = input.value.trim().length;
    if (!length) return 'Enter a value.';
    if (length > 128) return 'Use 128 characters or fewer.';
    return '';
  }
  if (validity.badInput) return 'Enter a valid number.';
  if (validity.valueMissing) return 'Enter a value.';
  if (!Number.isFinite(input.valueAsNumber)) return 'Enter a finite number.';
  if (validity.rangeUnderflow || validity.rangeOverflow) {
    return `Enter a value from ${Number(input.min).toLocaleString('en-US')} to ${Number(input.max).toLocaleString('en-US')}.`;
  }
  if (validity.stepMismatch) return 'Enter a whole number.';
  return '';
}

const formatRatio = (value: number, digits: number, unit: string) =>
  Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : '—';

export function BusinessInput({ initialData, setActivePage, onSubmitAnalysis }: BusinessInputProps) {
  const [formData, setFormData] = useState<BusinessInputType>(initialData || PRESET_PROFILES[0].data);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialData) {
      setFormData(initialData);
      setFieldErrors({});
    }
  }, [initialData]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;

    const errors: FieldErrors = {};
    let firstInvalid: HTMLInputElement | undefined;
    for (const input of event.currentTarget.querySelectorAll('input')) {
      const message = fieldError(input);
      if (message) {
        errors[input.name as Field] = message;
        firstInvalid ??= input;
      }
    }
    setFieldErrors(errors);
    setError('');
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    setLoading(true);
    try {
      await onSubmitAnalysis(formData);
      setActivePage('prediction');
      document.getElementById('page-content')?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const equity = Math.max(formData.total_assets - formData.total_liabilities, 1000);
  const debtToEquity = formData.total_debt / equity;
  const netMargin = (formData.net_profit / Math.max(formData.revenue, 1)) * 100;
  const currentLiab = Math.max(formData.total_liabilities * 0.45, 1000);
  const currentRatio = Math.min(10, Math.max(0.1, (formData.working_capital + currentLiab) / currentLiab));
  const revPerEmp = formData.revenue / Math.max(formData.employee_count, 1);

  const x1 = formData.working_capital / Math.max(formData.total_assets, 1000);
  const x2 = Math.min(Math.max((formData.net_profit * Math.min(formData.business_age, 5)) / Math.max(formData.total_assets, 1000), -1), 1);
  const x3 = formData.net_profit / Math.max(formData.total_assets, 1000);
  const x4 = equity / Math.max(formData.total_liabilities, 1000);
  const x5 = formData.revenue / Math.max(formData.total_assets, 1000);
  const liveAltmanZ = 1.2 * x1 + 1.4 * x2 + 3.3 * x3 + 0.6 * x4 + 0.999 * x5;
  const altmanBand = liveAltmanZ > 2.6 ? 'Higher proxy' : liveAltmanZ > 1.2 ? 'Mid proxy' : 'Lower proxy';
  const ratios = [
    { label: 'Altman Z-score proxy', note: Number.isFinite(liveAltmanZ) ? altmanBand : 'Incomplete inputs', value: formatRatio(liveAltmanZ, 2, '') },
    { label: 'Debt-to-equity', note: 'Project guide: below 1.5×', value: formatRatio(debtToEquity, 2, '×') },
    { label: 'Net profit margin', value: formatRatio(netMargin, 1, '%') },
    { label: 'Current ratio', note: 'Project guide: at least 1.4×', value: formatRatio(currentRatio, 2, '×') },
    { label: 'Revenue per employee', value: Number.isFinite(revPerEmp) ? `$${Math.round(revPerEmp).toLocaleString()}` : '—' },
  ];

  return (
    <div className="page-wrapper business-input-page">
      <header className="business-input-intro">
        <h1>Enter Business Financial &amp; Operational Data</h1>
        <p>Use the latest 12 months for income and cash flow, and period-end values for the balance sheet. Enter all amounts in USD.</p>
      </header>

      <BusinessInputCsvImport disabled={loading} onApply={data => {
        setFormData(data);
        setFieldErrors({});
        setError('');
      }} />

      <section className="business-input-presets" aria-labelledby="sample-profiles">
        <h2 id="sample-profiles">Synthetic sample profiles</h2>
        <div className="business-input-preset-list">
          {PRESET_PROFILES.map(preset => {
            const selected = preset.data.company_name === formData.company_name;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setFormData(preset.data);
                  setFieldErrors({});
                  setError('');
                }}
              >
                <strong>{preset.title}</strong>
                <span>{preset.subtitle}</span>
                <span className="business-input-preset-action">{selected ? 'Profile selected' : 'Load profile'}</span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="business-input-layout">
        <form noValidate onSubmit={handleSubmit} aria-label="Business financial and operational data">
          {Object.keys(fieldErrors).length > 0 && (
            <p className="business-input-feedback" role="alert">Review the highlighted fields before running the analysis.</p>
          )}
          {groups.map(group => (
            <fieldset key={group.title} className="business-input-group">
              <legend>{group.title}</legend>
              <div className="business-input-fields">
                {group.fields.map(({ name, label, help, min, max, step }) => {
                  const id = `business-${name}`;
                  const message = fieldErrors[name];
                  const numeric = min !== undefined;
                  const value = formData[name];
                  const displayValue = numeric ? (Number.isFinite(value) ? value : '') : (value ?? '');
                  return (
                    <div key={name} className="business-input-field">
                      <label htmlFor={id}>{label}</label>
                      <input
                        id={id}
                        name={name}
                        type={numeric ? 'number' : 'text'}
                        className="form-control"
                        inputMode={numeric ? (min < 0 ? 'text' : step === 1 ? 'numeric' : 'decimal') : undefined}
                        min={min}
                        max={max}
                        step={numeric ? (step ?? 'any') : undefined}
                        value={displayValue}
                        required
                        aria-invalid={message ? true : undefined}
                        aria-describedby={[message && `${id}-error`, help && `${id}-help`].filter(Boolean).join(' ') || undefined}
                        onChange={event => {
                          const next = numeric ? event.currentTarget.valueAsNumber : event.currentTarget.value;
                          setFormData(previous => ({ ...previous, [name]: next }));
                          if (message) setFieldErrors(previous => {
                            const remaining = { ...previous };
                            delete remaining[name];
                            return remaining;
                          });
                        }}
                      />
                      {message && <p id={`${id}-error`} className="business-input-field-error">{message}</p>}
                      {help && <p id={`${id}-help`}>{help}</p>}
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <div className="business-input-submit">
            {error && <p className="business-input-feedback">{error}</p>}
            <button type="submit" className="business-input-cta" disabled={loading} aria-busy={loading}>
              {loading ? 'Running XGBoost & SHAP…' : 'Run AI Risk Analysis'}
              {!loading && <ArrowRight size={16} aria-hidden="true" />}
            </button>
            <p>The analysis uses a synthetic model. Preventive effectiveness has not been established.</p>
          </div>
        </form>

        <aside className="business-input-ratios" aria-labelledby="ratio-monitor">
          <h2 id="ratio-monitor">Live ratio monitor</h2>
          <p>Illustrative estimates update as you edit. The guide bands are project assumptions.</p>
          <dl>
            {ratios.map(ratio => (
              <div key={ratio.label}>
                <dt>{ratio.label}{ratio.note && <small>{ratio.note}</small>}</dt>
                <dd>{ratio.value}</dd>
              </div>
            ))}
          </dl>
          <details>
            <summary>How the ratios are estimated</summary>
            <p>Current liabilities are assumed to be 45% of total liabilities. Denominators are floored. The Altman proxy substitutes net profit and age-adjusted earnings.</p>
          </details>
        </aside>
      </div>
    </div>
  );
}

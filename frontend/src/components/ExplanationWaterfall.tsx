import type { AnalysisResult } from '../types/bizguard';

export type LocalEvidence = Pick<AnalysisResult,
  'id' | 'timestamp' | 'model_version' | 'predicted_class' | 'failure_probability_percent'
  | 'base_value' | 'raw_model_output' | 'shap_factors'>;

export const signedShap = (value: number) => (value > 0 ? '+' : '') + String(value);

export function ExplanationWaterfall({ result, research = false }: { result: LocalEvidence; research?: boolean }) {
  const factors = [...result.shap_factors].sort((a, b) => Math.abs(b.shap_value) - Math.abs(a.shap_value));
  const positive = factors.find(f => f.shap_value > 0);
  const negative = factors.find(f => f.shap_value < 0);
  const displayed = factors.slice(0, 7);
  const missingDirection = [positive, negative].find(factor => factor && !displayed.includes(factor));
  if (missingDirection) displayed[displayed.length - 1] = missingDirection;
  const amounts = displayed.map(f => ({ key: f.feature, label: f.label, amount: f.shap_value }));
  const remaining = factors.filter(factor => !displayed.includes(factor));
  if (remaining.length) amounts.push({ key: 'remaining', label: 'Other features (' + remaining.length + ')',
    amount: remaining.reduce((sum, f) => sum + f.shap_value, 0) });

  let running = result.base_value;
  const steps = amounts.map(amount => {
    const start = running;
    running += amount.amount;
    return { ...amount, start, end: running };
  });
  const ticks = [result.base_value, result.raw_model_output, ...steps.map(s => s.end)];
  const minimum = Math.min(...ticks);
  const maximum = Math.max(...ticks);
  const position = (value: number) => 5 + 90 * (maximum === minimum ? 0.5 : (value - minimum) / (maximum - minimum));
  const endRow = (label: string, value: number) => (
    <div className="shap-waterfall-row">
      <strong>{label}</strong>
      <div className="shap-waterfall-track" aria-hidden="true">
        <span className="shap-endpoint" style={{ left: position(value) + '%' }} />
      </div>
      <strong className="shap-number">{value.toFixed(6)}</strong>
    </div>
  );
  return <div className="shap-local">
    <h3>Additive SHAP waterfall</h3>
    <p>Model {result.model_version} returned {result.failure_probability_percent}% (class {result.predicted_class}).
      {research ? ' Class 1 is the research model’s bankruptcy label.' : ' Class 1 is the synthetic distress label.'}</p>
    <p>{positive && <><strong>{positive.label}</strong> raised the raw score the most. </>}
      {negative && <><strong>{negative.label}</strong> lowered it the most. </>}
      {!positive && !negative && 'Every saved contribution is zero. '}</p>
    <figure className="shap-waterfall">
      <figcaption>Raw log-odds {research ? 'before any calibration' : 'before conversion to a percentage'}</figcaption>
      {endRow('Baseline', result.base_value)}
      {steps.map(step => <div className="shap-waterfall-row" key={step.key}>
        <span>{step.label}</span>
        <div className="shap-waterfall-track" aria-hidden="true">
          <span className="shap-connector" style={{ left: position(step.start) + '%' }} />
          <span className={'shap-step ' + (step.amount > 0 ? 'shap-up' : step.amount < 0 ? 'shap-down' : 'shap-zero')}
            style={{ left: position(Math.min(step.start, step.end)) + '%',
              width: Math.abs(position(step.end) - position(step.start)) + '%' }} />
        </div>
        <span className="shap-number">{step.amount > 0 ? '+' : ''}{step.amount.toFixed(6)}</span>
      </div>)}
      {endRow('Model output', result.raw_model_output)}
    </figure>
    <p className="shap-limitations">The bars show how the fitted model used these inputs relative to its baseline.
      Related features can share attribution. SHAP cannot establish real-world causes.
      {research ? ' This historical cohort lacks prospective validation and a verified prediction horizon.'
        : ' The synthetic model has no validated real-world failure probability or prediction horizon.'}</p>
  </div>;
}

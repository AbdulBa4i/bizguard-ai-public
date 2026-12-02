import {useEffect, useRef, useState} from 'react';
import { AnalysisOverview } from '../components/AnalysisOverview';
import { PrivateHistory } from '../components/PrivateHistory';
import {request} from '../services/api';
import {ModelMetrics, ShapFactor, Recommendation} from '../types/bizguard';
import { ExplanationWaterfall } from '../components/ExplanationWaterfall';
import {SHAPWaterfallChart} from '../components/SHAPWaterfallChart';
import {PROJECT_TITLE} from '../projectTitle';

type Example = {id:string; title:string; observed_target:number; data:Record<string,number>; partition:string};
type Schema = {dataset:ModelMetrics['dataset'] & {source:string; license:string}; features:string[];
  ranges:Record<string,{min:number;max:number;q10:number;q90:number}>; dropped_constants:string[]; examples:Example[]};
type Calibration = {slope:number; intercept:number; applied:boolean; method:string};
type ResearchRecommendation = Recommendation & {risk_factor?:string; detection_rule?:string};
type RealResult = {id:string; mode:'research'; company_name:string; timestamp:string; model_version:string;
  failure_probability:number; failure_probability_percent:number; health_score:number; predicted_class:number;
  classification_threshold:number; base_value:number; raw_model_output:number; shap_additivity_error:number;
  inputs?:{features?:Record<string,number>};
  shap_factors:ShapFactor[]; warnings:string[]; recommendations:ResearchRecommendation[]; calibration:Calibration};
type Reliability = {brier:number; log_loss:number; ece_10_uniform_bins:number;
  reliability:Array<{count:number;mean_probability:number;fraction_positive:number}>};
type Metrics = ModelMetrics & {calibration:Calibration; calibration_comparison:Record<string,Reliability>;
  class_counts:Record<string,Record<string,number>>; brier_score:number};
// Fixed rows from reports/evaluation_real/test_predictions.csv, tied to the saved operating point.
const frozenEvaluation = {
  model: '485e60d7be1a',
  threshold: 0.14890961649037537,
  slope: 0.7384770349290398,
  intercept: 0.0072264792071485215,
  cases: [
    {row: 1215, score: 0.6640405971179221},
    {row: 233, score: 0.05386432459626439},
  ],
};
const tabs = ['dashboard','input','shap','recommendations','diagnostics','report'] as const;
type Tab = typeof tabs[number];

export function ResearchWorkspace({authenticated,onSignIn}:{authenticated:boolean;onSignIn:()=>void}) {
  const [schema,setSchema] = useState<Schema|null>(null);
  const [metrics,setMetrics] = useState<Metrics|null>(null);
  const [result,setResult] = useState<RealResult|null>(null);
  const [history,setHistory] = useState<RealResult[]>([]);
  const [inputs,setInputs] = useState<Record<string,string>>({});
  const [name,setName] = useState('Research record');
  const [tab,setTab] = useState<Tab>('dashboard');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const serial = useRef(0);
  useEffect(() => {
    let active=true;
    Promise.all([request<Schema>('/research/schema'),request<Metrics>('/research/metrics')])
      .then(([s,m])=>{if(active){setSchema(s);setMetrics(m);}})
      .catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;++serial.current;};
  },[]);
  useEffect(()=>{
    let active=true;
    if(authenticated) request<RealResult[]>('/research/history').then(h=>{if(active)setHistory(h);})
      .catch(e=>{if(active)setError('Could not load research history: '+e.message);});
    else {setHistory([]);setResult(null);}
    return ()=>{active=false;++serial.current;};
  },[authenticated]);
  function loadExample(e:Example) {
    setName(e.title);setInputs(Object.fromEntries(Object.entries(e.data).map(([k,v])=>[k,String(v)])));
    setError('');setTab('input');
  }
  async function analyze(example?:Example) {
    if(!example && !authenticated){onSignIn();return;}
    const fields:Record<string,number>={};
    if(!example) {
      const invalid = schema!.features.filter(f=>!inputs[f]?.trim() || !Number.isFinite(Number(inputs[f])));
      if(invalid.length){setError('Enter finite values for: '+invalid.join(', '));return;}
      for(const f of schema!.features) fields[f]=Number(inputs[f]);
    }
    const number=++serial.current;
    setBusy(true);setError('');setResult(null);
    try {
      const r=example ? await request<RealResult>(`/research/demo/${example.id}`)
        : await request<RealResult>('/research/predict',{mode:'research',record_name:name,features:fields});
      if(number!==serial.current)return;
      if(r.mode!=='research')throw new Error('Research response mode mismatch.');
      setResult(r);setTab('dashboard');
      if(authenticated && !example) {
        try {const h=await request<RealResult[]>('/research/history');if(number===serial.current)setHistory(h);}
        catch(e){if(number===serial.current)setError('Analysis completed; history could not load: '+(e as Error).message);}
      }
    } catch(e){if(number===serial.current)setError((e as Error).message);}
    finally {if(number===serial.current)setBusy(false);}
  }
  function replay(r:RealResult){++serial.current;setBusy(false);setResult(r);setTab('dashboard');}
  return <div className="research-workspace">
    <h1>Real-World Research Mode</h1>
    <p>Experiment B · UCI Taiwanese Bankruptcy Prediction · actual historical bankruptcy labels.</p>
    <nav className="research-tabs" aria-label="Research sections">{tabs.map(t=><button key={t}
      className={tab===t?'btn-primary':'btn-secondary'} aria-current={tab===t?'page':undefined} onClick={()=>setTab(t)}>
      {{dashboard:'Research dashboard',input:'Dataset inputs',shap:'SHAP explanation',recommendations:'Review recommendations',diagnostics:'Research evaluation',report:'Research report'}[t]}</button>)}</nav>
    {error&&<div role="alert" className="error-banner">{error} <button onClick={()=>setError('')}>Dismiss</button></div>}
    {busy&&<p role="status">Running research XGBoost and checking SHAP…</p>}
    {!schema||!metrics ? <p role="status">{error?'Research artifacts unavailable. Synthetic mode remains available.':'Loading verified research schema and results…'}</p>:<>
      {tab==='dashboard'&&<>
        {result?<ResultSummary result={result}/>:<div className="card"><h2>No research analysis selected</h2><p>Analyze a published record, enter all 95 source fields, or replay your research history.</p></div>}
        <details className="card" open={!result}><summary>Verified dataset examples</summary><p>These are unchanged training rows, not held-out evaluation cases. Guest previews do not save history. Their observed labels are disclosed; they are excluded from inference inputs.</p>
          <div className="research-tabs">{schema.examples.map(e=><div key={e.id}>
            <p>{e.title} · observed Bankrupt? = {e.observed_target}</p>
            <button className="btn-primary" disabled={busy} onClick={()=>analyze(e)}>Analyze {e.title}</button>{' '}
            <button className="btn-secondary" onClick={()=>loadExample(e)}>Load inputs</button>
          </div>)}</div></details>
        {result&&<>
          <Contributors result={result}/>
          <div className="card"><h2>Financial indicators · supplied source values</h2><p>Values retain source scaling. Training percentiles are review guides, not industry benchmarks.</p>
            <div className="table-scroll"><table className="data-table"><thead><tr><th>Indicator</th><th>Supplied value</th><th>Training q10 / q90</th></tr></thead><tbody>
              {['Debt ratio %','Borrowing dependency','Cash/Total Assets','Net Income to Total Assets','Working Capital to Total Assets'].map(f=><tr key={f}><td>{f}</td><td>{result.shap_factors.find(s=>s.feature===f)?.feature_value.toPrecision(6)}</td><td>{schema.ranges[f].q10.toPrecision(6)} / {schema.ranges[f].q90.toPrecision(6)}</td></tr>)}
            </tbody></table></div></div>
          <div className="card"><h2>What should be reviewed?</h2><p>The recommendation engine provides analytical preventive review recommendations; preventive effectiveness has not been experimentally established. Requires management validation before implementation.</p>
            <ul>{result.recommendations.map(r=><li key={r.id}>{r.priority}: {r.title}</li>)}</ul>
            <button className="btn-secondary" onClick={()=>setTab('recommendations')}>View detection rules and review steps</button></div>
        </>}
        <PrivateHistory authenticated={authenticated} records={history.map(r=>({id:r.id,name:r.company_name,timestamp:r.timestamp,
          riskPercent:r.failure_probability_percent,health:r.health_score,category:r.predicted_class?'Bankruptcy class flagged':'Non-bankruptcy class',mode:'Real-World Research Mode'}))}
          onReplay={id=>{const record=history.find(r=>r.id===id);if(record)replay(record);}}/>

      </>}
      {tab==='input'&&<div className="card"><h2>95 supplied financial variables</h2>
        <p>Use values in the source dataset's units. Original scaling parameters are not provided, so ordinary financial statement amounts cannot be converted reliably here. No raw-money conversion or automatic missing-value filling is performed.</p>
        <div className="research-tabs">{schema.examples.map(e=><button key={e.id} className="btn-secondary" onClick={()=>loadExample(e)}>Load {e.title}</button>)}</div>
        <form onSubmit={e=>{e.preventDefault();void analyze();}} noValidate>
          <label htmlFor="research-name">Record name</label><input id="research-name" required maxLength={128} value={name} onChange={e=>setName(e.target.value)}/>
          {Array.from({length:5},(_,i)=><details key={i} open={i===0} className="research-fields"><summary>Source fields {i*19+1}–{Math.min((i+1)*19,95)}</summary>
            <div className="grid-2">{schema.features.slice(i*19,(i+1)*19).map((f,j)=><div key={f}>
              <label htmlFor={`research-${i}-${j}`}>{f}</label><input id={`research-${i}-${j}`} type="number" step="any" required value={inputs[f]??''}
                onChange={e=>setInputs({...inputs,[f]:e.target.value})}/>
              <small>Training range: {schema.ranges[f].min.toPrecision(4)}–{schema.ranges[f].max.toPrecision(4)} (not a legal domain limit)</small>
            </div>)}</div></details>)}
          <p>Net Income Flag is required to preserve the source contract but is constant and excluded from the fitted model. Flags must be 0 or 1. All other fields must be finite.</p>
          <button className="btn-primary" type="submit" disabled={busy}>{authenticated?'Analyze and save research record':'Sign in for custom research analysis'}</button>
        </form></div>}
      {(tab==='shap'||tab==='recommendations'||tab==='report')&&!result&&<div className="card"><p>Select a research record on the dashboard first.</p><button className="btn-primary" onClick={()=>setTab('dashboard')}>Research dashboard</button></div>}
      {tab==='shap'&&result&&<div className="card"><h2>Genuine Tree SHAP · raw model log-odds</h2>
        <Contributors result={result}/>
        <ExplanationWaterfall result={result} research />
        <SHAPWaterfallChart factors={result.shap_factors} maxDisplay={12}/>
        <p>Base {result.base_value.toFixed(6)} + all {result.shap_factors.length} contributions = {result.raw_model_output.toFixed(6)} raw log-odds. Maximum local error: {result.shap_additivity_error.toExponential(2)}.</p>
        <p>{result.calibration.applied?`Final score = sigmoid(${result.calibration.slope.toFixed(6)} × raw log-odds + ${result.calibration.intercept.toFixed(6)}).`:'Final score = sigmoid(raw log-odds); calibration was not selected.'} SHAP describes the raw tree output; correlated inputs and unknown source scaling limit interpretation.</p>
        <div className="table-scroll"><table className="data-table"><thead><tr><th>Source feature</th><th>Value</th><th>Raw SHAP</th></tr></thead><tbody>{result.shap_factors.map(f=><tr key={f.feature}><td>{f.feature}</td><td>{f.feature_value.toPrecision(6)}</td><td>{f.shap_value.toFixed(6)}</td></tr>)}</tbody></table></div>
      </div>}
      {tab==='recommendations'&&result&&<><div className="card"><h2>Rule-based review suggestions</h2><p>Training 10th/90th percentiles prompt review of supplied leverage, liquidity and profitability variables. These are not industry thresholds, model forecasts of improvement, or causal advice.</p><p>The recommendation engine provides analytical preventive review recommendations; preventive effectiveness has not been experimentally established. Requires management validation before implementation.</p></div>
        {result.recommendations.map(r=><ResearchReview key={r.id} recommendation={r} features={result.inputs?.features}/>)}</>}
      {tab==='diagnostics'&&<>
        <div className="card"><h2>Experiment B · untouched test evaluation</h2><p>{metrics.sample_counts.total_samples} records · {metrics.class_counts.all['1']} positive labels ({metrics.sample_counts.positive_rate_percent.toFixed(2)}%) · {metrics.sample_counts.train_samples} train / {metrics.sample_counts.validation_samples} validation / {metrics.sample_counts.test_samples} test · seed 42.</p>
          <p>Exact target: {metrics.dataset.target}. No prediction horizon, dates or company identifiers are supplied.</p>
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Model</th><th>Precision</th><th>Recall</th><th>F1</th><th>ROC-AUC</th><th>PR-AUC (AP)</th><th>Threshold</th></tr></thead><tbody>{metrics.model_comparison.map(m=><tr key={m.name}><td>{m.name}</td>{[m.precision,m.recall,m.f1_score,m.roc_auc,m.pr_auc,m.threshold].map((v,i)=><td key={i}>{v.toFixed(4)}</td>)}</tr>)}</tbody></table></div>
          <p>{metrics.threshold_method}. Selected on validation only; the 20% floor is a project screening tradeoff, not an established economic optimum.</p>
          <p>Confusion: TN {metrics.confusion_matrix.true_negatives}, FP {metrics.confusion_matrix.false_positives}, FN {metrics.confusion_matrix.false_negatives}, TP {metrics.confusion_matrix.true_positives}. Positive test support: {metrics.class_counts.test['1']}.</p>
          <details><summary>Selected XGBoost parameters</summary><pre>{JSON.stringify(metrics.algorithm_params,null,2)}</pre></details>
        </div>
        <HeldOutCases metrics={metrics}/>
        <div className="grid-2"><div className="card"><h2>ROC curve</h2><Curve points={metrics.roc_curve.map(p=>[p.fpr,p.tpr])} label="False positive rate / true positive rate"/></div>
          <div className="card"><h2>Precision–recall curve</h2><Curve diagonal={false} points={metrics.pr_curve.map(p=>[p.recall,p.precision])} label="Recall / precision"/><p>Chance AP corresponds to test prevalence {(100*metrics.class_counts.test['1']/metrics.sample_counts.test_samples).toFixed(2)}%.</p></div></div>
        <div className="card"><h2>Calibration investigation</h2><p>Sigmoid mapping fitted on five-fold training out-of-fold margins; applied: {metrics.calibration.applied?'yes':'no'}, selected by validation Brier score. No test calibration or test threshold fitting.</p>
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Test scores</th><th>Brier</th><th>Log loss</th><th>ECE (10 bins)</th></tr></thead><tbody>{Object.entries(metrics.calibration_comparison).map(([label,c])=><tr key={label}><td>{label}</td><td>{c.brier.toFixed(6)}</td><td>{c.log_loss.toFixed(6)}</td><td>{c.ece_10_uniform_bins.toFixed(6)}</td></tr>)}</tbody></table></div>
          <div className="grid-2">{['uncalibrated','sigmoid'].map(label=><div key={label}><h3>{label} reliability</h3><Curve points={metrics.calibration_comparison[label].reliability.map(b=>[b.mean_probability,b.fraction_positive])} label="Mean probability / observed fraction"/>
            <p>Bin supports: {metrics.calibration_comparison[label].reliability.map(b=>b.count).join(', ')}. Sparse bins are uncertain.</p></div>)}</div>
          <p>Lower Brier/log loss does not establish general calibration. Only 44 positive test records; population shift and undisclosed source preprocessing remain limitations.</p>
        </div>
        <div className="card"><h2>Global SHAP · held-out records</h2><ol>{metrics.global_shap.slice(0,12).map(f=><li key={f.feature}>{f.feature}: {f.importance.toFixed(4)} mean absolute raw log-odds</li>)}</ol><p>Maximum test reconstruction error: {metrics.shap_additivity_max_error.toExponential(2)}. SHAP is not a causal explanation.</p></div>
      </>}
      {tab==='report'&&result&&<div className="card research-report"><h2>Research analysis report</h2><p>{PROJECT_TITLE}</p><ResultSummary result={result}/>
        <p>Source: <a href={schema.dataset.source}>{schema.dataset.name}</a> · {schema.dataset.license} · Taiwan Economic Journal, 1999–2009.</p>
        <p>Target: {schema.dataset.target}. Model version {result.model_version}. Report timestamp {result.timestamp}.</p>
        <p>Assessment reference {result.id}</p>
        <p>Health Score = round(100 × (1 − final model score)) = {result.health_score}; not an independent measurement.</p>
        <Contributors result={result} showReviewFactors/><h3>Rule-based review suggestions</h3><p>The recommendation engine provides analytical preventive review recommendations; preventive effectiveness has not been experimentally established. Requires management validation before implementation.</p>
        {result.recommendations.map(r=><ResearchReview key={r.id} recommendation={r} features={result.inputs?.features}/>)}
        <p className="no-print">Use the browser print dialog to print this report or save it as a PDF.</p>
        <button className="btn-secondary" onClick={()=>window.print()}>Open browser print dialog</button></div>}
      <p className="research-source">Dataset attribution: <a href={schema.dataset.source}>{schema.dataset.name}</a> (2020), UCI Machine Learning Repository, DOI 10.24432/C5004D · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Header whitespace trimmed; constant removed for fitting. No labels changed.</p>
    </>}
  </div>;
}

function HeldOutCases({metrics}:{metrics:Metrics}) {
  const {model,threshold,slope,intercept,cases} = frozenEvaluation;
  const {calibration,confusion_matrix: counts} = metrics;
  if (metrics.model_version !== model || metrics.threshold !== threshold ||
      !calibration.applied || calibration.slope !== slope || calibration.intercept !== intercept) return null;

  const positives = counts.true_positives + counts.false_negatives;
  return <section className="card" aria-labelledby="held-out-case-title">
    <h2 id="held-out-case-title">Fixed held-out evaluation examples</h2>
    <p>Saved XGBoost test results for model {model}. UCI row indices are zero-based positions in the source CSV data.</p>
    <div className="table-scroll"><table className="data-table" aria-labelledby="held-out-case-title">
      <thead><tr><th scope="col">UCI row</th><th scope="col">Observed class</th><th scope="col">Calibrated score</th><th scope="col">Threshold</th><th scope="col">Outcome</th></tr></thead>
      <tbody>{cases.map(({row,score})=><tr key={row}>
        <th scope="row">{row}</th><td>Bankruptcy (1)</td><td>{(score*100).toFixed(2)}%</td>
        <td>{(threshold*100).toFixed(2)}%</td><td>{score>=threshold?'Flagged':'Missed'}</td>
      </tr>)}</tbody>
    </table></div>
    <p>XGBoost detected {counts.true_positives} of {positives} bankruptcies ({(100*metrics.recall).toFixed(2)}%), missed {counts.false_negatives}, and raised {counts.false_positives} false alerts on non-bankrupt records.</p>
    <p>A flag calls for review and does not prove bankruptcy. A low score does not guarantee financial safety. A lower threshold can detect more bankruptcies while raising more false alerts. These historical results leave prospective performance unverified.</p>
  </section>;
}

function ResultSummary({result:r}:{result:RealResult}) {
  return <div className="research-summary"><AnalysisOverview name={r.company_name} riskPercent={r.failure_probability_percent}
    health={r.health_score} category={r.predicted_class?'Bankruptcy class flagged':'Non-bankruptcy class'} threshold={r.classification_threshold}
    model={r.model_version} mode="Experiment B" meaning="Historical UCI bankruptcy classification · no validated forecast horizon."/>
    <p>Health Score = round(100 × (1 − calibrated score)). A model flag is not a confirmed future outcome.</p>
    <p>Not an official credit score, regulated financial rating, independent accounting assessment or guarantee of financial health.</p>
    <details><summary>Interpretation and data limitations</summary>{r.warnings.map(w=><p key={w}>{w}</p>)}</details><small>Experiment B · model {r.model_version}</small></div>;
}
function ResearchReview({recommendation:r,features}:{
  recommendation:ResearchRecommendation; features?:Record<string,number>;
}) {
  const supplied = r.risk_factor ? features?.[r.risk_factor] : undefined;
  return <article className="card research-review">
    <h3>{r.title}</h3>
    <p>{r.priority} · {r.category}</p>
    {r.risk_factor || r.detection_rule ? <>
      <h4>Why this was suggested</h4>
      <dl>
        <dt>Risk factor</dt><dd>{r.risk_factor ?? 'Unavailable in this assessment'}</dd>
        <dt>Supplied value</dt><dd>{Number.isFinite(supplied) ? supplied : 'No single supplied value recorded'}</dd>
        <dt>Comparison rule</dt><dd>{r.detection_rule ?? 'Unavailable in this assessment'}</dd>
      </dl>
    </> : <p>Historical recommendation evidence was unavailable in this saved assessment.</p>}
    {r.description && <p>{r.description}</p>}
    {!!r.actionable_steps?.length && <>
      <h4>Suggested review</h4>
      <ul>{r.actionable_steps.map((step,index)=><li key={index}>{step}</li>)}</ul>
    </>}
    {r.expected_impact && <p>{r.expected_impact}</p>}
  </article>;
}

function Contribution({factor:f}:{factor:ShapFactor}) {
  return <li><strong>{f.label}</strong><br/>Supplied value: {f.feature_value.toPrecision(6)} · SHAP {f.shap_value>0?'+':''}{f.shap_value.toFixed(4)} raw log-odds.<br/>{f.shap_value===0 ? 'No change in raw tree output for this feature.' : <>{f.shap_value>0?'Raises':'Lowers'} the tree output relative to its baseline; this is not a causal effect.</>}</li>;
}

function Contributors({result:r,showReviewFactors=false}:{result:RealResult;showReviewFactors?:boolean}) {
  const positive = r.shap_factors.filter(f=>f.shap_value>0).slice(0,3);
  const negative = r.shap_factors.filter(f=>f.shap_value<0).slice(0,3);
  const additional = showReviewFactors ? r.shap_factors.filter(f=>
    !positive.includes(f) && !negative.includes(f) && r.recommendations.some(rec=>rec.risk_factor===f.feature)) : [];
  return <div className="card"><h2>Why this estimate?</h2><p>SHAP values describe model associations/contributions and do not establish causation.</p><div className="grid-2">
    {[positive,negative].map((factors,index)=><div key={index}>
      <h3>{index===0?'Top positive risk contributors':'Top protective contributors · model output only'}</h3>
      {factors.length?<ul>{factors.map(f=><Contribution key={f.feature} factor={f}/>)}</ul>:<p>No {index===0?'positive':'negative'} contributions for this record.</p>}
    </div>)}
  </div>{additional.length>0&&<>
    <h3>Additional model contributions for reviewed features</h3>
    <ul>{additional.map(f=><Contribution key={f.feature} factor={f}/>)}</ul>
  </>}</div>;
}
function Curve({points,label,diagonal=true}:{points:number[][];label:string;diagonal?:boolean}) {
  const path=points.map(([x,y],i)=>`${i?'L':'M'}${40+x*420},${260-y*220}`).join(' ');
  return <svg role="img" aria-label={label} viewBox="0 0 500 300" className="curve-chart"><path d="M40 40 V260 H460" fill="none" stroke="var(--text-muted)"/>
    {diagonal&&<path d="M40 260 L460 40" fill="none" stroke="var(--border-color)" strokeDasharray="4"/>}<path d={path} fill="none" stroke="var(--primary)" strokeWidth="2"/>
    <text x="30" y="280">0</text><text x="455" y="280">1</text><text x="15" y="45">1</text><text x="60" y="298" fontSize="12">{label}</text></svg>;
}

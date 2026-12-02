import { PROJECT_TITLE } from '../projectTitle';

export function Footer({ mode }: { mode: 'demonstration' | 'research' | 'insights' | 'analytics' | 'forecast' | 'business-recommendations' | 'explanations' | 'executive-report' }) {
  return <footer className="workspace-footer">
    <div className="shell-frame workspace-footer-inner">
      <div>
        <p><strong>BizGuard AI</strong> · Final-year project</p>
        <p className="workspace-project-title">{PROJECT_TITLE}</p>
        <details>
          <summary>About BizGuard AI</summary>
          <p>Final-year engineering and AI capstone. XGBoost assessments, SHAP explanations, private analysis history and printable reports.</p>
        </details>
      </div>
      <p>{mode === 'research' ? 'Historical research evaluation · External validation required'
        : mode === 'insights' ? 'Private monthly records · Forecasting is not implemented'
        : mode === 'analytics' ? 'Private transaction datasets'
        : mode === 'forecast' ? 'Private sales forecasts'
        : mode === 'business-recommendations' ? 'Private recommendation history'
        : mode === 'explanations' ? 'Private assessment explanations'
        : mode === 'executive-report' ? 'Private executive intelligence report'
        : 'Synthetic demonstration · Real-world validity not established'}</p>
    </div>
  </footer>;
}

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import type { ActivePage } from '../types/bizguard';
import { checkBackendHealth } from '../services/api';
import { isPrivatePage } from '../navigation';

const analysisLinks = [
  ['dashboard', 'Overview'],
  ['input', 'Business inputs'],
  ['prediction', 'Failure prediction'],
  ['shap', 'SHAP explanation'],
  ['recommendations', 'Review & simulate'],
  ['reports', 'Analysis report'],
] as const;

export function Navbar({
  activePage, setActivePage, isAuthenticated, onLogout, openMode, guest = false, mode = 'demonstration',
}: {
  activePage: ActivePage;
  setActivePage: (page: ActivePage) => void;
  isAuthenticated: boolean;
  onLogout: () => void;
  openMode: (mode: 'demonstration' | 'research') => void;
  guest?: boolean;
  mode?: 'demonstration' | 'research';
}) {
  const [online, setOnline] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const check = () => checkBackendHealth().then(value => { if (active) setOnline(value); });
    void check();
    const timer = setInterval(check, 15000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  useEffect(() => { setOpen(false); }, [activePage, mode, isAuthenticated, guest]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const demonstration = mode === 'demonstration';
  const showAnalysis = demonstration && (isAuthenticated || guest);
  const dashboard = demonstration && activePage === 'dashboard';
  const authPage = activePage === 'login' || activePage === 'signup';
  const pageName = activePage === 'insights' ? 'Future Insights'
    : activePage === 'analytics' ? 'Business Analytics'
    : activePage === 'forecast' ? 'Predictive Analytics'
    : activePage === 'business-recommendations' ? 'Business Recommendations'
    : activePage === 'explanations' ? 'Explainability'
    : activePage === 'executive-report' ? 'Executive Report'
    : activePage === 'login' ? 'Sign in'
    : activePage === 'signup' ? 'Create account'
    : !demonstration ? 'Research workspace'
    : activePage === 'diagnostics' ? 'Model evaluation'
    : analysisLinks.find(([page]) => page === activePage)?.[1] ?? 'Home';

  function choose(action: () => void) {
    if (open) toggle.current?.focus();
    setOpen(false);
    action();
  }

  function pageButton(page: ActivePage, label: string) {
    return <button type="button" key={page} aria-current={activePage === page ? 'page' : undefined}
      onClick={() => choose(() => setActivePage(page))}>{label}</button>;
  }

  return <header className="workspace-header">
    <div className="shell-frame workspace-masthead">
      <button type="button" className="workspace-brand" aria-label="BizGuard home"
        onClick={() => choose(() => openMode('demonstration'))}>
        <span className="brand-mark"><ShieldCheck size={17} aria-hidden /></span>BizGuard AI
      </button>
      <div className="workspace-tools">
        <div className="workspace-menu" ref={menu} onKeyDown={event => {
          if (event.key !== 'Escape' || !open) return;
          event.preventDefault();
          setOpen(false);
          toggle.current?.focus();
        }} onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}>
          <button className="btn-secondary workspace-toggle" type="button" ref={toggle}
            aria-label="Toggle workspace navigation" aria-controls="workspace-navigation"
            aria-expanded={open} onClick={() => setOpen(value => !value)}>
            Workspace <ChevronDown size={14} aria-hidden />
          </button>
          <nav id="workspace-navigation" className="workspace-navigation" aria-label="Workspace pages" hidden={!open}>
            <div className="workspace-nav-group" role="group" aria-label="Assessment workflow">
              <p className="nav-group-label">Assessment workflow</p>
              <button type="button" aria-current={demonstration && activePage === 'landing' ? 'page' : undefined}
                onClick={() => choose(() => openMode('demonstration'))}>Home</button>
              {showAnalysis && analysisLinks.map(([page, label]) => pageButton(page, label))}
            </div>
            <div className="workspace-nav-group" role="group" aria-label="Research and tools">
              <p className="nav-group-label">Research and tools</p>
              {showAnalysis && pageButton('diagnostics', 'Model evaluation')}
              <button type="button" aria-current={!demonstration && !authPage && activePage !== 'insights' && activePage !== 'analytics' && activePage !== 'forecast' && activePage !== 'business-recommendations' && activePage !== 'explanations' && activePage !== 'executive-report' ? 'page' : undefined}
                onClick={() => choose(() => openMode('research'))}>Research workspace</button>
              {isAuthenticated && pageButton('insights', 'Future Insights')}
              {isAuthenticated && pageButton('analytics', 'Business Analytics')}
              {isAuthenticated && pageButton('forecast', 'Predictive Analytics')}
              {isAuthenticated && pageButton('business-recommendations', 'Business Recommendations')}
              {isAuthenticated && pageButton('explanations', 'Explainability')}
              {isAuthenticated && pageButton('executive-report', 'Executive Report')}
              <span className="workspace-health" role="status">
                {online === null ? 'Checking API…' : online ? 'API Connected' : 'API Unavailable'}
              </span>
            </div>
          </nav>
        </div>
        {isAuthenticated || guest
          ? <button type="button" className="text-button workspace-account"
            onClick={() => choose(onLogout)}>{isAuthenticated ? 'Sign Out' : 'Exit demo'}</button>
          : !authPage && !isPrivatePage(activePage) && <button type="button" className="text-button workspace-account"
            onClick={() => choose(() => setActivePage('login'))}>Sign In</button>}
      </div>
      {dashboard ? <nav className="dashboard-sections" aria-label="Dashboard sections">
        <a href="#overview" aria-label="Business overview">Overview</a>
        <a href="#risk">Risk</a>
        <a href="#trend">Financials</a>
        <a href="#activity">{isAuthenticated ? 'Private history' : 'Activity'}</a>
      </nav> : <p className="workspace-location">{pageName}</p>}
    </div>
  </header>;
}

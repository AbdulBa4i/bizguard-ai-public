import React, { useState, useEffect, useRef } from 'react';
import { ActivePage, AnalysisResult, BusinessInput } from './types/bizguard';
import { PRESET_PROFILES, predictBusinessRisk, getAnalysisHistory, getDemoAnalysis, getCurrentUser,
  setRequestAccount, SESSION_REJECTED_EVENT, signOut } from './services/api';
import type { Account } from './services/api';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { LandingPage } from './pages/LandingPage';
import { Login } from './pages/Login';
import { Signup } from './pages/Signup';
import { Dashboard } from './pages/Dashboard';
import { BusinessInput as BusinessInputPage } from './pages/BusinessInput';
import { PredictionResult } from './pages/PredictionResult';
import { SHAPExplanation } from './pages/SHAPExplanation';
import { Explainability } from './pages/Explainability';
import { ExecutiveReport } from './pages/ExecutiveReport';
import { Recommendations } from './pages/Recommendations';
import { Reports } from './pages/Reports';
import { ModelDiagnostics } from './pages/ModelDiagnostics';
import { ResearchWorkspace } from './pages/ResearchWorkspace';
import { FutureInsights } from './pages/FutureInsights';
import { BusinessAnalytics } from './pages/BusinessAnalytics';
import { PredictiveAnalytics } from './pages/PredictiveAnalytics';
import { BusinessRecommendations } from './pages/BusinessRecommendations';
import { authDestination, isPrivatePage, readRoute, routeURL, type WorkspaceRoute } from './navigation';
import './style.css';
import './workspace.css';
import './dashboard.css';

const AUTH_CHANGE = 'bizguard:auth-changed';

export function App() {
  const [route, setRoute] = useState(() => readRoute(new URL(window.location.href)));
  const routeRef = useRef(route);
  const { page: activePage, mode } = route;
  const [account, setAccount] = useState<Account | null>(null);
  const isAuthenticated = account !== null;
  const [currentAnalysis, setCurrentAnalysis] = useState<AnalysisResult | null>(null);
  const [history, setHistory] = useState<AnalysisResult[]>([]);
  const [inputFormData, setInputFormData] = useState<BusinessInput | undefined>(PRESET_PROFILES[0].data);

  const [guestDemo, setGuestDemo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestNumber = useRef(0);
  const authGeneration = useRef(0);
  const signingOut = useRef(false);
  const accountId = useRef<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const expiryTimer = useRef<number | undefined>(undefined);
  const [accountBoundary, setAccountBoundary] = useState(0);
  const main = useRef<HTMLElement>(null);
  const lastFocusedRoute = useRef(route);

  function updateRoute(next: WorkspaceRoute, action: 'push' | 'replace' | 'pop' = 'push') {
    const previous = routeRef.current;
    if (previous.page === next.page && previous.mode === next.mode && previous.next === next.next) return;
    routeRef.current = next;
    if (action !== 'pop') {
      const url = routeURL(new URL(window.location.href), next);
      if (url.href !== window.location.href) {
        if (action === 'replace') window.history.replaceState(window.history.state, '', url);
        else window.history.pushState(null, '', url);
      }
    }
    setRoute(next);
  }

  const applyAccount = (user: Account | null) => {
    ++requestNumber.current;
    window.clearTimeout(expiryTimer.current);
    accountId.current = user?.id ?? null;
    setRequestAccount(accountId.current);
    setAccountBoundary(previous => previous + 1);
    setAccount(user);
    setInputFormData(PRESET_PROFILES[0].data);
    setCurrentAnalysis(null);
    setHistory([]);
    setGuestDemo(false);
    setBusy(false);
    setError('');
  };
  const refreshHistory = async (number = requestNumber.current) => {
    try {
      const records = await getAnalysisHistory();
      if (number === requestNumber.current) setHistory(records);
    } catch (e) {
      if (number === requestNumber.current)
        setError('Could not load saved history: ' + (e as Error).message);
    }
  };
  const synchronizeSession = async (invalidate = false, needsLogin = false, explicitSignIn = false) => {
    if (signingOut.current) return;
    const generation = ++authGeneration.current;
    const hadAccount = accountId.current !== null;
    if (invalidate) {
      applyAccount(null);
      if (!explicitSignIn && (hadAccount || needsLogin)) {
        const current = routeRef.current;
        const next = needsLogin && isPrivatePage(current.page) ? current.page : undefined;
        updateRoute({ page: 'login', mode: current.mode, next }, 'replace');
      }
    }
    try {
      const user = await getCurrentUser();
      if (generation !== authGeneration.current) return;
      if ((user?.id ?? null) !== accountId.current) {
        applyAccount(user);
        if (!user) {
          const current = routeRef.current;
          updateRoute({ page: 'login', mode: current.mode, next: isPrivatePage(current.page) ? current.page : current.next }, 'replace');
        }
        else {
          const current = routeRef.current;
          if (explicitSignIn || invalidate || hadAccount || current.page === 'login' || current.page === 'signup') {
            const destination = current.next ?? (current.mode === 'research' ? 'landing' : 'input');
            updateRoute({ page: destination, mode: destination === 'input' ? 'demonstration' : current.mode }, 'replace');
          }
        }
        if (user) void refreshHistory();
      }
      if (!user && needsLogin) setError('Your session is unavailable. Please sign in again.');
      if (user) {
        window.clearTimeout(expiryTimer.current);
        expiryTimer.current = window.setTimeout(
          () => void synchronizeSession(true, true), Math.max(1, user.session_remaining_ms)
        );
      }
    } catch (e) {
      if (generation === authGeneration.current) setError((e as Error).message);
    }
  };

  const notifyTabs = () => {
    if (channel.current) {
      channel.current.postMessage('changed');
      return;
    }
    try {
      localStorage.setItem(AUTH_CHANGE, 'changed');
      localStorage.removeItem(AUTH_CHANGE);
    } catch {
      // Focus checks still work when storage is disabled.
    }
  };

  useEffect(() => {
    const changed = () => void synchronizeSession(true);
    const rejected = () => { notifyTabs(); void synchronizeSession(true, true); };
    const storageChanged = (event: StorageEvent) => {
      if (event.key === AUTH_CHANGE && event.newValue === 'changed') changed();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void synchronizeSession();
    };
    const onPop = () => {
      const next = readRoute(new URL(window.location.href));
      if (next.mode !== routeRef.current.mode) {
        ++requestNumber.current;
        setCurrentAnalysis(null);
        setBusy(false);
      }
      updateRoute(next, 'pop');
    };
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel.current = new BroadcastChannel(AUTH_CHANGE);
        channel.current.onmessage = event => { if (event.data === 'changed') changed(); };
      } catch {
        // Storage notifications cover browsers that block BroadcastChannel.
      }
    }
    window.addEventListener('storage', storageChanged);
    window.addEventListener('focus', onVisible);
    window.addEventListener('popstate', onPop);
    window.addEventListener(SESSION_REJECTED_EVENT, rejected);
    document.addEventListener('visibilitychange', onVisible);
    void synchronizeSession();
    return () => {
      ++authGeneration.current;
      ++requestNumber.current;
      window.clearTimeout(expiryTimer.current);
      setRequestAccount(null);
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('storage', storageChanged);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener(SESSION_REJECTED_EVENT, rejected);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    const previous = lastFocusedRoute.current;
    lastFocusedRoute.current = route;
    if (previous.page === route.page && previous.mode === route.mode) return;
    const heading = main.current?.querySelector<HTMLElement>('h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    } else main.current?.focus();
  }, [route]);

  const navigate = (page: ActivePage) => {
    const current = routeRef.current;
    if (isPrivatePage(page) && !isAuthenticated) {
      updateRoute({ page: 'login', mode: current.mode, next: page });
    } else if (page === 'login' || page === 'signup') {
      const next = isPrivatePage(current.page) ? current.page : current.next;
      updateRoute({ page, mode: current.mode, next });
    } else {
      updateRoute({ page, mode: page === 'input' ? 'demonstration' : current.mode });
    }
  };

  const handleSelectPreset = async (preset: BusinessInput) => {
    const number = ++requestNumber.current;
    setInputFormData(preset); setCurrentAnalysis(null); setError(''); setBusy(true);
    if (!isAuthenticated) {
      ++authGeneration.current;
      setGuestDemo(true);
    }
    updateRoute({ page: 'dashboard', mode: 'demonstration' });
    try {
      const profile = PRESET_PROFILES.find(p => p.data.company_name === preset.company_name);
      const res = isAuthenticated ? await predictBusinessRisk(preset) : await getDemoAnalysis(profile!.id);
      if (number !== requestNumber.current) return;
      setCurrentAnalysis(res);
      if (isAuthenticated) await refreshHistory();
    } catch (e) { if (number === requestNumber.current) setError((e as Error).message); }
    finally { if (number === requestNumber.current) setBusy(false); }
  };

  const handleSubmitAnalysis = async (data: BusinessInput) => {
    if (!isAuthenticated) throw new Error('Sign in to analyze and save your own business records.');
    const number = ++requestNumber.current;
    setInputFormData(data); setCurrentAnalysis(null); setError(''); setBusy(true);
    try {
      const res = await predictBusinessRisk(data);
      if (number !== requestNumber.current) throw new Error('Analysis request was cancelled.');
      setCurrentAnalysis(res);
      await refreshHistory();
      if (number !== requestNumber.current) throw new Error('Analysis request was cancelled.');
    } catch (e) { if (number === requestNumber.current) setError((e as Error).message); throw e; }
    finally { if (number === requestNumber.current) setBusy(false); }
  };

  const handleSelectHistoryItem = (item: AnalysisResult, page: ActivePage = 'dashboard') => {
    ++requestNumber.current;
    setBusy(false); setError('');
    setCurrentAnalysis(item);
    setInputFormData(item.inputs as BusinessInput);
    updateRoute({ page, mode: 'demonstration' });
  };

  const handleLoginSuccess = async (preset?: BusinessInput) => {
    if (signingOut.current) return;
    if (preset) { await handleSelectPreset(preset); return; }
    notifyTabs();
    await synchronizeSession(true, true, true);
  };

  const handleLogout = async () => {
    if (signingOut.current) return;
    const signingOutAccount = accountId.current;
    if (!signingOutAccount) {
      applyAccount(null);
      updateRoute({ page: 'landing', mode: 'demonstration' }, 'replace');
      return;
    }
    signingOut.current = true;
    ++authGeneration.current;
    applyAccount(null);
    updateRoute({ page: 'landing', mode: 'demonstration' }, 'replace');
    let failure: string | undefined;
    try {
      await signOut(signingOutAccount);
    } catch (e) {
      failure = (e as Error).message;
    } finally { signingOut.current = false; }
    notifyTabs();
    // A peer may have changed the session while this tab was signing out.
    await synchronizeSession();
    if (failure) setError(failure);
  };

  const premiumDashboard = mode === 'demonstration' && activePage === 'dashboard';
  const analyticsPage = activePage === 'analytics';
  const forecastPage = activePage === 'forecast';
  const recommendationPage = activePage === 'business-recommendations';
  const explanationPage = activePage === 'explanations';
  const executiveReportPage = activePage === 'executive-report';

  const openMode = (next: typeof mode) => {
    if (next !== mode) {
      ++requestNumber.current;
      setBusy(false);
      setError('');
      setCurrentAnalysis(null);
      if (next === 'demonstration' && accountId.current) void refreshHistory();
    }
    updateRoute({ page: 'landing', mode: next });
  };
  const openDatasetInput = () => {
    if (mode !== 'demonstration') {
      ++requestNumber.current;
      setCurrentAnalysis(null);
      setBusy(false);
      setError('');
      if (accountId.current) void refreshHistory();
    }
    updateRoute({ page: 'input', mode: 'demonstration' });
  };

  return (
    <div className={premiumDashboard ? 'app-container premium-dashboard'
      : analyticsPage ? 'app-container business-analytics-shell' : 'app-container'}>
      <a className="skip-link" href="#page-content">Skip to main content</a>
      <Navbar activePage={activePage} setActivePage={navigate} isAuthenticated={isAuthenticated}
        guest={mode==='demonstration'&&guestDemo} mode={mode} onLogout={handleLogout} openMode={openMode}/>


      <main className="main-content" id="page-content" tabIndex={-1} key={accountBoundary} ref={main}>
      {error && <div role="alert" className="error-banner">{error} <button onClick={() => setError('')}>Dismiss</button></div>}
      {activePage!=='insights'&&!analyticsPage&&!forecastPage&&!recommendationPage&&!explanationPage&&!executiveReportPage&&<div className="shell-frame mode-selector"><label htmlFor="data-mode">Active data mode</label>
        <select id="data-mode" value={mode} onChange={e=>openMode(e.target.value as typeof mode)}>
          <option value="demonstration">Synthetic Demonstration Mode</option>
          <option value="research">Real-World Research Mode</option>
        </select>
      </div>}

        {executiveReportPage ? account ? <ExecutiveReport onManageDatasets={openDatasetInput} /> : <section className="page-wrapper">
          <h1>Executive Intelligence Report</h1>
          <p>Sign in to generate a report from your private datasets.</p>
          <button type="button" className="btn-primary" onClick={() => navigate('login')}>Sign In</button>
        </section>
        : explanationPage ? account ? <Explainability /> : <section className="page-wrapper">
          <h1>Explainability</h1>
          <p>Sign in to view saved explanations and held-out SHAP summaries.</p>
          <button type="button" className="btn-primary" onClick={() => navigate('login')}>Sign In</button>
        </section>
        : recommendationPage ? account
          ? <BusinessRecommendations assessments={history} onManageDatasets={openDatasetInput} onOpenAssessment={id => {
            const saved = history.find(item => item.id === id);
            if (!saved) return;
            handleSelectHistoryItem(saved, 'shap');
          }} />
          : <section className="page-wrapper analytics-workspace">
            <h1>Business Recommendations</h1>
            <p>Sign in to generate recommendations from your saved datasets.</p>
            <button type="button" className="btn-primary" onClick={() => navigate('login')}>Sign In</button>
          </section>
        : forecastPage ? account
          ? <PredictiveAnalytics onManageDatasets={openDatasetInput} />
          : <section className="page-wrapper analytics-workspace">
            <h1>Predictive Analytics</h1>
            <p>Sign in to check forecast readiness for your saved transaction datasets.</p>
            <button type="button" className="btn-primary" onClick={() => navigate('login')}>Sign In</button>
          </section>
        : analyticsPage ? account
          ? <BusinessAnalytics account={account.id} onManageDatasets={openDatasetInput} />
          : <section className="page-wrapper analytics-workspace">
            <h1>Business Analytics</h1>
            <p>Sign in to view analytics for your saved transaction datasets.</p>
            <button type="button" className="btn-primary" onClick={() => navigate('login')}>Sign In</button>
          </section>
        : activePage==='insights' ? account ? <FutureInsights authenticated/> : <section className="page-wrapper">
          <h1>Future Insights</h1><p>Sign in to manage your private monthly financial observations.</p>
          <button type="button" className="btn-primary" onClick={() => navigate('login')}>Sign In</button>
        </section>
        : activePage==='input' && !account ? <section className="page-wrapper">
          <h1>Business Inputs</h1><p>Sign in to analyze and save your business records.</p>
          <button type="button" className="btn-primary" onClick={() => navigate('login')}>Sign In</button>
        </section> : <>
        {!premiumDashboard && <div className="provenance-banner">{mode==='demonstration'?'Experiment A · Synthetic demonstration. Scores have no validated real-world interpretation.':'Experiment B · UCI Taiwanese Bankruptcy Prediction. Prospective early-warning performance remains unproven.'} {mode==='demonstration'&&guestDemo && 'Guest demo: sample profiles only; nothing is saved.'}</div>}
        {busy && <div role="status" className="provenance-banner">Running XGBoost and checking SHAP contributions…</div>}
        {mode==='research'&&activePage!=='login'&&activePage!=='signup'&&<ResearchWorkspace authenticated={isAuthenticated} onSignIn={()=>navigate('login')}/>}
        {mode==='demonstration'&&activePage === 'landing' && (
          <LandingPage
            setActivePage={navigate}
            onSelectPreset={handleSelectPreset}
          />
        )}

        {activePage === 'login' && (
          <Login
            destination={authDestination(route)}
            setActivePage={navigate}
            onLoginSuccess={handleLoginSuccess}
          />
        )}

        {activePage === 'signup' && (
          <Signup
            destination={authDestination(route)}
            setActivePage={navigate}
            onSignupSuccess={() => handleLoginSuccess()}
          />
        )}

        {mode==='demonstration'&&activePage === 'dashboard' && (
          <Dashboard
            currentAnalysis={currentAnalysis}
            history={history}
            authenticated={isAuthenticated}
            setActivePage={navigate}
            onSelectPreset={handleSelectPreset}
            onSelectHistoryItem={handleSelectHistoryItem}
          />
        )}

        {mode==='demonstration'&&activePage === 'input' && (
          <BusinessInputPage
            initialData={inputFormData}
            setActivePage={navigate}
            onSubmitAnalysis={handleSubmitAnalysis}
          />
        )}

        {mode==='demonstration'&&activePage === 'prediction' && (
          <PredictionResult
            result={currentAnalysis}
            setActivePage={navigate}
          />
        )}

        {mode==='demonstration'&&activePage === 'shap' && (
          <SHAPExplanation
            result={currentAnalysis}
            setActivePage={navigate}
          />
        )}

        {mode==='demonstration'&&activePage === 'recommendations' && (
          <Recommendations
            isGuest={!isAuthenticated}
            result={currentAnalysis}
            setActivePage={navigate}
          />
        )}

        {mode==='demonstration'&&activePage === 'reports' && (
          <Reports
            result={currentAnalysis}
            setActivePage={navigate}
          />
        )}

        {mode==='demonstration'&&activePage === 'diagnostics' && (
          <ModelDiagnostics
            setActivePage={navigate}
          />
        )}
        </>}
      </main>

      <Footer mode={executiveReportPage ? 'executive-report' : explanationPage ? 'explanations' : recommendationPage ? 'business-recommendations' : forecastPage ? 'forecast' : analyticsPage ? 'analytics' : activePage === 'insights' ? 'insights' : mode} />
    </div>
  );
}

export default App;

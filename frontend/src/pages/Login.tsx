import React, { useState } from 'react';
import { ActivePage, BusinessInput } from '../types/bizguard';
import { PRESET_PROFILES, signIn } from '../services/api';
import { PROJECT_TITLE } from '../projectTitle';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';

interface LoginProps {
  destination: string;
  setActivePage: (page: ActivePage) => void;
  onLoginSuccess: (preset?: BusinessInput) => void;
}

export const Login: React.FC<LoginProps> = ({ destination, setActivePage, onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setError('');
    try { await signIn(email, password); onLoginSuccess(); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  };

  return <div className="page-wrapper auth-layout">
    <section className="auth-intro">
      <button className="text-button" onClick={() => setActivePage('landing')}><ArrowLeft size={16} aria-hidden />Back to BizGuard AI</button>
      <span className="eyebrow">Private workspace</span>
      <h1>Sign in to BizGuard AI</h1>
      <p>Enter financial data, review model explanations and return to saved analyses.</p>
      <p className="auth-title">{PROJECT_TITLE}</p>
    </section>
    <section className="card auth-card" aria-label="Sign in form">
      <form onSubmit={handleFormSubmit} aria-describedby={error ? 'login-error' : undefined}>
        {error && <p id="login-error" role="alert" className="error-banner">{error}</p>}
        <div className="input-field-group">
          <label htmlFor="login-email">Email Address</label>
          <input id="login-email" autoComplete="email" type="email" className="form-control"
            value={email} onChange={event => setEmail(event.target.value)} required />
        </div>
        <div className="input-field-group">
          <label htmlFor="login-password">Password</label>
          <input id="login-password" autoComplete="current-password" type="password" className="form-control"
            value={password} onChange={event => setPassword(event.target.value)} required />
        </div>
        <button disabled={loading} aria-busy={loading} type="submit" className="btn-primary auth-submit">
          {loading ? 'Signing in…' : `Sign In to ${destination}`}
        </button>
      </form>
      <p className="auth-account">New to BizGuard AI? <button className="text-button" onClick={() => setActivePage('signup')}>Create Account</button></p>
      <div className="auth-demos">
        <h2>Explore a synthetic sample</h2>
        {PRESET_PROFILES.map(profile => <button key={profile.id} className="sample-link" onClick={() => onLoginSuccess(profile.data)}>
          <span>{profile.data.company_name}</span><ArrowUpRight size={15} aria-hidden />
        </button>)}
      </div>
    </section>
  </div>;
};

import React, { useState } from 'react';
import { signUp } from '../services/api';
import { ActivePage } from '../types/bizguard';
import { ArrowLeft } from 'lucide-react';

interface SignupProps {
  destination: string;
  setActivePage: (page: ActivePage) => void;
  onSignupSuccess: () => void;
}

export const Signup: React.FC<SignupProps> = ({ destination, setActivePage, onSignupSuccess }) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [org, setOrg] = useState('');
  const [password, setPassword] = useState('');

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setError('');
    try { await signUp(name, email, password, org); onSignupSuccess(); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  };

  return (
    <div className="page-wrapper auth-layout auth-layout-single">
      <div className="card auth-card">
        <button className="text-button" onClick={() => setActivePage('login')}><ArrowLeft size={16} aria-hidden />Back to Sign In</button>
        <div className="page-heading">
          <h1>Create BizGuard Account</h1>
          <p>Save private analyses and manage your monthly financial records.</p>
        </div>
        <form onSubmit={handleSubmit} aria-describedby={error ? 'signup-error' : undefined}>
          {error && <p id="signup-error" role="alert" className="error-banner">{error}</p>}
          <div className="input-field-group">
            <label htmlFor="signup-name">Full Name</label>
            <input id="signup-name" autoComplete="name" type="text" className="form-control" placeholder="Dr. / Analyst / Manager" value={name} onChange={e => setName(e.target.value)} required />
          </div>

          <div className="input-field-group">
            <label htmlFor="signup-email">Email Address</label>
            <input id="signup-email" autoComplete="email" type="email" className="form-control" placeholder="name@example.com" value={email} onChange={e => setEmail(e.target.value)} required />
          </div>

          <div className="input-field-group">
            <label htmlFor="signup-organization">Organization / University</label>
            <input id="signup-organization" autoComplete="organization" type="text" className="form-control" placeholder="Acme Inc. / CSE Dept" value={org} onChange={e => setOrg(e.target.value)} />
          </div>

          <div className="input-field-group">
            <label htmlFor="signup-password">Password</label>
            <input id="signup-password" autoComplete="new-password" minLength={12} maxLength={128} type="password" className="form-control" placeholder="Create a secure password" value={password} onChange={e => setPassword(e.target.value)} required />
          </div>

          <button disabled={loading} aria-busy={loading} type="submit" className="btn-primary auth-submit">
            {loading ? 'Creating account…' : `Create Account & Open ${destination}`}
          </button>
        </form>

        <div className="auth-account">
          Already have an account?{' '}
          <button onClick={() => setActivePage('login')} className="text-button">
            Sign In
          </button>
        </div>
      </div>
    </div>
  );
};

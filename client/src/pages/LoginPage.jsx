import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/useAuth.js';
import { roleHomePath } from '../components/roleRoutes.js';

function BrandMark() {
  return (
    <span className="login-brand-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none">
        <path d="M7 5.5h11l7 7V26H7V5.5Z" />
        <path d="M18 5.5v7h7M11 17h10M11 21h7" />
      </svg>
    </span>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export default function LoginPage() {
  const { user, ready, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (ready && user) {
    return <Navigate to={roleHomePath(user.role)} replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const authenticatedUser = await login(email, password);
      navigate(roleHomePath(authenticatedUser.role), { replace: true });
    } catch (loginError) {
      setError(loginError.message || 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-story" aria-label="About InfraDocs">
        <div className="login-brand">
          <BrandMark />
          <span>InfraDocs</span>
        </div>

        <div className="story-content">
          <p className="eyebrow">INFRASTRUCTURE DOCUMENT INTELLIGENCE</p>
          <h1>Clarity for every project document.</h1>
          <p className="story-description">
            A secure workspace for the specifications, decisions, and records
            that keep infrastructure projects moving.
          </p>

          <div className="story-divider" />
          <div className="story-points">
            <div className="story-point">
              <span className="point-number">01</span>
              <span>One trusted project library</span>
            </div>
            <div className="story-point">
              <span className="point-number">02</span>
              <span>Access shaped around your role</span>
            </div>
            <div className="story-point">
              <span className="point-number">03</span>
              <span>Built for infrastructure teams</span>
            </div>
          </div>
        </div>

        <div className="story-footer">
          <span>Secure project workspace</span>
          <span>© 2026 InfraDocs</span>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <div className="login-heading">
            <span className="login-overline">WELCOME BACK</span>
            <h2>Sign in to your workspace</h2>
            <p>Use your InfraDocs account to continue.</p>
          </div>

          <form className="login-form" onSubmit={handleSubmit}>
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              placeholder="name@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />

            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />

            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            {location.state?.notice && (
              <p className="form-notice" role="status">{location.state.notice}</p>
            )}

            <button className="button button-primary login-submit" type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="button-spinner" aria-hidden="true" />
                  Signing in…
                </>
              ) : (
                <>
                  Sign in
                  <span aria-hidden="true">→</span>
                </>
              )}
            </button>
          </form>

          <div className="login-security">
            <span className="security-lock" aria-hidden="true"><LockIcon /></span>
            <span>Your session is protected with secure, role-based access.</span>
          </div>

          <p className="login-help">
            Development demo accounts are documented in the project README.
          </p>
        </div>
        <div className="login-panel-footer">INFRADOCS · PROJECT KNOWLEDGE, IN CONTEXT</div>
      </section>
    </main>
  );
}

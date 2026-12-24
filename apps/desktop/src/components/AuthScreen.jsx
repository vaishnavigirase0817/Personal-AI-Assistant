import { useState } from 'react';
import {
  isFirebaseConfigured,
  isGoogleOAuthConfigured,
  mapFirebaseAuthError,
  missingFirebaseKeys,
  registerWithEmail,
  resetUserPassword,
  signInWithEmail,
  signInWithGoogle,
} from '../services/firebase.js';
import { AssistantCore } from './AssistantCore.jsx';

export function AuthScreen({ sessionNotice = '' }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register' | 'reset'
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  function switchMode(nextMode) {
    setMode(nextMode);
    setErrorMessage('');
    setSuccessMessage('');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    if (!isFirebaseConfigured) {
      setErrorMessage(
        'Firebase client configuration is missing. Copy apps/desktop/.env.example to apps/desktop/.env and fill in your Firebase project values.',
      );
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    if (mode === 'reset') {
      setIsSubmitting(true);
      try {
        await resetUserPassword(trimmedEmail);
        setSuccessMessage('Password reset instructions have been sent to your email.');
      } catch (error) {
        setErrorMessage(mapFirebaseAuthError(error));
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    if (mode === 'register') {
      if (!fullName.trim() || fullName.trim().length < 2) {
        setErrorMessage('Please enter your full name.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage('Password and confirmation password do not match.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (mode === 'register') {
        await registerWithEmail({
          fullName: fullName.trim(),
          email: trimmedEmail,
          password,
        });
      } else {
        await signInWithEmail({ email: trimmedEmail, password });
      }
    } catch (error) {
      setErrorMessage(mapFirebaseAuthError(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGoogleAuth() {
    setErrorMessage('');
    setSuccessMessage('');
    if (!isFirebaseConfigured) {
      setErrorMessage('Configure Firebase in apps/desktop/.env before signing in.');
      return;
    }

    const isFileProtocol = typeof window !== 'undefined' && window.location?.protocol === 'file:';
    const isElectronDesktop = Boolean(typeof window !== 'undefined' && window.desktopAPI?.startGoogleSignIn);
    if (isElectronDesktop && isFileProtocol && !isGoogleOAuthConfigured) {
      setErrorMessage(
        'Google Sign-In in packaged file:// builds requires VITE_GOOGLE_OAUTH_CLIENT_ID in apps/desktop/.env. You can sign in or create an account with Email & Password immediately.',
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await signInWithGoogle();
    } catch (error) {
      setErrorMessage(mapFirebaseAuthError(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="ambient-grid" aria-hidden="true" />

      <div className="auth-layout">
        <section className="auth-hero" aria-label="Assistant introduction">
          <AssistantCore status={isSubmitting ? 'Thinking' : 'Idle'} compact={false} />
          <div className="auth-hero__copy">
            <img
              src="./astrix-logo.png"
              alt="ASTRIX — Your Devices. Your Voice. Your Control."
              className="astrix-logo astrix-logo--auth"
            />
            <h1 className="sr-only">ASTRIX</h1>
            <p className="auth-hero__subtitle">
              AI-powered device automation platform. Sign in to choose Voice or Command mode and
              execute verified workflows on your authorized devices.
            </p>
          </div>
        </section>

        <section className="auth-card" aria-label="Authentication">
          <div className="auth-card__mobile-brand">
            <img
              src="./astrix-logo.png"
              alt="ASTRIX"
              className="astrix-logo astrix-logo--mobile"
            />
          </div>
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`auth-tab ${mode === 'login' ? 'auth-tab--active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={`auth-tab ${mode === 'register' ? 'auth-tab--active' : ''}`}
              onClick={() => switchMode('register')}
            >
              Create Account
            </button>
          </div>

          {!isFirebaseConfigured && (
            <div className="auth-alert auth-alert--warn" role="status">
              <strong>Firebase setup required:</strong> Add{' '}
              <code>{missingFirebaseKeys.join(', ')}</code> to <code>apps/desktop/.env</code> (see{' '}
              <code>apps/desktop/.env.example</code>).
            </div>
          )}

          {sessionNotice && (
            <div className="auth-alert auth-alert--warn" role="status">
              {sessionNotice}
            </div>
          )}

          {errorMessage && (
            <div className="auth-alert auth-alert--error" role="alert">
              {errorMessage}
            </div>
          )}

          {successMessage && (
            <div className="auth-alert auth-alert--success" role="status">
              {successMessage}
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            {mode === 'register' && (
              <label className="setting-field">
                <span className="setting-field__label">Full Name</span>
                <input
                  type="text"
                  className="setting-input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  autoComplete="name"
                  disabled={isSubmitting}
                />
              </label>
            )}

            <label className="setting-field">
              <span className="setting-field__label">Email Address</span>
              <input
                type="email"
                className="setting-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                disabled={isSubmitting}
              />
            </label>

            {mode !== 'reset' && (
              <label className="setting-field">
                <span className="setting-field__label">Password</span>
                <input
                  type="password"
                  className="setting-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  disabled={isSubmitting}
                />
              </label>
            )}

            {mode === 'register' && (
              <label className="setting-field">
                <span className="setting-field__label">Confirm Password</span>
                <input
                  type="password"
                  className="setting-input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  autoComplete="new-password"
                  disabled={isSubmitting}
                />
              </label>
            )}

            <button type="submit" className="primary-btn auth-submit" disabled={isSubmitting}>
              {isSubmitting
                ? 'Please wait...'
                : mode === 'register'
                  ? 'Create Account'
                  : mode === 'reset'
                    ? 'Send Reset Link'
                    : 'Sign In'}
            </button>
          </form>

          {mode !== 'reset' && (
            <>
              <div className="auth-divider">
                <span>or</span>
              </div>

              <button
                type="button"
                className="google-btn"
                onClick={handleGoogleAuth}
                disabled={isSubmitting}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>
            </>
          )}

          <div className="auth-links">
            {mode === 'login' ? (
              <button type="button" className="text-link" onClick={() => switchMode('reset')}>
                Forgot password?
              </button>
            ) : (
              <button type="button" className="text-link" onClick={() => switchMode('login')}>
                Back to Sign In
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

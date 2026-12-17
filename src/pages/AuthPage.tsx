import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import {
  registerWithEmail,
  requestPasswordReset,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/firebase.ts';
import { TruthLensLogo } from '../components/TruthLensLogo.tsx';

interface AuthPageProps {
  initialMode: 'login' | 'register';
  onNavigate: (path: string) => void;
}

type AuthMode = 'login' | 'register' | 'reset';

export function AuthPage({ initialMode, onNavigate }: AuthPageProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const mapAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed') {
      return 'Email sign-in is not enabled right now. Please continue with Google or browse as Guest.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
      return 'Incorrect email or password. Please try again.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'An account with this email address already exists.';
    }
    if (code === 'auth/weak-password') {
      return 'Password must be at least 8 characters long.';
    }
    if (code === 'auth/too-many-requests') {
      return 'Too many attempts. Please wait a few minutes before trying again.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return 'Sign-in window was closed before completing.';
    }
    return err instanceof Error ? err.message : 'Unable to complete sign-in.';
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await signInWithGoogle();
      onNavigate('/');
    } catch (err) {
      setErrorMsg(mapAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!email.trim()) {
      setErrorMsg('Please enter your email address.');
      return;
    }

    if (mode === 'register') {
      if (password.length < 8) {
        setErrorMsg('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Passwords do not match. Please re-enter both fields.');
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === 'reset') {
        await requestPasswordReset(email.trim());
        setInfoMsg('If an account exists for that email, a password reset link has been sent.');
      } else if (mode === 'register') {
        await registerWithEmail(email.trim(), password, displayName);
        setInfoMsg('Account created. A verification email has been sent to your inbox.');
        onNavigate('/');
      } else {
        await signInWithEmail(email.trim(), password);
        onNavigate('/');
      }
    } catch (err) {
      setErrorMsg(mapAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col justify-center px-4 py-10"
      style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text)' }}
    >
      <div className="max-w-md w-full mx-auto tl-enter space-y-5">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="text-left"
            aria-label="TruthLens Dashboard"
          >
            <TruthLensLogo size="md" label="TruthLens" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
            style={{ color: 'var(--tl-text-muted)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Dashboard</span>
          </button>
        </div>

        <div
          className="rounded-xl border p-6 sm:p-8 space-y-5"
          style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
        >
          {mode !== 'reset' && (
            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-lg border"
              style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="py-2 min-h-[38px] rounded-md text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: mode === 'login' ? 'var(--tl-surface)' : 'transparent',
                  color: mode === 'login' ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="py-2 min-h-[38px] rounded-md text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: mode === 'register' ? 'var(--tl-surface)' : 'transparent',
                  color: mode === 'register' ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                }}
              >
                Create Account
              </button>
            </div>
          )}

          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {mode === 'register'
                ? 'Create your account'
                : mode === 'reset'
                  ? 'Reset your password'
                  : 'Sign in to TruthLens'}
            </h1>
            <p className="mt-1 text-xs sm:text-sm" style={{ color: 'var(--tl-text-muted)' }}>
              {mode === 'register'
                ? 'Sync your verification history and saved reports across devices.'
                : mode === 'reset'
                  ? 'Enter your email address to receive a password reset link.'
                  : 'Access your saved verifications and preferences across devices.'}
            </p>
          </div>

          {mode !== 'reset' && (
            <div>
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 min-h-[42px] rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors hover:opacity-85 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                <span>Continue with Google</span>
              </button>

              <div className="relative my-5 flex items-center">
                <div className="flex-1 border-t" style={{ borderColor: 'var(--tl-border)' }} />
                <span className="px-3 text-xs" style={{ color: 'var(--tl-text-muted)' }}>
                  or with email
                </span>
                <div className="flex-1 border-t" style={{ borderColor: 'var(--tl-border)' }} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border p-3 text-xs flex items-start gap-2"
              style={{
                borderColor: 'var(--tl-contradict)',
                color: 'var(--tl-contradict)',
                backgroundColor: 'var(--tl-bg)',
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              className="rounded-lg border p-3 text-xs flex items-start gap-2"
              style={{
                borderColor: 'var(--tl-support)',
                color: 'var(--tl-support)',
                backgroundColor: 'var(--tl-bg)',
              }}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{infoMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User
                    className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--tl-text-muted)' }}
                    aria-hidden="true"
                  />
                  <input
                    id="auth-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    className="w-full pl-9 pr-3 py-2 min-h-[42px] rounded-lg border text-sm"
                    style={{
                      backgroundColor: 'var(--tl-bg)',
                      borderColor: 'var(--tl-border)',
                      color: 'var(--tl-text)',
                    }}
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--tl-text-muted)' }}
                  aria-hidden="true"
                />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full pl-9 pr-3 py-2 min-h-[42px] rounded-lg border text-sm"
                  style={{
                    backgroundColor: 'var(--tl-bg)',
                    borderColor: 'var(--tl-border)',
                    color: 'var(--tl-text)',
                  }}
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="auth-password" className="block text-xs font-medium">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setInfoMsg(null);
                        setMode('reset');
                      }}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--tl-text-muted)' }}
                    aria-hidden="true"
                  />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                    className="w-full pl-9 pr-10 py-2 min-h-[42px] rounded-lg border text-sm"
                    style={{
                      backgroundColor: 'var(--tl-bg)',
                      borderColor: 'var(--tl-border)',
                      color: 'var(--tl-text)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded"
                    style={{ color: 'var(--tl-text-muted)' }}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label htmlFor="auth-confirm-password" className="block text-xs font-medium mb-1.5">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--tl-text-muted)' }}
                    aria-hidden="true"
                  />
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full pl-9 pr-10 py-2 min-h-[42px] rounded-lg border text-sm"
                    style={{
                      backgroundColor: 'var(--tl-bg)',
                      borderColor: 'var(--tl-border)',
                      color: 'var(--tl-text)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded"
                    style={{ color: 'var(--tl-text-muted)' }}
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 min-h-[44px] rounded-lg text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              {busy
                ? 'Please wait...'
                : mode === 'register'
                  ? 'Create Account'
                  : mode === 'reset'
                    ? 'Send Reset Link'
                    : 'Sign In'}
            </button>
          </form>

          {mode === 'reset' && (
            <div
              className="pt-4 border-t text-xs flex items-center justify-between"
              style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text-muted)' }}
            >
              <span>Remembered your password?</span>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setInfoMsg(null);
                  setMode('login');
                }}
                className="font-semibold hover:underline"
                style={{ color: 'var(--tl-text)' }}
              >
                Back to Sign In
              </button>
            </div>
          )}

          <div
            className="pt-4 border-t"
            style={{ borderColor: 'var(--tl-border)' }}
          >
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="w-full py-2.5 px-4 min-h-[42px] rounded-lg border text-xs font-semibold transition-colors hover:opacity-85"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              Continue as Guest
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

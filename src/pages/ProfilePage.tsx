import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, MailCheck, Trash2 } from 'lucide-react';
import {
  authFetch,
  deleteFirebaseAccount,
  resendVerificationEmail,
  updateAuthDisplayName,
} from '../lib/firebase.ts';
import { useAuth } from '../context/AuthContext.tsx';

interface ProfilePageProps {
  onNavigate: (path: string) => void;
}

export function ProfilePage({ onNavigate }: ProfilePageProps) {
  const { profile, firebaseUser, refreshProfile, signOutUser } = useAuth();
  const [displayName, setDisplayName] = useState(
    profile?.displayName || firebaseUser?.displayName || '',
  );
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const cleanName = displayName.trim();
      await updateAuthDisplayName(cleanName);
      const resp = await authFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ displayName: cleanName || null }),
      });
      if (!resp.ok) throw new Error('Failed to update profile in database.');
      await refreshProfile();
      setMessage('Profile updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleResendVerification = async () => {
    setVerifying(true);
    setMessage(null);
    setError(null);
    try {
      await resendVerificationEmail();
      setMessage('Verification email sent. Check your inbox and reload after confirming.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification email.');
    } finally {
      setVerifying(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setError(null);
    try {
      const resp = await authFetch('/api/me', { method: 'DELETE' });
      if (!resp.ok) throw new Error('Failed to purge account records from database.');
      try {
        localStorage.removeItem('truthlens_demo_reports_v1');
        localStorage.removeItem('truthlens_cookie_consent');
        sessionStorage.removeItem('truthlens_quick_prefill');
      } catch {
        // Ignore storage access errors
      }
      try {
        await deleteFirebaseAccount();
      } catch {
        await signOutUser();
      }
      onNavigate('/');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Account deletion failed. You may need to sign in recently before deleting.',
      );
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-md border p-3 text-xs flex items-start gap-2"
          style={{
            backgroundColor: 'var(--tl-surface)',
            borderColor: 'var(--tl-contradict)',
            color: 'var(--tl-contradict)',
          }}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div
          role="status"
          className="rounded-md border p-3 text-xs flex items-start gap-2"
          style={{
            backgroundColor: 'var(--tl-surface)',
            borderColor: 'var(--tl-support)',
            color: 'var(--tl-support)',
          }}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{message}</span>
        </div>
      )}

      <section
        className="rounded-lg border p-6 space-y-4"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <h2 className="font-display text-base font-semibold">Account Identity</h2>

        <div
          className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs border-b pb-4"
          style={{ borderColor: 'var(--tl-border)' }}
        >
          <div>
            <p style={{ color: 'var(--tl-text-muted)' }}>Email Address</p>
            <p className="font-medium mt-0.5">{profile?.email || firebaseUser?.email}</p>
          </div>
          <div>
            <p style={{ color: 'var(--tl-text-muted)' }}>Role</p>
            <p className="font-mono uppercase mt-0.5">{profile?.role || 'analyst'}</p>
          </div>
          <div>
            <p style={{ color: 'var(--tl-text-muted)' }}>Email Verification</p>
            <div className="mt-0.5 flex items-center gap-3">
              <span className="font-medium">
                {firebaseUser?.emailVerified ? 'Verified' : 'Unverified'}
              </span>
              {!firebaseUser?.emailVerified && (
                <button
                  type="button"
                  disabled={verifying}
                  onClick={handleResendVerification}
                  className="inline-flex items-center gap-1 text-xs underline"
                  style={{ color: 'var(--tl-accent)' }}
                >
                  <MailCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{verifying ? 'Sending...' : 'Send verification'}</span>
                </button>
              )}
            </div>
          </div>
          <div>
            <p style={{ color: 'var(--tl-text-muted)' }}>Account Created</p>
            <p className="font-mono tabular-nums mt-0.5">
              {profile?.createdAt ? new Date(profile.createdAt).toLocaleDateString() : '—'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4 pt-2">
          <div>
            <label htmlFor="profile-display-name" className="block text-xs font-medium mb-1.5">
              Display Name
            </label>
            <input
              id="profile-display-name"
              type="text"
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Analyst display name"
              className="w-full max-w-md rounded-md border px-3 py-2 text-sm"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-md text-xs font-semibold disabled:opacity-50"
            style={{
              backgroundColor: 'var(--tl-accent)',
              color: 'var(--tl-accent-contrast)',
            }}
          >
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      </section>

      <section
        className="rounded-lg border p-6 space-y-3"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-contradict)' }}>
          Account &amp; Data Deletion
        </h2>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
          Deleting your account permanently removes your profile, saved verification reports, and
          account history.
        </p>

        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md border text-xs font-semibold"
            style={{ borderColor: 'var(--tl-contradict)', color: 'var(--tl-contradict)' }}
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Delete My Account</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              disabled={deleting}
              onClick={handleDeleteAccount}
              className="px-4 py-2 rounded-md text-xs font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--tl-contradict)' }}
            >
              {deleting ? 'Deleting Data...' : 'Confirm Permanent Deletion'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="px-4 py-2 rounded-md border text-xs font-medium"
              style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text)' }}
            >
              Cancel
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

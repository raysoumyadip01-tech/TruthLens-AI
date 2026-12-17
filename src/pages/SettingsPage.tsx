import React, { useState } from 'react';
import { CheckCircle2, LogIn, LogOut, ShieldCheck, Trash2 } from 'lucide-react';
import { useTheme } from '../context/ThemeContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { authFetch } from '../lib/firebase.ts';
import { clearDemoHistory, QUICK_PREFILL_STORAGE_KEY } from '../lib/demo-store.ts';
import type { ThemePreference } from '../types/truthlens.ts';

interface SettingsPageProps {
  isDemo?: boolean;
  onNavigate?: (path: string) => void;
}

const THEME_CARDS: Array<{
  id: ThemePreference;
  name: string;
  description: string;
  swatches: [string, string, string];
}> = [
  {
    id: 'light-professional',
    name: 'Warm Cream (Default)',
    description: 'Clean warm ivory canvas with crisp white cards and charcoal typography.',
    swatches: ['#F4F1E8', '#FFFFFF', '#25251F'],
  },
  {
    id: 'coffee',
    name: 'Warm Sand & Espresso',
    description: 'Soft parchment background paired with warm espresso accents.',
    swatches: ['#F4EDE2', '#FCF9F3', '#4C3322'],
  },
  {
    id: 'dark-forensic',
    name: 'Charcoal Dark',
    description: 'Low-glare dark workspace surfaces designed for low-light viewing.',
    swatches: ['#0F141C', '#18202C', '#E7E4DB'],
  },
  {
    id: 'system',
    name: 'System Default',
    description: 'Automatically follows your device light or dark mode setting.',
    swatches: ['#F4F1E8', '#0F141C', '#849184'],
  },
];

export function SettingsPage({ isDemo = false, onNavigate }: SettingsPageProps) {
  const { preference, setThemePreference } = useTheme();
  const { profile, firebaseUser, refreshProfile, signOutUser } = useAuth();
  const [cookiePref, setCookiePref] = useState<'essential' | 'preferences'>(() => {
    if (profile?.cookieConsent === 'preferences') return 'preferences';
    try {
      return localStorage.getItem('truthlens_cookie_consent') === 'preferences'
        ? 'preferences'
        : 'essential';
    } catch {
      return 'essential';
    }
  });
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const handleSelectTheme = async (theme: ThemePreference) => {
    setThemePreference(theme);
    setSavedMsg(null);
    if (isDemo || !firebaseUser) {
      setSavedMsg('Theme updated for this browser.');
      return;
    }

    try {
      await authFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ themePreference: theme }),
      });
      await refreshProfile();
      setSavedMsg('Theme preference saved to your account.');
    } catch {
      setSavedMsg('Theme applied locally.');
    }
  };

  const handleCookieUpdate = async (value: 'essential' | 'preferences') => {
    setCookiePref(value);
    try {
      localStorage.setItem('truthlens_cookie_consent', value);
    } catch {
      // Ignore storage failures
    }
    if (isDemo || !firebaseUser) {
      setSavedMsg('Privacy preference saved locally.');
      return;
    }

    try {
      await authFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ cookieConsent: value }),
      });
      setSavedMsg('Privacy preference updated.');
    } catch {
      setSavedMsg('Privacy preference saved locally.');
    }
  };

  const handleClearLocalData = () => {
    clearDemoHistory();
    try {
      localStorage.removeItem('truthlens_cookie_consent');
      sessionStorage.removeItem(QUICK_PREFILL_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
    setCookiePref('essential');
    setSavedMsg('All local browser reports and cached session preferences were cleared.');
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h2 className="font-display text-lg sm:text-xl font-semibold tracking-tight">Settings</h2>
        <p className="mt-0.5 text-xs sm:text-sm" style={{ color: 'var(--tl-text-muted)' }}>
          Manage your appearance, privacy preferences, and account access.
        </p>
      </div>

      {savedMsg && (
        <div
          role="status"
          className="rounded-xl border p-3.5 text-xs flex items-center gap-2"
          style={{
            backgroundColor: 'var(--tl-surface)',
            borderColor: 'var(--tl-support)',
            color: 'var(--tl-support)',
          }}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{savedMsg}</span>
        </div>
      )}

      <section
        className="rounded-xl border p-6 space-y-4"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div>
          <h3 className="font-display text-base font-semibold">Appearance</h3>
          <p className="mt-1 text-xs" style={{ color: 'var(--tl-text-muted)' }}>
            Choose your preferred workspace theme.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {THEME_CARDS.map((card) => {
            const active = preference === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => handleSelectTheme(card.id)}
                className="text-left rounded-xl border p-4 transition-colors"
                style={{
                  backgroundColor: active ? 'var(--tl-surface-elevated)' : 'var(--tl-bg)',
                  borderColor: active ? 'var(--tl-accent)' : 'var(--tl-border)',
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-display text-sm font-semibold">{card.name}</span>
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    {card.swatches.map((hex, i) => (
                      <span
                        key={i}
                        className="w-4 h-4 rounded border"
                        style={{ backgroundColor: hex, borderColor: 'var(--tl-border-strong)' }}
                      />
                    ))}
                  </div>
                </div>
                <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                  {card.description}
                </p>
                {active && (
                  <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--tl-text)' }}>
                    Active
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section
        className="rounded-xl border p-6 space-y-4"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div>
          <h3 className="font-display text-base font-semibold">Account &amp; Sync</h3>
          <p className="mt-1 text-xs" style={{ color: 'var(--tl-text-muted)' }}>
            {firebaseUser
              ? `Signed in as ${profile?.email || firebaseUser.email}.`
              : 'You are currently using TruthLens in Guest Mode.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {firebaseUser ? (
            <>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('/profile')}
                  className="px-4 py-2 min-h-[40px] rounded-lg border text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--tl-bg)',
                    borderColor: 'var(--tl-border)',
                    color: 'var(--tl-text)',
                  }}
                >
                  Manage Profile
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  await signOutUser();
                  onNavigate?.('/');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-contradict)',
                }}
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate?.('/login')}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg text-xs font-semibold"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign In or Create Account</span>
            </button>
          )}
        </div>
      </section>

      <section
        className="rounded-xl border p-6 space-y-4"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div>
          <h3 className="font-display text-base font-semibold">Storage &amp; Privacy</h3>
          <p className="mt-1 text-xs" style={{ color: 'var(--tl-text-muted)' }}>
            Control optional preference storage beyond essential functionality.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => handleCookieUpdate('essential')}
            className="px-4 py-2 min-h-[40px] rounded-lg border text-xs font-medium"
            style={{
              backgroundColor:
                cookiePref === 'essential' ? 'var(--tl-surface-elevated)' : 'var(--tl-bg)',
              borderColor: cookiePref === 'essential' ? 'var(--tl-accent)' : 'var(--tl-border)',
            }}
          >
            Essential Storage Only
          </button>
          <button
            type="button"
            onClick={() => handleCookieUpdate('preferences')}
            className="px-4 py-2 min-h-[40px] rounded-lg border text-xs font-medium"
            style={{
              backgroundColor:
                cookiePref === 'preferences' ? 'var(--tl-surface-elevated)' : 'var(--tl-bg)',
              borderColor: cookiePref === 'preferences' ? 'var(--tl-accent)' : 'var(--tl-border)',
            }}
          >
            Essential &amp; Theme Preferences
          </button>
          <button
            type="button"
            onClick={handleClearLocalData}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border text-xs font-medium"
            style={{
              backgroundColor: 'var(--tl-bg)',
              borderColor: 'var(--tl-border)',
              color: 'var(--tl-contradict)',
            }}
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear Local Data</span>
          </button>
        </div>
      </section>

      <section
        className="rounded-xl border p-6 space-y-3"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <h3 className="font-display text-base font-semibold">How Your Data Is Handled</h3>
        </div>
        <ul className="space-y-2 text-xs leading-relaxed list-disc pl-5" style={{ color: 'var(--tl-text-muted)' }}>
          <li>
            In Guest Mode, verification reports stay stored only in your browser&apos;s local storage
            and can be cleared anytime from History.
          </li>
          <li>
            When signed in, your saved reports and history stay private to your account.
          </li>
          <li>
            Uploaded photos, videos, and audio files are inspected securely and are never made
            public.
          </li>
        </ul>
      </section>
    </div>
  );
}

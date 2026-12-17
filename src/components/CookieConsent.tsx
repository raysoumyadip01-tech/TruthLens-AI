import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { useAuth } from '../context/AuthContext.tsx';

const COOKIE_KEY = 'truthlens_cookie_consent';

export function CookieConsent({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { firebaseUser } = useAuth();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(COOKIE_KEY);
      if (!saved) {
        const timer = setTimeout(() => setVisible(true), 600);
        return () => clearTimeout(timer);
      }
    } catch {
      // Ignore storage failures
    }
    return undefined;
  }, []);

  if (!visible) return null;

  const saveConsent = async (value: 'essential' | 'preferences') => {
    try {
      localStorage.setItem(COOKIE_KEY, value);
    } catch {
      // Ignore storage failures
    }
    setVisible(false);

    if (firebaseUser) {
      try {
        await authFetch('/api/me', {
          method: 'PATCH',
          body: JSON.stringify({ cookieConsent: value }),
        });
      } catch {
        // Non-blocking
      }
    }
  };

  return (
    <aside
      aria-label="Cookie and storage preferences"
      className="fixed bottom-16 md:bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-40 rounded-xl border p-4 shadow-lg"
      style={{
        backgroundColor: 'var(--tl-surface)',
        borderColor: 'var(--tl-border)',
        color: 'var(--tl-text)',
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold font-display">Privacy &amp; Storage Notice</p>
        <button
          type="button"
          onClick={() => saveConsent('essential')}
          aria-label="Dismiss privacy notice"
          title="Dismiss"
          className="p-1 rounded-md transition-opacity hover:opacity-80 shrink-0"
          style={{ color: 'var(--tl-text-muted)' }}
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
        TruthLens uses strictly necessary browser storage for authentication state and theme
        preferences. Review our{' '}
        <button
          type="button"
          onClick={() => onNavigate('/privacy')}
          className="underline font-medium hover:opacity-80"
          style={{ color: 'var(--tl-accent)' }}
        >
          Privacy Policy
        </button>
        .
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => saveConsent('preferences')}
          className="px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
          style={{
            backgroundColor: 'var(--tl-accent)',
            color: 'var(--tl-accent-contrast)',
          }}
        >
          Accept Essential &amp; Preferences
        </button>
        <button
          type="button"
          onClick={() => saveConsent('essential')}
          className="px-3 py-1.5 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 transition-colors"
          style={{
            borderColor: 'var(--tl-border)',
            color: 'var(--tl-text)',
          }}
        >
          Essential Only
        </button>
      </div>
    </aside>
  );
}

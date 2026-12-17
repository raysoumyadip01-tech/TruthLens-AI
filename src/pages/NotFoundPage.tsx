import React from 'react';
import { TruthLensLogo } from '../components/TruthLensLogo.tsx';

export function NotFoundPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  return (
    <div
      className="min-h-screen flex items-center justify-center px-4"
      style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text)' }}
    >
      <div
        className="max-w-md w-full rounded-xl border p-8 text-center"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div className="flex justify-center mb-4">
          <TruthLensLogo size="md" />
        </div>
        <p className="font-mono text-xs" style={{ color: 'var(--tl-accent)' }}>
          404
        </p>
        <h1 className="font-display text-2xl font-bold mt-2">Page not found</h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--tl-text-muted)' }}>
          The requested investigation route or document does not exist.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="px-4 py-2 rounded-md text-xs font-semibold"
            style={{ backgroundColor: 'var(--tl-accent)', color: 'var(--tl-accent-contrast)' }}
          >
            Return Home
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/dashboard')}
            className="px-4 py-2 rounded-md border text-xs font-medium"
            style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text)' }}
          >
            Go to Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}

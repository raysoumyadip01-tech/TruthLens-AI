import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { TruthLensLogo } from '../components/TruthLensLogo.tsx';

interface LegalPageProps {
  type: 'privacy' | 'terms';
  onNavigate: (path: string) => void;
}

export function LegalPage({ type, onNavigate }: LegalPageProps) {
  return (
    <div
      className="min-h-screen px-4 sm:px-8 py-12"
      style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text)' }}
    >
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between gap-4 mb-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="text-left"
            aria-label="TruthLens Home"
          >
            <TruthLensLogo size="sm" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
            style={{ color: 'var(--tl-text-muted)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back Home</span>
          </button>
        </div>

        <article
          className="rounded-lg border p-6 sm:p-10 space-y-6"
          style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
        >
          {type === 'privacy' ? (
            <>
              <header className="border-b pb-4" style={{ borderColor: 'var(--tl-border)' }}>
                <h1 className="font-display text-2xl font-bold">Privacy Policy</h1>
                <p className="text-xs mt-1" style={{ color: 'var(--tl-text-muted)' }}>
                  Last updated: December 2026
                </p>
              </header>

              <section className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-text)' }}>
                  1. Data Minimization &amp; Collection
                </h2>
                <p>
                  TruthLens collects only the account fields required to authenticate your
                  workspace (Firebase Authentication UID, email address, optional display name, and
                  theme preference) together with investigation reports you choose to save.
                </p>
              </section>

              <section className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-text)' }}>
                  2. Media, Claim &amp; External Provider Processing
                </h2>
                <p>
                  Uploaded image, video, and audio files are validated in server memory for format
                  and file integrity, and processed ephemerally. When external media-authenticity or live
                  web-verification services are enabled on the server, submitted media or extracted
                  queries may be sent to those configured verification providers solely to analyze
                  your upload. Any temporary files created during processing
                  are immediately removed after the check finishes, and uploaded media is never used
                  to train models on this platform.
                </p>
              </section>

              <section className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-text)' }}>
                  3. Browser Storage &amp; Guest Mode
                </h2>
                <p>
                  In Guest Mode, verification reports are stored locally in your browser
                  (&ldquo;truthlens_demo_reports_v1&rdquo;) alongside optional theme and storage
                  preferences (&ldquo;truthlens_theme_pref&rdquo;, &ldquo;truthlens_cookie_consent&rdquo;)
                  and transient scan prefill data in session storage. You can erase all local
                  browser data anytime from Settings or History.
                </p>
              </section>

              <section className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-text)' }}>
                  4. User Access Control &amp; Deletion
                </h2>
                <p>
                  Investigation reports, extracted claims, and evidence archives are strictly
                  isolated per user account. You may delete individual reports or permanently purge
                  your entire account and all associated records at any time from your Profile page.
                </p>
              </section>
            </>
          ) : (
            <>
              <header className="border-b pb-4" style={{ borderColor: 'var(--tl-border)' }}>
                <h1 className="font-display text-2xl font-bold">Terms and Conditions</h1>
                <p className="text-xs mt-1" style={{ color: 'var(--tl-text-muted)' }}>
                  Last updated: December 2026
                </p>
              </header>

              <section className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-text)' }}>
                  1. Decision-Support Scope
                </h2>
                <p>
                  TruthLens provides investigative assistance, evidence retrieval, and optional ML
                  model diagnostics. Automated outputs and NLI comparisons are not absolute proof
                  and must not replace independent editorial or legal verification of primary
                  sources.
                </p>
              </section>

              <section className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-text)' }}>
                  2. Acceptable Use
                </h2>
                <p>
                  You agree not to submit unlawful content, attempt unauthorized cross-account
                  access, bypass upload limits, or probe internal network endpoints through the URL
                  verification fields.
                </p>
              </section>

              <section className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                <h2 className="font-display text-base font-semibold" style={{ color: 'var(--tl-text)' }}>
                  3. Model Limitations
                </h2>
                <p>
                  When an automated authenticity check cannot be completed with certainty, TruthLens
                  displays &ldquo;Unable to verify&rdquo; rather than generating simulated predictions.
                </p>
              </section>
            </>
          )}
        </article>
      </div>
    </div>
  );
}

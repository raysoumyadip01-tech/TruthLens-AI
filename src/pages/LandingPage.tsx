import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Languages,
  Mic,
  ShieldAlert,
  Video,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { QUICK_PREFILL_STORAGE_KEY } from '../lib/demo-store.ts';
import { SUPPORTED_LANGUAGES } from '../lib/languages.ts';
import type { ThemePreference } from '../types/truthlens.ts';
import { TruthLensLogo } from '../components/TruthLensLogo.tsx';

interface LandingPageProps {
  onNavigate: (path: string) => void;
}

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'light-professional', label: 'Cream & Green (Light)' },
  { value: 'dark-forensic', label: 'Dark Forensic' },
  { value: 'coffee', label: 'Coffee' },
  { value: 'system', label: 'System' },
];

const HERO_SAMPLES = [
  {
    label: 'English',
    resultLanguage: 'match',
    text: 'NASA confirmed in an official 2024 press release that Earth will experience six consecutive days of total darkness in December.',
  },
  {
    label: 'বাংলা',
    resultLanguage: 'bn',
    text: 'হাওড়া ব্রিজ (রবীন্দ্র সেতু) হুগলি নদীর উপর অবস্থিত এবং এটি কলকাতা ও হাওড়া শহরকে যুক্ত করেছে।',
  },
  {
    label: 'हिन्दी',
    resultLanguage: 'hi',
    text: 'नासा ने आधिकारिक घोषणा की है कि इस दिसंबर में पृथ्वी पर लगातार छह दिनों तक पूरा अंधेरा रहेगा।',
  },
  {
    label: 'Mixed',
    resultLanguage: 'en',
    text: 'Kya sach mein alkaline water peene se 2 weeks mein kidney disease aur aging theek ho jati hai? WHO ne bhi endorse kiya hai.',
  },
];

export function LandingPage({ onNavigate }: LandingPageProps) {
  const { firebaseUser } = useAuth();
  const { preference, setThemePreference } = useTheme();
  const base = firebaseUser ? '' : '/demo';

  const [quickText, setQuickText] = useState(HERO_SAMPLES[0].text);
  const [quickLang, setQuickLang] = useState('match');

  const launchQuickCheck = (autoSubmit = false) => {
    try {
      sessionStorage.setItem(
        QUICK_PREFILL_STORAGE_KEY,
        JSON.stringify({
          content: quickText.trim(),
          resultLanguage: quickLang,
          autoSubmit: autoSubmit && quickText.trim().length >= 12,
        }),
      );
    } catch {
      // Ignore storage failures safely
    }
    onNavigate(`${base}/scanner/text`);
  };

  return (
    <div
      className="min-h-screen flex flex-col overflow-x-clip"
      style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text)' }}
    >
      {/* 3-Zone Top Bar */}
      <header
        className="border-b px-4 sm:px-8 py-4"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="text-left whitespace-nowrap shrink-0"
            aria-label="TruthLens AI Home"
          >
            <TruthLensLogo size="md" />
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
            style={{ color: 'var(--tl-text-muted)' }}
          >
            <a href="#checkers" className="hover:underline whitespace-nowrap shrink-0">
              Checkers
            </a>
            <a href="#languages" className="hover:underline whitespace-nowrap shrink-0">
              Languages
            </a>
            <button
              type="button"
              onClick={() => onNavigate('/demo')}
              className="hover:underline whitespace-nowrap shrink-0"
            >
              Demo
            </button>
            <button
              type="button"
              onClick={() => onNavigate(firebaseUser ? '/dashboard' : '/login')}
              className="hover:underline whitespace-nowrap shrink-0"
            >
              {firebaseUser ? 'Dashboard' : 'Sign In'}
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => onNavigate(firebaseUser ? '/dashboard' : '/demo')}
              className="px-4 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              {firebaseUser ? 'Open Workspace' : 'Try Live Demo'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Asymmetric Editorial Hero + Live Quick-Check Launcher */}
        <section className="px-4 sm:px-8 pt-12 pb-16 lg:pt-20 lg:pb-20">
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center tl-enter">
              <p
                className="text-xs font-semibold tracking-wide mb-4"
                style={{ color: 'var(--tl-accent)' }}
              >
                Investigate · Verify · Explain · Protect
              </p>
              <h1
                className="font-display font-bold tracking-tight leading-[1.08] max-w-xl"
                style={{ fontSize: 'clamp(2.35rem, 4.3vw, 3.65rem)', textWrap: 'balance' }}
              >
                Not sure it&apos;s true? Let&apos;s find out.
              </h1>
              <p
                className="mt-5 text-base sm:text-lg leading-relaxed max-w-lg"
                style={{ color: 'var(--tl-text-muted)' }}
              >
                Check news, photos, videos and audio in one place — with clear source proof in
                English, Bengali, Hindi, and more.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onNavigate('/demo')}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-md text-sm font-semibold whitespace-nowrap shrink-0 transition-transform hover:-translate-y-0.5"
                  style={{
                    backgroundColor: 'var(--tl-accent)',
                    color: 'var(--tl-accent-contrast)',
                  }}
                >
                  <span>Try Live Demo</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(firebaseUser ? '/dashboard' : '/login')}
                  className="px-5 py-3 rounded-md border text-sm font-medium whitespace-nowrap shrink-0 transition-colors hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                    color: 'var(--tl-text)',
                  }}
                >
                  {firebaseUser ? 'Open Account Workspace' : 'Sign In for Cloud History'}
                </button>
              </div>

              <p
                className="mt-6 text-xs flex flex-wrap items-center gap-2"
                style={{ color: 'var(--tl-text-muted)' }}
              >
                <span>No login required for demo</span>
                <span aria-hidden="true">·</span>
                <span>Original text preserved</span>
                <span aria-hidden="true">·</span>
                <span>Cited source links</span>
              </p>
            </div>

            {/* Interactive Quick Check Card */}
            <div className="lg:col-span-6 flex">
              <div
                className="w-full rounded-xl border p-6 sm:p-7 flex flex-col justify-between gap-5 tl-enter"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                }}
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-semibold">
                        Quick Claim &amp; News Check
                      </h2>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--tl-text-muted)' }}>
                        Paste a claim or pick a language sample to verify with real sources.
                      </p>
                    </div>
                    <div
                      className="flex flex-wrap items-center gap-1 p-1 rounded-md border"
                      style={{
                        backgroundColor: 'var(--tl-bg)',
                        borderColor: 'var(--tl-border)',
                      }}
                    >
                      {HERO_SAMPLES.map((sample) => {
                        const active = quickText === sample.text;
                        return (
                          <button
                            key={sample.label}
                            type="button"
                            onClick={() => {
                              setQuickText(sample.text);
                              setQuickLang(sample.resultLanguage);
                            }}
                            className="px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                            style={{
                              backgroundColor: active ? 'var(--tl-surface)' : 'transparent',
                              color: active ? 'var(--tl-accent)' : 'var(--tl-text-muted)',
                            }}
                          >
                            {sample.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="hero-quick-claim" className="sr-only">
                      Paste a news headline or claim to check
                    </label>
                    <textarea
                      id="hero-quick-claim"
                      rows={4}
                      value={quickText}
                      onChange={(e) => setQuickText(e.target.value)}
                      placeholder="Paste text in English, বাংলা, हिन्दी, or any supported language..."
                      className="w-full rounded-lg border px-3.5 py-3 text-sm leading-relaxed"
                      style={{
                        backgroundColor: 'var(--tl-bg)',
                        borderColor: 'var(--tl-border)',
                        color: 'var(--tl-text)',
                      }}
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: 'var(--tl-border)' }}>
                  <div className="flex items-center gap-2 min-w-0">
                    <label
                      htmlFor="hero-result-lang"
                      className="text-xs whitespace-nowrap"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      Explain in:
                    </label>
                    <select
                      id="hero-result-lang"
                      value={quickLang}
                      onChange={(e) => setQuickLang(e.target.value)}
                      className="rounded-md border px-2.5 py-1.5 text-xs min-w-0"
                      style={{
                        backgroundColor: 'var(--tl-bg)',
                        borderColor: 'var(--tl-border)',
                        color: 'var(--tl-text)',
                      }}
                    >
                      <option value="match">Match input language</option>
                      {SUPPORTED_LANGUAGES.slice(0, 8).map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} {lang.nativeName !== lang.name ? `(${lang.nativeName})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => launchQuickCheck(true)}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--tl-accent)',
                      color: 'var(--tl-accent-contrast)',
                    }}
                  >
                    <span>Verify This Claim</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Asymmetric 4-Checker Bento Grid */}
        <section id="checkers" className="px-4 sm:px-8 pb-20">
          <div className="max-w-6xl mx-auto space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight">
                  Four simple ways to verify what you see and hear
                </h2>
                <p className="mt-1 text-sm" style={{ color: 'var(--tl-text-muted)' }}>
                  Choose what you want to check — every scan saves to your history with source
                  links.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate(`${base}/evidence`)}
                className="text-xs font-semibold hover:underline whitespace-nowrap shrink-0"
                style={{ color: 'var(--tl-accent)' }}
              >
                Open Source Explorer
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Featured 01: News & Text */}
              <button
                type="button"
                onClick={() => onNavigate(`${base}/scanner/text`)}
                className="lg:col-span-7 tl-card group text-left rounded-xl border p-6 sm:p-7 flex flex-col justify-between gap-6"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                }}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <span
                      className="text-xs font-mono font-medium"
                      style={{ color: 'var(--tl-accent)' }}
                    >
                      01 · Multilingual Fact Verification
                    </span>
                    <div
                      className="p-2.5 rounded-lg border"
                      style={{
                        backgroundColor: 'var(--tl-surface-elevated)',
                        borderColor: 'var(--tl-border)',
                        color: 'var(--tl-accent)',
                      }}
                    >
                      <FileText className="w-5 h-5" aria-hidden="true" />
                    </div>
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-bold">News &amp; Text Checker</h3>
                    <p
                      className="mt-2 text-sm leading-relaxed max-w-xl"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      Paste a viral message, headline, or article link in English, বাংলা, हिन्दी,
                      or mixed language. TruthLens detects the language, keeps your original words
                      untouched, and compares statements against real encyclopedic and research
                      references.
                    </p>
                  </div>
                </div>

                <div
                  className="pt-4 border-t flex items-center justify-between text-xs font-semibold"
                  style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-accent)' }}
                >
                  <span>Check News or Text</span>
                  <ArrowRight
                    className="w-4 h-4 transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </div>
              </button>

              {/* 02: Photos */}
              <button
                type="button"
                onClick={() => onNavigate(`${base}/scanner/image`)}
                className="lg:col-span-5 tl-card group text-left rounded-xl border p-6 sm:p-7 flex flex-col justify-between gap-6"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                }}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <span
                      className="text-xs font-mono font-medium"
                      style={{ color: 'var(--tl-accent)' }}
                    >
                      02 · JPG, PNG &amp; WebP
                    </span>
                    <div
                      className="p-2.5 rounded-lg border"
                      style={{
                        backgroundColor: 'var(--tl-surface-elevated)',
                        borderColor: 'var(--tl-border)',
                        color: 'var(--tl-accent)',
                      }}
                    >
                      <ImageIcon className="w-5 h-5" aria-hidden="true" />
                    </div>
                  </div>
                  <div>
                    <h3 className="font-display text-lg font-bold">Photo Check</h3>
                    <p
                      className="mt-2 text-sm leading-relaxed"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      Verify image file integrity and check the story or caption claimed about the
                      picture in your chosen language.
                    </p>
                  </div>
                </div>

                <div
                  className="pt-4 border-t flex items-center justify-between text-xs font-semibold"
                  style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-accent)' }}
                >
                  <span>Check a Photo</span>
                  <ArrowRight
                    className="w-4 h-4 transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </div>
              </button>

              {/* 03: Videos */}
              <button
                type="button"
                onClick={() => onNavigate(`${base}/scanner/video`)}
                className="lg:col-span-6 tl-card group text-left rounded-xl border p-6 flex flex-col justify-between gap-5"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                }}
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <span
                      className="text-xs font-mono font-medium"
                      style={{ color: 'var(--tl-accent)' }}
                    >
                      03 · MP4, WebM, MOV &amp; AVI
                    </span>
                    <h3 className="font-display text-lg font-bold mt-1.5">Video Check</h3>
                    <p
                      className="mt-1.5 text-sm leading-relaxed"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      Inspect uploaded video files and fact-check the captions or claims shared
                      alongside the clip.
                    </p>
                  </div>
                  <div
                    className="p-2.5 rounded-lg border shrink-0"
                    style={{
                      backgroundColor: 'var(--tl-surface-elevated)',
                      borderColor: 'var(--tl-border)',
                      color: 'var(--tl-accent)',
                    }}
                  >
                    <Video className="w-5 h-5" aria-hidden="true" />
                  </div>
                </div>

                <div
                  className="pt-3 border-t flex items-center justify-between text-xs font-semibold"
                  style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-accent)' }}
                >
                  <span>Check a Video</span>
                  <ArrowRight
                    className="w-4 h-4 transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </div>
              </button>

              {/* 04: Voice & Audio */}
              <button
                type="button"
                onClick={() => onNavigate(`${base}/scanner/audio`)}
                className="lg:col-span-6 tl-card group text-left rounded-xl border p-6 flex flex-col justify-between gap-5"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                }}
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <span
                      className="text-xs font-mono font-medium"
                      style={{ color: 'var(--tl-accent)' }}
                    >
                      04 · WAV, MP3, OGG &amp; FLAC
                    </span>
                    <h3 className="font-display text-lg font-bold mt-1.5">Voice &amp; Audio</h3>
                    <p
                      className="mt-1.5 text-sm leading-relaxed"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      Verify audio recordings and inspect quoted speech claims with linked sources.
                    </p>
                  </div>
                  <div
                    className="p-2.5 rounded-lg border shrink-0"
                    style={{
                      backgroundColor: 'var(--tl-surface-elevated)',
                      borderColor: 'var(--tl-border)',
                      color: 'var(--tl-accent)',
                    }}
                  >
                    <Mic className="w-5 h-5" aria-hidden="true" />
                  </div>
                </div>

                <div
                  className="pt-3 border-t flex items-center justify-between text-xs font-semibold"
                  style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-accent)' }}
                >
                  <span>Check Voice or Audio</span>
                  <ArrowRight
                    className="w-4 h-4 transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </div>
              </button>
            </div>
          </div>
        </section>

        {/* Clear Proof Explanation + Multilingual Transparency Section */}
        <section id="languages" className="px-4 sm:px-8 pb-20">
          <div
            className="max-w-6xl mx-auto rounded-xl border p-6 sm:p-8 space-y-8"
            style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
          >
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
                  Clear reasons, real sources, and your language
                </h2>
                <p className="mt-1 text-sm" style={{ color: 'var(--tl-text-muted)' }}>
                  Instead of a confusing score, every report explains what evidence supports or
                  contradicts a claim.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/demo')}
                className="px-4 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--tl-accent)',
                  color: 'var(--tl-accent-contrast)',
                }}
              >
                Open Demo Workspace
              </button>
            </div>

            <div
              className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-6 border-t"
              style={{ borderColor: 'var(--tl-border)' }}
            >
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--tl-support)' }}
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-sm font-semibold">Why It Looks True</h3>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                  Direct matches found in trusted public references with clickable source links.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <XCircle
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--tl-contradict)' }}
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-sm font-semibold">Why It Looks False</h3>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                  Clear contradictions where dates, official announcements, or science disagree.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--tl-unverified)' }}
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-sm font-semibold">Why It Is Suspicious</h3>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                  Missing context, unverified wording, or honest notes when a model is unavailable.
                </p>
              </div>
            </div>

            <div
              className="pt-6 border-t flex flex-col md:flex-row md:items-center justify-between gap-4"
              style={{ borderColor: 'var(--tl-border)' }}
            >
              <div className="flex items-start gap-2.5">
                <Languages
                  className="w-4 h-4 shrink-0 mt-0.5"
                  style={{ color: 'var(--tl-accent)' }}
                  aria-hidden="true"
                />
                <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                  <strong style={{ color: 'var(--tl-text)' }}>Built for multilingual checks:</strong>{' '}
                  English, Bengali (বাংলা), Hindi (हिन्दी), Spanish, French, German, Arabic, Tamil,
                  Telugu, and mixed regional text — with original wording preserved and any fallback
                  translation labeled transparently.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer
        className="border-t px-4 sm:px-8 py-6"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <TruthLensLogo size="sm" />
            <span className="text-xs" style={{ color: 'var(--tl-text-muted)' }}>
              · Investigate. Verify. Explain. Protect.
            </span>
          </div>

          <div
            className="flex flex-wrap items-center gap-5 text-xs"
            style={{ color: 'var(--tl-text-muted)' }}
          >
            <button type="button" onClick={() => onNavigate('/demo')} className="hover:underline">
              Demo
            </button>
            <button type="button" onClick={() => onNavigate('/privacy')} className="hover:underline">
              Privacy
            </button>
            <button type="button" onClick={() => onNavigate('/terms')} className="hover:underline">
              Terms
            </button>
            <div className="flex items-center gap-2">
              <label htmlFor="footer-theme-select" className="whitespace-nowrap">
                Theme:
              </label>
              <select
                id="footer-theme-select"
                value={preference}
                onChange={(e) => setThemePreference(e.target.value as ThemePreference)}
                className="px-2 py-1 rounded border text-xs"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                {THEME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

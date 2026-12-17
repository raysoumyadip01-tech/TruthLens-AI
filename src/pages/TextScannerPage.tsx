import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Languages, Loader2 } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { QUICK_PREFILL_STORAGE_KEY, saveDemoInvestigation } from '../lib/demo-store.ts';
import { detectScriptAndLanguageHint, SUPPORTED_LANGUAGES } from '../lib/languages.ts';
import { sanitizeUserFacingProse } from '../lib/text-format.ts';
import type { InvestigationDetail } from '../types/truthlens.ts';
import { ProofExplanationView } from '../components/ProofExplanationView.tsx';

interface TextScannerPageProps {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}

const QUICK_EXAMPLES = [
  {
    label: 'English Claim',
    inputLanguage: 'auto',
    resultLanguage: 'match',
    text: 'NASA confirmed in an official 2024 press release that Earth will experience six consecutive days of total darkness in December due to a solar storm.',
  },
  {
    label: 'বাংলা',
    inputLanguage: 'auto',
    resultLanguage: 'bn',
    text: 'হাওড়া ব্রিজ (রবীন্দ্র সেতু) হুগলি নদীর উপর অবস্থিত এবং এটি কলকাতা ও হাওড়া শহরকে যুক্ত করেছে।',
  },
  {
    label: 'हिन्दी',
    inputLanguage: 'auto',
    resultLanguage: 'hi',
    text: 'नासा ने आधिकारिक घोषणा की है कि इस दिसंबर में पृथ्वी पर लगातार छह दिनों तक पूरा अंधेरा रहेगा।',
  },
  {
    label: 'Mixed',
    inputLanguage: 'auto',
    resultLanguage: 'en',
    text: 'Kya sach mein alkaline water peene se 2 weeks mein kidney disease aur aging theek ho jati hai? WHO ne bhi endorse kiya hai.',
  },
];

export function TextScannerPage({ isDemo = false, onNavigate }: TextScannerPageProps) {
  const [content, setContent] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [inputLanguage, setInputLanguage] = useState('auto');
  const [resultLanguage, setResultLanguage] = useState('match');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InvestigationDetail | null>(null);
  const prefillHandledRef = useRef(false);

  const base = isDemo ? '/demo' : '';
  const liveHint = useMemo(() => detectScriptAndLanguageHint(content), [content]);

  const executeCheck = useCallback(
    async (payload: {
      text: string;
      url: string;
      inLang: string;
      outLang: string;
    }) => {
      setError(null);
      setResult(null);
      if (payload.text.trim().length < 12) {
        setError('Please enter at least 12 characters to check.');
        return;
      }

      setSubmitting(true);
      try {
        let json: InvestigationDetail & { error?: string };

        if (isDemo) {
          const resp = await fetch('/api/demo/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              content: payload.text.trim(),
              sourceUrl: payload.url.trim(),
              inputLanguage: payload.inLang,
              resultLanguage: payload.outLang,
            }),
          });
          json = (await resp.json().catch(() => ({}))) as InvestigationDetail & { error?: string };
          if (!resp.ok) {
            throw new Error(json.error || 'Verification failed.');
          }
          json = saveDemoInvestigation(json);
        } else {
          const resp = await authFetch('/api/scan/text', {
            method: 'POST',
            body: JSON.stringify({
              content: payload.text.trim(),
              sourceUrl: payload.url.trim(),
              inputLanguage: payload.inLang,
              resultLanguage: payload.outLang,
            }),
          });
          json = (await resp.json().catch(() => ({}))) as InvestigationDetail & { error?: string };
          if (!resp.ok) {
            throw new Error(json.error || 'Verification failed.');
          }
        }

        setResult(json);
      } catch (err) {
        const raw = err instanceof Error ? err.message : 'Unable to check this claim right now.';
        setError(sanitizeUserFacingProse(raw) || 'Unable to check this claim right now.');
      } finally {
        setSubmitting(false);
      }
    },
    [isDemo],
  );

  useEffect(() => {
    if (prefillHandledRef.current) return;
    prefillHandledRef.current = true;
    try {
      const raw = sessionStorage.getItem(QUICK_PREFILL_STORAGE_KEY);
      if (!raw) return;
      sessionStorage.removeItem(QUICK_PREFILL_STORAGE_KEY);
      const parsed = JSON.parse(raw) as {
        content?: string;
        sourceUrl?: string;
        inputLanguage?: string;
        resultLanguage?: string;
        autoSubmit?: boolean;
      };
      if (parsed.content) {
        setContent(parsed.content);
        if (parsed.sourceUrl) setSourceUrl(parsed.sourceUrl);
        if (parsed.inputLanguage) setInputLanguage(parsed.inputLanguage);
        if (parsed.resultLanguage) setResultLanguage(parsed.resultLanguage);
        if (parsed.autoSubmit && parsed.content.trim().length >= 12) {
          void executeCheck({
            text: parsed.content,
            url: parsed.sourceUrl || '',
            inLang: parsed.inputLanguage || 'auto',
            outLang: parsed.resultLanguage || 'match',
          });
        }
      }
    } catch {
      // Ignore invalid session prefill
    }
  }, [executeCheck]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeCheck({
      text: content,
      url: sourceUrl,
      inLang: inputLanguage,
      outLang: resultLanguage,
    });
  };

  return (
    <div className="space-y-6">
      <section
        className="rounded-xl border p-5 sm:p-6 space-y-5"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div>
          <h2 className="font-display text-lg sm:text-xl font-semibold tracking-tight">
            Fact Check
          </h2>
          <p className="mt-1 text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
            Paste a news headline, social post, or article link to verify statements against
            trusted public sources.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--tl-text-muted)' }}>
            Examples:
          </span>
          {QUICK_EXAMPLES.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => {
                setContent(sample.text);
                setInputLanguage(sample.inputLanguage);
                setResultLanguage(sample.resultLanguage);
                setError(null);
              }}
              className="px-3 py-1 rounded-md border text-xs font-medium transition-colors"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              {sample.label}
            </button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border p-3.5 text-xs flex flex-wrap items-center justify-between gap-3"
            style={{
              borderColor: 'var(--tl-contradict)',
              color: 'var(--tl-contradict)',
              backgroundColor: 'var(--tl-bg)',
            }}
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="tl-wrap">{error}</span>
            </div>
            {content.trim().length >= 12 && (
              <button
                type="button"
                onClick={() =>
                  void executeCheck({
                    text: content,
                    url: sourceUrl,
                    inLang: inputLanguage,
                    outLang: resultLanguage,
                  })
                }
                disabled={submitting}
                className="px-3 py-1.5 min-h-[36px] rounded border text-xs font-semibold whitespace-nowrap shrink-0"
                style={{
                  borderColor: 'var(--tl-contradict)',
                  backgroundColor: 'var(--tl-surface)',
                  color: 'var(--tl-contradict)',
                }}
              >
                Retry
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label htmlFor="scan-text-content" className="text-xs font-medium">
                News headline, claim, or social post
              </label>
              {content.trim().length >= 4 && (
                <span
                  className="inline-flex items-center gap-1.5 text-xs"
                  style={{
                    color:
                      liveHint.supportLevel === 'supported'
                        ? 'var(--tl-support)'
                        : 'var(--tl-unverified)',
                  }}
                >
                  <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{liveHint.hintMessage}</span>
                </span>
              )}
            </div>
            <textarea
              id="scan-text-content"
              rows={5}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Paste text in English, বাংলা, हिन्दी, or any supported language..."
              className="w-full rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="scan-input-lang" className="block text-xs font-medium mb-1.5">
                Input Language
              </label>
              <select
                id="scan-input-lang"
                value={inputLanguage}
                onChange={(e) => setInputLanguage(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 min-h-[42px] text-sm"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                <option value="auto">Auto-detect automatically</option>
                <option value="mixed">Mixed / Regional</option>
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name} {lang.nativeName !== lang.name ? `(${lang.nativeName})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="scan-result-lang" className="block text-xs font-medium mb-1.5">
                Report Language
              </label>
              <select
                id="scan-result-lang"
                value={resultLanguage}
                onChange={(e) => setResultLanguage(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 min-h-[42px] text-sm"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                <option value="match">Match input language</option>
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name} {lang.nativeName !== lang.name ? `(${lang.nativeName})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="scan-text-url" className="block text-xs font-medium mb-1.5">
              Source URL (Optional)
            </label>
            <input
              id="scan-text-url"
              type="url"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://example.org/article"
              className="w-full rounded-lg border px-3.5 py-2 min-h-[42px] text-sm"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <p className="text-xs" style={{ color: 'var(--tl-text-muted)' }}>
              {isDemo
                ? 'Saved locally in this browser.'
                : 'Saved privately to your account history.'}
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{submitting ? 'Checking Sources...' : 'Verify Claim'}</span>
            </button>
          </div>
        </form>
      </section>

      {result && (
        <section aria-label="Verification result">
          <ProofExplanationView
            detail={result}
            showFullReportButton
            onOpenFullReport={() => onNavigate(`${base}/reports/${result.investigation.id}`)}
            onRetry={() =>
              void executeCheck({
                text: content,
                url: sourceUrl,
                inLang: inputLanguage,
                outLang: resultLanguage,
              })
            }
          />
        </section>
      )}
    </div>
  );
}

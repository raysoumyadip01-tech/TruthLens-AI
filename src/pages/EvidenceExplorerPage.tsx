import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, Search, AlertCircle } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { listDemoEvidence } from '../lib/demo-store.ts';
import { SUPPORTED_LANGUAGES } from '../lib/languages.ts';
import type { EvidenceRecord, MultilingualMeta } from '../types/truthlens.ts';
import {
  formatCredibilityLabel,
  formatDisplayText,
  formatReadableDate,
} from '../lib/text-format.ts';
import { FormattedText } from '../components/FormattedText.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';

interface EvidenceExplorerPageProps {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}

export function EvidenceExplorerPage({ isDemo = false, onNavigate }: EvidenceExplorerPageProps) {
  const base = isDemo ? '/demo' : '';
  const [tab, setTab] = useState<'live' | 'archive'>('live');
  const [liveQuery, setLiveQuery] = useState('');
  const [resultLanguage, setResultLanguage] = useState('match');
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveResult, setLiveResult] = useState<{
    summary: string;
    multilingual?: MultilingualMeta;
    items: Array<{
      sourceName: string;
      sourceUrl: string;
      publishedDate?: string | null;
      credibilityTier?: string;
      snippet: string;
      stance: 'supporting' | 'contradicting' | 'inconclusive';
      isTranslatedSummary?: boolean;
    }>;
  } | null>(null);

  const [archiveItems, setArchiveItems] = useState<EvidenceRecord[]>([]);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [stanceFilter, setStanceFilter] = useState<
    'all' | 'supporting' | 'contradicting' | 'inconclusive'
  >('all');
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const loadArchive = useCallback(async () => {
    setArchiveLoading(true);
    setArchiveError(null);
    if (isDemo) {
      setArchiveItems(
        listDemoEvidence({
          stance: stanceFilter,
          search: archiveSearch,
        }),
      );
      setArchiveLoading(false);
      return;
    }

    try {
      const params = new URLSearchParams();
      if (stanceFilter !== 'all') params.set('stance', stanceFilter);
      if (archiveSearch.trim()) params.set('search', archiveSearch.trim());
      const resp = await authFetch(`/api/evidence?${params.toString()}`);
      const json = (await resp.json().catch(() => ({}))) as {
        evidence?: EvidenceRecord[];
        error?: string;
      };
      if (!resp.ok) throw new Error(json.error || 'Failed to load saved sources.');
      setArchiveItems(json.evidence ?? []);
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Unable to load saved sources.');
    } finally {
      setArchiveLoading(false);
    }
  }, [archiveSearch, stanceFilter, isDemo]);

  useEffect(() => {
    if (tab === 'archive') {
      loadArchive();
    }
  }, [tab, loadArchive]);

  const handleLiveSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setLiveError(null);
    if (liveQuery.trim().length < 6) {
      setLiveError('Please enter at least 6 characters to look up real sources.');
      return;
    }

    setLiveBusy(true);
    try {
      const endpoint = isDemo ? '/api/demo/evidence' : '/api/evidence/search';
      const payload = { query: liveQuery.trim(), resultLanguage };
      const resp = isDemo
        ? await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
        : await authFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      const json = (await resp.json().catch(() => ({}))) as {
        summary: string;
        multilingual?: MultilingualMeta;
        items: Array<{
          sourceName: string;
          sourceUrl: string;
          publishedDate?: string | null;
          credibilityTier?: string;
          snippet: string;
          stance: 'supporting' | 'contradicting' | 'inconclusive';
          isTranslatedSummary?: boolean;
        }>;
        error?: string;
      };
      if (!resp.ok) throw new Error(json.error || 'Source lookup failed.');
      setLiveResult(json);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Unable to search sources right now.');
    } finally {
      setLiveBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div
        className="inline-flex items-center gap-1 p-1 rounded-lg border"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <button
          type="button"
          onClick={() => setTab('live')}
          className="px-4 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
          style={{
            backgroundColor: tab === 'live' ? 'var(--tl-surface-elevated)' : 'transparent',
            color: tab === 'live' ? 'var(--tl-accent)' : 'var(--tl-text-muted)',
          }}
        >
          Search Real Sources
        </button>
        <button
          type="button"
          onClick={() => setTab('archive')}
          className="px-4 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
          style={{
            backgroundColor: tab === 'archive' ? 'var(--tl-surface-elevated)' : 'transparent',
            color: tab === 'archive' ? 'var(--tl-accent)' : 'var(--tl-text-muted)',
          }}
        >
          Saved Sources
        </button>
      </div>

      {tab === 'live' ? (
        <div className="space-y-6">
          <section
            className="rounded-lg border p-5 sm:p-6"
            style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
          >
            <h2 className="font-display text-lg font-semibold">Search Trusted Proof Sources</h2>
            <p className="mt-1 text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
              Look up any claim in Bengali, Hindi, English, or other languages to retrieve original
              and cross-language references you can verify directly.
            </p>

            {liveError && (
              <div
                role="alert"
                className="mt-4 rounded-md border p-3 text-xs flex items-start gap-2"
                style={{
                  borderColor: 'var(--tl-contradict)',
                  color: 'var(--tl-contradict)',
                  backgroundColor: 'var(--tl-bg)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{liveError}</span>
              </div>
            )}

            <form onSubmit={handleLiveSearch} className="mt-4 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--tl-text-muted)' }}
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={liveQuery}
                  onChange={(e) => setLiveQuery(e.target.value)}
                  placeholder="Example: Did NOAA report CO2 above 420 ppm? or হাওড়া ব্রিজ..."
                  aria-label="Topic or claim to search"
                  className="w-full pl-9 pr-3 py-2.5 rounded-md border text-sm"
                  style={{
                    backgroundColor: 'var(--tl-bg)',
                    borderColor: 'var(--tl-border)',
                    color: 'var(--tl-text)',
                  }}
                />
              </div>
              <select
                aria-label="Result language"
                value={resultLanguage}
                onChange={(e) => setResultLanguage(e.target.value)}
                className="px-3 py-2.5 rounded-md border text-xs font-medium"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                <option value="match">Match input language</option>
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={liveBusy}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--tl-accent)',
                  color: 'var(--tl-accent-contrast)',
                }}
              >
                {liveBusy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span>{liveBusy ? 'Searching...' : 'Find Sources'}</span>
              </button>
            </form>
          </section>

          {liveResult && (
            <section
              className="rounded-lg border p-5 sm:p-6 space-y-4"
              style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
            >
              <div>
                <p className="text-xs font-medium" style={{ color: 'var(--tl-text-muted)' }}>
                  Quick Summary
                  {liveResult.multilingual
                    ? ` · Detected: ${liveResult.multilingual.detectedLanguageName} · Result: ${liveResult.multilingual.resultLanguageName}`
                    : ''}
                </p>
                <p className="mt-1 text-sm leading-relaxed tl-wrap">
                  <FormattedText text={liveResult.summary} sanitize />
                </p>
              </div>

              <div className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--tl-border)' }}>
                <h3 className="font-display text-sm font-semibold">
                  Found Sources ({liveResult.items.length})
                </h3>
                {liveResult.items.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--tl-text-muted)' }}>
                    No direct source links matched this search. Try phrasing it with key names or dates.
                  </p>
                ) : (
                  liveResult.items.map((item, idx) => {
                    const readableDate = formatReadableDate(item.publishedDate);
                    return (
                      <div
                        key={`${item.sourceUrl}-${idx}`}
                        className="rounded-md border p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 min-w-0"
                        style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
                      >
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <StatusLabel status={item.stance} />
                            <span className="font-semibold tl-wrap">
                              {formatDisplayText(item.sourceName)}
                            </span>
                            {readableDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums" style={{ color: 'var(--tl-text-muted)' }}>
                                  {readableDate}
                                </span>
                              </>
                            )}
                            {item.credibilityTier && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[11px]" style={{ color: 'var(--tl-text-muted)' }}>
                                  {formatCredibilityLabel(item.credibilityTier, item.sourceUrl)}
                                </span>
                              </>
                            )}
                            {item.isTranslatedSummary && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span style={{ color: 'var(--tl-text-muted)' }}>Translated summary</span>
                              </>
                            )}
                          </div>
                          <p
                            className="text-xs leading-relaxed tl-wrap"
                            style={{ color: 'var(--tl-text-muted)' }}
                          >
                            <FormattedText text={item.snippet} />
                          </p>
                        </div>
                        <a
                          href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 hover:underline"
                          style={{ color: 'var(--tl-accent)' }}
                        >
                          <span>Original Source</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--tl-text-muted)' }}
                aria-hidden="true"
              />
              <input
                type="text"
                value={archiveSearch}
                onChange={(e) => setArchiveSearch(e.target.value)}
                placeholder="Filter saved sources..."
                aria-label="Filter saved sources"
                className="w-full pl-9 pr-3 py-2 rounded-md border text-sm"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              />
            </div>

            <div
              className="flex flex-wrap items-center gap-1 p-1 rounded-md border"
              style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
            >
              {(['all', 'supporting', 'contradicting', 'inconclusive'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStanceFilter(s)}
                  className="px-3 py-1 rounded text-xs font-medium capitalize whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: stanceFilter === s ? 'var(--tl-surface-elevated)' : 'transparent',
                    color: stanceFilter === s ? 'var(--tl-accent)' : 'var(--tl-text-muted)',
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          {archiveError && (
            <p className="text-xs" style={{ color: 'var(--tl-contradict)' }}>
              {archiveError}
            </p>
          )}

          <div
            className="rounded-lg border divide-y"
            style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
          >
            {archiveLoading ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--tl-text-muted)' }}>
                Loading saved sources...
              </div>
            ) : archiveItems.length === 0 ? (
              <div className="p-8 text-center">
                <p className="font-display text-sm font-semibold">No saved sources yet</p>
                <p className="mt-1 text-xs" style={{ color: 'var(--tl-text-muted)' }}>
                  Check a news story or photo caption first and its proof sources will appear here.
                </p>
              </div>
            ) : (
              archiveItems.map((ev, idx) => (
                <div
                  key={`${ev.investigationId}-${ev.id}-${idx}`}
                  className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4 min-w-0"
                  style={{ borderColor: 'var(--tl-border)' }}
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <StatusLabel status={ev.stance} />
                      <span className="font-semibold tl-wrap">
                        {formatDisplayText(ev.sourceName)}
                      </span>
                      {ev.investigationTitle && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => onNavigate(`${base}/reports/${ev.investigationId}`)}
                            className="hover:underline text-left tl-wrap"
                            style={{ color: 'var(--tl-accent)' }}
                          >
                            {formatDisplayText(ev.investigationTitle)}
                          </button>
                        </>
                      )}
                    </div>
                    <p
                      className="text-xs leading-relaxed tl-wrap"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      <FormattedText text={ev.snippet} />
                    </p>
                  </div>
                  <a
                    href={ev.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 hover:underline"
                    style={{ color: 'var(--tl-accent)' }}
                  >
                    <span>Original Source</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

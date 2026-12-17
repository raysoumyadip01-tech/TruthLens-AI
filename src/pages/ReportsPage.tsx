import React, { useEffect, useState } from 'react';
import { ArrowLeft, Download, ExternalLink, Trash2, AlertCircle } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  buildDemoReportMarkdown,
  deleteDemoInvestigation,
  getDemoInvestigation,
  listDemoInvestigations,
} from '../lib/demo-store.ts';
import type { InvestigationDetail, InvestigationRecord } from '../types/truthlens.ts';
import { formatDisplayText, sanitizeUserFacingProse } from '../lib/text-format.ts';
import { FormattedText } from '../components/FormattedText.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';
import { ProofExplanationView } from '../components/ProofExplanationView.tsx';
import { TruthLensLogo } from '../components/TruthLensLogo.tsx';

interface ReportsPageProps {
  reportId?: number;
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}

export function ReportsPage({ reportId, isDemo = false, onNavigate }: ReportsPageProps) {
  const base = isDemo ? '/demo' : '';
  const [list, setList] = useState<InvestigationRecord[]>([]);
  const [detail, setDetail] = useState<InvestigationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<'json' | 'md' | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      if (isDemo) {
        if (reportId) {
          const found = getDemoInvestigation(reportId);
          if (!found) {
            setError('Saved report not found in this browser.');
          } else {
            setDetail(found);
          }
        } else {
          setList(listDemoInvestigations());
        }
        setLoading(false);
        return;
      }

      try {
        if (reportId) {
          const resp = await authFetch(`/api/investigations/${reportId}`);
          const json = (await resp.json().catch(() => ({}))) as InvestigationDetail & {
            error?: string;
          };
          if (!resp.ok) throw new Error(json.error || 'Report not found.');
          if (active) setDetail(json);
        } else {
          const resp = await authFetch('/api/investigations');
          const json = (await resp.json().catch(() => ({}))) as {
            investigations?: InvestigationRecord[];
            error?: string;
          };
          if (!resp.ok) throw new Error(json.error || 'Failed to load reports.');
          if (active) setList(json.investigations ?? []);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load report.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [reportId, isDemo]);

  const handleDownload = async (format: 'json' | 'md') => {
    if (!reportId || !detail) return;
    setDownloading(format);
    try {
      let blob: Blob;
      if (isDemo) {
        const text =
          format === 'json'
            ? JSON.stringify(detail, null, 2)
            : buildDemoReportMarkdown(detail);
        blob = new Blob([text], {
          type: format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8',
        });
      } else {
        const resp = await authFetch(`/api/investigations/${reportId}/export?format=${format}`);
        if (!resp.ok) throw new Error('Export failed.');
        blob = await resp.blob();
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `truthlens-report-${reportId}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export report.');
    } finally {
      setDownloading(null);
    }
  };

  const handleDelete = async (id: number) => {
    if (isDemo) {
      deleteDemoInvestigation(id);
      onNavigate(`${base}/reports`);
      return;
    }

    try {
      const resp = await authFetch(`/api/investigations/${id}`, { method: 'DELETE' });
      if (!resp.ok) throw new Error('Failed to delete report.');
      onNavigate(`${base}/reports`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete report.');
    }
  };

  if (loading) {
    return (
      <div
        className="h-64 rounded-lg border animate-pulse"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      />
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-lg border p-6 flex items-start gap-3"
        style={{
          backgroundColor: 'var(--tl-surface)',
          borderColor: 'var(--tl-contradict)',
          color: 'var(--tl-contradict)',
        }}
      >
        <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <p className="font-display font-semibold text-sm">{error}</p>
          <button
            type="button"
            onClick={() => onNavigate(`${base}/reports`)}
            className="mt-2 text-xs underline"
          >
            Back to Saved Reports
          </button>
        </div>
      </div>
    );
  }

  if (reportId && detail) {
    const inv = detail.investigation;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate(`${base}/reports`)}
            className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
            style={{ color: 'var(--tl-text-muted)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>All Saved Reports</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleDownload('md')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0"
              style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text)' }}
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{downloading === 'md' ? 'Saving...' : 'Save Markdown'}</span>
            </button>
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleDownload('json')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0"
              style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text)' }}
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{downloading === 'json' ? 'Saving...' : 'Save JSON'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleDelete(inv.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0"
              style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-contradict)' }}
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Delete</span>
            </button>
          </div>
        </div>

        <article
          className="rounded-xl border p-5 sm:p-8 space-y-6"
          style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
        >
          <header className="border-b pb-5 space-y-3" style={{ borderColor: 'var(--tl-border)' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <TruthLensLogo size="sm" />
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono" style={{ color: 'var(--tl-text-muted)' }}>
                <span>Report #{inv.id}</span>
                <span aria-hidden="true">·</span>
                <span className="uppercase">{inv.modality}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{new Date(inv.createdAt).toLocaleString()}</span>
              </div>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tl-wrap">
              {formatDisplayText(inv.title)}
            </h2>
            {inv.sourceUrl && (
              <a
                href={inv.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs hover:underline break-all"
                style={{ color: 'var(--tl-accent)' }}
              >
                <span>{inv.sourceUrl}</span>
                <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
              </a>
            )}
          </header>

          <ProofExplanationView detail={detail} />
        </article>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {list.length === 0 ? (
        <div
          className="rounded-xl border p-10 text-center"
          style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
        >
          <p className="font-display text-base font-semibold">No saved reports yet</p>
          <p className="mt-1 text-xs sm:text-sm max-w-md mx-auto" style={{ color: 'var(--tl-text-muted)' }}>
            Check a news headline, photo, video, or audio clip and your full proof explanation report
            will be saved right here.
          </p>
          <button
            type="button"
            onClick={() => onNavigate(`${base}/scanner/text`)}
            className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--tl-accent)', color: 'var(--tl-accent-contrast)' }}
          >
            Check News or Text
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {list.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(`${base}/reports/${item.id}`)}
              className="text-left rounded-xl border p-5 transition-colors hover:opacity-95 flex flex-col justify-between gap-4"
              style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
            >
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs font-mono" style={{ color: 'var(--tl-text-muted)' }}>
                  <span className="uppercase">{item.modality} · #{item.id}</span>
                  <span className="tabular-nums">{new Date(item.createdAt).toLocaleDateString()}</span>
                </div>
                <h3 className="font-display text-base font-semibold mt-2 tl-wrap">
                  {formatDisplayText(item.explanationJson?.plainVerdict || item.title)}
                </h3>
                <p className="mt-1 text-xs font-medium line-clamp-1 tl-wrap" style={{ color: 'var(--tl-text)' }}>
                  {formatDisplayText(item.title)}
                </p>
                <p className="mt-1.5 text-xs line-clamp-2 tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                  <FormattedText text={sanitizeUserFacingProse(item.misinformationSummary)} />
                </p>
              </div>
              <div className="pt-3 border-t flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--tl-border)' }}>
                <StatusLabel status={item.misinformationStatus} />
                <span className="text-xs font-medium" style={{ color: 'var(--tl-accent)' }}>
                  Read Proof Report
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

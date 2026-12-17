import React, { useCallback, useEffect, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  clearDemoHistory,
  deleteDemoInvestigation,
  listDemoInvestigations,
} from '../lib/demo-store.ts';
import type { InvestigationRecord } from '../types/truthlens.ts';
import { formatDisplayText } from '../lib/text-format.ts';
import { StatusLabel } from '../components/StatusLabel.tsx';

interface HistoryPageProps {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}

export function HistoryPage({ isDemo = false, onNavigate }: HistoryPageProps) {
  const base = isDemo ? '/demo' : '';
  const [items, setItems] = useState<InvestigationRecord[]>([]);
  const [modality, setModality] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (isDemo) {
      setItems(listDemoInvestigations({ modality, search }));
      setLoading(false);
      return;
    }

    try {
      const params = new URLSearchParams();
      if (modality !== 'all') params.set('modality', modality);
      if (search.trim()) params.set('search', search.trim());
      const resp = await authFetch(`/api/investigations?${params.toString()}`);
      const json = (await resp.json().catch(() => ({}))) as {
        investigations?: InvestigationRecord[];
        error?: string;
      };
      if (!resp.ok) throw new Error(json.error || 'Failed to load history.');
      setItems(json.investigations ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load history.');
    } finally {
      setLoading(false);
    }
  }, [modality, search, isDemo]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const handleDelete = async (id: number) => {
    if (isDemo) {
      deleteDemoInvestigation(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
      return;
    }

    try {
      const resp = await authFetch(`/api/investigations/${id}`, { method: 'DELETE' });
      if (resp.ok) {
        setItems((prev) => prev.filter((item) => item.id !== id));
      }
    } catch {
      setError('Failed to remove record.');
    }
  };

  const handleClearDemo = () => {
    clearDemoHistory();
    setItems([]);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-semibold tracking-tight">History</h2>
          <p className="mt-0.5 text-xs sm:text-sm" style={{ color: 'var(--tl-text-muted)' }}>
            {isDemo
              ? 'Guest checks are saved in this browser. Sign in to sync history across devices.'
              : 'Your saved verifications and detailed reports.'}
          </p>
        </div>
        {isDemo && (
          <button
            type="button"
            onClick={() => onNavigate('/login')}
            className="px-3.5 py-2 min-h-[38px] rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0"
            style={{
              backgroundColor: 'var(--tl-surface)',
              borderColor: 'var(--tl-border)',
              color: 'var(--tl-text)',
            }}
          >
            Sign In to Sync
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--tl-text-muted)' }}
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved checks..."
            aria-label="Search check history"
            className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-lg border text-sm"
            style={{
              backgroundColor: 'var(--tl-surface)',
              borderColor: 'var(--tl-border)',
              color: 'var(--tl-text)',
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex flex-wrap items-center gap-1 p-1 rounded-lg border"
            style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
          >
            {(['all', 'image', 'video', 'audio', 'text'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModality(m)}
                className="px-3 py-1.5 rounded-md text-xs font-medium capitalize whitespace-nowrap shrink-0 transition-colors"
                style={{
                  backgroundColor: modality === m ? 'var(--tl-surface)' : 'transparent',
                  color: modality === m ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                  fontWeight: modality === m ? 600 : 500,
                }}
              >
                {m}
              </button>
            ))}
          </div>

          {isDemo && items.length > 0 && (
            <button
              type="button"
              onClick={handleClearDemo}
              className="px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-contradict)',
              }}
            >
              Clear All
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="text-xs" style={{ color: 'var(--tl-contradict)' }}>
          {error}
        </p>
      )}

      <div
        className="rounded-xl border overflow-hidden"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        {loading ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--tl-text-muted)' }}>
            Loading history...
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="font-display text-sm font-semibold">No saved checks yet</p>
            <p className="text-xs" style={{ color: 'var(--tl-text-muted)' }}>
              Run any image, video, audio, or fact check to see your reports here.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2 min-h-[40px] rounded-lg text-xs font-semibold"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              Go to Dashboard
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr
                  className="border-b text-xs"
                  style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text-muted)' }}
                >
                  <th className="py-3 px-4 font-medium">Checked Item &amp; Verdict</th>
                  <th className="py-3 px-4 font-medium">Type</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Date</th>
                  <th className="py-3 px-4 font-medium text-right">Remove</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b last:border-b-0"
                    style={{ borderColor: 'var(--tl-border)' }}
                  >
                    <td className="py-3.5 px-4 max-w-md">
                      <button
                        type="button"
                        onClick={() => onNavigate(`${base}/reports/${item.id}`)}
                        className="font-medium hover:underline text-left tl-wrap"
                      >
                        {formatDisplayText(item.explanationJson?.plainVerdict || item.title)}
                      </button>
                      <p className="text-xs truncate max-w-md mt-0.5" style={{ color: 'var(--tl-text-muted)' }}>
                        {formatDisplayText(item.title)}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-mono uppercase" style={{ color: 'var(--tl-text-muted)' }}>
                      {item.modality}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusLabel status={item.misinformationStatus} />
                    </td>
                    <td
                      className="py-3.5 px-4 text-xs font-mono tabular-nums text-right whitespace-nowrap"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      {new Date(item.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(item.id)}
                        className="p-2 rounded-md hover:opacity-80"
                        aria-label={`Delete ${item.title}`}
                        style={{ color: 'var(--tl-contradict)' }}
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

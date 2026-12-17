import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { getDemoDashboardSummary } from '../lib/demo-store.ts';
import type { InvestigationDetail, InvestigationRecord } from '../types/truthlens.ts';
import { formatDisplayText } from '../lib/text-format.ts';
import { VerificationIllustration } from '../components/VerificationIllustration.tsx';
import { UploadScanPanel } from '../components/UploadScanPanel.tsx';
import { FeatureCards } from '../components/FeatureCards.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';

interface DashboardPageProps {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
  onOpenResult?: (detail: InvestigationDetail, previewUrl?: string | null) => void;
}

export function DashboardPage({
  isDemo = false,
  onNavigate,
  onOpenResult,
}: DashboardPageProps) {
  const [recentItems, setRecentItems] = useState<InvestigationRecord[]>([]);
  const base = isDemo ? '/demo' : '';

  useEffect(() => {
    let active = true;
    const loadRecent = async () => {
      if (isDemo) {
        const localSummary = getDemoDashboardSummary();
        if (active) setRecentItems(localSummary.recentInvestigations.slice(0, 4));
        return;
      }

      try {
        const resp = await authFetch('/api/dashboard');
        if (!resp.ok) return;
        const json = (await resp.json()) as { recentInvestigations?: InvestigationRecord[] };
        if (active && Array.isArray(json.recentInvestigations)) {
          setRecentItems(json.recentInvestigations.slice(0, 4));
        }
      } catch {
        // Keep dashboard usable even if recent history query fails
      }
    };
    loadRecent();
    return () => {
      active = false;
    };
  }, [isDemo]);

  const handleAnalysisComplete = (detail: InvestigationDetail, previewUrl?: string | null) => {
    if (onOpenResult) {
      onOpenResult(detail, previewUrl);
    } else {
      onNavigate(`${base}/reports/${detail.investigation.id}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Main 2-Column Workspace Matching Reference Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7">
          <VerificationIllustration />
        </div>
        <div className="lg:col-span-5">
          <UploadScanPanel
            isGuest={isDemo}
            onAnalysisComplete={handleAnalysisComplete}
          />
        </div>
      </div>

      {/* Four Equal Feature Cards Row */}
      <FeatureCards isGuest={isDemo} onNavigate={onNavigate} />

      {/* Subtle Recent Checks Table (shown only when user has saved history) */}
      {recentItems.length > 0 && (
        <section
          aria-label="Recent verifications"
          className="rounded-xl border overflow-hidden"
          style={{
            backgroundColor: 'var(--tl-surface)',
            borderColor: 'var(--tl-border)',
          }}
        >
          <div
            className="px-5 py-3.5 border-b flex items-center justify-between gap-4"
            style={{ borderColor: 'var(--tl-border)' }}
          >
            <h2
              className="font-display text-sm font-semibold"
              style={{ color: 'var(--tl-text)' }}
            >
              Recent Checks
            </h2>
            <button
              type="button"
              onClick={() => onNavigate(`${base}/history`)}
              className="inline-flex items-center gap-1 text-xs font-medium hover:underline whitespace-nowrap shrink-0"
              style={{ color: 'var(--tl-text-muted)' }}
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="divide-y" style={{ borderColor: 'var(--tl-border)' }}>
            {recentItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(`${base}/reports/${item.id}`)}
                className="w-full px-5 py-3 text-left flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 transition-colors hover:opacity-85"
                style={{ borderColor: 'var(--tl-border)' }}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs sm:text-sm font-medium truncate">
                    {formatDisplayText(item.explanationJson?.plainVerdict || item.title)}
                  </p>
                  <p
                    className="text-xs truncate mt-0.5"
                    style={{ color: 'var(--tl-text-muted)' }}
                  >
                    {formatDisplayText(item.title)}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <StatusLabel status={item.misinformationStatus} />
                  <span
                    className="text-[11px] font-mono tabular-nums"
                    style={{ color: 'var(--tl-text-muted)' }}
                  >
                    {new Date(item.createdAt).toLocaleDateString()}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

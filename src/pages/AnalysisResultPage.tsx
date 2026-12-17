import React from 'react';
import { ArrowLeft, PlusCircle } from 'lucide-react';
import type { InvestigationDetail } from '../types/truthlens.ts';
import { ProofExplanationView } from '../components/ProofExplanationView.tsx';

interface AnalysisResultPageProps {
  detail: InvestigationDetail;
  liveMediaPreviewUrl?: string | null;
  isGuest?: boolean;
  onBackToDashboard: () => void;
  onAnalyzeAnother: () => void;
  onOpenSavedReport?: (id: number) => void;
}

export function AnalysisResultPage({
  detail,
  liveMediaPreviewUrl = null,
  onBackToDashboard,
  onAnalyzeAnother,
  onOpenSavedReport,
}: AnalysisResultPageProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToDashboard}
          className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors hover:opacity-85"
          style={{
            backgroundColor: 'var(--tl-surface)',
            borderColor: 'var(--tl-border)',
            color: 'var(--tl-text)',
          }}
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Dashboard</span>
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenSavedReport && detail.investigation.id > 0 && (
            <button
              type="button"
              onClick={() => onOpenSavedReport(detail.investigation.id)}
              className="px-3.5 py-2 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors hover:opacity-85"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              View Saved Report
            </button>
          )}
          <button
            type="button"
            onClick={onAnalyzeAnother}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg text-xs font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--tl-accent)',
              color: 'var(--tl-accent-contrast)',
            }}
          >
            <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Analyze Another</span>
          </button>
        </div>
      </div>

      <ProofExplanationView
        detail={detail}
        liveMediaPreviewUrl={liveMediaPreviewUrl}
      />
    </div>
  );
}

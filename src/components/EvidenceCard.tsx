import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { EvidenceRecord } from '../types/truthlens.ts';
import {
  formatCredibilityLabel,
  formatDisplayText,
  formatReadableDate,
} from '../lib/text-format.ts';
import { FormattedText } from './FormattedText.tsx';
import { StatusLabel } from './StatusLabel.tsx';

interface EvidenceCardProps {
  evidence: EvidenceRecord;
}

export function EvidenceCard({ evidence }: EvidenceCardProps) {
  const readableDate = formatReadableDate(evidence.publishedDate);
  const credibility = formatCredibilityLabel(evidence.credibilityTier, evidence.sourceUrl);
  const sourceTitle = formatDisplayText(evidence.sourceName);

  return (
    <article
      className="rounded-xl border p-4 flex flex-col justify-between gap-3 min-w-0"
      style={{
        backgroundColor: 'var(--tl-surface)',
        borderColor: 'var(--tl-border)',
      }}
    >
      <div className="space-y-2.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <StatusLabel status={evidence.stance} />
          <div
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]"
            style={{ color: 'var(--tl-text-muted)' }}
          >
            <span>{credibility}</span>
            {readableDate && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{readableDate}</span>
              </>
            )}
          </div>
        </div>

        <h6 className="text-sm font-semibold leading-snug tl-wrap" style={{ color: 'var(--tl-text)' }}>
          <FormattedText text={sourceTitle} />
        </h6>

        <p className="text-xs leading-relaxed tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
          <FormattedText text={evidence.snippet} sanitize />
        </p>
      </div>

      <div
        className="pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ borderColor: 'var(--tl-border)' }}
      >
        <div
          className="flex items-center gap-2 text-[11px]"
          style={{ color: 'var(--tl-text-muted)' }}
        >
          {evidence.fullTextExtracted && (
            <span style={{ color: 'var(--tl-support)' }}>Full article reviewed</span>
          )}
          {evidence.fullTextExtracted && evidence.isTranslatedSummary && (
            <span aria-hidden="true">·</span>
          )}
          {evidence.isTranslatedSummary && <span>Translated summary</span>}
        </div>

        <a
          href={evidence.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 font-semibold hover:underline whitespace-nowrap shrink-0 ml-auto"
          style={{ color: 'var(--tl-text)' }}
        >
          <span>Open Original Source</span>
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
        </a>
      </div>
    </article>
  );
}

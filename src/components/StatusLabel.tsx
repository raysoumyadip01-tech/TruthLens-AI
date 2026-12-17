import React from 'react';
import { CheckCircle2, AlertTriangle, HelpCircle, MinusCircle } from 'lucide-react';
import { formatDisplayText } from '../lib/text-format.ts';

export function formatFriendlyStatusLabel(rawStatus: string): string {
  const cleaned = formatDisplayText(rawStatus);
  const normalized = cleaned.toLowerCase();

  if (normalized === 'succeeded' || normalized === 'ok') return 'Completed';
  if (normalized === 'configured' || normalized === 'live_web_evidence') return 'Available';
  if (normalized === 'partial_archive' || normalized === 'limited_open_indexes') {
    return 'Partially Available';
  }
  if (normalized === 'model_only_fallback') return 'Limited Coverage';
  if (
    normalized === 'not_configured' ||
    normalized === 'model not configured' ||
    normalized === 'model not connected' ||
    normalized === 'api not configured' ||
    normalized === 'endpoint missing' ||
    normalized === 'detector not available' ||
    normalized === 'python service unavailable' ||
    normalized === 'ai image model not connected' ||
    normalized === 'deepfake detection model not connected' ||
    normalized === 'audio deepfake model not connected' ||
    normalized === 'manipulation model not connected' ||
    normalized === 'unable to verify'
  ) {
    return 'Unable to Verify';
  }
  if (normalized === 'unavailable' || normalized === 'inspection unavailable') {
    return 'Unavailable';
  }
  if (normalized === 'failed' || normalized === 'model response malformed') {
    return 'Needs Attention';
  }
  if (normalized === 'skipped') return 'Skipped';
  if (normalized === 'supporting') return 'Supporting';
  if (normalized === 'contradicting') return 'Contradicting';
  if (normalized === 'inconclusive') return 'Inconclusive';
  if (normalized === 'not evaluated') return 'No Claim Checked';
  if (normalized === 'verified by available evidence') return 'Verified by Available Evidence';
  if (normalized === 'indicators detected') return 'Indicators Detected';
  if (normalized === 'partially verified') return 'Partially Verified';
  if (normalized === 'conflicting evidence') return 'Conflicting Evidence';
  if (normalized === 'partially supported') return 'Partially Supported';
  if (normalized === 'misleading or missing context') return 'Misleading or Missing Context';
  if (normalized === 'insufficient evidence') return 'Insufficient Evidence';
  if (normalized === 'no manipulation indicators detected') {
    return 'No Manipulation Indicators Detected';
  }
  if (normalized === 'safe') return 'No Security Threats Found';
  if (normalized === 'suspicious') return 'Suspicious Link';
  if (normalized === 'unsafe') return 'Potentially Unsafe Link';
  if (normalized === 'partially_completed' || normalized === 'partially completed') {
    return 'Partially Completed';
  }
  return cleaned;
}

export function StatusLabel({ status }: { status: string }) {
  const displayLabel = formatFriendlyStatusLabel(status);
  const normalized = formatDisplayText(status).toLowerCase();

  let color = 'var(--tl-text-muted)';
  let Icon = MinusCircle;

  if (
    normalized === 'supported' ||
    normalized === 'supporting' ||
    normalized === 'safe' ||
    normalized === 'verified by available evidence' ||
    normalized === 'likely authentic' ||
    normalized === 'likely authentic source match' ||
    normalized === 'claim supported by available evidence' ||
    normalized === 'no ai-generation signals detected' ||
    normalized === 'no manipulation signals detected' ||
    normalized === 'no manipulation indicators detected' ||
    normalized === 'no obvious tampering observed' ||
    normalized === 'original publication match located' ||
    normalized === 'context consistent' ||
    normalized === 'consistent' ||
    normalized === 'configured' ||
    normalized === 'succeeded' ||
    normalized === 'ok' ||
    normalized === 'live_web_evidence'
  ) {
    color = 'var(--tl-support)';
    Icon = CheckCircle2;
  } else if (
    normalized === 'contradicted' ||
    normalized === 'contradicting' ||
    normalized === 'unsafe' ||
    normalized === 'indicators detected' ||
    normalized === 'potential manipulation' ||
    normalized === 'possible manipulation detected' ||
    normalized === 'signs of visual manipulation' ||
    normalized === 'claim contradicted by reliable sources' ||
    normalized === 'potential synthetic media' ||
    normalized === 'likely ai-generated' ||
    normalized === 'declared ai-generated in file metadata' ||
    normalized === 'context mismatch' ||
    normalized === 'inconsistent' ||
    normalized === 'failed'
  ) {
    color = 'var(--tl-contradict)';
    Icon = AlertTriangle;
  } else if (
    normalized === 'unverified' ||
    normalized === 'mixed' ||
    normalized === 'suspicious' ||
    normalized === 'partially_completed' ||
    normalized === 'partially completed' ||
    normalized === 'partially verified' ||
    normalized === 'partially supported' ||
    normalized === 'conflicting evidence' ||
    normalized === 'misleading or missing context' ||
    normalized === 'misleading or altered news context' ||
    normalized === 'conflicting detector signals' ||
    normalized === 'conflicting manipulation signals' ||
    normalized === 'earlier appearances located' ||
    normalized === 'needs context verification' ||
    normalized === 'no reliable original source found' ||
    normalized === 'inconclusive — more evidence needed' ||
    normalized === 'insufficient evidence' ||
    normalized === 'unable to verify' ||
    normalized === 'inconclusive' ||
    normalized === 'unclear' ||
    normalized === 'partial_archive' ||
    normalized === 'limited_open_indexes' ||
    normalized === 'model_only_fallback' ||
    normalized.includes('not configured') ||
    normalized.includes('not_configured') ||
    normalized.includes('not connected') ||
    normalized.includes('unavailable') ||
    normalized.includes('malformed')
  ) {
    color = 'var(--tl-unverified)';
    Icon = HelpCircle;
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0"
      style={{
        color,
        borderColor: 'var(--tl-border)',
        backgroundColor: 'var(--tl-surface)',
      }}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{displayLabel}</span>
    </span>
  );
}

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  Compass,
  ExternalLink,
  FileText,
  Film,
  GitCompare,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  Languages,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  EvidenceRecord,
  InvestigationDetail,
  ProofExplanation,
} from '../types/truthlens.ts';
import {
  formatDisplayText,
  formatFriendlyCheckLabel,
  formatReadableDate,
  sanitizeUserFacingProse,
} from '../lib/text-format.ts';
import { FormattedText } from './FormattedText.tsx';
import { StatusLabel } from './StatusLabel.tsx';
import { EvidenceCard } from './EvidenceCard.tsx';

interface ProofExplanationViewProps {
  detail: InvestigationDetail;
  liveMediaPreviewUrl?: string | null;
  onOpenFullReport?: () => void;
  showFullReportButton?: boolean;
  onRetry?: () => void;
}

function buildFallbackExplanation(detail: InvestigationDetail): ProofExplanation {
  const { investigation, claims, evidence } = detail;
  const whyTrue: string[] = [];
  const whyFalse: string[] = [];
  const whySuspicious: string[] = [];

  for (const c of claims) {
    if (c.verdict === 'Supported') {
      whyTrue.push(`${c.claimText} — ${c.reasoning}`);
    } else if (c.verdict === 'Contradicted') {
      whyFalse.push(`${c.claimText} — ${c.reasoning}`);
    } else {
      whySuspicious.push(`${c.claimText} — ${c.reasoning}`);
    }
  }

  for (const ev of evidence) {
    if (ev.stance === 'supporting' && whyTrue.length < 3) {
      whyTrue.push(`${ev.sourceName}: ${ev.snippet}`);
    } else if (ev.stance === 'contradicting' && whyFalse.length < 3) {
      whyFalse.push(`${ev.sourceName}: ${ev.snippet}`);
    } else if (ev.stance === 'inconclusive' && whySuspicious.length < 3) {
      whySuspicious.push(`${ev.sourceName}: ${ev.snippet}`);
    }
  }

  if (
    (investigation.modelStatus === 'not_configured' || investigation.modelStatus === 'unavailable') &&
    investigation.modality !== 'text'
  ) {
    whySuspicious.push(
      'Automated deepfake screening could not conclusively verify authenticity for this file.',
    );
  }

  const statusLower = investigation.misinformationStatus.toLowerCase();
  let plainVerdict = 'Insufficient evidence';
  if (statusLower === 'supported') plainVerdict = 'Verified by available evidence';
  else if (statusLower === 'contradicted' || statusLower === 'misleading or missing context') {
    plainVerdict = 'Indicators detected';
  } else if (statusLower === 'mixed' || statusLower === 'partially supported') {
    plainVerdict = 'Partially verified';
  } else if (statusLower === 'conflicting evidence') plainVerdict = 'Conflicting evidence';
  else if (statusLower === 'not evaluated' || statusLower === 'unable to verify') {
    plainVerdict = 'Unable to verify';
  }

  return {
    plainVerdict,
    whyTrue,
    whyFalse,
    whySuspicious,
    nextStepAdvice:
      'Review the original sources linked below before sharing or acting on this content.',
  };
}

function dedupeEvidenceForDisplay(evidence: EvidenceRecord[]): EvidenceRecord[] {
  const seenUrl = new Set<string>();
  const seenSource = new Set<string>();
  const clean: EvidenceRecord[] = [];
  for (const ev of evidence) {
    if (!ev.sourceUrl || !/^https?:\/\//i.test(ev.sourceUrl)) continue;
    const urlKey = ev.sourceUrl.trim().replace(/\/+$/, '').toLowerCase();
    const sourceKey = formatDisplayText(ev.sourceName).toLowerCase();
    if (seenUrl.has(urlKey)) continue;
    if (sourceKey && seenSource.has(`${sourceKey}:${ev.stance}`)) continue;
    seenUrl.add(urlKey);
    if (sourceKey) seenSource.add(`${sourceKey}:${ev.stance}`);
    clean.push(ev);
  }
  return clean;
}

function formatModalityDisplay(modality: string): string {
  if (modality === 'text') return 'Fact Check';
  if (modality === 'image') return 'Image Analysis';
  if (modality === 'video') return 'Video Analysis';
  if (modality === 'audio') return 'Audio Analysis';
  return `${modality} Analysis`;
}

export function ProofExplanationView({
  detail,
  liveMediaPreviewUrl = null,
  onOpenFullReport,
  showFullReportButton = false,
  onRetry,
}: ProofExplanationViewProps) {
  const { investigation, claims, evidence } = detail;
  const explanation = investigation.explanationJson || buildFallbackExplanation(detail);
  const multilingual = explanation.multilingual;
  const fileMeta = investigation.fileMetadataJson;
  const statusLower = investigation.misinformationStatus.toLowerCase();

  const displayEvidence = useMemo(() => dedupeEvidenceForDisplay(evidence), [evidence]);
  const supportingEvidence = useMemo(
    () => displayEvidence.filter((e) => e.stance === 'supporting'),
    [displayEvidence],
  );
  const contradictingEvidence = useMemo(
    () => displayEvidence.filter((e) => e.stance === 'contradicting'),
    [displayEvidence],
  );
  const inconclusiveEvidence = useMemo(
    () => displayEvidence.filter((e) => e.stance === 'inconclusive'),
    [displayEvidence],
  );

  const hasDisagreeingSources =
    supportingEvidence.length > 0 && contradictingEvidence.length > 0;

  const validatedConfidence: string | null = null;
  const plainVerdictLower = formatDisplayText(explanation.plainVerdict).toLowerCase();

  let verdictBorder = 'var(--tl-border)';
  let verdictColor = 'var(--tl-unverified)';
  let VerdictIcon = HelpCircle;

  if (statusLower === 'supported' || plainVerdictLower === 'verified by available evidence') {
    verdictBorder = 'var(--tl-support)';
    verdictColor = 'var(--tl-support)';
    VerdictIcon = CheckCircle2;
  } else if (statusLower === 'contradicted' || plainVerdictLower === 'indicators detected') {
    verdictBorder = 'var(--tl-contradict)';
    verdictColor = 'var(--tl-contradict)';
    VerdictIcon = XCircle;
  } else if (
    statusLower === 'mixed' ||
    statusLower === 'unverified' ||
    statusLower === 'partially supported' ||
    statusLower === 'misleading or missing context' ||
    statusLower === 'insufficient evidence' ||
    statusLower === 'unable to verify' ||
    statusLower === 'conflicting evidence' ||
    plainVerdictLower === 'partially verified' ||
    plainVerdictLower === 'conflicting evidence' ||
    plainVerdictLower === 'insufficient evidence' ||
    plainVerdictLower === 'unable to verify'
  ) {
    verdictBorder = 'var(--tl-unverified)';
    verdictColor = 'var(--tl-unverified)';
    VerdictIcon = AlertTriangle;
  } else if (statusLower === 'not evaluated') {
    verdictBorder = 'var(--tl-border-strong)';
    verdictColor = 'var(--tl-text)';
    VerdictIcon = ShieldCheck;
  }

  const submittedText = formatDisplayText(
    multilingual?.preservedOriginalText || investigation.inputContent || '',
  );

  const nonEmptyBuckets = [
    {
      key: 'true',
      title: 'Supporting Findings',
      color: 'var(--tl-support)',
      Icon: CheckCircle2,
      items: explanation.whyTrue
        .map((x) => sanitizeUserFacingProse(x))
        .filter((x) => x.length > 0),
    },
    {
      key: 'false',
      title: 'Contradicting Findings',
      color: 'var(--tl-contradict)',
      Icon: XCircle,
      items: explanation.whyFalse
        .map((x) => sanitizeUserFacingProse(x))
        .filter((x) => x.length > 0),
    },
    {
      key: 'suspicious',
      title: 'Context & Limitations',
      color: 'var(--tl-unverified)',
      Icon: ShieldAlert,
      items: explanation.whySuspicious
        .map((x) => sanitizeUserFacingProse(x))
        .filter((x) => x.length > 0),
    },
  ].filter((bucket) => bucket.items.length > 0);

  const bucketGridCols =
    nonEmptyBuckets.length === 1
      ? 'grid-cols-1'
      : nonEmptyBuckets.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : 'grid-cols-1 lg:grid-cols-3';

  const imagePreviewSrc =
    investigation.modality === 'image' ? liveMediaPreviewUrl || fileMeta?.previewDataUrl || null : null;
  const keyFrames = fileMeta?.keyFrames ?? [];
  const manipulationFindings = (fileMeta?.manipulationFindings ?? [])
    .map((f) => sanitizeUserFacingProse(f))
    .filter((f) => f.length > 0);
  const audioTranscript = fileMeta?.audioTranscript;
  const videoAudioTranscript = fileMeta?.videoAudioTranscript;
  const detectorResults = fileMeta?.detectorResults ?? [];
  const aiGenDetectors = detectorResults.filter((d) => d.category === 'ai_generated');
  const manipulationDetectors = detectorResults.filter((d) => d.category === 'manipulation');
  const externalApiDetectors = detectorResults.filter(
    (d) => d.category === 'external_api' && d.status !== 'not_configured',
  );
  const audioSpoofDetectors = detectorResults.filter((d) => d.category === 'audio_spoof');
  const videoDeepfakeDetectors = detectorResults.filter((d) => d.category === 'video_deepfake');
  const crossModal = fileMeta?.crossModalAnalysis;
  const reverseImage = fileMeta?.reverseImageSearch;
  const videoDistinctions = fileMeta?.videoDistinctions;
  const ocrText = formatDisplayText(fileMeta?.ocrText);
  const visualEntities = (fileMeta?.visualEntities ?? [])
    .map((e) => formatDisplayText(e))
    .filter((e) => e.length > 0);
  const contentClass = fileMeta?.contentClassification;
  const provenanceMeta = fileMeta?.provenanceMetadata;
  const screenshotComparison = fileMeta?.newsScreenshotComparison;
  const fiveDimensions = fileMeta?.fiveDimensionAssessment;
  const urlSafetyCheck = fileMeta?.urlSafetyCheck;
  const effectiveNotice =
    explanation.degradedWarning ||
    (investigation.analysisStatus && investigation.analysisStatus !== 'completed'
      ? investigation.analysisNotice
      : undefined);

  const hasFactualContent =
    claims.length > 0 ||
    displayEvidence.length > 0 ||
    Boolean(submittedText && investigation.misinformationStatus !== 'Not Evaluated');

  return (
    <div className="space-y-6 min-w-0">
      {/* Temporary Upstream Notice */}
      {effectiveNotice && (
        <div
          role="status"
          className="rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
          style={{
            backgroundColor: 'var(--tl-surface)',
            borderColor: 'var(--tl-unverified)',
            color: 'var(--tl-unverified)',
          }}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed tl-wrap" style={{ color: 'var(--tl-text)' }}>
              <FormattedText text={effectiveNotice} sanitize />
            </p>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-md border text-xs font-semibold whitespace-nowrap shrink-0"
              style={{
                borderColor: 'var(--tl-unverified)',
                backgroundColor: 'var(--tl-bg)',
                color: 'var(--tl-text)',
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {/* 1. Main Result Banner */}
      <section
        aria-label="Main result"
        className="rounded-xl border p-5 sm:p-6 space-y-5"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: verdictBorder }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0 flex-1">
            <VerdictIcon
              className="w-7 h-7 shrink-0 mt-0.5"
              style={{ color: verdictColor }}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div
                className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs"
                style={{ color: 'var(--tl-text-muted)' }}
              >
                <StatusLabel
                  status={
                    investigation.misinformationStatus === 'Not Evaluated'
                      ? explanation.plainVerdict
                      : investigation.misinformationStatus
                  }
                />
                <span className="font-medium" style={{ color: 'var(--tl-text)' }}>
                  {contentClass?.categoryLabel || formatModalityDisplay(investigation.modality)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-mono text-[11px]">
                  {new Date(investigation.createdAt).toLocaleString()}
                </span>
                {validatedConfidence && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium tl-wrap" style={{ color: 'var(--tl-text)' }}>
                      {validatedConfidence}
                    </span>
                  </>
                )}
              </div>

              <h3 className="font-display text-xl sm:text-2xl font-bold mt-3 tracking-tight tl-wrap">
                <FormattedText text={explanation.plainVerdict} sanitize />
              </h3>

              <p
                className="mt-2.5 text-sm sm:text-[15px] leading-relaxed tl-wrap"
                style={{ color: 'var(--tl-text)' }}
              >
                <FormattedText text={investigation.misinformationSummary} sanitize />
              </p>
            </div>
          </div>

          {showFullReportButton && onOpenFullReport && (
            <button
              type="button"
              onClick={onOpenFullReport}
              className="px-4 py-2 min-h-[40px] rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              Open Saved Report
            </button>
          )}
        </div>

        {/* Multilingual Detection Notice (only when language metadata exists) */}
        {multilingual && (
          <div
            className="rounded-lg border px-4 py-3 space-y-1.5 text-xs"
            style={{
              backgroundColor: 'var(--tl-bg)',
              borderColor:
                multilingual.supportLevel !== 'supported'
                  ? 'var(--tl-unverified)'
                  : 'var(--tl-border)',
            }}
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <Languages
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--tl-text)' }}
                aria-hidden="true"
              />
              <span className="font-semibold">
                Detected: {formatDisplayText(multilingual.detectedLanguageName)}
              </span>
              <span aria-hidden="true" style={{ color: 'var(--tl-text-muted)' }}>
                ·
              </span>
              <span style={{ color: 'var(--tl-text-muted)' }}>
                Report language: {formatDisplayText(multilingual.resultLanguageName)}
              </span>
              {multilingual.isMixedLanguage && (
                <>
                  <span aria-hidden="true" style={{ color: 'var(--tl-text-muted)' }}>
                    ·
                  </span>
                  <span style={{ color: 'var(--tl-unverified)' }}>Mixed-language text</span>
                </>
              )}
            </div>

            {multilingual.supportNotice &&
              (multilingual.supportLevel !== 'supported' || multilingual.isMixedLanguage) && (
                <p className="leading-relaxed tl-wrap" style={{ color: 'var(--tl-unverified)' }}>
                  <FormattedText text={multilingual.supportNotice} sanitize />
                </p>
              )}

            {multilingual.usedTranslationFallback && multilingual.englishTranslationFallback && (
              <p
                className="pt-1.5 border-t leading-relaxed tl-wrap"
                style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text-muted)' }}
              >
                <strong style={{ color: 'var(--tl-text)' }}>English search translation: </strong>
                <FormattedText text={multilingual.englishTranslationFallback} />
              </p>
            )}
          </div>
        )}

        {/* Preserved Original Submitted Content */}
        {submittedText && (
          <div
            className="rounded-lg border px-4 py-3 text-xs space-y-1.5"
            style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
          >
            <p className="font-semibold" style={{ color: 'var(--tl-text-muted)' }}>
              {investigation.modality === 'text'
                ? 'Submitted Text'
                : 'Submitted Caption or Context'}
            </p>
            <p className="text-sm leading-relaxed tl-wrap" style={{ color: 'var(--tl-text)' }}>
              <FormattedText text={submittedText} />
            </p>
          </div>
        )}
      </section>

      {/* 1B. News Screenshot & Social Post Verification */}
      {screenshotComparison && (
        <section
          aria-label="News screenshot analysis"
          className="rounded-xl border p-5 sm:p-6 space-y-4"
          style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--tl-border)' }}>
            <div>
              <h4 className="font-display text-base font-semibold">News Screenshot Analysis</h4>
              <p className="text-xs mt-0.5" style={{ color: 'var(--tl-text-muted)' }}>
                Compares visible headlines, publisher branding, dates, and layout against retrieved publications.
              </p>
            </div>
            <StatusLabel status={screenshotComparison.assessment} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs leading-relaxed">
            <div className="rounded-lg border p-3.5 space-y-1" style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}>
              <p className="font-semibold" style={{ color: 'var(--tl-text)' }}>What We Found</p>
              <p className="tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                <FormattedText text={screenshotComparison.whatWeFound} sanitize />
              </p>
            </div>

            <div className="rounded-lg border p-3.5 space-y-1" style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}>
              <p className="font-semibold" style={{ color: 'var(--tl-text)' }}>Visual Authenticity</p>
              <p className="tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                <FormattedText text={screenshotComparison.visualAuthenticitySummary} sanitize />
              </p>
            </div>

            <div className="rounded-lg border p-3.5 space-y-2" style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}>
              <p className="font-semibold" style={{ color: 'var(--tl-text)' }}>Original Source Comparison</p>
              <p className="tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                <FormattedText text={screenshotComparison.originalSourceSummary} sanitize />
              </p>
              {screenshotComparison.matchedSource && (
                <a
                  href={screenshotComparison.matchedSource.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                  style={{ color: 'var(--tl-text)' }}
                >
                  <span>Open Original Source</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              )}
              {screenshotComparison.differences.length > 0 && (
                <ul className="space-y-1 list-disc pl-4 pt-1" style={{ color: 'var(--tl-unverified)' }}>
                  {screenshotComparison.differences.map((diff, idx) => (
                    <li key={idx} className="tl-wrap">
                      <FormattedText text={diff} sanitize />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border p-3.5 space-y-2" style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}>
              <p className="font-semibold" style={{ color: 'var(--tl-text)' }}>Claim Verification &amp; Takeaway</p>
              <p className="tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                <FormattedText text={screenshotComparison.claimVerificationSummary} sanitize />
              </p>
              <p className="tl-wrap pt-1 border-t" style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text)' }}>
                <FormattedText text={screenshotComparison.whatThisMeans} sanitize />
              </p>
            </div>
          </div>
        </section>
      )}

      {/* 1C. Individual Checks */}
      {fiveDimensions && (
        <section
          aria-label="Individual checks"
          className="rounded-xl border p-5 sm:p-6 space-y-4"
          style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
        >
          <div className="border-b pb-2.5" style={{ borderColor: 'var(--tl-border)' }}>
            <h4 className="font-display text-base font-semibold">Individual Checks</h4>
            <p className="text-xs mt-0.5" style={{ color: 'var(--tl-text-muted)' }}>
              Each aspect is checked separately so factual claims, editing, AI generation, and context are never confused.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {[
              fiveDimensions.mediaOrigin,
              fiveDimensions.mediaManipulation,
              fiveDimensions.contextAuthenticity,
              fiveDimensions.factualAccuracy,
              fiveDimensions.sourceProvenance,
            ]
              .filter((dim) => dim.applicable)
              .map((dim) => (
                <div
                  key={dim.dimension}
                  className="rounded-lg border p-3.5 space-y-2 flex flex-col justify-between"
                  style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <p className="font-semibold" style={{ color: 'var(--tl-text)' }}>{dim.title}</p>
                      <StatusLabel status={dim.status} />
                    </div>
                    <p className="leading-relaxed tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                      <FormattedText text={dim.summary} sanitize />
                    </p>
                  </div>
                  {dim.basis && (
                    <p className="text-[11px] pt-1.5 border-t" style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text-muted)' }}>
                      Basis: {formatDisplayText(dim.basis)}
                    </p>
                  )}
                </div>
              ))}
          </div>

          {fiveDimensions.detectorEnsemble && fiveDimensions.detectorEnsemble.providerOutputs.length > 0 && (
            <div
              className="rounded-lg border p-3.5 space-y-2 text-xs"
              style={{
                borderColor: fiveDimensions.detectorEnsemble.disagreementDetected
                  ? 'var(--tl-unverified)'
                  : 'var(--tl-border)',
                backgroundColor: 'var(--tl-bg)',
              }}
            >
              <p className="font-semibold" style={{ color: 'var(--tl-text)' }}>
                {fiveDimensions.detectorEnsemble.disagreementDetected
                  ? 'Checks Disagreed — Individual Results Shown'
                  : 'Automated Screening Summary'}
              </p>
              <p className="tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                <FormattedText text={fiveDimensions.detectorEnsemble.summary} sanitize />
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {fiveDimensions.detectorEnsemble.providerOutputs.map((po, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5" style={{ borderColor: 'var(--tl-border)' }}>
                    <span className="truncate font-medium">
                      {formatFriendlyCheckLabel(po.provider)} ({po.checkType})
                    </span>
                    <StatusLabel status={po.verdict} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 2. Factual Verification & Sources */}
      {hasFactualContent && (
        <section className="space-y-5" aria-label="Factual claim verification">
          <div className="border-b pb-2.5" style={{ borderColor: 'var(--tl-border)' }}>
            <h4 className="font-display text-base font-semibold">
              Factual Verification &amp; Evidence
            </h4>
            <p className="text-xs mt-0.5" style={{ color: 'var(--tl-text-muted)' }}>
              Compares submitted statements and captions against retrieved public sources.
            </p>
          </div>

          {claims.length > 0 && (
            <div className="space-y-3">
              <h5 className="font-display text-sm font-semibold">
                {investigation.modality === 'text'
                  ? `Statements Checked (${claims.length})`
                  : `Claims From Caption or Transcript (${claims.length})`}
              </h5>
              <div className="space-y-2.5">
                {claims.map((claim, idx) => (
                  <div
                    key={claim.id || idx}
                    className="rounded-xl border p-4 space-y-2"
                    style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusLabel status={claim.verdict} />
                    </div>
                    <p className="text-sm font-medium leading-snug tl-wrap">
                      <FormattedText text={claim.claimText} />
                    </p>
                    <p
                      className="text-xs leading-relaxed tl-wrap"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      <FormattedText text={claim.reasoning} sanitize />
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {nonEmptyBuckets.length > 0 && (
            <div className="space-y-3">
              <h5 className="font-display text-sm font-semibold">What We Found</h5>
              <div className={`grid ${bucketGridCols} gap-4`}>
                {nonEmptyBuckets.map((bucket) => {
                  const Icon = bucket.Icon;
                  return (
                    <div
                      key={bucket.key}
                      className="rounded-xl border p-4 sm:p-5 space-y-3"
                      style={{
                        backgroundColor: 'var(--tl-surface)',
                        borderColor: 'var(--tl-border)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <Icon
                          className="w-4 h-4 shrink-0"
                          style={{ color: bucket.color }}
                          aria-hidden="true"
                        />
                        <h6
                          className="font-display text-sm font-semibold"
                          style={{ color: bucket.color }}
                        >
                          {bucket.title}
                        </h6>
                      </div>
                      <ul
                        className="space-y-2 text-xs leading-relaxed list-disc pl-4"
                        style={{ color: 'var(--tl-text)' }}
                      >
                        {bucket.items.map((item, idx) => (
                          <li key={idx} className="tl-wrap">
                            <FormattedText text={item} sanitize />
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Separated Supporting / Contradicting / Reference Sources */}
          {displayEvidence.length > 0 ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h5 className="font-display text-sm font-semibold">
                  Cited Sources ({displayEvidence.length})
                </h5>
                {hasDisagreeingSources && (
                  <span className="text-xs font-medium" style={{ color: 'var(--tl-unverified)' }}>
                    Sources disagree — review both supporting and contradicting reports below
                  </span>
                )}
              </div>

              {supportingEvidence.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold" style={{ color: 'var(--tl-support)' }}>
                    Supporting Evidence ({supportingEvidence.length})
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {supportingEvidence.map((ev, idx) => (
                      <EvidenceCard key={`sup-${ev.sourceUrl}-${idx}`} evidence={ev} />
                    ))}
                  </div>
                </div>
              )}

              {contradictingEvidence.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold" style={{ color: 'var(--tl-contradict)' }}>
                    Contradicting Evidence ({contradictingEvidence.length})
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {contradictingEvidence.map((ev, idx) => (
                      <EvidenceCard key={`con-${ev.sourceUrl}-${idx}`} evidence={ev} />
                    ))}
                  </div>
                </div>
              )}

              {inconclusiveEvidence.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold" style={{ color: 'var(--tl-text-muted)' }}>
                    Additional Context Sources ({inconclusiveEvidence.length})
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {inconclusiveEvidence.map((ev, idx) => (
                      <EvidenceCard key={`inc-${ev.sourceUrl}-${idx}`} evidence={ev} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <h5 className="font-display text-sm font-semibold">Cited Sources (0)</h5>
              <div
                className="rounded-xl border p-4 sm:p-5 text-xs sm:text-sm leading-relaxed"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text-muted)',
                }}
              >
                <p className="font-semibold text-xs mb-1" style={{ color: 'var(--tl-text)' }}>
                  No matching external articles found
                </p>
                <p>
                  Live searches did not find directly matching reports for this wording. Claims
                  without verifiable sources remain unverified rather than inventing citations.
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Summary notes when media check has no factual claim */}
      {!hasFactualContent && nonEmptyBuckets.length > 0 && (
        <section className="space-y-3" aria-label="What we found">
          <h4 className="font-display text-base font-semibold">What We Found</h4>
          <div className={`grid ${bucketGridCols} gap-4`}>
            {nonEmptyBuckets.map((bucket) => {
              const Icon = bucket.Icon;
              return (
                <div
                  key={bucket.key}
                  className="rounded-xl border p-4 sm:p-5 space-y-3"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <Icon
                      className="w-4 h-4 shrink-0"
                      style={{ color: bucket.color }}
                      aria-hidden="true"
                    />
                    <h5
                      className="font-display text-sm font-semibold"
                      style={{ color: bucket.color }}
                    >
                      {bucket.title}
                    </h5>
                  </div>
                  <ul
                    className="space-y-2 text-xs leading-relaxed list-disc pl-4"
                    style={{ color: 'var(--tl-text)' }}
                  >
                    {bucket.items.map((item, idx) => (
                      <li key={idx} className="tl-wrap">
                        <FormattedText text={item} sanitize />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Separated Media Authenticity Checks */}
      {investigation.modality !== 'text' && (
        <section className="space-y-5" aria-label="Media authenticity checks">
          <div className="border-b pb-2.5" style={{ borderColor: 'var(--tl-border)' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {investigation.modality === 'image' && (
                  <ImageIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                {investigation.modality === 'video' && (
                  <Film className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                {investigation.modality === 'audio' && (
                  <AudioLines className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <h4 className="font-display text-base font-semibold">Media Authenticity Checks</h4>
              </div>
              {fileMeta && (
                <span className="text-xs font-mono" style={{ color: 'var(--tl-text-muted)' }}>
                  {formatDisplayText(fileMeta.fileName)} · {(fileMeta.sizeBytes / 1024).toFixed(1)} KB
                </span>
              )}
            </div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--tl-text-muted)' }}>
              Evaluates visual and audio authenticity separately from factual claim verification.
            </p>
          </div>

          {/* 3A. Image Checks */}
          {investigation.modality === 'image' && (
            <div className="space-y-4">
              <div className={`grid grid-cols-1 ${imagePreviewSrc ? 'lg:grid-cols-12' : ''} gap-4`}>
                {imagePreviewSrc && (
                  <div
                    className="lg:col-span-5 rounded-xl border p-4 flex flex-col items-center justify-center gap-2 min-w-0"
                    style={{
                      backgroundColor: 'var(--tl-surface)',
                      borderColor: 'var(--tl-border)',
                    }}
                  >
                    <img
                      src={imagePreviewSrc}
                      alt={fileMeta?.fileName ? `Preview of ${fileMeta.fileName}` : 'Submitted photo'}
                      className="max-h-72 w-full rounded-lg object-contain"
                    />
                    {fileMeta && (
                      <p
                        className="text-xs font-mono text-center truncate max-w-full"
                        style={{ color: 'var(--tl-text-muted)' }}
                      >
                        {formatDisplayText(fileMeta.fileName)} · {(fileMeta.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    )}
                  </div>
                )}

                <div
                  className={`${imagePreviewSrc ? 'lg:col-span-7' : ''} rounded-xl border p-5 space-y-3 min-w-0`}
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">Visual Inspection Observations</span>
                    <StatusLabel
                      status={
                        fileMeta?.visualInspectionStatus === 'unavailable'
                          ? 'Inspection Unavailable'
                          : 'Completed'
                      }
                    />
                  </div>
                  <p
                    className="text-xs sm:text-sm leading-relaxed tl-wrap"
                    style={{ color: 'var(--tl-text-muted)' }}
                  >
                    <FormattedText text={investigation.mediaAuthenticitySummary} sanitize />
                  </p>

                  {manipulationFindings.length > 0 && (
                    <ul
                      className="space-y-2 pt-2.5 border-t text-xs leading-relaxed list-disc pl-4"
                      style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text)' }}
                    >
                      {manipulationFindings.map((finding, idx) => (
                        <li key={idx} className="tl-wrap">
                          <FormattedText text={finding} sanitize />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-2.5 min-w-0"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                      <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>AI-Generated Image Check</span>
                    </span>
                    <StatusLabel
                      status={aiGenDetectors[0]?.verdictLabel || investigation.mediaAuthenticityStatus}
                    />
                  </div>
                  {(aiGenDetectors.length > 0 ? aiGenDetectors : [null]).map((det, idx) => (
                    <div
                      key={det?.detectorId || idx}
                      className={idx > 0 ? 'pt-2.5 border-t space-y-1' : 'space-y-1'}
                      style={{ borderColor: 'var(--tl-border)' }}
                    >
                      {det && (
                        <p className="text-xs font-medium tl-wrap">
                          {formatFriendlyCheckLabel(det.displayName, det.detectorId)}
                        </p>
                      )}
                      <p
                        className="text-xs leading-relaxed tl-wrap"
                        style={{ color: 'var(--tl-text-muted)' }}
                      >
                        <FormattedText
                          text={
                            det
                              ? det.summary
                              : investigation.mediaAuthenticitySummary ||
                                'We could not establish whether this image was generated by AI.'
                          }
                          sanitize
                        />
                      </p>
                    </div>
                  ))}
                </div>

                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-2.5 min-w-0"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                      <ScanSearch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Editing &amp; Tampering Check</span>
                    </span>
                    <StatusLabel
                      status={manipulationDetectors[0]?.verdictLabel || 'Unable to verify'}
                    />
                  </div>
                  {manipulationDetectors.length > 0 ? (
                    manipulationDetectors.map((det) => (
                      <div key={det.detectorId} className="space-y-2">
                        <p
                          className="text-xs leading-relaxed tl-wrap"
                          style={{ color: 'var(--tl-text-muted)' }}
                        >
                          <FormattedText text={det.summary} sanitize />
                        </p>
                        {det.suspiciousRegions && det.suspiciousRegions.length > 0 && (
                          <div className="pt-2 border-t text-xs space-y-1" style={{ borderColor: 'var(--tl-border)' }}>
                            <p className="font-semibold">Flagged Regions:</p>
                            <ul className="space-y-1 list-disc pl-4" style={{ color: 'var(--tl-unverified)' }}>
                              {det.suspiciousRegions.map((reg, idx) => (
                                <li key={idx} className="tl-wrap">
                                  {formatDisplayText(reg.label)}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {det.heatmapDataUrl && (
                          <div
                            className="pt-2 border-t space-y-1.5"
                            style={{ borderColor: 'var(--tl-border)' }}
                          >
                            <p className="text-[11px] font-semibold">Highlighted Edit Regions</p>
                            <img
                              src={det.heatmapDataUrl}
                              alt="Highlighted manipulation regions"
                              className="max-h-56 rounded-lg object-contain border"
                              style={{ borderColor: 'var(--tl-border)' }}
                            />
                          </div>
                        )}
                      </div>
                    ))
                  ) : (
                    <p
                      className="text-xs leading-relaxed tl-wrap"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      We could not complete a pixel-level editing localization check for this image.
                    </p>
                  )}
                </div>
              </div>

              {externalApiDetectors.length > 0 && (
                <div
                  className="rounded-xl border p-4 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <p className="text-xs font-semibold">Additional Media Verification</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {externalApiDetectors.map((ext) => (
                      <div
                        key={ext.detectorId}
                        className="rounded-lg border p-3 space-y-1 text-xs"
                        style={{
                          borderColor: 'var(--tl-border)',
                          backgroundColor: 'var(--tl-bg)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">
                            {formatFriendlyCheckLabel(ext.displayName, ext.detectorId)}
                          </span>
                          <StatusLabel status={ext.verdictLabel} />
                        </div>
                        <p className="tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                          <FormattedText text={ext.summary} sanitize />
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(ocrText || visualEntities.length > 0) && (
                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <p className="text-sm font-semibold">Visible Text &amp; Scene Context</p>
                  </div>
                  {ocrText && (
                    <div
                      className="rounded-lg border px-3.5 py-2.5 text-xs space-y-1"
                      style={{
                        borderColor: 'var(--tl-border)',
                        backgroundColor: 'var(--tl-bg)',
                      }}
                    >
                      <p className="font-semibold" style={{ color: 'var(--tl-text-muted)' }}>
                        Text Detected Inside Image
                      </p>
                      <p className="leading-relaxed tl-wrap" style={{ color: 'var(--tl-text)' }}>
                        <FormattedText text={ocrText} />
                      </p>
                    </div>
                  )}
                  {visualEntities.length > 0 && (
                    <p
                      className="text-xs leading-relaxed tl-wrap"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      <strong style={{ color: 'var(--tl-text)' }}>Visible Landmarks or Clues: </strong>
                      {visualEntities.join(' · ')}
                    </p>
                  )}
                </div>
              )}

              {reverseImage && (
                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-3"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <p className="text-sm font-semibold">Earlier Image Appearances</p>
                    </div>
                    <StatusLabel status={reverseImage.status} />
                  </div>
                  <p
                    className="text-xs sm:text-sm leading-relaxed tl-wrap"
                    style={{ color: 'var(--tl-text-muted)' }}
                  >
                    <FormattedText text={reverseImage.summary} sanitize />
                  </p>
                  {reverseImage.matchingPages.length > 0 && (
                    <div
                      className="space-y-2 pt-2 border-t"
                      style={{ borderColor: 'var(--tl-border)' }}
                    >
                      {reverseImage.matchingPages.map((m, idx) => (
                        <div
                          key={`${m.pageUrl}-${idx}`}
                          className="rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs min-w-0"
                          style={{
                            borderColor: 'var(--tl-border)',
                            backgroundColor: 'var(--tl-bg)',
                          }}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-semibold tl-wrap">
                              <FormattedText text={m.title} />
                            </p>
                            <p style={{ color: 'var(--tl-text-muted)' }}>
                              {formatDisplayText(m.sourceProvider)}
                              {m.earliestDate
                                ? ` · Indexed ${formatReadableDate(m.earliestDate) || m.earliestDate}`
                                : ''}
                            </p>
                            {m.note && (
                              <p
                                className="line-clamp-2 tl-wrap"
                                style={{ color: 'var(--tl-text-muted)' }}
                              >
                                <FormattedText text={m.note} />
                              </p>
                            )}
                          </div>
                          <a
                            href={m.pageUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold whitespace-nowrap shrink-0 hover:underline"
                            style={{ color: 'var(--tl-text)' }}
                          >
                            <span>Open Page</span>
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3B. Video Checks */}
          {investigation.modality === 'video' && (
            <div className="space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <p className="text-sm font-semibold">
                      Sampled Video Frames ({keyFrames.length} frames reviewed)
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--tl-text-muted)' }}>
                      Sampled key frames show visible scenes and overlays; full-length frame-by-frame analysis requires a dedicated video model.
                    </p>
                  </div>
                  <StatusLabel
                    status={
                      fileMeta?.visualInspectionStatus === 'unavailable'
                        ? 'Inspection Unavailable'
                        : 'Completed'
                    }
                  />
                </div>

                {keyFrames.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {keyFrames.map((frame, idx) => (
                      <div
                        key={`${frame.timestamp}-${idx}`}
                        className="rounded-xl border overflow-hidden flex flex-col"
                        style={{
                          backgroundColor: 'var(--tl-surface)',
                          borderColor: 'var(--tl-border)',
                        }}
                      >
                        <img
                          src={frame.dataUrl}
                          alt={`Key frame at ${frame.timestamp}`}
                          className="w-full h-40 object-cover"
                        />
                        <div className="p-3 space-y-1 flex-1">
                          <div className="flex items-center justify-between gap-2 text-xs font-mono">
                            <span className="font-semibold">{frame.timestamp}</span>
                            <span style={{ color: 'var(--tl-text-muted)' }}>Frame {idx + 1}</span>
                          </div>
                          {frame.note && (
                            <p
                              className="text-xs leading-relaxed tl-wrap"
                              style={{ color: 'var(--tl-text-muted)' }}
                            >
                              <FormattedText text={frame.note} />
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  liveMediaPreviewUrl && (
                    <div
                      className="rounded-xl border p-4"
                      style={{
                        backgroundColor: 'var(--tl-surface)',
                        borderColor: 'var(--tl-border)',
                      }}
                    >
                      <video src={liveMediaPreviewUrl} controls className="max-h-72 w-full rounded-lg" />
                    </div>
                  )
                )}

                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <p className="text-xs font-semibold">Frame Observations</p>
                  {manipulationFindings.length > 0 ? (
                    <ul
                      className="space-y-1.5 text-xs leading-relaxed list-disc pl-4"
                      style={{ color: 'var(--tl-text)' }}
                    >
                      {manipulationFindings.map((finding, idx) => (
                        <li key={idx} className="tl-wrap">
                          <FormattedText text={finding} sanitize />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p
                      className="text-xs leading-relaxed"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      No obvious editing glitches appeared in the sampled frames. Reviewing sample
                      frames alone does not verify the entire video.
                    </p>
                  )}
                </div>
              </div>

              <div
                className="rounded-xl border p-4 sm:p-5 space-y-2.5"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold">Deepfake Authenticity Screening</span>
                  <StatusLabel status={investigation.mediaAuthenticityStatus} />
                </div>
                <p
                  className="text-xs sm:text-sm leading-relaxed tl-wrap"
                  style={{ color: 'var(--tl-text-muted)' }}
                >
                  <FormattedText
                    text={
                      investigation.mediaAuthenticitySummary ||
                      'We reviewed sampled video frames and audio continuity, but could not conclusively determine whether this clip is authentic or synthetic.'
                    }
                    sanitize
                  />
                </p>
                {videoDeepfakeDetectors[0]?.suspiciousTimestamps &&
                  videoDeepfakeDetectors[0].suspiciousTimestamps.length > 0 && (
                    <div
                      className="pt-2 border-t text-xs space-y-1"
                      style={{ borderColor: 'var(--tl-border)' }}
                    >
                      <p className="font-semibold">Flagged Timestamps:</p>
                      <ul
                        className="font-mono space-y-1"
                        style={{ color: 'var(--tl-unverified)' }}
                      >
                        {videoDeepfakeDetectors[0].suspiciousTimestamps.map((ts, i) => (
                          <li key={i}>
                            [{ts.timestamp}] {formatDisplayText(ts.note || 'Flagged frame')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>

              {fileMeta?.filmSourceIdentification && (
                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-2"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <span className="text-sm font-semibold">Scene &amp; Source Notes</span>
                  <p
                    className="text-xs sm:text-sm leading-relaxed tl-wrap"
                    style={{ color: 'var(--tl-text-muted)' }}
                  >
                    <FormattedText text={fileMeta.filmSourceIdentification.notes} sanitize />
                  </p>
                </div>
              )}

              {videoAudioTranscript && (
                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">Spoken Audio Track Transcript</span>
                    <StatusLabel
                      status={
                        fileMeta?.audioInspectionStatus === 'unavailable'
                          ? 'Unavailable'
                          : 'Completed'
                      }
                    />
                  </div>
                  {videoAudioTranscript.hasSpeech && videoAudioTranscript.segments.length > 0 ? (
                    <div className="space-y-1.5">
                      {videoAudioTranscript.segments.map((seg, idx) => (
                        <div
                          key={`${seg.timestamp}-${idx}`}
                          className="flex items-start gap-3 text-xs"
                        >
                          <span className="font-mono font-semibold shrink-0 tabular-nums">
                            {seg.timestamp}
                          </span>
                          <p className="tl-wrap">
                            <FormattedText text={seg.text} />
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs" style={{ color: 'var(--tl-text-muted)' }}>
                      {formatDisplayText(videoAudioTranscript.fullText) ||
                        'No clear spoken words detected in the audio track.'}
                    </p>
                  )}
                </div>
              )}

              {(ocrText || visualEntities.length > 0 || videoDistinctions) && (
                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-3"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <p className="text-sm font-semibold">Manipulation Breakdown &amp; On-Screen Text</p>
                  {videoDistinctions && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      <div
                        className="rounded-lg border p-3 space-y-1"
                        style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}
                      >
                        <p style={{ color: 'var(--tl-text-muted)' }}>AI-Generated Video</p>
                        <p className="font-medium tl-wrap">
                          {sanitizeUserFacingProse(videoDistinctions.aiGeneratedStatus)}
                        </p>
                      </div>
                      {contentClass?.hasFaces !== false && (
                        <>
                          <div
                            className="rounded-lg border p-3 space-y-1"
                            style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}
                          >
                            <p style={{ color: 'var(--tl-text-muted)' }}>Face-Swap Manipulation</p>
                            <p className="font-medium tl-wrap">
                              {sanitizeUserFacingProse(videoDistinctions.faceSwapStatus)}
                            </p>
                          </div>
                          <div
                            className="rounded-lg border p-3 space-y-1"
                            style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}
                          >
                            <p style={{ color: 'var(--tl-text-muted)' }}>Lip-Sync Alignment</p>
                            <p className="font-medium tl-wrap">
                              {sanitizeUserFacingProse(videoDistinctions.lipSyncStatus)}
                            </p>
                          </div>
                        </>
                      )}
                      <div
                        className="rounded-lg border p-3 space-y-1"
                        style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}
                      >
                        <p style={{ color: 'var(--tl-text-muted)' }}>Content Consistency (Caption vs. Media)</p>
                        <p className="font-medium tl-wrap">
                          {sanitizeUserFacingProse(videoDistinctions.outOfContextStatus)}
                        </p>
                      </div>
                      {hasFactualContent && (
                        <div
                          className="rounded-lg border p-3 space-y-1"
                          style={{ borderColor: 'var(--tl-border)', backgroundColor: 'var(--tl-bg)' }}
                        >
                          <p style={{ color: 'var(--tl-text-muted)' }}>Unverified Claims</p>
                          <p className="font-medium tabular-nums">
                            {videoDistinctions.unverifiedClaimsCount} unverified
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                  {ocrText && (
                    <p className="text-xs leading-relaxed tl-wrap" style={{ color: 'var(--tl-text)' }}>
                      <strong style={{ color: 'var(--tl-text-muted)' }}>On-Screen Text: </strong>
                      <FormattedText text={ocrText} />
                    </p>
                  )}
                  {visualEntities.length > 0 && (
                    <p
                      className="text-xs leading-relaxed tl-wrap"
                      style={{ color: 'var(--tl-text-muted)' }}
                    >
                      <strong style={{ color: 'var(--tl-text)' }}>Visible Landmarks or Logos: </strong>
                      {visualEntities.join(' · ')}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3C. Audio Checks */}
          {investigation.modality === 'audio' && (
            <div className="space-y-4">
              {liveMediaPreviewUrl && (
                <div
                  className="rounded-xl border p-4"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <audio src={liveMediaPreviewUrl} controls className="w-full" />
                </div>
              )}

              {audioTranscript && (
                <div
                  className="rounded-xl border p-4 sm:p-5 space-y-3"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">Spoken Transcript</p>
                    <div className="flex items-center gap-2 text-xs">
                      {audioTranscript.durationLabel && (
                        <span
                          className="font-mono tabular-nums"
                          style={{ color: 'var(--tl-text-muted)' }}
                        >
                          Duration {audioTranscript.durationLabel}
                        </span>
                      )}
                      <StatusLabel
                        status={
                          fileMeta?.audioInspectionStatus === 'unavailable'
                            ? 'Unavailable'
                            : 'Completed'
                        }
                      />
                    </div>
                  </div>
                  {audioTranscript.hasSpeech && audioTranscript.segments.length > 0 ? (
                    <div className="space-y-2">
                      {audioTranscript.segments.map((seg, idx) => (
                        <div
                          key={`${seg.timestamp}-${idx}`}
                          className="flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-xs"
                          style={{
                            backgroundColor: 'var(--tl-bg)',
                            borderColor: 'var(--tl-border)',
                          }}
                        >
                          <span className="font-mono font-semibold shrink-0 tabular-nums mt-0.5">
                            {seg.timestamp}
                          </span>
                          <p className="leading-relaxed tl-wrap" style={{ color: 'var(--tl-text)' }}>
                            <FormattedText text={seg.text} />
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : audioTranscript.hasSpeech && audioTranscript.fullText ? (
                    <p
                      className="text-xs sm:text-sm leading-relaxed tl-wrap"
                      style={{ color: 'var(--tl-text)' }}
                    >
                      <FormattedText text={audioTranscript.fullText} />
                    </p>
                  ) : (
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
                      No clear spoken words were detected in this audio recording.
                    </p>
                  )}
                </div>
              )}

              <div
                className="rounded-xl border p-4 sm:p-5 space-y-2.5"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">Voice Cloning &amp; Synthetic Speech Check</p>
                  <StatusLabel
                    status={
                      audioSpoofDetectors[0]?.verdictLabel || investigation.mediaAuthenticityStatus
                    }
                  />
                </div>
                <p
                  className="text-xs sm:text-sm leading-relaxed tl-wrap"
                  style={{ color: 'var(--tl-text-muted)' }}
                >
                  <FormattedText
                    text={
                      investigation.mediaAuthenticitySummary ||
                      'We reviewed the audio signal and spoken transcript, but could not conclusively determine whether this voice recording is genuine or artificially generated.'
                    }
                    sanitize
                  />
                </p>
                {audioSpoofDetectors[0]?.suspiciousTimestamps &&
                  audioSpoofDetectors[0].suspiciousTimestamps.length > 0 && (
                    <div
                      className="pt-2 border-t text-xs space-y-1"
                      style={{ borderColor: 'var(--tl-border)' }}
                    >
                      <p className="font-semibold">Flagged Audio Windows:</p>
                      <ul
                        className="font-mono space-y-1"
                        style={{ color: 'var(--tl-unverified)' }}
                      >
                        {audioSpoofDetectors[0].suspiciousTimestamps.map((ts, i) => (
                          <li key={i}>
                            [{ts.timestamp}] {formatDisplayText(ts.note || 'Flagged segment')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                {manipulationFindings.length > 0 && (
                  <ul
                    className="space-y-1.5 pt-2 border-t text-xs leading-relaxed list-disc pl-4"
                    style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text)' }}
                  >
                    {manipulationFindings.map((finding, idx) => (
                      <li key={idx} className="tl-wrap">
                        <FormattedText text={finding} sanitize />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {provenanceMeta && (
            <div
              className="rounded-xl border p-4 sm:p-5 space-y-2"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold">Content Credentials &amp; File Provenance</span>
                <StatusLabel status={provenanceMeta.c2paPresent ? 'Available' : 'Inconclusive'} />
              </div>
              <p className="text-xs font-medium" style={{ color: 'var(--tl-text)' }}>
                {formatDisplayText(provenanceMeta.c2paStatusLabel)}
              </p>
              <p className="text-xs leading-relaxed tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                <FormattedText text={provenanceMeta.c2paSummary} sanitize />
              </p>
              {provenanceMeta.declaredDigitalSource && (
                <p className="text-xs leading-relaxed tl-wrap" style={{ color: 'var(--tl-text)' }}>
                  <FormattedText text={provenanceMeta.declaredDigitalSource} sanitize />
                </p>
              )}
              {provenanceMeta.softwareHints.length > 0 && (
                <p className="text-xs leading-relaxed tl-wrap" style={{ color: 'var(--tl-text-muted)' }}>
                  <strong style={{ color: 'var(--tl-text)' }}>Software tags found in file: </strong>
                  {provenanceMeta.softwareHints.join(', ')}
                </p>
              )}
            </div>
          )}

          {/* Cross-Modal Consistency */}
          {crossModal && crossModal.status !== 'Not Applicable' && (
            <div
              className="rounded-xl border p-4 sm:p-5 space-y-2.5"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitCompare className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <h5 className="font-display text-sm font-semibold">
                    Content Consistency vs. Media Authenticity
                  </h5>
                </div>
                <StatusLabel status={crossModal.status} />
              </div>
              <p
                className="text-xs sm:text-sm leading-relaxed tl-wrap"
                style={{ color: 'var(--tl-text)' }}
              >
                <FormattedText text={crossModal.summary} sanitize />
              </p>
              {crossModal.inconsistencies.length > 0 && (
                <ul
                  className="space-y-1 text-xs list-disc pl-4"
                  style={{ color: 'var(--tl-unverified)' }}
                >
                  {crossModal.inconsistencies.map((item, idx) => (
                    <li key={idx} className="tl-wrap">
                      <FormattedText text={item} sanitize />
                    </li>
                  ))}
                </ul>
              )}
              {crossModal.supportingCues.length > 0 && (
                <ul
                  className="space-y-1 text-xs list-disc pl-4"
                  style={{ color: 'var(--tl-support)' }}
                >
                  {crossModal.supportingCues.map((item, idx) => (
                    <li key={idx} className="tl-wrap">
                      <FormattedText text={item} sanitize />
                    </li>
                  ))}
                </ul>
              )}
              <p
                className="pt-2 border-t text-[11px] leading-relaxed tl-wrap"
                style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text-muted)' }}
              >
                <FormattedText text={crossModal.note} sanitize />
              </p>
            </div>
          )}
        </section>
      )}

      {/* 3D. Link Safety Screening (separate from factual truthfulness) */}
      {urlSafetyCheck && (
        <section
          aria-label="Link safety check"
          className="rounded-xl border p-4 sm:p-5 space-y-2.5"
          style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h5 className="font-display text-sm font-semibold">Link Security Screening</h5>
            </div>
            <StatusLabel status={urlSafetyCheck.status} />
          </div>
          <p className="text-xs sm:text-sm leading-relaxed tl-wrap" style={{ color: 'var(--tl-text)' }}>
            <FormattedText text={urlSafetyCheck.summary} sanitize />
          </p>
          <p
            className="text-[11px] leading-relaxed tl-wrap pt-2 border-t"
            style={{ borderColor: 'var(--tl-border)', color: 'var(--tl-text-muted)' }}
          >
            <FormattedText text={urlSafetyCheck.note} sanitize />
          </p>
        </section>
      )}

      {/* 4. What This Means */}
      {explanation.nextStepAdvice && (
        <div
          className="rounded-xl border px-4 py-3.5 flex items-start gap-3 text-xs sm:text-sm leading-relaxed"
          style={{
            backgroundColor: 'var(--tl-surface)',
            borderColor: 'var(--tl-border)',
            color: 'var(--tl-text-muted)',
          }}
        >
          <Compass className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="tl-wrap">
            <strong style={{ color: 'var(--tl-text)' }}>What This Means: </strong>
            <FormattedText text={explanation.nextStepAdvice} sanitize />
          </div>
        </div>
      )}
    </div>
  );
}

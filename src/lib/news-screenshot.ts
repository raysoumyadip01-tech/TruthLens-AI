import { retrieveLiveEvidenceBundle } from './evidence-retriever.ts';
import { validateExternalHttpUrlAsync } from '../middleware/security.ts';
import type {
  DetectorResultRecord,
  NewsScreenshotComparison,
  NewsScreenshotExtraction,
  NewsScreenshotVerdict,
  ProvenanceMetadata,
  ReverseImageSearchResult,
  SourceCredibilityTier,
} from '../types/truthlens.ts';

export interface ScreenshotInvestigationInput {
  extraction: NewsScreenshotExtraction;
  captionContext?: string;
  sourceUrl?: string | null;
  ocrText?: string;
  reverseImage?: ReverseImageSearchResult;
  mediaDetectors: DetectorResultRecord[];
  provenance?: ProvenanceMetadata;
  inspectionFindings: string[];
  claims: Array<{ claimText: string; verdict: string; reasoning: string }>;
  evidence: Array<{
    sourceName: string;
    sourceUrl: string;
    publishedDate?: string | null;
    snippet: string;
    stance: 'supporting' | 'contradicting' | 'inconclusive';
    credibilityTier?: SourceCredibilityTier;
    fullTextExtracted?: boolean;
    languageCode?: string;
    isTranslatedSummary?: boolean;
  }>;
  overallMisinformationStatus: string;
  inputLanguage?: string;
}

export interface ScreenshotInvestigationOutput {
  comparison: NewsScreenshotComparison;
  additionalEvidence: Array<{
    sourceName: string;
    sourceUrl: string;
    publishedDate?: string | null;
    snippet: string;
    stance: 'supporting' | 'contradicting' | 'inconclusive';
    credibilityTier?: SourceCredibilityTier;
    fullTextExtracted?: boolean;
    languageCode?: string;
  }>;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'has', 'have',
  'had', 'will', 'would', 'about', 'into', 'over', 'after', 'before', 'been', 'being',
  'says', 'said', 'news', 'breaking', 'report', 'reports', 'video', 'photo', 'post',
]);

function meaningfulTokens(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  );
}

function tokenOverlapRatio(aTokens: string[], bText: string): { ratio: number; matchedCount: number } {
  if (aTokens.length === 0) return { ratio: 0, matchedCount: 0 };
  const bSet = new Set(meaningfulTokens(bText));
  let matchedCount = 0;
  for (const tok of aTokens) {
    if (bSet.has(tok)) matchedCount++;
  }
  return {
    ratio: matchedCount / aTokens.length,
    matchedCount,
  };
}

function getHostname(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function extractYearOrMonthDay(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  const yearMatch = trimmed.match(/\b(19\d{2}|20\d{2})\b/);
  return yearMatch ? yearMatch[1] : null;
}

export async function investigateNewsScreenshot(
  input: ScreenshotInvestigationInput,
): Promise<ScreenshotInvestigationOutput> {
  const {
    extraction,
    captionContext,
    sourceUrl,
    ocrText,
    reverseImage,
    mediaDetectors,
    provenance,
    claims,
    evidence,
    overallMisinformationStatus,
  } = input;

  const targetHeadline =
    extraction.headline?.trim() ||
    extraction.visibleClaims[0]?.trim() ||
    ocrText?.split('\n')[0]?.trim() ||
    captionContext?.trim() ||
    '';

  const publisherHint = extraction.publisherName?.trim() || '';
  const headlineTokens = meaningfulTokens(targetHeadline);

  // Check visible URLs safely if provided inside screenshot
  let safeExtractedUrl: string | null = sourceUrl ?? null;
  if (!safeExtractedUrl && extraction.visibleUrls.length > 0) {
    for (const rawUrl of extraction.visibleUrls.slice(0, 2)) {
      const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      const checked = await validateExternalHttpUrlAsync(candidate);
      if (checked.valid && checked.normalized) {
        safeExtractedUrl = checked.normalized;
        break;
      }
    }
  }

  // Build candidate pool starting from existing retrieved evidence & reverse-image pages
  interface CandidateSource {
    title: string;
    publisher: string;
    url: string;
    publishedDate?: string | null;
    snippet: string;
    credibilityTier?: SourceCredibilityTier;
    fullTextExtracted?: boolean;
    languageCode?: string;
    isNew: boolean;
  }

  const candidatePool: CandidateSource[] = [];
  const seenUrls = new Set<string>();

  for (const ev of evidence) {
    if (!ev.sourceUrl || seenUrls.has(ev.sourceUrl)) continue;
    seenUrls.add(ev.sourceUrl);
    candidatePool.push({
      title: ev.sourceName,
      publisher: getHostname(ev.sourceUrl) || ev.sourceName,
      url: ev.sourceUrl,
      publishedDate: ev.publishedDate ?? null,
      snippet: ev.snippet,
      credibilityTier: ev.credibilityTier,
      fullTextExtracted: ev.fullTextExtracted,
      languageCode: ev.languageCode,
      isNew: false,
    });
  }

  for (const m of reverseImage?.matchingPages ?? []) {
    if (!m.pageUrl || seenUrls.has(m.pageUrl)) continue;
    seenUrls.add(m.pageUrl);
    candidatePool.push({
      title: m.title,
      publisher: m.sourceProvider || getHostname(m.pageUrl),
      url: m.pageUrl,
      publishedDate: m.earliestDate ?? null,
      snippet: m.note || `Reverse image / archive match: ${m.title}`,
      credibilityTier: 'general_web',
      isNew: false,
    });
  }

  // If we have a specific headline/publisher and no strong source match yet, perform a targeted publication lookup
  const hasStrongExistingMatch = candidatePool.some((c) => {
    const overlap = tokenOverlapRatio(headlineTokens, `${c.title} ${c.snippet}`);
    return overlap.matchedCount >= 2 && overlap.ratio >= 0.4;
  });

  if (!hasStrongExistingMatch && (targetHeadline.length >= 10 || publisherHint)) {
    const queries: string[] = [];
    if (publisherHint && targetHeadline) {
      queries.push(`${publisherHint} ${targetHeadline}`.slice(0, 140));
    }
    if (targetHeadline) {
      queries.push(targetHeadline.slice(0, 140));
    }
    if (extraction.namesAndLocations.length > 0 && targetHeadline) {
      queries.push(`${extraction.namesAndLocations.slice(0, 2).join(' ')} ${targetHeadline}`.slice(0, 140));
    }

    if (queries.length > 0) {
      try {
        const bundle = await retrieveLiveEvidenceBundle({
          nativeQueries: queries.slice(0, 2),
          nativeLangCode: input.inputLanguage && input.inputLanguage !== 'auto' ? input.inputLanguage : 'en',
          englishQueries: queries.slice(0, 2),
          claimQueries: extraction.visibleClaims.slice(0, 2),
          sourceUrl: safeExtractedUrl ?? undefined,
        });
        for (const s of bundle.sources) {
          if (!s.sourceUrl || seenUrls.has(s.sourceUrl)) continue;
          seenUrls.add(s.sourceUrl);
          candidatePool.push({
            title: s.sourceName,
            publisher: s.publisherName || getHostname(s.sourceUrl) || s.sourceName,
            url: s.sourceUrl,
            publishedDate: s.publishedDate ?? null,
            snippet: s.excerpt,
            credibilityTier: s.credibilityTier,
            fullTextExtracted: s.fullTextExtracted,
            languageCode: s.languageCode,
            isNew: true,
          });
        }
      } catch {
        // Non-fatal: continue with existing candidate pool honestly
      }
    }
  }

  // Score candidate pool against screenshot publisher + headline
  let bestCandidate: {
    candidate: CandidateSource;
    score: number;
    overlapRatio: number;
    matchedTokens: number;
    publisherMatched: boolean;
  } | null = null;

  const normPublisherTokens = meaningfulTokens(publisherHint);

  for (const cand of candidatePool) {
    const overlap = tokenOverlapRatio(headlineTokens, `${cand.title} ${cand.snippet}`);
    const candPubContext = `${cand.publisher} ${cand.title} ${getHostname(cand.url)}`.toLowerCase();
    const publisherMatched =
      normPublisherTokens.length > 0 &&
      normPublisherTokens.some((tok) => candPubContext.includes(tok));

    const score =
      overlap.ratio * 6 +
      Math.min(overlap.matchedCount, 6) * 0.6 +
      (publisherMatched ? 2.5 : 0) +
      (cand.credibilityTier === 'official_primary' || cand.credibilityTier === 'major_news' ? 1.0 : 0);

    if (!bestCandidate || score > bestCandidate.score) {
      bestCandidate = {
        candidate: cand,
        score,
        overlapRatio: overlap.ratio,
        matchedTokens: overlap.matchedCount,
        publisherMatched,
      };
    }
  }

  const originalSourceFound = Boolean(
    bestCandidate &&
      ((bestCandidate.matchedTokens >= 3 && bestCandidate.overlapRatio >= 0.55) ||
        (headlineTokens.length > 0 &&
          headlineTokens.length <= 3 &&
          bestCandidate.matchedTokens >= 2 &&
          bestCandidate.overlapRatio >= 0.66) ||
        (bestCandidate.publisherMatched &&
          bestCandidate.matchedTokens >= 3 &&
          bestCandidate.overlapRatio >= 0.45)),
  );

  const matchedSource =
    originalSourceFound && bestCandidate
      ? {
          title: bestCandidate.candidate.title,
          publisher: bestCandidate.candidate.publisher,
          url: bestCandidate.candidate.url,
          publishedDate: bestCandidate.candidate.publishedDate ?? null,
          relevanceReason: bestCandidate.publisherMatched
            ? `Matches the stated publisher (${publisherHint}) and overlapping headline wording.`
            : 'Shares significant headline and topic wording with the uploaded screenshot.',
        }
      : null;

  const differences: string[] = [];
  if (!originalSourceFound) {
    differences.push('No matching original publication was located.');
  } else if (bestCandidate) {
    if (publisherHint && !bestCandidate.publisherMatched) {
      differences.push(
        `Screenshot shows publisher "${publisherHint}", whereas the closest retrieved report is from "${bestCandidate.candidate.publisher}".`,
      );
    }
    if (targetHeadline && bestCandidate.overlapRatio < 0.72) {
      differences.push(
        `Screenshot headline wording partially differs from the retrieved title ("${bestCandidate.candidate.title}").`,
      );
    }
    const screenDateNorm = extractYearOrMonthDay(extraction.publishedDateOrTime);
    const liveDateNorm = extractYearOrMonthDay(bestCandidate.candidate.publishedDate);
    if (screenDateNorm && liveDateNorm && screenDateNorm !== liveDateNorm) {
      differences.push(
        `Date mismatch: screenshot displays "${extraction.publishedDateOrTime}" while retrieved publication records "${bestCandidate.candidate.publishedDate}".`,
      );
    }
  }

  const tamperingCues = extraction.visualTamperingCues.filter((c) => c.trim().length > 0);
  const detectorFlaggedManipulation = mediaDetectors.some(
    (d) =>
      d.status === 'configured' &&
      (/synthetic|suspicious|deepfake|tamper/i.test(d.verdictLabel) ||
        (d.suspiciousRegions && d.suspiciousRegions.length > 0)),
  );
  const hasVisualManipulationSignals = tamperingCues.length > 0 || detectorFlaggedManipulation;

  const hasMaterialDateOrPublisherMismatch = differences.some(
    (d) => d.startsWith('Date mismatch:') || d.startsWith('Screenshot shows publisher'),
  );

  // Determine overall structured screenshot verdict
  let assessment: NewsScreenshotVerdict;
  if (hasVisualManipulationSignals) {
    assessment = 'Signs of Visual Manipulation';
  } else if (overallMisinformationStatus === 'Contradicted') {
    assessment = 'Claim Contradicted by Reliable Sources';
  } else if (
    overallMisinformationStatus === 'Misleading or missing context' ||
    hasMaterialDateOrPublisherMismatch
  ) {
    assessment = 'Misleading or Altered News Context';
  } else if (overallMisinformationStatus === 'Supported') {
    assessment = 'Claim Supported by Available Evidence';
  } else if (originalSourceFound && differences.length === 0) {
    assessment = 'Likely Authentic Source Match';
  } else if (!originalSourceFound && evidence.length === 0) {
    assessment = 'No Reliable Original Source Found';
  } else {
    assessment = 'Inconclusive — More Evidence Needed';
  }

  const partsFound: string[] = [];
  if (publisherHint) partsFound.push(`Publisher branding shown: ${publisherHint}.`);
  if (targetHeadline) partsFound.push(`Extracted headline/claim: "${targetHeadline}".`);
  if (extraction.publishedDateOrTime) {
    partsFound.push(`Visible date/time label: ${extraction.publishedDateOrTime}.`);
  }
  if (extraction.namesAndLocations.length > 0) {
    partsFound.push(`Named subjects/locations: ${extraction.namesAndLocations.join(', ')}.`);
  }
  const whatWeFound =
    partsFound.length > 0
      ? partsFound.join(' ')
      : 'News or social post formatting detected; extracted visible text for verification.';

  const visualAuthenticitySummary = hasVisualManipulationSignals
    ? `Visual inconsistencies observed: ${tamperingCues.join(' ') || 'automated screening flagged potential editing cues.'}`
    : [
        'No obvious font, layout, or logo tampering cues were detected in the visible screenshot.',
        extraction.harmlessCompressionNote ||
          'Normal social compression or cropping alone does not indicate manipulation.',
        provenance?.c2paPresent
          ? provenance.c2paSummary
          : 'Screenshots normally strip camera or publisher credentials.',
      ]
        .filter(Boolean)
        .join(' ');

  const originalSourceSummary = matchedSource
    ? `Closest matching report located: "${matchedSource.title}" (${matchedSource.publisher}${matchedSource.publishedDate ? `, ${matchedSource.publishedDate}` : ''}).`
    : 'No matching original publication was located in checked news or web indexes. Failing to locate an online match does not prove the screenshot was fabricated.';

  const claimVerificationSummary =
    claims.length > 0
      ? `Evaluated ${claims.length} visible claim(s): overall factual status is "${overallMisinformationStatus}".`
      : overallMisinformationStatus === 'Not Evaluated'
        ? 'No specific verifiable factual claim was isolated beyond the screenshot layout itself.'
        : `Factual status from checked sources: "${overallMisinformationStatus}".`;

  const whatThisMeans =
    assessment === 'Signs of Visual Manipulation'
      ? 'Visual anomalies in typography, alignment, or imagery suggest this screenshot may have been altered. Verify directly on the publisher’s official website before sharing.'
      : assessment === 'Claim Contradicted by Reliable Sources'
        ? 'Even if the screenshot image itself was not visibly doctored, the factual claim shown in it is contradicted by reliable public sources.'
        : assessment === 'Misleading or Altered News Context'
          ? 'The screenshot or its context appears shifted (such as a differing date, headline, or missing context) compared with available reporting.'
          : assessment === 'Claim Supported by Available Evidence' || assessment === 'Likely Authentic Source Match'
            ? 'Available reporting supports the headline/claim shown and no visual tampering cues were observed, though inspecting the original article link directly is recommended.'
            : 'Because no reliable original publication confirmed every detail, treat this screenshot cautiously until verified directly from the named publisher.';

  const additionalEvidence =
    bestCandidate?.candidate.isNew && originalSourceFound
      ? [
          {
            sourceName: bestCandidate.candidate.title,
            sourceUrl: bestCandidate.candidate.url,
            publishedDate: bestCandidate.candidate.publishedDate ?? null,
            snippet: bestCandidate.candidate.snippet,
            stance: 'inconclusive' as const,
            credibilityTier: bestCandidate.candidate.credibilityTier,
            fullTextExtracted: bestCandidate.candidate.fullTextExtracted,
            languageCode: bestCandidate.candidate.languageCode,
          },
        ]
      : [];

  return {
    comparison: {
      assessment,
      originalSourceFound,
      matchedSource,
      differences,
      whatWeFound,
      visualAuthenticitySummary,
      originalSourceSummary,
      claimVerificationSummary,
      whatThisMeans,
    },
    additionalEvidence,
  };
}

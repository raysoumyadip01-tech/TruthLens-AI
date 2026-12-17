import type {
  ContentClassification,
  CrossModalAnalysisResult,
  DetectorResultRecord,
  FiveDimensionAssessment,
  NewsScreenshotComparison,
  NewsScreenshotExtraction,
  ProvenanceMetadata,
  ReverseImageSearchResult,
  UniversalAudioCategory,
  UniversalImageCategory,
  UniversalVideoCategory,
} from '../types/truthlens.ts';

function getFriendlyCategoryLabel(
  modality: 'image' | 'video' | 'audio',
  category: UniversalImageCategory | UniversalVideoCategory | UniversalAudioCategory,
): string {
  const map: Record<string, string> = {
    news_screenshot: 'News Screenshot',
    social_screenshot: 'Social Media Screenshot',
    meme_or_infographic: 'Meme or Infographic',
    document_or_webpage: 'Document or Webpage Screenshot',
    photograph: 'Photograph',
    artwork_or_synthetic: 'Illustration or Synthetic Graphic',
    news_broadcast: 'News Broadcast Video',
    interview_or_speech: 'Interview or Speech Video',
    camera_recording: 'Camera Recording',
    screen_recording: 'Screen Recording',
    edited_or_filtered: 'Edited or Filtered Video',
    synthetic_video: 'Synthetic or Animated Video',
    speech: 'Spoken Audio Recording',
    music: 'Music Recording',
    mixed: 'Mixed Speech & Audio',
    silence_or_tone: 'Silent or Tone Audio',
    unknown:
      modality === 'image'
        ? 'Uploaded Image'
        : modality === 'video'
          ? 'Uploaded Video'
          : 'Uploaded Audio',
  };
  return map[category] || 'Uploaded Media';
}

export function buildContentClassification(params: {
  modality: 'image' | 'video' | 'audio';
  imageCategory?: UniversalImageCategory;
  videoCategory?: UniversalVideoCategory;
  audioCategory?: UniversalAudioCategory;
  hasFaces?: boolean;
  ocrText?: string;
  captionContext?: string;
  spokenText?: string;
  newsScreenshotExtraction?: NewsScreenshotExtraction;
}): ContentClassification {
  const { modality, captionContext = '', ocrText = '', spokenText = '' } = params;
  const category =
    modality === 'image'
      ? params.imageCategory || 'unknown'
      : modality === 'video'
        ? params.videoCategory || 'unknown'
        : params.audioCategory || 'unknown';

  const hasFaces = Boolean(params.hasFaces);
  const hasLegibleText = Boolean(ocrText.trim().length >= 5 || spokenText.trim().length >= 10);
  const hasCaption = captionContext.trim().length >= 12;
  const hasNewsOrFactualClaims = Boolean(
    hasCaption ||
      params.newsScreenshotExtraction?.isNewsOrSocialScreenshot ||
      (params.newsScreenshotExtraction?.visibleClaims.length ?? 0) > 0 ||
      spokenText.trim().length >= 20,
  );

  const applicableChecks: string[] = ['File container & integrity verification'];
  const notApplicableChecks: Array<{ check: string; reason: string }> = [];

  if (modality === 'image') {
    applicableChecks.push('Visual pixel & layout inspection');
    applicableChecks.push('Metadata & Content Credentials check');
    if (params.newsScreenshotExtraction?.isNewsOrSocialScreenshot) {
      applicableChecks.push('News headline, publisher & original-source lookup');
    }
    if (hasFaces) {
      applicableChecks.push('Facial manipulation screening');
    } else {
      notApplicableChecks.push({
        check: 'Face-swap detection',
        reason: 'No clear human faces were detected in this image.',
      });
    }
    if (hasNewsOrFactualClaims) {
      applicableChecks.push('Factual claim verification');
    } else {
      notApplicableChecks.push({
        check: 'News claim verification',
        reason: 'No headline, news assertion, or caption was provided with this image.',
      });
    }
  } else if (modality === 'video') {
    applicableChecks.push('Sampled key-frame visual inspection');
    applicableChecks.push('Metadata & Content Credentials check');
    if (hasFaces) {
      applicableChecks.push('Face & lip-sync manipulation screening');
    } else {
      notApplicableChecks.push({
        check: 'Face-swap & lip-sync detection',
        reason: 'No clear human faces were observed in the sampled video frames.',
      });
    }
    if (hasNewsOrFactualClaims) {
      applicableChecks.push('Spoken & caption claim verification');
    } else {
      notApplicableChecks.push({
        check: 'News claim verification',
        reason: 'No verifiable news caption or spoken factual assertion was found.',
      });
    }
  } else {
    applicableChecks.push('Speech transcription & audio inspection');
    applicableChecks.push('Metadata & Content Credentials check');
    notApplicableChecks.push({
      check: 'Visual & face-swap checks',
      reason: 'Audio uploads contain no video or image frames.',
    });
    if (hasNewsOrFactualClaims) {
      applicableChecks.push('Spoken & caption claim verification');
    } else {
      notApplicableChecks.push({
        check: 'News claim verification',
        reason:
          category === 'music' || category === 'silence_or_tone'
            ? 'Recording does not contain spoken factual claims.'
            : 'No verifiable spoken factual claim or caption was provided.',
      });
    }
  }

  return {
    modality,
    category,
    categoryLabel: getFriendlyCategoryLabel(modality, category),
    hasFaces,
    hasLegibleText,
    hasNewsOrFactualClaims,
    applicableChecks,
    notApplicableChecks,
  };
}

export function buildFiveDimensionAssessment(params: {
  modality: 'image' | 'video' | 'audio';
  classification: ContentClassification;
  detectorResults: DetectorResultRecord[];
  provenance: ProvenanceMetadata;
  crossModal: CrossModalAnalysisResult;
  reverseImage?: ReverseImageSearchResult;
  newsScreenshotComparison?: NewsScreenshotComparison;
  newsScreenshotExtraction?: NewsScreenshotExtraction;
  misinformationStatus: string;
  misinformationSummary: string;
  claimsCount: number;
  evidenceCount: number;
  inspectionStatus: 'ok' | 'unavailable';
  manipulationFindings: string[];
  sourceUrl?: string | null;
  signalSummary?: string;
  signalAnomalyDetected?: boolean;
}): FiveDimensionAssessment {
  const {
    modality,
    classification,
    detectorResults,
    provenance,
    crossModal,
    reverseImage,
    newsScreenshotComparison,
    newsScreenshotExtraction,
    misinformationStatus,
    misinformationSummary,
    claimsCount,
    evidenceCount,
    inspectionStatus,
    manipulationFindings,
    sourceUrl,
    signalSummary,
    signalAnomalyDetected,
  } = params;

  const configuredDetectors = detectorResults.filter((d) => d.status === 'configured');
  const providerOutputs = configuredDetectors.map((d) => ({
    provider: d.displayName,
    checkType:
      d.category === 'ai_generated'
        ? 'AI Generation'
        : d.category === 'audio_spoof'
          ? 'Synthetic Voice'
          : d.category === 'video_deepfake'
            ? 'Video Authenticity'
            : 'Editing & Face Check',
    verdict: d.verdictLabel,
    scoreDetail: null,
  }));

  const originDetectors = configuredDetectors.filter(
    (d) =>
      d.category === 'ai_generated' ||
      d.detectorId === 'external_sightengine_video' ||
      d.category === 'audio_spoof',
  );
  const manipDetectors = configuredDetectors.filter(
    (d) =>
      d.category === 'manipulation' ||
      d.detectorId === 'external_sightengine_lipsync' ||
      d.detectorId === 'external_sightengine_deepfake' ||
      d.detectorId === 'external_hive_deepfake',
  );

  const hasSyntheticFlag = (arr: DetectorResultRecord[]) =>
    arr.some((d) => /synthetic|suspicious|deepfake|indicators detected/i.test(d.verdictLabel));
  const hasAuthenticFlag = (arr: DetectorResultRecord[]) =>
    arr.some((d) => /authentic|no manipulation/i.test(d.verdictLabel));

  const originConflict = hasSyntheticFlag(originDetectors) && hasAuthenticFlag(originDetectors);
  const manipConflict = hasSyntheticFlag(manipDetectors) && hasAuthenticFlag(manipDetectors);
  const disagreementDetected = originConflict || manipConflict;

  // Dimension A: Media Origin (AI-generated?)
  let originStatus = 'Unable to verify';
  let originSummary = '';
  const declaresAiInC2pa = Boolean(
    provenance.declaredDigitalSource && /trainedAlgorithmicMedia/i.test(provenance.declaredDigitalSource),
  );

  if (originConflict) {
    originStatus = 'Conflicting evidence';
    originSummary =
      'Checks returned conflicting signals on whether this media was created by AI. Review the individual checks and source context below.';
  } else if (hasSyntheticFlag(originDetectors)) {
    originStatus = 'Indicators detected';
    originSummary =
      modality === 'audio'
        ? 'Automated checks flagged patterns consistent with synthetic or cloned speech.'
        : modality === 'video'
          ? 'Automated checks flagged indicators consistent with AI-generated video content.'
          : 'Automated checks flagged indicators consistent with AI-generated imagery.';
  } else if (declaresAiInC2pa) {
    originStatus = 'Indicators detected';
    originSummary = provenance.declaredDigitalSource!;
  } else if (originDetectors.length > 0 && hasAuthenticFlag(originDetectors)) {
    originStatus = 'No AI-Generation Signals Detected';
    originSummary =
      'Automated checks did not find clear AI-generation patterns, though re-saving or heavy compression can mask subtle clues.';
  } else {
    originStatus = 'Unable to verify';
    originSummary =
      modality === 'audio'
        ? 'We could not conclusively determine whether this voice recording is genuine or artificially generated.'
        : modality === 'video'
          ? 'We could not conclusively determine whether the visuals in this video were generated by AI.'
          : classification.category === 'news_screenshot' || classification.category === 'social_screenshot'
            ? 'Reviewed as a screenshot; visual inspection alone cannot verify whether embedded images originated with AI.'
            : 'We could not conclusively establish whether this image was generated by AI.';
  }

  // Dimension B: Media Manipulation (editing, splicing, face-swap, lip-sync, screenshot alteration)
  let manipStatus = 'Unable to verify';
  let manipSummary = '';
  const tamperingCues = newsScreenshotExtraction?.visualTamperingCues ?? [];
  const hasManipDetectorHit = hasSyntheticFlag(manipDetectors);

  if (manipConflict) {
    manipStatus = 'Conflicting evidence';
    manipSummary =
      'Automated editing checks disagreed on whether alteration occurred. Inspect the observations and source context directly.';
  } else if (hasManipDetectorHit || tamperingCues.length > 0 || signalAnomalyDetected) {
    manipStatus = 'Indicators detected';
    manipSummary =
      tamperingCues.length > 0
        ? `Visual layout or typography cues noted: ${tamperingCues.join(' ')}`
        : signalAnomalyDetected && signalSummary
          ? signalSummary
          : 'Automated checks noted visual or facial cues consistent with editing or alteration.';
  } else if (manipDetectors.length > 0 && hasAuthenticFlag(manipDetectors)) {
    manipStatus = 'No Manipulation Signals Detected';
    manipSummary =
      modality === 'video'
        ? 'Automated face and lip-sync screening found no clear manipulation cues in the sampled frames.'
        : 'Automated checks did not flag obvious face or splicing cues.';
  } else if (inspectionStatus === 'ok') {
    manipStatus = 'No Obvious Tampering Observed';
    const baseNote =
      signalSummary ||
      manipulationFindings[0] ||
      'No obvious splicing, layout tampering, or localized compression anomalies appeared during inspection.';
    manipSummary =
      !classification.hasFaces && modality !== 'audio'
        ? `${baseNote} Face manipulation checks were skipped because no clear human faces appeared.`
        : baseNote;
  } else {
    manipStatus = 'Unable to verify';
    manipSummary = 'Automated visual or signal inspection could not complete during this check.';
  }

  // Dimension C: Context Authenticity (does the claimed date/location/event match?)
  let contextStatus = 'Not Applicable';
  let contextSummary = '';
  const hasMaterialScreenshotDiff = Boolean(
    newsScreenshotComparison?.differences.some(
      (d) => d.startsWith('Date mismatch:') || d.startsWith('Screenshot shows publisher'),
    ),
  );

  if (crossModal.status === 'Inconsistent' || hasMaterialScreenshotDiff) {
    contextStatus = 'Context Mismatch';
    contextSummary = hasMaterialScreenshotDiff
      ? newsScreenshotComparison!.differences.join(' ')
      : crossModal.summary;
  } else if (reverseImage?.earlierAppearanceFound) {
    contextStatus = 'Earlier Appearances Located';
    contextSummary =
      'Matching or earlier appearances of this image were found online. Check the original publication dates below before assuming it depicts a recent event.';
  } else if (crossModal.status === 'Consistent') {
    contextStatus = 'Context Consistent';
    contextSummary = `${crossModal.summary} (Consistent context does not prove the media itself is unedited.)`;
  } else if (crossModal.status === 'Unclear') {
    contextStatus = 'Needs Context Verification';
    contextSummary = crossModal.summary;
  } else {
    contextStatus = 'Not Applicable';
    contextSummary = 'No caption, headline, or external context claim was provided to compare against the media.';
  }

  // Dimension D: Factual Accuracy (strictly separate from pixel authenticity)
  const factualApplicable =
    misinformationStatus !== 'Not Evaluated' || claimsCount > 0 || evidenceCount > 0;
  const factualStatus = factualApplicable ? misinformationStatus : 'Not Evaluated';
  const factualSummary = factualApplicable
    ? misinformationSummary
    : 'No factual claim or news headline was evaluated for this media.';

  // Dimension E: Source Provenance (original publication / reverse image / C2PA)
  let provStatus = 'Unable to verify';
  const provParts: string[] = [];
  if (newsScreenshotComparison?.originalSourceFound && newsScreenshotComparison.matchedSource) {
    provStatus = 'Original Publication Match Located';
    provParts.push(
      `Matched report: "${newsScreenshotComparison.matchedSource.title}" (${newsScreenshotComparison.matchedSource.publisher}).`,
    );
  } else if (reverseImage && reverseImage.matchingPages.length > 0) {
    provStatus = 'Archive or Web Match Found';
    provParts.push(`Located ${reverseImage.matchingPages.length} related web or archive reference(s).`);
  } else if (provenance.c2paPresent) {
    provStatus = provenance.c2paStatusLabel;
  } else if (sourceUrl) {
    provStatus = 'Reference Link Recorded';
    provParts.push(`Submitted reference link: ${sourceUrl}.`);
  }
  provParts.push(provenance.c2paSummary);
  if (provenance.softwareHints.length > 0) {
    provParts.push(`File metadata references software: ${provenance.softwareHints.join(', ')}.`);
  }

  const ensembleSummary =
    providerOutputs.length === 0
      ? 'Visual, structural, signal, and credential checks completed for this upload.'
      : disagreementDetected
        ? 'Individual checks disagreed on key indicators, so each finding is presented separately.'
        : 'Completed checks aligned without conflicting indicators.';

  return {
    mediaOrigin: {
      dimension: 'media_origin',
      title: 'Media Origin (AI-Generated?)',
      status: originStatus,
      summary: originSummary,
      applicable: true,
      basis: originDetectors.length > 0 ? 'Automated media screening & credentials' : 'Visual & metadata review',
    },
    mediaManipulation: {
      dimension: 'media_manipulation',
      title: 'Editing & Manipulation',
      status: manipStatus,
      summary: manipSummary,
      applicable: true,
      basis:
        manipDetectors.length > 0
          ? 'Automated checks, signal analysis & visual review'
          : 'Structural, compression & visual review',
    },
    contextAuthenticity: {
      dimension: 'context_authenticity',
      title: 'Content Consistency & Context',
      status: contextStatus,
      summary: contextSummary,
      applicable: contextStatus !== 'Not Applicable',
      basis: 'Caption, on-screen text, speech & earlier-appearance cross-check',
    },
    factualAccuracy: {
      dimension: 'factual_accuracy',
      title: 'Factual Accuracy of Claims',
      status: factualStatus,
      summary: factualSummary,
      applicable: factualApplicable,
      basis: evidenceCount > 0 ? `${evidenceCount} retrieved source(s)` : 'Live web lookup',
    },
    sourceProvenance: {
      dimension: 'source_provenance',
      title: 'Original Source & Credentials',
      status: provStatus,
      summary: provParts.join(' '),
      applicable: true,
      basis: provenance.c2paPresent ? 'Embedded Content Credentials + web lookup' : 'Web/archive lookup & metadata',
    },
    detectorEnsemble: {
      providersRun: providerOutputs.length,
      disagreementDetected,
      summary: ensembleSummary,
      providerOutputs,
    },
  };
}

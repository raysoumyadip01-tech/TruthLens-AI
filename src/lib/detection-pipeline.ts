import type {
  ContentClassification,
  CrossModalAnalysisResult,
  DetectorResultRecord,
  FileMetadataRecord,
  InvestigationDetail,
  Modality,
  NewsScreenshotComparison,
  PipelineCheckStatus,
  ProofExplanation,
  ProvenanceMetadata,
  ReverseImageSearchResult,
  VideoDistinctionBreakdown,
} from '../types/truthlens.ts';
import type {
  AudioSignalAnalysis,
  ImageSignalAnalysis,
  VideoSignalAnalysis,
} from './forensic-signals.ts';
import { sanitizeUserFacingProse } from './text-format.ts';

export type PublicMainResultStatus =
  | 'Verified by available evidence'
  | 'Indicators detected'
  | 'Partially verified'
  | 'Unable to verify'
  | 'Conflicting evidence'
  | 'Insufficient evidence';

const FORBIDDEN_PUBLIC_TERMS: Array<[RegExp, string]> = [
  [/\bTIGAS(?:\s+ViT)?\b/gi, 'automated image check'],
  [/\bSightengine\b/gi, 'external media check'],
  [/\bHive\s+AI\b/gi, 'external media check'],
  [/\bResemble\s+(?:Detect|AI)\b/gi, 'external media check'],
  [/\bResemble\b/gi, 'external media check'],
  [/\bVirusTotal\b/gi, 'web security screening'],
  [/\bGoogle\s+Web\s+Risk\b/gi, 'web security screening'],
  [/\bDeepgram\b/gi, 'speech transcription'],
  [/\bElevenLabs\b/gi, 'speech synthesis service'],
  [/\bWav2Vec2\/?AASIST\/?RawNet2\b/gi, 'voice authenticity check'],
  [/\bSHA-?256(?:\s+hash|\s+fingerprint|\s+digest|\s+integrity)?\b/gi, 'file integrity check'],
  [/\bFastAPI\b|\bPyTorch\b|\bHugging Face\b/gi, 'verification service'],
  [/\bPython\s+service(?:\s+unavailable)?\b/gi, 'automated verification check'],
  [/\bModel\s+Not\s+Connected\b/gi, 'Unable to verify'],
  [/\bModel\s+not\s+configured\b/gi, 'Unable to verify'],
  [/\bAI\s+image\s+model\s+not\s+connected\b/gi, 'Unable to verify'],
  [/\bDeepfake\s+detection\s+model\s+not\s+connected\b/gi, 'Unable to verify'],
  [/\bAudio\s+deepfake\s+model\s+not\s+connected\b/gi, 'Unable to verify'],
  [/\bManipulation\s+model\s+not\s+connected\b/gi, 'Unable to verify'],
  [/\bAPI\s+Not\s+Configured\b/gi, 'Unable to verify'],
  [/\bEndpoint\s+Missing\b/gi, 'Unable to verify'],
  [/\bDetector\s+Not\s+Available\b/gi, 'Unable to verify'],
  [/\bModel\s+response\s+malformed\b/gi, 'Unable to verify'],
  [/\bProvider\s+not\s+configured\b/gi, 'Unable to verify'],
  [/\bProvider\s+unavailable\b/gi, 'Unable to verify'],
  [/\bnot_configured\b/gi, 'unable to verify'],
  [/\bGEMINI_API_KEY\b|\bIMAGE_ML_ENDPOINT\b|\bIMAGE_MANIPULATION_ML_ENDPOINT\b|\bVIDEO_ML_ENDPOINT\b|\bAUDIO_ML_ENDPOINT\b|\bTEXT_ML_ENDPOINT\b|\bSIGHTENGINE_API_USER\b|\bSIGHTENGINE_API_SECRET\b|\bHIVE_API_KEY\b|\bRESEMBLE_DETECT_API_KEY\b|\bRESEMBLE_API_KEY\b|\bTAVILY_API_KEY\b|\bBRAVE_SEARCH_API_KEY\b|\bGOOGLE_FACT_CHECK_API_KEY\b|\bFACT_CHECK_KEY\b|\bGOOGLE_CLOUD_VISION_API_KEY\b|\bSERPAPI_API_KEY\b|\bVIRUSTOTAL_API_KEY\b|\bGOOGLE_WEB_RISK\b|\bDEEPGRAM_API_KEY\b|\bELEVENLABS_API_KEY\b|\bDATABASE_URL\b|\bALLOW_INTERNAL_ML_ENDPOINTS\b|\bML_SERVICE_TOKEN\b/g, ''],
  [/\bDegraded\s+Mode\b/gi, 'Limited Check'],
];

/**
 * Strips any developer jargon, model filenames, env var keys, internal enum names,
 * or raw percentage confidence scores from strings sent to ordinary users.
 */
export function cleanPublicText(input: string | null | undefined, fallback = ''): string {
  const step1 = sanitizeUserFacingProse(input);
  let text = step1 || fallback;
  if (!text) return '';

  for (const [pattern, replacement] of FORBIDDEN_PUBLIC_TERMS) {
    text = text.replace(pattern, replacement);
  }

  return text
    .replace(/\s+\(\s*\)/g, '')
    .replace(/\(\s*->\s*[^)]*\)/g, '')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function buildPublicMediaAuthenticity(params: {
  modality: 'image' | 'video' | 'audio';
  detectorResults: DetectorResultRecord[];
  provenance: ProvenanceMetadata;
  imageSignals?: ImageSignalAnalysis;
  videoSignals?: VideoSignalAnalysis;
  audioSignals?: AudioSignalAnalysis;
  screenshotTamperingCues?: string[];
  hasFaces?: boolean;
}): {
  status: string;
  summary: string;
  hasSyntheticOrManipIndicators: boolean;
  hasConflict: boolean;
  publicDetectors: DetectorResultRecord[];
  publicFindings: string[];
} {
  const {
    modality,
    detectorResults,
    provenance,
    imageSignals,
    videoSignals,
    audioSignals,
    screenshotTamperingCues = [],
  } = params;

  const configured = detectorResults.filter((d) => d.status === 'configured');
  const syntheticHits = configured.filter((d) =>
    /synthetic|suspicious|deepfake|generated/i.test(d.verdictLabel),
  );
  const authenticHits = configured.filter((d) =>
    /authentic/i.test(d.verdictLabel),
  );
  const declaresAiInC2pa = Boolean(
    provenance.declaredDigitalSource &&
      /trainedAlgorithmicMedia/i.test(provenance.declaredDigitalSource),
  );
  const localSignalHit = Boolean(
    imageSignals?.localizedAnomalyDetected || screenshotTamperingCues.length > 0,
  );
  const hasConflict = syntheticHits.length > 0 && authenticHits.length > 0;
  const hasSyntheticOrManipIndicators =
    syntheticHits.length > 0 || declaresAiInC2pa || localSignalHit;

  let status = 'Unable to verify';
  let summary = '';

  if (hasConflict) {
    status = 'Conflicting evidence';
    summary =
      modality === 'image'
        ? 'Different verification checks produced conflicting signals about whether this image was altered or AI-generated. Review the individual checks and source context carefully.'
        : modality === 'video'
          ? 'Different verification checks produced conflicting signals for this video. Review the sampled frames, spoken words, and individual checks carefully.'
          : 'Different verification checks produced conflicting signals for this audio clip. Review the acoustic notes and spoken transcript carefully.';
  } else if (hasSyntheticOrManipIndicators) {
    status = 'Indicators detected';
    if (declaresAiInC2pa) {
      summary =
        'File metadata includes a content declaration indicating this media was created or edited using generative AI tools.';
    } else if (syntheticHits.length > 0) {
      summary =
        modality === 'image'
          ? 'Automated screening detected signs consistent with AI generation or visual alteration.'
          : modality === 'video'
            ? 'Automated screening flagged signs of visual manipulation or synthetic generation in sampled frames.'
            : 'Automated screening flagged signs consistent with synthetic or cloned speech.';
    } else {
      summary =
        screenshotTamperingCues[0] ||
        imageSignals?.summary ||
        'Noticeable localized differences were observed that may indicate editing or overlay changes.';
    }
  } else if (configured.length > 0 && authenticHits.length > 0) {
    status = 'No manipulation indicators detected';
    summary =
      modality === 'image'
        ? 'Automated screening did not find clear indicators of AI generation or face manipulation, though heavy compression or subtle manual edits can still hide clues.'
        : modality === 'video'
          ? 'Automated screening did not find clear deepfake indicators across the sampled frames, though this does not prove every moment of the clip is unedited.'
          : 'Automated voice screening did not find clear indicators of synthetic speech, though background noise or re-encoding can reduce precision.';
  } else {
    status = 'Unable to verify';
    if (modality === 'image') {
      summary =
        'We checked visual structure, file credentials, and compression uniformity, but we could not conclusively establish whether this image was generated by AI or edited.';
    } else if (modality === 'video') {
      summary =
        'We reviewed sampled video frames and audio continuity, but we could not conclusively determine whether this clip is authentic or synthetic.';
    } else {
      summary =
        audioSignals?.isSilent
          ? 'This recording contains silence or negligible sound, so voice authenticity could not be evaluated.'
          : 'We reviewed the audio signal and spoken transcript, but we could not conclusively determine whether this voice recording is genuine or artificially generated.';
    }
  }

  // Convert detector records to clean user-safe cards (never expose env vars, model filenames, or raw error codes)
  const publicDetectors: DetectorResultRecord[] = [];
  for (const det of detectorResults) {
    if (det.status === 'not_configured' || det.status === 'unavailable' || det.status === 'malformed') {
      if (det.category === 'external_api') continue; // omit optional third-party slots when inactive
      const fallbackText =
        det.category === 'ai_generated'
          ? 'We could not establish whether this image was generated by AI.'
          : det.category === 'manipulation'
            ? 'We could not complete a pixel-level editing localization check for this image.'
            : det.category === 'audio_spoof'
              ? 'We could not conclusively determine whether this voice is real or artificially generated.'
              : 'We could not complete automated deepfake screening for this video.';
      publicDetectors.push({
        ...det,
        status: 'unavailable',
        displayName:
          det.category === 'ai_generated'
            ? 'AI-Generated Image Check'
            : det.category === 'manipulation'
              ? 'Editing & Tampering Check'
              : det.category === 'audio_spoof'
                ? 'Voice Authenticity Check'
                : 'Video Deepfake Check',
        modelName: 'Automated check',
        verdictLabel: 'Unable to verify',
        summary: fallbackText,
        confidenceNote: null,
        evaluationMetricsNote: null,
        limitations: 'Standard visual, metadata, and signal checks still completed.',
      });
      continue;
    }

    publicDetectors.push({
      ...det,
      displayName: cleanPublicText(det.displayName, 'Automated Check'),
      modelName: 'Automated check',
      verdictLabel: cleanPublicText(det.verdictLabel, 'Completed'),
      summary: cleanPublicText(det.summary).replace(/\b\d+(?:\.\d+)?%/g, 'measurable likelihood'),
      confidenceNote: null,
      evaluationMetricsNote: null,
      limitations: cleanPublicText(det.limitations),
      suspiciousTimestamps: det.suspiciousTimestamps?.map((ts) => ({
        timestamp: ts.timestamp,
        note: cleanPublicText(ts.note, 'Segment flagged for review').replace(/\(\d+%\)/g, '').trim(),
      })),
    });
  }

  const publicFindings: string[] = [];
  if (modality === 'image' && imageSignals?.executed) {
    publicFindings.push(imageSignals.summary);
  } else if (modality === 'video' && videoSignals?.executed) {
    publicFindings.push(videoSignals.summary);
    if (videoSignals.abruptTransitions.length > 0) {
      const tsList = videoSignals.abruptTransitions.map((t) => t.timestamp).join(', ');
      publicFindings.push(`Abrupt visual jump observed between sampled frames around ${tsList}.`);
    }
  } else if (modality === 'audio' && audioSignals?.executed) {
    publicFindings.push(audioSignals.summary);
    if (audioSignals.suspiciousTimestamps.length > 0) {
      const tsList = audioSignals.suspiciousTimestamps.map((t) => t.timestamp).join(', ');
      publicFindings.push(`Abrupt sound or background shift noted around ${tsList}.`);
    }
  }

  return {
    status,
    summary,
    hasSyntheticOrManipIndicators,
    hasConflict,
    publicDetectors,
    publicFindings,
  };
}

export function resolvePublicMainVerdict(params: {
  modality: Modality;
  misinformationStatus: string;
  mediaAuthenticityStatus: string;
  hasSyntheticOrManipIndicators: boolean;
  hasMediaConflict: boolean;
  hasFactualClaims: boolean;
  crossModal?: CrossModalAnalysisResult;
  screenshotComparison?: NewsScreenshotComparison;
  inspectionUnavailable?: boolean;
}): PublicMainResultStatus {
  const {
    modality,
    misinformationStatus,
    hasSyntheticOrManipIndicators,
    hasMediaConflict,
    hasFactualClaims,
    crossModal,
    screenshotComparison,
    inspectionUnavailable,
  } = params;

  const misLower = misinformationStatus.trim().toLowerCase();

  if (hasMediaConflict || misLower === 'conflicting evidence') {
    return 'Conflicting evidence';
  }

  // Visual tampering / synthetic media indicators / contradicted claims
  if (
    hasSyntheticOrManipIndicators ||
    misLower === 'contradicted' ||
    screenshotComparison?.assessment === 'Signs of Visual Manipulation' ||
    screenshotComparison?.assessment === 'Claim Contradicted by Reliable Sources' ||
    screenshotComparison?.assessment === 'Misleading or Altered News Context' ||
    crossModal?.status === 'Inconsistent'
  ) {
    return 'Indicators detected';
  }

  if (hasFactualClaims || modality === 'text') {
    if (misLower === 'supported') {
      return 'Verified by available evidence';
    }
    if (misLower === 'mixed' || misLower === 'partially supported') {
      return 'Partially verified';
    }
    if (misLower === 'misleading or missing context') {
      return 'Indicators detected';
    }
    if (misLower === 'insufficient evidence' || misLower === 'unverified') {
      return 'Insufficient evidence';
    }
    if (misLower === 'unable to verify' || inspectionUnavailable) {
      return 'Unable to verify';
    }
  }

  if (inspectionUnavailable) {
    return 'Unable to verify';
  }

  if (
    screenshotComparison?.assessment === 'Likely Authentic Source Match' ||
    screenshotComparison?.assessment === 'Claim Supported by Available Evidence'
  ) {
    return 'Verified by available evidence';
  }

  if (params.mediaAuthenticityStatus === 'No manipulation indicators detected') {
    return 'Verified by available evidence';
  }

  return 'Unable to verify';
}

export function sanitizePublicInvestigationDetail(detail: {
  investigation: Omit<InvestigationDetail['investigation'], 'modality' | 'createdAt' | 'modelStatus'> & {
    modality: string;
    createdAt: string | Date;
    modelStatus: string;
  };
  claims: InvestigationDetail['claims'];
  evidence: Array<
    Omit<InvestigationDetail['evidence'][number], 'stance' | 'credibilityTier'> & {
      stance: string;
      credibilityTier?: string | null;
    }
  >;
}): InvestigationDetail {
  const inv = detail.investigation;
  const fm = inv.fileMetadataJson;

  const sanitizedFileMeta: FileMetadataRecord | null = fm
    ? {
        ...fm,
        sha256: fm.sha256,
        details: fm.details ? cleanPublicText(fm.details) : undefined,
        manipulationFindings: fm.manipulationFindings?.map((f) => cleanPublicText(f)).filter(Boolean),
        visualInspectionError: fm.visualInspectionError
          ? cleanPublicText(fm.visualInspectionError, 'Visual check temporarily unavailable.')
          : undefined,
        audioInspectionError: fm.audioInspectionError
          ? cleanPublicText(fm.audioInspectionError, 'Audio check temporarily unavailable.')
          : undefined,
        reverseImageSearch: fm.reverseImageSearch
          ? {
              ...fm.reverseImageSearch,
              status:
                fm.reverseImageSearch.status === 'not_configured'
                  ? 'unavailable'
                  : fm.reverseImageSearch.status,
              providerName: cleanPublicText(fm.reverseImageSearch.providerName, 'Web Archive'),
              summary: cleanPublicText(
                fm.reverseImageSearch.summary,
                'No matching earlier publication was found in open reference archives.',
              ),
              envVarHint: undefined,
              limitations: cleanPublicText(fm.reverseImageSearch.limitations),
            }
          : undefined,
        detectorResults: fm.detectorResults?.map((det) => ({
          ...det,
          status: det.status === 'configured' ? 'configured' : 'unavailable',
          displayName: cleanPublicText(det.displayName, 'Automated check'),
          modelName: 'Automated check',
          verdictLabel: cleanPublicText(det.verdictLabel, 'Unable to verify'),
          summary: cleanPublicText(det.summary),
          confidenceNote: null,
          evaluationMetricsNote: null,
          limitations: cleanPublicText(det.limitations),
        })),
        videoDistinctions: fm.videoDistinctions
          ? {
              aiGeneratedStatus: cleanPublicText(fm.videoDistinctions.aiGeneratedStatus),
              faceSwapStatus: cleanPublicText(fm.videoDistinctions.faceSwapStatus),
              lipSyncStatus: cleanPublicText(fm.videoDistinctions.lipSyncStatus),
              outOfContextStatus: cleanPublicText(fm.videoDistinctions.outOfContextStatus),
              unverifiedClaimsCount: fm.videoDistinctions.unverifiedClaimsCount,
            }
          : undefined,
        crossModalAnalysis: fm.crossModalAnalysis
          ? {
              ...fm.crossModalAnalysis,
              summary: cleanPublicText(fm.crossModalAnalysis.summary),
              inconsistencies: fm.crossModalAnalysis.inconsistencies.map((i) => cleanPublicText(i)).filter(Boolean),
              supportingCues: fm.crossModalAnalysis.supportingCues.map((i) => cleanPublicText(i)).filter(Boolean),
              note: cleanPublicText(fm.crossModalAnalysis.note),
            }
          : undefined,
        provenanceMetadata: fm.provenanceMetadata
          ? {
              ...fm.provenanceMetadata,
              c2paSummary: cleanPublicText(fm.provenanceMetadata.c2paSummary),
            }
          : undefined,
        urlSafetyCheck: fm.urlSafetyCheck
          ? {
              url: fm.urlSafetyCheck.url,
              status: fm.urlSafetyCheck.status === 'not_configured' ? 'unavailable' : fm.urlSafetyCheck.status,
              summary: cleanPublicText(fm.urlSafetyCheck.summary),
              findings: fm.urlSafetyCheck.findings?.map((f) => cleanPublicText(f)).filter(Boolean),
              note: cleanPublicText(fm.urlSafetyCheck.note),
            }
          : undefined,
      }
    : null;

  const exp = inv.explanationJson;
  const sanitizedExp: ProofExplanation | null | undefined = exp
    ? {
        ...exp,
        plainVerdict: cleanPublicText(exp.plainVerdict, 'Unable to verify'),
        whyTrue: (exp.whyTrue || []).map((x) => cleanPublicText(x)).filter(Boolean),
        whyFalse: (exp.whyFalse || []).map((x) => cleanPublicText(x)).filter(Boolean),
        whySuspicious: (exp.whySuspicious || []).map((x) => cleanPublicText(x)).filter(Boolean),
        nextStepAdvice: cleanPublicText(exp.nextStepAdvice),
        degradedWarning: exp.degradedWarning ? cleanPublicText(exp.degradedWarning) : undefined,
        transparency: undefined, // Never expose developer check-coverage table in public responses
      }
    : exp;

  return {
    investigation: {
      ...inv,
      modality: inv.modality as Modality,
      createdAt: inv.createdAt instanceof Date ? inv.createdAt.toISOString() : inv.createdAt,
      modelStatus: inv.modelStatus === 'configured' ? 'configured' : 'unavailable',
      analysisStatus: inv.analysisStatus,
      analysisNotice: inv.analysisNotice ? cleanPublicText(inv.analysisNotice) : undefined,
      title: cleanPublicText(inv.title),
      fileMetadataJson: sanitizedFileMeta,
      explanationJson: sanitizedExp,
      misinformationStatus: cleanPublicText(inv.misinformationStatus),
      misinformationSummary: cleanPublicText(inv.misinformationSummary),
      mediaAuthenticityStatus: cleanPublicText(inv.mediaAuthenticityStatus, 'Unable to verify'),
      mediaAuthenticitySummary: cleanPublicText(inv.mediaAuthenticitySummary),
      modelName: 'TruthLens Verification',
      confidenceNote: null,
      limitationsNote: cleanPublicText(
        inv.limitationsNote,
        'Results reflect the available evidence, visual cues, and metadata observed at the time of inspection.',
      ),
    },
    claims: (detail.claims || []).map((c) => ({
      ...c,
      nliModelStatus: 'Evidence Comparison',
      reasoning: cleanPublicText(c.reasoning),
    })),
    evidence: (detail.evidence || []).map((e) => ({
      ...e,
      stance:
        e.stance === 'supporting' || e.stance === 'contradicting'
          ? e.stance
          : 'inconclusive',
      credibilityTier: (e.credibilityTier ?? undefined) as InvestigationDetail['evidence'][number]['credibilityTier'],
      snippet: cleanPublicText(e.snippet),
    })),
  };
}

export function buildCleanMediaTransparencyChecks(checks: PipelineCheckStatus[]): PipelineCheckStatus[] {
  return checks.map((c) => ({
    id: c.id,
    label: cleanPublicText(c.label),
    status: c.status,
    detail: cleanPublicText(c.detail),
  }));
}

export function buildPublicVideoDistinctions(params: {
  hasFaces: boolean;
  detectorResults: DetectorResultRecord[];
  crossModal: CrossModalAnalysisResult;
  unverifiedClaimsCount: number;
}): VideoDistinctionBreakdown {
  const videoMlConfigured = params.detectorResults.find(
    (d) =>
      (d.category === 'video_deepfake' || d.detectorId === 'external_sightengine_video') &&
      d.status === 'configured',
  );
  const lipSyncConfigured = params.detectorResults.find(
    (d) => d.detectorId === 'external_sightengine_lipsync' && d.status === 'configured',
  );

  return {
    aiGeneratedStatus: videoMlConfigured
      ? cleanPublicText(videoMlConfigured.verdictLabel)
      : 'We could not confirm whether this video was generated by AI.',
    faceSwapStatus: !params.hasFaces
      ? 'Not applicable (no clear human faces appeared in the sampled frames).'
      : videoMlConfigured
        ? cleanPublicText(videoMlConfigured.verdictLabel)
        : 'We could not confirm whether faces in this video were altered.',
    lipSyncStatus: !params.hasFaces
      ? 'Not applicable (no clear speaker face appeared in the sampled frames).'
      : lipSyncConfigured
        ? cleanPublicText(lipSyncConfigured.verdictLabel)
        : 'We could not establish whether the visible mouth movements match the audio.',
    outOfContextStatus:
      params.crossModal.status === 'Inconsistent'
        ? 'Caption or text does not match the video content.'
        : params.crossModal.status === 'Consistent'
          ? 'Caption, visible scenes, and spoken words describe consistent content.'
          : 'No external caption or source context was available to confirm event details.',
    unverifiedClaimsCount: params.unverifiedClaimsCount,
  };
}

export type ThemePreference = 'dark-forensic' | 'light-professional' | 'coffee' | 'system';
export type ResolvedTheme = 'dark-forensic' | 'light-professional' | 'coffee';

export type Modality = 'text' | 'image' | 'video' | 'audio';

export type FactCheckVerdict =
  | 'Supported'
  | 'Contradicted'
  | 'Partially supported'
  | 'Misleading or missing context'
  | 'Insufficient evidence'
  | 'Unable to verify'
  | 'Mixed'
  | 'Unverified'
  | 'Not Evaluated';

export type SourceCredibilityTier =
  | 'official_primary'
  | 'government_institutional'
  | 'peer_reviewed'
  | 'fact_checker'
  | 'major_news'
  | 'encyclopedic_reference'
  | 'general_web'
  | 'user_submitted';

export type DetectorCategory =
  | 'ai_generated'
  | 'manipulation'
  | 'audio_spoof'
  | 'video_deepfake'
  | 'text_classifier'
  | 'external_api'
  | 'reverse_image';

export interface SuspiciousRegionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  score?: number;
}

export interface SuspiciousTimestampRange {
  timestamp: string;
  score?: number;
  note?: string;
}

export interface DetectorResultRecord {
  detectorId: string;
  category: DetectorCategory;
  displayName: string;
  modelName: string;
  status: 'configured' | 'not_configured' | 'unavailable' | 'malformed';
  verdictLabel: string;
  summary: string;
  confidenceNote?: string | null;
  evaluationMetricsNote?: string | null;
  heatmapDataUrl?: string | null;
  suspiciousRegions?: SuspiciousRegionBox[];
  suspiciousTimestamps?: SuspiciousTimestampRange[];
  limitations: string;
}

export interface CrossModalAnalysisResult {
  status: 'Consistent' | 'Inconsistent' | 'Unclear' | 'Not Applicable';
  summary: string;
  modalitiesCompared: string[];
  inconsistencies: string[];
  supportingCues: string[];
  note: string;
}

export interface PipelineCheckStatus {
  id: string;
  label: string;
  status: 'succeeded' | 'failed' | 'unavailable' | 'not_configured' | 'skipped';
  detail: string;
  envVarHint?: string;
}

export interface PipelineTransparency {
  searchMode: 'live_web_evidence' | 'limited_open_indexes' | 'model_only_fallback' | 'not_applicable';
  evidenceProvidersUsed: string[];
  fullArticlesExtractedCount: number;
  checks: PipelineCheckStatus[];
}

export interface ReverseImageMatch {
  title: string;
  pageUrl: string;
  imageUrl?: string | null;
  sourceProvider: string;
  earliestDate?: string | null;
  note?: string;
}

export interface ReverseImageSearchResult {
  status: 'configured' | 'not_configured' | 'unavailable' | 'partial_archive';
  providerName: string;
  summary: string;
  webEntities: string[];
  matchingPages: ReverseImageMatch[];
  earlierAppearanceFound: boolean;
  envVarHint?: string;
  limitations: string;
}

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  role: string;
  themePreference: ThemePreference;
  cookieConsent: 'essential' | 'preferences' | 'declined';
  emailVerified: boolean;
  createdAt: string;
}

export interface MlModelStatusSummary {
  modality: string;
  configured: boolean;
  endpointEnvVar: string;
  targetFramework: string;
  preprocessingSpec: string;
  datasetLimitations: string;
}

export interface MediaKeyFrame {
  timestamp: string;
  dataUrl: string;
  note?: string;
}

export interface AudioTranscriptSegment {
  timestamp: string;
  text: string;
}

export interface FilmSourceIdentification {
  isMovieInquiry: boolean;
  identifiedTitle?: string | null;
  confidence?: string | null;
  notes: string;
}

export interface VideoDistinctionBreakdown {
  aiGeneratedStatus: string;
  faceSwapStatus: string;
  lipSyncStatus: string;
  outOfContextStatus: string;
  unverifiedClaimsCount: number;
}

export type UniversalImageCategory =
  | 'news_screenshot'
  | 'social_screenshot'
  | 'meme_or_infographic'
  | 'document_or_webpage'
  | 'photograph'
  | 'artwork_or_synthetic'
  | 'unknown';

export type UniversalVideoCategory =
  | 'news_broadcast'
  | 'interview_or_speech'
  | 'camera_recording'
  | 'screen_recording'
  | 'edited_or_filtered'
  | 'synthetic_video'
  | 'unknown';

export type UniversalAudioCategory =
  | 'speech'
  | 'music'
  | 'mixed'
  | 'silence_or_tone'
  | 'unknown';

export type NewsScreenshotVerdict =
  | 'Likely Authentic Source Match'
  | 'Signs of Visual Manipulation'
  | 'Misleading or Altered News Context'
  | 'Claim Contradicted by Reliable Sources'
  | 'Claim Supported by Available Evidence'
  | 'No Reliable Original Source Found'
  | 'Inconclusive — More Evidence Needed';

export interface ContentClassification {
  modality: 'image' | 'video' | 'audio';
  category: UniversalImageCategory | UniversalVideoCategory | UniversalAudioCategory;
  categoryLabel: string;
  hasFaces: boolean;
  hasLegibleText: boolean;
  hasNewsOrFactualClaims: boolean;
  applicableChecks: string[];
  notApplicableChecks: Array<{ check: string; reason: string }>;
}

export interface ProvenanceMetadata {
  c2paPresent: boolean;
  c2paStatusLabel: string;
  c2paSummary: string;
  declaredDigitalSource?: string | null;
  softwareHints: string[];
}

export interface NewsScreenshotExtraction {
  isNewsOrSocialScreenshot: boolean;
  headline?: string | null;
  articleText?: string | null;
  publisherName?: string | null;
  visibleLogoOrBranding?: string | null;
  publishedDateOrTime?: string | null;
  namesAndLocations: string[];
  visibleClaims: string[];
  captionsAndLabels: string[];
  visibleUrls: string[];
  visualTamperingCues: string[];
  harmlessCompressionNote?: string | null;
}

export interface NewsScreenshotComparison {
  assessment: NewsScreenshotVerdict;
  originalSourceFound: boolean;
  matchedSource?: {
    title: string;
    publisher: string;
    url: string;
    publishedDate?: string | null;
    relevanceReason: string;
  } | null;
  differences: string[];
  whatWeFound: string;
  visualAuthenticitySummary: string;
  originalSourceSummary: string;
  claimVerificationSummary: string;
  whatThisMeans: string;
}

export interface AssessmentDimension {
  dimension:
    | 'media_origin'
    | 'media_manipulation'
    | 'context_authenticity'
    | 'factual_accuracy'
    | 'source_provenance';
  title: string;
  status: string;
  summary: string;
  applicable: boolean;
  basis?: string;
}

export interface FiveDimensionAssessment {
  mediaOrigin: AssessmentDimension;
  mediaManipulation: AssessmentDimension;
  contextAuthenticity: AssessmentDimension;
  factualAccuracy: AssessmentDimension;
  sourceProvenance: AssessmentDimension;
  detectorEnsemble?: {
    providersRun: number;
    disagreementDetected: boolean;
    summary: string;
    providerOutputs: Array<{
      provider: string;
      checkType: string;
      verdict: string;
      scoreDetail?: string | null;
    }>;
  };
}

export interface UrlSafetyCheckResult {
  url: string;
  status: 'safe' | 'suspicious' | 'unsafe' | 'unavailable' | 'not_configured';
  summary: string;
  findings?: string[];
  note: string;
}

export interface FileMetadataRecord {
  sessionId?: string;
  verifiedUpload?: boolean;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  details?: string;
  previewDataUrl?: string;
  ocrText?: string;
  visualEntities?: string[];
  manipulationFindings?: string[];
  visualInspectionStatus?: 'ok' | 'unavailable';
  visualInspectionError?: string;
  audioInspectionStatus?: 'ok' | 'unavailable';
  audioInspectionError?: string;
  keyFrames?: MediaKeyFrame[];
  filmSourceIdentification?: FilmSourceIdentification;
  audioTranscript?: {
    hasSpeech: boolean;
    fullText: string;
    segments: AudioTranscriptSegment[];
    durationLabel?: string;
  };
  videoAudioTranscript?: {
    hasSpeech: boolean;
    fullText: string;
    segments: AudioTranscriptSegment[];
    durationLabel?: string;
  };
  reverseImageSearch?: ReverseImageMatch[] extends never ? never : ReverseImageSearchResult;
  urlSafetyCheck?: UrlSafetyCheckResult;
  videoDistinctions?: VideoDistinctionBreakdown;
  detectorResults?: DetectorResultRecord[];
  crossModalAnalysis?: CrossModalAnalysisResult;
  contentClassification?: ContentClassification;
  provenanceMetadata?: ProvenanceMetadata;
  newsScreenshotExtraction?: NewsScreenshotExtraction;
  newsScreenshotComparison?: NewsScreenshotComparison;
  fiveDimensionAssessment?: FiveDimensionAssessment;
}

export interface MultilingualMeta {
  detectedLanguageCode: string;
  detectedLanguageName: string;
  inputLanguageMode: 'auto' | 'manual';
  selectedInputLanguage: string;
  resultLanguageCode: string;
  resultLanguageName: string;
  isMixedLanguage: boolean;
  supportLevel: 'supported' | 'partial' | 'limited';
  supportNotice: string;
  usedTranslationFallback: boolean;
  preservedOriginalText: string;
  englishTranslationFallback?: string | null;
}

export interface ProofExplanation {
  plainVerdict: string;
  whyTrue: string[];
  whyFalse: string[];
  whySuspicious: string[];
  nextStepAdvice: string;
  degradedWarning?: string;
  multilingual?: MultilingualMeta;
  transparency?: PipelineTransparency;
}

export interface InvestigationRecord {
  id: number;
  userId: number;
  sessionId?: string;
  verifiedUpload?: boolean;
  modality: Modality;
  title: string;
  sourceUrl: string | null;
  inputContent: string | null;
  fileMetadataJson: FileMetadataRecord | null;
  explanationJson?: ProofExplanation | null;
  misinformationStatus: string;
  misinformationSummary: string;
  mediaAuthenticityStatus: string;
  mediaAuthenticitySummary: string;
  modelName: string;
  modelStatus: 'configured' | 'not_configured' | 'unavailable';
  analysisStatus?: 'completed' | 'partially_completed' | 'unavailable';
  analysisNotice?: string;
  confidenceNote: string | null;
  limitationsNote: string;
  createdAt: string;
}

export interface ClaimRecord {
  id: number;
  investigationId: number;
  claimText: string;
  verdict: FactCheckVerdict | string;
  nliModelStatus: string;
  reasoning: string;
}

export interface EvidenceRecord {
  id: number;
  investigationId: number;
  claimId: number | null;
  sourceName: string;
  sourceUrl: string;
  publishedDate: string | null;
  snippet: string;
  stance: 'supporting' | 'contradicting' | 'inconclusive';
  credibilityTier?: SourceCredibilityTier;
  fullTextExtracted?: boolean;
  languageCode?: string;
  isTranslatedSummary?: boolean;
  investigationTitle?: string;
  modality?: Modality;
  createdAt?: string;
}

export interface InvestigationDetail {
  investigation: InvestigationRecord;
  claims: ClaimRecord[];
  evidence: EvidenceRecord[];
}

export interface DashboardSummary {
  totalInvestigations: number;
  totalEvidenceItems: number;
  modalityCounts: Record<Modality, number>;
  verdictCounts: Record<string, number>;
  recentInvestigations: InvestigationRecord[];
  mlModels: MlModelStatusSummary[];
}

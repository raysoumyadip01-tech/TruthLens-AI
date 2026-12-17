import type { DetectorResultRecord, Modality } from '../types/truthlens.ts';
import type {
  AudioSignalAnalysis,
  ImageSignalAnalysis,
  VideoSignalAnalysis,
} from './forensic-signals.ts';
import { getMlConfigurationStatus } from './ml-adapters.ts';

export type DiagnosticExecutionStatus =
  | 'configured_executed'
  | 'not_configured'
  | 'unavailable'
  | 'malformed'
  | 'skipped';

export interface InternalDetectorDiagnostic {
  detectorName: string;
  modality: Modality | 'cross_modal';
  executionStatus: DiagnosticExecutionStatus;
  result: string;
  evidence: string;
  confidence: string | null;
  processingTimeMs: number;
  errorInfo: string | null;
  modelVersion: string;
}

export interface DiagnosticRunRecord {
  sessionId: string;
  timestamp: string;
  modality: Modality;
  totalDurationMs: number;
  detectors: InternalDetectorDiagnostic[];
  notes: string[];
}

const MAX_DIAGNOSTIC_RUNS = 50;
const recentDiagnosticRuns: DiagnosticRunRecord[] = [];

export function mapDetectorRecordToDiagnostic(
  modality: Modality,
  det: DetectorResultRecord,
  processingTimeMs = 0,
): InternalDetectorDiagnostic {
  const executionStatus: DiagnosticExecutionStatus =
    det.status === 'configured'
      ? 'configured_executed'
      : det.status === 'not_configured'
        ? 'not_configured'
        : det.status === 'malformed'
          ? 'malformed'
          : 'unavailable';

  return {
    detectorName: det.displayName,
    modality,
    executionStatus,
    result: det.verdictLabel,
    evidence: det.summary,
    confidence: det.confidenceNote ?? null,
    processingTimeMs,
    errorInfo:
      det.status === 'unavailable' || det.status === 'malformed' ? det.summary : null,
    modelVersion: det.modelName,
  };
}

export function mapSignalAnalysisToDiagnostic(
  modality: Modality,
  signal: ImageSignalAnalysis | VideoSignalAnalysis | AudioSignalAnalysis,
): InternalDetectorDiagnostic {
  if (modality === 'image') {
    const img = signal as ImageSignalAnalysis;
    return {
      detectorName: 'FFmpeg JPEG Recompression ELA Residual Check',
      modality: 'image',
      executionStatus: img.executed ? 'configured_executed' : 'unavailable',
      result: img.localizedAnomalyDetected ? 'Localized Residual Anomaly' : 'Uniform / No Localized Cue',
      evidence: `meanResidual=${img.meanResidual}, medianBlock=${img.medianBlockResidual}, maxBlock=${img.maxBlockResidual}, regions=${img.suspiciousRegions.length}`,
      confidence: null,
      processingTimeMs: img.processingTimeMs,
      errorInfo: img.errorInfo ?? null,
      modelVersion: 'ffmpeg-4x4-ela-v1',
    };
  }
  if (modality === 'video') {
    const vid = signal as VideoSignalAnalysis;
    return {
      detectorName: 'FFmpeg Temporal Continuity & Frame Sampling Check',
      modality: 'video',
      executionStatus: vid.executed ? 'configured_executed' : 'unavailable',
      result: vid.abruptTransitions.length > 0
        ? 'Abrupt Frame Transitions Observed'
        : vid.frozenRunDetected
          ? 'Repeated Static Frames Observed'
          : 'Continuous Sampled Transitions',
      evidence: `sampledFrames=${vid.sampledFrameCount}, durationSec=${vid.durationSec}, fps=${vid.fps ?? 'unknown'}, abruptCuts=${vid.abruptTransitions.length}`,
      confidence: null,
      processingTimeMs: vid.processingTimeMs,
      errorInfo: vid.errorInfo ?? null,
      modelVersion: 'ffmpeg-temporal-sampler-v1',
    };
  }

  const aud = signal as AudioSignalAnalysis;
  return {
    detectorName: 'FFmpeg 16kHz Mono PCM Acoustic Continuity Check',
    modality: 'audio',
    executionStatus: aud.executed ? 'configured_executed' : 'unavailable',
    result: aud.isSilent
      ? 'Silent Audio'
      : aud.isSteadyTone
        ? 'Steady Uniform Tone'
        : aud.discontinuityDetected
          ? 'Acoustic Discontinuity Observed'
          : 'Continuous Acoustic Profile',
    evidence: `durationSec=${aud.durationSec}, sampleRate=${aud.sampleRateNormalized}, clippingRatio=${aud.clippingRatio}, discontinuities=${aud.suspiciousTimestamps.length}`,
    confidence: null,
    processingTimeMs: aud.processingTimeMs,
    errorInfo: aud.errorInfo ?? null,
    modelVersion: 'ffmpeg-pcm16k-window-v1',
  };
}

export function recordDiagnosticRun(record: DiagnosticRunRecord): void {
  recentDiagnosticRuns.unshift(record);
  if (recentDiagnosticRuns.length > MAX_DIAGNOSTIC_RUNS) {
    recentDiagnosticRuns.length = MAX_DIAGNOSTIC_RUNS;
  }
}

export function getAdminDiagnosticsPayload(infra: {
  databaseOk: boolean;
  ffmpegOk: boolean;
  mediaQueue: { active: number; queued: number; maxConcurrent: number; maxQueue: number };
}) {
  return {
    timestamp: new Date().toISOString(),
    environment: {
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      tavilyConfigured: Boolean(process.env.TAVILY_API_KEY?.trim()),
      braveConfigured: Boolean(process.env.BRAVE_SEARCH_API_KEY?.trim()),
      factCheckConfigured: Boolean(process.env.GOOGLE_FACT_CHECK_API_KEY?.trim()),
      visionConfigured: Boolean(process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim()),
      serpapiConfigured: Boolean(process.env.SERPAPI_API_KEY?.trim()),
      sightengineConfigured: Boolean(
        process.env.SIGHTENGINE_API_USER?.trim() && process.env.SIGHTENGINE_API_SECRET?.trim(),
      ),
      hiveConfigured: Boolean(process.env.HIVE_API_KEY?.trim()),
      resembleConfigured: Boolean(process.env.RESEMBLE_DETECT_API_KEY?.trim()),
      internalMlAllowed: process.env.ALLOW_INTERNAL_ML_ENDPOINTS === 'true',
      mlServiceTokenSet: Boolean(process.env.ML_SERVICE_TOKEN?.trim()),
    },
    infrastructure: infra,
    configuredModels: getMlConfigurationStatus(),
    recentRuns: recentDiagnosticRuns,
  };
}

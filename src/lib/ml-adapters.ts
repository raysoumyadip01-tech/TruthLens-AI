import { z } from 'zod';
import { validateExternalHttpUrl } from '../middleware/security.ts';
import type {
  DetectorCategory,
  DetectorResultRecord,
  MlModelStatusSummary,
  Modality,
} from '../types/truthlens.ts';
import { getExternalApiStatusSummaries } from './external-detectors.ts';
import { getSearchAndIntelligenceStatusSummaries } from './web-search.ts';

export type { MlModelStatusSummary, Modality };

export interface MlAdapterResult {
  configured: boolean;
  modelStatus: 'configured' | 'not_configured';
  modelName: string;
  authenticityStatus: string;
  authenticitySummary: string;
  confidenceNote: string | null;
  limitationsNote: string;
  detectorResults: DetectorResultRecord[];
}

export type ExtendedMlTarget = Modality | 'image_manipulation';

const MODALITY_SPECS: Record<
  ExtendedMlTarget,
  Omit<MlModelStatusSummary, 'configured'>
> = {
  text: {
    modality: 'text',
    endpointEnvVar: 'TEXT_ML_ENDPOINT',
    targetFramework: 'Python FastAPI + Hugging Face Transformers (512-token linguistic signal model)',
    preprocessingSpec: 'UTF-8 normalization, 512-token truncation, claim-level framing check.',
    datasetLimitations:
      'Classifier performance depends on training domain (news vs. social posts), publication era, and language distribution. Satire and breaking news are prone to domain shift.',
  },
  image: {
    modality: 'image',
    endpointEnvVar: 'IMAGE_ML_ENDPOINT',
    targetFramework: 'PyTorch + ViT-Base-Patch16-224 (TIGAS 565-image checkpoint) + optional secondary AI-image detector',
    preprocessingSpec: 'EXIF orientation normalization, RGB conversion, 224x224 ViT image-processor normalization.',
    datasetLimitations:
      'TIGAS ViT was trained on 565 images and remains experimental until evaluated on an unseen validation/test split; detectors degrade on unseen diffusion/GAN generators and heavy JPEG compression.',
  },
  image_manipulation: {
    modality: 'image_manipulation',
    endpointEnvVar: 'IMAGE_MANIPULATION_ML_ENDPOINT',
    targetFramework: 'PyTorch Manipulation & Forgery Detector + Localization Heatmap (CASIA v2 / Columbia / Coverage target)',
    preprocessingSpec: 'RGB full-resolution / patch tiling, ELA/noise-residual + semantic splicing segmentation mask.',
    datasetLimitations:
      'Localization accuracy drops on social-media re-encoded JPEG compression, screenshots, and uncalibrated crops.',
  },
  video: {
    modality: 'video',
    endpointEnvVar: 'VIDEO_ML_ENDPOINT',
    targetFramework: 'Python FastAPI + OpenCV face alignment + PyTorch Deepfake / Face-Swap Detector',
    preprocessingSpec: 'Uniform frame sampling (1-2 fps), face detection/alignment, per-frame inference + temporal score aggregation.',
    datasetLimitations:
      'Requires visible faces/sufficient frame count; degrades under low bitrate, motion blur, occlusions, and heavy compression.',
  },
  audio: {
    modality: 'audio',
    endpointEnvVar: 'AUDIO_ML_ENDPOINT',
    targetFramework: 'PyTorch Audio Anti-Spoofing (Wav2Vec2 / AASIST / RawNet2 via FastAPI)',
    preprocessingSpec: 'FFmpeg mono resampling to 16 kHz PCM, silence trimming, waveform/spectrogram windowing.',
    datasetLimitations:
      'Sensitive to VoIP codecs, background noise, heavy equalization, and unseen neural vocoders.',
  },
};

const mlSuspiciousRegionSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
  label: z.string().max(120),
  score: z.number().min(0).max(1).optional(),
});

const mlSuspiciousTimestampSchema = z.object({
  timestamp: z.string().max(32),
  score: z.number().min(0).max(1).optional(),
  note: z.string().max(240).optional(),
});

const mlDetectorItemSchema = z.object({
  detector_id: z.string().max(80).optional(),
  detectorId: z.string().max(80).optional(),
  category: z
    .enum([
      'ai_generated',
      'manipulation',
      'audio_spoof',
      'video_deepfake',
      'text_classifier',
      'external_api',
    ])
    .optional(),
  display_name: z.string().max(120).optional(),
  displayName: z.string().max(120).optional(),
  model_name: z.string().max(160).optional(),
  modelName: z.string().max(160).optional(),
  status: z.enum(['configured', 'not_configured', 'unavailable', 'malformed']).optional(),
  label: z.string().min(1).max(120),
  summary: z.string().min(1).max(1500),
  confidence_note: z.string().max(160).nullable().optional(),
  confidenceNote: z.string().max(160).nullable().optional(),
  evaluation_metrics_note: z.string().max(500).nullable().optional(),
  evaluationMetricsNote: z.string().max(500).nullable().optional(),
  heatmap_data_url: z.string().max(400_000).nullable().optional(),
  heatmapDataUrl: z.string().max(400_000).nullable().optional(),
  suspicious_regions: z.array(mlSuspiciousRegionSchema).max(20).optional(),
  suspiciousRegions: z.array(mlSuspiciousRegionSchema).max(20).optional(),
  suspicious_timestamps: z.array(mlSuspiciousTimestampSchema).max(30).optional(),
  suspiciousTimestamps: z.array(mlSuspiciousTimestampSchema).max(30).optional(),
  limitations: z.string().max(1000).optional(),
});

const mlEndpointResponseSchema = z.object({
  label: z.string().min(1).max(120),
  summary: z.string().min(1).max(2000),
  model_name: z.string().max(160).optional(),
  modelName: z.string().max(160).optional(),
  status: z.enum(['configured', 'not_configured', 'unavailable']).optional(),
  confidence_note: z.string().max(160).nullable().optional(),
  confidenceNote: z.string().max(160).nullable().optional(),
  evaluation_metrics_note: z.string().max(500).nullable().optional(),
  evaluationMetricsNote: z.string().max(500).nullable().optional(),
  heatmap_data_url: z.string().max(400_000).nullable().optional(),
  heatmapDataUrl: z.string().max(400_000).nullable().optional(),
  suspicious_regions: z.array(mlSuspiciousRegionSchema).max(20).optional(),
  suspiciousRegions: z.array(mlSuspiciousRegionSchema).max(20).optional(),
  suspicious_timestamps: z.array(mlSuspiciousTimestampSchema).max(30).optional(),
  suspiciousTimestamps: z.array(mlSuspiciousTimestampSchema).max(30).optional(),
  limitations: z.string().max(1200).optional(),
  detectors: z.array(mlDetectorItemSchema).max(6).optional(),
});

export function validateConfiguredMlEndpoint(rawUrl: string | undefined): {
  valid: boolean;
  normalized?: string;
  reason?: string;
} {
  if (!rawUrl || !rawUrl.trim()) {
    return { valid: false, reason: 'Endpoint environment variable is not set.' };
  }
  const trimmed = rawUrl.trim();
  if (process.env.ALLOW_INTERNAL_ML_ENDPOINTS === 'true') {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { valid: false, reason: 'Invalid ML service URL syntax.' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'ML endpoint URL must use HTTP or HTTPS.' };
    }
    return { valid: true, normalized: parsed.toString() };
  }
  return validateExternalHttpUrl(trimmed);
}

export function getMlConfigurationStatus(): MlModelStatusSummary[] {
  const internalModels = (Object.keys(MODALITY_SPECS) as ExtendedMlTarget[]).map((target) => {
    const spec = MODALITY_SPECS[target];
    const endpoint = process.env[spec.endpointEnvVar];
    const valid = validateConfiguredMlEndpoint(endpoint).valid;
    return {
      ...spec,
      configured: valid,
    };
  });
  return [
    ...internalModels,
    ...getExternalApiStatusSummaries(),
    ...getSearchAndIntelligenceStatusSummaries(),
  ];
}

function defaultCategoryForTarget(target: ExtendedMlTarget): DetectorCategory {
  if (target === 'image') return 'ai_generated';
  if (target === 'image_manipulation') return 'manipulation';
  if (target === 'audio') return 'audio_spoof';
  if (target === 'video') return 'video_deepfake';
  return 'text_classifier';
}

function defaultDisplayNameForTarget(target: ExtendedMlTarget): string {
  if (target === 'image') return 'AI-Generated Image Detector (TIGAS ViT)';
  if (target === 'image_manipulation') return 'Image Manipulation & Forgery Detector';
  if (target === 'audio') return 'Voice Anti-Spoofing Detector';
  if (target === 'video') return 'Video Deepfake & Face-Swap Detector';
  return 'Text Linguistic Classifier';
}

async function callValidatedMlEndpoint(
  target: ExtendedMlTarget,
  endpointUrl: string,
  payload: Record<string, unknown>,
): Promise<{
  ok: true;
  parsed: z.infer<typeof mlEndpointResponseSchema>;
} | {
  ok: false;
  kind: 'invalid_url' | 'unreachable' | 'malformed';
  message: string;
}> {
  const urlCheck = validateConfiguredMlEndpoint(endpointUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    return {
      ok: false,
      kind: 'invalid_url',
      message: urlCheck.reason || `Invalid ML endpoint URL for ${MODALITY_SPECS[target].endpointEnvVar}.`,
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (process.env.ML_SERVICE_TOKEN?.trim()) {
    headers['Authorization'] = `Bearer ${process.env.ML_SERVICE_TOKEN.trim()}`;
  }

  const timeoutMs = target === 'video' ? 35_000 : 25_000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(urlCheck.normalized, {
      method: 'POST',
      headers,
      redirect: 'error',
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!resp.ok) {
      return {
        ok: false,
        kind: 'unreachable',
        message: `External ML service returned HTTP ${resp.status}`,
      };
    }

    let rawJson: unknown;
    try {
      rawJson = await resp.json();
    } catch {
      return {
        ok: false,
        kind: 'malformed',
        message: 'External ML service returned non-JSON output.',
      };
    }

    const validated = mlEndpointResponseSchema.safeParse(rawJson);
    if (!validated.success) {
      return {
        ok: false,
        kind: 'malformed',
        message: `Model response malformed (${validated.error.issues[0]?.message || 'schema mismatch'}).`,
      };
    }

    return { ok: true, parsed: validated.data };
  } catch (err) {
    return {
      ok: false,
      kind: 'unreachable',
      message: err instanceof Error ? err.message : 'Unable to reach configured ML service.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

function buildDetectorRecordsFromMlResponse(
  target: ExtendedMlTarget,
  parsed: z.infer<typeof mlEndpointResponseSchema>,
  fallbackLimitations: string,
): DetectorResultRecord[] {
  if (parsed.detectors && parsed.detectors.length > 0) {
    return parsed.detectors.map((d, idx) => {
      const heatmap = d.heatmapDataUrl ?? d.heatmap_data_url ?? null;
      const safeHeatmap =
        heatmap && /^data:image\/(png|jpeg|webp);base64,/i.test(heatmap) ? heatmap : null;
      return {
        detectorId: d.detectorId || d.detector_id || `${target}_detector_${idx + 1}`,
        category: d.category || defaultCategoryForTarget(target),
        displayName: d.displayName || d.display_name || defaultDisplayNameForTarget(target),
        modelName: d.modelName || d.model_name || parsed.modelName || parsed.model_name || 'PyTorch / Hugging Face Service',
        status: d.status || 'configured',
        verdictLabel: d.label,
        summary: d.summary,
        confidenceNote: d.confidenceNote ?? d.confidence_note ?? null,
        evaluationMetricsNote: d.evaluationMetricsNote ?? d.evaluation_metrics_note ?? null,
        heatmapDataUrl: safeHeatmap,
        suspiciousRegions: d.suspiciousRegions ?? d.suspicious_regions,
        suspiciousTimestamps: d.suspiciousTimestamps ?? d.suspicious_timestamps,
        limitations: d.limitations || fallbackLimitations,
      };
    });
  }

  const heatmap = parsed.heatmapDataUrl ?? parsed.heatmap_data_url ?? null;
  const safeHeatmap =
    heatmap && /^data:image\/(png|jpeg|webp);base64,/i.test(heatmap) ? heatmap : null;

  return [
    {
      detectorId: `${target}_primary`,
      category: defaultCategoryForTarget(target),
      displayName: defaultDisplayNameForTarget(target),
      modelName: parsed.modelName || parsed.model_name || MODALITY_SPECS[target].targetFramework,
      status: parsed.status || 'configured',
      verdictLabel: parsed.label,
      summary: parsed.summary,
      confidenceNote: parsed.confidenceNote ?? parsed.confidence_note ?? null,
      evaluationMetricsNote: parsed.evaluationMetricsNote ?? parsed.evaluation_metrics_note ?? null,
      heatmapDataUrl: safeHeatmap,
      suspiciousRegions: parsed.suspiciousRegions ?? parsed.suspicious_regions,
      suspiciousTimestamps: parsed.suspiciousTimestamps ?? parsed.suspicious_timestamps,
      limitations: parsed.limitations || fallbackLimitations,
    },
  ];
}

export async function runTextClassifierAdapter(text: string): Promise<MlAdapterResult> {
  const spec = MODALITY_SPECS.text;
  const endpoint = process.env[spec.endpointEnvVar];

  if (!endpoint?.trim()) {
    return {
      configured: false,
      modelStatus: 'not_configured',
      modelName: 'Model not configured',
      authenticityStatus: 'Model not configured',
      authenticitySummary:
        'External Python/FastAPI text linguistic classifier endpoint (TEXT_ML_ENDPOINT) is not configured. Claim verification relies strictly on open-web evidence retrieval and NLI comparison.',
      confidenceNote: null,
      limitationsNote: `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
      detectorResults: [
        {
          detectorId: 'text_classifier',
          category: 'text_classifier',
          displayName: 'Text Linguistic Classifier',
          modelName: spec.endpointEnvVar,
          status: 'not_configured',
          verdictLabel: 'Model not configured',
          summary: 'TEXT_ML_ENDPOINT is not configured on this server.',
          limitations: `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
        },
      ],
    };
  }

  const call = await callValidatedMlEndpoint('text', endpoint, { text });
  if (!call.ok) {
    const statusLabel = call.kind === 'malformed' ? 'Model response malformed' : 'Model unavailable';
    return {
      configured: false,
      modelStatus: 'not_configured',
      modelName: `${spec.endpointEnvVar} (${call.kind})`,
      authenticityStatus: statusLabel,
      authenticitySummary: `Configured text classifier returned an invalid or unreachable state (${call.message}). No synthetic score was generated.`,
      confidenceNote: null,
      limitationsNote: `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
      detectorResults: [
        {
          detectorId: 'text_classifier',
          category: 'text_classifier',
          displayName: 'Text Linguistic Classifier',
          modelName: spec.endpointEnvVar,
          status: call.kind === 'malformed' ? 'malformed' : 'unavailable',
          verdictLabel: statusLabel,
          summary: call.message,
          limitations: `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
        },
      ],
    };
  }

  const lim = call.parsed.limitations || `${spec.preprocessingSpec} ${spec.datasetLimitations}`;
  const detectorResults = buildDetectorRecordsFromMlResponse('text', call.parsed, lim);
  return {
    configured: call.parsed.status !== 'not_configured' && call.parsed.status !== 'unavailable',
    modelStatus: call.parsed.status === 'not_configured' || call.parsed.status === 'unavailable' ? 'not_configured' : 'configured',
    modelName: call.parsed.modelName || call.parsed.model_name || spec.targetFramework,
    authenticityStatus: call.parsed.label,
    authenticitySummary: call.parsed.summary,
    confidenceNote: call.parsed.confidenceNote ?? call.parsed.confidence_note ?? null,
    limitationsNote: lim,
    detectorResults,
  };
}

export async function runImageManipulationAdapter(
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string; sha256: string; detectedFormat: string },
): Promise<DetectorResultRecord> {
  const spec = MODALITY_SPECS.image_manipulation;
  const endpoint = process.env[spec.endpointEnvVar];

  if (!endpoint?.trim()) {
    return {
      detectorId: 'image_manipulation',
      category: 'manipulation',
      displayName: 'Image Manipulation & Forgery Detection',
      modelName: spec.endpointEnvVar,
      status: 'not_configured',
      verdictLabel: 'Manipulation model not connected',
      summary:
        'Dedicated image splicing/copy-move/compositing detector (IMAGE_MANIPULATION_ML_ENDPOINT) is not connected. Visual pixel inspection cannot generate a localization mask without trained forgery weights.',
      confidenceNote: null,
      heatmapDataUrl: null,
      limitations: `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
    };
  }

  const call = await callValidatedMlEndpoint('image_manipulation', endpoint, {
    modality: 'image_manipulation',
    fileName: fileMeta.fileName,
    mimeType: fileMeta.mimeType,
    sha256: fileMeta.sha256,
    dataBase64: buffer.toString('base64'),
  });

  if (!call.ok) {
    const statusLabel = call.kind === 'malformed' ? 'Model response malformed' : 'Manipulation model unavailable';
    return {
      detectorId: 'image_manipulation',
      category: 'manipulation',
      displayName: 'Image Manipulation & Forgery Detection',
      modelName: `${spec.endpointEnvVar} (${call.kind})`,
      status: call.kind === 'malformed' ? 'malformed' : 'unavailable',
      verdictLabel: statusLabel,
      summary: `${statusLabel}: ${call.message}. No heatmap or fake manipulation score was generated.`,
      confidenceNote: null,
      heatmapDataUrl: null,
      limitations: `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
    };
  }

  const recs = buildDetectorRecordsFromMlResponse(
    'image_manipulation',
    call.parsed,
    `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
  );
  return recs[0];
}

export async function runMediaModelAdapter(
  modality: 'image' | 'video' | 'audio',
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string; sha256: string; detectedFormat: string },
): Promise<MlAdapterResult> {
  const spec = MODALITY_SPECS[modality];
  const endpoint = process.env[spec.endpointEnvVar];

  if (!endpoint?.trim()) {
    const unconfiguredLabel =
      modality === 'video'
        ? 'Deepfake detection model not connected'
        : modality === 'image'
          ? 'AI image model not connected'
          : 'Audio deepfake model not connected';

    const summary =
      modality === 'video'
        ? 'Deepfake detection model not connected. Visual inspection of sampled frames alone cannot establish authenticity.'
        : modality === 'image'
          ? `AI-generated image detector (IMAGE_ML_ENDPOINT -> TIGAS ViT) is not connected on this server. File integrity and format checks succeeded (${fileMeta.detectedFormat}, SHA-256 verified), and no synthetic AI score was generated.`
          : `Dedicated voice anti-spoofing model (AUDIO_ML_ENDPOINT -> Wav2Vec2/AASIST/RawNet2) is not connected on this server. File integrity (${fileMeta.detectedFormat}, SHA-256 verified) and Gemini speech transcription remain strictly separate from deepfake classification.`;

    return {
      configured: false,
      modelStatus: 'not_configured',
      modelName: spec.endpointEnvVar,
      authenticityStatus: unconfiguredLabel,
      authenticitySummary: summary,
      confidenceNote: null,
      limitationsNote: `Expected preprocessing: ${spec.preprocessingSpec} Limitations: ${spec.datasetLimitations}`,
      detectorResults: [
        {
          detectorId: `${modality}_primary`,
          category: defaultCategoryForTarget(modality),
          displayName: defaultDisplayNameForTarget(modality),
          modelName: spec.endpointEnvVar,
          status: 'not_configured',
          verdictLabel: unconfiguredLabel,
          summary,
          limitations: `${spec.preprocessingSpec} ${spec.datasetLimitations}`,
        },
      ],
    };
  }

  const call = await callValidatedMlEndpoint(modality, endpoint, {
    modality,
    fileName: fileMeta.fileName,
    mimeType: fileMeta.mimeType,
    sha256: fileMeta.sha256,
    dataBase64: buffer.toString('base64'),
  });

  if (!call.ok) {
    const statusLabel = call.kind === 'malformed' ? 'Model response malformed' : 'Model unavailable';
    const lim = `Expected preprocessing: ${spec.preprocessingSpec} Limitations: ${spec.datasetLimitations}`;
    const summary = `Configured ${spec.endpointEnvVar} returned ${call.kind} (${call.message}). No synthetic detection score was generated.`;
    return {
      configured: false,
      modelStatus: 'not_configured',
      modelName: `${spec.endpointEnvVar} (${call.kind})`,
      authenticityStatus: statusLabel,
      authenticitySummary: summary,
      confidenceNote: null,
      limitationsNote: lim,
      detectorResults: [
        {
          detectorId: `${modality}_primary`,
          category: defaultCategoryForTarget(modality),
          displayName: defaultDisplayNameForTarget(modality),
          modelName: `${spec.endpointEnvVar} (${call.kind})`,
          status: call.kind === 'malformed' ? 'malformed' : 'unavailable',
          verdictLabel: statusLabel,
          summary,
          limitations: lim,
        },
      ],
    };
  }

  const lim =
    call.parsed.limitations ||
    `Preprocessing: ${spec.preprocessingSpec} Limitations: ${spec.datasetLimitations}`;
  const detectorResults = buildDetectorRecordsFromMlResponse(modality, call.parsed, lim);
  const active = call.parsed.status !== 'not_configured' && call.parsed.status !== 'unavailable';

  return {
    configured: active,
    modelStatus: active ? 'configured' : 'not_configured',
    modelName: call.parsed.modelName || call.parsed.model_name || spec.targetFramework,
    authenticityStatus: call.parsed.label,
    authenticitySummary: call.parsed.summary,
    confidenceNote: call.parsed.confidenceNote ?? call.parsed.confidence_note ?? null,
    limitationsNote: lim,
    detectorResults,
  };
}

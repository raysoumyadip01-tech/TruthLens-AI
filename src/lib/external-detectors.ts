import type {
  DetectorResultRecord,
  MlModelStatusSummary,
  SuspiciousTimestampRange,
} from '../types/truthlens.ts';
import { fetchWithRetry } from './fetch-retry.ts';

/**
 * Specialist External Deepfake, AI-Media, Lip-Sync & Voice-Cloning API Adapters
 *
 * Evaluated Specialist Providers:
 * 1. Sightengine API v1.0 (`https://api.sightengine.com/1.0/...`)
 *    - Image: `/1.0/check.json` with `models=genai,deepfake` (JPEG, PNG, WebP, AVIF <= 12 MB).
 *    - Video: `/1.0/video/check-sync.json` (short videos) with `models=genai,deepfake,lipsync,ai_speech`
 *      returning separate per-frame `genai`, `deepfake`, `lipsync`, and `ai_speech` probabilities.
 *    - Audio: `/1.0/audio/check.json` with `models=ai_speech` (OGG, OPUS, FLAC, WAV, MP3, M4A, WEBM <= 5 min),
 *      returning global `type.ai_speech` and 4-second `segments.ai_speech` timestamps.
 *    - Benchmark notes: Ranked top in COMCYBER/AID/AMIAD >40k unseen video challenge (AUC-ROC ~0.978),
 *      though static-image VendorBench evaluations show compression still degrades pixel classifiers.
 *    - Tier/Privacy: Free starter ~500 ops/day (2,000/mo @ 1 req/s). Sends uploaded bytes to Sightengine.
 *
 * 2. Hive AI (`https://api.thehive.ai/api/v2/task/sync` or V3 Bearer API)
 *    - Image: AI-generation (`ai_generated`) and face deepfake (`deepfake`) heads.
 *    - Audio/Video: Supports async chunked media and C2PA metadata hints on Enterprise/V2 or V3 Playground.
 *    - Tier/Privacy: V3 sandbox ~100 req/day; Pay-As-You-Go ~$6/1,000 images. Sends bytes to Hive servers.
 *
 * 3. Resemble Detect (`https://app.resemble.ai/api/v2/detect` or configured endpoint)
 *    - Specialist voice-cloning and neural-vocoder audio detector. Requires paid/enterprise API key.
 *
 * IMPORTANT: No third-party request is ever sent unless the operator explicitly configures server-side keys.
 */

function getResembleApiKey(): string | undefined {
  return process.env.RESEMBLE_API_KEY?.trim() || process.env.RESEMBLE_DETECT_API_KEY?.trim() || undefined;
}

export function getExternalApiStatusSummaries(): MlModelStatusSummary[] {
  const sightengineConfigured = Boolean(
    process.env.SIGHTENGINE_API_USER?.trim() && process.env.SIGHTENGINE_API_SECRET?.trim(),
  );
  const hiveConfigured = Boolean(process.env.HIVE_API_KEY?.trim());
  const resembleConfigured = Boolean(getResembleApiKey());

  return [
    {
      modality: 'sightengine_api',
      configured: sightengineConfigured,
      endpointEnvVar: 'SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET',
      targetFramework:
        'Sightengine Cloud API v1.0 (Image: genai,deepfake · Video: genai,deepfake,lipsync,ai_speech · Audio: ai_speech)',
      preprocessingSpec:
        'Multipart upload: Image <= 12 MB, Video <= 50 MB, Audio <= 5 min sync (4s segment timestamps).',
      datasetLimitations:
        'Commercial SaaS API (no pixel tampering mask); Free tier ~500 ops/day (1 req/s). Sends media bytes to Sightengine.',
    },
    {
      modality: 'hive_api',
      configured: hiveConfigured,
      endpointEnvVar: 'HIVE_API_KEY',
      targetFramework: 'Hive AI Visual AI-Generated & Deepfake Classification API (V2 / V3)',
      preprocessingSpec:
        'Multipart upload to /api/v2/task/sync (Token auth) or V3 Bearer header.',
      datasetLimitations:
        'Commercial SaaS API (AI-generation & face deepfake probabilities; compression affects accuracy). Sends media to Hive.',
    },
    {
      modality: 'resemble_detect_api',
      configured: resembleConfigured,
      endpointEnvVar: 'RESEMBLE_API_KEY',
      targetFramework: 'Resemble AI Multimodal Deepfake Detection API (Audio, Image, Video)',
      preprocessingSpec: 'Multipart upload to /api/v2/detect with Bearer auth and async job polling.',
      datasetLimitations:
        'Commercial Resemble AI Detect API; compression or severe ambient noise can affect classification precision.',
    },
  ];
}

function classifyBinaryScore(score: number | null, highThresh = 0.7, lowThresh = 0.3): string {
  if (score === null || !Number.isFinite(score)) return 'Evaluation Completed';
  if (score >= highThresh) return 'Potential Synthetic Media';
  if (score <= lowThresh) return 'Likely Authentic';
  return 'Inconclusive';
}

function isConclusiveDetector(records: DetectorResultRecord[]): boolean {
  return records.some(
    (r) =>
      r.status === 'configured' &&
      (r.verdictLabel === 'Potential Synthetic Media' || r.verdictLabel === 'Likely Authentic'),
  );
}

interface ResembleApiItemPayload {
  uuid?: string;
  id?: string;
  status?: string;
  poll_url?: string;
  error?: string;
  message?: string;
  score?: number;
  fake_probability?: number;
  agg_score?: number;
  is_deepfake?: boolean;
  label?: string;
  metrics?: {
    fake?: number;
    real?: number;
    agg_score?: number;
    score?: number;
    label?: string;
  };
  image_metrics?: { score?: number; fake_probability?: number; label?: string };
  video_metrics?: { score?: number; fake_probability?: number; label?: string };
  audio_metrics?: { score?: number; fake_probability?: number; label?: string };
}

function extractResembleScoreAndLabel(
  item: ResembleApiItemPayload,
  modality: 'image' | 'video' | 'audio',
): { score: number | null; rawLabel: string | null } {
  const modMetrics =
    modality === 'image'
      ? item.image_metrics
      : modality === 'video'
        ? item.video_metrics
        : item.audio_metrics;

  const candidates = [
    modMetrics?.fake_probability,
    modMetrics?.score,
    item.fake_probability,
    item.metrics?.fake,
    item.metrics?.agg_score,
    item.metrics?.score,
    item.agg_score,
    item.score,
  ];

  let score: number | null = null;
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c)) {
      score = c > 1 && c <= 100 ? c / 100 : c;
      break;
    }
  }

  const rawLabel = modMetrics?.label || item.metrics?.label || item.label || null;
  if (score === null && typeof item.is_deepfake === 'boolean') {
    score = item.is_deepfake ? 0.9 : 0.1;
  } else if (score === null && rawLabel) {
    const low = rawLabel.toLowerCase();
    if (low.includes('fake') || low.includes('synthetic') || low.includes('ai')) score = 0.85;
    else if (low.includes('real') || low.includes('authentic') || low.includes('genuine')) score = 0.15;
  }

  return { score, rawLabel };
}

async function callResembleMultimodalDetect(
  modality: 'image' | 'video' | 'audio',
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string },
  apiKey: string,
): Promise<DetectorResultRecord[]> {
  const category =
    modality === 'audio' ? 'audio_spoof' : modality === 'video' ? 'video_deepfake' : 'ai_generated';
  const displayName =
    modality === 'audio'
      ? 'Resemble AI Voice-Clone Detector'
      : modality === 'video'
        ? 'Resemble AI Video Deepfake Detector'
        : 'Resemble AI Image Authenticity Detector';

  const endpoint =
    process.env.RESEMBLE_DETECT_ENDPOINT?.trim() || 'https://app.resemble.ai/api/v2/detect';

  try {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buffer)], { type: fileMeta.mimeType }), fileMeta.fileName);
    form.append('media_type', modality);

    const submitResp = await fetchWithRetry(
      endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: form,
        redirect: 'error',
      },
      { maxAttempts: 2, timeoutMs: 18_000 },
    );

    if (!submitResp.ok) {
      return [
        {
          detectorId: `external_resemble_${modality}`,
          category,
          displayName,
          modelName: 'Resemble AI Detect v2',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: `Resemble AI returned HTTP ${submitResp.status}. No prediction was invented.`,
          limitations: 'Primary multimodal authenticity service is temporarily unavailable.',
        },
      ];
    }

    const submitJson = (await submitResp.json()) as {
      success?: boolean;
      item?: ResembleApiItemPayload;
      message?: string;
    } & ResembleApiItemPayload;

    let item: ResembleApiItemPayload = submitJson.item ?? submitJson;
    if (submitJson.success === false) {
      return [
        {
          detectorId: `external_resemble_${modality}`,
          category,
          displayName,
          modelName: 'Resemble AI Detect v2',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: submitJson.message || item.error || 'Resemble AI could not process this file.',
          limitations: 'Failed external jobs never invent scores.',
        },
      ];
    }

    // Handle async queued / processing jobs via bounded polling
    const jobId = item.uuid || item.id;
    const isPending = (st?: string) =>
      Boolean(st && ['queued', 'processing', 'pending', 'running'].includes(st.toLowerCase()));

    let pollCount = 0;
    while (isPending(item.status) && jobId && pollCount < 5) {
      pollCount++;
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const pollUrl =
        item.poll_url && /^https:\/\//i.test(item.poll_url)
          ? item.poll_url
          : `${endpoint.replace(/\/+$/, '')}/${encodeURIComponent(jobId)}`;
      const pollResp = await fetchWithRetry(
        pollUrl,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey}` },
          redirect: 'error',
        },
        { maxAttempts: 2, timeoutMs: 8000 },
      );
      if (!pollResp.ok) {
        return [
          {
            detectorId: `external_resemble_${modality}`,
            category,
            displayName,
            modelName: 'Resemble AI Detect v2',
            status: 'unavailable',
            verdictLabel: 'Provider unavailable',
            summary: `Resemble AI job status check returned HTTP ${pollResp.status}.`,
            limitations: 'Async verification could not complete.',
          },
        ];
      }
      const pollJson = (await pollResp.json()) as {
        success?: boolean;
        item?: ResembleApiItemPayload;
      } & ResembleApiItemPayload;
      item = pollJson.item ?? pollJson;
      if (pollJson.success === false) break;
    }

    if (item.status && ['failed', 'error', 'cancelled'].includes(item.status.toLowerCase())) {
      return [
        {
          detectorId: `external_resemble_${modality}`,
          category,
          displayName,
          modelName: 'Resemble AI Detect v2',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: item.error || item.message || 'Resemble AI job failed to analyze this file.',
          limitations: 'Failed jobs report unavailable honestly without fabricating scores.',
        },
      ];
    }

    if (isPending(item.status)) {
      return [
        {
          detectorId: `external_resemble_${modality}`,
          category,
          displayName,
          modelName: 'Resemble AI Detect v2',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: 'Resemble AI verification did not finish within the inspection window.',
          limitations: 'Try again shortly for deep media analysis.',
        },
      ];
    }

    const { score, rawLabel } = extractResembleScoreAndLabel(item, modality);
    if (score === null && !rawLabel) {
      return [
        {
          detectorId: `external_resemble_${modality}`,
          category,
          displayName,
          modelName: 'Resemble AI Detect v2',
          status: 'malformed',
          verdictLabel: 'Model response malformed',
          summary: 'Resemble AI response did not contain a valid authenticity score or classification.',
          limitations: 'Expected numeric probability or label.',
        },
      ];
    }

    const verdictLabel = classifyBinaryScore(score);
    return [
      {
        detectorId: `external_resemble_${modality}`,
        category,
        displayName,
        modelName: 'Resemble AI Detect v2',
        status: 'configured',
        verdictLabel,
        summary:
          score !== null
            ? `Resemble AI ${modality} authenticity check scored synthetic likelihood at ${(score * 100).toFixed(1)}%.`
            : `Resemble AI ${modality} check completed (${rawLabel}).`,
        confidenceNote:
          score !== null
            ? `Synthetic likelihood ${(score * 100).toFixed(1)}% (Resemble AI)`
            : null,
        limitations:
          'Automated detection provides probabilistic indicators; heavy compression or noise can affect certainty.',
      },
    ];
  } catch (err) {
    return [
      {
        detectorId: `external_resemble_${modality}`,
        category,
        displayName,
        modelName: 'Resemble AI Detect v2',
        status: 'unavailable',
        verdictLabel: 'Provider unavailable',
        summary: `Resemble AI request failed (${err instanceof Error ? err.message : 'network error'}).`,
        limitations: 'External detection service unreachable.',
      },
    ];
  }
}

export async function runExternalImageProviders(
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string },
): Promise<DetectorResultRecord[]> {
  const results: DetectorResultRecord[] = [];
  const resembleKey = getResembleApiKey();

  if (resembleKey) {
    const resembleRes = await callResembleMultimodalDetect('image', buffer, fileMeta, resembleKey);
    results.push(...resembleRes);
    if (isConclusiveDetector(resembleRes)) {
      return results;
    }
  } else {
    results.push({
      detectorId: 'external_resemble_image',
      category: 'external_api',
      displayName: 'Resemble AI Image Authenticity Detector',
      modelName: 'RESEMBLE_API_KEY',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary: 'Resemble AI key is not configured on the server; no request was sent.',
      limitations: 'Requires RESEMBLE_API_KEY.',
    });
  }

  const seUser = process.env.SIGHTENGINE_API_USER?.trim();
  const seSecret = process.env.SIGHTENGINE_API_SECRET?.trim();
  if (seUser && seSecret) {
    results.push(...(await callSightengineImage(buffer, fileMeta, seUser, seSecret)));
  } else {
    results.push({
      detectorId: 'external_sightengine',
      category: 'external_api',
      displayName: 'Sightengine AI-Image & Deepfake API',
      modelName: 'SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary:
        'Sightengine API credentials are not configured on the server; no third-party API request was sent.',
      limitations:
        'Requires SIGHTENGINE_API_USER & SIGHTENGINE_API_SECRET. Does not return pixel manipulation masks.',
    });
  }

  const hiveKey = process.env.HIVE_API_KEY?.trim();
  if (hiveKey) {
    results.push(...(await callHiveImage(buffer, fileMeta, hiveKey)));
  } else {
    results.push({
      detectorId: 'external_hive',
      category: 'external_api',
      displayName: 'Hive AI Visual Deepfake API',
      modelName: 'HIVE_API_KEY',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary:
        'Hive AI API key (HIVE_API_KEY) is not configured on the server; no third-party API request was sent.',
      limitations:
        'Requires HIVE_API_KEY. Evaluates AI-generated / face-swap probability rather than arbitrary Photoshop splicing masks.',
    });
  }

  return results;
}

async function callSightengineImage(
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string },
  apiUser: string,
  apiSecret: string,
): Promise<DetectorResultRecord[]> {
  if (buffer.length > 12 * 1024 * 1024) {
    return [
      {
        detectorId: 'external_sightengine',
        category: 'external_api',
        displayName: 'Sightengine AI-Image & Deepfake API',
        modelName: 'Sightengine v1.0 (genai,deepfake)',
        status: 'unavailable',
        verdictLabel: 'File exceeds image API limit',
        summary: 'Image exceeds Sightengine 12 MB upload limit.',
        limitations: 'Requires JPEG, PNG, WebP, or AVIF <= 12 MB.',
      },
    ];
  }

  try {
    const form = new FormData();
    form.append('media', new Blob([new Uint8Array(buffer)], { type: fileMeta.mimeType }), fileMeta.fileName);
    form.append('models', 'genai,deepfake');
    form.append('api_user', apiUser);
    form.append('api_secret', apiSecret);

    const resp = await fetchWithRetry(
      'https://api.sightengine.com/1.0/check.json',
      { method: 'POST', body: form, redirect: 'error' },
      { maxAttempts: 2, timeoutMs: 15_000 },
    );

    if (!resp.ok) {
      return [
        {
          detectorId: 'external_sightengine',
          category: 'external_api',
          displayName: 'Sightengine AI-Image & Deepfake API',
          modelName: 'Sightengine v1.0 (genai,deepfake)',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: `Sightengine returned HTTP ${resp.status}. No prediction was invented.`,
          limitations: 'External API request failed or exceeded tier rate limits.',
        },
      ];
    }

    const data = (await resp.json()) as {
      status?: string;
      type?: { ai_generated?: number; deepfake?: number };
      error?: { message?: string };
    };
    if (data.status !== 'success' || !data.type) {
      return [
        {
          detectorId: 'external_sightengine',
          category: 'external_api',
          displayName: 'Sightengine AI-Image & Deepfake API',
          modelName: 'Sightengine v1.0 (genai,deepfake)',
          status: 'malformed',
          verdictLabel: 'Model response malformed',
          summary: data.error?.message || 'Sightengine returned an unexpected payload structure.',
          limitations: 'Requires valid image media under 12 MB.',
        },
      ];
    }

    const aiScore = typeof data.type.ai_generated === 'number' ? data.type.ai_generated : null;
    const dfScore = typeof data.type.deepfake === 'number' ? data.type.deepfake : null;
    const records: DetectorResultRecord[] = [];

    if (aiScore !== null) {
      records.push({
        detectorId: 'external_sightengine',
        category: 'ai_generated',
        displayName: 'Sightengine AI-Generated Image Detector',
        modelName: 'Sightengine v1.0 (genai)',
        status: 'configured',
        verdictLabel: classifyBinaryScore(aiScore),
        summary: `Sightengine genai model scored AI-generated probability at ${(aiScore * 100).toFixed(1)}%.`,
        confidenceNote: `AI-generated ${(aiScore * 100).toFixed(1)}% (Sightengine genai)`,
        limitations: 'Measures pixel indicators of generative synthesis; does not localize manual copy-paste edits.',
      });
    }

    if (dfScore !== null) {
      records.push({
        detectorId: 'external_sightengine_deepfake',
        category: 'manipulation',
        displayName: 'Sightengine Face-Swap Deepfake Detector',
        modelName: 'Sightengine v1.0 (deepfake)',
        status: 'configured',
        verdictLabel: classifyBinaryScore(dfScore),
        summary: `Sightengine deepfake model scored facial face-swap probability at ${(dfScore * 100).toFixed(1)}%.`,
        confidenceNote: `Face-swap ${(dfScore * 100).toFixed(1)}% (Sightengine deepfake)`,
        limitations: 'Evaluates facial face-swap cues only; non-face edits require a separate tampering localization model.',
      });
    }

    if (records.length === 0) {
      records.push({
        detectorId: 'external_sightengine',
        category: 'external_api',
        displayName: 'Sightengine AI-Image & Deepfake API',
        modelName: 'Sightengine v1.0 (genai,deepfake)',
        status: 'configured',
        verdictLabel: 'Evaluation Completed',
        summary: 'Sightengine evaluation completed without explicit probability fields.',
        limitations: 'Commercial SaaS probability score without pixel-level forgery localization mask.',
      });
    }

    return records;
  } catch (err) {
    return [
      {
        detectorId: 'external_sightengine',
        category: 'external_api',
        displayName: 'Sightengine AI-Image & Deepfake API',
        modelName: 'Sightengine v1.0 (genai,deepfake)',
        status: 'unavailable',
        verdictLabel: 'Provider unavailable',
        summary: `Sightengine request failed (${err instanceof Error ? err.message : 'network error'}).`,
        limitations: 'Third-party API unreachable.',
      },
    ];
  }
}

async function callHiveImage(
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string },
  apiKey: string,
): Promise<DetectorResultRecord[]> {
  try {
    const form = new FormData();
    form.append('media', new Blob([new Uint8Array(buffer)], { type: fileMeta.mimeType }), fileMeta.fileName);

    const apiVersion = (process.env.HIVE_API_VERSION || 'v2').trim().toLowerCase();
    const authHeader = apiVersion === 'v3' ? `Bearer ${apiKey}` : `Token ${apiKey}`;

    const resp = await fetchWithRetry(
      'https://api.thehive.ai/api/v2/task/sync',
      {
        method: 'POST',
        headers: { Authorization: authHeader },
        body: form,
        redirect: 'error',
      },
      { maxAttempts: 2, timeoutMs: 15_000 },
    );

    if (!resp.ok) {
      return [
        {
          detectorId: 'external_hive',
          category: 'external_api',
          displayName: 'Hive AI Visual Deepfake API',
          modelName: 'Hive Sync API',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: `Hive AI returned HTTP ${resp.status}. No prediction was invented.`,
          limitations: 'External Hive API request failed or project permissions mismatched.',
        },
      ];
    }

    const data = (await resp.json()) as {
      status?: Array<{
        response?: {
          output?: Array<{
            classes?: Array<{ class?: string; score?: number }>;
          }>;
        };
      }>;
    };
    const classes = data.status?.[0]?.response?.output?.[0]?.classes;
    if (!Array.isArray(classes) || classes.length === 0) {
      return [
        {
          detectorId: 'external_hive',
          category: 'external_api',
          displayName: 'Hive AI Visual Deepfake API',
          modelName: 'Hive Sync API',
          status: 'malformed',
          verdictLabel: 'Model response malformed',
          summary: 'Hive response did not contain classification heads for this project key.',
          limitations: 'Ensure your Hive project has AI-Generated / Deepfake model heads enabled.',
        },
      ];
    }

    const aiClass = classes.find((c) => c.class?.toLowerCase() === 'ai_generated');
    const dfClass = classes.find(
      (c) => c.class?.toLowerCase() === 'deepfake' || c.class?.toLowerCase() === 'yes_deepfake',
    );
    const aiScore = typeof aiClass?.score === 'number' ? aiClass.score : null;
    const dfScore = typeof dfClass?.score === 'number' ? dfClass.score : null;

    const results: DetectorResultRecord[] = [];
    if (aiScore !== null) {
      results.push({
        detectorId: 'external_hive',
        category: 'ai_generated',
        displayName: 'Hive AI-Generated Image Detector',
        modelName: 'Hive Visual AI-Generated Head',
        status: 'configured',
        verdictLabel: classifyBinaryScore(aiScore),
        summary: `Hive AI ai_generated probability ${(aiScore * 100).toFixed(1)}%.`,
        confidenceNote: `AI-generated ${(aiScore * 100).toFixed(1)}% (Hive AI)`,
        limitations: 'Third-party SaaS model outputs depend on compression level and Hive project configuration.',
      });
    }

    if (dfScore !== null) {
      results.push({
        detectorId: 'external_hive_deepfake',
        category: 'manipulation',
        displayName: 'Hive Face Deepfake Detector',
        modelName: 'Hive Visual Deepfake Head',
        status: 'configured',
        verdictLabel: classifyBinaryScore(dfScore),
        summary: `Hive face deepfake probability ${(dfScore * 100).toFixed(1)}%.`,
        confidenceNote: `Deepfake ${(dfScore * 100).toFixed(1)}% (Hive AI)`,
        limitations: 'Evaluates facial deepfake classification only; does not return splicing localization masks.',
      });
    }

    if (results.length === 0) {
      results.push({
        detectorId: 'external_hive',
        category: 'external_api',
        displayName: 'Hive AI Visual Deepfake API',
        modelName: 'Hive Sync API',
        status: 'configured',
        verdictLabel: 'Evaluation Completed',
        summary: `Hive returned classes: ${classes.slice(0, 3).map((c) => `${c.class}:${((c.score ?? 0) * 100).toFixed(1)}%`).join(', ')}.`,
        confidenceNote: null,
        limitations: 'Third-party SaaS model outputs depend on Hive project configuration.',
      });
    }

    return results;
  } catch (err) {
    return [
      {
        detectorId: 'external_hive',
        category: 'external_api',
        displayName: 'Hive AI Visual Deepfake API',
        modelName: 'Hive Sync API',
        status: 'unavailable',
        verdictLabel: 'Provider unavailable',
        summary: `Hive API request failed (${err instanceof Error ? err.message : 'network error'}).`,
        limitations: 'Third-party API unreachable.',
      },
    ];
  }
}

function formatMsTimestamp(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function callHiveVideo(
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string },
  apiKey: string,
): Promise<DetectorResultRecord[]> {
  try {
    const form = new FormData();
    form.append('media', new Blob([new Uint8Array(buffer)], { type: fileMeta.mimeType }), fileMeta.fileName);

    const apiVersion = (process.env.HIVE_API_VERSION || 'v2').trim().toLowerCase();
    const authHeader = apiVersion === 'v3' ? `Bearer ${apiKey}` : `Token ${apiKey}`;

    const resp = await fetchWithRetry(
      'https://api.thehive.ai/api/v2/task/sync',
      {
        method: 'POST',
        headers: { Authorization: authHeader },
        body: form,
        redirect: 'error',
      },
      { maxAttempts: 2, timeoutMs: 22_000 },
    );

    if (!resp.ok) {
      return [
        {
          detectorId: 'external_hive_video',
          category: 'external_api',
          displayName: 'Hive AI Video Deepfake Detector',
          modelName: 'Hive Video Sync API',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: `Hive Video API returned HTTP ${resp.status}. No prediction was invented.`,
          limitations: 'External Hive Video API failed or exceeded tier limits.',
        },
      ];
    }

    const data = (await resp.json()) as {
      status?: Array<{
        response?: {
          output?: Array<{
            time?: number;
            classes?: Array<{ class?: string; score?: number }>;
          }>;
        };
      }>;
    };
    const outputs = data.status?.[0]?.response?.output ?? [];
    if (!Array.isArray(outputs) || outputs.length === 0) {
      return [
        {
          detectorId: 'external_hive_video',
          category: 'external_api',
          displayName: 'Hive AI Video Deepfake Detector',
          modelName: 'Hive Video Sync API',
          status: 'malformed',
          verdictLabel: 'Model response malformed',
          summary: 'Hive Video response did not contain frame classifications.',
          limitations: 'Ensure your Hive project has video AI-generated/deepfake models enabled.',
        },
      ];
    }

    let maxAi: number | null = null;
    let maxDf: number | null = null;
    for (const out of outputs) {
      for (const c of out.classes ?? []) {
        const cls = c.class?.toLowerCase() ?? '';
        const sc = typeof c.score === 'number' ? c.score : null;
        if (sc === null) continue;
        if (cls === 'ai_generated') maxAi = maxAi === null ? sc : Math.max(maxAi, sc);
        if (cls === 'deepfake' || cls === 'yes_deepfake') maxDf = maxDf === null ? sc : Math.max(maxDf, sc);
      }
    }

    const peakScore =
      maxAi !== null && maxDf !== null
        ? Math.max(maxAi, maxDf)
        : maxAi ?? maxDf;
    return [
      {
        detectorId: 'external_hive_video',
        category: 'video_deepfake',
        displayName: 'Hive AI Video Deepfake Detector',
        modelName: 'Hive Video Deepfake Head',
        status: 'configured',
        verdictLabel: classifyBinaryScore(peakScore),
        summary:
          peakScore !== null
            ? `Hive AI video check scored peak synthetic/deepfake probability at ${(peakScore * 100).toFixed(1)}% across ${outputs.length} sampled frame(s).`
            : 'Hive AI video evaluation completed.',
        confidenceNote:
          peakScore !== null ? `Video deepfake ${(peakScore * 100).toFixed(1)}% (Hive AI)` : null,
        limitations: 'Evaluates sampled video frames; subtle edits may reduce precision.',
      },
    ];
  } catch (err) {
    return [
      {
        detectorId: 'external_hive_video',
        category: 'external_api',
        displayName: 'Hive AI Video Deepfake Detector',
        modelName: 'Hive Video Sync API',
        status: 'unavailable',
        verdictLabel: 'Provider unavailable',
        summary: `Hive Video request failed (${err instanceof Error ? err.message : 'network error'}).`,
        limitations: 'Third-party video API unreachable.',
      },
    ];
  }
}

export async function runExternalVideoProviders(
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string; hasAudioStream?: boolean },
): Promise<DetectorResultRecord[]> {
  const results: DetectorResultRecord[] = [];
  const resembleKey = getResembleApiKey();

  if (resembleKey) {
    const resembleRes = await callResembleMultimodalDetect('video', buffer, fileMeta, resembleKey);
    results.push(...resembleRes);
    if (isConclusiveDetector(resembleRes)) {
      return results;
    }
  } else {
    results.push({
      detectorId: 'external_resemble_video',
      category: 'external_api',
      displayName: 'Resemble AI Video Deepfake Detector',
      modelName: 'RESEMBLE_API_KEY',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary: 'Resemble AI key is not configured on the server; no request was sent.',
      limitations: 'Requires RESEMBLE_API_KEY.',
    });
  }

  const seUser = process.env.SIGHTENGINE_API_USER?.trim();
  const seSecret = process.env.SIGHTENGINE_API_SECRET?.trim();

  if (seUser && seSecret) {
    if (buffer.length > 50 * 1024 * 1024) {
      results.push({
        detectorId: 'external_sightengine_video',
        category: 'external_api',
        displayName: 'Sightengine Video Deepfake API',
        modelName: 'Sightengine Video v1.0',
        status: 'unavailable',
        verdictLabel: 'File exceeds video API limit',
        summary: 'Video exceeds Sightengine Starter 50 MB synchronous/async file budget.',
        limitations: 'Requires videos <= 50 MB on Starter plan (500 MB on Pro).',
      });
    } else {
      try {
        const modelsRequested = fileMeta.hasAudioStream
          ? 'genai,deepfake,lipsync,ai_speech'
          : 'genai,deepfake,lipsync';
        const form = new FormData();
        form.append('media', new Blob([new Uint8Array(buffer)], { type: fileMeta.mimeType }), fileMeta.fileName);
        form.append('models', modelsRequested);
        form.append('api_user', seUser);
        form.append('api_secret', seSecret);

        const resp = await fetchWithRetry(
          'https://api.sightengine.com/1.0/video/check-sync.json',
          { method: 'POST', body: form, redirect: 'error' },
          { maxAttempts: 2, timeoutMs: 25_000 },
        );

        if (!resp.ok) {
          results.push({
            detectorId: 'external_sightengine_video',
            category: 'external_api',
            displayName: 'Sightengine Video Deepfake API',
            modelName: `Sightengine Video v1.0 (${modelsRequested})`,
            status: 'unavailable',
            verdictLabel: 'Provider unavailable',
            summary: `Sightengine Video API returned HTTP ${resp.status}.`,
            limitations: 'Free/Starter plan limits concurrent video jobs and ops/day.',
          });
        } else {
          const data = (await resp.json()) as {
            status?: string;
            data?: {
              frames?: Array<{
                info?: { position?: number };
                type?: { ai_generated?: number; deepfake?: number; lipsync?: number };
              }>;
              audio?: { type?: { ai_speech?: number } };
            };
            error?: { message?: string };
          };
          const frames = data.data?.frames ?? [];
          if (data.status !== 'success') {
            results.push({
              detectorId: 'external_sightengine_video',
              category: 'external_api',
              displayName: 'Sightengine Video Deepfake API',
              modelName: `Sightengine Video v1.0 (${modelsRequested})`,
              status: 'malformed',
              verdictLabel: 'Model response malformed',
              summary: data.error?.message || 'Sightengine Video API returned an unexpected payload.',
              limitations: 'Requires valid playable video within tier duration limit.',
            });
          } else {
            let maxAi = 0;
            let maxDf = 0;
            let maxLip = 0;
            const suspiciousTimestamps: SuspiciousTimestampRange[] = [];

            for (const f of frames) {
              const ai = typeof f.type?.ai_generated === 'number' ? f.type.ai_generated : 0;
              const df = typeof f.type?.deepfake === 'number' ? f.type.deepfake : 0;
              const lip = typeof f.type?.lipsync === 'number' ? f.type.lipsync : 0;
              maxAi = Math.max(maxAi, ai);
              maxDf = Math.max(maxDf, df);
              maxLip = Math.max(maxLip, lip);

              const peakFrame = Math.max(ai, df, lip);
              if (peakFrame >= 0.65 && suspiciousTimestamps.length < 10) {
                const ts = formatMsTimestamp(f.info?.position);
                const reason =
                  df >= ai && df >= lip
                    ? 'Face-swap cue'
                    : lip >= ai
                      ? 'Lip-sync anomaly'
                      : 'AI-generated visual cue';
                suspiciousTimestamps.push({
                  timestamp: ts,
                  score: peakFrame,
                  note: `${reason} (${(peakFrame * 100).toFixed(0)}%)`,
                });
              }
            }

            const aiSpeech =
              typeof data.data?.audio?.type?.ai_speech === 'number'
                ? data.data.audio.type.ai_speech
                : null;

            results.push({
              detectorId: 'external_sightengine_video',
              category: 'video_deepfake',
              displayName: 'Sightengine AI-Video & Face-Swap Detector',
              modelName: 'Sightengine Video (genai,deepfake)',
              status: 'configured',
              verdictLabel: classifyBinaryScore(Math.max(maxAi, maxDf)),
              summary: `Analyzed ${frames.length} video frame(s). Peak AI-video ${(maxAi * 100).toFixed(1)}%, Face-swap ${(maxDf * 100).toFixed(1)}%.`,
              confidenceNote: `AI-video ${(maxAi * 100).toFixed(1)}% · Face-swap ${(maxDf * 100).toFixed(1)}% (Sightengine)`,
              suspiciousTimestamps,
              limitations: 'Evaluates sampled frames only; does not prove every frame is unaltered.',
            });

            results.push({
              detectorId: 'external_sightengine_lipsync',
              category: 'video_deepfake',
              displayName: 'Sightengine Lip-Sync Manipulation Detector',
              modelName: 'Sightengine Video (lipsync)',
              status: 'configured',
              verdictLabel: classifyBinaryScore(maxLip),
              summary: `Lip-sync mouth-region detector scored peak score at ${(maxLip * 100).toFixed(1)}% across ${frames.length} sampled frame(s).`,
              confidenceNote: `Lip-sync ${(maxLip * 100).toFixed(1)}% (Sightengine lipsync)`,
              limitations: 'Evaluates mouth/jaw regeneration; requires visible frontal/near-frontal speaker faces.',
            });

            if (aiSpeech !== null) {
              results.push({
                detectorId: 'external_sightengine_video_speech',
                category: 'audio_spoof',
                displayName: 'Sightengine Video Voice-Clone Detector',
                modelName: 'Sightengine (ai_speech)',
                status: 'configured',
                verdictLabel: classifyBinaryScore(aiSpeech),
                summary: `Video spoken audio track scored ${(aiSpeech * 100).toFixed(1)}% on Sightengine AI speech detection.`,
                confidenceNote: `AI speech ${(aiSpeech * 100).toFixed(1)}% (Sightengine ai_speech)`,
                limitations: 'Separate from speech transcription; noisy or musical mixes reduce precision.',
              });
            }
          }
        }
      } catch (err) {
        results.push({
          detectorId: 'external_sightengine_video',
          category: 'external_api',
          displayName: 'Sightengine Video Deepfake API',
          modelName: 'Sightengine Video v1.0',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: `Sightengine Video request failed (${err instanceof Error ? err.message : 'network error'}).`,
          limitations: 'Third-party video API unreachable.',
        });
      }
    }
  } else {
    results.push({
      detectorId: 'external_sightengine_video',
      category: 'external_api',
      displayName: 'Sightengine Video Deepfake API',
      modelName: 'SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary: 'Sightengine Video API credentials are not configured; no third-party video check was sent.',
      limitations: 'Requires SIGHTENGINE_API_USER & SIGHTENGINE_API_SECRET.',
    });
  }

  const hiveKey = process.env.HIVE_API_KEY?.trim();
  const hasConclusiveSeVideo = isConclusiveDetector(results);
  if (hiveKey && !hasConclusiveSeVideo) {
    results.push(...(await callHiveVideo(buffer, fileMeta, hiveKey)));
  } else if (!hiveKey) {
    results.push({
      detectorId: 'external_hive_video',
      category: 'external_api',
      displayName: 'Hive AI Video Deepfake Detector',
      modelName: 'HIVE_API_KEY',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary: 'Hive AI key is not configured for video analysis; no request was sent.',
      limitations: 'Requires HIVE_API_KEY.',
    });
  }

  return results;
}

export async function runExternalAudioProviders(
  buffer: Buffer,
  fileMeta: { fileName: string; mimeType: string },
): Promise<DetectorResultRecord[]> {
  const results: DetectorResultRecord[] = [];
  const resembleKey = getResembleApiKey();

  if (resembleKey) {
    const resembleRes = await callResembleMultimodalDetect('audio', buffer, fileMeta, resembleKey);
    results.push(...resembleRes);
    if (isConclusiveDetector(resembleRes)) {
      return results;
    }
  } else {
    results.push({
      detectorId: 'external_resemble_audio',
      category: 'external_api',
      displayName: 'Resemble AI Voice-Clone Detector',
      modelName: 'RESEMBLE_API_KEY',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary: 'Resemble AI key is not configured on the server; no request was sent.',
      limitations: 'Requires RESEMBLE_API_KEY.',
    });
  }

  const seUser = process.env.SIGHTENGINE_API_USER?.trim();
  const seSecret = process.env.SIGHTENGINE_API_SECRET?.trim();

  if (seUser && seSecret) {
    try {
      const form = new FormData();
      form.append('media', new Blob([new Uint8Array(buffer)], { type: fileMeta.mimeType }), fileMeta.fileName);
      form.append('models', 'ai_speech');
      form.append('api_user', seUser);
      form.append('api_secret', seSecret);

      const resp = await fetchWithRetry(
        'https://api.sightengine.com/1.0/audio/check.json',
        { method: 'POST', body: form, redirect: 'error' },
        { maxAttempts: 2, timeoutMs: 20_000 },
      );

      if (!resp.ok) {
        results.push({
          detectorId: 'external_sightengine_audio',
          category: 'audio_spoof',
          displayName: 'Sightengine AI Speech & Voice-Clone Detector',
          modelName: 'Sightengine Audio v1.0 (ai_speech)',
          status: 'unavailable',
          verdictLabel: 'Provider unavailable',
          summary: `Sightengine Audio API returned HTTP ${resp.status}.`,
          limitations: 'Sync endpoint supports OGG, OPUS, FLAC, WAV, MP3, M4A, WEBM up to 5 minutes.',
        });
      } else {
        const data = (await resp.json()) as {
          status?: string;
          type?: { ai_speech?: number };
          segments?: {
            ai_speech?: Array<{ start?: number; end?: number; score?: number }>;
          };
          error?: { message?: string };
        };

        if (data.status !== 'success' || typeof data.type?.ai_speech !== 'number') {
          results.push({
            detectorId: 'external_sightengine_audio',
            category: 'audio_spoof',
            displayName: 'Sightengine AI Speech & Voice-Clone Detector',
            modelName: 'Sightengine Audio v1.0 (ai_speech)',
            status: 'malformed',
            verdictLabel: 'Model response malformed',
            summary: data.error?.message || 'Sightengine Audio API returned an unexpected payload.',
            limitations: 'Requires valid intelligible audio <= 5 minutes.',
          });
        } else {
          const score = data.type.ai_speech;
          const suspiciousTimestamps: SuspiciousTimestampRange[] = (data.segments?.ai_speech ?? [])
            .filter((seg) => typeof seg.score === 'number' && seg.score >= 0.65)
            .slice(0, 12)
            .map((seg) => ({
              timestamp: `${formatMsTimestamp(seg.start)}–${formatMsTimestamp(seg.end)}`,
              score: seg.score,
              note: `Synthetic speech cue (${((seg.score ?? 0) * 100).toFixed(0)}%)`,
            }));

          results.push({
            detectorId: 'external_sightengine_audio',
            category: 'audio_spoof',
            displayName: 'Sightengine AI Speech & Voice-Clone Detector',
            modelName: 'Sightengine Audio v1.0 (ai_speech)',
            status: 'configured',
            verdictLabel: classifyBinaryScore(score),
            summary: `Sightengine AI-speech detector scored overall synthetic speech likelihood at ${(score * 100).toFixed(1)}%${suspiciousTimestamps.length ? ` (${suspiciousTimestamps.length} flagged 4s window(s))` : ''}.`,
            confidenceNote: `AI speech ${(score * 100).toFixed(1)}% (Sightengine ai_speech)`,
            suspiciousTimestamps,
            limitations: 'Evaluates synthetic speech patterns; heavy background noise or extreme codecs reduce reliability.',
          });
        }
      }
    } catch (err) {
      results.push({
        detectorId: 'external_sightengine_audio',
        category: 'audio_spoof',
        displayName: 'Sightengine AI Speech & Voice-Clone Detector',
        modelName: 'Sightengine Audio v1.0 (ai_speech)',
        status: 'unavailable',
        verdictLabel: 'Provider unavailable',
        summary: `Sightengine Audio request failed (${err instanceof Error ? err.message : 'network error'}).`,
        limitations: 'Third-party audio API unreachable.',
      });
    }
  } else {
    results.push({
      detectorId: 'external_sightengine_audio',
      category: 'external_api',
      displayName: 'Sightengine AI Speech & Voice-Clone Detector',
      modelName: 'SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET',
      status: 'not_configured',
      verdictLabel: 'Provider not configured',
      summary: 'Sightengine Audio API credentials are not configured; no third-party audio check was sent.',
      limitations: 'Requires SIGHTENGINE_API_USER & SIGHTENGINE_API_SECRET.',
    });
  }

  return results;
}

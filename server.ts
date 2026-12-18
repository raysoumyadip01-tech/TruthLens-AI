import 'dotenv/config';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { requireAdmin, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  checkImageDimensions,
  createRateLimiter,
  detectFileSignature,
  restrictedCors,
  sanitizePlainText,
  securityHeaders,
  sha256Buffer,
  validateExternalHttpUrlAsync,
  validateUploadExtension,
  verifyTurnstileToken,
} from './src/middleware/security.ts';
import { checkDatabaseHealth, closeDatabasePool } from './src/db/index.ts';
import {
  createInvestigationRecord,
  deleteUserByUid,
  deleteUserInvestigation,
  getOrCreateUser,
  getUserDashboardData,
  getUserInvestigationDetail,
  listUserEvidence,
  listUserInvestigations,
  updateUserPreferences,
} from './src/db/queries.ts';
import {
  GeminiUpstreamError,
  isUserVerificationQuestion,
  runMediaInspection,
  runSearchGroundedVerification,
  searchEvidenceQuery,
} from './src/lib/gemini.ts';
import {
  getMlConfigurationStatus,
  runImageManipulationAdapter,
  runMediaModelAdapter,
  runTextClassifierAdapter,
} from './src/lib/ml-adapters.ts';
import {
  runExternalAudioProviders,
  runExternalImageProviders,
  runExternalVideoProviders,
} from './src/lib/external-detectors.ts';
import { inspectMediaProvenance } from './src/lib/provenance-inspector.ts';
import { investigateNewsScreenshot } from './src/lib/news-screenshot.ts';
import {
  buildContentClassification,
  buildFiveDimensionAssessment,
} from './src/lib/verdict-engine.ts';
import { runReverseImageSearch } from './src/lib/reverse-image.ts';
import { checkUrlSafety } from './src/lib/url-safety.ts';
import { classifySourceCredibility } from './src/lib/web-search.ts';
import { runCrossModalVerification } from './src/lib/cross-modal.ts';
import {
  asyncJobManager,
  ConcurrencyBusyError,
  inFlightScanDedupe,
  mediaProcessingLimiter,
} from './src/lib/concurrency.ts';
import { createRequestId, logEvent } from './src/lib/logger.ts';
import type {
  DetectorResultRecord,
  FileMetadataRecord,
  MediaKeyFrame,
  PipelineCheckStatus,
  PipelineTransparency,
  ProofExplanation,
  ReverseImageSearchResult,
  SourceCredibilityTier,
  VideoDistinctionBreakdown,
} from './src/types/truthlens.ts';
import {
  extractRealVideoFrames,
  extractVideoAudioTrack,
  probeAudioMetadata,
} from './src/lib/video-processor.ts';
import {
  analyzeAudioSignals,
  analyzeImageSignals,
  analyzeVideoSignals,
} from './src/lib/forensic-signals.ts';
import {
  getAdminDiagnosticsPayload,
  mapDetectorRecordToDiagnostic,
  mapSignalAnalysisToDiagnostic,
  recordDiagnosticRun,
} from './src/lib/admin-diagnostics.ts';
import {
  buildPublicMediaAuthenticity,
  buildPublicVideoDistinctions,
  cleanPublicText,
  resolvePublicMainVerdict,
  sanitizePublicInvestigationDetail,
} from './src/lib/detection-pipeline.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(securityHeaders);
app.use(restrictedCors);
app.use(express.json({ limit: '1mb' }));

// Attach correlation ID and structured completion logging for API endpoints
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const reqId = createRequestId();
  const started = Date.now();
  (req as Request & { requestId?: string }).requestId = reqId;
  res.setHeader('X-Request-Id', reqId);

  res.on('finish', () => {
    logEvent('info', 'http_request', {
      requestId: reqId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - started,
    });
  });
  next();
});

const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 90, name: 'api' });
const scanLimiter = createRateLimiter({ windowMs: 60_000, max: 15, name: 'scan' });
const demoLimiter = createRateLimiter({ windowMs: 60_000, max: 20, name: 'demo' });
app.use('/api', apiLimiter);

const uploadImageMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});
const uploadAudioMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
});
const uploadVideoMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024, files: 1 },
});

function uploadForModalityParam(req: Request, res: Response, next: NextFunction): void {
  const modality = req.params.modality;
  if (modality === 'image') {
    uploadImageMemory.single('file')(req, res, next);
  } else if (modality === 'audio') {
    uploadAudioMemory.single('file')(req, res, next);
  } else if (modality === 'video') {
    uploadVideoMemory.single('file')(req, res, next);
  } else {
    res.status(400).json({ error: 'Invalid media modality.' });
  }
}

// Public SEO files
app.get('/robots.txt', (req, res) => {
  const baseUrl =
    process.env.APP_URL?.replace(/\/$/, '') ||
    `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send(
    [
      'User-agent: *',
      'Allow: /',
      'Allow: /demo',
      'Allow: /privacy',
      'Allow: /terms',
      'Allow: /login',
      'Allow: /register',
      'Disallow: /dashboard',
      'Disallow: /scanner/',
      'Disallow: /evidence',
      'Disallow: /reports',
      'Disallow: /history',
      'Disallow: /profile',
      'Disallow: /settings',
      'Disallow: /api/',
      `Sitemap: ${baseUrl}/sitemap.xml`,
    ].join('\n'),
  );
});

app.get('/sitemap.xml', (req, res) => {
  const baseUrl =
    process.env.APP_URL?.replace(/\/$/, '') ||
    `${req.protocol}://${req.get('host')}`;
  const publicRoutes = ['/', '/demo', '/login', '/register', '/privacy', '/terms'];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...publicRoutes.map(
      (route) =>
        `  <url><loc>${baseUrl}${route}</loc><changefreq>weekly</changefreq><priority>${route === '/' ? '1.0' : '0.6'}</priority></url>`,
    ),
    '</urlset>',
  ].join('\n');
  res.type('application/xml').send(xml);
});

app.get('/api/health/live', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/health/ready', async (_req, res) => {
  const dbCheck = await checkDatabaseHealth(3500);
  let ffmpegOk = false;
  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 2500 });
    ffmpegOk = true;
  } catch {
    ffmpegOk = false;
  }

  const ready = dbCheck.ok && ffmpegOk;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'degraded',
    timestamp: new Date().toISOString(),
    checks: {
      database: dbCheck.ok ? 'ok' : 'unavailable',
      mediaTools: ffmpegOk ? 'ok' : 'unavailable',
      mediaQueue: mediaProcessingLimiter.stats,
    },
  });
});

app.get('/api/health', (_req, res) => {
  const models = getMlConfigurationStatus();
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    tavilyConfigured: Boolean(process.env.TAVILY_API_KEY?.trim()),
    braveConfigured: Boolean(process.env.BRAVE_SEARCH_API_KEY?.trim()),
    factCheckConfigured: Boolean(
      process.env.FACT_CHECK_KEY?.trim() || process.env.GOOGLE_FACT_CHECK_API_KEY?.trim(),
    ),
    googleSearchGroundingEnabled: process.env.ENABLE_GOOGLE_SEARCH_GROUNDING === 'true',
    visionConfigured: Boolean(process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim()),
    serpapiConfigured: Boolean(process.env.SERPAPI_API_KEY?.trim()),
    virusTotalConfigured: Boolean(process.env.VIRUSTOTAL_API_KEY?.trim()),
    webRiskConfigured: Boolean(
      process.env.GOOGLE_WEB_RISK?.trim() || process.env.GOOGLE_WEB_RISK_API_KEY?.trim(),
    ),
    deepgramConfigured: Boolean(process.env.DEEPGRAM_API_KEY?.trim()),
    elevenLabsConfigured: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
    turnstileConfigured: Boolean(process.env.TURNSTILE_SECRET_KEY),
    resembleConfigured: Boolean(
      process.env.RESEMBLE_API_KEY?.trim() || process.env.RESEMBLE_DETECT_API_KEY?.trim(),
    ),
    sightengineConfigured: Boolean(
      process.env.SIGHTENGINE_API_USER?.trim() && process.env.SIGHTENGINE_API_SECRET?.trim(),
    ),
    hiveConfigured: Boolean(process.env.HIVE_API_KEY?.trim()),
    mlServiceTokenSet: Boolean(process.env.ML_SERVICE_TOKEN?.trim()),
    internalMlAllowed: process.env.ALLOW_INTERNAL_ML_ENDPOINTS === 'true',
    mlModels: models,
  });
});

// Protected Administrator-Only Diagnostics & Detector Telemetry
app.get('/api/admin/diagnostics', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  const dbCheck = await checkDatabaseHealth(3000);
  let ffmpegOk = false;
  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 2500 });
    ffmpegOk = true;
  } catch {
    ffmpegOk = false;
  }
  const queueStats = mediaProcessingLimiter.stats;
  res.json(
    getAdminDiagnosticsPayload({
      databaseOk: dbCheck.ok,
      ffmpegOk,
      mediaQueue: {
        active: queueStats.active,
        queued: queueStats.queued,
        maxConcurrent: queueStats.maxConcurrent,
        maxQueue: queueStats.maxQueueSize,
      },
    }),
  );
});

// User Profile & Preferences
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const name = typeof req.user!.name === 'string' ? req.user!.name : null;
    const user = await getOrCreateUser(uid, email, name, Boolean(req.user!.email_verified));
    res.json({
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        themePreference: user.themePreference,
        cookieConsent: user.cookieConsent,
        emailVerified: Boolean(req.user!.email_verified),
        createdAt: user.createdAt,
      },
    });
  } catch (error) {
    console.error('GET /api/me error:', error);
    res.status(500).json({ error: 'Failed to load authenticated profile.' });
  }
});

const profilePatchSchema = z.object({
  displayName: z.string().max(80).nullable().optional(),
  themePreference: z
    .enum(['dark-forensic', 'light-professional', 'coffee', 'system'])
    .optional(),
  cookieConsent: z.enum(['essential', 'preferences', 'declined']).optional(),
});

app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
  const parsed = profilePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update payload.' });
    return;
  }

  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    await getOrCreateUser(uid, email, null, Boolean(req.user!.email_verified));

    const updated = await updateUserPreferences(uid, {
      displayName:
        parsed.data.displayName !== undefined
          ? parsed.data.displayName
            ? sanitizePlainText(parsed.data.displayName, 80)
            : null
          : undefined,
      themePreference: parsed.data.themePreference,
      cookieConsent: parsed.data.cookieConsent,
    });

    if (!updated) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }

    res.json({ user: updated });
  } catch (error) {
    logEvent('error', 'patch_me_failed', { error });
    res.status(500).json({ error: 'Failed to update profile preferences.' });
  }
});

app.delete('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const deleted = await deleteUserByUid(req.user!.uid);
    if (!deleted) {
      res.status(404).json({ error: 'Account record not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    logEvent('error', 'delete_me_failed', { error });
    res.status(500).json({ error: 'Failed to delete user data.' });
  }
});

// Dashboard summary
app.get('/api/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateUser(
      req.user!.uid,
      req.user!.email ?? '',
      null,
      Boolean(req.user!.email_verified),
    );
    const summary = await getUserDashboardData(user.id);
    res.json({
      ...summary,
      mlModels: [],
    });
  } catch (error) {
    logEvent('error', 'get_dashboard_failed', { error });
    res.status(500).json({ error: 'Failed to load dashboard overview.' });
  }
});

// Public Judge Demo Endpoints (stateless, strictly rate-limited, no DB persistence)
const demoTextSchema = z.object({
  content: z
    .string()
    .min(12, 'Please provide at least 12 characters of text or headline to verify.')
    .max(4000),
  sourceUrl: z.string().max(1000).optional().or(z.literal('')),
  inputLanguage: z.string().max(16).optional(),
  resultLanguage: z.string().max(16).optional(),
});

app.post('/api/demo/verify', demoLimiter, async (req: Request, res: Response) => {
  const parsed = demoTextSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid demo input.' });
    return;
  }

  let validatedSourceUrl: string | null = null;
  if (parsed.data.sourceUrl && parsed.data.sourceUrl.trim()) {
    const urlCheck = await validateExternalHttpUrlAsync(parsed.data.sourceUrl);
    if (!urlCheck.valid || !urlCheck.normalized) {
      res.status(400).json({ error: urlCheck.reason || 'Invalid reference URL.' });
      return;
    }
    validatedSourceUrl = urlCheck.normalized;
  }

  try {
    const cleanContent = sanitizePlainText(parsed.data.content, 4000);
    const dedupeKey = inFlightScanDedupe.buildKey([
      'demo-text',
      req.ip || 'anon',
      cleanContent,
      validatedSourceUrl,
      parsed.data.inputLanguage,
      parsed.data.resultLanguage,
    ]);

    const started = Date.now();
    const [mlResult, verification, urlSafetyCheck] = await inFlightScanDedupe.run(dedupeKey, () =>
      Promise.all([
        runTextClassifierAdapter(cleanContent),
        runSearchGroundedVerification({
          text: cleanContent,
          sourceUrl: validatedSourceUrl ?? undefined,
          inputLanguage: parsed.data.inputLanguage,
          resultLanguage: parsed.data.resultLanguage,
        }),
        validatedSourceUrl ? checkUrlSafety(validatedSourceUrl) : Promise.resolve(undefined),
      ]),
    );

    const sessionId = crypto.randomUUID();
    recordDiagnosticRun({
      sessionId,
      timestamp: new Date().toISOString(),
      modality: 'text',
      totalDurationMs: Date.now() - started,
      detectors: mlResult.detectorResults.map((d) => mapDetectorRecordToDiagnostic('text', d)),
      notes: [
        `searchMode=${verification.explanation.transparency?.searchMode ?? 'unknown'}`,
        `claims=${verification.claims.length}, evidence=${verification.evidence.length}`,
      ],
    });

    const mainResult = resolvePublicMainVerdict({
      modality: 'text',
      misinformationStatus: verification.overallStatus,
      mediaAuthenticityStatus: 'Not Applicable',
      hasSyntheticOrManipIndicators: false,
      hasMediaConflict: false,
      hasFactualClaims: true,
    });

    const textIsPartial = Boolean(
      verification.explanation.degradedWarning || verification.nliModelStatusOverride,
    );
    const analysisStatus = textIsPartial ? 'partially_completed' : 'completed';
    const analysisNotice = textIsPartial
      ? "We couldn't complete automated claim reasoning right now, so retrieved sources are shown directly."
      : undefined;

    const textFileMeta: FileMetadataRecord | null = urlSafetyCheck
      ? {
          fileName: 'Submitted Link',
          mimeType: 'text/uri-list',
          sizeBytes: 0,
          sha256: sha256Buffer(Buffer.from(validatedSourceUrl || '')),
          urlSafetyCheck,
        }
      : null;

    const publicPayload = sanitizePublicInvestigationDetail({
      investigation: {
        id: Date.now(),
        userId: 0,
        sessionId,
        modality: 'text',
        analysisStatus,
        analysisNotice,
        title: verification.title,
        sourceUrl: validatedSourceUrl,
        inputContent: cleanContent.slice(0, 2000),
        fileMetadataJson: textFileMeta,
        explanationJson: {
          ...verification.explanation,
          plainVerdict: mainResult,
        },
        misinformationStatus: verification.overallStatus,
        misinformationSummary: verification.summary,
        mediaAuthenticityStatus: 'Not Applicable',
        mediaAuthenticitySummary: 'Text and link verification does not check image or audio files.',
        modelName: 'TruthLens Verification',
        modelStatus: mlResult.modelStatus,
        confidenceNote: null,
        limitationsNote: verification.limitationsNote,
        createdAt: new Date().toISOString(),
      },
      claims: verification.claims.map((c, idx) => ({
        id: idx + 1,
        investigationId: 0,
        claimText: c.claimText,
        verdict: c.verdict,
        nliModelStatus: 'Evidence Comparison',
        reasoning: c.reasoning,
      })),
      evidence: verification.evidence.map((e, idx) => ({
        id: idx + 1,
        investigationId: 0,
        claimId: null,
        sourceName: e.sourceName,
        sourceUrl: e.sourceUrl,
        publishedDate: e.publishedDate ?? null,
        snippet: e.snippet,
        stance: e.stance,
        credibilityTier: e.credibilityTier,
        fullTextExtracted: e.fullTextExtracted,
        languageCode: e.languageCode,
        isTranslatedSummary: e.isTranslatedSummary,
      })),
    });

    res.json(publicPayload);
  } catch (error) {
    logEvent('error', 'demo_verify_failed', { error });
    if (error instanceof GeminiUpstreamError) {
      res.json(
        sanitizePublicInvestigationDetail({
          investigation: {
            id: Date.now(),
            userId: 0,
            sessionId: crypto.randomUUID(),
            modality: 'text',
            analysisStatus: 'unavailable',
            analysisNotice: "We couldn't complete this analysis right now. Please try again later.",
            title: 'Claim Check Summary',
            sourceUrl: validatedSourceUrl,
            inputContent: parsed.data.content.slice(0, 2000),
            fileMetadataJson: null,
            explanationJson: {
              plainVerdict: 'Unable to verify',
              whyTrue: [],
              whyFalse: [],
              whySuspicious: [
                cleanPublicText(error.message, "We couldn't complete this analysis right now. Please try again later."),
              ],
              nextStepAdvice: 'Try again shortly or review trustworthy news and primary records directly.',
              degradedWarning: cleanPublicText(
                error.message,
                "We couldn't complete this analysis right now. Please try again later.",
              ),
            },
            misinformationStatus: 'Unable to verify',
            misinformationSummary: cleanPublicText(
              error.message,
              "We couldn't complete this analysis right now. Please try again later.",
            ),
            mediaAuthenticityStatus: 'Not Applicable',
            mediaAuthenticitySummary: 'Text and link check.',
            modelName: 'TruthLens Verification',
            modelStatus: 'unavailable',
            confidenceNote: null,
            limitationsNote: "We couldn't complete this analysis right now. Please try again later.",
            createdAt: new Date().toISOString(),
          },
          claims: [],
          evidence: [],
        }),
      );
      return;
    }
    res.status(500).json({ error: 'Verification could not be completed. Please try again.' });
  }
});

app.post('/api/demo/evidence', demoLimiter, async (req: Request, res: Response) => {
  const parsed = evidenceQuerySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid search query.' });
    return;
  }

  try {
    const cleanQuery = sanitizePlainText(parsed.data.query, 1000);
    const result = await searchEvidenceQuery(cleanQuery, {
      inputLanguage: parsed.data.inputLanguage,
      resultLanguage: parsed.data.resultLanguage,
    });
    res.json(result);
  } catch (error) {
    logEvent('error', 'demo_evidence_failed', { error });
    if (error instanceof GeminiUpstreamError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: 'Evidence search failed. Please retry shortly.' });
  }
});

function parseClientPreviewUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith('data:image/jpeg;base64,') && trimmed.length <= 130_000) {
    return trimmed;
  }
  return undefined;
}

function parseClientKeyFrames(raw: unknown): MediaKeyFrame[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: MediaKeyFrame[] = [];
    for (const item of parsed.slice(0, 5)) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.timestamp === 'string' &&
        typeof item.dataUrl === 'string' &&
        item.dataUrl.startsWith('data:image/jpeg;base64,') &&
        item.dataUrl.length <= 110_000
      ) {
        out.push({
          timestamp: sanitizePlainText(item.timestamp, 16) || '00:00',
          dataUrl: item.dataUrl,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

const ALLOWED_MIME_MAP: Record<'image' | 'video' | 'audio', Set<string>> = {
  image: new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']),
  video: new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-msvideo']),
  audio: new Set([
    'audio/wav',
    'audio/x-wav',
    'audio/mpeg',
    'audio/mp3',
    'audio/ogg',
    'audio/flac',
    'audio/mp4',
    'audio/x-m4a',
  ]),
};

const MAX_BYTES_MAP: Record<'image' | 'video' | 'audio', number> = {
  image: 10 * 1024 * 1024,
  video: 30 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
};

function normalizeUploadedMime(file: Express.Multer.File, modality: 'image' | 'video' | 'audio'): string {
  let mime = file.mimetype.toLowerCase();
  if (mime === 'application/octet-stream' || !ALLOWED_MIME_MAP[modality].has(mime)) {
    const sig = detectFileSignature(file.buffer, modality);
    if (sig.valid && sig.detectedFormat) {
      if (modality === 'video' && sig.detectedFormat === 'MP4/MOV') mime = 'video/mp4';
      else if (modality === 'video' && sig.detectedFormat === 'WebM') mime = 'video/webm';
      else if (modality === 'video' && sig.detectedFormat === 'AVI') mime = 'video/x-msvideo';
      else if (modality === 'image' && sig.detectedFormat === 'JPEG') mime = 'image/jpeg';
      else if (modality === 'image' && sig.detectedFormat === 'PNG') mime = 'image/png';
      else if (modality === 'image' && sig.detectedFormat === 'WebP') mime = 'image/webp';
      else if (modality === 'audio' && sig.detectedFormat === 'WAV') mime = 'audio/wav';
      else if (modality === 'audio' && sig.detectedFormat === 'MP3') mime = 'audio/mpeg';
      else if (modality === 'audio' && sig.detectedFormat === 'Ogg') mime = 'audio/ogg';
      else if (modality === 'audio' && sig.detectedFormat === 'FLAC') mime = 'audio/flac';
      file.mimetype = mime;
    }
  }
  return mime;
}

async function processMediaAnalysis(params: {
  modality: 'image' | 'video' | 'audio';
  file: Express.Multer.File;
  detectedFormat: string;
  captionContext: string;
  validatedSourceUrl: string | null;
  body: Record<string, unknown>;
}) {
  const { modality, file, detectedFormat, captionContext, validatedSourceUrl, body } = params;
  const sessionId = crypto.randomUUID();
  const cleanFileName = sanitizePlainText(path.basename(file.originalname), 160);
  const sha256 = sha256Buffer(file.buffer);
  const previewDataUrl = modality === 'image' ? parseClientPreviewUrl(body?.previewDataUrl) : undefined;

  let realVideoFrames: MediaKeyFrame[] = [];
  let videoDurationLabel: string | undefined;
  let videoHasAudioStream = false;

  if (modality === 'video') {
    const videoCheck = await extractRealVideoFrames(file.buffer, 5);
    if (!videoCheck.valid) {
      const err = new Error(
        videoCheck.error || 'Invalid or unplayable video file. Upload a valid video to begin.',
      );
      (err as unknown as { statusCode: number }).statusCode = 400;
      throw err;
    }
    realVideoFrames = videoCheck.frames ?? [];
    videoDurationLabel = videoCheck.durationLabel;
    videoHasAudioStream = Boolean(videoCheck.hasAudioStream);
  }

  let audioProbeDetails = '';
  let durationLabel: string | undefined = videoDurationLabel;
  if (modality === 'audio') {
    const audioProbe = await probeAudioMetadata(file.buffer);
    if (!audioProbe.valid) {
      const err = new Error(
        audioProbe.error || 'Invalid or corrupted audio file. Please upload a valid audio recording.',
      );
      (err as unknown as { statusCode: number }).statusCode = 400;
      throw err;
    }
    const clientDuration =
      typeof body?.durationLabel === 'string' ? sanitizePlainText(body.durationLabel, 16) : '';
    durationLabel = audioProbe.durationLabel || clientDuration || undefined;
    const metaParts = [
      audioProbe.codec ? `Codec: ${audioProbe.codec}` : '',
      audioProbe.sampleRate ? `${audioProbe.sampleRate} Hz` : '',
      audioProbe.channels ? `${audioProbe.channels} ch` : '',
      durationLabel ? `Duration: ${durationLabel}` : '',
    ].filter(Boolean);
    audioProbeDetails = metaParts.join(' · ');
  }

  const resultLanguage =
    typeof body?.resultLanguage === 'string' ? body.resultLanguage : undefined;
  const inputLanguage =
    typeof body?.inputLanguage === 'string' ? body.inputLanguage : undefined;

  const extractedVideoAudio =
    modality === 'video' && videoHasAudioStream ? await extractVideoAudioTrack(file.buffer) : null;

  const provenanceMetadata = inspectMediaProvenance(file.buffer, modality);
  const processStart = Date.now();

  const [
    mediaModelResult,
    inspection,
    imageManipulationDetector,
    externalImageDetectors,
    externalVideoDetectors,
    externalAudioDetectors,
    videoAudioInspection,
    imageSignals,
    videoSignals,
    audioSignals,
    urlSafetyCheck,
  ] = await Promise.all([
    runMediaModelAdapter(modality, file.buffer, {
      fileName: cleanFileName,
      mimeType: file.mimetype,
      sha256,
      detectedFormat,
    }),
    runMediaInspection({
      modality,
      buffer: file.buffer,
      mimeType: file.mimetype,
      keyFrames: realVideoFrames,
      captionContext: captionContext || undefined,
      resultLanguage,
    }),
    modality === 'image'
      ? runImageManipulationAdapter(file.buffer, {
          fileName: cleanFileName,
          mimeType: file.mimetype,
          sha256,
          detectedFormat,
        })
      : Promise.resolve(null),
    modality === 'image'
      ? runExternalImageProviders(file.buffer, {
          fileName: cleanFileName,
          mimeType: file.mimetype,
        })
      : Promise.resolve([] as DetectorResultRecord[]),
    modality === 'video'
      ? runExternalVideoProviders(file.buffer, {
          fileName: cleanFileName,
          mimeType: file.mimetype,
          hasAudioStream: videoHasAudioStream,
        })
      : Promise.resolve([] as DetectorResultRecord[]),
    modality === 'audio'
      ? runExternalAudioProviders(file.buffer, {
          fileName: cleanFileName,
          mimeType: file.mimetype,
        })
      : Promise.resolve([] as DetectorResultRecord[]),
    extractedVideoAudio
      ? runMediaInspection({
          modality: 'audio',
          buffer: extractedVideoAudio.buffer,
          mimeType: extractedVideoAudio.mimeType,
          resultLanguage,
        })
      : Promise.resolve(null),
    modality === 'image' ? analyzeImageSignals(file.buffer) : Promise.resolve(undefined),
    modality === 'video' ? analyzeVideoSignals(file.buffer) : Promise.resolve(undefined),
    modality === 'audio' ? analyzeAudioSignals(file.buffer) : Promise.resolve(undefined),
    validatedSourceUrl ? checkUrlSafety(validatedSourceUrl) : Promise.resolve(undefined),
  ]);

  const reverseImageSearch: ReverseImageSearchResult | undefined =
    modality === 'image'
      ? await runReverseImageSearch({
          buffer: file.buffer,
          sourceUrl: validatedSourceUrl,
          visualEntities: inspection.visualEntities,
          ocrText: inspection.ocrText,
          captionContext,
        })
      : undefined;

  const rawDetectorResults: DetectorResultRecord[] = [
    ...mediaModelResult.detectorResults,
    ...(imageManipulationDetector ? [imageManipulationDetector] : []),
    ...externalImageDetectors,
    ...externalVideoDetectors,
    ...externalAudioDetectors,
  ];

  // Record full internal technical telemetry strictly for admin diagnostics
  const internalDiagnostics = [
    ...rawDetectorResults.map((d) => mapDetectorRecordToDiagnostic(modality, d)),
    ...(imageSignals ? [mapSignalAnalysisToDiagnostic('image', imageSignals)] : []),
    ...(videoSignals ? [mapSignalAnalysisToDiagnostic('video', videoSignals)] : []),
    ...(audioSignals ? [mapSignalAnalysisToDiagnostic('audio', audioSignals)] : []),
  ];

  const publicAuth = buildPublicMediaAuthenticity({
    modality,
    detectorResults: rawDetectorResults,
    provenance: provenanceMetadata,
    imageSignals,
    videoSignals,
    audioSignals,
    screenshotTamperingCues: inspection.newsScreenshotExtraction?.visualTamperingCues,
    hasFaces: inspection.hasFaces,
  });

  // Attach real FFmpeg signal timestamps/regions to matching public check cards without inventing fake ML scores
  const detectorResults: DetectorResultRecord[] = publicAuth.publicDetectors.map((det) => {
    if (det.category === 'manipulation' && imageSignals?.suspiciousRegions.length) {
      return {
        ...det,
        verdictLabel: imageSignals.localizedAnomalyDetected ? 'Indicators detected' : det.verdictLabel,
        summary: imageSignals.summary,
        suspiciousRegions: imageSignals.suspiciousRegions,
      };
    }
    if (det.category === 'video_deepfake' && videoSignals?.abruptTransitions.length && !det.suspiciousTimestamps?.length) {
      return {
        ...det,
        suspiciousTimestamps: videoSignals.abruptTransitions,
      };
    }
    if (det.category === 'audio_spoof' && audioSignals?.suspiciousTimestamps.length && !det.suspiciousTimestamps?.length) {
      return {
        ...det,
        suspiciousTimestamps: audioSignals.suspiciousTimestamps,
      };
    }
    return det;
  });

  const enrichedKeyFrames: MediaKeyFrame[] | undefined =
    modality === 'video' && realVideoFrames.length > 0
      ? realVideoFrames.map((kf, idx) => ({
          ...kf,
          note: inspection.frameNotes?.[idx]
            ? sanitizePlainText(inspection.frameNotes[idx], 140)
            : undefined,
        }))
      : undefined;

  const audioTranscript =
    modality === 'audio' && inspection.audioTranscript
      ? {
          ...inspection.audioTranscript,
          durationLabel: durationLabel || undefined,
        }
      : undefined;

  const videoAudioTranscript =
    modality === 'video' && videoAudioInspection?.audioTranscript
      ? {
          ...videoAudioInspection.audioTranscript,
          durationLabel: videoDurationLabel || undefined,
        }
      : undefined;

  const spokenTextForCrossCheck =
    modality === 'audio'
      ? audioTranscript?.hasSpeech
        ? audioTranscript.fullText
        : ''
      : modality === 'video'
        ? videoAudioTranscript?.hasSpeech
          ? videoAudioTranscript.fullText
          : ''
        : '';

  const crossModalAnalysis = await runCrossModalVerification({
    modality,
    captionContext,
    visualFindings: inspection.manipulationFindings,
    frameNotes: enrichedKeyFrames?.map((k) => k.note || '').filter(Boolean),
    ocrText: inspection.ocrText,
    visualEntities: inspection.visualEntities,
    transcriptText: spokenTextForCrossCheck,
    reverseImage: reverseImageSearch,
  });

  const cleanOcrText = inspection.ocrText ? sanitizePlainText(inspection.ocrText, 1200) : '';
  const cleanVisualEntities = (inspection.visualEntities ?? [])
    .map((e) => sanitizePlainText(e, 80))
    .filter(Boolean);

  const combinedFindings = Array.from(
    new Set([
      ...inspection.manipulationFindings,
      ...publicAuth.publicFindings,
    ]),
  )
    .map((f) => cleanPublicText(f))
    .filter(Boolean);

  const effectiveAudioCategory =
    modality === 'audio' && audioSignals?.isSilent
      ? 'silence_or_tone'
      : modality === 'audio' && audioSignals?.isSteadyTone && !audioTranscript?.hasSpeech
        ? 'silence_or_tone'
        : inspection.audioCategory;

  const contentClassification = buildContentClassification({
    modality,
    imageCategory: inspection.imageCategory,
    videoCategory: inspection.videoCategory,
    audioCategory: effectiveAudioCategory,
    hasFaces: inspection.hasFaces,
    ocrText: cleanOcrText,
    captionContext,
    spokenText: spokenTextForCrossCheck,
    newsScreenshotExtraction: inspection.newsScreenshotExtraction,
  });

  const fileMetadataJson: FileMetadataRecord = {
    sessionId,
    verifiedUpload: true,
    fileName: cleanFileName,
    mimeType: file.mimetype,
    sizeBytes: file.size,
    sha256,
    details:
      modality === 'video' && videoDurationLabel
        ? `${detectedFormat} · Duration ${videoDurationLabel}${videoHasAudioStream ? ' · Audio included' : ' · Silent video'}`
        : modality === 'audio' && audioProbeDetails
          ? `${detectedFormat} · ${audioProbeDetails}`
          : `${detectedFormat}`,
    ...(previewDataUrl ? { previewDataUrl } : {}),
    ...(cleanOcrText ? { ocrText: cleanOcrText } : {}),
    ...(cleanVisualEntities.length > 0 ? { visualEntities: cleanVisualEntities } : {}),
    visualInspectionStatus: modality === 'audio' ? undefined : inspection.inspectionStatus,
    visualInspectionError:
      modality === 'audio' || !inspection.inspectionError
        ? undefined
        : cleanPublicText(inspection.inspectionError, 'Visual check temporarily unavailable.'),
    audioInspectionStatus:
      modality === 'audio'
        ? inspection.inspectionStatus
        : modality === 'video' && videoAudioInspection
          ? videoAudioInspection.inspectionStatus
          : undefined,
    audioInspectionError:
      modality === 'audio' && inspection.inspectionError
        ? cleanPublicText(inspection.inspectionError, 'Audio check temporarily unavailable.')
        : modality === 'video' && videoAudioInspection?.inspectionError
          ? cleanPublicText(videoAudioInspection.inspectionError, 'Audio check temporarily unavailable.')
          : undefined,
    ...(combinedFindings.length > 0 ? { manipulationFindings: combinedFindings } : {}),
    ...(enrichedKeyFrames ? { keyFrames: enrichedKeyFrames } : {}),
    ...(inspection.filmSourceIdentification
      ? { filmSourceIdentification: inspection.filmSourceIdentification }
      : {}),
    ...(audioTranscript ? { audioTranscript } : {}),
    ...(videoAudioTranscript ? { videoAudioTranscript } : {}),
    ...(reverseImageSearch ? { reverseImageSearch } : {}),
    ...(urlSafetyCheck ? { urlSafetyCheck } : {}),
    detectorResults,
    crossModalAnalysis,
    contentClassification,
    provenanceMetadata,
    ...(inspection.newsScreenshotExtraction
      ? { newsScreenshotExtraction: inspection.newsScreenshotExtraction }
      : {}),
  };

  const hasCaption = captionContext.length >= 12;
  const screenshotExt = inspection.newsScreenshotExtraction;
  const screenshotClaimParts = screenshotExt?.isNewsOrSocialScreenshot
    ? [
        screenshotExt.headline || '',
        ...screenshotExt.visibleClaims,
        cleanOcrText,
      ]
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const screenshotCombinedClaim = screenshotClaimParts[0]
    ? screenshotExt?.publisherName && !screenshotClaimParts[0].toLowerCase().includes(screenshotExt.publisherName.toLowerCase())
      ? `${screenshotExt.publisherName}: ${screenshotClaimParts[0]}`
      : screenshotClaimParts[0]
    : cleanOcrText;

  const isScreenshotOrMemeWithClaims = Boolean(
    screenshotExt?.isNewsOrSocialScreenshot ||
      inspection.imageCategory === 'news_screenshot' ||
      inspection.imageCategory === 'social_screenshot' ||
      inspection.imageCategory === 'meme_or_infographic',
  );
  const usableOcrForFactCheck =
    modality === 'image' &&
    !hasCaption &&
    (isScreenshotOrMemeWithClaims ? screenshotCombinedClaim.length >= 15 : cleanOcrText.length >= 30 && inspection.imageCategory !== 'photograph') &&
    !isUserVerificationQuestion(screenshotCombinedClaim || cleanOcrText);

  const textToFactCheck = hasCaption
    ? captionContext
    : usableOcrForFactCheck
      ? screenshotCombinedClaim || cleanOcrText
      : modality === 'audio' &&
          audioTranscript?.hasSpeech &&
          audioTranscript.fullText.trim().length >= 20 &&
          !isUserVerificationQuestion(audioTranscript.fullText)
        ? audioTranscript.fullText.trim()
        : modality === 'video' &&
            videoAudioTranscript?.hasSpeech &&
            videoAudioTranscript.fullText.trim().length >= 20 &&
            !isUserVerificationQuestion(videoAudioTranscript.fullText)
          ? videoAudioTranscript.fullText.trim()
          : '';

  let misinformationStatus = 'Not Evaluated';
  let misinformationSummary =
    modality === 'audio' && audioTranscript?.hasSpeech
      ? 'Spoken words were transcribed. No external factual claims needed additional checking.'
      : modality === 'video'
        ? 'Video frames and audio track were inspected. Add a caption or headline if you also want to fact-check claims.'
        : 'Visual structure, embedded credentials, and compression uniformity were reviewed. Add a caption or headline if you want to check an associated claim.';

  const inspectionUnavailableNote =
    inspection.inspectionStatus === 'unavailable' && inspection.inspectionError
      ? cleanPublicText(inspection.inspectionError, 'Visual or audio review is temporarily busy.')
      : undefined;

  let explanationJson: ProofExplanation = {
    plainVerdict: 'Unable to verify',
    whyTrue: [],
    whyFalse: [],
    whySuspicious: [
      publicAuth.summary,
      ...(crossModalAnalysis.status === 'Inconsistent'
        ? [`Caption and content mismatch: ${crossModalAnalysis.summary}`]
        : []),
    ].filter(Boolean),
    nextStepAdvice: hasCaption
      ? 'Review the cited sources and individual checks below before sharing.'
      : modality === 'image'
        ? 'Visual inspection findings and file credentials are shown below. Add the caption, headline, or claim shared with this image if you want context verification too.'
        : modality === 'video'
          ? 'Review the sampled frames, spoken transcript (if present), and individual checks below.'
          : 'Review the spoken transcript and audio checks below.',
    ...(inspectionUnavailableNote ? { degradedWarning: inspectionUnavailableNote } : {}),
  };

  let claimsList: Array<{
    claimText: string;
    verdict: string;
    nliModelStatus: string;
    reasoning: string;
  }> = [];
  let evidenceList: Array<{
    sourceName: string;
    sourceUrl: string;
    publishedDate?: string | null;
    snippet: string;
    stance: 'supporting' | 'contradicting' | 'inconclusive';
    credibilityTier?: SourceCredibilityTier;
    fullTextExtracted?: boolean;
    languageCode?: string;
    isTranslatedSummary?: boolean;
    claimIndex?: number | null;
  }> = [];

  if (textToFactCheck.length >= 12) {
    const verification = await runSearchGroundedVerification({
      text: textToFactCheck,
      sourceUrl: validatedSourceUrl ?? undefined,
      inputLanguage,
      resultLanguage,
      isMediaAccompanying: true,
      modality,
    });
    misinformationStatus = verification.overallStatus;
    misinformationSummary = usableOcrForFactCheck
      ? `Checked visible text inside the image: ${verification.summary}`
      : verification.summary;
    explanationJson = {
      ...verification.explanation,
      degradedWarning:
        verification.explanation.degradedWarning || inspectionUnavailableNote,
      transparency: undefined,
    };
    claimsList = verification.claims.map((c) => ({
      claimText: c.claimText,
      verdict: c.verdict,
      nliModelStatus: 'Evidence Comparison',
      reasoning: c.reasoning,
    }));
    evidenceList = verification.evidence;
  }

  if (modality === 'image' && screenshotExt?.isNewsOrSocialScreenshot) {
    const screenshotInvestigation = await investigateNewsScreenshot({
      extraction: screenshotExt,
      captionContext,
      sourceUrl: validatedSourceUrl,
      ocrText: cleanOcrText,
      reverseImage: reverseImageSearch,
      mediaDetectors: rawDetectorResults,
      provenance: provenanceMetadata,
      inspectionFindings: inspection.manipulationFindings,
      claims: claimsList,
      evidence: evidenceList,
      overallMisinformationStatus: misinformationStatus,
      inputLanguage,
    });
    fileMetadataJson.newsScreenshotComparison = screenshotInvestigation.comparison;
    if (screenshotInvestigation.additionalEvidence.length > 0) {
      const existingUrls = new Set(evidenceList.map((e) => e.sourceUrl));
      for (const extra of screenshotInvestigation.additionalEvidence) {
        if (!existingUrls.has(extra.sourceUrl)) {
          existingUrls.add(extra.sourceUrl);
          evidenceList.push({ ...extra, claimIndex: null });
        }
      }
    }
  }

  if (modality === 'video') {
    const unverifiedClaimsCount = claimsList.filter(
      (c) => c.verdict !== 'Supported' && c.verdict !== 'Contradicted',
    ).length;

    fileMetadataJson.videoDistinctions = buildPublicVideoDistinctions({
      hasFaces: Boolean(inspection.hasFaces),
      detectorResults: rawDetectorResults,
      crossModal: crossModalAnalysis,
      unverifiedClaimsCount,
    });
  }

  fileMetadataJson.fiveDimensionAssessment = buildFiveDimensionAssessment({
    modality,
    classification: contentClassification,
    detectorResults: rawDetectorResults,
    provenance: provenanceMetadata,
    crossModal: crossModalAnalysis,
    reverseImage: reverseImageSearch,
    newsScreenshotComparison: fileMetadataJson.newsScreenshotComparison,
    newsScreenshotExtraction: fileMetadataJson.newsScreenshotExtraction,
    misinformationStatus,
    misinformationSummary,
    claimsCount: claimsList.length,
    evidenceCount: evidenceList.length,
    inspectionStatus: inspection.inspectionStatus,
    manipulationFindings: combinedFindings,
    sourceUrl: validatedSourceUrl,
    signalSummary:
      modality === 'image'
        ? imageSignals?.summary
        : modality === 'video'
          ? videoSignals?.summary
          : audioSignals?.summary,
    signalAnomalyDetected: Boolean(imageSignals?.localizedAnomalyDetected),
  });

  // Resolve standardized 6-state user-friendly Main Result status
  explanationJson.plainVerdict = resolvePublicMainVerdict({
    modality,
    misinformationStatus,
    mediaAuthenticityStatus: publicAuth.status,
    hasSyntheticOrManipIndicators: publicAuth.hasSyntheticOrManipIndicators,
    hasMediaConflict: publicAuth.hasConflict,
    hasFactualClaims: textToFactCheck.length >= 12 || claimsList.length > 0,
    crossModal: crossModalAnalysis,
    screenshotComparison: fileMetadataJson.newsScreenshotComparison,
    inspectionUnavailable: inspection.inspectionStatus === 'unavailable',
  });

  recordDiagnosticRun({
    sessionId,
    timestamp: new Date().toISOString(),
    modality,
    totalDurationMs: Date.now() - processStart,
    detectors: internalDiagnostics,
    notes: [
      `category=${contentClassification.category}`,
      `hasFaces=${contentClassification.hasFaces}`,
      `mainResult=${explanationJson.plainVerdict}`,
      `mediaAuth=${publicAuth.status}`,
    ],
  });

  const signalsRan =
    modality === 'image'
      ? Boolean(imageSignals?.executed)
      : modality === 'video'
        ? Boolean(videoSignals?.executed)
        : Boolean(audioSignals?.executed);
  const specialistRan = rawDetectorResults.some((d) => d.status === 'configured');
  const analysisStatus: 'completed' | 'partially_completed' | 'unavailable' =
    inspection.inspectionStatus === 'ok'
      ? 'completed'
      : signalsRan || specialistRan
        ? 'partially_completed'
        : 'unavailable';
  const analysisNotice =
    analysisStatus === 'unavailable'
      ? "We couldn't complete this analysis right now. Please try again later."
      : analysisStatus === 'partially_completed'
        ? "We couldn't complete automated content inspection right now, so structural, credential, and signal checks are shown."
        : undefined;

  return {
    sessionId,
    cleanFileName,
    analysisStatus,
    analysisNotice,
    fileMetadataJson,
    explanationJson,
    misinformationStatus: cleanPublicText(misinformationStatus),
    misinformationSummary: cleanPublicText(misinformationSummary),
    mediaAuthenticityStatus: publicAuth.status,
    mediaAuthenticitySummary: publicAuth.summary,
    modelName: 'TruthLens Verification',
    modelStatus: mediaModelResult.modelStatus,
    confidenceNote: null,
    limitationsNote: cleanPublicText(
      'Results reflect available evidence, visual cues, and file metadata observed during inspection.',
    ),
    claimsList,
    evidenceList,
  };
}

async function validateMediaUploadPayload(
  req: Request,
  modality: 'image' | 'video' | 'audio',
): Promise<{
  ok: true;
  file: Express.Multer.File;
  effectiveMime: string;
  detectedFormat: string;
  captionContext: string;
  validatedSourceUrl: string | null;
} | {
  ok: false;
  statusCode: number;
  error: string;
}> {
  const file = req.file;
  if (!file || file.size === 0) {
    return {
      ok: false,
      statusCode: 400,
      error:
        modality === 'video'
          ? 'No video provided. Upload a video to begin.'
          : `Please upload a valid ${modality} file.`,
    };
  }

  if (file.size > MAX_BYTES_MAP[modality]) {
    return {
      ok: false,
      statusCode: 400,
      error: `File exceeds maximum allowed size (${Math.round(MAX_BYTES_MAP[modality] / (1024 * 1024))} MB).`,
    };
  }

  const extCheck = validateUploadExtension(file.originalname, modality);
  if (!extCheck.valid) {
    return {
      ok: false,
      statusCode: 400,
      error: extCheck.reason || `Unsupported file extension for ${modality}.`,
    };
  }

  const effectiveMime = normalizeUploadedMime(file, modality);
  if (!ALLOWED_MIME_MAP[modality].has(effectiveMime)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Unsupported MIME type (${file.mimetype}) for ${modality} analysis.`,
    };
  }

  const sigCheck = detectFileSignature(file.buffer, modality);
  if (!sigCheck.valid || !sigCheck.detectedFormat) {
    return {
      ok: false,
      statusCode: 400,
      error:
        modality === 'video'
          ? 'Invalid or unplayable video file. Upload a valid video to begin.'
          : sigCheck.reason || `Uploaded file signature is invalid for ${modality}.`,
    };
  }

  if (modality === 'image') {
    const dimCheck = checkImageDimensions(file.buffer);
    if (!dimCheck.valid) {
      return {
        ok: false,
        statusCode: 400,
        error: dimCheck.reason || 'Image dimensions exceed permitted limits.',
      };
    }
  }

  const captionContextRaw =
    typeof req.body?.captionContext === 'string' ? req.body.captionContext : '';
  const captionContext = sanitizePlainText(captionContextRaw, 4000);
  const sourceUrlRaw = typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl : '';
  let validatedSourceUrl: string | null = null;
  if (sourceUrlRaw.trim()) {
    const urlCheck = await validateExternalHttpUrlAsync(sourceUrlRaw);
    if (!urlCheck.valid || !urlCheck.normalized) {
      return {
        ok: false,
        statusCode: 400,
        error: urlCheck.reason || 'Invalid reference URL.',
      };
    }
    validatedSourceUrl = urlCheck.normalized;
  }

  return {
    ok: true,
    file,
    effectiveMime,
    detectedFormat: sigCheck.detectedFormat,
    captionContext,
    validatedSourceUrl,
  };
}

app.post(
  '/api/demo/media/:modality',
  demoLimiter,
  uploadForModalityParam,
  async (req: Request, res: Response) => {
    const modality = req.params.modality;
    if (modality !== 'image' && modality !== 'video' && modality !== 'audio') {
      res.status(400).json({ error: 'Invalid media modality.' });
      return;
    }

    const validated = await validateMediaUploadPayload(req, modality);
    if (!validated.ok) {
      res.status(validated.statusCode).json({ error: validated.error });
      return;
    }

    const { file, effectiveMime, detectedFormat, captionContext, validatedSourceUrl } = validated;

    try {
      const dedupeKey = inFlightScanDedupe.buildKey([
        'demo-media',
        req.ip || 'anon',
        modality,
        sha256Buffer(file.buffer),
        captionContext,
        validatedSourceUrl,
      ]);

      const processed = await inFlightScanDedupe.run(dedupeKey, () =>
        mediaProcessingLimiter.run(() =>
          processMediaAnalysis({
            modality,
            file,
            detectedFormat,
            captionContext,
            validatedSourceUrl,
            body: (req.body ?? {}) as Record<string, unknown>,
          }),
        ),
      );

      res.json(
        sanitizePublicInvestigationDetail({
          investigation: {
            id: Date.now(),
            userId: 0,
            sessionId: processed.sessionId,
            verifiedUpload: true,
            modality,
            analysisStatus: processed.analysisStatus,
            analysisNotice: processed.analysisNotice,
            title: `${modality.charAt(0).toUpperCase() + modality.slice(1)} Check: ${processed.cleanFileName}`,
            sourceUrl: validatedSourceUrl,
            inputContent: captionContext || null,
            fileMetadataJson: processed.fileMetadataJson,
            explanationJson: processed.explanationJson,
            misinformationStatus: processed.misinformationStatus,
            misinformationSummary: processed.misinformationSummary,
            mediaAuthenticityStatus: processed.mediaAuthenticityStatus,
            mediaAuthenticitySummary: processed.mediaAuthenticitySummary,
            modelName: processed.modelName,
            modelStatus: processed.modelStatus,
            confidenceNote: null,
            limitationsNote: processed.limitationsNote,
            createdAt: new Date().toISOString(),
          },
          claims: processed.claimsList.map((c, idx) => ({
            id: idx + 1,
            investigationId: 0,
            claimText: c.claimText,
            verdict: c.verdict,
            nliModelStatus: c.nliModelStatus,
            reasoning: c.reasoning,
          })),
          evidence: processed.evidenceList.map((e, idx) => ({
            id: idx + 1,
            investigationId: 0,
            claimId: null,
            sourceName: e.sourceName,
            sourceUrl: e.sourceUrl,
            publishedDate: e.publishedDate ?? null,
            snippet: e.snippet,
            stance: e.stance,
            credibilityTier: e.credibilityTier,
            fullTextExtracted: e.fullTextExtracted,
            languageCode: e.languageCode,
            isTranslatedSummary: e.isTranslatedSummary,
          })),
        }),
      );
    } catch (error) {
      logEvent('error', 'demo_media_failed', { modality, error });
      if (error instanceof GeminiUpstreamError) {
        const cleanMsg = cleanPublicText(
          error.message,
          "We couldn't complete this analysis right now. Please try again later.",
        );
        res.json(
          sanitizePublicInvestigationDetail({
            investigation: {
              id: Date.now(),
              userId: 0,
              sessionId: crypto.randomUUID(),
              verifiedUpload: true,
              modality,
              analysisStatus: 'unavailable',
              analysisNotice: cleanMsg,
              title: `${modality.charAt(0).toUpperCase() + modality.slice(1)} Check`,
              sourceUrl: validatedSourceUrl,
              inputContent: captionContext || null,
              fileMetadataJson: {
                fileName: sanitizePlainText(path.basename(file.originalname), 160),
                mimeType: effectiveMime,
                sizeBytes: file.size,
                sha256: sha256Buffer(file.buffer),
                details: detectedFormat,
                keyFrames: [],
                manipulationFindings: [cleanMsg],
                visualInspectionStatus: 'unavailable',
                audioInspectionStatus: 'unavailable',
              },
              explanationJson: {
                plainVerdict: 'Unable to verify',
                whyTrue: [],
                whyFalse: [],
                whySuspicious: [cleanMsg],
                nextStepAdvice: 'Try again shortly or review original sources directly.',
                degradedWarning: cleanMsg,
              },
              misinformationStatus: 'Unable to verify',
              misinformationSummary: cleanMsg,
              mediaAuthenticityStatus: 'Unable to verify',
              mediaAuthenticitySummary: cleanMsg,
              modelName: 'TruthLens Verification',
              modelStatus: 'unavailable',
              confidenceNote: null,
              limitationsNote: cleanMsg,
              createdAt: new Date().toISOString(),
            },
            claims: [],
            evidence: [],
          }),
        );
        return;
      }

      if (error instanceof ConcurrencyBusyError) {
        res.status(503).json({ error: error.message });
        return;
      }
      const explicitStatus =
        error && typeof error === 'object' && 'statusCode' in error
          ? Number((error as { statusCode: unknown }).statusCode)
          : 500;
      if (explicitStatus >= 400 && explicitStatus < 500 && error instanceof Error) {
        res.status(explicitStatus).json({ error: error.message });
        return;
      }
      res.status(500).json({ error: `${modality} verification could not be completed. Please retry shortly.` });
    }
  },
);

// Text & News Scanner
const textScanSchema = z.object({
  content: z.string().min(12, 'Please provide at least 12 characters of text or headline to verify.').max(12000),
  sourceUrl: z.string().max(1000).optional().or(z.literal('')),
  inputLanguage: z.string().max(16).optional(),
  resultLanguage: z.string().max(16).optional(),
  turnstileToken: z.string().optional(),
});

app.post('/api/scan/text', requireAuth, scanLimiter, async (req: AuthRequest, res) => {
  const parsed = textScanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid text scan input.' });
    return;
  }

  const turnstileOk = await verifyTurnstileToken(parsed.data.turnstileToken, req.ip);
  if (!turnstileOk) {
    res.status(400).json({ error: 'Verification challenge failed. Please try again.' });
    return;
  }

  let validatedSourceUrl: string | null = null;
  if (parsed.data.sourceUrl && parsed.data.sourceUrl.trim()) {
    const urlCheck = await validateExternalHttpUrlAsync(parsed.data.sourceUrl);
    if (!urlCheck.valid || !urlCheck.normalized) {
      res.status(400).json({ error: urlCheck.reason || 'Invalid reference URL.' });
      return;
    }
    validatedSourceUrl = urlCheck.normalized;
  }

  try {
    const user = await getOrCreateUser(
      req.user!.uid,
      req.user!.email ?? '',
      null,
      Boolean(req.user!.email_verified),
    );
    const cleanContent = sanitizePlainText(parsed.data.content, 12000);
    const dedupeKey = inFlightScanDedupe.buildKey([
      'scan-text',
      req.user!.uid,
      cleanContent,
      validatedSourceUrl,
      parsed.data.inputLanguage,
      parsed.data.resultLanguage,
    ]);

    const started = Date.now();
    const [mlResult, verification, urlSafetyCheck] = await inFlightScanDedupe.run(dedupeKey, () =>
      Promise.all([
        runTextClassifierAdapter(cleanContent),
        runSearchGroundedVerification({
          text: cleanContent,
          sourceUrl: validatedSourceUrl ?? undefined,
          inputLanguage: parsed.data.inputLanguage,
          resultLanguage: parsed.data.resultLanguage,
        }),
        validatedSourceUrl ? checkUrlSafety(validatedSourceUrl) : Promise.resolve(undefined),
      ]),
    );

    recordDiagnosticRun({
      sessionId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      modality: 'text',
      totalDurationMs: Date.now() - started,
      detectors: mlResult.detectorResults.map((d) => mapDetectorRecordToDiagnostic('text', d)),
      notes: [`claims=${verification.claims.length}`, `evidence=${verification.evidence.length}`],
    });

    const mainResult = resolvePublicMainVerdict({
      modality: 'text',
      misinformationStatus: verification.overallStatus,
      mediaAuthenticityStatus: 'Not Applicable',
      hasSyntheticOrManipIndicators: false,
      hasMediaConflict: false,
      hasFactualClaims: true,
    });

    const textIsPartial = Boolean(
      verification.explanation.degradedWarning || verification.nliModelStatusOverride,
    );
    const analysisStatus = textIsPartial ? 'partially_completed' : 'completed';
    const analysisNotice = textIsPartial
      ? "We couldn't complete automated claim reasoning right now, so retrieved sources are shown directly."
      : undefined;

    const cleanExplanation: ProofExplanation = {
      ...verification.explanation,
      plainVerdict: mainResult,
      transparency: undefined,
    };

    const textFileMeta: FileMetadataRecord | null = urlSafetyCheck
      ? {
          fileName: 'Submitted Link',
          mimeType: 'text/uri-list',
          sizeBytes: 0,
          sha256: sha256Buffer(Buffer.from(validatedSourceUrl || '')),
          urlSafetyCheck,
        }
      : null;

    const saved = await createInvestigationRecord({
      userId: user.id,
      modality: 'text',
      title: verification.title,
      sourceUrl: validatedSourceUrl,
      inputContent: cleanContent.slice(0, 2000),
      fileMetadataJson: textFileMeta,
      explanationJson: cleanExplanation,
      misinformationStatus: verification.overallStatus,
      misinformationSummary: verification.summary,
      mediaAuthenticityStatus: 'Not Applicable',
      mediaAuthenticitySummary: 'Text and link verification does not check image or audio files.',
      modelName: 'TruthLens Verification',
      modelStatus: mlResult.modelStatus,
      confidenceNote: null,
      limitationsNote: cleanPublicText(verification.limitationsNote),
      claims: verification.claims.map((c) => ({
        claimText: c.claimText,
        verdict: c.verdict,
        nliModelStatus: 'Evidence Comparison',
        reasoning: c.reasoning,
      })),
      evidence: verification.evidence,
    });

    res.status(201).json(
      sanitizePublicInvestigationDetail({
        ...saved,
        investigation: {
          ...saved.investigation,
          analysisStatus,
          analysisNotice,
        },
      }),
    );
  } catch (error) {
    logEvent('error', 'scan_text_failed', { error });
    if (error instanceof GeminiUpstreamError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: 'Text verification could not be completed. Please retry shortly.' });
  }
});

// Media Scanners (Image, Video, Audio)
function handleMediaUpload(modality: 'image' | 'video' | 'audio') {
  return async (req: AuthRequest, res: Response) => {
    const validated = await validateMediaUploadPayload(req, modality);
    if (!validated.ok) {
      res.status(validated.statusCode).json({ error: validated.error });
      return;
    }

    const { file, detectedFormat, captionContext, validatedSourceUrl } = validated;

    try {
      const user = await getOrCreateUser(
        req.user!.uid,
        req.user!.email ?? '',
        null,
        Boolean(req.user!.email_verified),
      );
      const dedupeKey = inFlightScanDedupe.buildKey([
        'scan-media',
        req.user!.uid,
        modality,
        sha256Buffer(file.buffer),
        captionContext,
        validatedSourceUrl,
      ]);

      const processed = await inFlightScanDedupe.run(dedupeKey, () =>
        mediaProcessingLimiter.run(() =>
          processMediaAnalysis({
            modality,
            file,
            detectedFormat,
            captionContext,
            validatedSourceUrl,
            body: (req.body ?? {}) as Record<string, unknown>,
          }),
        ),
      );

      const saved = await createInvestigationRecord({
        userId: user.id,
        modality,
        title: `${modality.charAt(0).toUpperCase() + modality.slice(1)} Audit: ${processed.cleanFileName}`,
        sourceUrl: validatedSourceUrl,
        inputContent: captionContext || null,
        fileMetadataJson: processed.fileMetadataJson,
        explanationJson: processed.explanationJson,
        misinformationStatus: processed.misinformationStatus,
        misinformationSummary: processed.misinformationSummary,
        mediaAuthenticityStatus: processed.mediaAuthenticityStatus,
        mediaAuthenticitySummary: processed.mediaAuthenticitySummary,
        modelName: processed.modelName,
        modelStatus: processed.modelStatus,
        confidenceNote: processed.confidenceNote,
        limitationsNote: processed.limitationsNote,
        claims: processed.claimsList,
        evidence: processed.evidenceList,
      });

      res.status(201).json(
        sanitizePublicInvestigationDetail({
          ...saved,
          investigation: {
            ...saved.investigation,
            analysisStatus: processed.analysisStatus,
            analysisNotice: processed.analysisNotice,
          },
        }),
      );
    } catch (error) {
      logEvent('error', 'scan_media_failed', { modality, error });
      if (error instanceof ConcurrencyBusyError) {
        res.status(503).json({ error: error.message });
        return;
      }
      if (error instanceof GeminiUpstreamError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      const explicitStatus =
        error && typeof error === 'object' && 'statusCode' in error
          ? Number((error as { statusCode: unknown }).statusCode)
          : 500;
      if (explicitStatus >= 400 && explicitStatus < 500 && error instanceof Error) {
        res.status(explicitStatus).json({ error: error.message });
        return;
      }
      res.status(500).json({ error: `${modality} investigation could not be completed. Please retry shortly.` });
    }
  };
}

app.post(
  '/api/scan/image',
  requireAuth,
  scanLimiter,
  uploadImageMemory.single('file'),
  handleMediaUpload('image'),
);

app.post(
  '/api/scan/video',
  requireAuth,
  scanLimiter,
  uploadVideoMemory.single('file'),
  handleMediaUpload('video'),
);

app.post(
  '/api/scan/audio',
  requireAuth,
  scanLimiter,
  uploadAudioMemory.single('file'),
  handleMediaUpload('audio'),
);

// Owner-scoped Asynchronous Media Verification Jobs (for large video/audio processing without blocking HTTP sockets)
app.post(
  '/api/jobs/media/:modality',
  requireAuth,
  scanLimiter,
  uploadForModalityParam,
  async (req: AuthRequest, res: Response) => {
    const modality = req.params.modality;
    if (modality !== 'image' && modality !== 'video' && modality !== 'audio') {
      res.status(400).json({ error: 'Invalid media modality.' });
      return;
    }

    const validated = await validateMediaUploadPayload(req, modality);
    if (!validated.ok) {
      res.status(validated.statusCode).json({ error: validated.error });
      return;
    }

    const { file, detectedFormat, captionContext, validatedSourceUrl } = validated;
    const ownerUid = req.user!.uid;
    const ownerEmail = req.user!.email ?? '';
    const emailVerified = Boolean(req.user!.email_verified);
    const reqBody = (req.body ?? {}) as Record<string, unknown>;

    const job = asyncJobManager.enqueue(ownerUid, modality, () =>
      mediaProcessingLimiter.run(async () => {
        const user = await getOrCreateUser(ownerUid, ownerEmail, null, emailVerified);
        const processed = await processMediaAnalysis({
          modality,
          file,
          detectedFormat,
          captionContext,
          validatedSourceUrl,
          body: reqBody,
        });
        const saved = await createInvestigationRecord({
          userId: user.id,
          modality,
          title: `${modality.charAt(0).toUpperCase() + modality.slice(1)} Audit: ${processed.cleanFileName}`,
          sourceUrl: validatedSourceUrl,
          inputContent: captionContext || null,
          fileMetadataJson: processed.fileMetadataJson,
          explanationJson: processed.explanationJson,
          misinformationStatus: processed.misinformationStatus,
          misinformationSummary: processed.misinformationSummary,
          mediaAuthenticityStatus: processed.mediaAuthenticityStatus,
          mediaAuthenticitySummary: processed.mediaAuthenticitySummary,
          modelName: processed.modelName,
          modelStatus: processed.modelStatus,
          confidenceNote: processed.confidenceNote,
          limitationsNote: processed.limitationsNote,
          claims: processed.claimsList,
          evidence: processed.evidenceList,
        });
        return {
          ...saved,
          investigation: {
            ...saved.investigation,
            analysisStatus: processed.analysisStatus,
            analysisNotice: processed.analysisNotice,
          },
        };
      }),
    );

    res.status(202).json({
      jobId: job.jobId,
      modality: job.modality,
      status: job.status,
      createdAt: job.createdAt,
    });
  },
);

app.get('/api/jobs/:jobId', requireAuth, (req: AuthRequest, res: Response) => {
  const jobId = String(req.params.jobId || '').trim();
  if (!jobId || jobId.length > 64) {
    res.status(400).json({ error: 'Invalid job identifier.' });
    return;
  }
  const job = asyncJobManager.getForOwner(jobId, req.user!.uid);
  if (!job) {
    res.status(404).json({ error: 'Verification job not found.' });
    return;
  }
  res.json({
    jobId: job.jobId,
    modality: job.modality,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.status === 'completed' && job.result
      ? { result: sanitizePublicInvestigationDetail(job.result as Parameters<typeof sanitizePublicInvestigationDetail>[0]) }
      : {}),
    ...(job.status === 'failed' ? { error: job.error } : {}),
  });
});

// Investigations & Reports
app.get('/api/investigations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateUser(
      req.user!.uid,
      req.user!.email ?? '',
      null,
      Boolean(req.user!.email_verified),
    );
    const modality = typeof req.query.modality === 'string' ? req.query.modality : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const items = await listUserInvestigations(user.id, { modality, search });
    res.json({ investigations: items });
  } catch (error) {
    console.error('GET /api/investigations error:', error);
    res.status(500).json({ error: 'Failed to load investigation history.' });
  }
});

app.get('/api/investigations/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid investigation identifier.' });
    return;
  }

  try {
    const user = await getOrCreateUser(
      req.user!.uid,
      req.user!.email ?? '',
      null,
      Boolean(req.user!.email_verified),
    );
    const detail = await getUserInvestigationDetail(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Investigation report not found.' });
      return;
    }
    res.json(sanitizePublicInvestigationDetail(detail));
  } catch (error) {
    console.error('GET /api/investigations/:id error:', error);
    res.status(500).json({ error: 'Failed to load investigation report.' });
  }
});

app.delete('/api/investigations/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid investigation identifier.' });
    return;
  }

  try {
    const user = await getOrCreateUser(
      req.user!.uid,
      req.user!.email ?? '',
      null,
      Boolean(req.user!.email_verified),
    );
    const deleted = await deleteUserInvestigation(id, user.id);
    if (!deleted) {
      res.status(404).json({ error: 'Investigation report not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    console.error('DELETE /api/investigations/:id error:', error);
    res.status(500).json({ error: 'Failed to delete investigation report.' });
  }
});

app.get('/api/investigations/:id/export', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid investigation identifier.' });
    return;
  }

  try {
    const user = await getOrCreateUser(
      req.user!.uid,
      req.user!.email ?? '',
      null,
      Boolean(req.user!.email_verified),
    );
    const detail = await getUserInvestigationDetail(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Investigation report not found.' });
      return;
    }

    const publicDetail = sanitizePublicInvestigationDetail(detail);
    const format = req.query.format === 'md' ? 'md' : 'json';
    if (format === 'md') {
      const inv = publicDetail.investigation;
      const exp = inv.explanationJson;
      const multilingualLines: string[] = [];
      if (exp?.multilingual) {
        multilingualLines.push('## Language Information');
        multilingualLines.push(`**Detected Language:** ${exp.multilingual.detectedLanguageName}`);
        multilingualLines.push(`**Result Language:** ${exp.multilingual.resultLanguageName}`);
        if (exp.multilingual.supportNotice) {
          multilingualLines.push(`**Note:** ${exp.multilingual.supportNotice}`);
        }
        if (exp.multilingual.preservedOriginalText) {
          multilingualLines.push(`**Submitted Text:** ${exp.multilingual.preservedOriginalText}`);
        }
        multilingualLines.push('');
      }

      const proofLines: string[] = [];
      if (exp) {
        proofLines.push('## Main Result');
        proofLines.push(`**Result:** ${exp.plainVerdict}`);
        proofLines.push('');
        if (exp.whyTrue?.length) {
          proofLines.push('### Supporting Findings');
          exp.whyTrue.forEach((p) => proofLines.push(`- ${p}`));
          proofLines.push('');
        }
        if (exp.whyFalse?.length) {
          proofLines.push('### Contradicting Findings');
          exp.whyFalse.forEach((p) => proofLines.push(`- ${p}`));
          proofLines.push('');
        }
        if (exp.whySuspicious?.length) {
          proofLines.push('### Context & Notes');
          exp.whySuspicious.forEach((p) => proofLines.push(`- ${p}`));
          proofLines.push('');
        }
        if (exp.nextStepAdvice) {
          proofLines.push(`**What This Means:** ${exp.nextStepAdvice}`);
          proofLines.push('');
        }
      }

      const mediaFindingLines: string[] = [];
      const fileMeta = inv.fileMetadataJson;
      if (fileMeta?.fileName) {
        mediaFindingLines.push('## Checked Media');
        mediaFindingLines.push(`- **File:** ${fileMeta.fileName}`);
        if (fileMeta.details) mediaFindingLines.push(`- **Format:** ${fileMeta.details}`);
        mediaFindingLines.push('');
      }
      const transcriptBlock = fileMeta?.audioTranscript || fileMeta?.videoAudioTranscript;
      if (transcriptBlock) {
        mediaFindingLines.push(fileMeta?.videoAudioTranscript ? '## Spoken Audio Transcript' : '## Audio Transcript');
        if (transcriptBlock.hasSpeech && transcriptBlock.segments.length > 0) {
          transcriptBlock.segments.forEach((seg) =>
            mediaFindingLines.push(`- **[${seg.timestamp}]** ${seg.text}`),
          );
        } else if (transcriptBlock.hasSpeech && transcriptBlock.fullText) {
          mediaFindingLines.push(transcriptBlock.fullText);
        } else {
          mediaFindingLines.push('- No clear spoken words were detected.');
        }
        mediaFindingLines.push('');
      }
      if (fileMeta?.manipulationFindings?.length) {
        mediaFindingLines.push('## Visual / Audio Findings');
        fileMeta.manipulationFindings.forEach((f) => mediaFindingLines.push(`- ${f}`));
        mediaFindingLines.push('');
      }
      if (fileMeta?.ocrText) {
        mediaFindingLines.push('## Visible Text Inside Media');
        mediaFindingLines.push(fileMeta.ocrText);
        mediaFindingLines.push('');
      }
      if (fileMeta?.visualEntities?.length) {
        mediaFindingLines.push('## Visible Context & Landmarks');
        mediaFindingLines.push(fileMeta.visualEntities.join(', '));
        mediaFindingLines.push('');
      }
      if (fileMeta?.reverseImageSearch) {
        const ri = fileMeta.reverseImageSearch;
        mediaFindingLines.push('## Earlier Appearances');
        mediaFindingLines.push(`- **Summary:** ${ri.summary}`);
        ri.matchingPages.forEach((m) =>
          mediaFindingLines.push(
            `- **Match:** ${m.title} — ${m.pageUrl}${m.earliestDate ? ` (${m.earliestDate})` : ''}`,
          ),
        );
        mediaFindingLines.push('');
      }
      if (fileMeta?.videoDistinctions) {
        const vd = fileMeta.videoDistinctions;
        mediaFindingLines.push('## Video Check Breakdown');
        mediaFindingLines.push(`- **AI-Generated Video:** ${vd.aiGeneratedStatus}`);
        mediaFindingLines.push(`- **Face Alteration:** ${vd.faceSwapStatus}`);
        mediaFindingLines.push(`- **Lip-Sync Alignment:** ${vd.lipSyncStatus}`);
        mediaFindingLines.push(`- **Context Alignment:** ${vd.outOfContextStatus}`);
        mediaFindingLines.push(`- **Unverified Spoken/Caption Claims:** ${vd.unverifiedClaimsCount}`);
        mediaFindingLines.push('');
      }
      if (fileMeta?.crossModalAnalysis) {
        mediaFindingLines.push('## Content Consistency Check');
        mediaFindingLines.push(`- **Status:** ${fileMeta.crossModalAnalysis.status}`);
        mediaFindingLines.push(`- **Summary:** ${fileMeta.crossModalAnalysis.summary}`);
        mediaFindingLines.push(`- **Note:** ${fileMeta.crossModalAnalysis.note}`);
        mediaFindingLines.push('');
      }
      if (fileMeta?.newsScreenshotComparison) {
        const ns = fileMeta.newsScreenshotComparison;
        mediaFindingLines.push('## News Screenshot Analysis');
        mediaFindingLines.push(`- **Overall Assessment:** ${ns.assessment}`);
        mediaFindingLines.push(`- **What We Found:** ${ns.whatWeFound}`);
        mediaFindingLines.push(`- **Visual Authenticity:** ${ns.visualAuthenticitySummary}`);
        mediaFindingLines.push(`- **Original Source:** ${ns.originalSourceSummary}`);
        if (ns.matchedSource) {
          mediaFindingLines.push(`- **Matched Publication:** ${ns.matchedSource.title} (${ns.matchedSource.url})`);
        }
        if (ns.differences.length > 0) {
          ns.differences.forEach((d) => mediaFindingLines.push(`  - Difference: ${d}`));
        }
        mediaFindingLines.push(`- **Claim Verification:** ${ns.claimVerificationSummary}`);
        mediaFindingLines.push(`- **What This Means:** ${ns.whatThisMeans}`);
        mediaFindingLines.push('');
      }
      if (fileMeta?.fiveDimensionAssessment) {
        const fd = fileMeta.fiveDimensionAssessment;
        mediaFindingLines.push('## Individual Checks');
        for (const dim of [
          fd.mediaOrigin,
          fd.mediaManipulation,
          fd.contextAuthenticity,
          fd.factualAccuracy,
          fd.sourceProvenance,
        ]) {
          if (dim.applicable) {
            mediaFindingLines.push(`- **${dim.title} [${dim.status}]:** ${dim.summary}`);
          }
        }
        mediaFindingLines.push('');
      }

      const lines = [
        `# TruthLens Verification Report #${inv.id}`,
        '',
        `**Title:** ${inv.title}`,
        `**Type:** ${inv.modality.toUpperCase()}`,
        `**Created:** ${new Date(inv.createdAt).toISOString()}`,
        inv.sourceUrl ? `**Reference URL:** ${inv.sourceUrl}` : '',
        '',
        ...multilingualLines,
        '## Claim Assessment',
        `**Status:** ${inv.misinformationStatus}`,
        inv.misinformationSummary,
        '',
        ...proofLines,
        '## Media Authenticity Assessment',
        `**Status:** ${inv.mediaAuthenticityStatus}`,
        inv.mediaAuthenticitySummary,
        '',
        ...mediaFindingLines,
        '## Statements Checked',
        ...(publicDetail.claims.length
          ? publicDetail.claims.map(
              (c, idx) =>
                `- **Claim ${idx + 1} [${c.verdict}]:** ${c.claimText}\n  - Reasoning: ${c.reasoning}`,
            )
          : ['- No factual statements evaluated for this item.']),
        '',
        '## Evidence Sources',
        ...(publicDetail.evidence.length
          ? publicDetail.evidence.map(
              (e) =>
                `- **[${e.stance.toUpperCase()}] ${e.sourceName}** (${e.sourceUrl})${e.publishedDate ? ` · ${e.publishedDate}` : ''}\n  - ${e.snippet}`,
            )
          : ['- No external evidence links attached.']),
      ].filter((l) => l !== '');

      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="truthlens-report-${inv.id}.md"`,
      );
      res.send(lines.join('\n'));
      return;
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="truthlens-report-${publicDetail.investigation.id}.json"`,
    );
    res.send(JSON.stringify(publicDetail, null, 2));
  } catch (error) {
    console.error('GET /api/investigations/:id/export error:', error);
    res.status(500).json({ error: 'Failed to export report.' });
  }
});

// Evidence Explorer
app.get('/api/evidence', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateUser(
      req.user!.uid,
      req.user!.email ?? '',
      null,
      Boolean(req.user!.email_verified),
    );
    const stance = typeof req.query.stance === 'string' ? req.query.stance : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const items = await listUserEvidence(user.id, { stance, search });
    res.json({ evidence: items });
  } catch (error) {
    console.error('GET /api/evidence error:', error);
    res.status(500).json({ error: 'Failed to fetch evidence archive.' });
  }
});

const evidenceQuerySchema = z.object({
  query: z.string().min(6, 'Please enter at least 6 characters to search.').max(1000),
  inputLanguage: z.string().max(16).optional(),
  resultLanguage: z.string().max(16).optional(),
});

app.post('/api/evidence/search', requireAuth, scanLimiter, async (req: AuthRequest, res) => {
  const parsed = evidenceQuerySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid search query.' });
    return;
  }

  try {
    const cleanQuery = sanitizePlainText(parsed.data.query, 1000);
    const result = await searchEvidenceQuery(cleanQuery, {
      inputLanguage: parsed.data.inputLanguage,
      resultLanguage: parsed.data.resultLanguage,
    });
    res.json(result);
  } catch (error) {
    logEvent('error', 'evidence_search_failed', { error });
    if (error instanceof GeminiUpstreamError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: 'Live evidence search failed. Please retry shortly.' });
  }
});

// Multer & global error handling
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 400 : 400;
    res.status(status).json({ error: `File upload error: ${err.message}` });
    return;
  }
  if (err) {
    logEvent('error', 'unhandled_express_error', { error: err });
    res.status(500).json({ error: 'An unexpected server error occurred.' });
    return;
  }
  next();
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(port, '0.0.0.0', () => {
    logEvent('info', 'server_started', { port });
  });

  httpServer.requestTimeout = 60_000;
  httpServer.headersTimeout = 65_000;

  const gracefulShutdown = async (signal: string) => {
    logEvent('info', 'shutdown_initiated', { signal });
    httpServer.close(async () => {
      try {
        await closeDatabasePool();
      } catch (err) {
        logEvent('error', 'pool_close_error', { error: err });
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => {
    void gracefulShutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void gracefulShutdown('SIGINT');
  });
  process.on('unhandledRejection', (reason) => {
    logEvent('error', 'unhandled_promise_rejection', { error: reason });
  });
  process.on('uncaughtException', (err) => {
    logEvent('error', 'uncaught_exception', { error: err });
  });
}

startServer();


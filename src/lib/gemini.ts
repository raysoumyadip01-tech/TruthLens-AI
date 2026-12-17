import { GoogleGenAI, Type } from '@google/genai';
import {
  retrieveLiveEvidenceBundle,
  type RetrievedSourceCandidate,
} from './evidence-retriever.ts';
import {
  detectScriptAndLanguageHint,
  getLanguageInfo,
  type ScriptDetectionResult,
} from './languages.ts';
import {
  normalizeImageForInlineInspection,
  resizeImageForInlineInspection,
  transcodeAudioForInlineInspection,
} from './video-processor.ts';
import { fetchWithRetry } from './fetch-retry.ts';
import type {
  FactCheckVerdict,
  MultilingualMeta,
  NewsScreenshotExtraction,
  PipelineCheckStatus,
  PipelineTransparency,
  SourceCredibilityTier,
  UniversalAudioCategory,
  UniversalImageCategory,
  UniversalVideoCategory,
} from '../types/truthlens.ts';

export function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiUpstreamError('GEMINI_API_KEY is not configured on the server.', 503);
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'truthlens-ai',
      },
    },
  });
}

let cachedAudioAi: GoogleGenAI | null = null;
export function getAudioAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiUpstreamError('GEMINI_API_KEY is not configured on the server.', 503);
  }
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'truthlens-ai',
        },
      },
    });
  }
  return cachedAudioAi;
}

export interface ExtractedClaimResult {
  claimText: string;
  verdict: FactCheckVerdict;
  reasoning: string;
}

export interface GroundedEvidenceResult {
  sourceName: string;
  sourceUrl: string;
  publishedDate: string | null;
  snippet: string;
  stance: 'supporting' | 'contradicting' | 'inconclusive';
  credibilityTier?: SourceCredibilityTier;
  fullTextExtracted?: boolean;
  claimIndex: number | null;
  languageCode?: string;
  isTranslatedSummary?: boolean;
}

export interface ProofExplanationOutput {
  plainVerdict: string;
  whyTrue: string[];
  whyFalse: string[];
  whySuspicious: string[];
  nextStepAdvice: string;
  degradedWarning?: string;
  multilingual?: MultilingualMeta;
  transparency?: PipelineTransparency;
}

export interface EvidenceVerificationOutput {
  title: string;
  overallStatus: FactCheckVerdict;
  summary: string;
  explanation: ProofExplanationOutput;
  claims: ExtractedClaimResult[];
  evidence: GroundedEvidenceResult[];
  limitationsNote: string;
  nliModelStatusOverride?: string;
}

const PRIMARY_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_GEMINI_MODEL = 'gemini-4-hydrogen';

function getGeminiAttemptTimeoutMs(): number {
  const raw = Number(process.env.GEMINI_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw >= 4000 && raw <= 60_000) {
    return raw;
  }
  return 12_000;
}

export class GeminiUpstreamError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

function getHttpStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object' && 'status' in err) {
    const val = Number((err as { status?: unknown }).status);
    if (Number.isFinite(val)) return val;
  }
  return undefined;
}

function isPermanentError(err: unknown): boolean {
  const status = getHttpStatus(err);
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return true;
  }
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    raw.includes('api_key_invalid') ||
    raw.includes('permission_denied') ||
    raw.includes('billing') ||
    raw.includes('invalid_argument') ||
    raw.includes('not_found')
  );
}

function isTransientError(err: unknown): boolean {
  if (isPermanentError(err)) return false;
  const status = getHttpStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    raw.includes('"code":503') ||
    raw.includes('unavailable') ||
    raw.includes('high demand') ||
    raw.includes('"code":500') ||
    raw.includes('"status":"internal"') ||
    raw.includes('"code":429') ||
    raw.includes('resource_exhausted') ||
    raw.includes('econnreset') ||
    raw.includes('etimedout') ||
    raw.includes('timeout') ||
    raw.includes('fetch failed') ||
    raw.includes('network')
  );
}

function extractRetryAfterMs(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const obj = err as Record<string, unknown>;
  const headers = obj.headers as Record<string, unknown> | Headers | undefined;
  let headerVal: string | null = null;
  if (headers) {
    if (typeof (headers as Headers).get === 'function') {
      headerVal = (headers as Headers).get('retry-after');
    } else if (typeof (headers as Record<string, unknown>)['retry-after'] === 'string') {
      headerVal = (headers as Record<string, unknown>)['retry-after'] as string;
    } else if (typeof (headers as Record<string, unknown>)['Retry-After'] === 'string') {
      headerVal = (headers as Record<string, unknown>)['Retry-After'] as string;
    }
  }
  if (!headerVal && typeof obj.retryAfter === 'string') {
    headerVal = obj.retryAfter;
  }
  if (!headerVal) return null;
  const sec = Number(headerVal);
  if (Number.isFinite(sec) && sec > 0) {
    return Math.min(8000, Math.max(500, sec * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) return Math.min(8000, Math.max(500, diff));
  }
  return null;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withAttemptTimeout<T>(fn: () => Promise<T>, timeoutMs = getGeminiAttemptTimeoutMs()): Promise<T> {
  return Promise.race([
    fn(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Gemini request timeout after ${timeoutMs}ms`)), timeoutMs),
    ),
  ]);
}

const quotaCooldownUntil = new Map<string, number>();

export function clearGeminiQuotaCooldownForTests(): void {
  quotaCooldownUntil.clear();
}

export function isGeminiInCooldown(): boolean {
  const now = Date.now();
  const primaryBlockedUntil = quotaCooldownUntil.get(PRIMARY_GEMINI_MODEL) ?? 0;
  const fallbackBlockedUntil = quotaCooldownUntil.get(FALLBACK_GEMINI_MODEL) ?? 0;
  return now < primaryBlockedUntil && now < fallbackBlockedUntil;
}

function isDailyQuotaError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    raw.includes('generaterequestsperday') ||
    raw.includes('perday') ||
    raw.includes('quota exceeded for metric') ||
    raw.includes('freetier')
  );
}

function parseDailyQuotaCooldownMs(err: unknown): number {
  const raw = err instanceof Error ? err.message : String(err);
  const match = raw.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i) || raw.match(/Please retry in (\d+(?:\.\d+)?)s/i);
  if (match?.[1]) {
    const secs = Number(match[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(15 * 60_000, Math.max(60_000, Math.ceil(secs * 1000)));
    }
  }
  return 5 * 60_000;
}

export async function generateWithModelFallback<T>(
  fn: (model: string) => Promise<T>,
  primaryRetries = 1,
): Promise<T> {
  let lastError: unknown;
  const now = Date.now();
  const primaryBlockedUntil = quotaCooldownUntil.get(PRIMARY_GEMINI_MODEL) ?? 0;
  const fallbackBlockedUntil = quotaCooldownUntil.get(FALLBACK_GEMINI_MODEL) ?? 0;

  if (now < primaryBlockedUntil && now < fallbackBlockedUntil) {
    throw new GeminiUpstreamError(
      "We couldn't complete this analysis right now because verification capacity is temporarily busy. Please try again later.",
      429,
    );
  }

  if (now >= primaryBlockedUntil) {
    for (let attempt = 0; attempt <= primaryRetries; attempt++) {
      try {
        return await withAttemptTimeout(() => fn(PRIMARY_GEMINI_MODEL));
      } catch (err) {
        lastError = err;
        if (isDailyQuotaError(err)) {
          quotaCooldownUntil.set(PRIMARY_GEMINI_MODEL, Date.now() + parseDailyQuotaCooldownMs(err));
          break;
        }
        if (getHttpStatus(err) === 429 || (err instanceof Error && err.message.includes('RESOURCE_EXHAUSTED'))) {
          quotaCooldownUntil.set(PRIMARY_GEMINI_MODEL, Date.now() + 45_000);
          break;
        }
        if (attempt < primaryRetries && isTransientError(err)) {
          const retryAfterMs = extractRetryAfterMs(err);
          const baseDelay = retryAfterMs ?? 600 * Math.pow(2, attempt);
          const jitter = Math.floor(Math.random() * 200);
          await sleep(baseDelay + jitter);
          continue;
        }
        break;
      }
    }
  } else {
    lastError = new GeminiUpstreamError(
      'Primary model is in quota cooldown.',
      429,
    );
  }

  if (isTransientError(lastError) && Date.now() >= fallbackBlockedUntil) {
    console.warn(
      `[TruthLens Gemini Fallback] ${PRIMARY_GEMINI_MODEL} hit transient error; falling back to ${FALLBACK_GEMINI_MODEL}:`,
      lastError instanceof Error ? lastError.message : lastError,
    );
    try {
      return await withAttemptTimeout(() => fn(FALLBACK_GEMINI_MODEL));
    } catch (fallbackErr) {
      lastError = fallbackErr;
      if (isDailyQuotaError(fallbackErr)) {
        quotaCooldownUntil.set(FALLBACK_GEMINI_MODEL, Date.now() + parseDailyQuotaCooldownMs(fallbackErr));
      } else if (getHttpStatus(fallbackErr) === 429 || (fallbackErr instanceof Error && fallbackErr.message.includes('RESOURCE_EXHAUSTED'))) {
        quotaCooldownUntil.set(FALLBACK_GEMINI_MODEL, Date.now() + 45_000);
      }
    }
  }

  throw lastError;
}

function parseJsonSafely<T>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '{}')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned || '{}') as T;
}

function mapGeminiError(err: unknown): GeminiUpstreamError {
  console.error('[TruthLens Gemini Raw Error]', err);
  const status = getHttpStatus(err);
  const raw = err instanceof Error ? err.message : String(err);
  if (
    status === 400 ||
    raw.includes('INVALID_ARGUMENT') ||
    raw.includes('Unable to process input image')
  ) {
    return new GeminiUpstreamError(
      "We couldn't inspect this file format visually right now. Please try another copy or check later.",
      400,
    );
  }
  if (
    status === 429 ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('"code":429')
  ) {
    return new GeminiUpstreamError(
      "We couldn't complete this analysis right now because verification capacity is temporarily busy. Please try again later.",
      503,
    );
  }
  if (
    status === 503 ||
    raw.includes('"code":503') ||
    raw.includes('UNAVAILABLE') ||
    raw.toLowerCase().includes('high demand') ||
    raw.toLowerCase().includes('gemini request timeout')
  ) {
    return new GeminiUpstreamError(
      "We couldn't complete this analysis right now. Please try again in a few moments.",
      503,
    );
  }
  if (
    status === 403 ||
    status === 401 ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('API_KEY_INVALID')
  ) {
    return new GeminiUpstreamError(
      "We couldn't complete this analysis right now. Please try again later.",
      502,
    );
  }
  return new GeminiUpstreamError("We couldn't complete this analysis right now. Please try again later.", 502);
}

function getHostnameLabel(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, '');
  } catch {
    return 'Web Source';
  }
}

function buildFallbackQueries(
  text: string,
  scriptHint: ScriptDetectionResult,
): {
  title: string;
  detectedCode: string;
  detectedName: string;
  isMixedLanguage: boolean;
  supportLevel: 'supported' | 'partial' | 'limited';
  supportNotice: string;
  nativeQueries: string[];
  englishFallbackQueries: string[];
  englishTranslationFallback: string | null;
  rawClaims: string[];
} {
  const clean = text.replace(/\s+/g, ' ').trim();
  const sentences = clean
    .split(/(?<=[.!?à¥¤])\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8)
    .slice(0, 4);

  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'has', 'have',
    'had', 'will', 'would', 'about', 'into', 'over', 'after', 'before', 'been', 'being',
    'breaking', 'just', 'now', 'says', 'said', 'report', 'reports', 'people', 'many',
  ]);
  const rawTokens = clean
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stopWords.has(w.toLowerCase()));

  // Prioritize capitalized entities, acronyms, and numeric figures/years for sharper fallback queries
  const prioritized = Array.from(
    new Set([
      ...rawTokens.filter((w) => /^[A-Z0-9]/.test(w)),
      ...rawTokens,
    ]),
  ).slice(0, 8);
  const keywords = prioritized.join(' ');

  return {
    title: clean.slice(0, 80) || 'Claim Investigation Report',
    detectedCode: scriptHint.detectedCode,
    detectedName: scriptHint.detectedName,
    isMixedLanguage: scriptHint.isMixedLanguage,
    supportLevel: scriptHint.supportLevel,
    supportNotice: scriptHint.hintMessage,
    nativeQueries: [keywords || clean.slice(0, 120)],
    englishFallbackQueries: scriptHint.detectedCode === 'en' ? [] : [keywords || clean.slice(0, 120)],
    englishTranslationFallback: null,
    rawClaims: sentences.length > 0 ? sentences : [clean.slice(0, 300)],
  };
}

async function tryGoogleSearchGrounding(
  ai: GoogleGenAI,
  text: string,
  sourceUrl?: string,
): Promise<{
  summaryText: string;
  sources: RetrievedSourceCandidate[];
  check: PipelineCheckStatus;
}> {
  if (process.env.ENABLE_GOOGLE_SEARCH_GROUNDING !== 'true') {
    return {
      summaryText: '',
      sources: [],
      check: {
        id: 'gemini_google_search',
        label: 'Gemini Google Search Grounding',
        status: 'not_configured',
        detail:
          'ENABLE_GOOGLE_SEARCH_GROUNDING is disabled (free-tier Gemini keys typically enforce 0-quota on google_search). Live search uses configured web/news/fact-check APIs.',
        envVarHint: 'ENABLE_GOOGLE_SEARCH_GROUNDING',
      },
    };
  }

  try {
    const prompt = [
      'Retrieve current factual reporting, official primary records, and citations for the claims below.',
      sourceUrl ? `Reference URL: ${sourceUrl}` : '',
      `Input:\n"""\n${text.slice(0, 3000)}\n"""`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Google Search grounding timeout')), 6500),
      ),
    ]);

    const sources: RetrievedSourceCandidate[] = [];
    const seen = new Set<string>();
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
                seen.add(ann.url);
                const host = getHostnameLabel(ann.url);
                sources.push({
                  sourceName: ann.title?.trim() || host,
                  publisherName: host,
                  sourceUrl: ann.url,
                  publishedDate: null,
                  excerpt: 'Retrieved via Gemini Google Search grounding.',
                  fullText: null,
                  fullTextExtracted: false,
                  provider: 'google-search',
                  credibilityTier: 'general_web',
                  languageCode: 'en',
                  languageName: 'Web',
                });
              }
            }
          }
        }
      }
    }

    return {
      summaryText: interaction.output_text ?? '',
      sources,
      check: {
        id: 'gemini_google_search',
        label: 'Gemini Google Search Grounding',
        status: 'succeeded',
        detail: `Retrieved ${sources.length} Google Search citation(s).`,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const quotaHit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
    return {
      summaryText: '',
      sources: [],
      check: {
        id: 'gemini_google_search',
        label: 'Gemini Google Search Grounding',
        status: 'unavailable',
        detail: quotaHit
          ? 'Google Search Grounding returned 429 RESOURCE_EXHAUSTED on the active Gemini key; falling back to open live news/fact-check/search indexes.'
          : `Google Search Grounding unavailable (${msg.slice(0, 120)}).`,
      },
    };
  }
}

export function isUserVerificationQuestion(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 3) return false;
  const lower = trimmed.toLowerCase();

  const inquiryRegex =
    /\b(ai[- ]generated|deepfake|deep fake|synthetic|cgi|computer generated|fake or real|real or fake|is this real|is this fake|is this true|is this staged|is this ai|cut from a film|from a movie|from a film|from which movie|what movie|which movie|what film|which film|movie scene|film scene|clip from|actor in this|is this clip|is this video|check if this video|verify this video|who is in this video|is this from bollywood|is this from hollywood|is this a movie)\b/i;

  if (inquiryRegex.test(lower)) {
    return true;
  }

  const startsWithWhoAcronym = /^WHO\b/.test(trimmed);
  const isQuestionPrefix =
    !startsWithWhoAcronym &&
    /^(is|are|was|were|did|do|does|can|could|would|will|has|have|what|which|who|where|why|how|tell me if|check if|verify if)\b/i.test(
      lower,
    );
  const hasQuestionMark = lower.includes('?');
  const hasMediaWord = /\b(video|movie|film|actor|ai|real|fake|staged|clip|scene)\b/i.test(lower);

  if ((isQuestionPrefix || hasQuestionMark) && hasMediaWord) {
    return true;
  }

  if (
    hasQuestionMark &&
    trimmed.length < 140 &&
    !/\b(confirmed|announced|reported|released|stated|killed|arrested|signed|died|hospitalized|passed away|inaugurated|discovered)\b/i.test(
      lower,
    )
  ) {
    return true;
  }

  return false;
}

function normalizeClaimVerdict(raw?: string): FactCheckVerdict {
  const v = (raw || '').toLowerCase();
  if (v.includes('contradict') || v.includes('false') || v.includes('refuted')) return 'Contradicted';
  if (v.includes('misleading') || v.includes('missing context')) return 'Misleading or missing context';
  if (v.includes('partial')) return 'Partially supported';
  if (v.includes('support') && !v.includes('un')) return 'Supported';
  if (v.includes('unable')) return 'Unable to verify';
  return 'Insufficient evidence';
}

export function normalizeOverallVerdict(
  rawStatus: string | undefined,
  claims: ExtractedClaimResult[],
  hasSources: boolean,
  allSearchFailed: boolean,
  evidenceItems: Array<{ stance: 'supporting' | 'contradicting' | 'inconclusive' }> = [],
): FactCheckVerdict {
  if (allSearchFailed && !hasSources) {
    return 'Unable to verify';
  }
  if (!hasSources) {
    return 'Insufficient evidence';
  }

  const hasSupportingEv = evidenceItems.some((e) => e.stance === 'supporting');
  const hasContradictingEv = evidenceItems.some((e) => e.stance === 'contradicting');

  // If evidence items are present but ALL are inconclusive, never allow an extreme verdict
  if (evidenceItems.length > 0 && !hasSupportingEv && !hasContradictingEv) {
    const sCheck = (rawStatus || '').toLowerCase();
    if (sCheck.includes('misleading') || sCheck.includes('missing context')) {
      return 'Misleading or missing context';
    }
    if (sCheck.includes('unable')) return 'Unable to verify';
    return 'Insufficient evidence';
  }

  // If retrieved evidence contains both supporting and contradicting signals, do not collapse into a single extreme verdict
  if (hasSupportingEv && hasContradictingEv) {
    const sCheck = (rawStatus || '').toLowerCase();
    if (sCheck.includes('misleading') || sCheck.includes('missing context')) {
      return 'Misleading or missing context';
    }
    return 'Partially supported';
  }

  const s = (rawStatus || '').toLowerCase();
  if (s.includes('misleading') || s.includes('missing context')) return 'Misleading or missing context';
  if (s.includes('partial')) return 'Partially supported';
  if (s.includes('unable')) return 'Unable to verify';
  if (s.includes('insufficient')) return 'Insufficient evidence';
  if (s === 'supported' || (s.includes('support') && !s.includes('un') && !s.includes('partial'))) {
    return hasSupportingEv || evidenceItems.length === 0 ? 'Supported' : 'Insufficient evidence';
  }
  if (s === 'contradicted' || s.includes('contradict')) {
    return hasContradictingEv || evidenceItems.length === 0 ? 'Contradicted' : 'Insufficient evidence';
  }

  const hasSup = claims.some((c) => c.verdict === 'Supported');
  const hasCon = claims.some((c) => c.verdict === 'Contradicted');
  const hasMis = claims.some((c) => c.verdict === 'Misleading or missing context');
  const hasPart = claims.some((c) => c.verdict === 'Partially supported');

  if (hasMis) return 'Misleading or missing context';
  if ((hasSup && hasCon) || hasPart) return 'Partially supported';
  if (hasCon && (hasContradictingEv || evidenceItems.length === 0)) return 'Contradicted';
  if (claims.length > 0 && claims.every((c) => c.verdict === 'Supported') && (hasSupportingEv || evidenceItems.length === 0)) {
    return 'Supported';
  }
  return 'Insufficient evidence';
}

export async function runSearchGroundedVerification(params: {
  text: string;
  sourceUrl?: string;
  inputLanguage?: string;
  resultLanguage?: string;
  isMediaAccompanying?: boolean;
  modality?: 'image' | 'video' | 'audio';
}): Promise<EvidenceVerificationOutput> {
  const preservedOriginalText = params.text;

  // Immediately handle user verification questions (e.g. "Is this AI-generated?", "Is this from a movie?")
  if (isUserVerificationQuestion(preservedOriginalText)) {
    const isMovieInquiry = /\b(movie|film|cinema|actor|scene|clip from)\b/i.test(preservedOriginalText);
    return {
      title: isMovieInquiry ? 'Film / Scene Identification Inquiry' : 'User Verification Inquiry',
      overallStatus: 'Not Evaluated',
      summary: isMovieInquiry
        ? 'The submitted caption asks whether the video is from a movie or commercial production. This is an identification inquiry, not a factual news assertion.'
        : 'The submitted caption is a user verification question rather than an affirmative factual claim. Factual claim verification requires a specific news assertion or headline to verify.',
      limitationsNote:
        'User verification questions (e.g., "Is this AI-generated?", "Is this from a movie?") are not factual claims and are evaluated separately from news verification.',
      claims: [],
      evidence: [],
      explanation: {
        plainVerdict: isMovieInquiry ? 'Scene / Film Inquiry' : 'Question Asked Â· No Factual Claim Asserted',
        whyTrue: [],
        whyFalse: [],
        whySuspicious: [],
        nextStepAdvice: isMovieInquiry
          ? 'Review the Film & Source Identification section and extracted key frames below.'
          : 'To fact-check a specific news story or event, enter the specific headline or claim asserted.',
        transparency: {
          searchMode: 'not_applicable',
          evidenceProvidersUsed: [],
          fullArticlesExtractedCount: 0,
          checks: [
            {
              id: 'claim_gate',
              label: 'Factual Claim Filter',
              status: 'skipped',
              detail: 'Input was an open question rather than a factual statement; no web claim search executed.',
            },
          ],
        },
      },
    };
  }

  const ai = getAiClient();
  const scriptHint = detectScriptAndLanguageHint(preservedOriginalText);
  const manualInputMode =
    Boolean(params.inputLanguage) &&
    params.inputLanguage !== 'auto' &&
    params.inputLanguage !== 'mixed';

  // Step 1: Detect input language, extract individual factual claims, and prepare independent search queries
  let extracted = buildFallbackQueries(preservedOriginalText, scriptHint);
  let claimExtractionSucceeded = true;
  try {
    const extractionRaw = await generateWithModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents: [
          'Analyze the input text for language identification and individual factual claim extraction.',
          'Requirements:',
          '1. Identify the primary ISO 639-1 language code (e.g. "en", "bn", "hi", "es", "fr", "de", "ar", "pt", "ta", "te", "mr", "ur", "ja", "ko", "zh", or "mixed"/"und").',
          '2. Set isMixedLanguage=true if the text blends two or more languages (e.g. Hinglish, Banglish).',
          '3. Extract 1 to 4 discrete, verifiable factual claims in the ORIGINAL LANGUAGE, preserving exact names, organizations, numbers, quantities, and dates. Separate verifiable facts from pure opinions or speculation.',
          '4. Produce 2 short entity-focused keyword search queries in the ORIGINAL LANGUAGE (nativeQueries).',
          '5. If not purely standard English, also produce 2 short English keyword search queries (englishFallbackQueries) and literal English translation (englishTranslationFallback).',
          '6. Set supportLevel to "supported", "partial", or "limited".',
          params.inputLanguage && params.inputLanguage !== 'auto'
            ? `User-specified input language hint: ${params.inputLanguage}`
            : `Automated script hint: ${scriptHint.detectedName} (${scriptHint.detectedCode})`,
          params.sourceUrl ? `Reference URL: ${params.sourceUrl}` : '',
          `Original input text:\n"""\n${preservedOriginalText.slice(0, 5000)}\n"""`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              detectedLanguageCode: { type: Type.STRING },
              detectedLanguageName: { type: Type.STRING },
              isMixedLanguage: { type: Type.BOOLEAN },
              supportLevel: {
                type: Type.STRING,
                enum: ['supported', 'partial', 'limited'],
              },
              supportNotice: { type: Type.STRING },
              nativeQueries: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              englishFallbackQueries: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              englishTranslationFallback: { type: Type.STRING },
              rawClaims: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'title',
              'detectedLanguageCode',
              'detectedLanguageName',
              'isMixedLanguage',
              'supportLevel',
              'nativeQueries',
              'englishFallbackQueries',
              'rawClaims',
            ],
          },
        },
      }),
    );

    const parsedExtraction = parseJsonSafely<{
      title?: string;
      detectedLanguageCode?: string;
      detectedLanguageName?: string;
      isMixedLanguage?: boolean;
      supportLevel?: 'supported' | 'partial' | 'limited';
      supportNotice?: string;
      nativeQueries?: string[];
      englishFallbackQueries?: string[];
      englishTranslationFallback?: string;
      rawClaims?: string[];
    }>(extractionRaw.text);

    const detCode = (parsedExtraction.detectedLanguageCode || scriptHint.detectedCode).toLowerCase();
    const detInfo = getLanguageInfo(detCode);

    extracted = {
      title: parsedExtraction.title?.trim() || extracted.title,
      detectedCode: manualInputMode ? params.inputLanguage! : detCode,
      detectedName: manualInputMode
        ? getLanguageInfo(params.inputLanguage!).name
        : parsedExtraction.detectedLanguageName?.trim() || detInfo.name,
      isMixedLanguage: Boolean(parsedExtraction.isMixedLanguage || scriptHint.isMixedLanguage),
      supportLevel:
        parsedExtraction.supportLevel ||
        (scriptHint.supportLevel === 'limited' ? 'limited' : 'supported'),
      supportNotice: parsedExtraction.supportNotice?.trim() || scriptHint.hintMessage,
      nativeQueries:
        parsedExtraction.nativeQueries && parsedExtraction.nativeQueries.length > 0
          ? parsedExtraction.nativeQueries
          : extracted.nativeQueries,
      englishFallbackQueries:
        parsedExtraction.englishFallbackQueries && parsedExtraction.englishFallbackQueries.length > 0
          ? parsedExtraction.englishFallbackQueries
          : extracted.englishFallbackQueries,
      englishTranslationFallback:
        detCode !== 'en' && parsedExtraction.englishTranslationFallback?.trim()
          ? parsedExtraction.englishTranslationFallback.trim()
          : null,
      rawClaims:
        parsedExtraction.rawClaims && parsedExtraction.rawClaims.length > 0
          ? parsedExtraction.rawClaims
          : extracted.rawClaims,
    };
  } catch (err) {
    claimExtractionSucceeded = false;
    console.warn('[TruthLens Multilingual Extraction Fallback]', err instanceof Error ? err.message : err);
  }

  const requestedResult = params.resultLanguage?.trim() || 'match';
  const resultLanguageCode =
    requestedResult === 'match'
      ? extracted.detectedCode === 'mixed' || extracted.detectedCode === 'und'
        ? 'en'
        : extracted.detectedCode
      : requestedResult;
  const resultLangInfo = getLanguageInfo(resultLanguageCode);
  const resultLanguageDisplay =
    resultLangInfo.nativeName !== resultLangInfo.name
      ? `${resultLangInfo.name} (${resultLangInfo.nativeName})`
      : resultLangInfo.name;

  // Step 2: Independent per-claim live search across all configured + open live indexes
  const [googleGrounded, evidenceBundle] = await Promise.all([
    tryGoogleSearchGrounding(ai, preservedOriginalText, params.sourceUrl),
    retrieveLiveEvidenceBundle({
      nativeQueries: extracted.nativeQueries,
      nativeLangCode: extracted.detectedCode,
      englishQueries:
        extracted.detectedCode === 'en'
          ? extracted.nativeQueries
          : extracted.englishFallbackQueries,
      claimQueries: extracted.rawClaims,
      sourceUrl: params.sourceUrl,
    }),
  ]);

  const combinedSources: RetrievedSourceCandidate[] = [];
  const seenUrls = new Set<string>();
  for (const s of [...googleGrounded.sources, ...evidenceBundle.sources]) {
    if (!seenUrls.has(s.sourceUrl)) {
      seenUrls.add(s.sourceUrl);
      combinedSources.push(s);
    }
  }

  const allChecks: PipelineCheckStatus[] = [
    {
      id: 'claim_extraction',
      label: 'Factual Claim Extraction',
      status: claimExtractionSucceeded ? 'succeeded' : 'unavailable',
      detail: claimExtractionSucceeded
        ? `Extracted ${extracted.rawClaims.length} factual claim(s) for independent search.`
        : 'Used deterministic sentence fallback for claim splitting.',
    },
    googleGrounded.check,
    ...evidenceBundle.checks,
  ];

  const hasWebOrNewsSearch =
    googleGrounded.check.status === 'succeeded' ||
    allChecks.some(
      (c) =>
        ['tavily_search', 'brave_search', 'google_fact_check', 'google_news_rss', 'source_url_extract'].includes(c.id) &&
        c.status === 'succeeded',
    );
  const hasPaidDeepWebSearch =
    googleGrounded.check.status === 'succeeded' ||
    allChecks.some(
      (c) => ['tavily_search', 'brave_search', 'google_fact_check'].includes(c.id) && c.status === 'succeeded',
    );
  const allSearchFailed =
    !hasWebOrNewsSearch &&
    allChecks.every((c) => !['wikipedia_extracts', 'crossref_index'].includes(c.id) || c.status !== 'succeeded');

  const searchMode: PipelineTransparency['searchMode'] = allSearchFailed
    ? 'model_only_fallback'
    : hasPaidDeepWebSearch || evidenceBundle.fullArticlesExtractedCount > 0
      ? 'live_web_evidence'
      : 'limited_open_indexes';

  const hasNativeLanguageSources = combinedSources.some(
    (s) => s.languageCode === extracted.detectedCode && extracted.detectedCode !== 'en',
  );
  const usedTranslationFallback =
    extracted.detectedCode !== 'en' &&
    (Boolean(extracted.englishTranslationFallback) ||
      combinedSources.some((s) => s.languageCode === 'en'));

  const sourcesPayloadForNli = combinedSources.slice(0, 10).map((s) => ({
    sourceName: s.sourceName,
    publisherName: s.publisherName || s.sourceName,
    sourceUrl: s.sourceUrl,
    publishedDate: s.publishedDate,
    credibilityTier: s.credibilityTier,
    provider: s.provider,
    excerpt: s.excerpt,
    articleContent: s.fullText ? s.fullText.slice(0, 1800) : s.excerpt,
    fullTextExtracted: s.fullTextExtracted,
    languageCode: s.languageCode,
  }));

  const transparencyBase: PipelineTransparency = {
    searchMode,
    evidenceProvidersUsed: Array.from(new Set(combinedSources.map((s) => s.provider))),
    fullArticlesExtractedCount: evidenceBundle.fullArticlesExtractedCount,
    checks: allChecks,
  };

  // Step 3: Run structured NLI comparison strictly grounded in retrieved evidence & dates
  let nliResp;
  try {
    nliResp = await generateWithModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents: [
          'Perform evidence-based Natural Language Inference (NLI) comparing the ORIGINAL SUBMITTED TEXT and each individual extracted claim against the retrieved live sources below.',
          `CRITICAL LANGUAGE RULE: Write localizedTitle, plainVerdict, summary, whyTrue, whyFalse, whySuspicious, nextStepAdvice, claims[].reasoning, evidence[].snippet, and supportNotice strictly in ${resultLanguageDisplay} (ISO code: ${resultLanguageCode}).`,
          'STRICT REAL-WORLD VERIFICATION RULES:',
          '1. Set overallStatus to strictly one of: "Supported", "Contradicted", "Partially supported", "Misleading or missing context", "Insufficient evidence", or "Unable to verify".',
          '2. For each claim, assign verdict strictly from: "Supported", "Contradicted", "Partially supported", "Misleading or missing context", "Insufficient evidence", or "Unable to verify".',
          '3. Evaluate dates and context carefully: if true info is presented as recent when it is old, or lacks critical context, classify as "Misleading or missing context". Distinguish facts from opinions or speculation.',
          '4. Prefer higher credibilityTier sources ("official_primary" > "peer_reviewed" > "fact_checker" > "major_news" > "encyclopedic_reference" > "general_web"). Never trust a low-tier result blindly.',
          '5. If sources disagree, keep BOTH supporting and contradicting citations in evidence[] and explain the disagreement clearly.',
          '6. CRITICAL ANTI-HALLUCINATION RULE: If Retrieved Sources is empty OR contains no genuinely relevant source directly addressing a claim, you MUST mark that claim "Insufficient evidence" (or "Unable to verify") â€” NEVER mark it "Supported" or "Contradicted" without cited external proof in evidence[].',
          '7. In evidence[], ONLY copy sourceUrl verbatim from Retrieved Sources; preserve publishedDate exactly or null if absent; never invent URLs, publishers, quotes, or dates.',
          '',
          `Original Submitted Text (${extracted.detectedName}):\n${preservedOriginalText.slice(0, 2500)}`,
          extracted.englishTranslationFallback
            ? `\nLiteral English Reference (fallback bridge only):\n${extracted.englishTranslationFallback}`
            : '',
          '',
          `Extracted Claims (${extracted.rawClaims.length}):\n${JSON.stringify(extracted.rawClaims)}`,
          '',
          googleGrounded.summaryText
            ? `Google Search Context:\n${googleGrounded.summaryText.slice(0, 2200)}\n`
            : '',
          `Retrieved Live Sources (${sourcesPayloadForNli.length}):\n${JSON.stringify(sourcesPayloadForNli)}`,
        ]
          .filter(Boolean)
          .join('\n'),
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              localizedTitle: { type: Type.STRING },
              overallStatus: {
                type: Type.STRING,
                enum: [
                  'Supported',
                  'Contradicted',
                  'Partially supported',
                  'Misleading or missing context',
                  'Insufficient evidence',
                  'Unable to verify',
                ],
              },
              plainVerdict: { type: Type.STRING },
              summary: { type: Type.STRING },
              supportNotice: { type: Type.STRING },
              whyTrue: { type: Type.ARRAY, items: { type: Type.STRING } },
              whyFalse: { type: Type.ARRAY, items: { type: Type.STRING } },
              whySuspicious: { type: Type.ARRAY, items: { type: Type.STRING } },
              nextStepAdvice: { type: Type.STRING },
              claims: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    claimText: { type: Type.STRING },
                    verdict: {
                      type: Type.STRING,
                      enum: [
                        'Supported',
                        'Contradicted',
                        'Partially supported',
                        'Misleading or missing context',
                        'Insufficient evidence',
                        'Unable to verify',
                      ],
                    },
                    reasoning: { type: Type.STRING },
                  },
                  required: ['claimText', 'verdict', 'reasoning'],
                },
              },
              evidence: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sourceName: { type: Type.STRING },
                    sourceUrl: { type: Type.STRING },
                    publishedDate: { type: Type.STRING },
                    snippet: { type: Type.STRING },
                    stance: {
                      type: Type.STRING,
                      enum: ['supporting', 'contradicting', 'inconclusive'],
                    },
                    isTranslatedSummary: { type: Type.BOOLEAN },
                    claimIndex: { type: Type.INTEGER },
                  },
                  required: ['sourceName', 'sourceUrl', 'snippet', 'stance'],
                },
              },
            },
            required: [
              'overallStatus',
              'plainVerdict',
              'summary',
              'whyTrue',
              'whyFalse',
              'whySuspicious',
              'nextStepAdvice',
              'claims',
              'evidence',
            ],
          },
        },
      }),
    );
  } catch (err) {
    if (!isPermanentError(err)) {
      const mapped = mapGeminiError(err);
      const degradedWarning = `${mapped.message} Live external sources were still retrieved below; no automated NLI verdict was fabricated.`;
      const fallbackMultilingual: MultilingualMeta = {
        detectedLanguageCode: extracted.detectedCode,
        detectedLanguageName: extracted.detectedName,
        inputLanguageMode: manualInputMode ? 'manual' : 'auto',
        selectedInputLanguage: params.inputLanguage || 'auto',
        resultLanguageCode,
        resultLanguageName: resultLanguageDisplay,
        isMixedLanguage: extracted.isMixedLanguage,
        supportLevel: extracted.supportLevel,
        supportNotice: extracted.supportNotice,
        usedTranslationFallback,
        preservedOriginalText: preservedOriginalText.slice(0, 2000),
        englishTranslationFallback: extracted.englishTranslationFallback,
      };
      allChecks.push({
        id: 'gemini_nli',
        label: 'Evidence Comparison & NLI',
        status: 'failed',
        detail: mapped.message,
      });
      return {
        title: extracted.title.slice(0, 90) || 'Claim Investigation (Degraded Mode)',
        overallStatus: 'Unable to verify',
        summary:
          'Automated AI NLI reasoning encountered a temporary upstream delay, so live external sources are presented directly without an automated NLI conclusion.',
        explanation: {
          plainVerdict: 'Unable to Verify Â· Live Sources Retrieved, NLI Busy',
          whyTrue: [],
          whyFalse: [],
          whySuspicious: [
            'Automated NLI model could not complete claim comparison due to a temporary upstream service delay.',
            'Review the retrieved primary links below directly and click Retry to run NLI again.',
          ],
          nextStepAdvice:
            'Inspect the retrieved source links below directly or retry automated NLI analysis shortly.',
          degradedWarning,
          multilingual: fallbackMultilingual,
          transparency: {
            ...transparencyBase,
            checks: allChecks,
          },
        },
        claims: extracted.rawClaims.map((claimText) => ({
          claimText,
          verdict: 'Unable to verify',
          reasoning: 'NLI scoring was skipped because the AI inference call timed out or was busy.',
        })),
        evidence: combinedSources.slice(0, 6).map((s) => ({
          sourceName: s.sourceName,
          sourceUrl: s.sourceUrl,
          publishedDate: s.publishedDate,
          snippet: s.excerpt,
          stance: 'inconclusive',
          credibilityTier: s.credibilityTier,
          fullTextExtracted: s.fullTextExtracted,
          claimIndex: null,
          languageCode: s.languageCode,
          isTranslatedSummary: s.languageCode !== resultLanguageCode,
        })),
        limitationsNote: `Degraded retrieval mode: ${degradedWarning}`,
        nliModelStatusOverride: 'NLI Unavailable (Degraded Mode)',
      };
    }
    throw mapGeminiError(err);
  }

  let parsed: {
    localizedTitle?: string;
    overallStatus?: string;
    plainVerdict?: string;
    summary?: string;
    supportNotice?: string;
    whyTrue?: string[];
    whyFalse?: string[];
    whySuspicious?: string[];
    nextStepAdvice?: string;
    claims?: Array<{ claimText?: string; verdict?: string; reasoning?: string }>;
    evidence?: Array<{
      sourceName?: string;
      sourceUrl?: string;
      publishedDate?: string;
      snippet?: string;
      stance?: string;
      isTranslatedSummary?: boolean;
      claimIndex?: number;
    }>;
  };
  try {
    parsed = parseJsonSafely(nliResp.text);
  } catch (err) {
    throw mapGeminiError(err);
  }

  const allowedSourceMap = new Map(combinedSources.map((s) => [s.sourceUrl, s]));
  const validEvidence: GroundedEvidenceResult[] = [];
  const addedUrls = new Set<string>();
  const addedSourceNames = new Set<string>();

  let inconclusiveKept = 0;
  for (const ev of parsed.evidence ?? []) {
    const matched = ev.sourceUrl ? allowedSourceMap.get(ev.sourceUrl) : undefined;
    if (!matched) continue;
    const normName = (ev.sourceName?.trim() || matched.sourceName).toLowerCase();
    if (addedUrls.has(matched.sourceUrl) || addedSourceNames.has(normName)) continue;

    const stance =
      ev.stance === 'supporting' || ev.stance === 'contradicting' ? ev.stance : 'inconclusive';
    if (stance === 'inconclusive' && inconclusiveKept >= 2) continue;
    if (stance === 'inconclusive') inconclusiveKept += 1;

    addedUrls.add(matched.sourceUrl);
    addedSourceNames.add(normName);
    validEvidence.push({
      sourceName: ev.sourceName?.trim() || matched.sourceName,
      sourceUrl: matched.sourceUrl,
      publishedDate: matched.publishedDate ?? (ev.publishedDate?.trim() || null),
      snippet: ev.snippet?.trim() || matched.excerpt,
      stance,
      credibilityTier: matched.credibilityTier,
      fullTextExtracted: matched.fullTextExtracted,
      claimIndex: typeof ev.claimIndex === 'number' ? ev.claimIndex : null,
      languageCode: matched.languageCode,
      isTranslatedSummary:
        typeof ev.isTranslatedSummary === 'boolean'
          ? ev.isTranslatedSummary
          : matched.languageCode !== resultLanguageCode,
    });
  }

  // Strictly tie claim & overall verdicts to retrieved external sources so zero-evidence or inconclusive-only claims cannot be forced as Supported/Contradicted
  const hasRelevantExternalEvidence = validEvidence.length > 0;
  const hasDecisiveEvidence = validEvidence.some(
    (e) => e.stance === 'supporting' || e.stance === 'contradicting',
  );
  const validClaims: ExtractedClaimResult[] = (parsed.claims ?? []).slice(0, 6).map((c) => {
    let verdict = normalizeClaimVerdict(c.verdict);
    if ((!hasRelevantExternalEvidence || !hasDecisiveEvidence) && (verdict === 'Supported' || verdict === 'Contradicted')) {
      verdict = allSearchFailed ? 'Unable to verify' : 'Insufficient evidence';
    }
    return {
      claimText: c.claimText || 'Extracted statement',
      verdict,
      reasoning:
        !hasRelevantExternalEvidence && c.reasoning
          ? `${c.reasoning} (Note: No direct external web source was matched in retrieved indexes, so this remains unverified.)`
          : !hasDecisiveEvidence && c.reasoning
            ? `${c.reasoning} (Note: Retrieved sources were inconclusive and did not directly confirm or refute this claim.)`
            : c.reasoning || 'Insufficient retrieved evidence to establish verdict.',
    };
  });

  const normalizedOverall = normalizeOverallVerdict(
    parsed.overallStatus,
    validClaims,
    hasRelevantExternalEvidence,
    allSearchFailed,
    validEvidence,
  );

  allChecks.push({
    id: 'gemini_nli',
    label: 'Evidence Comparison & NLI',
    status: 'succeeded',
    detail: `Evaluated ${validClaims.length} extracted claim(s) against ${validEvidence.length} ranked live source(s).`,
  });

  const defaultPlainVerdict =
    normalizedOverall === 'Supported'
      ? 'Supported by Verified Live Sources'
      : normalizedOverall === 'Contradicted'
        ? 'Contradicted by Live Evidence'
        : normalizedOverall === 'Partially supported'
          ? 'Partially Supported Â· Mixed Findings'
          : normalizedOverall === 'Misleading or missing context'
            ? 'Misleading or Missing Context'
            : normalizedOverall === 'Unable to verify'
              ? 'Unable to Verify Â· Live Search Unavailable'
              : 'Insufficient Evidence Found';

  let finalSupportLevel = extracted.supportLevel;
  let finalSupportNotice = parsed.supportNotice?.trim() || extracted.supportNotice;

  if (extracted.detectedCode !== 'en' && !hasNativeLanguageSources && finalSupportLevel === 'supported') {
    finalSupportLevel = 'partial';
    if (!finalSupportNotice) {
      finalSupportNotice =
        'No direct matches appeared in local-language sources, so English cross-language indexes were checked as a fallback.';
    }
  }

  const multilingual: MultilingualMeta = {
    detectedLanguageCode: extracted.detectedCode,
    detectedLanguageName: extracted.detectedName,
    inputLanguageMode: manualInputMode ? 'manual' : 'auto',
    selectedInputLanguage: params.inputLanguage || 'auto',
    resultLanguageCode,
    resultLanguageName: resultLanguageDisplay,
    isMixedLanguage: extracted.isMixedLanguage,
    supportLevel: finalSupportLevel,
    supportNotice: finalSupportNotice,
    usedTranslationFallback,
    preservedOriginalText: preservedOriginalText.slice(0, 2000),
    englishTranslationFallback: extracted.englishTranslationFallback,
  };

  const finalSearchMode: PipelineTransparency['searchMode'] = allSearchFailed
    ? 'model_only_fallback'
    : !hasRelevantExternalEvidence && searchMode === 'limited_open_indexes'
      ? 'limited_open_indexes'
      : searchMode;

  const degradedWarning = allSearchFailed
    ? 'Live internet search providers were unreachable during this check; no external conclusion could be verified.'
    : undefined;

  return {
    title:
      parsed.localizedTitle?.trim().slice(0, 90) ||
      extracted.title?.trim().slice(0, 90) ||
      'Claim Investigation Report',
    overallStatus: normalizedOverall,
    summary:
      !hasRelevantExternalEvidence && (normalizedOverall === 'Insufficient evidence' || normalizedOverall === 'Unable to verify')
        ? `Retrieved open news/reference indexes returned no direct corroborating or contradicting articles for this claim. Verdict remains ${normalizedOverall}.`
        : parsed.summary?.trim() ||
          'Evidence retrieval and NLI comparison completed. Review linked sources directly before drawing conclusions.',
    explanation: {
      plainVerdict: !hasRelevantExternalEvidence ? defaultPlainVerdict : parsed.plainVerdict?.trim() || defaultPlainVerdict,
      whyTrue: hasRelevantExternalEvidence
        ? (parsed.whyTrue ?? []).filter((x) => x.trim().length > 0).slice(0, 5)
        : [],
      whyFalse: hasRelevantExternalEvidence
        ? (parsed.whyFalse ?? []).filter((x) => x.trim().length > 0).slice(0, 5)
        : [],
      whySuspicious: (parsed.whySuspicious ?? []).filter((x) => x.trim().length > 0).slice(0, 5),
      nextStepAdvice:
        parsed.nextStepAdvice?.trim() ||
        'Open the linked primary sources below to confirm dates, direct quotes, and original context before sharing.',
      ...(degradedWarning ? { degradedWarning } : {}),
      multilingual,
      transparency: {
        ...transparencyBase,
        searchMode: finalSearchMode,
        checks: allChecks,
      },
    },
    claims: validClaims,
    evidence: validEvidence,
    limitationsNote: `Original text analyzed in ${extracted.detectedName}; results generated in ${resultLanguageDisplay}. Verification checked available live news, reference, and fact-check sources.`,
  };
}

export async function searchEvidenceQuery(
  query: string,
  options?: { inputLanguage?: string; resultLanguage?: string },
): Promise<{
  summary: string;
  multilingual?: MultilingualMeta;
  items: Array<{
    sourceName: string;
    sourceUrl: string;
    publishedDate?: string | null;
    credibilityTier?: SourceCredibilityTier;
    snippet: string;
    stance: 'supporting' | 'contradicting' | 'inconclusive';
    languageCode?: string;
    isTranslatedSummary?: boolean;
  }>;
}> {
  const result = await runSearchGroundedVerification({
    text: query,
    inputLanguage: options?.inputLanguage,
    resultLanguage: options?.resultLanguage,
  });
  return {
    summary: result.summary,
    multilingual: result.explanation.multilingual,
    items: result.evidence.map((e) => ({
      sourceName: e.sourceName,
      sourceUrl: e.sourceUrl,
      publishedDate: e.publishedDate,
      credibilityTier: e.credibilityTier,
      snippet: e.snippet,
      stance: e.stance,
      languageCode: e.languageCode,
      isTranslatedSummary: e.isTranslatedSummary,
    })),
  };
}

export interface MediaInspectionOutput {
  inspectionStatus: 'ok' | 'unavailable';
  inspectionError?: string;
  manipulationFindings: string[];
  ocrText?: string;
  visualEntities?: string[];
  frameNotes?: string[];
  imageCategory?: UniversalImageCategory;
  videoCategory?: UniversalVideoCategory;
  audioCategory?: UniversalAudioCategory;
  hasFaces?: boolean;
  sampledFrameCoverageNote?: string;
  newsScreenshotExtraction?: NewsScreenshotExtraction;
  filmSourceIdentification?: {
    isMovieInquiry: boolean;
    identifiedTitle?: string | null;
    confidence?: string | null;
    notes: string;
  };
  audioTranscript?: {
    hasSpeech: boolean;
    fullText: string;
    segments: Array<{ timestamp: string; text: string }>;
  };
}

function isSilentPcmWav(buffer: Buffer): boolean {
  if (buffer.length < 44) return false;
  if (buffer.subarray(0, 4).toString('ascii') !== 'RIFF') return false;
  const audioFormat = buffer.readUInt16LE(20);
  const bitsPerSample = buffer.readUInt16LE(34);
  if (audioFormat !== 1) return false;

  const dataOffset = 44;
  const sampleCount = Math.min(8000, buffer.length - dataOffset);
  if (sampleCount <= 0) return true;

  if (bitsPerSample === 8) {
    let maxDev = 0;
    for (let i = 0; i < sampleCount; i++) {
      const dev = Math.abs(buffer[dataOffset + i] - 128);
      if (dev > maxDev) maxDev = dev;
    }
    return maxDev <= 2;
  }

  if (bitsPerSample === 16) {
    let maxAbs = 0;
    for (let i = dataOffset; i + 1 < Math.min(buffer.length, dataOffset + 16000); i += 2) {
      const s = Math.abs(buffer.readInt16LE(i));
      if (s > maxAbs) maxAbs = s;
    }
    return maxAbs <= 60;
  }

  return false;
}

export async function transcribeWithDeepgramFallback(
  buffer: Buffer,
  mimeType: string,
): Promise<{
  hasSpeech: boolean;
  fullText: string;
  segments: Array<{ timestamp: string; text: string }>;
} | null> {
  const deepgramKey = process.env.DEEPGRAM_API_KEY?.trim();
  if (!deepgramKey || !buffer || buffer.length < 32) {
    return null;
  }

  try {
    const resp = await fetchWithRetry(
      'https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&utterances=true&detect_language=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Token ${deepgramKey}`,
          'Content-Type': mimeType || 'audio/wav',
        },
        body: new Uint8Array(buffer),
      },
      { maxAttempts: 2, timeoutMs: 12_000 },
    );
    if (!resp.ok) {
      return null;
    }

    const data = (await resp.json()) as {
      results?: {
        channels?: Array<{
          alternatives?: Array<{
            transcript?: string;
            words?: Array<{ start?: number; punctuated_word?: string; word?: string }>;
          }>;
        }>;
        utterances?: Array<{ start?: number; transcript?: string }>;
      };
    };

    const fullText = (
      data.results?.channels?.[0]?.alternatives?.[0]?.transcript || ''
    ).trim();
    if (!fullText) {
      return { hasSpeech: false, fullText: '', segments: [] };
    }

    const formatSec = (sec: number) => {
      const total = Math.max(0, Math.floor(sec));
      return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    };

    const segments = (data.results?.utterances ?? [])
      .filter((u) => u.transcript && u.transcript.trim().length > 0)
      .slice(0, 12)
      .map((u) => ({
        timestamp: formatSec(Number(u.start ?? 0)),
        text: u.transcript!.trim(),
      }));

    if (segments.length === 0 && fullText) {
      segments.push({ timestamp: '00:00', text: fullText });
    }

    return {
      hasSpeech: true,
      fullText,
      segments,
    };
  } catch {
    return null;
  }
}

export async function runMediaInspection(params: {
  modality: 'image' | 'video' | 'audio';
  buffer: Buffer;
  mimeType: string;
  keyFrames?: Array<{ timestamp: string; dataUrl: string }>;
  captionContext?: string;
  resultLanguage?: string;
}): Promise<MediaInspectionOutput> {
  if (!process.env.GEMINI_API_KEY?.trim() || isGeminiInCooldown()) {
    if (params.modality === 'audio' && !isSilentPcmWav(params.buffer)) {
      const dg = await transcribeWithDeepgramFallback(params.buffer, params.mimeType);
      if (dg && dg.hasSpeech) {
        return {
          inspectionStatus: 'unavailable',
          inspectionError: "We couldn't complete automated audio screening right now. Please try again later.",
          audioCategory: 'speech',
          manipulationFindings: [
            'Spoken words were transcribed for review. Speech transcription does not indicate whether the voice is authentic or artificially generated.',
          ],
          audioTranscript: dg,
        };
      }
    }
    return {
      inspectionStatus: 'unavailable',
      inspectionError: "We couldn't complete this analysis right now. Please try again later.",
      manipulationFindings: [
        'Automated visual or audio inspection is temporarily unavailable right now; file integrity checks still completed.',
      ],
    };
  }

  const ai = getAiClient();
  const targetLang =
    params.resultLanguage && params.resultLanguage !== 'match'
      ? getLanguageInfo(params.resultLanguage).name
      : 'English';

  try {
    if (params.modality === 'image') {
      let inspectBuf = params.buffer;
      let inspectMime = params.mimeType;
      let scaledNote = '';

      // Normalize uploaded images safely to standard sRGB baseline JPEG <= 3.5 MB so unusual color profiles/subformats do not fail
      const normalized = await normalizeImageForInlineInspection(inspectBuf, 3_500_000);
      if (normalized) {
        inspectBuf = normalized.buffer;
        inspectMime = normalized.mimeType;
      } else if (inspectBuf.length > 7_500_000) {
        const resized = await resizeImageForInlineInspection(inspectBuf, 7_500_000);
        if (resized) {
          inspectBuf = resized.buffer;
          inspectMime = resized.mimeType;
          scaledNote = ' (Visual inspection used a compact copy; file integrity reflects your original upload.)';
        } else {
          return {
            inspectionStatus: 'unavailable',
            inspectionError: 'Image exceeds inline payload budget even after resizing.',
            manipulationFindings: [
              'Image exceeds visual inspection size limit; file integrity checks still completed.',
            ],
          };
        }
      }
      const resp = await generateWithModelFallback((model) =>
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: inspectMime,
                  data: inspectBuf.toString('base64'),
                },
              },
              {
                text: `Inspect this uploaded image carefully and classify what kind of visual content it is before describing details. Respond in ${targetLang} (except exact quoted OCR text, names, and URLs).
CRITICAL CLASSIFICATION & ANALYSIS RULES:
1. Do NOT assume every image is a camera photograph or AI-generated. Identify "contentCategory" accurately from:
   - "news_screenshot": screenshot or photo of a news website, newspaper article, TV news chyron/broadcast frame, or headline card.
   - "social_screenshot": screenshot of WhatsApp forward, Instagram/Facebook/X/Reddit/Telegram post, or messaging chat.
   - "meme_or_infographic": meme, political poster, infographic, quote card, or text overlay graphic.
   - "document_or_webpage": webpage screenshot, official notice, PDF page, certificate, or receipt.
   - "photograph": real-world or edited photograph of people, places, events, or objects (including filtered or cropped photos).
   - "artwork_or_synthetic": digital illustration, 3D render, cartoon, or obviously synthetic artwork.
   - "unknown": ambiguous or blank.
2. Set "hasFaces" = true ONLY if clearly recognizable human faces appear in the image; false otherwise.
3. "findings": 2 to 4 concise, factual visual observations grounded strictly in visible pixels. Distinguish harmless JPEG/social compression, cropping, or color filters from real splicing/tampering cues. Never claim proof of authenticity, never invent hidden metadata, never assign percentage probabilities.
4. "ocrText": Exact text visibly written inside the image (headlines, banners, posts, captions, watermarks). Empty string "" if no legible text appears.
5. "visualEntities": 0 to 5 concise identifiable objects, logos, landmarks, institutions, or publishers clearly visible.
6. "newsScreenshot": Fill structured extraction whenever the image is a news screenshot, social post screenshot, meme/infographic, or webpage/document with text:
   - "isNewsOrSocialScreenshot": true if it is a news screenshot, social post, newspaper photo/clipping, political poster, or meme making factual claims.
   - "headline": primary headline or post title ("" if none).
   - "articleText": visible body paragraph or post text ("" if none).
   - "publisherName": news outlet, newspaper, TV channel, or platform handle ("" if none).
   - "visibleLogoOrBranding": visible masthead, channel bug, or verified/social badge description ("" if none).
   - "publishedDateOrTime": visible date, timestamp, or dateline ("" if none).
   - "namesAndLocations": array of person/organization names and locations mentioned or depicted.
   - "visibleClaims": 0 to 4 specific factual statements asserted in the visible headline/text.
   - "captionsAndLabels": any photo captions, chyrons, or "BREAKING"/"EXCLUSIVE" tags.
   - "visibleUrls": any domain names or URLs printed in the screenshot.
   - "visualTamperingCues": specific visible anomalies ONLY if actually observed (e.g., mismatched headline font vs body text, misaligned text baseline, cropped/replaced masthead logo, edited date font, pasted face edge). Leave [] if visually consistent.
   - "harmlessCompressionNote": note if normal social-media compression, resizing, or mobile UI framing is visible ("" if none).`,
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                contentCategory: {
                  type: Type.STRING,
                  enum: [
                    'news_screenshot',
                    'social_screenshot',
                    'meme_or_infographic',
                    'document_or_webpage',
                    'photograph',
                    'artwork_or_synthetic',
                    'unknown',
                  ],
                },
                hasFaces: { type: Type.BOOLEAN },
                findings: { type: Type.ARRAY, items: { type: Type.STRING } },
                ocrText: { type: Type.STRING },
                visualEntities: { type: Type.ARRAY, items: { type: Type.STRING } },
                newsScreenshot: {
                  type: Type.OBJECT,
                  properties: {
                    isNewsOrSocialScreenshot: { type: Type.BOOLEAN },
                    headline: { type: Type.STRING },
                    articleText: { type: Type.STRING },
                    publisherName: { type: Type.STRING },
                    visibleLogoOrBranding: { type: Type.STRING },
                    publishedDateOrTime: { type: Type.STRING },
                    namesAndLocations: { type: Type.ARRAY, items: { type: Type.STRING } },
                    visibleClaims: { type: Type.ARRAY, items: { type: Type.STRING } },
                    captionsAndLabels: { type: Type.ARRAY, items: { type: Type.STRING } },
                    visibleUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
                    visualTamperingCues: { type: Type.ARRAY, items: { type: Type.STRING } },
                    harmlessCompressionNote: { type: Type.STRING },
                  },
                  required: ['isNewsOrSocialScreenshot', 'visibleClaims', 'visualTamperingCues'],
                },
              },
              required: ['contentCategory', 'hasFaces', 'findings', 'ocrText', 'visualEntities'],
            },
          },
        }),
      );
      const parsed = parseJsonSafely<{
        contentCategory?: UniversalImageCategory;
        hasFaces?: boolean;
        findings?: string[];
        ocrText?: string;
        visualEntities?: string[];
        newsScreenshot?: {
          isNewsOrSocialScreenshot?: boolean;
          headline?: string;
          articleText?: string;
          publisherName?: string;
          visibleLogoOrBranding?: string;
          publishedDateOrTime?: string;
          namesAndLocations?: string[];
          visibleClaims?: string[];
          captionsAndLabels?: string[];
          visibleUrls?: string[];
          visualTamperingCues?: string[];
          harmlessCompressionNote?: string;
        };
      }>(resp.text);
      const findings = (parsed.findings ?? []).filter((f) => f.trim().length > 0).slice(0, 4);
      if (scaledNote && findings.length > 0) {
        findings[0] = `${findings[0]}${scaledNote}`;
      }
      const allowedImageCats = new Set<UniversalImageCategory>([
        'news_screenshot',
        'social_screenshot',
        'meme_or_infographic',
        'document_or_webpage',
        'photograph',
        'artwork_or_synthetic',
        'unknown',
      ]);
      const imageCategory: UniversalImageCategory =
        parsed.contentCategory && allowedImageCats.has(parsed.contentCategory)
          ? parsed.contentCategory
          : 'unknown';

      const ns = parsed.newsScreenshot;
      const cleanOcr = parsed.ocrText?.trim() || '';
      const inferredScreenshot =
        Boolean(ns?.isNewsOrSocialScreenshot) ||
        imageCategory === 'news_screenshot' ||
        imageCategory === 'social_screenshot' ||
        (imageCategory === 'meme_or_infographic' && cleanOcr.length >= 20);

      const newsScreenshotExtraction: NewsScreenshotExtraction | undefined =
        ns || inferredScreenshot
          ? {
              isNewsOrSocialScreenshot: inferredScreenshot,
              headline: ns?.headline?.trim() || null,
              articleText: ns?.articleText?.trim() || null,
              publisherName: ns?.publisherName?.trim() || null,
              visibleLogoOrBranding: ns?.visibleLogoOrBranding?.trim() || null,
              publishedDateOrTime: ns?.publishedDateOrTime?.trim() || null,
              namesAndLocations: (ns?.namesAndLocations ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 8),
              visibleClaims: (ns?.visibleClaims ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 5),
              captionsAndLabels: (ns?.captionsAndLabels ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 6),
              visibleUrls: (ns?.visibleUrls ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 5),
              visualTamperingCues: (ns?.visualTamperingCues ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 6),
              harmlessCompressionNote: ns?.harmlessCompressionNote?.trim() || null,
            }
          : undefined;

      return {
        inspectionStatus: 'ok',
        manipulationFindings: findings,
        ocrText: cleanOcr,
        visualEntities: (parsed.visualEntities ?? []).map((e) => e.trim()).filter(Boolean).slice(0, 5),
        imageCategory,
        hasFaces: Boolean(parsed.hasFaces),
        newsScreenshotExtraction,
      };
    }

    if (params.modality === 'video') {
      const frames = (params.keyFrames ?? []).slice(0, 5);
      if (frames.length === 0) {
        return {
          inspectionStatus: 'unavailable',
          inspectionError: 'No decoded keyframes were available for inspection.',
          manipulationFindings: [
            'No video key frames were decoded from the uploaded video file; file container integrity was verified.',
          ],
        };
      }

      const imageParts = frames
        .map((f) => {
          const commaIdx = f.dataUrl.indexOf(',');
          const b64 = commaIdx > 0 ? f.dataUrl.slice(commaIdx + 1) : '';
          return b64
            ? { inlineData: { mimeType: 'image/jpeg', data: b64 } }
            : null;
        })
        .filter((p): p is { inlineData: { mimeType: string; data: string } } => Boolean(p));

      if (imageParts.length === 0) {
        return {
          inspectionStatus: 'unavailable',
          inspectionError: 'Failed to prepare key frames for visual inspection.',
          manipulationFindings: [
            'Decoded key frames could not be inspected; file container integrity was verified.',
          ],
        };
      }

      const timestampsList = frames.map((f) => f.timestamp).join(', ');
      const userCaption = params.captionContext?.trim() || '';
      const isMovieQuestion = /\b(movie|film|cinema|actor|scene|clip from)\b/i.test(userCaption);

      const resp = await generateWithModelFallback((model) =>
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              ...imageParts,
              {
                text: [
                  `These ${imageParts.length} images are sequential key frames extracted from the current uploaded video at timestamps [${timestampsList}].`,
                  userCaption ? `User submitted caption/inquiry: "${userCaption}"` : '',
                  `Respond in ${targetLang}.`,
                  'CRITICAL STRICT RULES:',
                  '1. Classify "videoCategory" accurately from: "news_broadcast", "interview_or_speech", "camera_recording", "screen_recording", "edited_or_filtered", "synthetic_video", or "unknown".',
                  '2. Set "hasFaces"=true ONLY if recognizable human faces appear in the sampled frames.',
                  '3. Base visual observations ONLY on what is directly visible in these specific extracted frames.',
                  '4. NEVER invent character aging, lighting shifts, fictional plots, or unseen motion.',
                  '5. NEVER label normal cinematographic techniques, flashbacks, subtitles, color filters, or editing transitions as deepfake evidence.',
                  '6. Provide a concise note (4-8 words) for each frame index describing the visible content, plus a 1-sentence sceneChangesNote if scene cuts or overlays appear between frames.',
                  '7. Extract any legible on-screen chyrons, news banners, or embedded subtitles into "ocrText" ("" if none) and 0-4 visible landmarks/logos/objects into "visualEntities".',
                  isMovieQuestion
                    ? '8. For film/source identification: if these frames clearly depict a recognizable commercial movie or production, provide the title; otherwise state that the exact film/source cannot be verified with certainty from these frames.'
                    : '',
                ]
                  .filter(Boolean)
                  .join('\n'),
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                videoCategory: {
                  type: Type.STRING,
                  enum: [
                    'news_broadcast',
                    'interview_or_speech',
                    'camera_recording',
                    'screen_recording',
                    'edited_or_filtered',
                    'synthetic_video',
                    'unknown',
                  ],
                },
                hasFaces: { type: Type.BOOLEAN },
                sceneChangesNote: { type: Type.STRING },
                findings: { type: Type.ARRAY, items: { type: Type.STRING } },
                frameNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
                ocrText: { type: Type.STRING },
                visualEntities: { type: Type.ARRAY, items: { type: Type.STRING } },
                filmIdentificationNotes: { type: Type.STRING },
                identifiedFilmTitle: { type: Type.STRING },
              },
              required: ['videoCategory', 'hasFaces', 'findings', 'frameNotes'],
            },
          },
        }),
      );
      const parsed = parseJsonSafely<{
        videoCategory?: UniversalVideoCategory;
        hasFaces?: boolean;
        sceneChangesNote?: string;
        findings?: string[];
        frameNotes?: string[];
        ocrText?: string;
        visualEntities?: string[];
        filmIdentificationNotes?: string;
        identifiedFilmTitle?: string;
      }>(resp.text);

      const rawFindings = (parsed.findings ?? []).filter((f) => f.trim().length > 0).slice(0, 4);
      const sampledFrameCoverageNote = `Reviewed ${imageParts.length} sampled key frame(s) at [${timestampsList}]. Sampled frames show visible scenes and overlays, while changes between key frames require full-video frame analysis.`;
      const manipulationFindings = [
        'No obvious manipulation artifacts were observed in the sampled frames. This does not establish that the video is genuine. Note: Five sampled frames cannot establish the authenticity of the complete video.',
      ];
      if (parsed.sceneChangesNote?.trim()) {
        manipulationFindings.push(parsed.sceneChangesNote.trim());
      } else if (rawFindings.length > 0) {
        manipulationFindings.push(rawFindings[0]);
      }

      const allowedVideoCats = new Set<UniversalVideoCategory>([
        'news_broadcast',
        'interview_or_speech',
        'camera_recording',
        'screen_recording',
        'edited_or_filtered',
        'synthetic_video',
        'unknown',
      ]);
      const videoCategory: UniversalVideoCategory =
        parsed.videoCategory && allowedVideoCats.has(parsed.videoCategory)
          ? parsed.videoCategory
          : 'unknown';

      let filmSourceIdentification: MediaInspectionOutput['filmSourceIdentification'] | undefined;
      if (isMovieQuestion) {
        const identifiedTitle = parsed.identifiedFilmTitle?.trim();
        if (identifiedTitle && identifiedTitle.length > 1 && !identifiedTitle.toLowerCase().includes('cannot') && !identifiedTitle.toLowerCase().includes('unknown')) {
          filmSourceIdentification = {
            isMovieInquiry: true,
            identifiedTitle,
            notes: `Possible visual resemblance to "${identifiedTitle}" observed, but film/source not identified. No verified matching source was found.`,
          };
        } else {
          filmSourceIdentification = {
            isMovieInquiry: true,
            identifiedTitle: null,
            notes: 'Film/source not identified. No verified matching source was found.',
          };
        }
      }

      return {
        inspectionStatus: 'ok',
        manipulationFindings,
        frameNotes: (parsed.frameNotes ?? []).slice(0, frames.length),
        ocrText: parsed.ocrText?.trim() || '',
        visualEntities: (parsed.visualEntities ?? []).map((e) => e.trim()).filter(Boolean).slice(0, 4),
        videoCategory,
        hasFaces: Boolean(parsed.hasFaces),
        sampledFrameCoverageNote,
        filmSourceIdentification,
      };
    }

    // Audio inspection & timestamped transcription (preferring gemini-3.5-transcribe verbatim check + structured timestamps)
    if (isSilentPcmWav(params.buffer)) {
      return {
        inspectionStatus: 'ok',
        audioCategory: 'silence_or_tone',
        manipulationFindings: [
          'Audio track is silent or contains negligible signal amplitude; no intelligible speech found.',
        ],
        audioTranscript: {
          hasSpeech: false,
          fullText: '',
          segments: [],
        },
      };
    }

    let inspectAudBuf = params.buffer;
    let inspectAudMime = params.mimeType;
    if (inspectAudBuf.length > 10_500_000) {
      const compact = await transcodeAudioForInlineInspection(inspectAudBuf, 10_500_000);
      if (compact) {
        inspectAudBuf = compact.buffer;
        inspectAudMime = compact.mimeType;
      } else {
        return {
          inspectionStatus: 'unavailable',
          inspectionError: 'Audio file exceeds inline transcription size budget.',
          audioCategory: 'unknown',
          manipulationFindings: [
            'Audio file exceeds inline transcription limit even after compression; file container integrity succeeded.',
          ],
        };
      }
    }

    const base64Audio = inspectAudBuf.toString('base64');

    // Optional dedicated ASR hint pass (disabled by default to avoid doubling per-upload Gemini quota usage)
    let rawTranscribeHint = '';
    if (process.env.GEMINI_ENABLE_TRANSCRIBE_HINT === 'true') {
      try {
        const transcribeInter = await withAttemptTimeout(
          () =>
            getAudioAiClient().interactions.create({
              model: 'gemini-3.5-transcribe',
              input: [
                {
                  type: 'audio',
                  data: base64Audio,
                  mime_type: inspectAudMime,
                },
                {
                  type: 'text',
                  text: 'Transcribe all intelligible speech verbatim. Output empty text if there is no spoken words.',
                },
              ],
              store: false,
            }),
          14_000,
        );
        rawTranscribeHint = (transcribeInter.output_text || '').trim();
      } catch {
        // Non-fatal; multimodal fallback handles transcription directly
      }
    }

    const resp = await generateWithModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: inspectAudMime,
                data: base64Audio,
              },
            },
            {
              text: [
                `Listen to this audio carefully.`,
                rawTranscribeHint
                  ? `Reference ASR pass output (verify directly against audio): "${rawTranscribeHint.slice(0, 2000)}"`
                  : '',
                `Classify "audioCategory" strictly as "speech", "music", "mixed", "silence_or_tone", or "unknown".`,
                `If the recording contains intelligible human speech, set hasSpeech=true, transcribe it accurately in its original language broken into short timestamped segments ("MM:SS"), and provide 1-3 brief observations in ${targetLang} about clarity, splicing, background sound changes, or audio quality. CRITICAL RULE: If the audio is silent, noise-only, music-only without intelligible lyrics/speech, or tone-only, set hasSpeech=false, fullTranscript="", and segments=[] â€” NEVER invent dialogue. Also NEVER claim that speech clarity or recognizing a voice proves the recording is authentic.`,
              ]
                .filter(Boolean)
                .join('\n'),
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              audioCategory: {
                type: Type.STRING,
                enum: ['speech', 'music', 'mixed', 'silence_or_tone', 'unknown'],
              },
              hasSpeech: { type: Type.BOOLEAN },
              fullTranscript: { type: Type.STRING },
              segments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timestamp: { type: Type.STRING },
                    text: { type: Type.STRING },
                  },
                  required: ['timestamp', 'text'],
                },
              },
              findings: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['audioCategory', 'hasSpeech', 'fullTranscript', 'segments', 'findings'],
          },
        },
      }),
    );

    const parsed = parseJsonSafely<{
      audioCategory?: UniversalAudioCategory;
      hasSpeech?: boolean;
      fullTranscript?: string;
      segments?: Array<{ timestamp?: string; text?: string }>;
      findings?: string[];
    }>(resp.text);

    const segments = (parsed.segments ?? [])
      .filter((s) => s.text && s.text.trim().length > 0)
      .slice(0, 12)
      .map((s) => ({
        timestamp: s.timestamp?.trim() || '00:00',
        text: s.text!.trim(),
      }));

    const fullText = (parsed.fullTranscript || rawTranscribeHint || '').trim();
    const hasSpeech = Boolean(parsed.hasSpeech && (fullText.length > 0 || segments.length > 0));
    const allowedAudioCats = new Set<UniversalAudioCategory>([
      'speech',
      'music',
      'mixed',
      'silence_or_tone',
      'unknown',
    ]);
    const audioCategory: UniversalAudioCategory =
      parsed.audioCategory && allowedAudioCats.has(parsed.audioCategory)
        ? parsed.audioCategory
        : hasSpeech
          ? 'speech'
          : 'unknown';

    return {
      inspectionStatus: 'ok',
      audioCategory,
      manipulationFindings: (parsed.findings ?? []).filter((f) => f.trim().length > 0).slice(0, 4),
      audioTranscript: {
        hasSpeech,
        fullText: hasSpeech ? fullText || segments.map((s) => s.text).join(' ') : '',
        segments: hasSpeech ? segments : [],
      },
    };
  } catch (err) {
    const mapped = mapGeminiError(err);
    console.warn('[TruthLens Media Inspection Fallback]', err instanceof Error ? err.message : err);
    if (params.modality === 'video') {
      const userCaption = params.captionContext?.trim() || '';
      const isMovieQuestion = /\b(movie|film|cinema|actor|scene|clip from)\b/i.test(userCaption);
      return {
        inspectionStatus: 'unavailable',
        inspectionError: mapped.message,
        manipulationFindings: [
          "We couldn't complete automated frame inspection right now. Extracted frames and file checks are shown below.",
        ],
        ...(isMovieQuestion
          ? {
              filmSourceIdentification: {
                isMovieInquiry: true,
                identifiedTitle: null,
                notes: 'Film/source not identified. No verified matching source was found.',
              },
            }
          : {}),
      };
    }
    if (params.modality === 'audio' && !isSilentPcmWav(params.buffer)) {
      const dg = await transcribeWithDeepgramFallback(params.buffer, params.mimeType);
      if (dg && dg.hasSpeech) {
        return {
          inspectionStatus: 'unavailable',
          inspectionError: mapped.message,
          audioCategory: 'speech',
          manipulationFindings: [
            'Spoken words were transcribed for review. Speech transcription does not show whether the voice is authentic or artificially generated.',
          ],
          audioTranscript: dg,
        };
      }
    }
    return {
      inspectionStatus: 'unavailable',
      inspectionError: mapped.message,
      manipulationFindings: [
        params.modality === 'image'
          ? "We couldn't complete automated visual inspection right now. Structural and credential checks still completed."
          : "We couldn't complete automated audio inspection right now. Signal and credential checks still completed.",
      ],
    };
  }
}


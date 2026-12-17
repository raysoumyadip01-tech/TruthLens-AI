import type { SourceCredibilityTier } from '../types/truthlens.ts';

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  hellip: '…',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  minus: '−',
  ne: '≠',
  le: '≤',
  ge: '≥',
  approx: '≈',
  laquo: '«',
  raquo: '»',
  lsaquo: '‹',
  rsaquo: '›',
  prime: '′',
  Prime: '″',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  sect: '§',
  para: '¶',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  zwnj: '',
  zwj: '',
  lrm: '',
  rlm: '',
};

function decodeCodePointSafely(code: number, fallback: string): string {
  if (!Number.isFinite(code)) return fallback;
  if (code === 0x09 || code === 0x0a || code === 0x0d || code === 0x20 || code === 0xa0) {
    return ' ';
  }
  if (
    code < 0x20 ||
    code > 0x10ffff ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0xd800 && code <= 0xdfff)
  ) {
    return '';
  }
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

function decodeHtmlEntitiesOnce(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (full, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return decodeCodePointSafely(code, full);
    })
    .replace(/&#([0-9]{1,7});/g, (full, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return decodeCodePointSafely(code, full);
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,12});/g, (full, name: string) => {
      if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, name)) {
        return NAMED_HTML_ENTITIES[name];
      }
      const lower = name.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)) {
        return NAMED_HTML_ENTITIES[lower];
      }
      return full;
    });
}

/**
 * Safely decodes HTML named, decimal, and hexadecimal entities (including double-encoded entities
 * like &amp;#x20; or &amp;quot;) into plain UTF-8 characters without invoking DOM/HTML parsing.
 */
export function decodeHtmlEntities(input: string | null | undefined, maxPasses = 2): string {
  if (!input || typeof input !== 'string') return '';
  let current = input.replace(/\u0000/g, '').replace(/\u00a0/g, ' ');
  for (let pass = 0; pass < maxPasses; pass++) {
    const next = decodeHtmlEntitiesOnce(current);
    if (next === current) break;
    current = next;
  }
  return current
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

/**
 * Strips CDATA wrappers and HTML tags from scraped RSS/webpage snippets before entity decoding.
 */
export function stripHtmlAndDecodeEntities(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';
  const withoutTags = input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutTags, 2).replace(/\s+/g, ' ').trim();
}

/**
 * Formats arbitrary text for safe JSX display: decodes any stored/scraped HTML entities and fixes
 * accidental missing space after colons in non-URL labels.
 */
export function formatDisplayText(input: string | null | undefined): string {
  const decoded = decodeHtmlEntities(input, 2);
  if (!decoded) return '';
  return decoded.replace(/\b(?!https?:|mailto:)([A-Za-z][A-Za-z0-9 )]+):([A-Za-z])/g, '$1: $2');
}

const ENV_TOKEN_PATTERN =
  /\b(?:TAVILY_API_KEY|BRAVE_SEARCH_API_KEY|GOOGLE_FACT_CHECK_API_KEY|GOOGLE_CLOUD_VISION_API_KEY|SERPAPI_API_KEY|IMAGE_ML_ENDPOINT|IMAGE_MANIPULATION_ML_ENDPOINT|VIDEO_ML_ENDPOINT|AUDIO_ML_ENDPOINT|TEXT_ML_ENDPOINT|SIGHTENGINE_API_USER|SIGHTENGINE_API_SECRET|HIVE_API_KEY|HIVE_API_VERSION|RESEMBLE_DETECT_API_KEY|ENABLE_GOOGLE_SEARCH_GROUNDING|ALLOW_INTERNAL_ML_ENDPOINTS|ML_SERVICE_TOKEN|GEMINI_API_KEY)\b/g;

/**
 * Cleans internal environment variable names, raw status codes, and server configuration prompts
 * out of messages shown to everyday users, while keeping factual accuracy intact.
 */
export function sanitizeUserFacingProse(input: string | null | undefined): string {
  const base = formatDisplayText(input);
  if (!base) return '';

  const normalized = base
    .replace(/not_configured/gi, 'unable to verify')
    .replace(/partial_archive/gi, 'partially available')
    .replace(/live_web_evidence/gi, 'live web sources')
    .replace(/limited_open_indexes/gi, 'open reference indexes')
    .replace(/model_only_fallback/gi, 'limited coverage')
    .replace(
      /\b(?:Model Not Connected|Model not configured|API Not Configured|Endpoint Missing|Detector Not Available|Python Service Unavailable)\b/gi,
      'Unable to verify',
    )
    .replace(
      /TAVILY_API_KEY is not set; skipped Tavily Search API\.?/gi,
      'Live deep-search coverage is currently limited.',
    )
    .replace(
      /BRAVE_SEARCH_API_KEY is not set; skipped Brave Web Search API\.?/gi,
      'Secondary web search coverage is currently limited.',
    )
    .replace(
      /GOOGLE_FACT_CHECK_API_KEY is not set; skipped Google Fact Check API\.?/gi,
      'Additional fact-check index coverage is currently limited.',
    )
    .replace(
      /Pixel reverse-image API\s*\([^)]*\)\s*is not configured,?\s*/gi,
      'Direct visual match lookup is limited for this check, ',
    )
    .replace(
      /Pixel reverse-image search API is not configured on this server\s*\([^)]*\)\.?/gi,
      'Direct visual match lookup is currently limited.',
    )
    .replace(
      /Dedicated splicing \/ copy-move detector\s*\([^)]*\)\s*is not connected\.?/gi,
      'We could not complete a pixel-level tampering check.',
    )
    .replace(
      /Dedicated AI-generated image detector is not connected\.?/gi,
      'We could not establish whether this image was generated by AI.',
    )
    .replace(/\bTIGAS(?:\s+ViT)?\b/gi, 'automated image check')
    .replace(/\bSightengine\b|\bHive\s+AI\b|\bResemble\s+Detect\b/gi, 'external verification service')
    .replace(/\bFastAPI\b|\bPyTorch\b|\bHugging Face\b|\bWav2Vec2\/?AASIST\/?RawNet2\b/gi, 'automated verification check')
    .replace(/\bSHA-?256(?:\s+hash|\s+fingerprint|\s+digest)?\b/gi, 'file integrity check')
    .replace(
      /Hive AI API key\s*\([^)]*\)\s*is not configured on the server; no third-party API request was sent\.?/gi,
      'Optional third-party media verification is unavailable.',
    )
    .replace(
      /Sightengine API keys are not configured; skipped Sightengine external detector\.?/gi,
      'Optional third-party media verification is unavailable.',
    )
    .replace(
      /Configure\s+[A-Z0-9_/ ]+\s*(?:for [^.)]+)?\.?/gi,
      '',
    )
    .replace(
      /Connect\s+[A-Z0-9_/ ]+\s*\([^)]*\)\s*to\s+/gi,
      'Connect a lookup service to ',
    )
    .replace(/\(\s*(?:[A-Z0-9_]{4,}(?:\s*[,/|&]\s*[A-Z0-9_]{4,})*)\s*\)/g, '')
    .replace(ENV_TOKEN_PATTERN, 'optional external service');

  return normalized
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const CHECK_LABEL_MAP: Record<string, string> = {
  gemini_search_grounding: 'Live Search Grounding',
  tavily_search: 'Deep Web Search',
  brave_search: 'Web Index Search',
  google_fact_check: 'Fact-Check Archive',
  google_news_rss: 'News Headlines Index',
  wikipedia_wikimedia: 'Encyclopedic Reference',
  semantic_scholar_crossref: 'Academic & Research Papers',
  ocr_claim_trigger: 'In-Image Text Verification',
  file_integrity: 'File Integrity & Signature',
  gemini_visual_inspection: 'Visual Frame Inspection',
  gemini_audio_transcription: 'Speech-to-Text Transcription',
  video_audio_transcription: 'Video Audio Transcription',
  reverse_image_search: 'Reverse Image Lookup',
  cross_modal_check: 'Caption & Media Consistency',
  sightengine_external: 'External Media Detector',
  external_sightengine: 'AI-Generated Image Screening',
  external_sightengine_deepfake: 'Face-Swap Deepfake Screening',
  external_sightengine_video: 'Video Deepfake Screening',
  external_sightengine_lipsync: 'Lip-Sync Alignment Screening',
  external_sightengine_video_speech: 'Video Voice-Clone Screening',
  external_sightengine_audio: 'Synthetic Speech Screening',
  hive_ai_external: 'External Deepfake Screening',
  external_hive: 'AI-Generated Image Screening',
  external_hive_deepfake: 'Face-Swap Deepfake Screening',
  image_manipulation: 'Manipulation & Tampering Check',
};

export function formatFriendlyCheckLabel(label: string, id?: string): string {
  if (id && CHECK_LABEL_MAP[id]) return CHECK_LABEL_MAP[id];
  const clean = formatDisplayText(label);
  if (/ai-generated image/i.test(clean) || /tigas/i.test(clean)) return 'AI-Generated Image Detection';
  if (/manipulation/i.test(clean)) return 'Image Manipulation Check';
  if (/lip-?sync/i.test(clean)) return 'Lip-Sync Alignment Check';
  if (/video.*deepfake/i.test(clean)) return 'Video Deepfake Screening';
  if (/voice.*anti-spoofing|audio.*spoof|ai speech|voice-clone/i.test(clean)) return 'Voice Cloning & Spoofing Check';
  if (/sightengine/i.test(clean)) return 'Automated Media Authenticity Screening';
  if (/hive/i.test(clean)) return 'Automated Deepfake Screening';
  if (/resemble/i.test(clean)) return 'Synthetic Voice Screening';
  return clean.replace(/\s*\(Optional API\)/i, '').trim();
}

export function formatCredibilityLabel(
  tier?: SourceCredibilityTier | string,
  sourceUrl?: string,
): string {
  if (tier === 'official_primary' || tier === 'government_institutional') return 'Official / Primary';
  if (tier === 'peer_reviewed') return 'Peer-Reviewed Research';
  if (tier === 'fact_checker') return 'Fact-Checker';
  if (tier === 'major_news') return 'Established News';
  if (tier === 'encyclopedic_reference') return 'Reference Archive';
  if (tier === 'user_submitted') return 'Submitted URL';

  if (sourceUrl) {
    try {
      const host = new URL(sourceUrl).hostname.toLowerCase();
      if (/\.(gov|mil|edu)(\.|$)|\.int$|who\.int|un\.org|nasa\.gov|cdc\.gov|nih\.gov/.test(host)) {
        return 'Official / Primary';
      }
      if (/wikipedia\.org|britannica\.com|wikimedia\.org/.test(host)) return 'Reference Archive';
      if (/doi\.org|nature\.com|science\.org|arxiv\.org|pubmed|lancet/.test(host)) {
        return 'Peer-Reviewed Research';
      }
      if (/snopes\.com|politifact\.com|factcheck\.org|altnews\.in|boomlive\.in|fullfact\.org/.test(host)) {
        return 'Fact-Checker';
      }
      if (/reuters\.com|apnews\.com|bbc\.|npr\.org|pbs\.org|aljazeera\.com|nytimes\.com|theguardian\.com/.test(host)) {
        return 'Established News';
      }
    } catch {
      // Ignore malformed URLs cleanly
    }
  }
  return 'Web Source';
}

export function formatReadableDate(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (/^\d{4}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return formatDisplayText(trimmed);
  const date = new Date(parsed);
  if (Number.isNaN(date.getTime())) return formatDisplayText(trimmed);
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

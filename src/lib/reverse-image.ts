import { validateExternalHttpUrl } from '../middleware/security.ts';
import type { ReverseImageMatch, ReverseImageSearchResult } from '../types/truthlens.ts';
import { fetchWithRetry } from './fetch-retry.ts';
import { decodeHtmlEntities } from './web-search.ts';

/**
 * Reverse Image Search & Earlier-Appearance Verification Adapters
 *
 * Official Provider Contracts:
 * 1. Google Cloud Vision API (`WEB_DETECTION`)
 *    - Endpoint: POST https://vision.googleapis.com/v1/images:annotate?key=<GOOGLE_CLOUD_VISION_API_KEY>
 *    - Accepts base64 image directly (works on private uploaded & camera-captured images).
 *    - Free tier: 1,000 units/month; $3.50/1,000 units thereafter.
 *    - Privacy: Sends image bytes to Google Cloud Vision for web index matching.
 *
 * 2. SerpApi Google Lens API
 *    - Endpoint: GET https://serpapi.com/search.json?engine=google_lens&url=<PUBLIC_IMAGE_URL>&api_key=<SERPAPI_API_KEY>
 *    - Requires a publicly reachable image URL (`sourceUrl`); 250 free searches/month.
 *
 * 3. Wikimedia Commons Media Archive (Keyless text/entity fallback)
 *    - Endpoint: GET https://commons.wikimedia.org/w/api.php
 *    - Queries archival photos/timestamps by visual entities or OCR keywords ONLY; clearly marked
 *      as entity archive search (not pixel fingerprint matching) when Vision/SerpApi keys are unset.
 */

async function callGoogleVisionWebDetection(
  buffer: Buffer,
  apiKey: string,
): Promise<ReverseImageSearchResult> {
  try {
    const resp = await fetchWithRetry(
      `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({
          requests: [
            {
              image: { content: buffer.toString('base64') },
              features: [{ type: 'WEB_DETECTION', maxResults: 10 }],
            },
          ],
        }),
      },
      { maxAttempts: 2, timeoutMs: 14_000 },
    );

    if (!resp.ok) {
      return {
        status: 'unavailable',
        providerName: 'Google Cloud Vision Web Detection',
        summary: `Google Cloud Vision returned HTTP ${resp.status}. No reverse-image matches were fabricated.`,
        webEntities: [],
        matchingPages: [],
        earlierAppearanceFound: false,
        envVarHint: 'GOOGLE_CLOUD_VISION_API_KEY',
        limitations: 'Check Cloud Vision API billing/permissions and quota.',
      };
    }

    const data = (await resp.json()) as {
      responses?: Array<{
        webDetection?: {
          webEntities?: Array<{ description?: string; score?: number }>;
          pagesWithMatchingImages?: Array<{ url?: string; pageTitle?: string }>;
          fullMatchingImages?: Array<{ url?: string }>;
          partialMatchingImages?: Array<{ url?: string }>;
        };
      }>;
    };

    const wd = data.responses?.[0]?.webDetection;
    const webEntities = (wd?.webEntities ?? [])
      .map((e) => e.description?.trim())
      .filter((x): x is string => Boolean(x))
      .slice(0, 6);

    const matchingPages: ReverseImageMatch[] = [];
    const seen = new Set<string>();
    for (const p of wd?.pagesWithMatchingImages ?? []) {
      if (!p.url) continue;
      const check = validateExternalHttpUrl(p.url);
      if (!check.valid || !check.normalized || seen.has(check.normalized)) continue;
      seen.add(check.normalized);
      matchingPages.push({
        title: decodeHtmlEntities(p.pageTitle || new URL(check.normalized).hostname),
        pageUrl: check.normalized,
        sourceProvider: 'Google Cloud Vision Web Detection',
        note: 'Page hosting exact or partial matching image pixels.',
      });
    }

    const earlierFound = matchingPages.length > 0 || (wd?.fullMatchingImages?.length ?? 0) > 0;
    return {
      status: 'configured',
      providerName: 'Google Cloud Vision Web Detection',
      summary: earlierFound
        ? `Found ${matchingPages.length} webpage(s) containing matching or visually identical image assets.`
        : 'Google Cloud Vision Web Detection completed with no existing exact-match web pages indexed.',
      webEntities,
      matchingPages: matchingPages.slice(0, 6),
      earlierAppearanceFound: earlierFound,
      limitations:
        'Cloud Vision Web Detection reflects indexed public webpages and may not index private messaging forwards.',
    };
  } catch (err) {
    return {
      status: 'unavailable',
      providerName: 'Google Cloud Vision Web Detection',
      summary: `Google Cloud Vision request failed (${err instanceof Error ? err.message : 'network error'}).`,
      webEntities: [],
      matchingPages: [],
      earlierAppearanceFound: false,
      envVarHint: 'GOOGLE_CLOUD_VISION_API_KEY',
      limitations: 'Third-party reverse-image API unreachable.',
    };
  }
}

async function callSerpApiGoogleLens(
  publicUrl: string,
  apiKey: string,
): Promise<ReverseImageSearchResult> {
  try {
    const url = new URL('https://serpapi.com/search.json');
    url.searchParams.set('engine', 'google_lens');
    url.searchParams.set('url', publicUrl);
    url.searchParams.set('api_key', apiKey);

    const resp = await fetchWithRetry(
      url.toString(),
      { redirect: 'error' },
      { maxAttempts: 2, timeoutMs: 14_000 },
    );
    if (!resp.ok) {
      return {
        status: 'unavailable',
        providerName: 'SerpApi Google Lens',
        summary: `SerpApi returned HTTP ${resp.status}.`,
        webEntities: [],
        matchingPages: [],
        earlierAppearanceFound: false,
        envVarHint: 'SERPAPI_API_KEY',
        limitations: 'SerpApi Google Lens requires a publicly accessible image URL.',
      };
    }

    const data = (await resp.json()) as {
      visual_matches?: Array<{
        title?: string;
        link?: string;
        source?: string;
        thumbnail?: string;
      }>;
    };

    const matchingPages: ReverseImageMatch[] = [];
    for (const vm of (data.visual_matches ?? []).slice(0, 6)) {
      if (!vm.link) continue;
      const check = validateExternalHttpUrl(vm.link);
      if (!check.valid || !check.normalized) continue;
      matchingPages.push({
        title: vm.title?.trim() || vm.source || 'Visual Match',
        pageUrl: check.normalized,
        imageUrl: vm.thumbnail || null,
        sourceProvider: vm.source || 'SerpApi Google Lens',
      });
    }

    return {
      status: 'configured',
      providerName: 'SerpApi Google Lens',
      summary:
        matchingPages.length > 0
          ? `Google Lens returned ${matchingPages.length} visual web match(es) for the submitted image URL.`
          : 'Google Lens returned no matching pages for this image URL.',
      webEntities: [],
      matchingPages,
      earlierAppearanceFound: matchingPages.length > 0,
      limitations: 'Requires a public image URL; private binary uploads cannot be scanned via SerpApi directly.',
    };
  } catch (err) {
    return {
      status: 'unavailable',
      providerName: 'SerpApi Google Lens',
      summary: `SerpApi request failed (${err instanceof Error ? err.message : 'network error'}).`,
      webEntities: [],
      matchingPages: [],
      earlierAppearanceFound: false,
      envVarHint: 'SERPAPI_API_KEY',
      limitations: 'SerpApi Google Lens unreachable.',
    };
  }
}

async function searchWikimediaCommonsByContext(
  keywords: string,
): Promise<ReverseImageMatch[]> {
  if (!keywords || keywords.trim().length < 4) return [];
  try {
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    url.searchParams.set('action', 'query');
    url.searchParams.set('list', 'search');
    url.searchParams.set('srsearch', keywords.slice(0, 140));
    url.searchParams.set('srnamespace', '6');
    url.searchParams.set('srlimit', '4');
    url.searchParams.set('format', 'json');

    const resp = await fetchWithRetry(
      url.toString(),
      {
        headers: { 'User-Agent': 'TruthLens/1.0 (media-archive-lookup)' },
        redirect: 'error',
      },
      { maxAttempts: 2, timeoutMs: 6000 },
    );
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      query?: {
        search?: Array<{ title?: string; timestamp?: string; snippet?: string }>;
      };
    };

    return (data.query?.search ?? [])
      .filter((item) => item.title)
      .slice(0, 4)
      .map((item) => {
        const title = item.title!;
        return {
          title: title.replace(/^File:/, ''),
          pageUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
          sourceProvider: 'Wikimedia Commons Archive (Keyword Match)',
          earliestDate: item.timestamp ? item.timestamp.slice(0, 10) : null,
          note: decodeHtmlEntities(item.snippet || 'Archival public-domain media entry'),
        };
      });
  } catch {
    return [];
  }
}

export async function runReverseImageSearch(params: {
  buffer: Buffer;
  sourceUrl?: string | null;
  visualEntities?: string[];
  ocrText?: string;
  captionContext?: string;
}): Promise<ReverseImageSearchResult> {
  const visionKey = process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim();
  if (visionKey) {
    return callGoogleVisionWebDetection(params.buffer, visionKey);
  }

  const serpKey = process.env.SERPAPI_API_KEY?.trim();
  const safeSourceUrl = params.sourceUrl?.trim();
  if (serpKey && safeSourceUrl && /\.(jpe?g|png|webp|gif)(\?|$)/i.test(safeSourceUrl)) {
    return callSerpApiGoogleLens(safeSourceUrl, serpKey);
  }

  // Honest unconfigured state + keyless entity-archive search from Wikimedia Commons (never falsely labeled as pixel reverse image search)
  const querySeed = [
    ...(params.visualEntities ?? []).slice(0, 3),
    params.ocrText ? params.ocrText.slice(0, 60) : '',
    params.captionContext ? params.captionContext.slice(0, 80) : '',
  ]
    .filter((s) => s.trim().length > 2)
    .join(' ')
    .trim();

  const archiveMatches = querySeed ? await searchWikimediaCommonsByContext(querySeed) : [];

  return {
    status: archiveMatches.length > 0 ? 'partial_archive' : 'not_configured',
    providerName:
      archiveMatches.length > 0
        ? 'Wikimedia Commons Context Archive'
        : 'Reverse Image Lookup Limited',
    summary:
      archiveMatches.length > 0
        ? `Direct pixel-level image lookup is limited for this check. Found ${archiveMatches.length} contextual Wikimedia Commons archive candidate(s) by visible entity keywords.`
        : 'Direct pixel-level earlier-appearance lookup could not be completed for this image. No earlier appearance matches were invented.',
    webEntities: params.visualEntities ?? [],
    matchingPages: archiveMatches,
    earlierAppearanceFound: false,
    envVarHint: 'GOOGLE_CLOUD_VISION_API_KEY',
    limitations:
      'Keyword archive lookup reviews public reference titles rather than exact image pixel matching.',
  };
}

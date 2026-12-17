import { validateExternalHttpUrl, validateExternalHttpUrlAsync } from '../middleware/security.ts';
import { fetchWithRetry } from './fetch-retry.ts';
import { stripHtmlAndDecodeEntities } from './text-format.ts';
import type {
  MlModelStatusSummary,
  PipelineCheckStatus,
  SourceCredibilityTier,
} from '../types/truthlens.ts';

export interface LiveWebSourceCandidate {
  sourceName: string;
  publisherName?: string;
  sourceUrl: string;
  publishedDate: string | null;
  excerpt: string;
  fullText?: string | null;
  fullTextExtracted: boolean;
  provider:
    | 'google-search'
    | 'tavily'
    | 'brave-search'
    | 'google-fact-check'
    | 'google-news-rss'
    | 'wikipedia'
    | 'crossref'
    | 'direct-url'
    | 'reverse-image';
  credibilityTier: SourceCredibilityTier;
  languageCode: string;
  languageName: string;
  claimQuery?: string;
}

const OFFICIAL_DOMAINS = new Set([
  'who.int',
  'nasa.gov',
  'cdc.gov',
  'nih.gov',
  'un.org',
  'europa.eu',
  'ec.europa.eu',
  'whitehouse.gov',
  'sec.gov',
  'fda.gov',
  'noaa.gov',
  'usgs.gov',
  'gov.uk',
  'pib.gov.in',
  'icmr.gov.in',
  'isro.gov.in',
  'rbi.org.in',
]);

const PEER_REVIEWED_DOMAINS = new Set([
  'nature.com',
  'science.org',
  'thelancet.com',
  'nejm.org',
  'bmj.com',
  'pubmed.ncbi.nlm.nih.gov',
  'ncbi.nlm.nih.gov',
  'arxiv.org',
  'doi.org',
  'ieee.org',
  'acm.org',
  'springer.com',
  'sciencedirect.com',
]);

const FACT_CHECKER_DOMAINS = new Set([
  'snopes.com',
  'politifact.com',
  'factcheck.org',
  'fullfact.org',
  'altnews.in',
  'boomlive.in',
  'vishvasnews.com',
  'leadstories.com',
  'factcrescendo.com',
  'newschecker.in',
  'factcheck.afp.com',
]);

const MAJOR_NEWS_DOMAINS = new Set([
  'reuters.com',
  'apnews.com',
  'bbc.com',
  'bbc.co.uk',
  'npr.org',
  'pbs.org',
  'nytimes.com',
  'washingtonpost.com',
  'theguardian.com',
  'wsj.com',
  'bloomberg.com',
  'afp.com',
  'dw.com',
  'aljazeera.com',
  'thehindu.com',
  'indianexpress.com',
  'ptinews.com',
  'ft.com',
  'economist.com',
]);

export function classifySourceCredibility(
  rawUrl: string,
  provider?: LiveWebSourceCandidate['provider'],
): { tier: SourceCredibilityTier; weight: number } {
  if (provider === 'crossref') return { tier: 'peer_reviewed', weight: 90 };
  if (provider === 'google-fact-check') return { tier: 'fact_checker', weight: 88 };
  if (provider === 'wikipedia') return { tier: 'encyclopedic_reference', weight: 60 };

  let host = '';
  try {
    host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return { tier: 'general_web', weight: 35 };
  }

  if (
    OFFICIAL_DOMAINS.has(host) ||
    host.endsWith('.gov') ||
    host.endsWith('.mil') ||
    host.endsWith('.gov.in') ||
    host.endsWith('.gov.uk') ||
    host.endsWith('.gc.ca') ||
    host.endsWith('.gov.au') ||
    host.endsWith('.europa.eu') ||
    host.endsWith('.un.org')
  ) {
    return { tier: 'official_primary', weight: 100 };
  }

  if (
    PEER_REVIEWED_DOMAINS.has(host) ||
    host.endsWith('.edu') ||
    host.endsWith('.ac.uk') ||
    host.endsWith('.ac.in')
  ) {
    return { tier: 'peer_reviewed', weight: 90 };
  }

  if (FACT_CHECKER_DOMAINS.has(host) || host.includes('factcheck')) {
    return { tier: 'fact_checker', weight: 88 };
  }

  if (MAJOR_NEWS_DOMAINS.has(host)) {
    return { tier: 'major_news', weight: 78 };
  }

  if (host.endsWith('wikipedia.org') || host.endsWith('wikimedia.org')) {
    return { tier: 'encyclopedic_reference', weight: 60 };
  }

  return { tier: 'general_web', weight: 38 };
}

export function decodeHtmlEntities(input: string): string {
  return stripHtmlAndDecodeEntities(input);
}

export function parseSafeIsoDate(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return null;
  const d = new Date(parsedMs);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

async function readResponseTextBounded(resp: Response, maxBytes = 450_000): Promise<string> {
  if (!resp.body) {
    return (await resp.text()).slice(0, maxBytes);
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (total >= maxBytes) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export async function extractWebpageContent(rawUrl: string): Promise<{
  ok: boolean;
  finalUrl: string;
  title?: string;
  publisher?: string;
  publishedDate?: string | null;
  excerpt?: string;
  fullText?: string;
  reason?: string;
}> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= 3; hop++) {
    const check = await validateExternalHttpUrlAsync(currentUrl);
    if (!check.valid || !check.normalized) {
      return { ok: false, finalUrl: currentUrl, reason: check.reason || 'Invalid URL' };
    }
    currentUrl = check.normalized;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'TruthLens/1.0 (+verification-research)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
        },
        signal: controller.signal,
      });

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
        if (!loc) return { ok: false, finalUrl: currentUrl, reason: 'Empty redirect target' };
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      if (!resp.ok) {
        return { ok: false, finalUrl: currentUrl, reason: `HTTP ${resp.status}` };
      }

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('text/plain') && !ct.includes('xhtml')) {
        return { ok: false, finalUrl: currentUrl, reason: `Unsupported content-type: ${ct}` };
      }

      const rawText = await readResponseTextBounded(resp, 420_000);
      if (ct.includes('text/plain')) {
        const cleanPlain = rawText.replace(/\s+/g, ' ').trim();
        return {
          ok: cleanPlain.length > 40,
          finalUrl: currentUrl,
          title: new URL(currentUrl).hostname,
          publisher: new URL(currentUrl).hostname.replace(/^www\./, ''),
          publishedDate: null,
          excerpt: cleanPlain.slice(0, 320),
          fullText: cleanPlain.slice(0, 3200),
        };
      }

      const ogTitle = rawText.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const tagTitle = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
      const title = decodeHtmlEntities(ogTitle || tagTitle || '');

      const siteName =
        rawText.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        rawText.match(/<meta[^>]+name=["']publisher["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        new URL(currentUrl).hostname.replace(/^www\./, '');

      const rawDate =
        rawText.match(/<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        rawText.match(/<meta[^>]+name=["'](?:publish[-_]?date|date|dc\.date\.issued|parsely-pub-date)["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        rawText.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1] ||
        rawText.match(/<time[^>]+datetime=["']([^"']+)["']/i)?.[1] ||
        null;

      const publishedDate = parseSafeIsoDate(rawDate);

      const stripped = rawText
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<(nav|footer|aside|svg)[\s\S]*?<\/\1>/gi, ' ');

      const articleSlice =
        stripped.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
        stripped.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
        stripped;

      const paragraphs = Array.from(articleSlice.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi))
        .map((m) => decodeHtmlEntities(m[1]))
        .filter((p) => p.length >= 35);

      const cleanBody =
        paragraphs.length > 0
          ? paragraphs.join(' ').slice(0, 3200)
          : decodeHtmlEntities(articleSlice).slice(0, 2400);

      if (cleanBody.length < 40 && !title) {
        return { ok: false, finalUrl: currentUrl, reason: 'No readable article body found' };
      }

      return {
        ok: true,
        finalUrl: currentUrl,
        title: title || siteName,
        publisher: decodeHtmlEntities(siteName),
        publishedDate,
        excerpt: cleanBody.slice(0, 340) || title,
        fullText: cleanBody || title,
      };
    } catch (err) {
      return {
        ok: false,
        finalUrl: currentUrl,
        reason: err instanceof Error ? err.message : 'Fetch error',
      };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, finalUrl: currentUrl, reason: 'Too many redirects' };
}

export async function searchTavilyLive(
  query: string,
  claimQuery?: string,
): Promise<{
  results: LiveWebSourceCandidate[];
  check: PipelineCheckStatus;
}> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    return {
      results: [],
      check: {
        id: 'tavily_search',
        label: 'Tavily Live Web Search API',
        status: 'not_configured',
        detail: 'TAVILY_API_KEY is not set; skipped Tavily Search API.',
        envVarHint: 'TAVILY_API_KEY',
      },
    };
  }

  try {
    const resp = await fetchWithRetry(
      'https://api.tavily.com/search',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query: query.slice(0, 400),
          search_depth: 'advanced',
          max_results: 5,
          include_raw_content: true,
          include_answer: false,
        }),
      },
      { maxAttempts: 2, timeoutMs: 9000 },
    );
    if (!resp.ok) {
      return {
        results: [],
        check: {
          id: 'tavily_search',
          label: 'Tavily Live Web Search API',
          status: 'failed',
          detail: `Tavily API returned HTTP ${resp.status}.`,
        },
      };
    }
    const data = (await resp.json()) as {
      results?: Array<{
        title?: string;
        url?: string;
        content?: string;
        raw_content?: string | null;
        published_date?: string | null;
      }>;
    };

    const items: LiveWebSourceCandidate[] = [];
    for (const r of data.results ?? []) {
      if (!r.url) continue;
      const checkUrl = validateExternalHttpUrl(r.url);
      if (!checkUrl.valid || !checkUrl.normalized) continue;
      const host = new URL(checkUrl.normalized).hostname.replace(/^www\./, '');
      const { tier } = classifySourceCredibility(checkUrl.normalized, 'tavily');
      const rawBody = r.raw_content ? decodeHtmlEntities(r.raw_content).slice(0, 3200) : null;
      items.push({
        sourceName: r.title?.trim() ? `${host} — ${r.title.trim()}` : host,
        publisherName: host,
        sourceUrl: checkUrl.normalized,
        publishedDate: parseSafeIsoDate(r.published_date),
        excerpt: (r.content || rawBody || '').slice(0, 380),
        fullText: rawBody || r.content || null,
        fullTextExtracted: Boolean(rawBody && rawBody.length > 180),
        provider: 'tavily',
        credibilityTier: tier,
        languageCode: 'en',
        languageName: 'Web',
        claimQuery,
      });
    }

    return {
      results: items,
      check: {
        id: 'tavily_search',
        label: 'Tavily Live Web Search API',
        status: 'succeeded',
        detail: `Retrieved ${items.length} live web documents from Tavily.`,
      },
    };
  } catch (err) {
    return {
      results: [],
      check: {
        id: 'tavily_search',
        label: 'Tavily Live Web Search API',
        status: 'failed',
        detail: `Tavily request failed (${err instanceof Error ? err.message : 'network error'}).`,
      },
    };
  }
}

export async function searchBraveLive(
  query: string,
  claimQuery?: string,
): Promise<{
  results: LiveWebSourceCandidate[];
  check: PipelineCheckStatus;
}> {
  const apiKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (!apiKey) {
    return {
      results: [],
      check: {
        id: 'brave_search',
        label: 'Brave Web Search API',
        status: 'not_configured',
        detail: 'BRAVE_SEARCH_API_KEY is not set; skipped Brave Web Search.',
        envVarHint: 'BRAVE_SEARCH_API_KEY',
      },
    };
  }

  try {
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.searchParams.set('q', query.slice(0, 350));
    url.searchParams.set('count', '6');
    url.searchParams.set('safesearch', 'moderate');

    const resp = await fetchWithRetry(
      url.toString(),
      {
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': apiKey,
        },
      },
      { maxAttempts: 2, timeoutMs: 8000 },
    );
    if (!resp.ok) {
      return {
        results: [],
        check: {
          id: 'brave_search',
          label: 'Brave Web Search API',
          status: 'failed',
          detail: `Brave Search returned HTTP ${resp.status}.`,
        },
      };
    }

    const data = (await resp.json()) as {
      web?: {
        results?: Array<{
          title?: string;
          url?: string;
          description?: string;
          page_age?: string;
          age?: string;
        }>;
      };
    };

    const items: LiveWebSourceCandidate[] = [];
    for (const r of data.web?.results ?? []) {
      if (!r.url) continue;
      const checkUrl = validateExternalHttpUrl(r.url);
      if (!checkUrl.valid || !checkUrl.normalized) continue;
      const host = new URL(checkUrl.normalized).hostname.replace(/^www\./, '');
      const { tier } = classifySourceCredibility(checkUrl.normalized, 'brave-search');
      items.push({
        sourceName: r.title?.trim() ? `${host} — ${r.title.trim()}` : host,
        publisherName: host,
        sourceUrl: checkUrl.normalized,
        publishedDate: parseSafeIsoDate(r.page_age || r.age),
        excerpt: decodeHtmlEntities(r.description || ''),
        fullText: null,
        fullTextExtracted: false,
        provider: 'brave-search',
        credibilityTier: tier,
        languageCode: 'en',
        languageName: 'Web',
        claimQuery,
      });
    }

    return {
      results: items,
      check: {
        id: 'brave_search',
        label: 'Brave Web Search API',
        status: 'succeeded',
        detail: `Retrieved ${items.length} live web results from Brave Search.`,
      },
    };
  } catch (err) {
    return {
      results: [],
      check: {
        id: 'brave_search',
        label: 'Brave Web Search API',
        status: 'failed',
        detail: `Brave Search failed (${err instanceof Error ? err.message : 'network error'}).`,
      },
    };
  }
}

export async function searchGoogleFactCheckLive(
  query: string,
  languageCode = 'en',
  claimQuery?: string,
): Promise<{
  results: LiveWebSourceCandidate[];
  check: PipelineCheckStatus;
}> {
  const apiKey =
    process.env.FACT_CHECK_KEY?.trim() || process.env.GOOGLE_FACT_CHECK_API_KEY?.trim();
  if (!apiKey) {
    return {
      results: [],
      check: {
        id: 'google_fact_check',
        label: 'Google Fact Check Tools API',
        status: 'not_configured',
        detail: 'FACT_CHECK_KEY / GOOGLE_FACT_CHECK_API_KEY is not set; skipped Fact Check ClaimReview index.',
        envVarHint: 'FACT_CHECK_KEY',
      },
    };
  }

  try {
    const url = new URL('https://factchecktools.googleapis.com/v1alpha1/claims:search');
    url.searchParams.set('query', query.slice(0, 240));
    url.searchParams.set('pageSize', '5');
    if (languageCode && /^[a-z]{2}(-[A-Z]{2})?$/.test(languageCode)) {
      url.searchParams.set('languageCode', languageCode);
    }
    url.searchParams.set('key', apiKey);

    const resp = await fetchWithRetry(url.toString(), {}, { maxAttempts: 2, timeoutMs: 7500 });
    if (!resp.ok) {
      return {
        results: [],
        check: {
          id: 'google_fact_check',
          label: 'Google Fact Check Tools API',
          status: 'failed',
          detail: `Google Fact Check Tools returned HTTP ${resp.status}.`,
        },
      };
    }

    const data = (await resp.json()) as {
      claims?: Array<{
        text?: string;
        claimant?: string;
        claimReview?: Array<{
          publisher?: { name?: string; site?: string };
          url?: string;
          title?: string;
          reviewDate?: string;
          textualRating?: string;
        }>;
      }>;
    };

    const items: LiveWebSourceCandidate[] = [];
    for (const c of data.claims ?? []) {
      for (const rev of c.claimReview ?? []) {
        if (!rev.url) continue;
        const checkUrl = validateExternalHttpUrl(rev.url);
        if (!checkUrl.valid || !checkUrl.normalized) continue;
        const pubName = rev.publisher?.name || rev.publisher?.site || 'Fact-Checker';
        items.push({
          sourceName: `${pubName} — ${rev.title || 'Fact Check'}`,
          publisherName: pubName,
          sourceUrl: checkUrl.normalized,
          publishedDate: parseSafeIsoDate(rev.reviewDate),
          excerpt: `Rated "${rev.textualRating || 'Reviewed'}" for claim: "${c.text || query}"${c.claimant ? ` (Claimant: ${c.claimant})` : ''}`,
          fullText: null,
          fullTextExtracted: false,
          provider: 'google-fact-check',
          credibilityTier: 'fact_checker',
          languageCode: languageCode || 'en',
          languageName: 'Web',
          claimQuery,
        });
      }
    }

    return {
      results: items,
      check: {
        id: 'google_fact_check',
        label: 'Google Fact Check Tools API',
        status: 'succeeded',
        detail: `Checked ClaimReview database (${items.length} matching fact-checks).`,
      },
    };
  } catch (err) {
    return {
      results: [],
      check: {
        id: 'google_fact_check',
        label: 'Google Fact Check Tools API',
        status: 'failed',
        detail: `Google Fact Check Tools failed (${err instanceof Error ? err.message : 'network error'}).`,
      },
    };
  }
}

export async function searchGoogleNewsRssLive(
  query: string,
  langCode = 'en',
  claimQuery?: string,
): Promise<{
  results: LiveWebSourceCandidate[];
  check: PipelineCheckStatus;
}> {
  try {
    const hl = ['hi', 'bn', 'es', 'fr', 'de', 'pt', 'ar', 'ja', 'ko', 'ta', 'te', 'mr'].includes(langCode)
      ? langCode
      : 'en-US';
    const gl = hl === 'hi' || hl === 'bn' || hl === 'ta' || hl === 'te' || hl === 'mr' ? 'IN' : 'US';
    const url = new URL('https://news.google.com/rss/search');
    url.searchParams.set('q', query.slice(0, 220));
    url.searchParams.set('hl', hl);
    url.searchParams.set('gl', gl);
    url.searchParams.set('ceid', `${gl}:${hl.split('-')[0]}`);

    const resp = await fetchWithRetry(
      url.toString(),
      {
        headers: { 'User-Agent': 'TruthLens/1.0' },
      },
      { maxAttempts: 2, timeoutMs: 7500 },
    );
    if (!resp.ok) {
      return {
        results: [],
        check: {
          id: 'google_news_rss',
          label: 'Google News Live Index',
          status: 'failed',
          detail: `Google News RSS returned HTTP ${resp.status}.`,
        },
      };
    }

    const xml = await resp.text();
    const itemMatches = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(0, 5);
    const items: LiveWebSourceCandidate[] = [];

    for (const match of itemMatches) {
      const block = match[1];
      const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
      const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/)?.[1]?.trim() || '';
      const pubDateRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim() || '';
      const sourceUrlAttr = block.match(/<source[^>]+url=["']([^"']+)["'][^>]*>([\s\S]*?)<\/source>/i);

      const cleanTitle = decodeHtmlEntities(titleRaw);
      const publisher = sourceUrlAttr ? decodeHtmlEntities(sourceUrlAttr[2]) : 'News Publisher';
      const publisherDomainUrl = sourceUrlAttr?.[1] || linkRaw;
      const checkLink = validateExternalHttpUrl(linkRaw);
      if (!checkLink.valid || !checkLink.normalized || !cleanTitle) continue;

      const { tier } = classifySourceCredibility(publisherDomainUrl, 'google-news-rss');
      const publishedDate = parseSafeIsoDate(pubDateRaw);

      items.push({
        sourceName: `${publisher} — ${cleanTitle.replace(new RegExp(`\\s*-\\s*${publisher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '')}`,
        publisherName: publisher,
        sourceUrl: checkLink.normalized,
        publishedDate,
        excerpt: `Reported by ${publisher}${publishedDate ? ` on ${publishedDate}` : ''}: ${cleanTitle}`,
        fullText: null,
        fullTextExtracted: false,
        provider: 'google-news-rss',
        credibilityTier: tier,
        languageCode: langCode,
        languageName: 'News',
        claimQuery,
      });
    }

    return {
      results: items,
      check: {
        id: 'google_news_rss',
        label: 'Google News Live Index',
        status: 'succeeded',
        detail: `Retrieved ${items.length} recent news headlines with publisher & date metadata.`,
      },
    };
  } catch (err) {
    return {
      results: [],
      check: {
        id: 'google_news_rss',
        label: 'Google News Live Index',
        status: 'failed',
        detail: `Google News RSS failed (${err instanceof Error ? err.message : 'network error'}).`,
      },
    };
  }
}

export function getSearchAndIntelligenceStatusSummaries(): MlModelStatusSummary[] {
  return [
    {
      modality: 'live_news_index',
      configured: true,
      endpointEnvVar: 'Keyless (Google News RSS + Wikipedia Extracts + Crossref)',
      targetFramework: 'Real-time Global News Index + Multi-paragraph Wikipedia Extracts + DOI Index',
      preprocessingSpec: 'Per-claim query split, URL credibility classification, HTML body extraction.',
      datasetLimitations:
        'Google News RSS indexes headlines and publication dates; full article paywalls and general web deep-search improve significantly when TAVILY_API_KEY or BRAVE_SEARCH_API_KEY is configured.',
    },
    {
      modality: 'tavily_search_api',
      configured: Boolean(process.env.TAVILY_API_KEY?.trim()),
      endpointEnvVar: 'TAVILY_API_KEY',
      targetFramework: 'Tavily Search API v1 (search_depth=advanced, include_raw_content=true)',
      preprocessingSpec: 'HTTPS POST with Bearer token returning ranked URLs + extracted markdown/plain content.',
      datasetLimitations: 'Free tier includes 1,000 API credits/month; requires API key.',
    },
    {
      modality: 'brave_search_api',
      configured: Boolean(process.env.BRAVE_SEARCH_API_KEY?.trim()),
      endpointEnvVar: 'BRAVE_SEARCH_API_KEY',
      targetFramework: 'Brave Web Search API v1 (/res/v1/web/search)',
      preprocessingSpec: 'HTTPS GET with X-Subscription-Token header returning independent web search index results.',
      datasetLimitations: 'QPS/monthly limits depend on Brave developer tier; requires API key.',
    },
    {
      modality: 'google_fact_check_api',
      configured: Boolean(
        process.env.FACT_CHECK_KEY?.trim() || process.env.GOOGLE_FACT_CHECK_API_KEY?.trim(),
      ),
      endpointEnvVar: 'FACT_CHECK_KEY / GOOGLE_FACT_CHECK_API_KEY',
      targetFramework: 'Google Fact Check Tools API (v1alpha1/claims:search)',
      preprocessingSpec: 'ClaimReview schema lookup across IFCN/independent fact-check organizations.',
      datasetLimitations: 'Requires Google Cloud API key with Fact Check Tools API enabled.',
    },
    {
      modality: 'reverse_image_vision_api',
      configured: Boolean(process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim()),
      endpointEnvVar: 'GOOGLE_CLOUD_VISION_API_KEY',
      targetFramework: 'Google Cloud Vision API (WEB_DETECTION)',
      preprocessingSpec: 'Direct base64 image inspection for exact/partial matching URLs & web entities.',
      datasetLimitations: '1,000 free images/month, then metered per Google Cloud Vision pricing.',
    },
    {
      modality: 'reverse_image_serpapi',
      configured: Boolean(process.env.SERPAPI_API_KEY?.trim()),
      endpointEnvVar: 'SERPAPI_API_KEY',
      targetFramework: 'SerpApi Google Lens API (engine=google_lens)',
      preprocessingSpec: 'Requires publicly accessible image URL (sourceUrl) when evaluating remote images.',
      datasetLimitations: '250 free searches/month; cannot inspect private local-only uploads without an external URL.',
    },
  ];
}

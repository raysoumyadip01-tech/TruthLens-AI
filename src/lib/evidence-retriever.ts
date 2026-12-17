import { getLanguageInfo } from './languages.ts';
import { fetchWithRetry } from './fetch-retry.ts';
import {
  classifySourceCredibility,
  decodeHtmlEntities,
  extractWebpageContent,
  searchBraveLive,
  searchGoogleFactCheckLive,
  searchGoogleNewsRssLive,
  searchTavilyLive,
  type LiveWebSourceCandidate,
} from './web-search.ts';
import type { PipelineCheckStatus } from '../types/truthlens.ts';

export type RetrievedSourceCandidate = LiveWebSourceCandidate;

async function fetchWikipediaSourcesWithExtracts(
  query: string,
  langSubdomain = 'en',
  claimQuery?: string,
): Promise<LiveWebSourceCandidate[]> {
  if (!/^[a-z]{2,3}$/.test(langSubdomain)) {
    return [];
  }

  try {
    const langInfo = getLanguageInfo(langSubdomain);
    const searchUrl = new URL(`https://${langSubdomain}.wikipedia.org/w/api.php`);
    searchUrl.searchParams.set('action', 'query');
    searchUrl.searchParams.set('list', 'search');
    searchUrl.searchParams.set('srsearch', query.slice(0, 180));
    searchUrl.searchParams.set('format', 'json');
    searchUrl.searchParams.set('srlimit', '4');

    try {
      const resp = await fetchWithRetry(
        searchUrl.toString(),
        {
          headers: { 'User-Agent': 'TruthLens/1.0 (evidence-verifier)' },
        },
        { maxAttempts: 2, timeoutMs: 7000 },
      );
      if (!resp.ok) return [];
      const data = (await resp.json()) as {
        query?: {
          search?: Array<{
            pageid?: number;
            title?: string;
            snippet?: string;
            timestamp?: string;
          }>;
        };
      };

      const hits = (data.query?.search ?? []).slice(0, 4);
      if (hits.length === 0) return [];

      // Fetch full introductory plain-text extracts for the matched page IDs (not just search snippets)
      const extractByPageId = new Map<number, string>();
      const pageIds = hits.map((h) => h.pageid).filter((id): id is number => typeof id === 'number');
      if (pageIds.length > 0) {
        try {
          const extUrl = new URL(`https://${langSubdomain}.wikipedia.org/w/api.php`);
          extUrl.searchParams.set('action', 'query');
          extUrl.searchParams.set('prop', 'extracts');
          extUrl.searchParams.set('exintro', '1');
          extUrl.searchParams.set('explaintext', '1');
          extUrl.searchParams.set('exsentences', '6');
          extUrl.searchParams.set('pageids', pageIds.join('|'));
          extUrl.searchParams.set('format', 'json');

          const extResp = await fetchWithRetry(
            extUrl.toString(),
            {
              headers: { 'User-Agent': 'TruthLens/1.0 (evidence-verifier)' },
            },
            { maxAttempts: 2, timeoutMs: 6000 },
          );
          if (extResp.ok) {
            const extJson = (await extResp.json()) as {
              query?: {
                pages?: Record<string, { pageid?: number; extract?: string }>;
              };
            };
            for (const page of Object.values(extJson.query?.pages ?? {})) {
              if (typeof page.pageid === 'number' && page.extract?.trim()) {
                extractByPageId.set(page.pageid, page.extract.trim());
              }
            }
          }
        } catch {
          // Non-fatal; search snippet remains available
        }
      }

      const langBadge =
        langSubdomain === 'en'
          ? 'English'
          : langInfo.nativeName !== langInfo.name
            ? `${langInfo.name} · ${langInfo.nativeName}`
            : langInfo.name;

      return hits.map((item) => {
        const title = item.title || 'Wikipedia Article';
        const slug = encodeURIComponent(title.replace(/\s+/g, '_'));
        const fullExtract =
          typeof item.pageid === 'number' ? extractByPageId.get(item.pageid) || null : null;
        const snippetClean = decodeHtmlEntities(item.snippet || '');
        return {
          sourceName: `Wikipedia (${langBadge}) — ${title}`,
          publisherName: `Wikipedia (${langBadge})`,
          sourceUrl: `https://${langSubdomain}.wikipedia.org/wiki/${slug}`,
          publishedDate: item.timestamp ? item.timestamp.slice(0, 10) : null,
          excerpt: fullExtract ? fullExtract.slice(0, 380) : snippetClean,
          fullText: fullExtract ? fullExtract.slice(0, 2600) : null,
          fullTextExtracted: Boolean(fullExtract && fullExtract.length > 80),
          provider: 'wikipedia' as const,
          credibilityTier: 'encyclopedic_reference' as const,
          languageCode: langSubdomain,
          languageName: langInfo.name,
          claimQuery,
        };
      });
    } catch {
      return [];
    }
  } catch {
    return [];
  }
}

async function fetchCrossrefSources(
  query: string,
  claimQuery?: string,
): Promise<LiveWebSourceCandidate[]> {
  try {
    const url = new URL('https://api.crossref.org/works');
    url.searchParams.set('query', query.slice(0, 180));
    url.searchParams.set('rows', '3');
    url.searchParams.set(
      'select',
      'DOI,title,publisher,published-print,published-online,URL',
    );

    try {
      const resp = await fetchWithRetry(
        url.toString(),
        {
          headers: { 'User-Agent': 'TruthLens/1.0 (mailto:support@truthlens.local)' },
        },
        { maxAttempts: 2, timeoutMs: 7000 },
      );
      if (!resp.ok) return [];
      const data = (await resp.json()) as {
        message?: {
          items?: Array<{
            DOI?: string;
            URL?: string;
            title?: string[];
            publisher?: string;
            'published-print'?: { 'date-parts'?: number[][] };
            'published-online'?: { 'date-parts'?: number[][] };
          }>;
        };
      };

      const out: LiveWebSourceCandidate[] = [];
      for (const item of data.message?.items ?? []) {
        const link =
          item.URL || (item.DOI ? `https://doi.org/${encodeURIComponent(item.DOI)}` : '');
        const title = item.title?.[0];
        if (!link || !title) continue;
        const dateParts =
          item['published-online']?.['date-parts']?.[0] ||
          item['published-print']?.['date-parts']?.[0];
        const publishedDate = dateParts?.length
          ? dateParts.map((n) => String(n).padStart(2, '0')).join('-')
          : null;
        out.push({
          sourceName: item.publisher ? `${item.publisher} (Crossref)` : 'Crossref Scholarly Index',
          publisherName: item.publisher || 'Crossref Scholarly Index',
          sourceUrl: link,
          publishedDate,
          excerpt: title,
          fullText: null,
          fullTextExtracted: false,
          provider: 'crossref',
          credibilityTier: 'peer_reviewed',
          languageCode: 'en',
          languageName: 'English',
          claimQuery,
        });
      }
      return out;
    } catch {
      return [];
    }
  } catch {
    return [];
  }
}

const GENERIC_OVERVIEW_TOPICS = new Set([
  'video clip',
  'music video',
  'video',
  'short film',
  'clip',
  'deepfake',
  'artificial intelligence',
  'generative artificial intelligence',
  'synthetic media',
  'viral video',
  'internet video',
  'film',
  'movie',
  'feature film',
  'television program',
  'social media',
  'fake news',
  'misinformation',
  'fact-checking',
  'youtube',
  'tiktok',
]);

function isGenericMediaTopicArticle(sourceName: string, queryTokens: string[]): boolean {
  const rawTitle = sourceName.replace(/^Wikipedia\s*\([^)]*\)\s*—\s*/i, '').trim().toLowerCase();
  if (GENERIC_OVERVIEW_TOPICS.has(rawTitle)) {
    const isExplicitSubject = queryTokens.some((t) => t === rawTitle.replace(/\s+/g, ''));
    if (!isExplicitSubject) return true;
  }
  return false;
}

function canonicalUrlKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function extractMatchTokens(queries: string[]): string[] {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'has', 'have',
    'had', 'will', 'would', 'about', 'into', 'over', 'after', 'official', 'news', 'claim',
    'report', 'says', 'said', 'confirmed', 'true', 'false', 'video', 'clip', 'photo', 'image',
    'show', 'shows', 'check', 'verify', 'what', 'which', 'where', 'when', 'who', 'why', 'how',
  ]);
  const tokens: string[] = [];
  for (const q of queries) {
    for (const word of q.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (word.length >= 3 && !stop.has(word)) {
        tokens.push(word);
      }
    }
  }
  return Array.from(new Set(tokens));
}

function scoreSourceRelevanceAndCredibility(
  item: LiveWebSourceCandidate,
  tokens: string[],
): number {
  if (item.provider === 'direct-url') return 500;
  if (tokens.length === 0) return 0;
  const hay = `${item.sourceName} ${item.excerpt} ${item.fullText || ''}`.toLowerCase();
  let keywordHits = 0;
  let numericOrLongHits = 0;
  for (const t of tokens) {
    if (hay.includes(t)) {
      keywordHits += 1;
      if (/^\d{4}$/.test(t) || t.length >= 6) {
        numericOrLongHits += 1;
      }
    }
  }
  if (keywordHits === 0 && item.provider !== 'google-search') {
    return 0;
  }
  // Reject loose single-word accidental hits on multi-token claims unless backed by ClaimReview/Google Search
  if (
    tokens.length >= 4 &&
    keywordHits < 2 &&
    item.provider !== 'google-search' &&
    item.provider !== 'google-fact-check'
  ) {
    return 0;
  }
  const coverageRatio = keywordHits / Math.min(tokens.length, 8);
  const { weight } = classifySourceCredibility(item.sourceUrl, item.provider);
  return (
    keywordHits * 25 +
    numericOrLongHits * 12 +
    Math.round(coverageRatio * 40) +
    weight +
    (item.fullTextExtracted ? 15 : 0)
  );
}

export interface MultiProviderEvidenceBundle {
  sources: LiveWebSourceCandidate[];
  checks: PipelineCheckStatus[];
  providersUsed: string[];
  fullArticlesExtractedCount: number;
}

export async function retrieveExternalOpenEvidence(
  input:
    | string[]
    | {
        nativeQueries: string[];
        nativeLangCode?: string;
        englishQueries?: string[];
        claimQueries?: string[];
        sourceUrl?: string;
      },
): Promise<LiveWebSourceCandidate[]> {
  const bundle = await retrieveLiveEvidenceBundle(
    Array.isArray(input) ? { nativeQueries: input } : input,
  );
  return bundle.sources;
}

export async function retrieveLiveEvidenceBundle(opts: {
  nativeQueries: string[];
  nativeLangCode?: string;
  englishQueries?: string[];
  claimQueries?: string[];
  sourceUrl?: string;
}): Promise<MultiProviderEvidenceBundle> {
  const nativeClean = Array.from(
    new Set((opts.nativeQueries || []).map((q) => q.trim()).filter((q) => q.length >= 2)),
  ).slice(0, 3);

  const englishClean = Array.from(
    new Set((opts.englishQueries || []).map((q) => q.trim()).filter((q) => q.length >= 2)),
  ).slice(0, 3);

  const perClaimClean = Array.from(
    new Set((opts.claimQueries || []).map((q) => q.trim()).filter((q) => q.length >= 6)),
  ).slice(0, 3);

  const langCode = opts.nativeLangCode || 'en';
  const langInfo = getLanguageInfo(langCode);
  const nativeWikiSub = langInfo?.wikipediaSubdomain;

  const primarySearchQueries =
    perClaimClean.length > 0
      ? perClaimClean
      : englishClean.length > 0
        ? englishClean
        : nativeClean;

  const checks: PipelineCheckStatus[] = [];
  const allCandidates: LiveWebSourceCandidate[] = [];

  // 1. Direct submitted reference URL article extraction (if provided)
  if (opts.sourceUrl && opts.sourceUrl.trim()) {
    const ext = await extractWebpageContent(opts.sourceUrl);
    if (ext.ok) {
      const { tier } = classifySourceCredibility(ext.finalUrl, 'direct-url');
      allCandidates.push({
        sourceName: ext.title ? `${ext.publisher || 'Submitted URL'} — ${ext.title}` : ext.publisher || 'Submitted Reference URL',
        publisherName: ext.publisher,
        sourceUrl: ext.finalUrl,
        publishedDate: ext.publishedDate ?? null,
        excerpt: ext.excerpt || ext.title || 'Submitted reference URL',
        fullText: ext.fullText || null,
        fullTextExtracted: true,
        provider: 'direct-url',
        credibilityTier: tier,
        languageCode: langCode,
        languageName: langInfo?.name || 'Web',
      });
      checks.push({
        id: 'source_url_extract',
        label: 'Submitted Source URL Extraction',
        status: 'succeeded',
        detail: `Fetched and parsed article text from ${ext.publisher || ext.finalUrl}.`,
      });
    } else {
      checks.push({
        id: 'source_url_extract',
        label: 'Submitted Source URL Extraction',
        status: 'failed',
        detail: `Could not extract submitted URL content (${ext.reason || 'unreadable'}).`,
      });
    }
  }

  // 2. Execute live web search providers + Wikipedia full extracts + Crossref + Google News RSS across queries
  const tavilyPromises = primarySearchQueries.slice(0, 2).map((q) => searchTavilyLive(q, q));
  const bravePromises = primarySearchQueries.slice(0, 2).map((q) => searchBraveLive(q, q));
  const factCheckPromises = primarySearchQueries
    .slice(0, 2)
    .map((q) => searchGoogleFactCheckLive(q, langCode, q));
  const gnewsPromises = primarySearchQueries
    .slice(0, 2)
    .map((q) => searchGoogleNewsRssLive(q, langCode, q));

  const wikiNativePromises =
    nativeWikiSub && nativeWikiSub !== 'en' && nativeClean.length > 0
      ? nativeClean.slice(0, 2).map((q) => fetchWikipediaSourcesWithExtracts(q, nativeWikiSub, q))
      : [];

  const enWikiAndCrossrefQueries =
    englishClean.length > 0 ? englishClean : nativeClean;
  const wikiEnPromises = enWikiAndCrossrefQueries
    .slice(0, 2)
    .map((q) => fetchWikipediaSourcesWithExtracts(q, 'en', q));
  const crossrefPromises = enWikiAndCrossrefQueries
    .slice(0, 2)
    .map((q) => fetchCrossrefSources(q, q));

  const [
    tavilyRes,
    braveRes,
    factCheckRes,
    gnewsRes,
    wikiNativeLists,
    wikiEnLists,
    crossrefLists,
  ] = await Promise.all([
    Promise.all(tavilyPromises),
    Promise.all(bravePromises),
    Promise.all(factCheckPromises),
    Promise.all(gnewsPromises),
    Promise.all(wikiNativePromises),
    Promise.all(wikiEnPromises),
    Promise.all(crossrefPromises),
  ]);

  const mergeProviderCheck = (arr: Array<{ results: LiveWebSourceCandidate[]; check: PipelineCheckStatus }>) => {
    if (arr.length === 0) return;
    let totalItems = 0;
    let lastCheck = arr[0].check;
    for (const item of arr) {
      allCandidates.push(...item.results);
      totalItems += item.results.length;
      if (item.check.status === 'succeeded') lastCheck = item.check;
    }
    if (lastCheck.status === 'succeeded') {
      checks.push({
        ...lastCheck,
        detail: `${lastCheck.label}: retrieved ${totalItems} live results across ${arr.length} claim quer${arr.length > 1 ? 'ies' : 'y'}.`,
      });
    } else {
      checks.push(lastCheck);
    }
  };

  mergeProviderCheck(tavilyRes);
  mergeProviderCheck(braveRes);
  mergeProviderCheck(factCheckRes);
  mergeProviderCheck(gnewsRes);

  const wikiCount = wikiNativeLists.flat().length + wikiEnLists.flat().length;
  const crossrefCount = crossrefLists.flat().length;
  allCandidates.push(...wikiNativeLists.flat(), ...wikiEnLists.flat(), ...crossrefLists.flat());

  checks.push({
    id: 'wikipedia_extracts',
    label: 'Wikipedia Full Article Extracts',
    status: wikiCount > 0 ? 'succeeded' : 'unavailable',
    detail:
      wikiCount > 0
        ? `Retrieved ${wikiCount} encyclopedic pages with multi-paragraph article text.`
        : 'No matching Wikipedia pages returned for these keywords.',
  });
  checks.push({
    id: 'crossref_index',
    label: 'Crossref Scholarly Index',
    status: 'succeeded',
    detail: `Queried Crossref peer-reviewed DOI index (${crossrefCount} records returned).`,
  });

  // 3. Deduplicate, filter generic media-type concepts, and rank by relevance + source credibility tier
  const queryTokens = extractMatchTokens([
    ...nativeClean,
    ...englishClean,
    ...perClaimClean,
  ]);

  const deduped: Array<LiveWebSourceCandidate & { rankScore: number }> = [];
  const seenUrls = new Set<string>();
  const seenNames = new Set<string>();

  for (const item of allCandidates) {
    const urlKey = canonicalUrlKey(item.sourceUrl);
    const nameKey = item.sourceName.trim().toLowerCase();
    if (seenUrls.has(urlKey) || seenNames.has(nameKey)) continue;
    if (isGenericMediaTopicArticle(item.sourceName, queryTokens)) continue;

    const rankScore = scoreSourceRelevanceAndCredibility(item, queryTokens);
    if (rankScore <= 0) continue;

    seenUrls.add(urlKey);
    seenNames.add(nameKey);
    deduped.push({ ...item, rankScore });
  }

  deduped.sort((a, b) => b.rankScore - a.rankScore);

  // 4. For top 3 non-wrapper web candidates without fullTextExtracted yet, try direct article extraction
  const top = deduped.slice(0, 10);
  await Promise.all(
    top
      .filter((c) => !c.fullTextExtracted && c.provider !== 'google-news-rss' && c.provider !== 'crossref')
      .slice(0, 3)
      .map(async (candidate) => {
        const ext = await extractWebpageContent(candidate.sourceUrl);
        if (ext.ok && ext.fullText) {
          candidate.fullText = ext.fullText;
          candidate.fullTextExtracted = true;
          if (!candidate.publishedDate && ext.publishedDate) {
            candidate.publishedDate = ext.publishedDate;
          }
          if (ext.excerpt && candidate.excerpt.length < 120) {
            candidate.excerpt = ext.excerpt;
          }
        }
      }),
  );

  const finalSources = top.map(({ rankScore: _score, ...rest }) => rest);
  const providersUsed = Array.from(new Set(finalSources.map((s) => s.provider)));
  const fullArticlesExtractedCount = finalSources.filter((s) => s.fullTextExtracted).length;

  return {
    sources: finalSources,
    checks,
    providersUsed,
    fullArticlesExtractedCount,
  };
}

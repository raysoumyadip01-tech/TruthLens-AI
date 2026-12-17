import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { retrieveLiveEvidenceBundle } from '../src/lib/evidence-retriever.ts';
import { runReverseImageSearch } from '../src/lib/reverse-image.ts';
import {
  classifySourceCredibility,
  extractWebpageContent,
  searchGoogleNewsRssLive,
  searchTavilyLive,
} from '../src/lib/web-search.ts';

const BASE_URL = process.env.TEST_APP_URL || 'http://localhost:3000';

function generateTestJpg(): Buffer {
  const tmp = path.join(os.tmpdir(), `live_intel_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=white:s=320x240:duration=1 -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateTestMp4(): Buffer {
  const tmp = path.join(os.tmpdir(), `live_intel_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`);
  try {
    execSync(
      `ffmpeg -y -f lavfi -i testsrc=duration=2:size=320x240:rate=10 -f lavfi -i sine=frequency=440:duration=2 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

async function runLiveIntelligenceTests() {
  console.log('=== TruthLens AI Live Web Intelligence & Transparency Test Suite ===');
  console.log(`Target: ${BASE_URL}`);

  let passed = 0;
  let total = 0;

  async function testCase(name: string, fn: () => Promise<void>) {
    total++;
    try {
      await fn();
      console.log(`  [PASS] Test ${total}: ${name}`);
      passed++;
    } catch (err) {
      console.error(`  [FAIL] Test ${total}: ${name}`);
      console.error('         Error:', err instanceof Error ? err.message : err);
    }
  }

  // 1. Live Google News RSS + Credibility Classification + SSRF-safe webpage extraction
  await testCase('Live web search retrieves real news URLs, dates, and SSRF-safe full article extraction', async () => {
    if (classifySourceCredibility('https://www.nasa.gov/mission/artemis').tier !== 'official_primary') {
      throw new Error('Expected nasa.gov to classify as official_primary');
    }
    if (classifySourceCredibility('https://www.snopes.com/fact-check/example').tier !== 'fact_checker') {
      throw new Error('Expected snopes.com to classify as fact_checker');
    }
    if (classifySourceCredibility('https://www.nature.com/articles/s41586').tier !== 'peer_reviewed') {
      throw new Error('Expected nature.com to classify as peer_reviewed');
    }

    const newsCheck = await searchGoogleNewsRssLive('NASA James Webb Space Telescope', 'en');
    if (newsCheck.check.status !== 'succeeded' || newsCheck.results.length === 0) {
      throw new Error(
        `Expected live Google News RSS candidates, got status=${newsCheck.check.status}: ${newsCheck.check.detail}`,
      );
    }
    for (const c of newsCheck.results) {
      if (!c.sourceUrl.startsWith('https://')) {
        throw new Error(`Expected HTTPS URL from news RSS, got "${c.sourceUrl}"`);
      }
    }

    const wikiExtract = await extractWebpageContent('https://en.wikipedia.org/wiki/James_Webb_Space_Telescope');
    if (!wikiExtract.ok || !wikiExtract.fullText || wikiExtract.fullText.length < 200) {
      throw new Error(`Expected real HTML body extraction from Wikipedia article: ${wikiExtract.reason || ''}`);
    }

    const blocked = await extractWebpageContent('http://127.0.0.1:3000/api/health');
    if (blocked.ok) {
      throw new Error('Expected SSRF protection to block loopback extractWebpageContent');
    }
  });

  // 2. Multi-source live bundle retrieval extracts full text and distinguishes searchMode
  await testCase('retrieveLiveEvidenceBundle aggregates real sources and exposes PipelineCheckStatus', async () => {
    const bundle = await retrieveLiveEvidenceBundle({
      claimQueries: ['James Webb Space Telescope launched in December 2021'],
      nativeQueries: ['James Webb Space Telescope December 2021 launch NASA'],
      englishQueries: ['James Webb Space Telescope launch'],
      nativeLangCode: 'en',
    });

    if (bundle.sources.length === 0) {
      throw new Error('Expected real sources from live retrieval bundle');
    }
    if (bundle.fullArticlesExtractedCount < 1) {
      throw new Error(`Expected fullArticlesExtractedCount >= 1, got ${bundle.fullArticlesExtractedCount}`);
    }
    const succeededChecks = bundle.checks.filter((c) => c.status === 'succeeded');
    if (succeededChecks.length === 0) {
      throw new Error(`Expected at least one succeeded search provider check, got ${JSON.stringify(bundle.checks)}`);
    }
  });

  // 3. Invalid third-party key fails transparently as unavailable/failed without crashing
  await testCase('Failing external search key reports transparent error status without inventing results', async () => {
    const prevTavily = process.env.TAVILY_API_KEY;
    process.env.TAVILY_API_KEY = 'invalid_key_probe';
    try {
      const res = await searchTavilyLive('NASA Artemis Moon');
      if (res.check.status !== 'failed' && res.check.status !== 'unavailable') {
        throw new Error(`Expected failed/unavailable status for invalid Tavily key, got ${res.check.status}`);
      }
      if (res.results.length !== 0) {
        throw new Error('Expected 0 candidates on failed API key');
      }
    } finally {
      if (prevTavily === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevTavily;
    }
  });

  // 4. Reverse image search honesty when Vision/SerpApi keys are unset
  await testCase('runReverseImageSearch never fabricates pixel matches when keys are unconfigured', async () => {
    const prevVision = process.env.GOOGLE_CLOUD_VISION_API_KEY;
    const prevSerp = process.env.SERPAPI_API_KEY;
    delete process.env.GOOGLE_CLOUD_VISION_API_KEY;
    delete process.env.SERPAPI_API_KEY;
    try {
      const dummyJpg = generateTestJpg();
      const res = await runReverseImageSearch({
        buffer: dummyJpg,
        visualEntities: [],
        ocrText: '',
        captionContext: '',
      });
      if (res.status !== 'not_configured' || res.earlierAppearanceFound !== false) {
        throw new Error(`Expected not_configured with earlierAppearanceFound=false, got ${JSON.stringify(res)}`);
      }
    } finally {
      if (prevVision !== undefined) process.env.GOOGLE_CLOUD_VISION_API_KEY = prevVision;
      if (prevSerp !== undefined) process.env.SERPAPI_API_KEY = prevSerp;
    }
  });

  // 5. /api/health returns search & reverse-image capability flags honestly
  await testCase('/api/health includes live search & reverse-image capability flags', async () => {
    const resp = await fetch(`${BASE_URL}/api/health`);
    if (resp.status !== 200) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    for (const key of [
      'tavilyConfigured',
      'braveConfigured',
      'factCheckConfigured',
      'googleSearchGroundingEnabled',
      'visionConfigured',
      'serpapiConfigured',
    ]) {
      if (typeof json[key] !== 'boolean') {
        throw new Error(`Expected boolean ${key} in /api/health`);
      }
    }
  });

  // 6. Live /api/demo/verify on real claim checks URL reachability, credibilityTier & transparency
  await testCase('POST /api/demo/verify returns live clickable URLs, credibilityTier, and transparency checks', async () => {
    const resp = await fetch(`${BASE_URL}/api/demo/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'NASA launched the James Webb Space Telescope in December 2021.',
      }),
    });
    if (resp.status !== 200) {
      throw new Error(`Expected 200, got ${resp.status}: ${await resp.text()}`);
    }
    const json = await resp.json();
    const inv = json.investigation;
    const transparency = inv.explanationJson?.transparency;
    if (!transparency || !Array.isArray(transparency.checks) || transparency.checks.length === 0) {
      throw new Error('Expected non-empty transparency.checks on /api/demo/verify');
    }
    if (!Array.isArray(json.evidence) || json.evidence.length === 0) {
      throw new Error('Expected real evidence citations for NASA JWST 2021 launch');
    }
    const firstEv = json.evidence[0];
    if (!firstEv.sourceUrl?.startsWith('http') || !firstEv.credibilityTier) {
      throw new Error(`Expected valid URL & credibilityTier on evidence item: ${JSON.stringify(firstEv)}`);
    }

    // Verify returned URL resolves live (not hallucinated 404)
    const linkCheck = await fetch(firstEv.sourceUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'TruthLensAI/1.0' },
    });
    if (linkCheck.status >= 400 && linkCheck.status !== 403) {
      throw new Error(`Returned evidence URL ${firstEv.sourceUrl} failed with HTTP ${linkCheck.status}`);
    }
  });

  // 7. Fabricated nonsensical claim must NOT be marked Supported or Contradicted without evidence
  await testCase('Fabricated unverified claim defaults to Insufficient evidence when no sources match', async () => {
    const resp = await fetch(`${BASE_URL}/api/demo/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content:
          'Zoltanian engineers inaugurated a subterranean neon bicycle tunnel beneath Antarctica in February 2099.',
      }),
    });
    if (resp.status !== 200) {
      throw new Error(`Expected 200, got ${resp.status}: ${await resp.text()}`);
    }
    const json = await resp.json();
    const status = json.investigation?.misinformationStatus;
    if (status === 'Supported' || status === 'Contradicted') {
      throw new Error(`Claim without external sources should not be marked "${status}"`);
    }
  });

  // 8. Video audit exposes videoDistinctions breakdown + transparency checks
  await testCase('Video audit returns explicit videoDistinctions and full pipeline transparency', async () => {
    const mp4 = generateTestMp4();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(mp4)], { type: 'video/mp4' }), 'sample-av.mp4');

    const resp = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (resp.status !== 200) {
      throw new Error(`Expected 200, got ${resp.status}: ${await resp.text()}`);
    }
    const json = await resp.json();
    const meta = json.investigation?.fileMetadataJson;
    const vd = meta?.videoDistinctions;
    const transparency = json.investigation?.explanationJson?.transparency;

    if (!vd || !vd.aiGeneratedStatus || !vd.faceSwapStatus || !vd.lipSyncStatus || !vd.outOfContextStatus) {
      throw new Error(`Expected videoDistinctions breakdown on video audit, got ${JSON.stringify(vd)}`);
    }
    if (!transparency || !Array.isArray(transparency.checks) || transparency.checks.length < 4) {
      throw new Error(`Expected detailed pipeline transparency checks on video audit, got ${JSON.stringify(transparency)}`);
    }
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runLiveIntelligenceTests().catch((err) => {
  console.error('Live intelligence test suite error:', err);
  process.exit(1);
});

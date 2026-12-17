import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  runExternalAudioProviders,
  runExternalImageProviders,
  runExternalVideoProviders,
} from '../src/lib/external-detectors.ts';
import { checkUrlSafety } from '../src/lib/url-safety.ts';
import { searchGoogleFactCheckLive } from '../src/lib/web-search.ts';
import {
  clearGeminiQuotaCooldownForTests,
  generateWithModelFallback,
  isGeminiInCooldown,
  transcribeWithDeepgramFallback,
} from '../src/lib/gemini.ts';
import { normalizeImageForInlineInspection } from '../src/lib/video-processor.ts';
import { sanitizePublicInvestigationDetail } from '../src/lib/detection-pipeline.ts';
import { ProofExplanationView } from '../src/components/ProofExplanationView.tsx';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

function generateOddFormatPng(): Buffer {
  const tmp = path.join(os.tmpdir(), `odd_${Date.now()}_${Math.random().toString(36).slice(2)}.png`);
  try {
    execSync(
      `ffmpeg -y -f lavfi -i testsrc=duration=1:size=320x240:rate=1 -pix_fmt rgba -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

async function runTests() {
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

  console.log('\n=== TruthLens External Integrations & Resilience Test Suite ===\n');

  await testCase('Resemble AI handles sync audio, async video polling, failed jobs honestly, and skips redundant secondary calls when conclusive', async () => {
    const origFetch = globalThis.fetch;
    const prevEnv = {
      resemble: process.env.RESEMBLE_API_KEY,
      hive: process.env.HIVE_API_KEY,
      seUser: process.env.SIGHTENGINE_API_USER,
      seSecret: process.env.SIGHTENGINE_API_SECRET,
    };

    const calledUrls: string[] = [];
    let videoPollCount = 0;

    try {
      process.env.RESEMBLE_API_KEY = 'test_resemble_key';
      process.env.HIVE_API_KEY = 'test_hive_key';
      process.env.SIGHTENGINE_API_USER = 'test_se_user';
      process.env.SIGHTENGINE_API_SECRET = 'test_se_sec';

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        calledUrls.push(url);

        if (url === 'https://app.resemble.ai/api/v2/detect') {
          return new Response(
            JSON.stringify({
              success: true,
              item: {
                uuid: 'job_vid_123',
                status: videoPollCount === 0 ? 'queued' : 'completed',
                fake_probability: 0.91,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url === 'https://app.resemble.ai/api/v2/detect/job_vid_123') {
          videoPollCount++;
          return new Response(
            JSON.stringify({
              success: true,
              item: {
                uuid: 'job_vid_123',
                status: 'completed',
                video_metrics: { fake_probability: 0.88 },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        return new Response('Unexpected secondary call', { status: 500 });
      }) as typeof fetch;

      const sample = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00]);
      // 1. Conclusive image -> Resemble succeeds, Sightengine/Hive skipped!
      videoPollCount = 1;
      const imgResults = await runExternalImageProviders(sample, {
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
      });
      assert(imgResults.length === 1 && imgResults[0].detectorId === 'external_resemble_image', 'Expected only primary Resemble result');
      assert(imgResults[0].verdictLabel === 'Potential Synthetic Media', `Unexpected verdict: ${imgResults[0].verdictLabel}`);
      assert(!calledUrls.some((u) => u.includes('sightengine') || u.includes('thehive')), 'Secondary paid APIs must be skipped when Resemble succeeds conclusively');

      // 2. Async polling on video -> queued -> GET poll -> completed
      videoPollCount = 0;
      const vidResults = await runExternalVideoProviders(sample, {
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        hasAudioStream: false,
      });
      assert(videoPollCount === 1, `Expected 1 async poll, got ${videoPollCount}`);
      assert(vidResults[0]?.detectorId === 'external_resemble_video' && vidResults[0].status === 'configured', 'Expected configured Resemble video result');

      // 3. Failed Resemble job -> must return unavailable without inventing score, and allow Hive video fallback
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('resemble.ai')) {
          return new Response(
            JSON.stringify({ success: true, item: { status: 'failed', error: 'Unsupported stream' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('thehive.ai')) {
          return new Response(
            JSON.stringify({
              status: [{ response: { output: [{ time: 0, classes: [{ class: 'ai_generated', score: 0.12 }] }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ status: 'error' }), { status: 500 });
      }) as typeof fetch;

      delete process.env.SIGHTENGINE_API_USER;
      delete process.env.SIGHTENGINE_API_SECRET;

      const failedVid = await runExternalVideoProviders(sample, {
        fileName: 'broken.mp4',
        mimeType: 'video/mp4',
        hasAudioStream: false,
      });
      assert(failedVid.some((r) => r.detectorId === 'external_resemble_video' && r.status === 'unavailable'), 'Failed Resemble job must mark unavailable honestly');
      assert(failedVid.some((r) => r.detectorId === 'external_hive_video' && r.verdictLabel === 'Likely Authentic'), 'Hive video secondary should cover failed primary');

      // 4. Audio sync check
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ success: true, item: { status: 'completed', audio_metrics: { score: 0.94 } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;
      const audResults = await runExternalAudioProviders(sample, { fileName: 'voice.wav', mimeType: 'audio/wav' });
      assert(audResults[0]?.detectorId === 'external_resemble_audio' && audResults[0].verdictLabel === 'Potential Synthetic Media', 'Expected Resemble audio synthetic hit');
    } finally {
      globalThis.fetch = origFetch;
      if (prevEnv.resemble === undefined) delete process.env.RESEMBLE_API_KEY;
      else process.env.RESEMBLE_API_KEY = prevEnv.resemble;
      if (prevEnv.hive === undefined) delete process.env.HIVE_API_KEY;
      else process.env.HIVE_API_KEY = prevEnv.hive;
      if (prevEnv.seUser === undefined) delete process.env.SIGHTENGINE_API_USER;
      else process.env.SIGHTENGINE_API_USER = prevEnv.seUser;
      if (prevEnv.seSecret === undefined) delete process.env.SIGHTENGINE_API_SECRET;
      else process.env.SIGHTENGINE_API_SECRET = prevEnv.seSecret;
    }
  });

  await testCase('FACT_CHECK_KEY works with Google Fact Check Tools API & VirusTotal/Web Risk keep URL safety strictly separate from claim truth', async () => {
    const origFetch = globalThis.fetch;
    const prevFactKey = process.env.FACT_CHECK_KEY;
    const prevVtKey = process.env.VIRUSTOTAL_API_KEY;
    const prevWrKey = process.env.GOOGLE_WEB_RISK;

    try {
      process.env.FACT_CHECK_KEY = 'test_fc_key';
      process.env.VIRUSTOTAL_API_KEY = 'test_vt_key';
      process.env.GOOGLE_WEB_RISK = 'test_wr_key';

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('factchecktools.googleapis.com')) {
          assert(url.includes('key=test_fc_key'), 'Expected FACT_CHECK_KEY in request');
          return new Response(
            JSON.stringify({
              claims: [
                {
                  text: 'Claimed quote',
                  claimReview: [
                    {
                      publisher: { name: 'FactCheck.org' },
                      url: 'https://www.factcheck.org/test-review',
                      title: 'Claim Check',
                      textualRating: 'False',
                      reviewDate: '2026-10-01',
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('webrisk.googleapis.com')) {
          return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('virustotal.com/api/v3/urls/')) {
          return new Response(
            JSON.stringify({
              data: { attributes: { last_analysis_stats: { malicious: 2, suspicious: 1, harmless: 60 } } },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      }) as typeof fetch;

      const fcRes = await searchGoogleFactCheckLive('Sample claim');
      assert(fcRes.results.length === 1 && fcRes.results[0].publisherName === 'FactCheck.org', 'Expected FACT_CHECK_KEY result');

      const safetyRes = await checkUrlSafety('https://example.com/news-story');
      assert(safetyRes?.status === 'unsafe', `Expected unsafe VirusTotal flag, got ${safetyRes?.status}`);
      if (!safetyRes) throw new Error('Expected safetyRes');
      assert(
        safetyRes.note.toLowerCase().includes('separate') || safetyRes.note.toLowerCase().includes('does not'),
        'Expected explicit note separating URL safety from factual accuracy',
      );
    } finally {
      globalThis.fetch = origFetch;
      if (prevFactKey === undefined) delete process.env.FACT_CHECK_KEY;
      else process.env.FACT_CHECK_KEY = prevFactKey;
      if (prevVtKey === undefined) delete process.env.VIRUSTOTAL_API_KEY;
      else process.env.VIRUSTOTAL_API_KEY = prevVtKey;
      if (prevWrKey === undefined) delete process.env.GOOGLE_WEB_RISK;
      else process.env.GOOGLE_WEB_RISK = prevWrKey;
    }
  });

  await testCase('Deepgram transcription fallback transcribes speech without claiming voice authenticity', async () => {
    const origFetch = globalThis.fetch;
    const prevDg = process.env.DEEPGRAM_API_KEY;

    try {
      process.env.DEEPGRAM_API_KEY = 'test_dg_key';
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            results: {
              channels: [{ alternatives: [{ transcript: 'Emergency alert broadcast at noon.' }] }],
              utterances: [{ start: 2.0, transcript: 'Emergency alert broadcast at noon.' }],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;

      const res = await transcribeWithDeepgramFallback(Buffer.alloc(128, 1), 'audio/wav');
      if (!res) throw new Error('Expected Deepgram result');
      assert(res.hasSpeech === true && res.fullText.includes('Emergency alert'), 'Expected Deepgram transcript');
      assert(res.segments[0]?.timestamp === '00:02', `Expected 00:02 timestamp, got ${res.segments[0]?.timestamp}`);
    } finally {
      globalThis.fetch = origFetch;
      if (prevDg === undefined) delete process.env.DEEPGRAM_API_KEY;
      else process.env.DEEPGRAM_API_KEY = prevDg;
    }
  });

  await testCase('Gemini daily quota exhaustion sets cooldown and fails fast on subsequent calls', async () => {
    clearGeminiQuotaCooldownForTests();
    let callCount = 0;
    try {
      await generateWithModelFallback(async () => {
        callCount++;
        throw new Error(
          '{"error":{"code":429,"message":"You exceeded your current quota... generateRequestsPerDay retryDelay: 65s","status":"RESOURCE_EXHAUSTED"}}',
        );
      });
    } catch {
      // Expected
    }
    assert(callCount === 2, `Expected 1 primary + 1 fallback attempt before cooldown, got ${callCount}`);
    assert(isGeminiInCooldown(), 'Expected Gemini cooldown active after both models exhausted quota');

    let fastFailCount = 0;
    try {
      await generateWithModelFallback(async () => {
        fastFailCount++;
        return 'should-not-run';
      });
    } catch {
      // Expected fail-fast
    }
    assert(fastFailCount === 0, 'Expected zero network calls while in Gemini cooldown');
    clearGeminiQuotaCooldownForTests();
  });

  await testCase('FFmpeg image normalizer converts RGBA PNG into baseline sRGB JPEG & public UI hides technical diagnostics', async () => {
    const pngBuf = generateOddFormatPng();
    const norm = await normalizeImageForInlineInspection(pngBuf);
    assert(norm !== null && norm.mimeType === 'image/jpeg', 'Expected baseline JPEG output');
    assert(norm!.buffer[0] === 0xff && norm!.buffer[1] === 0xd8, 'Expected valid JPEG SOI magic bytes');

    const sanitized = sanitizePublicInvestigationDetail({
      investigation: {
        id: 1,
        userId: 1,
        modality: 'text',
        analysisStatus: 'partially_completed',
        analysisNotice: "We couldn't complete automated check right now using VirusTotal / Resemble AI.",
        title: 'Link Check',
        sourceUrl: 'https://example.com',
        inputContent: 'Example article text',
        fileMetadataJson: {
          fileName: 'Submitted Link',
          mimeType: 'text/uri-list',
          sizeBytes: 0,
          sha256: 'a'.repeat(64),
          urlSafetyCheck: {
            url: 'https://example.com',
            status: 'safe',
            summary: 'VirusTotal and Google Web Risk found no security threats.',
            note: 'Safe link status is separate from whether claims are true.',
          },
        },
        misinformationStatus: 'Insufficient evidence',
        misinformationSummary: 'No matching reports found.',
        mediaAuthenticityStatus: 'Not Applicable',
        mediaAuthenticitySummary: 'Text check.',
        modelName: 'gemini-3.5-flash-lite',
        modelStatus: 'configured',
        confidenceNote: null,
        limitationsNote: 'RESEMBLE_API_KEY and FACT_CHECK_KEY checked.',
        createdAt: new Date().toISOString(),
      },
      claims: [],
      evidence: [],
    });

    const html = renderToStaticMarkup(React.createElement(ProofExplanationView, { detail: sanitized }));
    assert(html.includes('Link Security Screening'), 'Expected Link Security Screening card in rendered output');
    assert(
      !html.includes('VirusTotal') &&
        !html.includes('Google Web Risk') &&
        !html.includes('Resemble') &&
        !html.includes('RESEMBLE_API_KEY') &&
        !html.includes('FACT_CHECK_KEY') &&
        !html.includes('gemini-3.5-flash-lite'),
      'No internal provider or model names may leak to public UI',
    );
  });

  console.log(`\nSummary: ${passed}/${total} tests passed.`);
  if (passed < total) process.exit(1);
}

runTests().catch((err) => {
  console.error('Fatal integration test error:', err);
  process.exit(1);
});

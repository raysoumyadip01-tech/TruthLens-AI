import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  runImageManipulationAdapter,
  runMediaModelAdapter,
  validateConfiguredMlEndpoint,
} from '../src/lib/ml-adapters.ts';
import { validateExternalHttpUrl } from '../src/middleware/security.ts';

const BASE_URL = process.env.TEST_APP_URL || 'http://localhost:3000';

function generateTestJpg(): Buffer {
  const tmp = path.join(os.tmpdir(), `comp_test_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=navy:s=320x240:duration=1 -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

async function runComprehensiveTests() {
  console.log('=== TruthLens AI Comprehensive Architecture & Multimodal Test Suite ===');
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

  // 1. /api/health honesty, all ML + External API endpoints, and Permissions-Policy camera=(self)
  await testCase('/api/health exposes all ML & external detector statuses honestly + camera=(self) header', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status}`);

    const permissionsPolicy = res.headers.get('permissions-policy') || '';
    if (!permissionsPolicy.includes('camera=(self)')) {
      throw new Error(`Expected Permissions-Policy to allow camera=(self), got "${permissionsPolicy}"`);
    }

    const json = await res.json();
    const envVars = new Set((json.mlModels || []).map((m: { endpointEnvVar: string }) => m.endpointEnvVar));
    const expectedVars = [
      'TEXT_ML_ENDPOINT',
      'IMAGE_ML_ENDPOINT',
      'IMAGE_MANIPULATION_ML_ENDPOINT',
      'VIDEO_ML_ENDPOINT',
      'AUDIO_ML_ENDPOINT',
      'SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET',
      'HIVE_API_KEY',
    ];
    for (const v of expectedVars) {
      if (!envVars.has(v)) {
        throw new Error(`Missing expected detector status summary in /api/health: ${v}`);
      }
    }
    if (
      typeof json.internalMlAllowed !== 'boolean' ||
      typeof json.sightengineConfigured !== 'boolean' ||
      typeof json.hiveConfigured !== 'boolean' ||
      typeof json.mlServiceTokenSet !== 'boolean'
    ) {
      throw new Error('Expected boolean capability flags (internalMlAllowed, sightengineConfigured, hiveConfigured, mlServiceTokenSet) in /api/health');
    }
  });

  // 2. ML Adapter Auth, Zod schema validation, malformed response handling, and SSRF isolation
  await testCase('ML adapter enforces Bearer token, validates Zod schema, flags malformed JSON, and keeps user URLs SSRF-strict', async () => {
    const prevAllowInternal = process.env.ALLOW_INTERNAL_ML_ENDPOINTS;
    const prevImageEndpoint = process.env.IMAGE_ML_ENDPOINT;
    const prevManipEndpoint = process.env.IMAGE_MANIPULATION_ML_ENDPOINT;
    const prevToken = process.env.ML_SERVICE_TOKEN;

    let mode: 'valid' | 'malformed' = 'valid';
    const expectedToken = 'truthlens-test-secret-token';

    const server = http.createServer((req, res) => {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${expectedToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Invalid ML service token' }));
        return;
      }

      if (mode === 'malformed') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ unexpected: true, missing_label: 'broken' }));
        return;
      }

      if (req.url === '/predict/image') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            label: 'Uncertain / Low Confidence',
            summary: 'TIGAS ViT test inference completed cleanly.',
            model_name: 'TruthLens TIGAS ViT-Base',
            status: 'configured',
            confidence_note: 'Experimental 565-image checkpoint score: 0.54',
            detectors: [
              {
                detector_id: 'tigas_vit',
                category: 'ai_generated',
                display_name: 'TIGAS ViT AI-Image Classifier',
                model_name: 'ViT-Base-Patch16-224 (TIGAS)',
                status: 'configured',
                label: 'Uncertain / Low Confidence',
                summary: 'Test prediction from ephemeral local service.',
                confidence_note: '0.54 probability (not calibrated)',
              },
            ],
          }),
        );
        return;
      }

      if (req.url === '/predict/image-manipulation') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            label: 'Suspicious Splicing Cue',
            summary: 'Manipulation localization completed.',
            model_name: 'Manipulation Localization UNet',
            status: 'configured',
            heatmap_data_url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            suspicious_regions: [{ x: 0.2, y: 0.25, width: 0.3, height: 0.25, label: 'High residual region', score: 0.78 }],
          }),
        );
        return;
      }

      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to bind ephemeral ML test server');
    }
    const base = `http://127.0.0.1:${address.port}`;

    try {
      // With ALLOW_INTERNAL_ML_ENDPOINTS unset/false, loopback endpoint must fail SSRF check
      delete process.env.ALLOW_INTERNAL_ML_ENDPOINTS;
      const blockedCheck = validateConfiguredMlEndpoint(`${base}/predict/image`);
      if (blockedCheck.valid) {
        throw new Error('Expected loopback ML endpoint to be rejected when ALLOW_INTERNAL_ML_ENDPOINTS is not true');
      }

      // Enable ALLOW_INTERNAL_ML_ENDPOINTS=true for configured ML env vars,
      // while user-supplied external URLs must STILL fail validateExternalHttpUrl!
      process.env.ALLOW_INTERNAL_ML_ENDPOINTS = 'true';
      const userSsrfCheck = validateExternalHttpUrl(`${base}/predict/image`);
      if (userSsrfCheck.valid) {
        throw new Error('SECURITY VIOLATION: validateExternalHttpUrl allowed loopback when ALLOW_INTERNAL_ML_ENDPOINTS=true');
      }

      process.env.IMAGE_ML_ENDPOINT = `${base}/predict/image`;
      process.env.IMAGE_MANIPULATION_ML_ENDPOINT = `${base}/predict/image-manipulation`;

      const dummyJpg = generateTestJpg();
      const meta = { fileName: 'test.jpg', mimeType: 'image/jpeg', sha256: 'abc123', detectedFormat: 'JPEG' };

      // Wrong token must fail closed cleanly
      process.env.ML_SERVICE_TOKEN = 'wrong-token';
      const unauthRes = await runMediaModelAdapter('image', dummyJpg, meta);
      if (unauthRes.configured || unauthRes.authenticityStatus !== 'Model unavailable') {
        throw new Error(`Expected Model unavailable on 401, got "${unauthRes.authenticityStatus}"`);
      }

      // Valid token must parse valid response + manipulation localization
      process.env.ML_SERVICE_TOKEN = expectedToken;
      const okImage = await runMediaModelAdapter('image', dummyJpg, meta);
      if (!okImage.configured || okImage.detectorResults[0]?.detectorId !== 'tigas_vit') {
        throw new Error(`Expected configured TIGAS ViT detector result, got: ${JSON.stringify(okImage)}`);
      }

      const okManip = await runImageManipulationAdapter(dummyJpg, meta);
      if (
        okManip.status !== 'configured' ||
        !okManip.heatmapDataUrl?.startsWith('data:image/png;base64,') ||
        !okManip.suspiciousRegions?.length
      ) {
        throw new Error(`Expected manipulation localization with heatmap & regions, got: ${JSON.stringify(okManip)}`);
      }

      // Malformed JSON must return 'Model response malformed'
      mode = 'malformed';
      const malformedRes = await runMediaModelAdapter('image', dummyJpg, meta);
      if (
        malformedRes.configured ||
        malformedRes.authenticityStatus !== 'Model response malformed' ||
        malformedRes.detectorResults[0]?.status !== 'malformed'
      ) {
        throw new Error(`Expected Model response malformed state, got: ${JSON.stringify(malformedRes)}`);
      }
    } finally {
      server.close();
      if (prevAllowInternal === undefined) delete process.env.ALLOW_INTERNAL_ML_ENDPOINTS;
      else process.env.ALLOW_INTERNAL_ML_ENDPOINTS = prevAllowInternal;
      if (prevImageEndpoint === undefined) delete process.env.IMAGE_ML_ENDPOINT;
      else process.env.IMAGE_ML_ENDPOINT = prevImageEndpoint;
      if (prevManipEndpoint === undefined) delete process.env.IMAGE_MANIPULATION_ML_ENDPOINT;
      else process.env.IMAGE_MANIPULATION_ML_ENDPOINT = prevManipEndpoint;
      if (prevToken === undefined) delete process.env.ML_SERVICE_TOKEN;
      else process.env.ML_SERVICE_TOKEN = prevToken;
    }
  });

  // 3. SSRF block on POST /api/demo/verify with loopback sourceUrl
  await testCase('POST /api/demo/verify blocks internal/loopback sourceUrl (SSRF protection)', async () => {
    const res = await fetch(`${BASE_URL}/api/demo/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'The Eiffel Tower is located in Paris, France.',
        sourceUrl: 'http://127.0.0.1:8000/secret',
      }),
    });
    if (res.status !== 400) {
      throw new Error(`Expected HTTP 400 for loopback sourceUrl, got ${res.status}`);
    }
    const errJson = await res.json();
    if (!errJson.error?.includes('Internal, loopback, or private network')) {
      throw new Error(`Expected explicit SSRF rejection error, got: ${JSON.stringify(errJson)}`);
    }
  });

  // 4. Live Text Verification returns sessionId and structured proof buckets
  await testCase('POST /api/demo/verify performs real claim verification with sessionId and proof buckets', async () => {
    const res = await fetch(`${BASE_URL}/api/demo/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Water boils at 100 degrees Celsius at standard sea-level atmospheric pressure.',
      }),
    });
    if (res.status !== 200) {
      const txt = await res.text();
      throw new Error(`Expected HTTP 200, got ${res.status}: ${txt}`);
    }
    const json = await res.json();
    if (!json.investigation?.sessionId || typeof json.investigation.sessionId !== 'string') {
      throw new Error('Expected non-empty sessionId on investigation');
    }
    const exp = json.investigation?.explanationJson;
    if (
      !exp ||
      typeof exp.plainVerdict !== 'string' ||
      !Array.isArray(exp.whyTrue) ||
      !Array.isArray(exp.whyFalse) ||
      !Array.isArray(exp.whySuspicious)
    ) {
      throw new Error('Expected plainVerdict, whyTrue, whyFalse, & whySuspicious in explanationJson');
    }
  });

  // 5. Image forensics separation + cross-modal mismatch never fabricates synthetic score
  await testCase('Image upload keeps AI-generated vs manipulation separated and cross-modal mismatch does not fabricate synthetic verdict', async () => {
    const validJpg = generateTestJpg();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validJpg)], { type: 'image/jpeg' }), 'navy-frame.jpg');
    form.append(
      'captionContext',
      'Live photo of a crowded Red Square parade in Moscow during snowy winter celebrations.',
    );

    const res = await fetch(`${BASE_URL}/api/demo/media/image`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) {
      const txt = await res.text();
      throw new Error(`Expected HTTP 200, got ${res.status}: ${txt}`);
    }
    const json = await res.json();
    const inv = json.investigation;
    const meta = inv.fileMetadataJson;

    if (!inv.sessionId || meta?.verifiedUpload !== true) {
      throw new Error('Expected sessionId and fileMetadataJson.verifiedUpload === true');
    }
    if (!meta?.sha256 || !/^[a-f0-9]{64}$/.test(meta.sha256)) {
      throw new Error(`Expected valid 64-char SHA-256 digest, got "${meta?.sha256}"`);
    }

    const detectors = meta?.detectorResults || [];
    const hasAiGen = detectors.some((d: { category: string }) => d.category === 'ai_generated');
    const hasManip = detectors.some((d: { category: string }) => d.category === 'manipulation');
    if (!hasAiGen || !hasManip) {
      throw new Error(`Expected separated ai_generated and manipulation detectors, got: ${JSON.stringify(detectors)}`);
    }

    // Without IMAGE_MANIPULATION_ML_ENDPOINT configured, heatmapDataUrl must stay null (never fake)
    const manipRec = detectors.find((d: { category: string }) => d.category === 'manipulation');
    if (manipRec?.status !== 'configured' && manipRec?.heatmapDataUrl) {
      throw new Error('Fake heatmapDataUrl was returned while manipulation model is not configured');
    }

    // Even with mismatched caption, unconfigured AI image detector must NOT claim "AI-Generated" or "Authentic"
    if (inv.modelStatus !== 'configured' && inv.mediaAuthenticityStatus !== 'Unable to verify') {
      throw new Error(
        `Unconfigured AI detector status corrupted by caption mismatch: "${inv.mediaAuthenticityStatus}"`,
      );
    }

    if (!meta?.crossModalAnalysis || !meta.crossModalAnalysis.status) {
      throw new Error('Expected crossModalAnalysis object in fileMetadataJson');
    }
  });

  // 6. Invalid image extension + valid audio signature rejection test
  await testCase('Corrupted spoofed MIME upload returns 400 Bad Request', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('MZ\x90\x00FAKE_EXE_PAYLOAD')], { type: 'image/png' }), 'spoof.png');
    const res = await fetch(`${BASE_URL}/api/demo/media/image`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 400) {
      throw new Error(`Expected 400 for non-PNG magic bytes, got ${res.status}`);
    }
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runComprehensiveTests().catch((e) => {
  console.error('Comprehensive test runner fatal error:', e);
  process.exit(1);
});

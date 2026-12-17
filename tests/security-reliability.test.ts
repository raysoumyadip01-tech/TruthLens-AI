import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AsyncJobManager,
  AsyncSemaphore,
  ConcurrencyBusyError,
  InFlightDeduplicator,
} from '../src/lib/concurrency.ts';
import { normalizeOverallVerdict } from '../src/lib/gemini.ts';
import {
  checkImageDimensions,
  isPrivateOrLoopbackIp,
  validateExternalHttpUrl,
  validateExternalHttpUrlAsync,
  validateUploadExtension,
} from '../src/middleware/security.ts';

const BASE_URL = process.env.TEST_APP_URL || 'http://127.0.0.1:3000';

function buildPngWithDimensions(width: number, height: number): Buffer {
  const buf = Buffer.alloc(32);
  // PNG magic header
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8); // IHDR length
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 2; // color type
  return buf;
}

async function runSecurityAndReliabilityTests() {
  console.log('=== TruthLens Security, Reliability & Accuracy Guardrail Test Suite ===');
  console.log(`Target: ${BASE_URL}`);

  let passed = 0;
  let total = 0;

  async function testCase(name: string, fn: () => void | Promise<void>) {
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

  // 1. SSRF IPv4, IPv6, IPv4-mapped IPv6, credentials & length checks
  await testCase('SSRF protection blocks IPv4-mapped IPv6, CGNAT, metadata, credentials, and loopback hosts', async () => {
    const blockedHosts = [
      '127.0.0.1',
      '10.2.3.4',
      '100.64.1.2',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.5',
      '::1',
      'fe80::1',
      'fd12:3456::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:a9fe:a9fe',
      'localhost',
      'metadata.google.internal',
    ];
    for (const host of blockedHosts) {
      assert.equal(isPrivateOrLoopbackIp(host), true, `Expected ${host} to be blocked as internal/private`);
    }
    assert.equal(isPrivateOrLoopbackIp('8.8.8.8'), false, 'Expected public IP 8.8.8.8 to be permitted');

    assert.equal(validateExternalHttpUrl('https://user:pass@example.com/news').valid, false, 'Must block URL credentials');
    assert.equal(validateExternalHttpUrl('file:///etc/passwd').valid, false, 'Must block file:// protocol');
    assert.equal(validateExternalHttpUrl('http://[::ffff:7f00:1]/secret').valid, false, 'Must block mapped IPv6 URL');
    assert.equal(validateExternalHttpUrl(`https://example.com/${'a'.repeat(2100)}`).valid, false, 'Must block >2048 char URLs');

    const asyncLoopback = await validateExternalHttpUrlAsync('http://localhost:3000/api/health');
    assert.equal(asyncLoopback.valid, false, 'Async URL check must block localhost');
  });

  // 2. Upload extension & image decompression bomb checks
  await testCase('Upload validators block executable extensions and oversized image header bombs', () => {
    for (const dangerous of ['evil.html', 'payload.svg', 'script.js', 'shell.php', 'run.exe', 'cmd.sh']) {
      assert.equal(validateUploadExtension(dangerous, 'image').valid, false, `Must reject ${dangerous}`);
    }
    assert.equal(validateUploadExtension('clip.mp4', 'image').valid, false, 'Must reject .mp4 on image upload');
    assert.equal(validateUploadExtension('photo.jpg', 'image').valid, true, 'Must allow .jpg on image upload');

    const bombPng = buildPngWithDimensions(20_000, 20_000);
    const bombCheck = checkImageDimensions(bombPng);
    assert.equal(bombCheck.valid, false, 'Must block 20000x20000 PNG decompression bomb');

    const normalPng = buildPngWithDimensions(640, 480);
    const normalCheck = checkImageDimensions(normalPng);
    assert.equal(normalCheck.valid, true, 'Must permit normal 640x480 PNG dimensions');
  });

  // 3. CORS spoofing rejection & security headers on live server
  await testCase('CORS blocks X-Forwarded-Host origin spoofing and responses emit hardened security headers', async () => {
    const spoofRes = await fetch(`${BASE_URL}/api/health`, {
      headers: {
        Origin: 'https://attacker.example',
        'X-Forwarded-Host': 'attacker.example',
      },
    });
    assert.equal(spoofRes.status, 403, `Expected 403 for spoofed origin/host, got ${spoofRes.status}`);

    const cleanRes = await fetch(`${BASE_URL}/api/health`);
    assert.equal(cleanRes.status, 200);
    assert.equal(cleanRes.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((cleanRes.headers.get('content-security-policy') || '').includes('frame-ancestors'));
    assert.ok((cleanRes.headers.get('cache-control') || '').includes('no-store'));
    assert.ok(Boolean(cleanRes.headers.get('x-request-id')), 'Expected X-Request-Id correlation header');
    assert.equal(cleanRes.headers.get('x-powered-by'), null, 'X-Powered-By header must be disabled');
  });

  // 4. Health liveness/readiness probes and Auth / IDOR protections
  await testCase('Health readiness endpoints behave cleanly and protected/job routes enforce auth & owner IDOR isolation', async () => {
    const liveRes = await fetch(`${BASE_URL}/api/health/live`);
    assert.equal(liveRes.status, 200);
    const liveJson = (await liveRes.json()) as { status?: string };
    assert.equal(liveJson.status, 'ok');

    const readyRes = await fetch(`${BASE_URL}/api/health/ready`);
    assert.ok(readyRes.status === 200 || readyRes.status === 503, `Expected 200 or 503, got ${readyRes.status}`);
    const readyJson = (await readyRes.json()) as {
      status?: string;
      checks?: { database?: string; mediaTools?: string; mediaQueue?: { maxConcurrent?: number } };
    };
    assert.ok(readyJson.checks?.database === 'ok' || readyJson.checks?.database === 'unavailable');
    assert.ok(readyJson.checks?.mediaTools === 'ok' || readyJson.checks?.mediaTools === 'unavailable');
    assert.equal(typeof readyJson.checks?.mediaQueue?.maxConcurrent, 'number');

    for (const [method, endpoint] of [
      ['GET', '/api/me'],
      ['GET', '/api/investigations'],
      ['POST', '/api/jobs/media/video'],
      ['GET', '/api/jobs/00000000-0000-0000-0000-000000000000'],
    ] as const) {
      const unauth = await fetch(`${BASE_URL}${endpoint}`, { method });
      assert.equal(unauth.status, 401, `Expected 401 for unauthenticated ${method} ${endpoint}, got ${unauth.status}`);
    }

    const jobs = new AsyncJobManager();
    const job = jobs.enqueue('owner-user-1', 'video', async () => ({ ok: true }));
    assert.ok(jobs.getForOwner(job.jobId, 'owner-user-1') !== null, 'Owner should access own job');
    assert.equal(jobs.getForOwner(job.jobId, 'attacker-user-2'), null, 'Different user must be denied job access');
  });

  // 5. Corrupted audio & video upload handling + non-blocking health responsiveness
  await testCase('Corrupted audio/video uploads return clean 400 errors and do not block /api/health/live', async () => {
    // Valid WAV header prefix with corrupted body so ffprobe rejects it cleanly
    const corruptWav = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WAVEfmt '),
      Buffer.from([0x10, 0x00, 0x00, 0x00, 0x99, 0x99, 0x00, 0x00]),
      Buffer.from('INVALID_AUDIO_STREAM_DATA'),
    ]);
    const wavForm = new FormData();
    wavForm.append('file', new Blob([corruptWav], { type: 'audio/wav' }), 'corrupt.wav');

    const corruptMp4 = Buffer.from('\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00CORRUPT_VIDEO_BODY');
    const mp4Form = new FormData();
    mp4Form.append('file', new Blob([corruptMp4], { type: 'video/mp4' }), 'corrupt.mp4');

    const healthStart = Date.now();
    const [audioRes, videoRes, healthRes] = await Promise.all([
      fetch(`${BASE_URL}/api/demo/media/audio`, { method: 'POST', body: wavForm }),
      fetch(`${BASE_URL}/api/demo/media/video`, { method: 'POST', body: mp4Form }),
      fetch(`${BASE_URL}/api/health/live`),
    ]);
    const healthElapsed = Date.now() - healthStart;

    assert.equal(audioRes.status, 400, `Expected 400 for corrupt WAV, got ${audioRes.status}`);
    assert.equal(videoRes.status, 400, `Expected 400 for corrupt MP4, got ${videoRes.status}`);
    assert.equal(healthRes.status, 200, 'Expected /api/health/live to stay 200');
    assert.ok(healthElapsed < 5000, `Health probe took too long under media rejection load: ${healthElapsed}ms`);
  });

  // 6. AsyncSemaphore backpressure & InFlightDeduplicator coalescing
  await testCase('AsyncSemaphore enforces concurrency/queue caps (503) and InFlightDeduplicator coalesces duplicates', async () => {
    const sem = new AsyncSemaphore(1, 1, 500);
    let releaseFirst!: () => void;
    const firstHold = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = sem.run(() => firstHold);
    const p2 = sem.run(async () => 'queued-ok');
    await assert.rejects(
      () => sem.run(async () => 'overflow'),
      (err: unknown) => err instanceof ConcurrencyBusyError && err.statusCode === 503,
      'Expected queue overflow to fail cleanly with ConcurrencyBusyError (503)',
    );
    releaseFirst();
    await p1;
    assert.equal(await p2, 'queued-ok');

    const dedupe = new InFlightDeduplicator();
    let invocations = 0;
    const key = dedupe.buildKey(['scan', 'u1', 'payload']);
    const [r1, r2, r3] = await Promise.all([
      dedupe.run(key, async () => {
        invocations += 1;
        await new Promise((r) => setTimeout(r, 30));
        return 'shared-result';
      }),
      dedupe.run(key, async () => {
        invocations += 1;
        return 'should-not-run';
      }),
      dedupe.run(key, async () => {
        invocations += 1;
        return 'should-not-run';
      }),
    ]);
    assert.equal(invocations, 1, 'Identical concurrent keys must coalesce to 1 execution');
    assert.equal(r1, 'shared-result');
    assert.equal(r2, 'shared-result');
    assert.equal(r3, 'shared-result');
  });

  // 7. Accuracy guardrails: verdict normalization against inconclusive/mixed evidence
  await testCase('normalizeOverallVerdict refuses Supported/Contradicted on inconclusive-only evidence and flags mixed evidence', () => {
    const verdictNoSources = normalizeOverallVerdict('Supported', [], false, false, []);
    assert.equal(verdictNoSources, 'Insufficient evidence');

    const verdictSearchFailed = normalizeOverallVerdict('Supported', [], false, true, []);
    assert.equal(verdictSearchFailed, 'Unable to verify');

    const verdictInconclusiveOnly = normalizeOverallVerdict(
      'Supported',
      [{ claimText: 'Test', verdict: 'Insufficient evidence', reasoning: 'None' }],
      true,
      false,
      [{ stance: 'inconclusive' }, { stance: 'inconclusive' }],
    );
    assert.equal(verdictInconclusiveOnly, 'Insufficient evidence');

    const verdictMixed = normalizeOverallVerdict(
      'Supported',
      [{ claimText: 'Test', verdict: 'Partially supported', reasoning: 'Mixed' }],
      true,
      false,
      [{ stance: 'supporting' }, { stance: 'contradicting' }],
    );
    assert.equal(verdictMixed, 'Partially supported');
  });

  // 8. Static check for Python ML service resource bounds & path containment
  await testCase('Python ML service retains resource limits, fail-closed token config, and path containment', () => {
    const mainPy = fs.readFileSync(path.resolve('ml_service/app/main.py'), 'utf8');
    const vitPy = fs.readFileSync(path.resolve('ml_service/app/detectors/image_tigas_vit.py'), 'utf8');
    const manipPy = fs.readFileSync(path.resolve('ml_service/app/detectors/image_manipulation.py'), 'utf8');
    const audioPy = fs.readFileSync(path.resolve('ml_service/app/detectors/audio_antispoof.py'), 'utf8');
    const videoPy = fs.readFileSync(path.resolve('ml_service/app/detectors/video_deepfake.py'), 'utf8');

    assert.ok(mainPy.includes('ML_REQUIRE_TOKEN'), 'Missing ML_REQUIRE_TOKEN check in ml_service/app/main.py');
    assert.ok(
      mainPy.includes('max_length=42_000_000') && mainPy.includes('31 * 1024 * 1024'),
      'Missing base64 / decoded byte limit in ml_service/app/main.py',
    );
    assert.ok(vitPy.includes('MAX_IMAGE_PIXELS'), 'Missing PIL MAX_IMAGE_PIXELS in image_tigas_vit.py');
    assert.ok(manipPy.includes('os.path.realpath'), 'Missing realpath containment check in image_manipulation.py');
    assert.ok(audioPy.includes('"-t"') && audioPy.includes('"120"'), 'Missing ffmpeg duration limit in audio_antispoof.py');
    assert.ok(videoPy.includes('cap.release()'), 'Missing guaranteed OpenCV cap.release() in video_deepfake.py');
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runSecurityAndReliabilityTests().catch((err) => {
  console.error('Security & reliability test suite fatal error:', err);
  process.exit(1);
});

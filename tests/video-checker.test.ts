import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const BASE_URL = process.env.TEST_APP_URL || 'http://localhost:3000';

function generateTestMp4(durationSec = 2): Buffer {
  const tmp = path.join(os.tmpdir(), `test_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`);
  try {
    execSync(
      `ffmpeg -y -f lavfi -i testsrc=duration=${durationSec}:size=320x240:rate=10 -c:v libx264 -pix_fmt yuv420p "${tmp}"`,
      { stdio: 'ignore' },
    );
    const buf = fs.readFileSync(tmp);
    return buf;
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

async function runTests() {
  console.log('=== TruthLens AI Video Checker Backend Test Suite ===');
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

  // 1. Missing upload test
  await testCase('Missing upload returns 400 with "No video provided. Upload a video to begin."', async () => {
    const form = new FormData();
    const res = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 400) {
      throw new Error(`Expected HTTP 400 but got ${res.status}`);
    }
    const json = await res.json();
    if (json.error !== 'No video provided. Upload a video to begin.') {
      throw new Error(`Unexpected error message: "${json.error}"`);
    }
  });

  // 2. Invalid upload test (random corrupted buffer)
  await testCase('Invalid/corrupt video upload returns 400 without producing analysis', async () => {
    const junkBuffer = Buffer.from('NOT A REAL VIDEO AT ALL 1234567890 CORRUPT DATA');
    const form = new FormData();
    form.append('file', new Blob([junkBuffer], { type: 'video/mp4' }), 'corrupt.mp4');

    const res = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 400) {
      throw new Error(`Expected HTTP 400 but got ${res.status}`);
    }
    const json = await res.json();
    if (!json.error || !json.error.includes('Invalid or unplayable video file')) {
      throw new Error(`Expected invalid video error message, got: "${json.error}"`);
    }
  });

  // 3. Valid video upload: checks separate assessments & model not configured status
  const validMp4 = generateTestMp4(2);
  await testCase('Valid video upload extracts real frames and reports clean "Unable to verify" status', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validMp4)], { type: 'video/mp4' }), 'sample.mp4');

    const res = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) {
      const err = await res.text();
      throw new Error(`Expected HTTP 200, got ${res.status}: ${err}`);
    }
    const json = await res.json();
    const inv = json.investigation;
    if (inv.modality !== 'video') throw new Error(`Expected modality "video", got ${inv.modality}`);
    if (inv.mediaAuthenticityStatus !== 'Unable to verify') {
      throw new Error(`Expected status "Unable to verify", got "${inv.mediaAuthenticityStatus}"`);
    }
    if (inv.modelStatus !== 'unavailable') {
      throw new Error(`Expected modelStatus "unavailable", got "${inv.modelStatus}"`);
    }
    const serialized = JSON.stringify(json);
    if (/Model Not Connected|Model not configured|API Not Configured|Endpoint Missing|Python Service Unavailable|VIDEO_ML_ENDPOINT|TIGAS/i.test(serialized)) {
      throw new Error(`Forbidden developer text leaked into video response: ${serialized.slice(0, 300)}`);
    }
    if (inv.confidenceNote !== null) {
      throw new Error(`Expected confidenceNote to be null when unconfigured, got "${inv.confidenceNote}"`);
    }
    const frames = inv.fileMetadataJson?.keyFrames;
    if (!frames || frames.length === 0) {
      throw new Error('Expected real extracted key frames in fileMetadataJson');
    }
    if (!frames[0].timestamp || !frames[0].dataUrl.startsWith('data:image/jpeg;base64,')) {
      throw new Error('Frames do not contain valid timestamp or JPEG base64');
    }
  });

  // 4. Stale/tampered client frames test
  await testCase('Server extracts real frames from uploaded buffer and ignores stale/mismatched client frames', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validMp4)], { type: 'video/mp4' }), 'fresh.mp4');
    // Send fake client keyFramesJson with timestamp 99:99
    form.append('keyFramesJson', JSON.stringify([
      { timestamp: '99:99', dataUrl: 'data:image/jpeg;base64,STALE_FAKE' },
    ]));

    const res = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const timestamps = (json.investigation.fileMetadataJson?.keyFrames || []).map((f: { timestamp: string }) => f.timestamp);
    if (timestamps.includes('99:99')) {
      throw new Error('Server accepted spoofed/stale timestamp 99:99 instead of real extracted video frames');
    }
    if (!timestamps.some((t: string) => t === '00:00' || t === '00:01')) {
      throw new Error(`Expected real stream timestamps within 0-2s, got: ${JSON.stringify(timestamps)}`);
    }
  });

  // 5. User question caption test: "Is this AI-generated?"
  await testCase('User question caption ("Is this AI-generated?") is NOT treated as a factual claim', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validMp4)], { type: 'video/mp4' }), 'question-test.mp4');
    form.append('captionContext', 'Is this AI-generated?');

    const res = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.claims.length > 0) {
      throw new Error(`Expected zero factual claims for question caption, got: ${JSON.stringify(json.claims)}`);
    }
    if (json.evidence.length > 0) {
      const titles = json.evidence.map((e: { sourceName: string }) => e.sourceName);
      throw new Error(`Expected zero proof sources for user question, got: ${JSON.stringify(titles)}`);
    }
    if (json.investigation.misinformationStatus !== 'Not Evaluated') {
      throw new Error(`Expected misinformationStatus "Not Evaluated", got "${json.investigation.misinformationStatus}"`);
    }
  });

  // 6. User question caption test: "Is this from a movie?"
  await testCase('Movie inquiry ("Is this from a movie?") is handled as film identification, not news claim', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validMp4)], { type: 'video/mp4' }), 'movie-query.mp4');
    form.append('captionContext', 'Is this from a movie?');

    const res = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.claims.length > 0) {
      throw new Error(`Expected zero claims for movie query, got: ${JSON.stringify(json.claims)}`);
    }
    // Check film source identification property & unverified match phrasing
    const filmId = json.investigation.fileMetadataJson?.filmSourceIdentification;
    if (!filmId || typeof filmId.notes !== 'string') {
      throw new Error('Expected filmSourceIdentification in fileMetadataJson');
    }
    if (
      !filmId.notes.includes('Film/source not identified') &&
      !filmId.notes.includes('resemblance') &&
      !filmId.notes.includes('cannot be verified') &&
      !filmId.notes.includes('test pattern') &&
      !filmId.notes.includes('temporarily busy')
    ) {
      throw new Error(`Expected cautious film identification notes, got: "${filmId.notes}"`);
    }

    // Check cautious visual analysis phrasing
    const findings = json.investigation.fileMetadataJson?.manipulationFindings || [];
    const hasCautiousPhrase = findings.some((f: string) =>
      (f.includes('No obvious manipulation artifacts were observed') && f.includes('does not establish')) ||
      f.includes('sampled video frames') ||
      f.includes('temporarily busy')
    );
    if (!hasCautiousPhrase) {
      throw new Error(`Expected cautious manipulation finding phrasing, got: ${JSON.stringify(findings)}`);
    }
  });

  // 7. Unrelated claim / no relevant sources test
  await testCase('Unsubstantiated claim with no relevant sources does NOT inject generic Wikipedia articles', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validMp4)], { type: 'video/mp4' }), 'submarine.mp4');
    form.append('captionContext', 'An ancient 500-year-old submarine was discovered under the Sahara Desert in 2026.');

    const res = await fetch(`${BASE_URL}/api/demo/media/video`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    for (const ev of json.evidence) {
      const name = (ev.sourceName || '').toLowerCase();
      if (name.includes('video clip') || name.includes('music video') || name.includes('short film')) {
        throw new Error(`Forbidden generic Wikipedia overview returned: "${ev.sourceName}"`);
      }
    }
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch((e) => {
  console.error('Test runner fatal error:', e);
  process.exit(1);
});

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const BASE_URL = process.env.TEST_APP_URL || 'http://localhost:3000';

function generateTestJpg(): Buffer {
  const tmp = path.join(os.tmpdir(), `test_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=blue:s=320x240:duration=1 -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateTestWav(): Buffer {
  const tmp = path.join(os.tmpdir(), `test_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`);
  try {
    execSync(
      `ffmpeg -y -f lavfi -i sine=frequency=440:duration=1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

async function runMediaTests() {
  console.log('=== TruthLens AI Image & Audio Checker Backend Test Suite ===');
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

  // 1. Image: Missing upload
  await testCase('Image missing upload returns 400', async () => {
    const form = new FormData();
    const res = await fetch(`${BASE_URL}/api/demo/media/image`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 400) throw new Error(`Expected 400, got ${res.status}`);
  });

  // 2. Image: Corrupt upload
  await testCase('Image corrupt upload returns 400', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' }), 'bad.jpg');
    const res = await fetch(`${BASE_URL}/api/demo/media/image`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 400) throw new Error(`Expected 400, got ${res.status}`);
  });

  // 3. Image: Valid upload without caption does not request news headline
  const validJpg = generateTestJpg();
  await testCase('Valid image upload without caption shows image-specific advice and no headline request', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validJpg)], { type: 'image/jpeg' }), 'sample.jpg');

    const res = await fetch(`${BASE_URL}/api/demo/media/image`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) {
      const err = await res.text();
      throw new Error(`Expected 200, got ${res.status}: ${err}`);
    }
    const json = await res.json();
    if (json.investigation.modality !== 'image') throw new Error('Expected modality image');
    const advice = json.investigation.explanationJson?.nextStepAdvice || '';
    if (advice.includes('enter the specific headline') || advice.includes('fact-check a specific news story')) {
      throw new Error(`Unexpected headline request in advice: "${advice}"`);
    }
    if (
      !advice.includes('Visual inspection findings') &&
      !advice.includes('cryptographic fingerprints') &&
      !advice.includes('Visual inspection observations') &&
      !advice.includes('Add the caption, headline')
    ) {
      throw new Error(`Expected image-specific next step advice, got: "${advice}"`);
    }
  });

  // 4. Image: Valid upload with caption
  await testCase('Valid image upload with caption performs verification', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validJpg)], { type: 'image/jpeg' }), 'sample.jpg');
    form.append('captionContext', 'NASA confirmed in an official 2024 press release that Earth will experience six consecutive days of total darkness in December.');

    const res = await fetch(`${BASE_URL}/api/demo/media/image`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) {
      const err = await res.text();
      throw new Error(`Expected 200, got ${res.status}: ${err}`);
    }
    const json = await res.json();
    if (json.investigation.modality !== 'image') throw new Error('Expected modality image');
  });

  // 4. Audio: Missing upload
  await testCase('Audio missing upload returns 400', async () => {
    const form = new FormData();
    const res = await fetch(`${BASE_URL}/api/demo/media/audio`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 400) throw new Error(`Expected 400, got ${res.status}`);
  });

  // 5. Audio: Valid upload
  const validWav = generateTestWav();
  await testCase('Valid audio upload returns 200 and transcript/findings', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(validWav)], { type: 'audio/wav' }), 'sample.wav');

    const res = await fetch(`${BASE_URL}/api/demo/media/audio`, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 200) {
      const err = await res.text();
      throw new Error(`Expected 200, got ${res.status}: ${err}`);
    }
    const json = await res.json();
    if (json.investigation.modality !== 'audio') throw new Error('Expected modality audio');
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) process.exit(1);
}

runMediaTests().catch((e) => {
  console.error('Test runner fatal error:', e);
  process.exit(1);
});

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  analyzeAudioSignals,
  analyzeImageSignals,
  analyzeVideoSignals,
} from '../src/lib/forensic-signals.ts';
import {
  getAdminDiagnosticsPayload,
  mapSignalAnalysisToDiagnostic,
  recordDiagnosticRun,
} from '../src/lib/admin-diagnostics.ts';
import { buildDemoReportMarkdown } from '../src/lib/demo-store.ts';
import { runCrossModalVerification } from '../src/lib/cross-modal.ts';
import { isAdminPrincipal } from '../src/middleware/auth.ts';
import { ProofExplanationView } from '../src/components/ProofExplanationView.tsx';
import type { InvestigationDetail } from '../src/types/truthlens.ts';

const BASE_URL = process.env.TEST_APP_URL || 'http://localhost:3000';

const FORBIDDEN_PUBLIC_STRINGS = [
  'Model Not Connected',
  'Model not configured',
  'API Not Configured',
  'Endpoint Missing',
  'Detector Not Available',
  'Python Service Unavailable',
  'not_configured',
  'TIGAS',
  'Sightengine',
  'Hive AI',
  'Resemble Detect',
  'SHA-256',
  'Check Coverage',
  'IMAGE_ML_ENDPOINT',
  'VIDEO_ML_ENDPOINT',
  'AUDIO_ML_ENDPOINT',
  'GEMINI_API_KEY',
  'TAVILY_API_KEY',
  'SIGHTENGINE_API_USER',
  'HIVE_API_KEY',
  'RESEMBLE_DETECT_API_KEY',
  'RESEMBLE_API_KEY',
  'FACT_CHECK_KEY',
  'VIRUSTOTAL_API_KEY',
  'GOOGLE_WEB_RISK',
  'DEEPGRAM_API_KEY',
  'ELEVENLABS_API_KEY',
  'VirusTotal',
  'Google Web Risk',
  'Deepgram',
  'ElevenLabs',
  'Resemble AI',
];

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

function assertZeroTechnicalLeaks(payloadText: string, contextLabel: string) {
  for (const forbidden of FORBIDDEN_PUBLIC_STRINGS) {
    if (payloadText.toLowerCase().includes(forbidden.toLowerCase())) {
      throw new Error(
        `[${contextLabel}] Forbidden developer/technical string leaked to public output: "${forbidden}"`,
      );
    }
  }
}

function makeTempPath(ext: string): string {
  return path.join(os.tmpdir(), `audit_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`);
}

function generateCleanNaturalPhotoJpg(): Buffer {
  const tmp = makeTempPath('jpg');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=#557799:s=320x240:duration=1 -vf "eq=brightness=0.02" -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateFilteredCroppedPhotoJpg(): Buffer {
  const tmp = makeTempPath('jpg');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i testsrc=duration=1:size=400x300:rate=1 -vf "crop=300:220:40:30,eq=contrast=1.2:saturation=1.35:brightness=0.04,scale=320:240" -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateLocalizedCompositeJpg(): Buffer {
  const tmpBase = makeTempPath('jpg');
  const tmpPatch = makeTempPath('jpg');
  const tmpOut = makeTempPath('jpg');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=#404040:s=320x240:duration=1 -q:v 25 -frames:v 1 "${tmpBase}"`,
      { stdio: 'ignore' },
    );
    execSync(
      `ffmpeg -y -f lavfi -i testsrc=duration=1:size=100x100:rate=1 -vf "drawgrid=w=8:h=8:t=4:c=yellow" -q:v 2 -frames:v 1 "${tmpPatch}"`,
      { stdio: 'ignore' },
    );
    execSync(
      `ffmpeg -y -i "${tmpBase}" -i "${tmpPatch}" -filter_complex "[0:v][1:v]overlay=64:64" -q:v 4 -frames:v 1 "${tmpOut}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmpOut);
  } finally {
    for (const p of [tmpBase, tmpPatch, tmpOut]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
  }
}

function generateNewsScreenshotPng(): Buffer {
  const tmp = makeTempPath('png');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=#ffffff:s=800x480:duration=1 -vf "drawbox=x=0:y=0:w=800:h=68:color=#b80000:t=fill,drawtext=text='GLOBAL NEWS':fontcolor=white:fontsize=30:x=24:y=18,drawtext=text='Water boils at 100 degrees Celsius at standard pressure':fontcolor=black:fontsize=24:x=24:y=130,drawtext=text='Published 12 Oct 2024':fontcolor=#444444:fontsize=16:x=24:y=180" -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateNormalMp4(filter?: string): Buffer {
  const tmp = makeTempPath('mp4');
  try {
    const vf = filter ? `-vf "${filter}"` : '';
    execSync(
      `ffmpeg -y -f lavfi -i testsrc=duration=2:size=320x240:rate=10 -f lavfi -i sine=frequency=440:duration=2 ${vf} -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateCutManipulatedMp4(): Buffer {
  const tmpA = makeTempPath('mp4');
  const tmpB = makeTempPath('mp4');
  const tmpOut = makeTempPath('mp4');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=#081c3a:s=320x240:duration=1:rate=10 -c:v libx264 -pix_fmt yuv420p "${tmpA}"`,
      { stdio: 'ignore' },
    );
    execSync(
      `ffmpeg -y -f lavfi -i color=c=#f8f0d8:s=320x240:duration=1:rate=10 -vf "drawgrid=w=16:h=16:t=2:c=crimson" -c:v libx264 -pix_fmt yuv420p "${tmpB}"`,
      { stdio: 'ignore' },
    );
    execSync(
      `ffmpeg -y -i "${tmpA}" -i "${tmpB}" -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0" -c:v libx264 -pix_fmt yuv420p "${tmpOut}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmpOut);
  } finally {
    for (const p of [tmpA, tmpB, tmpOut]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
  }
}

function generateToneWav(freq = 440, duration = 2): Buffer {
  const tmp = makeTempPath('wav');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i "sine=frequency=${freq}:duration=${duration}" -ar 16000 -ac 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateClippedNoisyWav(): Buffer {
  const tmp = makeTempPath('wav');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i "sine=frequency=300:duration=2,volume=10.0" -ar 16000 -ac 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateSplicedJumpWav(): Buffer {
  const tmp = makeTempPath('wav');
  try {
    execSync(
      `ffmpeg -y -f lavfi -i "sine=frequency=220:duration=1,volume=0.05" -f lavfi -i "sine=frequency=880:duration=1,volume=0.95" -filter_complex "[0:a][1:a]concat=n=2:v=0:a=1" -ar 16000 -ac 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateSilentWav(durationSec = 2): Buffer {
  const sampleRate = 16000;
  const numSamples = sampleRate * durationSec;
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

async function postMedia(modality: 'image' | 'video' | 'audio', buf: Buffer, filename: string, mime: string, caption?: string) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buf)], { type: mime }), filename);
  if (caption) form.append('captionContext', caption);
  return fetch(`${BASE_URL}/api/demo/media/${modality}`, {
    method: 'POST',
    body: form,
  });
}

async function runAuditTests() {
  console.log('=== TruthLens End-to-End Detection, Public Zero-Leak & Admin RBAC Audit ===');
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

  // A. Direct signal-processing unit checks (Image ELA, Video Temporal Cuts, Audio PCM Windows)
  await testCase('Signal checks avoid false tampering on normal/filtered photos and catch localized composites, video cuts, clipped/spliced/silent audio', async () => {
    const cleanImg = await analyzeImageSignals(generateCleanNaturalPhotoJpg());
    assert(cleanImg.executed, 'Clean image signal check should execute');
    assert(!cleanImg.localizedAnomalyDetected, 'Clean gradient photo must NOT trigger localized manipulation');

    const filteredImg = await analyzeImageSignals(generateFilteredCroppedPhotoJpg());
    assert(filteredImg.executed, 'Filtered/cropped image signal check should execute');
    assert(!filteredImg.localizedAnomalyDetected, 'Filtered/cropped image must NOT trigger localized manipulation');

    const compositeImg = await analyzeImageSignals(generateLocalizedCompositeJpg());
    assert(compositeImg.executed, 'Composite image signal check should execute');
    assert(compositeImg.localizedAnomalyDetected && compositeImg.suspiciousRegions.length > 0, 'Localized noisy patch composite should flag suspicious region');

    const cutVid = await analyzeVideoSignals(generateCutManipulatedMp4());
    assert(cutVid.executed && cutVid.sampledFrameCount >= 2, 'Cut video signal check should sample frames');
    assert(cutVid.abruptTransitions.length >= 1, 'Sharp frame cut must record abrupt transition timestamp');

    const clippedAud = await analyzeAudioSignals(generateClippedNoisyWav());
    assert(clippedAud.executed && clippedAud.clippingRatio > 0.05, `Clipped audio should record clipping ratio (${clippedAud.clippingRatio})`);

    const splicedAud = await analyzeAudioSignals(generateSplicedJumpWav());
    assert(splicedAud.executed && splicedAud.discontinuityDetected && splicedAud.suspiciousTimestamps.length > 0, 'Spliced audio jump should detect discontinuity window');

    const silentAud = await analyzeAudioSignals(generateSilentWav(2));
    assert(silentAud.executed && silentAud.isSilent, 'Silent WAV must be marked silent');
  });

  // B. Cross-Modal consistency strictly separated from Media Authenticity & speaker identity
  await testCase('Cross-modal consistency separates content consistency from authenticity and never invents speaker identity', async () => {
    const cm = await runCrossModalVerification({
      modality: 'audio',
      captionContext: 'President Lincoln speaks about climate science in 2026.',
      transcriptText: 'Welcome everyone, today we are discussing local community parks.',
    });
    assert(!cm.summary.includes('verified as authentic'), 'Cross-modal analysis must never claim authenticity');
    assert(
      cm.note.toLowerCase().includes('separately from media authenticity') ||
        cm.note.toLowerCase().includes('does not verify media authenticity'),
      `Expected explicit separation caution in note, got: ${cm.note}`,
    );
  });

  // C. Admin RBAC & Diagnostics Isolation
  await testCase('Admin diagnostics endpoint enforces 401/403 RBAC and contains full internal telemetry', async () => {
    const unauth = await fetch(`${BASE_URL}/api/admin/diagnostics`);
    assert(unauth.status === 401, `Expected 401 for unauthenticated /api/admin/diagnostics, got ${unauth.status}`);

    const nonAdminAllowed = isAdminPrincipal(
      { uid: 'user_123', email: 'viewer@example.com', email_verified: true } as never,
      'user',
    );
    assert(!nonAdminAllowed, 'Non-admin user must be denied admin access');

    const adminAllowed = isAdminPrincipal(
      { uid: 'admin_123', email: 'admin@example.com', email_verified: true } as never,
      'admin',
    );
    assert(adminAllowed, 'Admin role must be allowed');

    const sig = await analyzeImageSignals(generateCleanNaturalPhotoJpg());
    recordDiagnosticRun({
      sessionId: 'diag_audit_test',
      timestamp: new Date().toISOString(),
      modality: 'image',
      totalDurationMs: 12,
      detectors: [mapSignalAnalysisToDiagnostic('image', sig)],
      notes: ['audit=ok'],
    });
    const payload = getAdminDiagnosticsPayload({
      databaseOk: true,
      ffmpegOk: true,
      mediaQueue: { active: 0, queued: 0, maxConcurrent: 2, maxQueue: 8 },
    });
    assert(Array.isArray(payload.configuredModels) && payload.configuredModels.length >= 5, 'Admin diagnostics should list internal ML configs');
    assert(payload.recentRuns.some((r) => r.sessionId === 'diag_audit_test'), 'Admin diagnostics should capture recorded run');
  });

  // D. All 16 End-to-End Realistic Upload Scenarios + Zero-Leak UI/Markdown Audit
  await testCase('16 realistic image/video/audio scenarios pass end-to-end with zero developer jargon leaks in API, Markdown export, or UI', async () => {
    // 1. Clean photo
    const r1 = await postMedia('image', generateCleanNaturalPhotoJpg(), 'clean_photo.jpg', 'image/jpeg');
    assert(r1.status === 200, `Clean photo failed: ${r1.status}`);
    const j1 = (await r1.json()) as InvestigationDetail;
    assertZeroTechnicalLeaks(JSON.stringify(j1), '1. Clean Photo');
    assertZeroTechnicalLeaks(buildDemoReportMarkdown(j1), '1. Clean Photo Markdown');
    assertZeroTechnicalLeaks(renderToStaticMarkup(React.createElement(ProofExplanationView, { detail: j1 })), '1. Clean Photo UI');

    // 2. Synthetic C2PA-declared AI image
    const cleanForC2pa = generateCleanNaturalPhotoJpg();
    const c2paBuf = Buffer.concat([
      cleanForC2pa.subarray(0, 40),
      Buffer.from('jumbc2pa.claimc2pa.signatureAdobe FireflytrainedAlgorithmicMedia', 'latin1'),
      cleanForC2pa.subarray(40),
    ]);
    const r2 = await postMedia('image', c2paBuf, 'c2pa_ai.jpg', 'image/jpeg');
    assert(r2.status === 200, `C2PA AI image failed: ${r2.status}`);
    const j2 = (await r2.json()) as InvestigationDetail;
    assert(j2.investigation.mediaAuthenticityStatus === 'Indicators detected', `Expected Indicators detected on C2PA AI image, got ${j2.investigation.mediaAuthenticityStatus}`);
    assertZeroTechnicalLeaks(JSON.stringify(j2), '2. C2PA AI Image');

    // 3. Filtered / cropped photo (must NOT falsely trigger manipulation alert)
    const r3 = await postMedia('image', generateFilteredCroppedPhotoJpg(), 'filtered_crop.jpg', 'image/jpeg');
    assert(r3.status === 200, `Filtered/cropped photo failed: ${r3.status}`);
    const j3 = (await r3.json()) as InvestigationDetail;
    assert(j3.investigation.mediaAuthenticityStatus !== 'Indicators detected', `Filtered/cropped photo should not falsely trigger tampering indicators, got: ${j3.investigation.mediaAuthenticityStatus}`);
    assertZeroTechnicalLeaks(JSON.stringify(j3), '3. Filtered/Cropped Photo');

    // 4. Localized edited/composited photo
    const r4 = await postMedia('image', generateLocalizedCompositeJpg(), 'composite_patch.jpg', 'image/jpeg');
    assert(r4.status === 200, `Composite image failed: ${r4.status}`);
    const j4 = (await r4.json()) as InvestigationDetail;
    assert(j4.investigation.mediaAuthenticityStatus === 'Indicators detected', `Expected localized composite to flag Indicators detected, got ${j4.investigation.mediaAuthenticityStatus}`);
    assertZeroTechnicalLeaks(JSON.stringify(j4), '4. Localized Composite Photo');

    // 5. News screenshot PNG
    const r5 = await postMedia('image', generateNewsScreenshotPng(), 'news_shot.png', 'image/png', 'Water boils at 100 degrees Celsius at standard pressure.');
    assert(r5.status === 200, `News screenshot failed: ${r5.status}`);
    const j5 = (await r5.json()) as InvestigationDetail;
    assertZeroTechnicalLeaks(JSON.stringify(j5), '5. News Screenshot');
    assertZeroTechnicalLeaks(renderToStaticMarkup(React.createElement(ProofExplanationView, { detail: j5 })), '5. News Screenshot UI');

    // 6. Corrupt image -> 400
    const r6 = await postMedia('image', Buffer.from('CORRUPT_IMAGE_DATA'), 'bad.jpg', 'image/jpeg');
    assert(r6.status === 400, `Expected 400 for corrupt image, got ${r6.status}`);

    // 7. Normal video
    const r7 = await postMedia('video', generateNormalMp4(), 'normal.mp4', 'video/mp4');
    assert(r7.status === 200, `Normal video failed: ${r7.status}`);
    const j7 = (await r7.json()) as InvestigationDetail;
    assertZeroTechnicalLeaks(JSON.stringify(j7), '7. Normal Video');
    assertZeroTechnicalLeaks(renderToStaticMarkup(React.createElement(ProofExplanationView, { detail: j7 })), '7. Normal Video UI');

    // 8. Cut / manipulated video
    const r8 = await postMedia('video', generateCutManipulatedMp4(), 'cut_scene.mp4', 'video/mp4');
    assert(r8.status === 200, `Cut video failed: ${r8.status}`);
    const j8 = (await r8.json()) as InvestigationDetail;
    assert(
      (j8.investigation.fileMetadataJson?.manipulationFindings || []).some((f) => f.includes('00:01') || f.includes('visual jump')),
      'Cut video should note abrupt visual jump or timestamp',
    );
    assertZeroTechnicalLeaks(JSON.stringify(j8), '8. Cut Video');

    // 9. Filtered video
    const r9 = await postMedia('video', generateNormalMp4('eq=contrast=1.15:saturation=1.25'), 'filtered.mp4', 'video/mp4');
    assert(r9.status === 200, `Filtered video failed: ${r9.status}`);
    const j9 = (await r9.json()) as InvestigationDetail;
    assert(j9.investigation.mediaAuthenticityStatus === 'Unable to verify', `Filtered video should honestly report Unable to verify, got ${j9.investigation.mediaAuthenticityStatus}`);
    assertZeroTechnicalLeaks(JSON.stringify(j9), '9. Filtered Video');

    // 10. Video with caption consistency check (separated from authenticity)
    const r10 = await postMedia('video', generateNormalMp4(), 'captioned.mp4', 'video/mp4', 'Press briefing announcing new bridge opening.');
    assert(r10.status === 200, `Captioned video failed: ${r10.status}`);
    const j10 = (await r10.json()) as InvestigationDetail;
    assert(Boolean(j10.investigation.fileMetadataJson?.crossModalAnalysis), 'Expected crossModalAnalysis on captioned video');
    assertZeroTechnicalLeaks(JSON.stringify(j10), '10. Captioned Video');

    // 11. Corrupt video -> 400
    const r11 = await postMedia('video', Buffer.from('BAD_VIDEO_BYTES'), 'bad.mp4', 'video/mp4');
    assert(r11.status === 400, `Expected 400 for corrupt video, got ${r11.status}`);

    // 12. Normal WAV audio
    const r12 = await postMedia('audio', generateToneWav(440, 2), 'tone.wav', 'audio/wav');
    assert(r12.status === 200, `Normal audio failed: ${r12.status}`);
    const j12 = (await r12.json()) as InvestigationDetail;
    assertZeroTechnicalLeaks(JSON.stringify(j12), '12. Normal Audio');

    // 13. Noisy / clipped audio
    const r13 = await postMedia('audio', generateClippedNoisyWav(), 'clipped.wav', 'audio/wav');
    assert(r13.status === 200, `Clipped audio failed: ${r13.status}`);
    const j13 = (await r13.json()) as InvestigationDetail;
    assert(j13.investigation.mediaAuthenticityStatus === 'Unable to verify', 'Clipped audio must not falsely claim synthetic voice');
    assertZeroTechnicalLeaks(JSON.stringify(j13), '13. Clipped Audio');

    // 14. Spliced audio discontinuity
    const r14 = await postMedia('audio', generateSplicedJumpWav(), 'spliced.wav', 'audio/wav');
    assert(r14.status === 200, `Spliced audio failed: ${r14.status}`);
    const j14 = (await r14.json()) as InvestigationDetail;
    assertZeroTechnicalLeaks(JSON.stringify(j14), '14. Spliced Audio');
    assertZeroTechnicalLeaks(buildDemoReportMarkdown(j14), '14. Spliced Audio Markdown');

    // 15. Silent audio -> silence_or_tone, no speech
    const r15 = await postMedia('audio', generateSilentWav(2), 'silent.wav', 'audio/wav');
    assert(r15.status === 200, `Silent audio failed: ${r15.status}`);
    const j15 = (await r15.json()) as InvestigationDetail;
    assert(j15.investigation.fileMetadataJson?.audioTranscript?.hasSpeech === false, 'Silent audio must never invent speech');
    assertZeroTechnicalLeaks(JSON.stringify(j15), '15. Silent Audio');

    // 16. Corrupt WAV -> 400
    const r16 = await postMedia('audio', Buffer.from('CORRUPT_WAV_BYTES'), 'bad.wav', 'audio/wav');
    assert(r16.status === 400, `Expected 400 for corrupt audio, got ${r16.status}`);
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runAuditTests().catch((err) => {
  console.error('E2E audit runner fatal error:', err);
  process.exit(1);
});

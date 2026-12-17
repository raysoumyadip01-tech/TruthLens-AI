import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { inspectMediaProvenance } from '../src/lib/provenance-inspector.ts';
import {
  runExternalAudioProviders,
  runExternalImageProviders,
  runExternalVideoProviders,
} from '../src/lib/external-detectors.ts';
import { investigateNewsScreenshot } from '../src/lib/news-screenshot.ts';
import {
  buildContentClassification,
  buildFiveDimensionAssessment,
} from '../src/lib/verdict-engine.ts';
import { isUserVerificationQuestion } from '../src/lib/gemini.ts';
import { ProofExplanationView } from '../src/components/ProofExplanationView.tsx';
import type { InvestigationDetail } from '../src/types/truthlens.ts';

const BASE_URL = process.env.TEST_APP_URL || 'http://localhost:3000';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

function generateFfmpegImage(vfFilter: string, ext: 'jpg' | 'png' = 'png'): Buffer {
  const tmp = path.join(
    os.tmpdir(),
    `univ_img_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`,
  );
  try {
    execSync(
      `ffmpeg -y -f lavfi -i color=c=#f4f1ea:s=800x480:duration=1 -vf "${vfFilter}" -frames:v 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateFfmpegVideo(options: { withAudio?: boolean; filter?: string } = {}): Buffer {
  const tmp = path.join(
    os.tmpdir(),
    `univ_vid_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`,
  );
  try {
    const vf = options.filter ? `-vf "${options.filter}"` : '';
    const audioInput = options.withAudio ? '-f lavfi -i sine=frequency=440:duration=2' : '';
    const audioCodec = options.withAudio ? '-c:a aac -shortest' : '';
    execSync(
      `ffmpeg -y -f lavfi -i testsrc=duration=2:size=320x240:rate=10 ${audioInput} ${vf} -c:v libx264 -pix_fmt yuv420p ${audioCodec} "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function generateSilentWav(durationSec = 1): Buffer {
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

function generateSplicedToneWav(): Buffer {
  const tmp = path.join(
    os.tmpdir(),
    `univ_aud_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`,
  );
  try {
    execSync(
      `ffmpeg -y -f lavfi -i "sine=frequency=320:duration=1" -f lavfi -i "sine=frequency=880:duration=1" -filter_complex "[0:a][1:a]concat=n=2:v=0:a=1" -ar 16000 -ac 1 "${tmp}"`,
      { stdio: 'ignore' },
    );
    return fs.readFileSync(tmp);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

interface BinarySampleOutcome {
  labelPositive: boolean;
  predictedPositive: boolean;
}

function computeClassificationMetrics(samples: BinarySampleOutcome[]) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const s of samples) {
    if (s.labelPositive && s.predictedPositive) tp++;
    else if (!s.labelPositive && s.predictedPositive) fp++;
    else if (!s.labelPositive && !s.predictedPositive) tn++;
    else fn++;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const fnr = fn + tp > 0 ? fn / (fn + tp) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, tn, fn, precision, recall, fpr, fnr, f1 };
}

async function runUniversalMediaTests() {
  console.log('=== TruthLens Universal Media, News Screenshot & Specialist API Test Suite ===');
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

  // 1. C2PA / Provenance inspection tests (positive & negative without false tampering claim)
  await testCase('Provenance inspector detects C2PA markers honestly and never treats missing metadata as tampering', async () => {
    const cleanJpg = generateFfmpegImage('hue=s=1.1', 'jpg');
    const cleanProv = inspectMediaProvenance(cleanJpg, 'image');
    assert(cleanProv.c2paPresent === false, 'Clean FFmpeg JPEG should not declare C2PA');
    assert(
      cleanProv.c2paSummary.includes('do not indicate tampering'),
      `Expected non-accusatory C2PA missing note, got: ${cleanProv.c2paSummary}`,
    );

    const c2paPayload = Buffer.concat([
      cleanJpg.subarray(0, 64),
      Buffer.from('jumbc2pa.claimc2pa.signatureAdobe FireflytrainedAlgorithmicMedia', 'latin1'),
      cleanJpg.subarray(64),
    ]);
    const c2paProv = inspectMediaProvenance(c2paPayload, 'image');
    assert(c2paProv.c2paPresent === true, 'Expected C2PA marker detection');
    assert(
      c2paProv.c2paStatusLabel.includes('Signature Unverified'),
      'Must clearly note cryptographic signature was not verified against trust roots',
    );
    assert(
      Boolean(c2paProv.declaredDigitalSource?.includes('trainedAlgorithmicMedia')),
      'Expected IPTC DigitalSourceType extraction',
    );
    assert(c2paProv.softwareHints.includes('Adobe Firefly'), 'Expected software hint extraction');
  });

  // 2. Specialist External Detectors (Sightengine image/video/audio + Hive image) via mocked fetch
  await testCase('Specialist adapters parse Sightengine (genai/deepfake/lipsync/ai_speech) + Hive and flag provider disagreements', async () => {
    const origFetch = globalThis.fetch;
    const prevEnv = {
      seUser: process.env.SIGHTENGINE_API_USER,
      seSecret: process.env.SIGHTENGINE_API_SECRET,
      hiveKey: process.env.HIVE_API_KEY,
      hiveVer: process.env.HIVE_API_VERSION,
    };

    try {
      process.env.SIGHTENGINE_API_USER = 'test_user';
      process.env.SIGHTENGINE_API_SECRET = 'test_secret';
      process.env.HIVE_API_KEY = 'test_hive_key';
      process.env.HIVE_API_VERSION = 'v2';

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('sightengine.com/1.0/check.json')) {
          return new Response(
            JSON.stringify({ status: 'success', type: { ai_generated: 0.91, deepfake: 0.08 } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('api.thehive.ai')) {
          return new Response(
            JSON.stringify({
              status: [
                {
                  response: {
                    output: [
                      {
                        classes: [
                          { class: 'ai_generated', score: 0.14 },
                          { class: 'deepfake', score: 0.09 },
                        ],
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('sightengine.com/1.0/video/check-sync.json')) {
          return new Response(
            JSON.stringify({
              status: 'success',
              data: {
                frames: [
                  { info: { position: 0 }, type: { ai_generated: 0.1, deepfake: 0.12, lipsync: 0.84 } },
                  { info: { position: 1500 }, type: { ai_generated: 0.1, deepfake: 0.1, lipsync: 0.2 } },
                ],
                audio: { type: { ai_speech: 0.78 } },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('sightengine.com/1.0/audio/check.json')) {
          return new Response(
            JSON.stringify({
              status: 'success',
              type: { ai_speech: 0.83 },
              segments: {
                ai_speech: [
                  { start: 0, end: 4000, score: 0.21 },
                  { start: 4000, end: 8000, score: 0.89 },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch;

      const dummyImg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      const imgRes = await runExternalImageProviders(dummyImg, { fileName: 'face.jpg', mimeType: 'image/jpeg' });
      assert(
        imgRes.some((r) => r.detectorId === 'external_sightengine' && r.verdictLabel === 'Potential Synthetic Media'),
        'Expected Sightengine genai synthetic verdict',
      );
      assert(
        imgRes.some((r) => r.detectorId === 'external_sightengine_deepfake' && r.verdictLabel === 'Likely Authentic'),
        'Expected Sightengine deepfake face verdict',
      );
      assert(
        imgRes.some((r) => r.detectorId === 'external_hive' && r.verdictLabel === 'Likely Authentic'),
        'Expected Hive AI authentic verdict',
      );

      // Verify FiveDimensionAssessment preserves disagreement instead of averaging scores blindly
      const prov = inspectMediaProvenance(dummyImg, 'image');
      const cls = buildContentClassification({ modality: 'image', imageCategory: 'photograph', hasFaces: true });
      const dims = buildFiveDimensionAssessment({
        modality: 'image',
        classification: cls,
        detectorResults: imgRes,
        provenance: prov,
        crossModal: {
          status: 'Not Applicable',
          summary: 'No caption',
          modalitiesCompared: ['image'],
          inconsistencies: [],
          supportingCues: [],
          note: '',
        },
        misinformationStatus: 'Not Evaluated',
        misinformationSummary: '',
        claimsCount: 0,
        evidenceCount: 0,
        inspectionStatus: 'ok',
        manipulationFindings: ['Lighting looks uniform.'],
      });
      assert(dims.detectorEnsemble?.disagreementDetected === true, 'Expected disagreementDetected === true');
      assert(dims.mediaOrigin.status === 'Conflicting evidence', `Expected Conflicting evidence, got ${dims.mediaOrigin.status}`);

      const vidRes = await runExternalVideoProviders(dummyImg, {
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        hasAudioStream: true,
      });
      assert(
        vidRes.some((r) => r.detectorId === 'external_sightengine_lipsync' && r.verdictLabel === 'Potential Synthetic Media'),
        'Expected lip-sync detector flagged',
      );
      assert(
        vidRes.some((r) => r.detectorId === 'external_sightengine_video_speech' && r.verdictLabel === 'Potential Synthetic Media'),
        'Expected video ai_speech detector flagged',
      );

      const audRes = await runExternalAudioProviders(dummyImg, { fileName: 'voice.wav', mimeType: 'audio/wav' });
      const seAudio = audRes.find((r) => r.detectorId === 'external_sightengine_audio');
      assert(
        Boolean(seAudio && seAudio.suspiciousTimestamps?.[0]?.timestamp === '00:04–00:08'),
        `Expected 4s timestamp window 00:04–00:08, got ${JSON.stringify(audRes)}`,
      );
    } finally {
      globalThis.fetch = origFetch;
      if (prevEnv.seUser === undefined) delete process.env.SIGHTENGINE_API_USER;
      else process.env.SIGHTENGINE_API_USER = prevEnv.seUser;
      if (prevEnv.seSecret === undefined) delete process.env.SIGHTENGINE_API_SECRET;
      else process.env.SIGHTENGINE_API_SECRET = prevEnv.seSecret;
      if (prevEnv.hiveKey === undefined) delete process.env.HIVE_API_KEY;
      else process.env.HIVE_API_KEY = prevEnv.hiveKey;
      if (prevEnv.hiveVer === undefined) delete process.env.HIVE_API_VERSION;
      else process.env.HIVE_API_VERSION = prevEnv.hiveVer;
    }
  });

  // 3. News Screenshot Logic: Visual tampering, date mismatch, missing original source, and clean image with contradicted claim
  await testCase('News screenshot engine separates visual tampering, context/date mismatches, and factual contradictions honestly', async () => {
    const cleanProv = inspectMediaProvenance(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image');

    // Case A: Visually tampered font/layout cues on an unverified fabricated headline
    const tampered = await investigateNewsScreenshot({
      extraction: {
        isNewsOrSocialScreenshot: true,
        headline: 'Zetaxian Orbital Skybridge Collapses Over Sector Nine',
        publisherName: 'Chronicle Desk',
        publishedDateOrTime: '2026-12-01',
        namesAndLocations: ['Sector Nine'],
        visibleClaims: ['Zetaxian Orbital Skybridge collapsed in Sector Nine'],
        captionsAndLabels: ['BREAKING'],
        visibleUrls: [],
        visualTamperingCues: ['Headline uses a mismatched sans-serif font overlaid over blurred original text.'],
      },
      mediaDetectors: [],
      provenance: cleanProv,
      inspectionFindings: [],
      claims: [],
      evidence: [],
      overallMisinformationStatus: 'Insufficient evidence',
    });
    assert(
      tampered.comparison.assessment === 'Signs of Visual Manipulation',
      `Expected Signs of Visual Manipulation, got ${tampered.comparison.assessment}`,
    );
    assert(tampered.comparison.originalSourceFound === false, 'Must not fabricate original source match');
    assert(
      tampered.comparison.differences.some((d) => d.includes('No matching original publication was located')),
      'Expected explicit missing-source notice',
    );

    // Case B: Matched original source with altered date -> Misleading or Altered News Context
    const dateMismatch = await investigateNewsScreenshot({
      extraction: {
        isNewsOrSocialScreenshot: true,
        headline: 'NASA Launches Europa Clipper Mission to Jupiter Moon',
        publisherName: 'NASA',
        publishedDateOrTime: '2026-10-14',
        namesAndLocations: ['NASA', 'Europa'],
        visibleClaims: ['NASA launches Europa Clipper mission'],
        captionsAndLabels: [],
        visibleUrls: [],
        visualTamperingCues: [],
      },
      mediaDetectors: [],
      provenance: cleanProv,
      inspectionFindings: [],
      claims: [{ claimText: 'NASA launches Europa Clipper', verdict: 'Supported', reasoning: 'Launched Oct 2024.' }],
      evidence: [
        {
          sourceName: 'NASA Official — NASA Launches Europa Clipper Mission to Jupiter Moon',
          sourceUrl: 'https://www.nasa.gov/missions/europa-clipper',
          publishedDate: '2024-10-14',
          snippet: 'NASA launched Europa Clipper spacecraft on October 14, 2024.',
          stance: 'supporting',
          credibilityTier: 'official_primary',
        },
      ],
      overallMisinformationStatus: 'Supported',
    });
    assert(dateMismatch.comparison.originalSourceFound === true, 'Expected matching original NASA article');
    assert(
      dateMismatch.comparison.assessment === 'Misleading or Altered News Context',
      `Expected date mismatch to trigger Misleading or Altered News Context, got ${dateMismatch.comparison.assessment}`,
    );
    assert(
      dateMismatch.comparison.differences.some((d) => d.startsWith('Date mismatch:')),
      'Expected explicit Date mismatch difference entry',
    );

    // Case C: Visually clean screenshot containing a false/contradicted claim
    const falseClaimCleanImage = await investigateNewsScreenshot({
      extraction: {
        isNewsOrSocialScreenshot: true,
        headline: 'Boiling Water Freezes at 100 Degrees Celsius',
        publisherName: 'Daily Post',
        publishedDateOrTime: '2026-12-01',
        namesAndLocations: [],
        visibleClaims: ['Boiling water freezes at 100 C'],
        captionsAndLabels: [],
        visibleUrls: [],
        visualTamperingCues: [],
      },
      mediaDetectors: [],
      provenance: cleanProv,
      inspectionFindings: ['Screenshot typography and alignment appear consistent.'],
      claims: [{ claimText: 'Boiling water freezes at 100 C', verdict: 'Contradicted', reasoning: 'Water boils at 100 C.' }],
      evidence: [
        {
          sourceName: 'Physics Reference — Boiling point of water',
          sourceUrl: 'https://en.wikipedia.org/wiki/Boiling_point',
          publishedDate: '2024-01-01',
          snippet: 'Water boils at 100 degrees Celsius at standard pressure.',
          stance: 'contradicting',
          credibilityTier: 'encyclopedic_reference',
        },
      ],
      overallMisinformationStatus: 'Contradicted',
    });
    assert(
      falseClaimCleanImage.comparison.assessment === 'Claim Contradicted by Reliable Sources',
      `Expected Claim Contradicted by Reliable Sources, got ${falseClaimCleanImage.comparison.assessment}`,
    );

    // Check ProofExplanationView renders Screenshot + 5-Dimension Breakdown cleanly without leaking technical tokens
    const cls = buildContentClassification({
      modality: 'image',
      imageCategory: 'news_screenshot',
      hasFaces: false,
      ocrText: 'Boiling Water Freezes at 100 Degrees Celsius',
      newsScreenshotExtraction: {
        isNewsOrSocialScreenshot: true,
        headline: 'Boiling Water Freezes at 100 Degrees Celsius',
        namesAndLocations: [],
        visibleClaims: ['Boiling water freezes at 100 C'],
        captionsAndLabels: [],
        visibleUrls: [],
        visualTamperingCues: [],
      },
    });
    const fiveDims = buildFiveDimensionAssessment({
      modality: 'image',
      classification: cls,
      detectorResults: [],
      provenance: cleanProv,
      crossModal: {
        status: 'Not Applicable',
        summary: 'No separate caption provided.',
        modalitiesCompared: ['image', 'ocr'],
        inconsistencies: [],
        supportingCues: [],
        note: '',
      },
      newsScreenshotComparison: falseClaimCleanImage.comparison,
      misinformationStatus: 'Contradicted',
      misinformationSummary: 'Retrieved reference confirms water boils, not freezes, at 100°C.',
      claimsCount: 1,
      evidenceCount: 1,
      inspectionStatus: 'ok',
      manipulationFindings: ['Screenshot typography and alignment appear consistent.'],
    });
    assert(
      fiveDims.mediaManipulation.status === 'No Obvious Tampering Observed' &&
        fiveDims.factualAccuracy.status === 'Contradicted',
      'Must keep visual manipulation separate from factual accuracy',
    );

    const uiDetail: InvestigationDetail = {
      investigation: {
        id: 777,
        userId: 1,
        modality: 'image',
        title: 'News Screenshot Verification',
        sourceUrl: null,
        inputContent: null,
        fileMetadataJson: {
          fileName: 'news_shot.png',
          mimeType: 'image/png',
          sizeBytes: 12000,
          sha256: 'b'.repeat(64),
          contentClassification: cls,
          provenanceMetadata: cleanProv,
          newsScreenshotComparison: falseClaimCleanImage.comparison,
          fiveDimensionAssessment: fiveDims,
        },
        misinformationStatus: 'Contradicted',
        misinformationSummary: 'Claim contradicted by reference sources.',
        mediaAuthenticityStatus: 'AI image model not connected',
        mediaAuthenticitySummary: 'No visual tampering observed.',
        modelName: 'None',
        modelStatus: 'not_configured',
        confidenceNote: null,
        limitationsNote: 'Visual AI model not connected.',
        createdAt: new Date().toISOString(),
      },
      claims: [],
      evidence: [],
    };
    const renderedHtml = renderToStaticMarkup(React.createElement(ProofExplanationView, { detail: uiDetail }));
    assert(renderedHtml.includes('News Screenshot Analysis'), 'Expected News Screenshot Analysis section in UI');
    assert(renderedHtml.includes('Individual Checks'), 'Expected Individual Checks section in UI');
    assert(renderedHtml.includes('What This Means'), 'Expected What This Means section in UI');
    assert(renderedHtml.includes('Content Credentials'), 'Expected Content Credentials block in UI');
    assert(
      !renderedHtml.includes('Developer Details') &&
        !renderedHtml.includes('TIGAS') &&
        !renderedHtml.includes('SHA-256') &&
        !renderedHtml.includes('Model Not Connected'),
      'No technical/developer terms may leak',
    );
  });

  // 4. End-to-End Realistic Upload Tests against running server (Images, Videos, Audio)
  await testCase('Live server handles filtered photograph, synthesized news screenshot, video with/without audio, and silent/spliced audio end-to-end', async () => {
    // 4a. Filtered photograph (hue/eq filter)
    const filteredPhoto = generateFfmpegImage('drawbox=x=100:y=80:w=600:h=320:color=steelblue@0.9:t=fill,eq=contrast=1.15:saturation=1.2', 'jpg');
    const photoForm = new FormData();
    photoForm.append('file', new Blob([new Uint8Array(filteredPhoto)], { type: 'image/jpeg' }), 'filtered_photo.jpg');
    const photoRes = await fetch(`${BASE_URL}/api/demo/media/image`, { method: 'POST', body: photoForm });
    assert(photoRes.status === 200, `Filtered photo HTTP ${photoRes.status}`);
    const photoJson = await photoRes.json();
    const photoMeta = photoJson.investigation?.fileMetadataJson;
    assert(Boolean(photoMeta?.fiveDimensionAssessment), 'Expected fiveDimensionAssessment on image upload');
    assert(Boolean(photoMeta?.provenanceMetadata), 'Expected provenanceMetadata on image upload');
    assert(Boolean(photoMeta?.contentClassification), 'Expected contentClassification on image upload');

    // 4b. Synthesized News Screenshot PNG with crisp headline + publisher text
    const newsShot = generateFfmpegImage(
      "drawbox=x=0:y=0:w=800:h=72:color=#bb1919:t=fill,drawtext=text='BBC NEWS':fontcolor=white:fontsize=34:x=28:y=20,drawtext=text='NASA launches Europa Clipper mission on 14 Oct 2024':fontcolor=black:fontsize=24:x=28:y=130,drawtext=text='Published 14 October 2024 | Science Desk':fontcolor=#444444:fontsize=18:x=28:y=185",
      'png',
    );
    const shotForm = new FormData();
    shotForm.append('file', new Blob([new Uint8Array(newsShot)], { type: 'image/png' }), 'bbc_screenshot.png');
    const shotRes = await fetch(`${BASE_URL}/api/demo/media/image`, { method: 'POST', body: shotForm });
    assert(shotRes.status === 200, `News screenshot HTTP ${shotRes.status}`);
    const shotJson = await shotRes.json();
    const shotMeta = shotJson.investigation?.fileMetadataJson;
    assert(Boolean(shotMeta?.fiveDimensionAssessment?.sourceProvenance), 'Expected sourceProvenance dimension');

    // 4c. Filtered Video with audio stream
    const filteredVidWithAudio = generateFfmpegVideo({ withAudio: true, filter: 'eq=brightness=0.05:saturation=1.2' });
    const vidForm = new FormData();
    vidForm.append('file', new Blob([new Uint8Array(filteredVidWithAudio)], { type: 'video/mp4' }), 'filtered_av.mp4');
    const vidRes = await fetch(`${BASE_URL}/api/demo/media/video`, { method: 'POST', body: vidForm });
    assert(vidRes.status === 200, `Filtered A/V video HTTP ${vidRes.status}`);
    const vidJson = await vidRes.json();
    const vidMeta = vidJson.investigation?.fileMetadataJson;
    assert(Boolean(vidMeta?.videoDistinctions), 'Expected videoDistinctions');
    assert(
      Boolean(vidMeta?.details?.includes('Audio included') || vidMeta?.details?.includes('Audio stream present')),
      `Expected audio stream status in details, got ${vidMeta?.details}`,
    );
    assert(Boolean(vidMeta?.fiveDimensionAssessment), 'Expected fiveDimensionAssessment on video');

    // 4d. Silent WAV & Spliced dual-frequency WAV
    const silentWav = generateSilentWav(1);
    const silForm = new FormData();
    silForm.append('file', new Blob([new Uint8Array(silentWav)], { type: 'audio/wav' }), 'silence.wav');
    const silRes = await fetch(`${BASE_URL}/api/demo/media/audio`, { method: 'POST', body: silForm });
    assert(silRes.status === 200, `Silent WAV HTTP ${silRes.status}`);
    const silJson = await silRes.json();
    assert(silJson.investigation?.fileMetadataJson?.audioTranscript?.hasSpeech === false, 'Silent WAV must never hallucinate speech');
    assert(
      silJson.investigation?.fileMetadataJson?.contentClassification?.category === 'silence_or_tone',
      'Expected silence_or_tone category for silent WAV',
    );

    const splicedWav = generateSplicedToneWav();
    const splForm = new FormData();
    splForm.append('file', new Blob([new Uint8Array(splicedWav)], { type: 'audio/wav' }), 'spliced.wav');
    const splRes = await fetch(`${BASE_URL}/api/demo/media/audio`, { method: 'POST', body: splForm });
    assert(splRes.status === 200, `Spliced WAV HTTP ${splRes.status}`);
    const splJson = await splRes.json();
    assert(Boolean(splJson.investigation?.fileMetadataJson?.fiveDimensionAssessment), 'Expected fiveDimensionAssessment on audio');
  });

  // 5. Real Labeled Guardrail & Deterministic Heuristic Confusion Matrix (Precision, Recall, FPR, FNR, F1)
  await testCase('Computes real Precision, Recall, FPR, FNR, and F1 on deterministic labeled guardrail checks', async () => {
    const c2paSamples: BinarySampleOutcome[] = [];
    const baseImg = generateFfmpegImage('hue=s=1.0', 'jpg');
    for (let i = 0; i < 4; i++) {
      const clean = inspectMediaProvenance(baseImg, 'image');
      c2paSamples.push({ labelPositive: false, predictedPositive: clean.c2paPresent });

      const taggedBuf = Buffer.concat([
        baseImg.subarray(0, 32),
        Buffer.from(`jumbc2pa.claimc2pa.signatureTestSample${i}`, 'latin1'),
        baseImg.subarray(32),
      ]);
      const tagged = inspectMediaProvenance(taggedBuf, 'image');
      c2paSamples.push({ labelPositive: true, predictedPositive: tagged.c2paPresent });
    }
    const c2paMetrics = computeClassificationMetrics(c2paSamples);

    const questionGateSamples: BinarySampleOutcome[] = [
      { labelPositive: true, predictedPositive: isUserVerificationQuestion('Is this AI-generated?') },
      { labelPositive: true, predictedPositive: isUserVerificationQuestion('Is this clip from a movie?') },
      { labelPositive: true, predictedPositive: isUserVerificationQuestion('Real or fake?') },
      { labelPositive: false, predictedPositive: isUserVerificationQuestion('WHO declared a global health emergency in 2024.') },
      { labelPositive: false, predictedPositive: isUserVerificationQuestion('NASA launched Europa Clipper on October 14, 2024.') },
      { labelPositive: false, predictedPositive: isUserVerificationQuestion('Breaking: Parliament passed the new climate bill today.') },
    ];
    const gateMetrics = computeClassificationMetrics(questionGateSamples);

    console.log(
      `    [Metrics - C2PA Provenance Marker Detector (n=${c2paSamples.length})]: Precision=${c2paMetrics.precision.toFixed(3)}, Recall=${c2paMetrics.recall.toFixed(3)}, FPR=${c2paMetrics.fpr.toFixed(3)}, FNR=${c2paMetrics.fnr.toFixed(3)}, F1=${c2paMetrics.f1.toFixed(3)}`,
    );
    console.log(
      `    [Metrics - User Question vs Factual Claim Filter (n=${questionGateSamples.length})]: Precision=${gateMetrics.precision.toFixed(3)}, Recall=${gateMetrics.recall.toFixed(3)}, FPR=${gateMetrics.fpr.toFixed(3)}, FNR=${gateMetrics.fnr.toFixed(3)}, F1=${gateMetrics.f1.toFixed(3)}`,
    );
    console.log(
      '    [Metrics Notice - Deepfake ML/API Models]: Commercial/PyTorch visual & audio deepfake detectors (Sightengine, Hive, Resemble, local ML checkpoints) are not configured in this environment; real deepfake ML P/R/F1/FPR/FNR cannot be measured without live keys or weights.',
    );

    assert(c2paMetrics.f1 === 1, `Expected C2PA marker detection F1=1.0, got ${c2paMetrics.f1}`);
    assert(gateMetrics.f1 === 1, `Expected question gate F1=1.0, got ${gateMetrics.f1}`);
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runUniversalMediaTests().catch((err) => {
  console.error('Universal media test suite fatal error:', err);
  process.exit(1);
});

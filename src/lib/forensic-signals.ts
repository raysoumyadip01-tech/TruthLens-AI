import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  SuspiciousRegionBox,
  SuspiciousTimestampRange,
} from '../types/truthlens.ts';
import { formatSecondsTimestamp } from './video-processor.ts';

function spawnProcess(
  cmd: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const outChunks: Buffer[] = [];
    let outLen = 0;
    const MAX_OUT = 8 * 1024 * 1024;
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        if (!child.killed) {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }, 500).unref();
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (outLen + chunk.length <= MAX_OUT) {
        outChunks.push(chunk);
        outLen += chunk.length;
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout: Buffer.concat(outChunks), stderr });
      } else {
        reject(new Error(`${cmd} exited ${code}: ${stderr.slice(0, 200)}`));
      }
    });
  });
}

export interface ImageSignalAnalysis {
  executed: boolean;
  processingTimeMs: number;
  width?: number;
  height?: number;
  codec?: string;
  meanResidual: number;
  maxBlockResidual: number;
  medianBlockResidual: number;
  localizedAnomalyDetected: boolean;
  suspiciousRegions: SuspiciousRegionBox[];
  summary: string;
  errorInfo?: string;
}

export async function analyzeImageSignals(buffer: Buffer): Promise<ImageSignalAnalysis> {
  const started = Date.now();
  if (!buffer || buffer.length < 32) {
    return {
      executed: false,
      processingTimeMs: Date.now() - started,
      meanResidual: 0,
      maxBlockResidual: 0,
      medianBlockResidual: 0,
      localizedAnomalyDetected: false,
      suspiciousRegions: [],
      summary: 'Image signal check could not run because the uploaded image buffer is empty.',
      errorInfo: 'Empty image buffer',
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_img_ela_'));
  const inFile = path.join(tmpDir, 'input.bin');
  const recompJpg = path.join(tmpDir, 'recomp.jpg');
  const origRgb = path.join(tmpDir, 'orig.rgb');
  const recompRgb = path.join(tmpDir, 'recomp.rgb');

  try {
    await fs.writeFile(inFile, buffer);

    const probeOut = await spawnProcess(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,codec_name',
        '-of',
        'json',
        inFile,
      ],
      4000,
    );
    const parsedProbe = JSON.parse(probeOut.stdout.toString('utf8')) as {
      streams?: Array<{ width?: number; height?: number; codec_name?: string }>;
    };
    const stream = parsedProbe.streams?.[0];
    if (!stream?.width || !stream?.height) {
      return {
        executed: false,
        processingTimeMs: Date.now() - started,
        meanResidual: 0,
        maxBlockResidual: 0,
        medianBlockResidual: 0,
        localizedAnomalyDetected: false,
        suspiciousRegions: [],
        summary: 'Uploaded file could not be decoded as a valid image stream.',
        errorInfo: 'No image video stream found by ffprobe',
      };
    }

    const origW = Number(stream.width);
    const origH = Number(stream.height);
    // Normalize analysis grid dimensions cleanly divisible by 4
    const targetW = Math.max(64, Math.min(256, Math.floor(origW / 4) * 4 || 128));
    const targetH = Math.max(64, Math.min(256, Math.floor(origH / 4) * 4 || 128));
    const scaleFilter = `scale=${targetW}:${targetH}:flags=bilinear`;

    // Recompress a scaled copy to JPEG q=6 and compare against the decoded original pixels
    await spawnProcess(
      'ffmpeg',
      ['-i', inFile, '-vf', scaleFilter, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-y', origRgb],
      5000,
    );
    await spawnProcess(
      'ffmpeg',
      ['-i', inFile, '-vf', scaleFilter, '-frames:v', '1', '-q:v', '6', '-y', recompJpg],
      5000,
    );
    await spawnProcess(
      'ffmpeg',
      ['-i', recompJpg, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-y', recompRgb],
      5000,
    );

    const [origBytes, recompBytes] = await Promise.all([
      fs.readFile(origRgb),
      fs.readFile(recompRgb),
    ]);

    const expectedLen = targetW * targetH * 3;
    if (origBytes.length < expectedLen || recompBytes.length < expectedLen) {
      return {
        executed: false,
        processingTimeMs: Date.now() - started,
        width: origW,
        height: origH,
        codec: stream.codec_name,
        meanResidual: 0,
        maxBlockResidual: 0,
        medianBlockResidual: 0,
        localizedAnomalyDetected: false,
        suspiciousRegions: [],
        summary: 'Pixel residual analysis could not complete for this image.',
        errorInfo: `Decoded RGB byte length mismatch (${origBytes.length} vs ${expectedLen})`,
      };
    }

    // Compute pixel intensity stdDev to avoid false positives on flat solid-color graphics
    let sumLum = 0;
    let sumLumSq = 0;
    const pixelCount = targetW * targetH;
    for (let i = 0; i < expectedLen; i += 3) {
      const lum = (origBytes[i] + origBytes[i + 1] + origBytes[i + 2]) / 3;
      sumLum += lum;
      sumLumSq += lum * lum;
    }
    const meanLum = sumLum / pixelCount;
    const lumStdDev = Math.sqrt(Math.max(0, sumLumSq / pixelCount - meanLum * meanLum));

    // 4x4 block Error Level Analysis residuals
    const grid = 4;
    const bw = Math.floor(targetW / grid);
    const bh = Math.floor(targetH / grid);
    const blockMeans: Array<{ gx: number; gy: number; mean: number }> = [];
    let totalResidual = 0;

    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        let blockSum = 0;
        let blockPixels = 0;
        const yStart = gy * bh;
        const yEnd = (gy + 1) * bh;
        const xStart = gx * bw;
        const xEnd = (gx + 1) * bw;

        for (let y = yStart; y < yEnd; y++) {
          for (let x = xStart; x < xEnd; x++) {
            const idx = (y * targetW + x) * 3;
            const diff =
              (Math.abs(origBytes[idx] - recompBytes[idx]) +
                Math.abs(origBytes[idx + 1] - recompBytes[idx + 1]) +
                Math.abs(origBytes[idx + 2] - recompBytes[idx + 2])) /
              3;
            blockSum += diff;
            blockPixels++;
          }
        }
        const mean = blockPixels > 0 ? blockSum / blockPixels : 0;
        blockMeans.push({ gx, gy, mean });
        totalResidual += mean;
      }
    }

    const sorted = [...blockMeans].sort((a, b) => a.mean - b.mean);
    const minBlock = sorted[0] ?? { gx: 0, gy: 0, mean: 0 };
    const medianBlockResidual = sorted[Math.floor(sorted.length / 2)]?.mean ?? 0;
    const maxBlock = sorted[sorted.length - 1] ?? { gx: 0, gy: 0, mean: 0 };
    const meanResidual = totalResidual / blockMeans.length;
    const highRatio = maxBlock.mean / Math.max(medianBlockResidual, 0.5);
    const highDelta = maxBlock.mean - medianBlockResidual;
    const lowRatio = medianBlockResidual / Math.max(minBlock.mean, 0.5);
    const lowDelta = medianBlockResidual - minBlock.mean;

    // Compute block standard deviation of residuals to detect localized tampering regions
    let sumRes = 0;
    let sumResSq = 0;
    for (const b of blockMeans) {
      sumRes += b.mean;
      sumResSq += b.mean * b.mean;
    }
    const meanRes = sumRes / blockMeans.length;
    const resStdDev = Math.sqrt(Math.max(0, sumResSq / blockMeans.length - meanRes * meanRes));

    const highOutlierAnomaly = (highRatio >= 1.8 || resStdDev >= 2.5) && highDelta >= 3.5;
    const lowOutlierAnomaly = lowRatio >= 2.2 && lowDelta >= 4.5 && resStdDev >= 2.5;
    const localizedAnomalyDetected = lumStdDev >= 2 && (highOutlierAnomaly || lowOutlierAnomaly);

    const suspiciousRegions: SuspiciousRegionBox[] = localizedAnomalyDetected
      ? blockMeans
          .filter(
            (b) =>
              (b.mean >= medianBlockResidual * 2.0 && b.mean - medianBlockResidual >= 6) ||
              (medianBlockResidual >= b.mean * 2.2 && medianBlockResidual - b.mean >= 6),
          )
          .slice(0, 4)
          .map((b) => ({
            x: Number((b.gx / grid).toFixed(2)),
            y: Number((b.gy / grid).toFixed(2)),
            width: Number((1 / grid).toFixed(2)),
            height: Number((1 / grid).toFixed(2)),
            label: 'Localized compression difference',
          }))
      : [];

    const summary = localizedAnomalyDetected
      ? `One or more areas show a noticeable localized compression difference compared with the rest of the image (${origW}x${origH}). This can occur from edited overlays or inserted elements, though sharp graphics and text overlays can produce similar patterns.`
      : `Compression and pixel residuals appear broadly consistent across the ${origW}x${origH} image. Standard resizing, cropping, social-media recompression, or color filters do not show localized editing anomalies here.`;

    return {
      executed: true,
      processingTimeMs: Date.now() - started,
      width: origW,
      height: origH,
      codec: stream.codec_name,
      meanResidual: Number(meanResidual.toFixed(2)),
      maxBlockResidual: Number(maxBlock.mean.toFixed(2)),
      medianBlockResidual: Number(medianBlockResidual.toFixed(2)),
      localizedAnomalyDetected,
      suspiciousRegions,
      summary,
    };
  } catch (err) {
    return {
      executed: false,
      processingTimeMs: Date.now() - started,
      meanResidual: 0,
      maxBlockResidual: 0,
      medianBlockResidual: 0,
      localizedAnomalyDetected: false,
      suspiciousRegions: [],
      summary: 'Compression and structural pixel review could not complete for this file.',
      errorInfo: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export interface VideoSignalAnalysis {
  executed: boolean;
  processingTimeMs: number;
  durationSec: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
  hasAudioStream: boolean;
  sampledFrameCount: number;
  sampledTimestamps: string[];
  abruptTransitions: SuspiciousTimestampRange[];
  frozenRunDetected: boolean;
  summary: string;
  errorInfo?: string;
}

export async function analyzeVideoSignals(buffer: Buffer): Promise<VideoSignalAnalysis> {
  const started = Date.now();
  if (!buffer || buffer.length < 32) {
    return {
      executed: false,
      processingTimeMs: Date.now() - started,
      durationSec: 0,
      hasAudioStream: false,
      sampledFrameCount: 0,
      sampledTimestamps: [],
      abruptTransitions: [],
      frozenRunDetected: false,
      summary: 'Video signal analysis skipped because uploaded video is empty.',
      errorInfo: 'Empty video buffer',
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_vid_sig_'));
  const inFile = path.join(tmpDir, 'input.bin');
  const rawFrames = path.join(tmpDir, 'frames.rgb');

  try {
    await fs.writeFile(inFile, buffer);
    const probeOut = await spawnProcess(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,width,height,r_frame_rate,duration',
        '-show_entries',
        'format=duration',
        '-of',
        'json',
        inFile,
      ],
      6000,
    );
    const probe = JSON.parse(probeOut.stdout.toString('utf8')) as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        duration?: string | number;
      }>;
      format?: { duration?: string | number };
    };
    const vStream = probe.streams?.find((s) => s.codec_type === 'video' && s.width && s.height);
    const hasAudioStream = Boolean(probe.streams?.some((s) => s.codec_type === 'audio'));
    if (!vStream) {
      return {
        executed: false,
        processingTimeMs: Date.now() - started,
        durationSec: 0,
        hasAudioStream,
        sampledFrameCount: 0,
        sampledTimestamps: [],
        abruptTransitions: [],
        frozenRunDetected: false,
        summary: 'No valid video stream detected.',
        errorInfo: 'Missing video stream',
      };
    }

    const durationSec = Math.max(0, Number(vStream.duration || probe.format?.duration || 0));
    let fps: number | undefined;
    if (vStream.r_frame_rate && vStream.r_frame_rate.includes('/')) {
      const [num, den] = vStream.r_frame_rate.split('/').map(Number);
      if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
        fps = Number((num / den).toFixed(2));
      }
    }

    // Sample up to 10 evenly spaced frames across duration at 64x48 RGB24 for fast temporal delta check
    const maxSampleFrames = 10;
    const sampleRate = durationSec > 1 ? Math.min(2, maxSampleFrames / durationSec) : 2;
    await spawnProcess(
      'ffmpeg',
      [
        '-i',
        inFile,
        '-vf',
        `fps=${sampleRate.toFixed(4)},scale=64:48`,
        '-frames:v',
        String(maxSampleFrames),
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-y',
        rawFrames,
      ],
      8000,
    );

    const raw = await fs.readFile(rawFrames);
    const frameSize = 64 * 48 * 3;
    const count = Math.floor(raw.length / frameSize);
    const sampledTimestamps: string[] = [];
    const abruptTransitions: SuspiciousTimestampRange[] = [];
    let frozenCount = 0;

    for (let i = 0; i < count; i++) {
      const sec = sampleRate > 0 ? i / sampleRate : 0;
      sampledTimestamps.push(formatSecondsTimestamp(sec));
      if (i > 0) {
        const prevOff = (i - 1) * frameSize;
        const curOff = i * frameSize;
        let diffSum = 0;
        for (let p = 0; p < frameSize; p++) {
          diffSum += Math.abs(raw[curOff + p] - raw[prevOff + p]);
        }
        const meanDiff = diffSum / frameSize;
        if (meanDiff < 0.7 && durationSec >= 1.5) {
          frozenCount++;
        } else if (meanDiff >= 44 && abruptTransitions.length < 6) {
          abruptTransitions.push({
            timestamp: formatSecondsTimestamp(sec),
            note: 'Sharp scene cut or abrupt visual transition between sampled frames',
          });
        }
      }
    }

    const frozenRunDetected = frozenCount >= 3;
    const summaryParts: string[] = [
      `Checked ${count} evenly sampled frames${durationSec > 0 ? ` across ${formatSecondsTimestamp(durationSec)}` : ''}.`,
    ];
    if (abruptTransitions.length > 0) {
      summaryParts.push(
        `Observed ${abruptTransitions.length} sharp scene transition(s) between sampled intervals (which can also occur in normal multi-shot editing).`,
      );
    } else if (frozenRunDetected) {
      summaryParts.push('Observed several static or repeated consecutive frames in the sampled sequence.');
    } else {
      summaryParts.push('Frame transitions in the sampled intervals look steady, though subtle frame-by-frame changes between samples require specialized screening.');
    }

    return {
      executed: true,
      processingTimeMs: Date.now() - started,
      durationSec,
      width: Number(vStream.width),
      height: Number(vStream.height),
      fps,
      codec: vStream.codec_name,
      hasAudioStream,
      sampledFrameCount: count,
      sampledTimestamps,
      abruptTransitions,
      frozenRunDetected,
      summary: summaryParts.join(' '),
    };
  } catch (err) {
    return {
      executed: false,
      processingTimeMs: Date.now() - started,
      durationSec: 0,
      hasAudioStream: false,
      sampledFrameCount: 0,
      sampledTimestamps: [],
      abruptTransitions: [],
      frozenRunDetected: false,
      summary: 'Video continuity check could not complete for this file.',
      errorInfo: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export interface AudioSignalAnalysis {
  executed: boolean;
  processingTimeMs: number;
  durationSec: number;
  sampleRateNormalized: number;
  isSilent: boolean;
  isSteadyTone: boolean;
  clippingRatio: number;
  discontinuityDetected: boolean;
  suspiciousTimestamps: SuspiciousTimestampRange[];
  summary: string;
  errorInfo?: string;
}

function findWavDataChunk(wav: Buffer): { offset: number; length: number } | null {
  if (wav.length < 44 || wav.subarray(0, 4).toString('ascii') !== 'RIFF') return null;
  let pos = 12;
  while (pos + 8 <= wav.length) {
    const id = wav.subarray(pos, pos + 4).toString('ascii');
    const size = wav.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    if (id === 'data') {
      const safeLen = Math.min(size, Math.max(0, wav.length - dataStart));
      return { offset: dataStart, length: safeLen };
    }
    pos = dataStart + size + (size % 2);
  }
  return null;
}

export async function analyzeAudioSignals(buffer: Buffer): Promise<AudioSignalAnalysis> {
  const started = Date.now();
  if (!buffer || buffer.length < 16) {
    return {
      executed: false,
      processingTimeMs: Date.now() - started,
      durationSec: 0,
      sampleRateNormalized: 16000,
      isSilent: false,
      isSteadyTone: false,
      clippingRatio: 0,
      discontinuityDetected: false,
      suspiciousTimestamps: [],
      summary: 'Audio signal check skipped because the file is empty.',
      errorInfo: 'Empty audio buffer',
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_aud_sig_'));
  const inFile = path.join(tmpDir, 'input.bin');
  const outWav = path.join(tmpDir, 'norm_16k.wav');

  try {
    await fs.writeFile(inFile, buffer);
    await spawnProcess(
      'ffmpeg',
      ['-i', inFile, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-t', '240', '-y', outWav],
      9000,
    );

    const wav = await fs.readFile(outWav);
    const chunk = findWavDataChunk(wav);
    if (!chunk || chunk.length < 320) {
      return {
        executed: false,
        processingTimeMs: Date.now() - started,
        durationSec: 0,
        sampleRateNormalized: 16000,
        isSilent: true,
        isSteadyTone: false,
        clippingRatio: 0,
        discontinuityDetected: false,
        suspiciousTimestamps: [],
        summary: 'Audio track contains too little sound data to analyze signal continuity.',
      };
    }

    const totalSamples = Math.floor(chunk.length / 2);
    const durationSec = totalSamples / 16000;
    const windowSamples = 4000; // 250ms @ 16kHz
    const numWindows = Math.floor(totalSamples / windowSamples);

    const windows: Array<{
      startSec: number;
      endSec: number;
      rmsDb: number;
      zcr: number;
    }> = [];

    let clippedSamples = 0;
    let maxWindowDb = -100;

    for (let w = 0; w < numWindows; w++) {
      const baseSample = w * windowSamples;
      let sumSq = 0;
      let zeroCrossings = 0;
      let prevSign = 0;

      for (let i = 0; i < windowSamples; i++) {
        const byteOff = chunk.offset + (baseSample + i) * 2;
        const s = wav.readInt16LE(byteOff);
        if (Math.abs(s) >= 32500) clippedSamples++;
        const norm = s / 32768;
        sumSq += norm * norm;
        const sign = s >= 0 ? 1 : -1;
        if (i > 0 && sign !== prevSign) zeroCrossings++;
        prevSign = sign;
      }

      const rms = Math.sqrt(sumSq / windowSamples);
      const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : -100;
      maxWindowDb = Math.max(maxWindowDb, rmsDb);
      windows.push({
        startSec: w * 0.25,
        endSec: (w + 1) * 0.25,
        rmsDb,
        zcr: zeroCrossings / windowSamples,
      });
    }

    const clippingRatio = totalSamples > 0 ? clippedSamples / totalSamples : 0;
    const isSilent = maxWindowDb < -52;

    // Check steady synthetic tone (nearly flat RMS and nearly constant ZCR across non-silent windows)
    const activeWindows = windows.filter((w) => w.rmsDb > -45);
    let isSteadyTone = false;
    if (activeWindows.length >= 3) {
      const meanZcr = activeWindows.reduce((acc, w) => acc + w.zcr, 0) / activeWindows.length;
      const zcrSpread = Math.max(...activeWindows.map((w) => Math.abs(w.zcr - meanZcr)));
      const dbSpread =
        Math.max(...activeWindows.map((w) => w.rmsDb)) -
        Math.min(...activeWindows.map((w) => w.rmsDb));
      if (zcrSpread < 0.008 && dbSpread < 1.5) {
        isSteadyTone = true;
      }
    }

    // Detect abrupt acoustic discontinuities (sudden RMS jump > 20 dB or sudden spectral/ZCR jump between adjacent active windows)
    const suspiciousTimestamps: SuspiciousTimestampRange[] = [];
    for (let i = 1; i < windows.length; i++) {
      const prev = windows[i - 1];
      const cur = windows[i];
      const bothActive = prev.rmsDb > -42 && cur.rmsDb > -42;
      const abruptLevelStep =
        Math.abs(cur.rmsDb - prev.rmsDb) >= 22 &&
        Math.max(prev.rmsDb, cur.rmsDb) > -26;
      const abruptToneOrSpliceJump = bothActive && Math.abs(cur.zcr - prev.zcr) >= 0.065;

      if ((abruptLevelStep || abruptToneOrSpliceJump) && suspiciousTimestamps.length < 6) {
        suspiciousTimestamps.push({
          timestamp: `${formatSecondsTimestamp(prev.startSec)}–${formatSecondsTimestamp(cur.endSec)}`,
          note: abruptToneOrSpliceJump
            ? 'Sudden change in background tone or acoustic profile'
            : 'Abrupt volume step between consecutive segments',
        });
      }
    }

    const discontinuityDetected = suspiciousTimestamps.length > 0;
    let summary = '';
    if (isSilent) {
      summary = 'The recording is silent or contains negligible sound levels across its full duration.';
    } else if (isSteadyTone) {
      summary = 'The recording consists of a steady, uniform signal rather than natural spoken conversation.';
    } else if (discontinuityDetected) {
      summary = `Observed ${suspiciousTimestamps.length} abrupt shift(s) in sound level or background tone across the recording, which can happen if clips were joined together or paused cleanly.`;
    } else if (clippingRatio > 0.025) {
      summary = 'Audio shows noticeable distortion or microphone clipping, which reduces the clarity of voice checks without indicating tampering by itself.';
    } else {
      summary = 'Sound levels and background acoustics appear steady across the analyzed audio.';
    }

    return {
      executed: true,
      processingTimeMs: Date.now() - started,
      durationSec: Number(durationSec.toFixed(2)),
      sampleRateNormalized: 16000,
      isSilent,
      isSteadyTone,
      clippingRatio: Number(clippingRatio.toFixed(4)),
      discontinuityDetected,
      suspiciousTimestamps,
      summary,
    };
  } catch (err) {
    return {
      executed: false,
      processingTimeMs: Date.now() - started,
      durationSec: 0,
      sampleRateNormalized: 16000,
      isSilent: false,
      isSteadyTone: false,
      clippingRatio: 0,
      discontinuityDetected: false,
      suspiciousTimestamps: [],
      summary: 'Audio signal quality check could not complete for this file.',
      errorInfo: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

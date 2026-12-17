import { spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { MediaKeyFrame } from '../types/truthlens.ts';

const MAX_VIDEO_WIDTH = 7680;
const MAX_VIDEO_HEIGHT = 4320;
const MAX_VIDEO_DURATION_SEC = 1800; // 30 minutes
const MAX_AUDIO_DURATION_SEC = 3600; // 60 minutes

export function formatSecondsTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface VideoExtractionResult {
  valid: boolean;
  error?: string;
  duration?: number;
  durationLabel?: string;
  width?: number;
  height?: number;
  hasAudioStream?: boolean;
  frames?: MediaKeyFrame[];
}

export interface AudioProbeResult {
  valid: boolean;
  error?: string;
  duration?: number;
  durationLabel?: string;
  codec?: string;
  sampleRate?: number;
  channels?: number;
}

function spawnWithTimeout(
  cmd: string,
  args: string[],
  timeoutMs: number,
  maxOutputBytes = 1024 * 1024,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const killChild = () => {
      if (!child.killed) {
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
        }, 700).unref();
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killChild();
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < maxOutputBytes) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < maxOutputBytes) {
        stderr += chunk.toString('utf8');
      }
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
        resolve({ stdout, stderr, code });
      } else {
        reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(0, 240)}`));
      }
    });
  });
}

/**
 * Validates a video buffer using non-blocking ffprobe and extracts real keyframes using async ffmpeg.
 * If the file is not a valid, playable video stream, returns valid: false.
 */
export async function extractRealVideoFrames(
  videoBuffer: Buffer,
  maxFrames = 5,
): Promise<VideoExtractionResult> {
  if (!videoBuffer || videoBuffer.length < 32) {
    return { valid: false, error: 'No video provided. Upload a video to begin.' };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_vid_ext_'));
  const tmpFile = path.join(tmpDir, 'input_video.bin');

  try {
    await fs.writeFile(tmpFile, videoBuffer);

    let probeRaw = '';
    try {
      const res = await spawnWithTimeout(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_type,width,height,duration',
          '-show_entries',
          'format=duration',
          '-of',
          'json',
          tmpFile,
        ],
        6000,
      );
      probeRaw = res.stdout;
    } catch {
      return {
        valid: false,
        error: 'Invalid or unplayable video file. Upload a valid video to begin.',
      };
    }

    let parsedProbe: {
      streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string | number }>;
      format?: { duration?: string | number };
    };

    try {
      parsedProbe = JSON.parse(probeRaw);
    } catch {
      return {
        valid: false,
        error: 'Invalid or unplayable video file. Upload a valid video to begin.',
      };
    }

    const videoStream = parsedProbe.streams?.find((s) => s.codec_type === 'video' || (s.width && s.height));
    const hasAudioStream = Boolean(parsedProbe.streams?.some((s) => s.codec_type === 'audio'));
    if (!videoStream || !videoStream.width || !videoStream.height) {
      return {
        valid: false,
        error: 'Invalid or unplayable video file. No playable video stream detected.',
      };
    }

    const width = Number(videoStream.width);
    const height = Number(videoStream.height);
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0 ||
      width > MAX_VIDEO_WIDTH ||
      height > MAX_VIDEO_HEIGHT
    ) {
      return {
        valid: false,
        error: 'Video dimensions are unsupported or exceed safe inspection limits.',
      };
    }

    const rawDuration = Number(videoStream.duration || parsedProbe.format?.duration || 0);
    const duration = Number.isFinite(rawDuration) ? Math.max(0, rawDuration) : 0;
    if (duration > MAX_VIDEO_DURATION_SEC) {
      return {
        valid: false,
        error: 'Video duration exceeds the 30-minute processing limit.',
      };
    }

    const timestamps: number[] = [];
    if (duration > 0.5) {
      const ratios =
        maxFrames >= 5 ? [0.08, 0.28, 0.5, 0.72, 0.92] : [0.15, 0.5, 0.85];
      for (const r of ratios) {
        timestamps.push(Math.max(0, Math.min(duration - 0.05, duration * r)));
      }
    } else {
      timestamps.push(0);
    }

    const uniqueTimestamps = Array.from(new Set(timestamps)).slice(0, maxFrames);

    // Extract key frames sequentially or in pairs to bound CPU without blocking the event loop
    const frameResults = await Promise.all(
      uniqueTimestamps.map(async (sec, i): Promise<MediaKeyFrame | null> => {
        const outJpg = path.join(tmpDir, `frame_${i}.jpg`);
        try {
          await spawnWithTimeout(
            'ffmpeg',
            [
              '-ss',
              sec.toFixed(3),
              '-i',
              tmpFile,
              '-vframes',
              '1',
              '-vf',
              'scale=320:-1',
              '-q:v',
              '4',
              '-y',
              outJpg,
            ],
            5000,
          );
          const stat = await fs.stat(outJpg).catch(() => null);
          if (stat && stat.size > 100) {
            const b64 = (await fs.readFile(outJpg)).toString('base64');
            return {
              timestamp: formatSecondsTimestamp(sec),
              dataUrl: `data:image/jpeg;base64,${b64}`,
            };
          }
          return null;
        } catch {
          return null;
        }
      }),
    );

    const frames = frameResults.filter((f): f is MediaKeyFrame => f !== null);
    if (frames.length === 0) {
      return {
        valid: false,
        error: 'Invalid or unplayable video file. Failed to decode frames.',
      };
    }

    return {
      valid: true,
      duration,
      durationLabel: formatSecondsTimestamp(duration),
      width,
      height,
      hasAudioStream,
      frames,
    };
  } finally {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

export async function probeAudioMetadata(audioBuffer: Buffer): Promise<AudioProbeResult> {
  if (!audioBuffer || audioBuffer.length < 16) {
    return { valid: false, error: 'Audio file is empty or truncated.' };
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_aud_probe_'));
  const tmpFile = path.join(tmpDir, 'input_audio.bin');
  try {
    await fs.writeFile(tmpFile, audioBuffer);
    const { stdout } = await spawnWithTimeout(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_name,sample_rate,channels,duration',
        '-show_entries',
        'format=duration',
        '-of',
        'json',
        tmpFile,
      ],
      5000,
      512 * 1024,
    );

    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        codec_name?: string;
        sample_rate?: string | number;
        channels?: number;
        duration?: string | number;
      }>;
      format?: { duration?: string | number };
    };
    const stream = parsed.streams?.[0];
    if (!stream) {
      return { valid: false, error: 'No playable audio stream detected in uploaded file.' };
    }
    const rawDuration = Number(stream.duration || parsed.format?.duration || 0);
    const duration = Number.isFinite(rawDuration) ? Math.max(0, rawDuration) : 0;
    if (duration > MAX_AUDIO_DURATION_SEC) {
      return { valid: false, error: 'Audio duration exceeds the 60-minute processing limit.' };
    }

    return {
      valid: true,
      duration,
      durationLabel: duration > 0 ? formatSecondsTimestamp(duration) : undefined,
      codec: stream.codec_name,
      sampleRate: stream.sample_rate ? Number(stream.sample_rate) : undefined,
      channels: stream.channels,
    };
  } catch {
    return { valid: false, error: 'Invalid or corrupted audio file.' };
  } finally {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

export async function extractVideoAudioTrack(
  videoBuffer: Buffer,
  maxBytes = 7 * 1024 * 1024,
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!videoBuffer || videoBuffer.length < 32) return null;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_vid_aud_'));
  const tmpFile = path.join(tmpDir, 'input_video.bin');
  const outMp3 = path.join(tmpDir, 'audio_16k.mp3');
  try {
    await fs.writeFile(tmpFile, videoBuffer);
    await spawnWithTimeout(
      'ffmpeg',
      [
        '-i',
        tmpFile,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-b:a',
        '48k',
        '-t',
        '240',
        '-y',
        outMp3,
      ],
      10_000,
    );
    const stat = await fs.stat(outMp3).catch(() => null);
    if (!stat) return null;
    const outBuf = await fs.readFile(outMp3);
    if (outBuf.length < 128 || outBuf.length > maxBytes) return null;
    return { buffer: outBuf, mimeType: 'audio/mpeg' };
  } catch {
    return null;
  } finally {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

export async function resizeImageForInlineInspection(
  imageBuffer: Buffer,
  maxBytes = 7_500_000,
): Promise<{ buffer: Buffer; mimeType: string; resized: boolean } | null> {
  if (imageBuffer.length <= maxBytes) {
    return null;
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_img_resize_'));
  const inFile = path.join(tmpDir, 'input_img.bin');
  const outFile = path.join(tmpDir, 'resized.jpg');
  try {
    await fs.writeFile(inFile, imageBuffer);
    await spawnWithTimeout(
      'ffmpeg',
      [
        '-i',
        inFile,
        '-vf',
        "scale='min(1600,iw)':-2,format=yuvj420p",
        '-q:v',
        '4',
        '-y',
        outFile,
      ],
      8000,
    );
    const stat = await fs.stat(outFile).catch(() => null);
    if (!stat) return null;
    const outBuf = await fs.readFile(outFile);
    if (outBuf.length < 64 || outBuf.length > maxBytes) return null;
    return { buffer: outBuf, mimeType: 'image/jpeg', resized: true };
  } catch {
    return null;
  } finally {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

/**
 * Safely normalizes arbitrary uploaded images (CMYK JPEGs, 16-bit PNGs, odd color profiles,
 * oversized screenshots, or animated/alpha WebP) into a clean sRGB baseline JPEG <= maxBytes
 * so upstream vision models do not reject valid uploads with HTTP 400 INVALID_ARGUMENT.
 */
export async function normalizeImageForInlineInspection(
  imageBuffer: Buffer,
  maxBytes = 3_500_000,
): Promise<{ buffer: Buffer; mimeType: string; normalized: boolean } | null> {
  if (!imageBuffer || imageBuffer.length < 16) {
    return null;
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_img_norm_'));
  const inFile = path.join(tmpDir, 'input_img.bin');
  const outFile = path.join(tmpDir, 'normalized.jpg');
  try {
    await fs.writeFile(inFile, imageBuffer);
    for (const q of ['3', '5', '8']) {
      await spawnWithTimeout(
        'ffmpeg',
        [
          '-i',
          inFile,
          '-frames:v',
          '1',
          '-vf',
          "scale='min(1600,iw)':'min(1600,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuvj420p",
          '-q:v',
          q,
          '-y',
          outFile,
        ],
        8000,
      );
      const stat = await fs.stat(outFile).catch(() => null);
      if (stat && stat.size >= 64 && stat.size <= maxBytes) {
        const outBuf = await fs.readFile(outFile);
        return { buffer: outBuf, mimeType: 'image/jpeg', normalized: true };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

export async function transcodeAudioForInlineInspection(
  audioBuffer: Buffer,
  maxBytes = 10_500_000,
): Promise<{ buffer: Buffer; mimeType: string; transcoded: boolean } | null> {
  if (audioBuffer.length <= maxBytes) {
    return null;
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tl_aud_trans_'));
  const inFile = path.join(tmpDir, 'input_aud.bin');
  const outFile = path.join(tmpDir, 'compact.mp3');
  try {
    await fs.writeFile(inFile, audioBuffer);
    await spawnWithTimeout(
      'ffmpeg',
      [
        '-i',
        inFile,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-b:a',
        '48k',
        '-y',
        outFile,
      ],
      10_000,
    );
    const stat = await fs.stat(outFile).catch(() => null);
    if (!stat) return null;
    const outBuf = await fs.readFile(outFile);
    if (outBuf.length < 64 || outBuf.length > maxBytes) return null;
    return { buffer: outBuf, mimeType: 'audio/mpeg', transcoded: true };
  } catch {
    return null;
  } finally {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}


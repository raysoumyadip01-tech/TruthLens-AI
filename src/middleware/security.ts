import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'self' https://aistudio.google.com https://*.google.com",
      "script-src 'self' 'unsafe-inline' https://apis.google.com https://challenges.cloudflare.com https://www.gstatic.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: data:",
      "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://challenges.cloudflare.com",
      "connect-src 'self' https: wss:",
    ].join('; '),
  );
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export function restrictedCors(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }

  const allowedSet = new Set<string>();
  let appHostname: string | null = null;

  if (process.env.APP_URL) {
    try {
      const parsedApp = new URL(process.env.APP_URL);
      allowedSet.add(parsedApp.origin);
      appHostname = parsedApp.hostname.toLowerCase();
    } catch {
      // Ignore malformed APP_URL
    }
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const raw of process.env.ALLOWED_ORIGINS.split(',')) {
      const trimmed = raw.trim();
      if (trimmed) allowedSet.add(trimmed);
    }
  }

  // Only permit self-origin when Host matches localhost/127.0.0.1 or configured APP_URL host.
  // Never trust arbitrary X-Forwarded-Host headers for CORS origin reflection.
  const rawHost = String(req.headers.host || '').trim().toLowerCase();
  const hostWithoutPort = rawHost.split(':')[0];
  const isTrustedHost =
    hostWithoutPort === 'localhost' ||
    hostWithoutPort === '127.0.0.1' ||
    (appHostname !== null && hostWithoutPort === appHostname);

  if (rawHost && isTrustedHost) {
    allowedSet.add(`http://${rawHost}`);
    allowedSet.add(`https://${rawHost}`);
  }

  if (allowedSet.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  if (req.path.startsWith('/api/')) {
    res.status(403).json({ error: 'Origin not permitted by CORS policy.' });
    return;
  }

  next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: { windowMs: number; max: number; name: string }) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientKey = `${options.name}:${req.ip || 'unknown'}`;
    const existing = buckets.get(clientKey);

    if (!existing || existing.resetAt <= now) {
      buckets.set(clientKey, { count: 1, resetAt: now + options.windowMs });
      if (buckets.size > 5000) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      next();
      return;
    }

    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded. Please retry in ${retryAfterSec} seconds.`,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

export function sanitizePlainText(input: string, maxLen = 12000): string {
  return input
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function isPrivateIpv4Octets(parts: number[]): boolean {
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved 224.0.0.0+
  return false;
}

function extractMappedIpv4FromIpv6(cleanHost: string): number[] | null {
  const lower = cleanHost.toLowerCase();
  if (!lower.startsWith('::ffff:')) return null;
  const tail = lower.slice('::ffff:'.length);
  if (net.isIPv4(tail)) {
    return tail.split('.').map(Number);
  }
  // Hex form like ::ffff:7f00:1 or ::ffff:7f00:0001
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(tail);
  if (hexMatch) {
    const hi = parseInt(hexMatch[1], 16);
    const lo = parseInt(hexMatch[2], 16);
    return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
  }
  return null;
}

export function isPrivateOrLoopbackIp(host: string): boolean {
  const cleanHost = host.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (
    !cleanHost ||
    cleanHost === 'localhost' ||
    cleanHost.endsWith('.localhost') ||
    cleanHost === '127.0.0.1' ||
    cleanHost === '0.0.0.0' ||
    cleanHost === '::1' ||
    cleanHost === '::' ||
    cleanHost.endsWith('.local') ||
    cleanHost.endsWith('.internal') ||
    cleanHost === 'metadata' ||
    cleanHost === 'metadata.google.internal'
  ) {
    return true;
  }

  if (net.isIPv4(cleanHost)) {
    return isPrivateIpv4Octets(cleanHost.split('.').map(Number));
  }

  if (net.isIPv6(cleanHost)) {
    const mappedIpv4 = extractMappedIpv4FromIpv6(cleanHost);
    if (mappedIpv4) {
      return isPrivateIpv4Octets(mappedIpv4);
    }
    if (
      cleanHost === '::1' ||
      cleanHost === '::' ||
      cleanHost === '0:0:0:0:0:0:0:1' ||
      cleanHost === '0:0:0:0:0:0:0:0' ||
      cleanHost.startsWith('fc') ||
      cleanHost.startsWith('fd') ||
      cleanHost.startsWith('fe8') ||
      cleanHost.startsWith('fe9') ||
      cleanHost.startsWith('fea') ||
      cleanHost.startsWith('feb') ||
      cleanHost.startsWith('ff')
    ) {
      return true;
    }
  }

  return false;
}

export function validateExternalHttpUrl(rawUrl: string): { valid: boolean; normalized?: string; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: false, reason: 'URL cannot be empty.' };
  if (trimmed.length > 2048) return { valid: false, reason: 'URL exceeds maximum permitted length.' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only HTTP and HTTPS URLs are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'URLs containing embedded credentials are not permitted.' };
  }

  if (isPrivateOrLoopbackIp(parsed.hostname)) {
    return { valid: false, reason: 'Internal, loopback, or private network hosts are not permitted.' };
  }

  return { valid: true, normalized: parsed.toString() };
}

/**
 * Resolves DNS for external URLs to defeat DNS-rebinding and split-horizon SSRF
 * (e.g. domains resolving to 127.0.0.1, 169.254.169.254, or ::ffff:127.0.0.1).
 */
export async function validateExternalHttpUrlAsync(
  rawUrl: string,
): Promise<{ valid: boolean; normalized?: string; reason?: string }> {
  const baseCheck = validateExternalHttpUrl(rawUrl);
  if (!baseCheck.valid || !baseCheck.normalized) return baseCheck;

  const parsed = new URL(baseCheck.normalized);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(host) !== 0) {
    return baseCheck;
  }

  try {
    const records = await Promise.race([
      dns.lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS lookup timed out')), 3000)),
    ]);

    if (!Array.isArray(records) || records.length === 0) {
      return { valid: false, reason: 'Target hostname could not be resolved.' };
    }

    for (const rec of records) {
      if (isPrivateOrLoopbackIp(rec.address)) {
        return { valid: false, reason: 'Internal, loopback, or private network hosts are not permitted.' };
      }
    }

    return baseCheck;
  } catch {
    return { valid: false, reason: 'Target URL hostname could not be verified safely.' };
  }
}

export function sha256Buffer(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

const BLOCKED_EXTENSIONS = new Set([
  '.html', '.htm', '.xhtml', '.svg', '.xml', '.js', '.mjs', '.cjs', '.ts',
  '.php', '.jsp', '.asp', '.aspx', '.py', '.rb', '.pl', '.sh', '.bash',
  '.bat', '.cmd', '.ps1', '.exe', '.dll', '.msi', '.bin', '.elf', '.apk',
]);

const ALLOWED_EXTENSIONS_BY_CATEGORY: Record<'image' | 'video' | 'audio', Set<string>> = {
  image: new Set(['.jpg', '.jpeg', '.png', '.webp']),
  video: new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']),
  audio: new Set(['.mp3', '.wav', '.ogg', '.oga', '.flac', '.m4a', '.aac']),
};

export function validateUploadExtension(
  filename: string | undefined,
  category: 'image' | 'video' | 'audio',
): { valid: boolean; reason?: string } {
  if (!filename) return { valid: true };
  const ext = path.extname(path.basename(filename)).toLowerCase();
  if (!ext || ext === '.blob') return { valid: true };
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return { valid: false, reason: `File extension ${ext} is not permitted.` };
  }
  if (!ALLOWED_EXTENSIONS_BY_CATEGORY[category].has(ext)) {
    return { valid: false, reason: `Unsupported ${category} file extension (${ext}).` };
  }
  return { valid: true };
}

/**
 * Inspects image headers for dimensions prior to heavy decoding to stop decompression bombs.
 */
export function checkImageDimensions(
  buffer: Buffer,
  maxPixels = 45_000_000,
  maxSide = 16384,
): { valid: boolean; width?: number; height?: number; reason?: string } {
  if (buffer.length < 24) {
    return { valid: false, reason: 'Image file is truncated or too small.' };
  }

  let width = 0;
  let height = 0;

  // PNG IHDR
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    if (buffer.subarray(12, 16).toString('ascii') === 'IHDR') {
      width = buffer.readUInt32BE(16);
      height = buffer.readUInt32BE(20);
    }
  } else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    // JPEG SOF0..SOF3 marker scan
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (marker === 0xda) break; // Start of Scan
      const segmentLen = buffer.readUInt16BE(offset + 2);
      if (segmentLen < 2) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
        height = buffer.readUInt16BE(offset + 5);
        width = buffer.readUInt16BE(offset + 7);
        break;
      }
      offset += 2 + segmentLen;
    }
  } else if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const chunkType = buffer.subarray(12, 16).toString('ascii');
    if (chunkType === 'VP8X' && buffer.length >= 30) {
      width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
    } else if (chunkType === 'VP8 ' && buffer.length >= 30) {
      width = buffer.readUInt16LE(26) & 0x3fff;
      height = buffer.readUInt16LE(28) & 0x3fff;
    } else if (chunkType === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    }
  }

  if (width > 0 && height > 0) {
    if (width > maxSide || height > maxSide || width * height > maxPixels) {
      return {
        valid: false,
        width,
        height,
        reason: `Image dimensions (${width}x${height}) exceed the maximum permitted resolution.`,
      };
    }
    return { valid: true, width, height };
  }

  return { valid: true };
}

export function detectFileSignature(
  buffer: Buffer,
  expectedCategory: 'image' | 'video' | 'audio',
): { valid: boolean; detectedFormat?: string; reason?: string } {
  if (buffer.length < 12) {
    return { valid: false, reason: 'File is too small or empty to inspect.' };
  }

  if (expectedCategory === 'image') {
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng =
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    const isWebp =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    if (isJpeg) return { valid: true, detectedFormat: 'JPEG' };
    if (isPng) return { valid: true, detectedFormat: 'PNG' };
    if (isWebp) return { valid: true, detectedFormat: 'WebP' };
    return { valid: false, reason: 'File signature does not match JPG, PNG, or WebP.' };
  }

  if (expectedCategory === 'video') {
    const isMp4OrMov = buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    const isWebm =
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3;
    const isAvi =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'AVI ';

    if (isMp4OrMov) return { valid: true, detectedFormat: 'MP4/MOV' };
    if (isWebm) return { valid: true, detectedFormat: 'WebM/Matroska' };
    if (isAvi) return { valid: true, detectedFormat: 'AVI' };
    return { valid: false, reason: 'File signature does not match MP4, MOV, WebM, or AVI.' };
  }

  const isWav =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE';
  const isMp3 =
    buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
  const isOgg = buffer.subarray(0, 4).toString('ascii') === 'OggS';
  const isFlac = buffer.subarray(0, 4).toString('ascii') === 'fLaC';
  const isM4a = buffer.subarray(4, 8).toString('ascii') === 'ftyp';

  if (isWav) return { valid: true, detectedFormat: 'WAV' };
  if (isMp3) return { valid: true, detectedFormat: 'MP3' };
  if (isOgg) return { valid: true, detectedFormat: 'OGG' };
  if (isFlac) return { valid: true, detectedFormat: 'FLAC' };
  if (isM4a) return { valid: true, detectedFormat: 'M4A/MP4 Audio' };

  return { valid: false, reason: 'File signature does not match WAV, MP3, OGG, FLAC, or M4A.' };
}

export async function verifyTurnstileToken(token: string | undefined, remoteIp?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Not configured; caller proceeds without Turnstile gate
  if (!token) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      ...(remoteIp ? { remoteip: remoteIp } : {}),
    });
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal,
    });
    const data = (await resp.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch (error) {
    console.error('Turnstile verification error:', error);
    return false;
  } finally {
    clearTimeout(timer);
  }
}


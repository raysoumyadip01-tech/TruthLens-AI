import { randomUUID } from 'crypto';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|password|passwd|token|idtoken|access_token|refresh_token|apikey|api_key|secret|ml_service_token|sightengine_api_secret|gemini_api_key|turnstile_secret_key|sql_password)$/i;

const SECRET_VALUE_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /tvly-[A-Za-z0-9\-_]{10,}/g,
  /sk-[A-Za-z0-9\-_]{12,}/g,
];

function scrubString(input: string): string {
  let out = input;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }
  if (out.length > 1000) {
    return `${out.slice(0, 1000)}…[truncated:${out.length}]`;
  }
  return out;
}

export function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[MaxDepth]';

  if (typeof value === 'string') {
    return scrubString(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubString(value.message || ''),
      code: (value as NodeJS.ErrnoException).code,
    };
  }
  if (Buffer.isBuffer(value)) {
    return `[Buffer:${value.length}B]`;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeLogValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k) || /secret|token|password|apikey/i.test(k)) {
        out[k] = '[REDACTED]';
      } else if (k === 'dataBase64' || k === 'buffer' || k === 'rawText') {
        out[k] = typeof v === 'string' ? `[Omitted:${v.length}chars]` : '[Omitted]';
      } else {
        out[k] = sanitizeLogValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function createRequestId(): string {
  return randomUUID();
}

export function logEvent(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? (sanitizeLogValue(meta) as Record<string, unknown>) : {}),
  };

  const serialized = JSON.stringify(payload);
  if (level === 'error') {
    console.error(serialized);
  } else if (level === 'warn') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}

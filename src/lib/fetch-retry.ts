export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  retryOnStatuses?: number[];
}

const DEFAULT_RETRY_STATUSES = [429, 502, 503, 504];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15_000);
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), 15_000);
  }
  return null;
}

function isTransientNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { name?: string; code?: string; message?: string };
  if (anyErr.name === 'AbortError' || anyErr.name === 'TimeoutError') return true;
  const code = String(anyErr.code || '');
  if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) {
    return true;
  }
  const msg = String(anyErr.message || '').toLowerCase();
  return msg.includes('timeout') || msg.includes('network') || msg.includes('fetch failed');
}

/**
 * Controlled outbound HTTP fetch with per-attempt timeout, exponential backoff + jitter,
 * Retry-After awareness, and zero retries on 400/401/403/404/422 client errors.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: RetryOptions = {}
): Promise<Response> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 350;
  const maxDelayMs = options.maxDelayMs ?? 4_000;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const retryStatuses = options.retryOnStatuses ?? DEFAULT_RETRY_STATUSES;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const externalSignal = init.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });

      if (!retryStatuses.includes(response.status) || attempt === maxAttempts) {
        return response;
      }

      const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
      // Drain body before retrying so sockets can be reused cleanly
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel errors
      }

      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
      const jitter = Math.floor(Math.random() * 180);
      await sleep(retryAfter ?? expDelay + jitter);
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts || !isTransientNetworkError(err) || externalSignal?.aborted) {
        throw err;
      }
      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
      const jitter = Math.floor(Math.random() * 180);
      await sleep(expDelay + jitter);
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Upstream request failed after retries.');
}

import { createHash, randomUUID } from 'crypto';

export class ConcurrencyBusyError extends Error {
  readonly statusCode = 503;
  readonly code = 'SERVICE_BUSY';
  constructor(message = 'Verification queue is temporarily full. Please retry shortly.') {
    super(message);
    this.name = 'ConcurrencyBusyError';
  }
}

interface QueueWaiter {
  resolve: (release: () => void) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Bounded async semaphore with queue cap and wait timeout so heavy FFmpeg / ML jobs
 * cannot exhaust CPU or RAM under traffic spikes.
 */
export class AsyncSemaphore {
  private active = 0;
  private readonly waiters: QueueWaiter[] = [];

  constructor(
    private readonly maxConcurrent: number,
    private readonly maxQueueSize: number,
    private readonly acquireTimeoutMs: number
  ) {}

  get stats() {
    return {
      active: this.active,
      queued: this.waiters.length,
      maxConcurrent: this.maxConcurrent,
      maxQueueSize: this.maxQueueSize,
    };
  }

  private release = () => {
    const next = this.waiters.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve(this.release);
      return;
    }
    this.active = Math.max(0, this.active - 1);
  };

  acquire(): Promise<() => void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve(this.release);
    }

    if (this.waiters.length >= this.maxQueueSize) {
      return Promise.reject(new ConcurrencyBusyError());
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: QueueWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          if (idx !== -1) {
            this.waiters.splice(idx, 1);
          }
          reject(new ConcurrencyBusyError('Timed out waiting for a verification worker slot.'));
        }, this.acquireTimeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

/**
 * Coalesces identical concurrent scan requests (same caller scope + payload digest)
 * so accidental double-clicks or retries do not multiply FFmpeg or Gemini quota burn.
 */
export class InFlightDeduplicator {
  private readonly pending = new Map<string, Promise<unknown>>();

  get activeCount(): number {
    return this.pending.size;
  }

  buildKey(parts: Array<string | Buffer | undefined | null>): string {
    const hash = createHash('sha256');
    for (const part of parts) {
      if (part === undefined || part === null) {
        hash.update('|');
      } else if (Buffer.isBuffer(part)) {
        hash.update(part);
        hash.update('|');
      } else {
        hash.update(part);
        hash.update('|');
      }
    }
    return hash.digest('hex');
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }

    const promise = fn().finally(() => {
      if (this.pending.get(key) === promise) {
        this.pending.delete(key);
      }
    });

    this.pending.set(key, promise);
    return promise;
  }
}

export type AsyncJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface AsyncMediaJob<T = unknown> {
  jobId: string;
  ownerId: string;
  modality: 'image' | 'video' | 'audio';
  status: AsyncJobStatus;
  createdAt: string;
  updatedAt: string;
  result?: T;
  error?: string;
  statusCode?: number;
}

/**
 * Owner-scoped in-memory async job store for heavy media verification tasks.
 * Prevents long-running uploads from holding HTTP connections open and enforces
 * strict owner verification on status polling (IDOR protection).
 */
export class AsyncJobManager {
  private readonly jobs = new Map<string, AsyncMediaJob>();
  private readonly maxJobs = 500;
  private readonly ttlMs = 30 * 60 * 1000;

  private pruneExpired() {
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      if (now - new Date(job.updatedAt).getTime() > this.ttlMs) {
        this.jobs.delete(id);
      }
    }
    while (this.jobs.size >= this.maxJobs) {
      const oldestKey = this.jobs.keys().next().value;
      if (!oldestKey) break;
      this.jobs.delete(oldestKey);
    }
  }

  enqueue<T>(
    ownerId: string,
    modality: 'image' | 'video' | 'audio',
    worker: () => Promise<T>
  ): AsyncMediaJob<T> {
    this.pruneExpired();
    const jobId = randomUUID();
    const now = new Date().toISOString();
    const job: AsyncMediaJob<T> = {
      jobId,
      ownerId,
      modality,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(jobId, job);

    setImmediate(async () => {
      job.status = 'processing';
      job.updatedAt = new Date().toISOString();
      try {
        const result = await worker();
        job.status = 'completed';
        job.result = result;
        job.updatedAt = new Date().toISOString();
      } catch (err: unknown) {
        const anyErr = err as { message?: string; statusCode?: number };
        job.status = 'failed';
        job.statusCode =
          typeof anyErr?.statusCode === 'number' && anyErr.statusCode >= 400 && anyErr.statusCode < 500
            ? anyErr.statusCode
            : 503;
        job.error =
          job.statusCode < 500 && anyErr?.message
            ? anyErr.message
            : 'Media verification could not be completed at this time. Please retry shortly.';
        job.updatedAt = new Date().toISOString();
      }
    });

    return job;
  }

  getForOwner(jobId: string, ownerId: string): AsyncMediaJob | null {
    this.pruneExpired();
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (job.ownerId !== ownerId) return null;
    return job;
  }
}

export const mediaProcessingLimiter = new AsyncSemaphore(4, 16, 15_000);
export const inFlightScanDedupe = new InFlightDeduplicator();
export const asyncJobManager = new AsyncJobManager();

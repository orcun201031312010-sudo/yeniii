import type { NextFunction, Request, Response } from 'express';
import type { AuthedRequest } from './auth';

interface SlidingWindowBucket {
  timestamps: number[];
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  skipAdmins?: boolean;
}

const allLimiterRegistries: Array<Map<string, SlidingWindowBucket>> = [];

export function clearRateLimitBuckets(): void {
  for (const registry of allLimiterRegistries) {
    registry.clear();
  }
}

function normalizeClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const raw =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() ||
    req.ip ||
    req.socket?.remoteAddress ||
    'anonymous';
  return raw.replace(/^::ffff:/i, '');
}

export interface RateLimitController {
  middleware: (req: Request, res: Response, next: NextFunction) => void;
  checkAndConsume: (req: Request, res: Response) => boolean;
}

export function createRateLimiterController(
  options: RateLimiterOptions
): RateLimitController {
  const buckets = new Map<string, SlidingWindowBucket>();
  allLimiterRegistries.push(buckets);

  // Periodically prune stale entries so long-lived processes stay bounded
  const interval = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }, Math.max(60_000, Math.min(options.windowMs, 5 * 60 * 1000)));
  interval.unref();

  const checkAndConsume = (req: Request, res: Response): boolean => {
    const authedUser = (req as AuthedRequest).user;
    if (options.skipAdmins && authedUser?.is_admin) {
      return true;
    }

    const clientIp = normalizeClientIp(req);
    const keys = [`ip:${clientIp}`];
    if (authedUser?.id) {
      keys.push(`user:${authedUser.id}`);
    }

    const now = Date.now();
    const cutoff = now - options.windowMs;

    const activeBuckets: SlidingWindowBucket[] = [];
    for (const key of keys) {
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { timestamps: [] };
        buckets.set(key, bucket);
      }
      bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

      if (bucket.timestamps.length >= options.maxRequests) {
        const oldestInWindow = bucket.timestamps[0] ?? now;
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldestInWindow + options.windowMs - now) / 1000)
        );
        res.set('Retry-After', String(retryAfterSeconds));
        res.status(429).json({
          ok: false,
          error:
            options.message ||
            `Rate limit exceeded. Please wait ${retryAfterSeconds}s before trying again.`,
          retryAfterSeconds,
        });
        return false;
      }

      activeBuckets.push(bucket);
    }

    for (const bucket of activeBuckets) {
      bucket.timestamps.push(now);
    }
    return true;
  };

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    if (checkAndConsume(req, res)) {
      next();
    }
  };

  return { middleware, checkAndConsume };
}

export function createRateLimiter(options: RateLimiterOptions) {
  return createRateLimiterController(options).middleware;
}

export const authRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  message: 'Too many authentication attempts. Please wait a moment and try again.',
});

export const freshAnalyzeRateLimiterController = createRateLimiterController({
  windowMs: 60 * 1000,
  maxRequests: 6,
  message:
    'Fresh campaign analysis limit reached (max 6/min). Please wait before running another live scrape.',
});

export const analyzeRateLimiter = freshAnalyzeRateLimiterController.middleware;

export const sliceChatRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  message:
    'SLICE AI Co-Pilot rate limit reached (max 20 messages/min). Please wait a moment and try again.',
});

export const folderAndClipRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  message:
    'Folder and clip check limit reached (max 10 checks/min). Please wait a moment and try again.',
});

import type { NextFunction, Request, Response } from 'express';
import type { AuthedRequest } from './auth';

interface SlidingWindowBucket {
  timestamps: number[];
}

const allLimiterRegistries: Array<Map<string, SlidingWindowBucket>> = [];

export function clearRateLimitBuckets(): void {
  for (const registry of allLimiterRegistries) {
    registry.clear();
  }
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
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

  return (req: Request, res: Response, next: NextFunction): void => {
    const authedUser = (req as AuthedRequest).user;
    if (authedUser?.is_admin) {
      next();
      return;
    }

    const forwarded = req.headers['x-forwarded-for'];
    const rawIp =
      (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket.remoteAddress ||
      'anonymous';
    const userPart = authedUser?.id || 'anon';
    const key = `${rawIp}:${userPart}`;

    const now = Date.now();
    const cutoff = now - options.windowMs;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      buckets.set(key, bucket);
    }

    // Evict timestamps outside the sliding window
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
      return;
    }

    bucket.timestamps.push(now);
    next();
  };
}

export const authRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  message: 'Too many authentication attempts. Please wait a moment and try again.',
});

export const analyzeRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  message: 'Too many campaign analysis requests. Please wait a moment and try again.',
});

export const sliceChatRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  message: 'SLICE AI Co-Pilot rate limit reached. Please pause briefly and try again.',
});

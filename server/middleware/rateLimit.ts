import type { NextFunction, Request, Response } from 'express';
import type { AuthedRequest } from './auth';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
  const buckets = new Map<string, RateLimitBucket>();

  // Periodically cleanup expired buckets to prevent memory leak
  const interval = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (now > bucket.resetAt) {
        buckets.delete(key);
      }
    }
  }, 5 * 60 * 1000);
  interval.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const authedUser = (req as AuthedRequest).user;
    // Admins bypass rate limiting
    if (authedUser?.is_admin) {
      next();
      return;
    }

    const key =
      authedUser?.id ||
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket.remoteAddress ||
      'anonymous';

    const now = Date.now();
    let bucket = buckets.get(key);

    if (!bucket || now > bucket.resetAt) {
      bucket = {
        count: 1,
        resetAt: now + options.windowMs,
      };
      buckets.set(key, bucket);
      next();
      return;
    }

    if (bucket.count >= options.maxRequests) {
      const retryAfterSec = Math.ceil((bucket.resetAt - now) / 1000);
      res.set('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error:
          options.message ||
          `Rate limit exceeded. Please wait ${retryAfterSec}s before making another request.`,
      });
      return;
    }

    bucket.count += 1;
    next();
  };
}

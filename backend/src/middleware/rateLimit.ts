import { Request, Response, NextFunction } from 'express';
import Redis from 'ioredis';
import { config, isTest } from '../config';
import { AppError } from '../lib/errors';

/**
 * Fixed-window rate limiter for expensive endpoints (execution start).
 * Uses Redis when REDIS_URL is configured (shared across API instances),
 * otherwise an in-process map (fine for single-instance local dev).
 */
let redis: Redis | null = null;
if (config.REDIS_URL && !isTest) {
  redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true, enableOfflineQueue: false });
  redis.connect().catch(() => {
    redis = null;
  });
  redis.on('error', () => undefined);
}
const memory = new Map<string, { count: number; reset: number }>();

export const rateLimitBackend = () => (redis ? 'redis' : 'memory');

export function rateLimit(limit: number, windowSec: number) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (isTest) return next();
    const k = `rl:${req.auth?.orgId ?? req.ip}:${req.baseUrl}${req.route?.path ?? ''}:${Math.floor(Date.now() / 1000 / windowSec)}`;
    try {
      let count: number;
      if (redis) {
        count = await redis.incr(k);
        if (count === 1) await redis.expire(k, windowSec);
      } else {
        const now = Date.now();
        const e = memory.get(k);
        if (!e || e.reset < now) memory.set(k, { count: 1, reset: now + windowSec * 1000 });
        else e.count++;
        count = memory.get(k)!.count;
        if (memory.size > 5000) memory.clear();
      }
      if (count > limit) return next(new AppError(429, 'RATE_LIMITED', `Too many requests. Limit ${limit}/${windowSec}s`));
      next();
    } catch {
      next(); // fail open on limiter errors; quotas are still enforced in DB
    }
  };
}

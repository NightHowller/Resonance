import { redis } from "./redis";

/**
 * Redis sliding-window rate limiter.
 * Fixed-window counters with TTL — good enough for a local-first app and
 * cheap (2 Redis ops per request).
 */

export type RateLimitResult = { ok: boolean; remaining: number; retryAfterSec: number };

export async function rateLimit(
  key: string,
  limit = parseInt(process.env.RATE_LIMIT_MAX ?? "120", 10),
  windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? "60000", 10),
): Promise<RateLimitResult> {
  const windowSec = Math.ceil(windowMs / 1000);
  const bucket = `rl:${key}:${Math.floor(Date.now() / windowMs)}`;
  try {
    const count = await redis.incr(bucket);
    if (count === 1) await redis.expire(bucket, windowSec + 1);
    const remaining = Math.max(0, limit - count);
    if (count > limit) {
      const ttl = await redis.ttl(bucket);
      return { ok: false, remaining: 0, retryAfterSec: Math.max(1, ttl) };
    }
    return { ok: true, remaining, retryAfterSec: 0 };
  } catch {
    // Redis down — fail open rather than blocking the whole app
    return { ok: true, remaining: limit, retryAfterSec: 0 };
  }
}
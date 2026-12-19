import IORedis from "ioredis";

/**
 * Redis singleton for rate limiting, playback pub/sub (cross-device handoff),
 * party rooms and general caching.
 */

const globalForRedis = globalThis as unknown as {
  redis?: IORedis;
  redisPublisher?: IORedis;
};

function connection(): IORedis {
  return new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: 3,
    lazyConnect: true,
  });
}

export const redis = globalForRedis.redis ?? connection();
export const redisPublisher = globalForRedis.redisPublisher ?? connection();

if (process.env.NODE_ENV !== "production") {
  globalForRedis.redis = redis;
  globalForRedis.redisPublisher = redisPublisher;
}

/** Channel names. */
export const channels = {
  playback: (userId: string) => `resonance:playback:${userId}`,
  party: (code: string) => `resonance:party:${code}`,
  friendActivity: (userId: string) => `resonance:activity:${userId}`,
};
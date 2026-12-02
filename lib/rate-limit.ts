import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const redis = Redis.fromEnv();

export const rateLimits = {
  generate: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "1 m"),
    prefix: "stratify:generate",
  }),

  campaign: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(3, "1 m"),
    prefix: "stratify:campaign",
  }),

  hashtags: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "stratify:hashtags",
  }),

  hook: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "stratify:hook",
  }),

  rewrite: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    prefix: "stratify:rewrite",
  }),
};

export type RateLimitType = keyof typeof rateLimits;

export async function checkRateLimit(
  userId: string,
  type: RateLimitType,
) {
  return rateLimits[type].limit(userId);
}

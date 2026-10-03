import { rateLimit } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import type { Request, Response } from 'express';
import type Redis from 'ioredis';
import { sendError } from './errors';

const handler = (req: Request, res: Response) =>
  sendError(req, res, 429, 'TOO_MANY_REQUESTS', 'Too many requests, please slow down');

/**
 * Counters live in Redis, so every gateway replica shares them.
 * passOnStoreError = fail-open: if Redis is down we stop limiting instead of rejecting all traffic.
 */
export function createLimiters(redis: Redis) {
  const store = (prefix: string) =>
    new RedisStore({
      prefix,
      sendCommand: (command: string, ...args: string[]) => redis.call(command, ...args) as Promise<RedisReply>,
    });

  const common = {
    windowMs: 60_000,
    standardHeaders: 'draft-7' as const,
    legacyHeaders: false,
    passOnStoreError: true,
    handler,
  };

  return {
    globalLimiter: rateLimit({ ...common, limit: 120, store: store('rl:global:') }),
    authLimiter: rateLimit({ ...common, limit: 10, store: store('rl:auth:') }),
  };
}
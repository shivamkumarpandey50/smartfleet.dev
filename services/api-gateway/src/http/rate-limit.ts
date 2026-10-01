import { rateLimit } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { sendError } from './errors';

const handler = (req: Request, res: Response) =>
  sendError(req, res, 429, 'TOO_MANY_REQUESTS', 'Too many requests, please slow down');

// In-memory store: fine for one gateway instance. Day 9-10 moves this to Redis so replicas share counters.
export const globalLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false, handler });
export const authLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, handler });
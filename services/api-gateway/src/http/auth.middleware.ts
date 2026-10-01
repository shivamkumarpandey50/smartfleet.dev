import type { NextFunction, Request, Response } from 'express';
import * as jwt from 'jsonwebtoken';
import { HEADERS } from '@smartfleet/common';
import { sendError } from './errors';

const PUBLIC_ROUTES: { method: string; pattern: RegExp }[] = [
  { method: 'POST', pattern: /^\/api\/auth\/(register|login|refresh|logout)\/?$/ },
  { method: 'GET', pattern: /^\/api\/restaurants(\/[^/]+(\/menu)?)?\/?$/ },
];

export function createAuthMiddleware(secret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.originalUrl.startsWith('/api')) return next();

    // Never trust identity headers coming from the outside.
    delete req.headers[HEADERS.USER_ID];
    delete req.headers[HEADERS.USER_ROLE];

    const path = req.originalUrl.split('?')[0];
    const isPublic = PUBLIC_ROUTES.some((r) => r.method === req.method && r.pattern.test(path));
    const header = req.headers.authorization;

    if (header?.startsWith('Bearer ')) {
      try {
        const payload = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'] }) as jwt.JwtPayload & {
          role?: string;
        };
        req.headers[HEADERS.USER_ID] = payload.sub;
        req.headers[HEADERS.USER_ROLE] = payload.role;
        return next();
      } catch {
        if (!isPublic) return sendError(req, res, 401, 'INVALID_TOKEN', 'Invalid or expired access token');
        return next(); // public route: continue anonymously
      }
    }

    if (isPublic) return next();
    return sendError(req, res, 401, 'UNAUTHORIZED', 'Authentication required');
  };
}
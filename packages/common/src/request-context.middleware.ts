import { randomUUID } from 'crypto';
import { HEADERS } from './constants';

interface Req {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  originalUrl: string;
}
interface Res {
  setHeader(name: string, value: string): void;
  statusCode: number;
  on(event: string, cb: () => void): void;
}

/** Reuses the caller's request ID or creates one, so one ID follows a request across services. */
export function requestIdMiddleware(req: Req, res: Res, next: () => void) {
  const incoming = req.headers[HEADERS.REQUEST_ID];
  const id = (Array.isArray(incoming) ? incoming[0] : incoming) || randomUUID();
  req.headers[HEADERS.REQUEST_ID] = id;
  res.setHeader(HEADERS.REQUEST_ID, id);
  next();
}

/** One structured JSON log line per request. */
export function createHttpLogger(serviceName: string) {
  return (req: Req, res: Res, next: () => void) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      console.log(
        JSON.stringify({
          level: 'info',
          time: new Date().toISOString(),
          service: serviceName,
          requestId: req.headers[HEADERS.REQUEST_ID],
          method: req.method,
          url: req.originalUrl,
          status: res.statusCode,
          durationMs: Number(process.hrtime.bigint() - start) / 1e6,
        }),
      );
    });
    next();
  };
}
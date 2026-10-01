import type { IncomingMessage, ServerResponse } from 'http';
import { createProxyMiddleware } from 'http-proxy-middleware';

type WithOriginalUrl = IncomingMessage & { originalUrl?: string };

export function serviceProxy(target: string) {
  return createProxyMiddleware({
    target,
    changeOrigin: true,
    // Express strips the mount path (e.g. /api/auth) from req.url, and http-proxy-middleware v3 uses that
    // stripped url. So we rebuild the upstream path from originalUrl: /api/auth/login -> /auth/login
    pathRewrite: (_path: string, req: IncomingMessage) => {
      const r = req as WithOriginalUrl;
      return (r.originalUrl ?? r.url ?? '').replace(/^\/api/, '');
    },
    timeout: 10_000,
    proxyTimeout: 10_000,
    on: {
      error: (_err, req, res) => {
        const r = res as ServerResponse;
        if (r.headersSent) return;
        r.writeHead(502, { 'Content-Type': 'application/json' });
        r.end(
          JSON.stringify({
            success: false,
            statusCode: 502,
            message: 'Upstream service unavailable',
            errorCode: 'BAD_GATEWAY',
            requestId: (req as IncomingMessage).headers['x-request-id'],
          }),
        );
      },
    },
  });
}
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import Redis from 'ioredis';
import { createProxyMiddleware } from 'http-proxy-middleware';
import {
  AllExceptionsFilter,
  ResponseInterceptor,
  createHttpLogger,
  requestIdMiddleware,
} from '@smartfleet/common';
import { AppModule } from './app.module';
import { createAuthMiddleware } from './http/auth.middleware';
import { createLimiters } from './http/rate-limit';
import { serviceProxy } from './http/proxy';

async function bootstrap() {
  // bodyParser off: the proxy must stream the raw body to the upstream service.
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const config = app.get(ConfigService);

  const redis = new Redis(config.getOrThrow<string>('REDIS_URL'), { maxRetriesPerRequest: 1, commandTimeout: 1000 });
  redis.on('error', (e) =>
    console.warn(JSON.stringify({ level: 'warn', service: 'api-gateway', message: `redis: ${e.message}` })),
  );
  const { globalLimiter, authLimiter } = createLimiters(redis);

  app.use(requestIdMiddleware, createHttpLogger('api-gateway'), helmet());
  app.enableCors({ origin: config.get<string>('CORS_ORIGIN', 'http://localhost:5173'), credentials: true });
  app.use('/api', globalLimiter);
  app.use('/api/auth', authLimiter);
  app.use(createAuthMiddleware(config.getOrThrow<string>('JWT_ACCESS_SECRET')));

  const userSvc = serviceProxy(config.getOrThrow<string>('USER_SERVICE_URL'));
  const restaurantSvc = serviceProxy(config.getOrThrow<string>('RESTAURANT_SERVICE_URL'));
  const orderSvc = serviceProxy(config.getOrThrow<string>('ORDER_SERVICE_URL'));
  const deliveryUrl = config.getOrThrow<string>('DELIVERY_SERVICE_URL');
  const deliverySvc = serviceProxy(deliveryUrl);
  const notificationSvc = serviceProxy(config.getOrThrow<string>('NOTIFICATION_SERVICE_URL'));
  const analyticsSvc = serviceProxy(config.getOrThrow<string>('ANALYTICS_SERVICE_URL'));

  app.use('/api/auth', userSvc);
  app.use('/api/users', userSvc);
  app.use('/api/admin/users', userSvc);
  app.use('/api/restaurants', restaurantSvc);
  app.use('/api/orders', orderSvc);
  app.use('/api/admin/orders', orderSvc);
  app.use('/api/deliveries', deliverySvc);
  app.use('/api/admin/drivers', deliverySvc);
  app.use('/api/notifications', notificationSvc);
  app.use('/api/admin/analytics', analyticsSvc);
  // Note: /internal/* routes are NOT mounted, so they are unreachable from outside.

  // Live tracking: browsers cannot send an Authorization header on a WebSocket, so the upgrade is passed through
  // untouched and delivery-service authenticates the first message (the access token).
  const wsProxy = createProxyMiddleware({
    target: deliveryUrl,
    ws: true,
    changeOrigin: true,
    pathRewrite: { '^/api/ws': '/ws' },
  });
  app.use('/api/ws', wsProxy);
  if (wsProxy.upgrade) app.getHttpServer().on('upgrade', wsProxy.upgrade);

  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.enableShutdownHooks();

  await app.listen(Number(config.get('GATEWAY_PORT', 3000)));
}
bootstrap();
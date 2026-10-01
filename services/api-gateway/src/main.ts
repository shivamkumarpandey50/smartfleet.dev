import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import {
  AllExceptionsFilter,
  ResponseInterceptor,
  createHttpLogger,
  requestIdMiddleware,
} from '@smartfleet/common';
import { AppModule } from './app.module';
import { createAuthMiddleware } from './http/auth.middleware';
import { authLimiter, globalLimiter } from './http/rate-limit';
import { serviceProxy } from './http/proxy';

async function bootstrap() {
  // bodyParser off: the proxy must stream the raw body to the upstream service.
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const config = app.get(ConfigService);

  app.use(requestIdMiddleware, createHttpLogger('api-gateway'), helmet());
  app.enableCors({ origin: config.get<string>('CORS_ORIGIN', 'http://localhost:5173'), credentials: true });
  app.use('/api', globalLimiter);
  app.use('/api/auth', authLimiter);
  app.use(createAuthMiddleware(config.getOrThrow<string>('JWT_ACCESS_SECRET')));

  const userSvc = serviceProxy(config.getOrThrow<string>('USER_SERVICE_URL'));
  const restaurantSvc = serviceProxy(config.getOrThrow<string>('RESTAURANT_SERVICE_URL'));
  const orderSvc = serviceProxy(config.getOrThrow<string>('ORDER_SERVICE_URL'));

  app.use('/api/auth', userSvc);
  app.use('/api/users', userSvc);
  app.use('/api/admin/users', userSvc);
  app.use('/api/restaurants', restaurantSvc);
  app.use('/api/orders', orderSvc);
  app.use('/api/admin/orders', orderSvc);
  // Note: /internal/* routes are NOT mounted, so they are unreachable from outside.

  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.enableShutdownHooks();

  await app.listen(Number(config.get('GATEWAY_PORT', 3000)));
}
bootstrap();
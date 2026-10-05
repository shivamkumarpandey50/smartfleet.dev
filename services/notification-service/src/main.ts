import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import {
  AllExceptionsFilter,
  ResponseInterceptor,
  createHttpLogger,
  requestIdMiddleware,
} from '@smartfleet/common';
import { AppModule } from './app.module';

process.env.SERVICE_NAME = 'notification-service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(requestIdMiddleware, createHttpLogger('notification-service'));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.enableShutdownHooks();
  await app.listen(Number(process.env.NOTIFICATION_SERVICE_PORT ?? 3005));
}
bootstrap();
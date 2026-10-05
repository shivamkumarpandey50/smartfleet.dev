import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DeliveriesModule } from './deliveries/deliveries.module';
import { HealthController } from './health.controller';
import { OutboxModule } from './outbox/outbox.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    PrismaModule,
    RedisModule,
    OutboxModule,
    DeliveriesModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
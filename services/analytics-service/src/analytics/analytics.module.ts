import { Module } from '@nestjs/common';
import { AnalyticsConsumer } from './analytics.consumer';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { KafkaStatsService } from './kafka-stats.service';

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AnalyticsConsumer, KafkaStatsService],
})
export class AnalyticsModule {}
import { Controller, DefaultValuePipe, Get, ParseIntPipe, Query } from '@nestjs/common';
import { Auth, Role } from '@smartfleet/common';
import { AnalyticsService } from './analytics.service';
import { KafkaStatsService } from './kafka-stats.service';

@Controller('admin/analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly kafkaStats: KafkaStatsService,
  ) {}

  @Get() @Auth(Role.ADMIN)
  summary(@Query('days', new DefaultValuePipe(7), ParseIntPipe) days: number) {
    return this.analytics.summary(days);
  }

  @Get('kafka') @Auth(Role.ADMIN)
  kafka() {
    return this.kafkaStats.topics();
  }
}
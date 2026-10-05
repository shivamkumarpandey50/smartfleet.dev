import { Controller, DefaultValuePipe, Get, ParseIntPipe, Query } from '@nestjs/common';
import { Auth, Role } from '@smartfleet/common';
import { AnalyticsService } from './analytics.service';

@Controller('admin/analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get() @Auth(Role.ADMIN)
  summary(@Query('days', new DefaultValuePipe(7), ParseIntPipe) days: number) {
    return this.analytics.summary(days);
  }
}
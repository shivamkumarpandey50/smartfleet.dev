import { Controller, Get } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { PrismaService } from './prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      // 503 makes Kubernetes readiness probes fail (Day 22).
      throw new AppException('DEPENDENCY_DOWN', 'Database unreachable', 503);
    }
    return { status: 'ok', service: process.env.SERVICE_NAME ?? 'service', database: 'up' };
  }
}
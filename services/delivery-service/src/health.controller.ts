import { Controller, Get } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { PrismaService } from './prisma/prisma.service';
import { RedisService } from './redis/redis.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new AppException('DEPENDENCY_DOWN', 'Database unreachable', 503);
    }
    // Redis down = degraded, not dead: the service still works (fail-open paths use the database).
    const redis = (await this.redis.ping()) ? 'up' : 'down';
    return { status: redis === 'up' ? 'ok' : 'degraded', service: 'delivery-service', database: 'up', redis };
  }
}
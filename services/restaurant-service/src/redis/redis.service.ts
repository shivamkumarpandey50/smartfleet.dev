import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;

  constructor(config: ConfigService) {
    // Short timeouts: a slow or dead Redis must never make API requests hang.
    this.client = new Redis(config.getOrThrow<string>('REDIS_URL'), { maxRetriesPerRequest: 1, commandTimeout: 1000 });
    // Without an 'error' listener ioredis prints noisy "Unhandled error event" lines.
    this.client.on('error', (err) => this.logger.warn(`Redis error: ${err.message}`));
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }
}
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

/** Cache-aside helper. Fail-open: if Redis is slow or down we simply read from the database. */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);

  constructor(private readonly redis: RedisService) {}

  async getOrSet<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    try {
      const cached = await this.redis.client.get(key);
      if (cached !== null) return JSON.parse(cached) as T;
    } catch (e) {
      this.logger.warn(`cache read failed (${key}): ${(e as Error).message}`);
    }

    // If the loader throws (for example 404), nothing is cached: no negative caching.
    const value = await loader();

    try {
      // +-10% jitter so many keys written together do not all expire at the same instant.
      const ttl = Math.round(ttlSeconds * (0.9 + Math.random() * 0.2));
      await this.redis.client.set(key, JSON.stringify(value), 'EX', ttl);
    } catch (e) {
      this.logger.warn(`cache write failed (${key}): ${(e as Error).message}`);
    }
    return value;
  }

  async invalidate(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.redis.client.del(...keys);
    } catch (e) {
      this.logger.warn(`cache invalidate failed (${keys.join(',')}): ${(e as Error).message}`);
    }
  }
}
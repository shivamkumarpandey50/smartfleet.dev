import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from './redis.service';

export type ReleaseLock = () => Promise<void>;

// Delete only if the value is still OUR token. Otherwise our lock may have expired and been taken by someone else.
const RELEASE_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

@Injectable()
export class RedisLockService {
  private readonly logger = new Logger(RedisLockService.name);

  constructor(private readonly redis: RedisService) {}

  /** SET key token NX PX ttl: atomic "create only if missing, with an expiry". Returns a release function or null. */
  async acquire(key: string, ttlMs: number): Promise<ReleaseLock | null> {
    const token = randomUUID();
    const result = await this.redis.client.set(key, token, 'PX', ttlMs, 'NX');
    if (result !== 'OK') return null;

    return async () => {
      try {
        await this.redis.client.eval(RELEASE_SCRIPT, 1, key, token);
      } catch (e) {
        this.logger.warn(`lock release failed (${key}): ${(e as Error).message}`); // TTL will free it anyway
      }
    };
  }
}
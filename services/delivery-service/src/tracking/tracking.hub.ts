import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type Redis from 'ioredis';
import type { WebSocket } from 'ws';
import { RedisService } from '../redis/redis.service';

export const trackingChannel = (orderId: string) => `tracking:order:${orderId}`;
const lastKey = (orderId: string) => `tracking:last:${orderId}`;

export interface LastLocation {
  lat: number;
  lng: number;
  ts: number;
}

/** Fan-out of live updates: Redis Pub/Sub between instances, plain WebSocket sends to the local viewers. */
@Injectable()
export class TrackingHub implements OnModuleDestroy {
  private readonly logger = new Logger(TrackingHub.name);
  private readonly sub: Redis;
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly joined = new Map<WebSocket, Set<string>>();

  constructor(private readonly redis: RedisService) {
    // A connection in subscriber mode cannot run normal commands, so Pub/Sub gets its own connection.
    this.sub = redis.client.duplicate();
    this.sub.on('error', (e) => this.logger.warn(`redis subscriber: ${e.message}`));
    this.sub.on('message', (channel, raw) => {
      for (const ws of this.rooms.get(channel) ?? []) if (ws.readyState === ws.OPEN) ws.send(raw);
    });
  }

  async join(channel: string, ws: WebSocket): Promise<void> {
    if (!this.rooms.has(channel)) {
      await this.sub.subscribe(channel);
      if (!this.rooms.has(channel)) this.rooms.set(channel, new Set());
    }
    this.rooms.get(channel)?.add(ws);
    const mine = this.joined.get(ws) ?? new Set<string>();
    mine.add(channel);
    this.joined.set(ws, mine);
  }

  leave(ws: WebSocket): void {
    for (const channel of this.joined.get(ws) ?? []) {
      const room = this.rooms.get(channel);
      room?.delete(ws);
      if (room && room.size === 0) {
        this.rooms.delete(channel);
        void this.sub.unsubscribe(channel).catch(() => undefined);
      }
    }
    this.joined.delete(ws);
  }

  /** Fail-open: live tracking is a nice-to-have, a Redis problem must never break a delivery action. */
  async publish(orderId: string, message: object): Promise<void> {
    try {
      await this.redis.client.publish(trackingChannel(orderId), JSON.stringify(message));
    } catch (e) {
      this.logger.warn(`publish failed: ${(e as Error).message}`);
    }
  }

  publishStatus(orderId: string, status: string): Promise<void> {
    return this.publish(orderId, { type: 'status', orderId, status });
  }

  async remember(orderId: string, lat: number, lng: number, ts: number): Promise<void> {
    try {
      await this.redis.client.set(lastKey(orderId), JSON.stringify({ lat, lng, ts }), 'EX', 600);
    } catch (e) {
      this.logger.warn(`remember failed: ${(e as Error).message}`);
    }
  }

  async lastKnown(orderId: string): Promise<LastLocation | null> {
    try {
      const raw = await this.redis.client.get(lastKey(orderId));
      return raw ? (JSON.parse(raw) as LastLocation) : null;
    } catch {
      return null;
    }
  }

  onModuleDestroy() {
    this.sub.disconnect();
  }
}
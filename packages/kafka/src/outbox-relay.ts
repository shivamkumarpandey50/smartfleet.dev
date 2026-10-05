import type { LoggerLike } from './client';
import type { EventEnvelope } from './envelope';
import type { EventPublisher } from './publisher';

export interface OutboxRow {
  id: string;
  topic: string;
  key: string;
  payload: unknown; // the full EventEnvelope as stored in the database
}

/** Each service implements this on top of its own Prisma client. */
export interface OutboxStore {
  fetchUnpublished(limit: number): Promise<OutboxRow[]>;
  markPublished(id: string): Promise<void>;
}

export interface OutboxRelayOptions {
  intervalMs?: number; // default 500
  batchSize?: number; // default 50
  logger?: LoggerLike;
}

/**
 * Polls the outbox table and publishes rows in creation order (one by one, so per-key order is preserved).
 * Delivery is at-least-once: if we crash between "published" and "markPublished", the row is sent again.
 * That is why every consumer must be idempotent. On failure it backs off (max 30s) instead of spamming logs.
 */
export class OutboxRelay {
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private failures = 0;
  private readonly intervalMs: number;
  private readonly batchSize: number;
  private readonly log: LoggerLike;

  constructor(
    private readonly store: OutboxStore,
    private readonly publisher: EventPublisher,
    opts: OutboxRelayOptions = {},
  ) {
    this.intervalMs = opts.intervalMs ?? 500;
    this.batchSize = opts.batchSize ?? 50;
    this.log = opts.logger ?? console;
  }

  start(): void {
    this.stopped = false;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), ms);
  }

  private async tick(): Promise<void> {
    let nextDelay = this.intervalMs;
    try {
      const rows = await this.store.fetchUnpublished(this.batchSize);
      for (const row of rows) {
        await this.publisher.publish(row.topic, row.payload as EventEnvelope, row.key);
        await this.store.markPublished(row.id);
      }
      this.failures = 0;
      if (rows.length === this.batchSize) nextDelay = 0; // more rows are probably waiting
    } catch (e) {
      this.failures++;
      nextDelay = Math.min(this.intervalMs * 2 ** this.failures, 30_000);
      this.log.warn(`outbox relay failed (${(e as Error).message}); retry in ${nextDelay}ms`);
    }
    this.schedule(nextDelay);
  }
}
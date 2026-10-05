import type { Consumer, EachMessagePayload, KafkaMessage } from 'kafkajs';
import { createKafka, KafkaConnectionConfig, LoggerLike } from './client';
import { EventEnvelope, NonRetryableError, parseEnvelope } from './envelope';
import { EventPublisher } from './publisher';
import { dlqTopic } from './topics';

export interface MessageContext {
  topic: string;
  partition: number;
  offset: string;
}

export type EventHandler = (event: EventEnvelope, ctx: MessageContext) => Promise<void>;

export interface EventConsumerOptions extends KafkaConnectionConfig {
  groupId: string;
  topics: string[];
  handler: EventHandler;
  maxAttempts?: number; // default 4
  baseDelayMs?: number; // default 500 -> 500, 1000, 2000 ...
  maxDelayMs?: number; // default 5000
  logger?: LoggerLike;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * At-least-once consumer:
 *  - offsets are committed only after the handler finished (or the message went to the DLQ)
 *  - handler errors are retried with exponential backoff
 *  - exhausted retries, NonRetryableError and unparseable messages go to "<topic>.dlq"
 * Keep (total retry time) well below the 30s session timeout, otherwise the group rebalances.
 * Retrying in-process blocks that partition ("head-of-line blocking"): fine for small volumes.
 */
export class EventConsumer {
  private consumer: Consumer | null = null;
  private stopped = false;
  private readonly dlq: EventPublisher;
  private readonly log: LoggerLike;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;

  constructor(private readonly opts: EventConsumerOptions) {
    this.dlq = new EventPublisher({ brokers: opts.brokers, clientId: `${opts.clientId}-dlq` });
    this.log = opts.logger ?? console;
    this.maxAttempts = opts.maxAttempts ?? 4;
    this.baseDelayMs = opts.baseDelayMs ?? 500;
    this.maxDelayMs = opts.maxDelayMs ?? 5000;
  }

  /** Non-blocking. Keeps retrying until Kafka and the topics are available, so services can boot before Kafka. */
  start(): void {
    void this.startLoop();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.consumer?.disconnect().catch(() => undefined);
    await this.dlq.disconnect();
  }

  private async startLoop(): Promise<void> {
    let delay = 1000;
    while (!this.stopped) {
      const consumer = createKafka(this.opts).consumer({
        groupId: this.opts.groupId,
        sessionTimeout: 30_000,
        heartbeatInterval: 3_000,
      });
      try {
        await consumer.connect();
        for (const topic of this.opts.topics) await consumer.subscribe({ topic, fromBeginning: true });
        await consumer.run({ eachMessage: (payload) => this.handle(payload) });
        this.consumer = consumer;
        this.log.log(`consumer "${this.opts.groupId}" running on [${this.opts.topics.join(', ')}]`);
        return;
      } catch (e) {
        await consumer.disconnect().catch(() => undefined);
        this.log.warn(`consumer "${this.opts.groupId}" cannot start (${(e as Error).message}); retry in ${delay}ms`);
        await sleep(delay);
        delay = Math.min(delay * 2, 15_000);
      }
    }
  }

  private async handle({ topic, partition, message }: EachMessagePayload): Promise<void> {
    const ctx: MessageContext = { topic, partition, offset: message.offset };
    const raw = message.value?.toString() ?? '';

    let event: EventEnvelope;
    try {
      event = parseEnvelope(raw);
    } catch (e) {
      await this.toDlq(ctx, message, raw, `invalid envelope: ${(e as Error).message}`, 0);
      return;
    }

    for (let attempt = 1; ; attempt++) {
      try {
        await this.opts.handler(event, ctx);
        return;
      } catch (e) {
        const err = e as Error;
        if (err instanceof NonRetryableError || attempt >= this.maxAttempts) {
          await this.toDlq(ctx, message, raw, err.message, attempt);
          return;
        }
        const wait = Math.min(this.baseDelayMs * 2 ** (attempt - 1), this.maxDelayMs);
        this.log.warn(
          `${topic}[${partition}]@${ctx.offset} attempt ${attempt}/${this.maxAttempts} failed: ${err.message}; retry in ${wait}ms`,
        );
        await sleep(wait);
      }
    }
  }

  private async toDlq(ctx: MessageContext, message: KafkaMessage, raw: string, error: string, attempts: number) {
    this.log.error(`-> DLQ ${dlqTopic(ctx.topic)} (${ctx.topic}[${ctx.partition}]@${ctx.offset}): ${error}`);
    // If this publish fails the error propagates, the offset is NOT committed and the message is redelivered.
    await this.dlq.publishRaw(dlqTopic(ctx.topic), message.key?.toString() ?? null, raw, {
      'x-original-topic': ctx.topic,
      'x-original-partition': String(ctx.partition),
      'x-original-offset': ctx.offset,
      'x-consumer-group': this.opts.groupId,
      'x-attempts': String(attempts),
      'x-error': error.slice(0, 500),
    });
  }
}
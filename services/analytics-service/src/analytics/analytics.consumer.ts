import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALL_TOPICS, EventConsumer, NonRetryableError } from '@smartfleet/kafka';
import type { EventEnvelope } from '@smartfleet/kafka';
import { AnalyticsService } from './analytics.service';

@Injectable()
export class AnalyticsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly consumer: EventConsumer;

  constructor(
    private readonly analytics: AnalyticsService,
    config: ConfigService,
  ) {
    this.consumer = new EventConsumer({
      brokers: config.getOrThrow<string>('KAFKA_BROKERS'),
      clientId: 'analytics-service',
      groupId: 'analytics-service',
      topics: ALL_TOPICS,
      handler: (event) => this.handle(event),
      logger: new Logger(AnalyticsConsumer.name),
    });
  }

  onModuleInit() {
    this.consumer.start();
  }

  async onModuleDestroy() {
    await this.consumer.stop();
  }

  private async handle(event: EventEnvelope): Promise<void> {
    if (event.version !== 1) throw new NonRetryableError(`unsupported ${event.type} version ${event.version}`);
    await this.analytics.record(event);
  }
}
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALL_TOPICS, EventConsumer, NonRetryableError } from '@smartfleet/kafka';
import type { EventEnvelope } from '@smartfleet/kafka';
import { buildNotifications } from './messages';
import { NotificationsService } from './notifications.service';

@Injectable()
export class NotificationsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly consumer: EventConsumer;

  constructor(
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    this.consumer = new EventConsumer({
      brokers: config.getOrThrow<string>('KAFKA_BROKERS'),
      clientId: 'notification-service',
      groupId: 'notification-service', // its own group: it receives every event independently of other services
      topics: ALL_TOPICS,
      handler: (event) => this.handle(event),
      logger: new Logger(NotificationsConsumer.name),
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
    await this.notifications.record(event.eventId, event.type, buildNotifications(event));
  }
}
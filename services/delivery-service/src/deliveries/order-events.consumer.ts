import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventConsumer, NonRetryableError, TOPICS } from '@smartfleet/kafka';
import type { EventEnvelope, OrderCancelledV1, OrderConfirmedV1, OrderReadyV1 } from '@smartfleet/kafka';
import { DeliveriesService } from './deliveries.service';

@Injectable()
export class OrderEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly consumer: EventConsumer;

  constructor(
    private readonly deliveries: DeliveriesService,
    config: ConfigService,
  ) {
    this.consumer = new EventConsumer({
      brokers: config.getOrThrow<string>('KAFKA_BROKERS'),
      clientId: 'delivery-service',
      groupId: 'delivery-service', // all delivery-service instances share one group: each partition goes to one instance
      topics: [TOPICS.ORDER_CONFIRMED, TOPICS.ORDER_READY, TOPICS.ORDER_CANCELLED],
      handler: (event) => this.handle(event),
      logger: new Logger(OrderEventsConsumer.name),
    });
  }

  onModuleInit() {
    this.consumer.start();
  }

  async onModuleDestroy() {
    await this.consumer.stop();
  }

  private async handle(event: EventEnvelope): Promise<void> {
    if (event.version !== 1) {
      throw new NonRetryableError(`unsupported ${event.type} version ${event.version}`);
    }
    switch (event.type) {
      case TOPICS.ORDER_CONFIRMED:
        return this.deliveries.createForOrderEvent(event.eventId, event.payload as OrderConfirmedV1);
      case TOPICS.ORDER_READY:
        return this.deliveries.markReady(event.eventId, (event.payload as OrderReadyV1).orderId, event.occurredAt);
      case TOPICS.ORDER_CANCELLED:
        return this.deliveries.cancelForOrder(event.eventId, event.payload as OrderCancelledV1);
      default:
        throw new NonRetryableError(`unexpected event type ${event.type}`);
    }
  }
}
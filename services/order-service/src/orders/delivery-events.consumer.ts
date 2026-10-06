import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventConsumer, NonRetryableError, TOPICS } from '@smartfleet/kafka';
import type { DeliveryDeliveredV1, DeliveryPickedUpV1, EventEnvelope } from '@smartfleet/kafka';
import { OrderStatus } from '../../generated/prisma';
import { DeliverySyncService } from './delivery-sync.service';

@Injectable()
export class DeliveryEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly consumer: EventConsumer;

  constructor(
    private readonly sync: DeliverySyncService,
    config: ConfigService,
  ) {
    this.consumer = new EventConsumer({
      brokers: config.getOrThrow<string>('KAFKA_BROKERS'),
      clientId: 'order-service-consumer',
      groupId: 'order-service',
      topics: [TOPICS.DELIVERY_PICKED_UP, TOPICS.DELIVERY_DELIVERED],
      handler: (event) => this.handle(event),
      logger: new Logger(DeliveryEventsConsumer.name),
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
    switch (event.type) {
      case TOPICS.DELIVERY_PICKED_UP:
        // Picked up and on the way: PICKED_UP, then OUT_FOR_DELIVERY.
        return this.sync.advanceTo(
          event.eventId,
          (event.payload as DeliveryPickedUpV1).orderId,
          OrderStatus.OUT_FOR_DELIVERY,
          'Driver picked up the order',
        );
      case TOPICS.DELIVERY_DELIVERED:
        return this.sync.advanceTo(
          event.eventId,
          (event.payload as DeliveryDeliveredV1).orderId,
          OrderStatus.DELIVERED,
          'Driver completed the delivery',
        );
      default:
        throw new NonRetryableError(`unexpected event type ${event.type}`);
    }
  }
}
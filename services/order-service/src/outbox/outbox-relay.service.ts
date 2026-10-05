import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventPublisher, OutboxRelay } from '@smartfleet/kafka';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly publisher: EventPublisher;
  private readonly relay: OutboxRelay;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.publisher = new EventPublisher({
      brokers: config.getOrThrow<string>('KAFKA_BROKERS'),
      clientId: `${process.env.SERVICE_NAME ?? 'service'}-producer`,
    });
    this.relay = new OutboxRelay(
      {
        fetchUnpublished: (limit) =>
          this.prisma.outboxEvent.findMany({
            where: { publishedAt: null },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: limit,
            select: { id: true, topic: true, key: true, payload: true },
          }),
        markPublished: async (id) => {
          await this.prisma.outboxEvent.update({ where: { id }, data: { publishedAt: new Date() } });
        },
      },
      this.publisher,
      { logger: this.logger },
    );
  }

  onModuleInit() {
    this.relay.start();
  }

  async onModuleDestroy() {
    await this.relay.stop();
    await this.publisher.disconnect();
  }
}
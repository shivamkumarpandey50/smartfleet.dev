import { Injectable } from '@nestjs/common';
import { TOPICS } from '@smartfleet/kafka';
import type { EventEnvelope, PaymentCompletedV1 } from '@smartfleet/kafka';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';

const COUNTERS = [
  'ordersCreated',
  'ordersConfirmed',
  'ordersCancelled',
  'paymentsCompleted',
  'revenuePaise',
  'deliveriesCreated',
  'deliveriesAccepted',
] as const;
type Counter = (typeof COUNTERS)[number];

function increments(event: EventEnvelope): Partial<Record<Counter, number>> | null {
  switch (event.type) {
    case TOPICS.ORDER_CREATED:
      return { ordersCreated: 1 };
    case TOPICS.ORDER_CONFIRMED:
      return { ordersConfirmed: 1 };
    case TOPICS.ORDER_CANCELLED:
      return { ordersCancelled: 1 };
    case TOPICS.PAYMENT_COMPLETED:
      return { paymentsCompleted: 1, revenuePaise: (event.payload as PaymentCompletedV1).amountPaise };
    case TOPICS.DELIVERY_CREATED:
      return { deliveriesCreated: 1 };
    case TOPICS.DELIVERY_ACCEPTED:
      return { deliveriesAccepted: 1 };
    default:
      return null;
  }
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Counters are NOT naturally idempotent (a replay would count twice), so the event is claimed in
   * processed_events inside the same transaction as the increment.
   */
  async record(event: EventEnvelope): Promise<void> {
    const inc = increments(event);
    if (!inc) return;

    const day = new Date(event.occurredAt);
    day.setUTCHours(0, 0, 0, 0);

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.processedEvent.createMany({
        data: [{ consumer: 'analytics-service', eventId: event.eventId }],
        skipDuplicates: true,
      });
      if (claimed.count === 0) return; // duplicate event

      const update: Prisma.DailyMetricUpdateInput = {};
      for (const [key, value] of Object.entries(inc) as [Counter, number][]) update[key] = { increment: value };
      // If two events create the same new day at once, one upsert can fail; the consumer simply retries it.
      await tx.dailyMetric.upsert({ where: { day }, create: { day, ...inc }, update });
    });
  }

  async summary(days: number) {
    const rows = await this.prisma.dailyMetric.findMany({ orderBy: { day: 'desc' }, take: Math.min(Math.max(days, 1), 90) });
    const totals = Object.fromEntries(COUNTERS.map((c) => [c, rows.reduce((sum, r) => sum + r[c], 0)])) as Record<Counter, number>;
    return {
      days: rows.map(({ day, ...rest }) => ({ day: day.toISOString().slice(0, 10), ...rest })),
      totals,
    };
  }
}
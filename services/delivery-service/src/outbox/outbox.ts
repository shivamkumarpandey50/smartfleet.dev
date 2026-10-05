import { createEnvelope } from '@smartfleet/kafka';
import type { Prisma } from '../../generated/prisma';

/** Builds an outbox row. correlationId = orderId so every event of one order can be traced together. */
export function outboxData<T extends object>(
  topic: string,
  key: string,
  payload: T,
  correlationId: string,
): Prisma.OutboxEventCreateInput {
  const envelope = createEnvelope(topic, payload, { correlationId });
  return { id: envelope.eventId, topic, key, payload: envelope as unknown as Prisma.InputJsonValue };
}
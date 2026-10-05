import { randomUUID } from 'crypto';

export interface EventEnvelope<T = unknown> {
  eventId: string; // unique per event: the idempotency key for consumers
  type: string; // equals the topic name
  version: number; // payload schema version
  occurredAt: string; // ISO timestamp
  correlationId: string; // we use the orderId, so one order can be traced end to end
  payload: T;
}

/** Throw this from a handler when retrying cannot help (bad data, unsupported version). Goes straight to the DLQ. */
export class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

export function createEnvelope<T>(
  type: string,
  payload: T,
  opts: { correlationId?: string; version?: number } = {},
): EventEnvelope<T> {
  const eventId = randomUUID();
  return {
    eventId,
    type,
    version: opts.version ?? 1,
    occurredAt: new Date().toISOString(),
    correlationId: opts.correlationId ?? eventId,
    payload,
  };
}

export function parseEnvelope(raw: string): EventEnvelope {
  const v = JSON.parse(raw) as Partial<EventEnvelope> | null;
  if (
    !v ||
    typeof v !== 'object' ||
    typeof v.eventId !== 'string' ||
    typeof v.type !== 'string' ||
    typeof v.version !== 'number' ||
    typeof v.occurredAt !== 'string' ||
    typeof v.correlationId !== 'string' ||
    typeof v.payload !== 'object' ||
    v.payload === null
  ) {
    throw new Error('not a valid event envelope');
  }
  return v as EventEnvelope;
}
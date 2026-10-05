import { Partitioners, Producer } from 'kafkajs';
import { createKafka, KafkaConnectionConfig } from './client';
import type { EventEnvelope } from './envelope';

export class EventPublisher {
  private readonly producer: Producer;
  private connected = false;
  private connecting: Promise<void> | null = null;

  constructor(cfg: KafkaConnectionConfig) {
    this.producer = createKafka(cfg).producer({
      idempotent: true, // broker-side dedupe of producer retries
      maxInFlightRequests: 1, // keeps order within a partition even when retrying
      allowAutoTopicCreation: false,
      createPartitioner: Partitioners.DefaultPartitioner,
    });
  }

  /** Lazy connect: the service can start (and serve HTTP) while Kafka is down. */
  private ensureConnected(): Promise<void> {
    if (this.connected) return Promise.resolve();
    this.connecting ??= this.producer
      .connect()
      .then(() => {
        this.connected = true;
      })
      .finally(() => {
        this.connecting = null;
      });
    return this.connecting;
  }

  async publish(topic: string, envelope: EventEnvelope, key: string, headers: Record<string, string> = {}): Promise<void> {
    await this.publishRaw(topic, key, JSON.stringify(envelope), {
      eventType: envelope.type,
      eventId: envelope.eventId,
      ...headers,
    });
  }

  /** Sends a value as-is (used for the DLQ, where the original bytes may not even be valid JSON). */
  async publishRaw(topic: string, key: string | null, value: string, headers: Record<string, string> = {}): Promise<void> {
    await this.ensureConnected();
    await this.producer.send({ topic, acks: -1, messages: [{ key, value, headers }] });
  }

  async disconnect(): Promise<void> {
    if (this.connected) await this.producer.disconnect().catch(() => undefined);
    this.connected = false;
  }
}
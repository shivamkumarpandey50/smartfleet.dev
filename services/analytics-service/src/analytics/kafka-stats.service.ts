import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '@smartfleet/common';
import { ALL_TOPICS, dlqTopic, getTopicStats } from '@smartfleet/kafka';
import type { TopicStat } from '@smartfleet/kafka';

@Injectable()
export class KafkaStatsService {
  constructor(private readonly config: ConfigService) {}

  async topics() {
    const names = ALL_TOPICS.flatMap((t) => [t, dlqTopic(t)]);
    const cfg = { brokers: this.config.getOrThrow<string>('KAFKA_BROKERS'), clientId: 'analytics-service-admin' };

    let stats: TopicStat[];
    try {
      stats = await Promise.race([
        getTopicStats(cfg, names),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), 4000)),
      ]);
    } catch {
      throw new AppException('KAFKA_UNAVAILABLE', 'Kafka is unreachable', 503);
    }

    const byName = new Map(stats.map((s) => [s.topic, s.messages]));
    return ALL_TOPICS.map((t) => ({
      topic: t,
      messages: byName.get(t) ?? 0,
      dlqMessages: byName.get(dlqTopic(t)) ?? 0,
    }));
  }
}
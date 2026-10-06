import { createKafka, KafkaConnectionConfig } from './client';

export interface TopicStat {
  topic: string;
  messages: number; // sum over partitions of (high watermark - low watermark)
}

export async function getTopicStats(cfg: KafkaConnectionConfig, topics: string[]): Promise<TopicStat[]> {
  const admin = createKafka(cfg).admin();
  await admin.connect();
  try {
    const stats: TopicStat[] = [];
    for (const topic of topics) {
      const offsets = await admin.fetchTopicOffsets(topic);
      stats.push({ topic, messages: offsets.reduce((sum, o) => sum + (Number(o.high) - Number(o.low)), 0) });
    }
    return stats;
  } finally {
    await admin.disconnect().catch(() => undefined);
  }
}
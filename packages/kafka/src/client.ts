import { Kafka, logLevel } from 'kafkajs';

export interface KafkaConnectionConfig {
  brokers: string; // comma separated, e.g. "localhost:9092"
  clientId: string;
}

/** Nest's Logger, console and most loggers fit this. */
export interface LoggerLike {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export function createKafka(cfg: KafkaConnectionConfig): Kafka {
  return new Kafka({
    clientId: cfg.clientId,
    brokers: cfg.brokers.split(',').map((b) => b.trim()),
    logLevel: logLevel.WARN,
    retry: { initialRetryTime: 300, retries: 6 },
  });
}
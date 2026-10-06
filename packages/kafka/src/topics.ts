export const TOPICS = {
  ORDER_CREATED: 'order.created',
  PAYMENT_COMPLETED: 'payment.completed',
  ORDER_CONFIRMED: 'order.confirmed',
  ORDER_CANCELLED: 'order.cancelled',
  ORDER_READY: 'order.ready',
  DELIVERY_CREATED: 'delivery.created',
  DELIVERY_ACCEPTED: 'delivery.accepted',
  DELIVERY_PICKED_UP: 'delivery.picked_up',
  DELIVERY_DELIVERED: 'delivery.delivered',
} as const;

export type TopicName = (typeof TOPICS)[keyof typeof TOPICS];

export const ALL_TOPICS: TopicName[] = Object.values(TOPICS);

/** Dead-letter topic of a source topic: "order.confirmed" -> "order.confirmed.dlq". */
export const dlqTopic = (topic: string) => `${topic}.dlq`;
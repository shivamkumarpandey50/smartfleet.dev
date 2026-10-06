import type { Order, OrderStatus, Restaurant } from './types';

export interface AppNotification {
  id: string;
  eventId: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface NearbyRestaurant extends Restaurant {
  distanceMeters: number;
}

export interface DailyMetric {
  day: string;
  ordersCreated: number;
  ordersConfirmed: number;
  ordersCancelled: number;
  paymentsCompleted: number;
  revenuePaise: number;
  deliveriesCreated: number;
  deliveriesAccepted: number;
  deliveriesDelivered: number;
}

export interface AnalyticsSummary {
  days: DailyMetric[];
  totals: Omit<DailyMetric, 'day'>;
}

export interface KafkaTopicStat {
  topic: string;
  messages: number;
  dlqMessages: number;
}

export interface AdminOrdersPage {
  items: Order[];
  total: number;
  limit: number;
  offset: number;
  byStatus: { status: OrderStatus; count: number; totalPaise: number }[];
}

export interface OutboxEvent {
  id: string;
  topic: string;
  key: string;
  createdAt: string;
  publishedAt: string | null;
}

export interface OutboxSummary {
  unpublished: number;
  events: OutboxEvent[];
}

export interface Partner {
  id: string;
  userId: string;
  status: 'OFFLINE' | 'AVAILABLE' | 'BUSY';
  rating: number;
  activeDeliveries: number;
  locationUpdatedAt: string | null;
}

export interface PartnerList {
  items: Partner[];
  total: number;
  limit: number;
  offset: number;
}

export interface NearbyDriver {
  id: string;
  userId: string;
  rating: number;
  activeDeliveries: number;
  distanceMeters: number;
}

export interface Delivery {
  id: string;
  orderId: string;
  customerId: string;
  restaurantId: string;
  pickupLat: number;
  pickupLng: number;
  dropLat: number;
  dropLng: number;
  status: 'PENDING' | 'ACCEPTED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
  partnerId: string | null;
  readyForPickup: boolean;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  offers?: { rank: number; distanceMeters: number }[];
  acceptedAt: string | null;
  createdAt: string;
}

export interface ServiceHealth {
  service: string;
  up: boolean;
  latencyMs: number;
  details?: Record<string, unknown>;
  error?: string;
}
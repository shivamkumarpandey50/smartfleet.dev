import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class OrderClient {
  constructor(private readonly config: ConfigService) {}

  /** Asks order-service (the source of truth) whether the order is waiting for a driver. False if unsure. */
  async isReadyForPickup(orderId: string): Promise<boolean> {
    const base = this.config.get<string>('ORDER_SERVICE_URL') ?? 'http://localhost:3003';
    try {
      const res = await fetch(`${base}/internal/orders/${encodeURIComponent(orderId)}/status`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { data?: { status?: string } };
      return body.data?.status === 'READY_FOR_PICKUP';
    } catch {
      return false;
    }
  }
}
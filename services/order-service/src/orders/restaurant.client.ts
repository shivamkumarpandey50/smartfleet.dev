import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '@smartfleet/common';

export interface CatalogItem {
  id: string;
  name: string;
  pricePaise: number;
  isAvailable: boolean;
  restaurantId: string;
  restaurantName: string;
  restaurantOwnerId: string;
  restaurantOpen: boolean;
  restaurantLat: number;
  restaurantLng: number;
}

/** Synchronous call to another service: always with a timeout, and a clean error when it is down. */
@Injectable()
export class RestaurantClient {
  constructor(private readonly config: ConfigService) {}

  async lookupItems(ids: string[], requestId?: string): Promise<CatalogItem[]> {
    const base = this.config.getOrThrow<string>('RESTAURANT_SERVICE_URL');
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (requestId) headers['x-request-id'] = requestId; // propagate for tracing across services

    let res: Response;
    try {
      res = await fetch(`${base}/internal/menu-items/lookup`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ids }),
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      throw new AppException('RESTAURANT_SERVICE_UNAVAILABLE', 'Restaurant service is unavailable', 503);
    }
    if (!res.ok) throw new AppException('RESTAURANT_SERVICE_ERROR', 'Could not validate menu items', 503);

    const body = (await res.json()) as { data: CatalogItem[] };
    return body.data;
  }
}
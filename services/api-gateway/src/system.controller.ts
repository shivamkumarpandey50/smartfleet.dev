import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Auth, Role } from '@smartfleet/common';

interface ServiceHealth {
  service: string;
  up: boolean;
  latencyMs: number;
  details?: unknown;
  error?: string;
}

const TARGETS = [
  ['user-service', 'USER_SERVICE_URL'],
  ['restaurant-service', 'RESTAURANT_SERVICE_URL'],
  ['order-service', 'ORDER_SERVICE_URL'],
  ['delivery-service', 'DELIVERY_SERVICE_URL'],
  ['notification-service', 'NOTIFICATION_SERVICE_URL'],
  ['analytics-service', 'ANALYTICS_SERVICE_URL'],
] as const;

@Controller('api/admin/system')
export class SystemController {
  constructor(private readonly config: ConfigService) {}

  @Get('health') @Auth(Role.ADMIN)
  async health(): Promise<ServiceHealth[]> {
    const checks = await Promise.all(
      TARGETS.map(async ([service, urlKey]): Promise<ServiceHealth> => {
        const started = Date.now();
        try {
          const res = await fetch(`${this.config.getOrThrow<string>(urlKey)}/health`, { signal: AbortSignal.timeout(2000) });
          const body = (await res.json()) as { data?: unknown };
          return { service, up: res.ok, latencyMs: Date.now() - started, details: body.data };
        } catch (e) {
          return { service, up: false, latencyMs: Date.now() - started, error: (e as Error).message };
        }
      }),
    );
    return [{ service: 'api-gateway', up: true, latencyMs: 0 }, ...checks];
  }
}
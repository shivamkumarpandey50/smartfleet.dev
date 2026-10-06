import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { ASSIGNMENT_STRATEGY } from './strategies';
import type { Candidate, DeliveryAssignmentStrategy } from './strategies';

@Injectable()
export class OffersService {
  private readonly logger = new Logger(OffersService.name);
  private readonly radiusMeters: number;
  private readonly offerCount: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ASSIGNMENT_STRATEGY) private readonly strategy: DeliveryAssignmentStrategy,
    config: ConfigService,
  ) {
    this.radiusMeters = Number(config.get('OFFER_RADIUS_KM') ?? 5) * 1000;
    this.offerCount = Number(config.get('OFFER_COUNT') ?? 3);
  }

  /**
   * Runs inside the transaction that creates the delivery.
   * PostGIS finds the available partners near the pickup point, the strategy ranks them, the best ones get an offer.
   */
  async offerForDelivery(
    tx: Prisma.TransactionClient,
    delivery: { id: string; pickupLat: number; pickupLng: number },
  ): Promise<number> {
    const candidates = await tx.$queryRaw<Candidate[]>`
      SELECT p."id", p."userId", p."rating", p."activeDeliveries",
             ST_Distance(p."location", ST_SetSRID(ST_MakePoint(${delivery.pickupLng}::float8, ${delivery.pickupLat}::float8), 4326)::geography) AS "distanceMeters"
      FROM "delivery_partners" p
      WHERE p."status" = 'AVAILABLE'
        AND p."location" IS NOT NULL
        AND ST_DWithin(p."location", ST_SetSRID(ST_MakePoint(${delivery.pickupLng}::float8, ${delivery.pickupLat}::float8), 4326)::geography, ${this.radiusMeters}::float8)
      ORDER BY "distanceMeters" ASC
      LIMIT 20`;

    const chosen = this.strategy.rank(candidates).slice(0, this.offerCount);
    if (chosen.length === 0) return 0;

    const { count } = await tx.deliveryOffer.createMany({
      data: chosen.map((c, i) => ({
        deliveryId: delivery.id,
        partnerId: c.id,
        rank: i + 1,
        distanceMeters: c.distanceMeters,
      })),
      skipDuplicates: true,
    });
    this.logger.log(`delivery ${delivery.id}: ${count} offer(s) via "${this.strategy.name}" strategy`);
    return count;
  }

  /** A partner went online: offer the pending deliveries nearby that still have free offer slots. */
  async offerPendingTo(partnerId: string, lat: number, lng: number): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ id: string; distanceMeters: number; existing: number }[]>`
      SELECT d."id",
             ST_Distance(ST_SetSRID(ST_MakePoint(d."pickupLng", d."pickupLat"), 4326)::geography,
                         ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography) AS "distanceMeters",
             (SELECT count(*) FROM "delivery_offers" o WHERE o."deliveryId" = d."id")::int AS "existing"
      FROM "deliveries" d
      WHERE d."status" = 'PENDING'
        AND ST_DWithin(ST_SetSRID(ST_MakePoint(d."pickupLng", d."pickupLat"), 4326)::geography,
                       ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography, ${this.radiusMeters}::float8)
        AND NOT EXISTS (SELECT 1 FROM "delivery_offers" o2 WHERE o2."deliveryId" = d."id" AND o2."partnerId" = ${partnerId})
        AND (SELECT count(*) FROM "delivery_offers" o3 WHERE o3."deliveryId" = d."id") < ${this.offerCount}::int
      ORDER BY "distanceMeters" ASC
      LIMIT 20`;
    if (rows.length === 0) return 0;

    const { count } = await this.prisma.deliveryOffer.createMany({
      data: rows.map((r) => ({
        deliveryId: r.id,
        partnerId,
        rank: r.existing + 1,
        distanceMeters: r.distanceMeters,
      })),
      skipDuplicates: true,
    });
    this.logger.log(`partner ${partnerId} came online: ${count} pending delivery offer(s)`);
    return count;
  }
}
import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { PartnerStatus } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ListPartnersQueryDto, NearbyQueryDto, SetStatusDto } from './deliveries.dto';

const LOCATION_TTL_SECONDS = 60; // no ping for 60s -> driver disappears from the live view
const PERSIST_EVERY_SECONDS = 30; // Postgres snapshot at most once per 30s per driver

export interface NearbyPartner {
  id: string;
  userId: string;
  rating: number;
  activeDeliveries: number;
  distanceMeters: number;
}

@Injectable()
export class PartnersService {
  private readonly logger = new Logger(PartnersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** "Go online / offline". The partner row is created on first use. */
  async setStatus(userId: string, dto: SetStatusDto) {
    const existing = await this.prisma.deliveryPartner.findUnique({ where: { userId } });
    if (existing?.status === PartnerStatus.BUSY) {
      throw new AppException('PARTNER_BUSY', 'Finish your active delivery first', 409);
    }
    if (dto.status === 'AVAILABLE' && (dto.lat === undefined || dto.lng === undefined)) {
      throw new AppException('LOCATION_REQUIRED', 'lat and lng are required to go online', 400);
    }

    const partner = await this.prisma.deliveryPartner.upsert({
      where: { userId },
      update: { status: dto.status },
      create: { userId, status: dto.status },
    });

    if (dto.status === 'AVAILABLE' && dto.lat !== undefined && dto.lng !== undefined) {
      await this.writeLocation(partner.id, dto.lat, dto.lng, true);
    } else {
      await this.redis.client.del(`driver:location:${partner.id}`).catch(() => undefined);
    }
    return partner;
  }

  /** High-frequency path: Redis on every ping, Postgres only as a throttled snapshot. */
  async updateLocation(userId: string, lat: number, lng: number) {
    // One cheap primary-key-ish lookup per ping. Later this id can ride in a cache or the token.
    const partner = await this.prisma.deliveryPartner.findUnique({ where: { userId }, select: { id: true, status: true } });
    if (!partner) throw new AppException('PARTNER_NOT_FOUND', 'Go online first', 404);
    if (partner.status === PartnerStatus.OFFLINE) throw new AppException('PARTNER_OFFLINE', 'You are offline', 409);

    const persisted = await this.writeLocation(partner.id, lat, lng);
    return { accepted: true, persisted };
  }

  /**
   * Nearest available partners to a point, using the Postgres snapshot.
   * ST_DWithin can use the GiST index; ST_Distance is only computed for the survivors, for sorting.
   */
  findNearby(q: NearbyQueryDto): Promise<NearbyPartner[]> {
    const radiusMeters = q.radiusKm * 1000;
    return this.prisma.$queryRaw<NearbyPartner[]>`
      SELECT p."id", p."userId", p."rating", p."activeDeliveries",
             ST_Distance(p."location", ST_SetSRID(ST_MakePoint(${q.lng}::float8, ${q.lat}::float8), 4326)::geography) AS "distanceMeters"
      FROM "delivery_partners" p
      WHERE p."status" = 'AVAILABLE'
        AND p."location" IS NOT NULL
        AND ST_DWithin(p."location", ST_SetSRID(ST_MakePoint(${q.lng}::float8, ${q.lat}::float8), 4326)::geography, ${radiusMeters}::float8)
      ORDER BY "distanceMeters" ASC
      LIMIT ${q.limit}::int`;
  }

  async list(q: ListPartnersQueryDto) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.deliveryPartner.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit, skip: q.offset }),
      this.prisma.deliveryPartner.count(),
    ]);
    return { items, total, limit: q.limit, offset: q.offset };
  }

  /** Returns true when the Postgres snapshot was updated. */
  private async writeLocation(partnerId: string, lat: number, lng: number, forcePersist = false): Promise<boolean> {
    const persistKey = `driver:location:persist:${partnerId}`;
    let shouldPersist = forcePersist;

    try {
      await this.redis.client.set(`driver:location:${partnerId}`, JSON.stringify({ lat, lng, ts: Date.now() }), 'EX', LOCATION_TTL_SECONDS);
      if (forcePersist) {
        await this.redis.client.set(persistKey, '1', 'EX', PERSIST_EVERY_SECONDS);
      } else {
        // SET NX is an atomic "was this driver persisted in the last 30s?" check.
        shouldPersist = (await this.redis.client.set(persistKey, '1', 'EX', PERSIST_EVERY_SECONDS, 'NX')) === 'OK';
      }
    } catch (e) {
      this.logger.warn(`redis unavailable, persisting directly: ${(e as Error).message}`);
      shouldPersist = true; // fail-open: Redis down -> keep the Postgres snapshot moving
    }

    if (shouldPersist) {
      await this.prisma.$executeRaw`
        UPDATE "delivery_partners"
        SET "location" = ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography,
            "locationUpdatedAt" = now()
        WHERE "id" = ${partnerId}`;
    }
    return shouldPersist;
  }
}
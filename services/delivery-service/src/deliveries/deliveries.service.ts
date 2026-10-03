import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { DeliveryStatus, PartnerStatus } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { RedisLockService, type ReleaseLock } from '../redis/redis-lock.service';
import { CreateDeliveryDto } from './deliveries.dto';

const LOCK_TTL_MS = 10_000;

@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger(DeliveriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: RedisLockService,
  ) {}

  /** Idempotent by orderId. In Part B the Kafka consumer for order.confirmed calls exactly this. */
  async create(dto: CreateDeliveryDto) {
    try {
      return await this.prisma.delivery.create({ data: { ...dto } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        const existing = await this.prisma.delivery.findUnique({ where: { orderId: dto.orderId } });
        if (existing) return existing;
      }
      throw e;
    }
  }

  /**
   * Two layers of protection:
   *  1. Redis lock: only one request enters the critical section, the others are rejected immediately.
   *  2. Conditional UPDATE (WHERE status = PENDING): the database guarantees a single winner even if the
   *     lock expires, Redis is down, or two locks are ever issued.
   */
  async accept(deliveryId: string, userId: string) {
    const partner = await this.prisma.deliveryPartner.findUnique({ where: { userId } });
    if (!partner) throw new AppException('PARTNER_NOT_FOUND', 'Go online first', 404);
    if (partner.status !== PartnerStatus.AVAILABLE) {
      throw new AppException('PARTNER_NOT_AVAILABLE', 'You must be AVAILABLE to accept a delivery', 409);
    }

    const delivery = await this.prisma.delivery.findUnique({ where: { id: deliveryId } });
    if (!delivery) throw new AppException('DELIVERY_NOT_FOUND', 'Delivery not found', 404);
    if (delivery.status !== DeliveryStatus.PENDING) {
      throw new AppException('ALREADY_ASSIGNED', 'Delivery was already accepted', 409);
    }

    let release: ReleaseLock | null = null;
    try {
      release = await this.locks.acquire(`lock:delivery:${deliveryId}`, LOCK_TTL_MS);
      if (!release) {
        throw new AppException('DELIVERY_BEING_ACCEPTED', 'Another partner is accepting this delivery right now', 409);
      }
    } catch (e) {
      if (e instanceof AppException) throw e;
      // Redis unavailable: continue, the conditional UPDATE below is still correct (just less contention control).
      this.logger.warn(`lock unavailable, relying on the database guard: ${(e as Error).message}`);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.delivery.updateMany({
          where: { id: deliveryId, status: DeliveryStatus.PENDING },
          data: { status: DeliveryStatus.ACCEPTED, partnerId: partner.id, acceptedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new AppException('ALREADY_ASSIGNED', 'Delivery was already accepted by another partner', 409);
        }

        const busy = await tx.deliveryPartner.updateMany({
          where: { id: partner.id, status: PartnerStatus.AVAILABLE },
          data: { status: PartnerStatus.BUSY, activeDeliveries: { increment: 1 } },
        });
        if (busy.count !== 1) {
          throw new AppException('PARTNER_NOT_AVAILABLE', 'You are no longer available', 409); // rolls back the claim
        }
        return tx.delivery.findUniqueOrThrow({ where: { id: deliveryId } });
      });
    } finally {
      if (release) await release();
    }
  }
}
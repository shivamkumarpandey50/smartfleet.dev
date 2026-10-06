import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { NonRetryableError, TOPICS } from '@smartfleet/kafka';
import type {
  DeliveryAcceptedV1,
  DeliveryCreatedV1,
  DeliveryDeliveredV1,
  DeliveryPickedUpV1,
  OrderCancelledV1,
  OrderConfirmedV1,
} from '@smartfleet/kafka';
import { DeliveryStatus, PartnerStatus, Prisma } from '../../generated/prisma';
import { OffersService } from '../assignment/offers.service';
import { outboxData } from '../outbox/outbox';
import { PrismaService } from '../prisma/prisma.service';
import { RedisLockService, type ReleaseLock } from '../redis/redis-lock.service';
import { CreateDeliveryDto } from './deliveries.dto';

const LOCK_TTL_MS = 10_000;
const CONSUMER = 'delivery-service';
// A delivery should already exist for orders cancelled from these states.
const DELIVERY_EXPECTED = ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP'];
// An order.ready event older than this with no delivery means the order never had one.
const STALE_EVENT_MS = 5 * 60_000;

interface NewDelivery {
  orderId: string;
  customerId: string;
  restaurantId: string;
  pickupLat: number;
  pickupLng: number;
  dropLat: number;
  dropLng: number;
}

@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger(DeliveriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: RedisLockService,
    private readonly offers: OffersService,
  ) {}

  /** Dev/admin path. Idempotent by orderId. */
  async create(dto: CreateDeliveryDto) {
    try {
      return await this.prisma.$transaction((tx) => this.insertDelivery(tx, dto));
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        const existing = await this.prisma.delivery.findUnique({ where: { orderId: dto.orderId } });
        if (existing) return existing;
      }
      throw e;
    }
  }

  /** Kafka path: order.confirmed -> create the delivery (and its offers). Safe against duplicate events. */
  async createForOrderEvent(eventId: string, p: OrderConfirmedV1): Promise<void> {
    if (p.pickupLat == null || p.pickupLng == null) {
      throw new NonRetryableError(`order ${p.orderId} has no restaurant coordinates`);
    }
    const data: NewDelivery = {
      orderId: p.orderId,
      customerId: p.customerId,
      restaurantId: p.restaurantId,
      pickupLat: p.pickupLat,
      pickupLng: p.pickupLng,
      dropLat: p.dropLat,
      dropLng: p.dropLng,
    };

    await this.prisma.$transaction(async (tx) => {
      if (!(await this.claim(tx, eventId))) {
        this.logger.log(`duplicate event ${eventId} ignored`);
        return;
      }
      const existing = await tx.delivery.findUnique({ where: { orderId: p.orderId }, select: { id: true } });
      if (existing) return;
      await this.insertDelivery(tx, data);
    });
  }

  /** Kafka path: order.ready -> the driver may pick the order up now. */
  async markReady(eventId: string, orderId: string, occurredAt: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (!(await this.claim(tx, eventId))) return;

      const delivery = await tx.delivery.findUnique({ where: { orderId }, select: { id: true } });
      if (!delivery) {
        // order.confirmed and order.ready are different topics: ready can overtake confirmed. Retry for a while,
        // but an old event without a delivery belongs to an order that never had one.
        const ageMs = Date.now() - new Date(occurredAt).getTime();
        if (ageMs > STALE_EVENT_MS) {
          this.logger.warn(`order.ready for ${orderId} has no delivery after ${Math.round(ageMs / 60_000)} min; ignored`);
          return;
        }
        throw new Error(`delivery for order ${orderId} does not exist yet`);
      }
      await tx.delivery.update({ where: { id: delivery.id }, data: { readyForPickup: true } });
    });
  }

  /** Kafka path: order.cancelled -> cancel the delivery and free the partner. */
  async cancelForOrder(eventId: string, p: OrderCancelledV1): Promise<void> {
    if (!DELIVERY_EXPECTED.includes(p.previousStatus)) return; // never confirmed -> no delivery exists

    await this.prisma.$transaction(async (tx) => {
      if (!(await this.claim(tx, eventId))) return;

      const delivery = await tx.delivery.findUnique({ where: { orderId: p.orderId } });
      // Different topic from order.confirmed, so no ordering guarantee: retry until the delivery exists.
      if (!delivery) throw new Error(`delivery for order ${p.orderId} does not exist yet`);

      if (delivery.status !== DeliveryStatus.PENDING && delivery.status !== DeliveryStatus.ACCEPTED) {
        this.logger.warn(`order ${p.orderId} cancelled but delivery is ${delivery.status}; nothing to do`);
        return;
      }
      await tx.delivery.update({ where: { id: delivery.id }, data: { status: DeliveryStatus.CANCELLED } });
      if (delivery.partnerId) {
        await tx.deliveryPartner.updateMany({
          where: { id: delivery.partnerId, status: PartnerStatus.BUSY },
          data: { status: PartnerStatus.AVAILABLE },
        });
        await tx.deliveryPartner.updateMany({
          where: { id: delivery.partnerId, activeDeliveries: { gt: 0 } },
          data: { activeDeliveries: { decrement: 1 } },
        });
      }
    });
  }

  /**
   * Accepting requires an offer. Two layers against double assignment:
   *  1. Redis lock: only one request enters the critical section, the others are rejected immediately.
   *  2. Conditional UPDATE (WHERE status = PENDING): the database guarantees a single winner even if the
   *     lock expires, Redis is down, or two locks are ever issued.
   */
  async accept(deliveryId: string, userId: string) {
    const partner = await this.requirePartner(userId);
    if (partner.status !== PartnerStatus.AVAILABLE) {
      throw new AppException('PARTNER_NOT_AVAILABLE', 'You must be AVAILABLE to accept a delivery', 409);
    }

    const delivery = await this.prisma.delivery.findUnique({ where: { id: deliveryId } });
    if (!delivery) throw new AppException('DELIVERY_NOT_FOUND', 'Delivery not found', 404);
    if (delivery.status !== DeliveryStatus.PENDING) {
      throw new AppException('ALREADY_ASSIGNED', 'Delivery was already accepted', 409);
    }

    const offer = await this.prisma.deliveryOffer.findUnique({
      where: { deliveryId_partnerId: { deliveryId, partnerId: partner.id } },
      select: { id: true },
    });
    if (!offer) throw new AppException('NOT_OFFERED', 'This delivery was not offered to you', 403);

    let release: ReleaseLock | null = null;
    try {
      release = await this.locks.acquire(`lock:delivery:${deliveryId}`, LOCK_TTL_MS);
      if (!release) {
        throw new AppException('DELIVERY_BEING_ACCEPTED', 'Another partner is accepting this delivery right now', 409);
      }
    } catch (e) {
      if (e instanceof AppException) throw e;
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

        const accepted = await tx.delivery.findUniqueOrThrow({ where: { id: deliveryId } });
        const payload: DeliveryAcceptedV1 = {
          deliveryId: accepted.id,
          orderId: accepted.orderId,
          customerId: accepted.customerId,
          partnerId: partner.id,
          partnerUserId: partner.userId,
        };
        await tx.outboxEvent.create({
          data: outboxData(TOPICS.DELIVERY_ACCEPTED, accepted.orderId, payload, accepted.orderId),
        });
        return accepted;
      });
    } finally {
      if (release) await release();
    }
  }

  /** ACCEPTED -> PICKED_UP, only after the restaurant marked the order ready. */
  async pickup(deliveryId: string, userId: string) {
    const partner = await this.requirePartner(userId);
    return this.prisma.$transaction(async (tx) => {
      const d = await tx.delivery.findUnique({ where: { id: deliveryId } });
      if (!d) throw new AppException('DELIVERY_NOT_FOUND', 'Delivery not found', 404);
      if (d.partnerId !== partner.id) {
        throw new AppException('NOT_YOUR_DELIVERY', 'This delivery belongs to another partner', 403);
      }
      if (d.status !== DeliveryStatus.ACCEPTED) {
        throw new AppException('INVALID_DELIVERY_STATE', `Delivery is ${d.status}, expected ACCEPTED`, 409);
      }
      if (!d.readyForPickup) {
        throw new AppException('ORDER_NOT_READY', 'The restaurant has not marked the order ready yet', 409);
      }

      const { count } = await tx.delivery.updateMany({
        where: { id: deliveryId, status: DeliveryStatus.ACCEPTED, partnerId: partner.id },
        data: { status: DeliveryStatus.PICKED_UP, pickedUpAt: new Date() },
      });
      if (count !== 1) throw new AppException('CONCURRENT_MODIFICATION', 'Delivery was modified, please retry', 409);

      const updated = await tx.delivery.findUniqueOrThrow({ where: { id: deliveryId } });
      const payload: DeliveryPickedUpV1 = {
        deliveryId,
        orderId: updated.orderId,
        customerId: updated.customerId,
        partnerId: partner.id,
      };
      await tx.outboxEvent.create({ data: outboxData(TOPICS.DELIVERY_PICKED_UP, updated.orderId, payload, updated.orderId) });
      return updated;
    });
  }

  /** PICKED_UP -> DELIVERED, and the partner becomes available again. */
  async complete(deliveryId: string, userId: string) {
    const partner = await this.requirePartner(userId);
    return this.prisma.$transaction(async (tx) => {
      const d = await tx.delivery.findUnique({ where: { id: deliveryId } });
      if (!d) throw new AppException('DELIVERY_NOT_FOUND', 'Delivery not found', 404);
      if (d.partnerId !== partner.id) {
        throw new AppException('NOT_YOUR_DELIVERY', 'This delivery belongs to another partner', 403);
      }
      if (d.status !== DeliveryStatus.PICKED_UP) {
        throw new AppException('INVALID_DELIVERY_STATE', `Delivery is ${d.status}, expected PICKED_UP`, 409);
      }

      const { count } = await tx.delivery.updateMany({
        where: { id: deliveryId, status: DeliveryStatus.PICKED_UP, partnerId: partner.id },
        data: { status: DeliveryStatus.DELIVERED, deliveredAt: new Date() },
      });
      if (count !== 1) throw new AppException('CONCURRENT_MODIFICATION', 'Delivery was modified, please retry', 409);

      await tx.deliveryPartner.updateMany({
        where: { id: partner.id, status: PartnerStatus.BUSY },
        data: { status: PartnerStatus.AVAILABLE },
      });
      await tx.deliveryPartner.updateMany({
        where: { id: partner.id, activeDeliveries: { gt: 0 } },
        data: { activeDeliveries: { decrement: 1 } },
      });

      const updated = await tx.delivery.findUniqueOrThrow({ where: { id: deliveryId } });
      const payload: DeliveryDeliveredV1 = {
        deliveryId,
        orderId: updated.orderId,
        customerId: updated.customerId,
        partnerId: partner.id,
      };
      await tx.outboxEvent.create({ data: outboxData(TOPICS.DELIVERY_DELIVERED, updated.orderId, payload, updated.orderId) });
      return updated;
    });
  }

  private async requirePartner(userId: string) {
    const partner = await this.prisma.deliveryPartner.findUnique({ where: { userId } });
    if (!partner) throw new AppException('PARTNER_NOT_FOUND', 'Go online first', 404);
    return partner;
  }

  private async insertDelivery(tx: Prisma.TransactionClient, data: NewDelivery) {
    const delivery = await tx.delivery.create({ data });
    const payload: DeliveryCreatedV1 = {
      deliveryId: delivery.id,
      orderId: delivery.orderId,
      customerId: delivery.customerId,
    };
    await tx.outboxEvent.create({ data: outboxData(TOPICS.DELIVERY_CREATED, delivery.orderId, payload, delivery.orderId) });
    await this.offers.offerForDelivery(tx, delivery);
    return delivery;
  }

  /** INSERT ... ON CONFLICT DO NOTHING: returns false for a duplicate without aborting the transaction. */
  private async claim(tx: Prisma.TransactionClient, eventId: string): Promise<boolean> {
    const { count } = await tx.processedEvent.createMany({ data: [{ consumer: CONSUMER, eventId }], skipDuplicates: true });
    return count === 1;
  }
}
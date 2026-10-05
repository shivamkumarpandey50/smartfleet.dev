import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppException, AuthUser, Role, toCursorPage } from '@smartfleet/common';
import { TOPICS } from '@smartfleet/kafka';
import type {
  OrderCancelledV1,
  OrderConfirmedV1,
  OrderCreatedV1,
  OrderReadyV1,
  PaymentCompletedV1,
} from '@smartfleet/kafka';
import { OrderStatus, PaymentMethod, Prisma } from '../../generated/prisma';
import { outboxData } from '../outbox/outbox';
import { PrismaService } from '../prisma/prisma.service';
import { AdminListOrdersQueryDto, CreateOrderDto, ListOrdersQueryDto } from './orders.dto';
import { OrderStateMachine } from './order-state-machine';
import { RestaurantClient } from './restaurant.client';

const DELIVERY_FEE_PAISE = 4000;

const listInclude = { items: true, payment: true } satisfies Prisma.OrderInclude;
const detailInclude = {
  items: true,
  payment: true,
  history: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

interface OrderForEvent {
  id: string;
  customerId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantOwnerId: string;
  restaurantLat: number | null;
  restaurantLng: number | null;
  deliveryLat: number;
  deliveryLng: number;
  deliveryAddress: string;
  status: OrderStatus;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly restaurants: RestaurantClient,
  ) {}

  async createOrder(user: AuthUser, dto: CreateOrderDto, idempotencyKey?: string, requestId?: string) {
    if (idempotencyKey) {
      const existing = await this.findByIdempotencyKey(user.id, idempotencyKey);
      if (existing) return existing;
    }

    const ids = dto.items.map((i) => i.menuItemId);
    if (new Set(ids).size !== ids.length) {
      throw new AppException('DUPLICATE_ITEMS', 'Each menu item may appear only once', 400);
    }

    const catalog = await this.restaurants.lookupItems(ids, requestId);
    const byId = new Map(catalog.map((c) => [c.id, c]));

    const lines = dto.items.map((line) => {
      const item = byId.get(line.menuItemId);
      if (!item) throw new AppException('MENU_ITEM_NOT_FOUND', `Menu item ${line.menuItemId} not found`, 404);
      if (!item.isAvailable) throw new AppException('ITEM_UNAVAILABLE', `${item.name} is currently unavailable`, 409);
      return { item, quantity: line.quantity };
    });

    const { restaurantId, restaurantName, restaurantOwnerId, restaurantOpen, restaurantLat, restaurantLng } =
      lines[0].item;
    if (lines.some((l) => l.item.restaurantId !== restaurantId)) {
      throw new AppException('MIXED_RESTAURANTS', 'An order can contain items from one restaurant only', 400);
    }
    if (!restaurantOpen) throw new AppException('RESTAURANT_CLOSED', 'Restaurant is currently closed', 409);

    // Totals are computed here from catalog prices. Client-sent prices are never read.
    const subtotalPaise = lines.reduce((sum, l) => sum + l.item.pricePaise * l.quantity, 0);

    try {
      // One transaction: order + items + first history row + outbox event. Either all happen or none.
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            customerId: user.id,
            restaurantId,
            restaurantName,
            restaurantOwnerId,
            restaurantLat,
            restaurantLng,
            subtotalPaise,
            deliveryFeePaise: DELIVERY_FEE_PAISE,
            totalPaise: subtotalPaise + DELIVERY_FEE_PAISE,
            deliveryAddress: dto.deliveryAddress,
            deliveryLat: dto.deliveryLat,
            deliveryLng: dto.deliveryLng,
            idempotencyKey: idempotencyKey ?? null,
            items: {
              create: lines.map((l) => ({
                menuItemId: l.item.id,
                name: l.item.name,
                unitPricePaise: l.item.pricePaise,
                quantity: l.quantity,
              })),
            },
            history: { create: { fromStatus: null, toStatus: OrderStatus.CREATED, actorId: user.id, actorRole: user.role } },
          },
          include: detailInclude,
        });

        const payload: OrderCreatedV1 = {
          orderId: created.id,
          customerId: user.id,
          restaurantId,
          restaurantName,
          restaurantOwnerId,
          totalPaise: created.totalPaise,
          itemCount: created.items.length,
        };
        await tx.outboxEvent.create({ data: outboxData(TOPICS.ORDER_CREATED, created.id, payload, created.id) });
        return created;
      });
    } catch (e) {
      // Two identical requests raced: the unique (customerId, idempotencyKey) index rejected the loser.
      if (idempotencyKey && (e as { code?: string }).code === 'P2002') {
        const existing = await this.findByIdempotencyKey(user.id, idempotencyKey);
        if (existing) return existing;
      }
      throw e;
    }
  }

  async pay(orderId: string, user: AuthUser, method: PaymentMethod) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true } });
      if (!order) throw new AppException('ORDER_NOT_FOUND', 'Order not found', 404);
      this.assertAccess(order, user);
      if (order.status !== OrderStatus.CREATED) {
        throw new AppException('ORDER_NOT_PAYABLE', `Order in ${order.status} cannot be paid`, 409);
      }
      if (order.payment) throw new AppException('ALREADY_PAID', 'Order is already paid', 409);

      let transactionRef: string;
      try {
        const payment = await tx.payment.create({
          data: {
            orderId,
            amountPaise: order.totalPaise,
            method,
            status: 'SUCCESS', // simulated gateway: always succeeds
            transactionRef: `SIM-${randomUUID()}`,
          },
        });
        transactionRef = payment.transactionRef;
      } catch (e) {
        if ((e as { code?: string }).code === 'P2002') throw new AppException('ALREADY_PAID', 'Order is already paid', 409);
        throw e;
      }

      const payload: PaymentCompletedV1 = {
        orderId,
        customerId: order.customerId,
        restaurantOwnerId: order.restaurantOwnerId,
        amountPaise: order.totalPaise,
        method,
        transactionRef,
      };
      await tx.outboxEvent.create({ data: outboxData(TOPICS.PAYMENT_COMPLETED, orderId, payload, orderId) });
      return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: detailInclude });
    });
  }

  async changeStatus(orderId: string, to: OrderStatus, actor: AuthUser, note?: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true } });
      if (!order) throw new AppException('ORDER_NOT_FOUND', 'Order not found', 404);
      this.assertAccess(order, actor);

      OrderStateMachine.assertTransition(order.status, to, actor.role);

      if (to === OrderStatus.CONFIRMED && order.payment?.status !== 'SUCCESS') {
        throw new AppException('PAYMENT_REQUIRED', 'Order must be paid before it can be confirmed', 409);
      }

      // Optimistic concurrency: the update only matches if the status is still what we validated against.
      const { count } = await tx.order.updateMany({ where: { id: orderId, status: order.status }, data: { status: to } });
      if (count !== 1) {
        throw new AppException('CONCURRENT_MODIFICATION', 'Order was modified by someone else, please retry', 409);
      }

      await tx.orderStatusHistory.create({
        data: { orderId, fromStatus: order.status, toStatus: to, actorId: actor.id, actorRole: actor.role, note },
      });

      const event = this.statusEvent(order, to, actor, note);
      if (event) await tx.outboxEvent.create({ data: outboxData(event.topic, orderId, event.payload, orderId) });

      return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: detailInclude });
    });
  }

  async getOne(orderId: string, actor: AuthUser) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: detailInclude });
    if (!order) throw new AppException('ORDER_NOT_FOUND', 'Order not found', 404);
    this.assertAccess(order, actor);
    return order;
  }

  listMyOrders(customerId: string, q: ListOrdersQueryDto) {
    return this.page({ customerId, ...(q.status && { status: q.status }) }, q);
  }

  listRestaurantOrders(restaurantOwnerId: string, q: ListOrdersQueryDto) {
    return this.page({ restaurantOwnerId, ...(q.status && { status: q.status }) }, q);
  }

  async adminList(q: AdminListOrdersQueryDto) {
    const where: Prisma.OrderWhereInput = q.status ? { status: q.status } : {};
    const [items, total, grouped] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: listInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit,
        skip: q.offset,
      }),
      this.prisma.order.count({ where }),
      this.prisma.order.groupBy({ by: ['status'], _count: { _all: true }, _sum: { totalPaise: true } }),
    ]);
    return {
      items,
      total,
      limit: q.limit,
      offset: q.offset,
      byStatus: grouped.map((g) => ({ status: g.status, count: g._count._all, totalPaise: g._sum.totalPaise ?? 0 })),
    };
  }

  /** Which status changes become Kafka events. Other changes (PREPARING, delivery steps) have no event yet. */
  private statusEvent(
    order: OrderForEvent,
    to: OrderStatus,
    actor: AuthUser,
    note?: string,
  ): { topic: string; payload: object } | null {
    switch (to) {
      case OrderStatus.CONFIRMED: {
        const payload: OrderConfirmedV1 = {
          orderId: order.id,
          customerId: order.customerId,
          restaurantId: order.restaurantId,
          restaurantName: order.restaurantName,
          pickupLat: order.restaurantLat,
          pickupLng: order.restaurantLng,
          dropLat: order.deliveryLat,
          dropLng: order.deliveryLng,
          deliveryAddress: order.deliveryAddress,
        };
        return { topic: TOPICS.ORDER_CONFIRMED, payload };
      }
      case OrderStatus.READY_FOR_PICKUP: {
        const payload: OrderReadyV1 = {
          orderId: order.id,
          customerId: order.customerId,
          restaurantName: order.restaurantName,
        };
        return { topic: TOPICS.ORDER_READY, payload };
      }
      case OrderStatus.CANCELLED: {
        const payload: OrderCancelledV1 = {
          orderId: order.id,
          customerId: order.customerId,
          restaurantOwnerId: order.restaurantOwnerId,
          previousStatus: order.status,
          cancelledByRole: actor.role,
          reason: note ?? null,
        };
        return { topic: TOPICS.ORDER_CANCELLED, payload };
      }
      default:
        return null;
    }
  }

  private async page(where: Prisma.OrderWhereInput, q: { cursor?: string; limit: number }) {
    const rows = await this.prisma.order.findMany({
      where,
      include: listInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    return toCursorPage(rows, q.limit);
  }

  private findByIdempotencyKey(customerId: string, idempotencyKey: string) {
    return this.prisma.order.findFirst({ where: { customerId, idempotencyKey }, include: detailInclude });
  }

  /** Ownership rule. Returns 404 (not 403) so order ids of other people are not even confirmed to exist. */
  private assertAccess(order: { customerId: string; restaurantOwnerId: string }, actor: AuthUser) {
    const ok =
      actor.role === Role.ADMIN ||
      (actor.role === Role.CUSTOMER && order.customerId === actor.id) ||
      (actor.role === Role.RESTAURANT_ADMIN && order.restaurantOwnerId === actor.id);
    if (!ok) throw new AppException('ORDER_NOT_FOUND', 'Order not found', 404);
  }
}
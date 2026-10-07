import { Injectable } from '@nestjs/common';
import { DeliveryStatus } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { TrackingHub } from '../tracking/tracking.hub';
import { DeliveriesService } from './deliveries.service';
import { OrderClient } from './order.client';

/** Use cases a driver triggers. Wraps DeliveriesService, and tells live-tracking viewers about status changes. */
@Injectable()
export class DeliveryActionsService {
  constructor(
    private readonly deliveries: DeliveriesService,
    private readonly prisma: PrismaService,
    private readonly orders: OrderClient,
    private readonly hub: TrackingHub,
  ) {}

  async accept(id: string, userId: string) {
    const d = await this.deliveries.accept(id, userId);
    void this.hub.publishStatus(d.orderId, d.status);
    return d;
  }

  async pickup(id: string, userId: string) {
    await this.syncReadiness(id, userId);
    const d = await this.deliveries.pickup(id, userId);
    void this.hub.publishStatus(d.orderId, d.status);
    return d;
  }

  async complete(id: string, userId: string) {
    const d = await this.deliveries.complete(id, userId);
    void this.hub.publishStatus(d.orderId, d.status);
    return d;
  }

  /**
   * The readyForPickup flag is set by the order.ready event, which can be late or missed.
   * Before refusing a pickup, ask the source of truth and repair the flag. Errors are left to pickup().
   */
  private async syncReadiness(deliveryId: string, userId: string): Promise<void> {
    const d = await this.prisma.delivery.findUnique({
      where: { id: deliveryId },
      select: { orderId: true, readyForPickup: true, status: true, partner: { select: { userId: true } } },
    });
    if (!d || d.readyForPickup || d.status !== DeliveryStatus.ACCEPTED || d.partner?.userId !== userId) return;
    if (await this.orders.isReadyForPickup(d.orderId)) {
      await this.prisma.delivery.updateMany({
        where: { id: deliveryId, status: DeliveryStatus.ACCEPTED },
        data: { readyForPickup: true },
      });
    }
  }
}
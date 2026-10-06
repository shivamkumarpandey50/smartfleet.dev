import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { NonRetryableError } from '@smartfleet/kafka';
import { OrderStatus } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { OrderStateMachine } from './order-state-machine';

const LIFECYCLE: OrderStatus[] = [
  OrderStatus.READY_FOR_PICKUP,
  OrderStatus.PICKED_UP,
  OrderStatus.OUT_FOR_DELIVERY,
  OrderStatus.DELIVERED,
];
const CONSUMER = 'order-service';

@Injectable()
export class DeliverySyncService {
  private readonly logger = new Logger(DeliverySyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Moves the order forward to `target`, one valid transition at a time, as SYSTEM, and never backwards.
   * delivery.picked_up and delivery.delivered are different topics, so "delivered" may arrive first:
   * every missing step in between is applied in order. The event is claimed in the same transaction.
   */
  async advanceTo(eventId: string, orderId: string, target: OrderStatus, note: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.processedEvent.createMany({ data: [{ consumer: CONSUMER, eventId }], skipDuplicates: true });
      if (claimed.count === 0) {
        this.logger.log(`duplicate event ${eventId} ignored`);
        return;
      }

      const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
      if (!order) throw new NonRetryableError(`order ${orderId} not found`);

      const from = LIFECYCLE.indexOf(order.status);
      if (from === -1) {
        if (order.status === OrderStatus.CONFIRMED || order.status === OrderStatus.PREPARING) {
          throw new Error(`order ${orderId} is still ${order.status}`); // retryable
        }
        throw new NonRetryableError(`order ${orderId} is ${order.status}, cannot move to ${target}`);
      }

      let current = order.status;
      for (const next of LIFECYCLE.slice(from + 1, LIFECYCLE.indexOf(target) + 1)) {
        try {
          OrderStateMachine.assertTransition(current, next, 'SYSTEM');
        } catch (e) {
          if (e instanceof AppException) throw new NonRetryableError(e.message);
          throw e;
        }
        const { count } = await tx.order.updateMany({ where: { id: orderId, status: current }, data: { status: next } });
        if (count !== 1) throw new Error(`order ${orderId} changed concurrently`); // retryable
        await tx.orderStatusHistory.create({
          data: { orderId, fromStatus: current, toStatus: next, actorId: null, actorRole: 'SYSTEM', note },
        });
        current = next;
      }
    });
  }
}
import { TOPICS } from '@smartfleet/kafka';
import type {
  DeliveryAcceptedV1,
  DeliveryDeliveredV1,
  DeliveryPickedUpV1,
  EventEnvelope,
  OrderCancelledV1,
  OrderConfirmedV1,
  OrderCreatedV1,
  OrderReadyV1,
  PaymentCompletedV1,
} from '@smartfleet/kafka';

export interface Draft {
  userId: string;
  title: string;
  body: string;
}

const short = (id: string) => id.slice(0, 8);
const rupees = (paise: number) => `Rs. ${(paise / 100).toFixed(2)}`;

/** Pure function: event in, notifications out. Easy to unit test. */
export function buildNotifications(event: EventEnvelope): Draft[] {
  switch (event.type) {
    case TOPICS.ORDER_CREATED: {
      const p = event.payload as OrderCreatedV1;
      return [
        { userId: p.restaurantOwnerId, title: 'New order', body: `Order #${short(p.orderId)} (${rupees(p.totalPaise)}) is waiting for payment` },
        { userId: p.customerId, title: 'Order placed', body: `Order #${short(p.orderId)} was sent to ${p.restaurantName}` },
      ];
    }
    case TOPICS.PAYMENT_COMPLETED: {
      const p = event.payload as PaymentCompletedV1;
      return [
        { userId: p.customerId, title: 'Payment received', body: `${rupees(p.amountPaise)} paid for order #${short(p.orderId)}` },
        { userId: p.restaurantOwnerId, title: 'Order paid', body: `Order #${short(p.orderId)} is paid, you can accept it` },
      ];
    }
    case TOPICS.ORDER_CONFIRMED: {
      const p = event.payload as OrderConfirmedV1;
      return [{ userId: p.customerId, title: 'Order accepted', body: `${p.restaurantName} accepted order #${short(p.orderId)}` }];
    }
    case TOPICS.ORDER_READY: {
      const p = event.payload as OrderReadyV1;
      return [{ userId: p.customerId, title: 'Order is ready', body: `Order #${short(p.orderId)} is ready for pickup` }];
    }
    case TOPICS.ORDER_CANCELLED: {
      const p = event.payload as OrderCancelledV1;
      const drafts: Draft[] = [
        { userId: p.customerId, title: 'Order cancelled', body: `Order #${short(p.orderId)} was cancelled by ${p.cancelledByRole}` },
      ];
      if (p.cancelledByRole === 'CUSTOMER') {
        drafts.push({ userId: p.restaurantOwnerId, title: 'Order cancelled', body: `Customer cancelled order #${short(p.orderId)}` });
      }
      return drafts;
    }
    case TOPICS.DELIVERY_ACCEPTED: {
      const p = event.payload as DeliveryAcceptedV1;
      return [{ userId: p.customerId, title: 'Driver assigned', body: `A driver accepted your order #${short(p.orderId)}` }];
    }
    case TOPICS.DELIVERY_PICKED_UP: {
      const p = event.payload as DeliveryPickedUpV1;
      return [{ userId: p.customerId, title: 'Order picked up', body: `Your driver picked up order #${short(p.orderId)} and is on the way` }];
    }
    case TOPICS.DELIVERY_DELIVERED: {
      const p = event.payload as DeliveryDeliveredV1;
      return [{ userId: p.customerId, title: 'Order delivered', body: `Order #${short(p.orderId)} was delivered. Enjoy your meal!` }];
    }
    default:
      return []; // e.g. delivery.created: nobody to notify yet
  }
}
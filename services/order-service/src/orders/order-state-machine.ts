import { AppException, Role } from '@smartfleet/common';
import { OrderStatus } from '../../generated/prisma';

export type Actor = Role | 'SYSTEM';

const R = Role;

/** from -> to -> who may do it. A missing entry means the move is impossible. */
const TRANSITIONS: Record<OrderStatus, Partial<Record<OrderStatus, readonly Actor[]>>> = {
  CREATED: {
    CONFIRMED: [R.RESTAURANT_ADMIN, R.ADMIN],
    CANCELLED: [R.CUSTOMER, R.RESTAURANT_ADMIN, R.ADMIN],
  },
  CONFIRMED: {
    PREPARING: [R.RESTAURANT_ADMIN, R.ADMIN],
    CANCELLED: [R.CUSTOMER, R.RESTAURANT_ADMIN, R.ADMIN],
  },
  PREPARING: {
    READY_FOR_PICKUP: [R.RESTAURANT_ADMIN, R.ADMIN],
    CANCELLED: [R.RESTAURANT_ADMIN, R.ADMIN],
  },
  READY_FOR_PICKUP: {
    PICKED_UP: [R.DELIVERY_PARTNER, 'SYSTEM', R.ADMIN],
    CANCELLED: [R.ADMIN],
  },
  PICKED_UP: { OUT_FOR_DELIVERY: [R.DELIVERY_PARTNER, 'SYSTEM', R.ADMIN] },
  OUT_FOR_DELIVERY: { DELIVERED: [R.DELIVERY_PARTNER, 'SYSTEM', R.ADMIN] },
  DELIVERED: {},
  CANCELLED: {},
};

export class OrderStateMachine {
  static allowedNext(from: OrderStatus): OrderStatus[] {
    return Object.keys(TRANSITIONS[from]) as OrderStatus[];
  }

  static canTransition(from: OrderStatus, to: OrderStatus): boolean {
    return TRANSITIONS[from][to] !== undefined;
  }

  static assertTransition(from: OrderStatus, to: OrderStatus, actor: Actor): void {
    const allowed = TRANSITIONS[from][to];
    if (!allowed) {
      throw new AppException('INVALID_ORDER_TRANSITION', `Cannot move order from ${from} to ${to}`, 409);
    }
    if (!allowed.includes(actor)) {
      throw new AppException('FORBIDDEN_TRANSITION', `${actor} cannot move order from ${from} to ${to}`, 403);
    }
  }
}
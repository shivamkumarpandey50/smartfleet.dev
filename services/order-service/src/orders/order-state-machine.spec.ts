import { Role } from '@smartfleet/common';
import { OrderStatus } from '../../generated/prisma';
import { OrderStateMachine } from './order-state-machine';

const S = OrderStatus;

describe('OrderStateMachine', () => {
  it('allows the full happy path with the right actors', () => {
    const path: [OrderStatus, OrderStatus, Role][] = [
      [S.CREATED, S.CONFIRMED, Role.RESTAURANT_ADMIN],
      [S.CONFIRMED, S.PREPARING, Role.RESTAURANT_ADMIN],
      [S.PREPARING, S.READY_FOR_PICKUP, Role.RESTAURANT_ADMIN],
      [S.READY_FOR_PICKUP, S.PICKED_UP, Role.DELIVERY_PARTNER],
      [S.PICKED_UP, S.OUT_FOR_DELIVERY, Role.DELIVERY_PARTNER],
      [S.OUT_FOR_DELIVERY, S.DELIVERED, Role.DELIVERY_PARTNER],
    ];
    for (const [from, to, actor] of path) {
      expect(() => OrderStateMachine.assertTransition(from, to, actor)).not.toThrow();
    }
  });

  it('rejects skipping states (CREATED -> DELIVERED)', () => {
    expect(() => OrderStateMachine.assertTransition(S.CREATED, S.DELIVERED, Role.ADMIN)).toThrow(/Cannot move order/);
  });

  it('rejects the wrong actor', () => {
    expect(() => OrderStateMachine.assertTransition(S.CREATED, S.CONFIRMED, Role.CUSTOMER)).toThrow(/cannot move order/);
  });

  it('has no exits from terminal states', () => {
    expect(OrderStateMachine.allowedNext(S.DELIVERED)).toEqual([]);
    expect(OrderStateMachine.allowedNext(S.CANCELLED)).toEqual([]);
  });

  it('only allows customers to cancel before preparation', () => {
    expect(OrderStateMachine.canTransition(S.CONFIRMED, S.CANCELLED)).toBe(true);
    expect(() => OrderStateMachine.assertTransition(S.PREPARING, S.CANCELLED, Role.CUSTOMER)).toThrow();
  });
});
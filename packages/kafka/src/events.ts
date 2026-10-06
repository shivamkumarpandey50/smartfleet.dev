// Payloads of version 1. A breaking change = new interface (V2) + envelope.version = 2.
// Consumers should support the current and the previous version during a rollout.

export interface OrderCreatedV1 {
  orderId: string;
  customerId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantOwnerId: string;
  totalPaise: number;
  itemCount: number;
}

export interface PaymentCompletedV1 {
  orderId: string;
  customerId: string;
  restaurantOwnerId: string;
  amountPaise: number;
  method: string;
  transactionRef: string;
}

/** Event-carried state: everything delivery-service needs, so it never has to call order-service back. */
export interface OrderConfirmedV1 {
  orderId: string;
  customerId: string;
  restaurantId: string;
  restaurantName: string;
  pickupLat: number | null; // null only for orders created before this field existed
  pickupLng: number | null;
  dropLat: number;
  dropLng: number;
  deliveryAddress: string;
}

export interface OrderReadyV1 {
  orderId: string;
  customerId: string;
  restaurantName: string;
}

export interface OrderCancelledV1 {
  orderId: string;
  customerId: string;
  restaurantOwnerId: string;
  previousStatus: string;
  cancelledByRole: string;
  reason: string | null;
}

export interface DeliveryCreatedV1 {
  deliveryId: string;
  orderId: string;
  customerId: string;
}

export interface DeliveryAcceptedV1 {
  deliveryId: string;
  orderId: string;
  customerId: string;
  partnerId: string;
  partnerUserId: string;
}
export interface DeliveryPickedUpV1 {
  deliveryId: string;
  orderId: string;
  customerId: string;
  partnerId: string;
}

export interface DeliveryDeliveredV1 {
  deliveryId: string;
  orderId: string;
  customerId: string;
  partnerId: string;
}
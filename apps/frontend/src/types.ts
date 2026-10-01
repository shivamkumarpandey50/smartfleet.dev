export type Role = 'CUSTOMER' | 'RESTAURANT_ADMIN' | 'DELIVERY_PARTNER' | 'ADMIN';

export interface User { id: string; email: string; fullName: string; role: Role }
export interface AuthState { user: User; accessToken: string; refreshToken: string }

export interface Restaurant {
  id: string; name: string; description: string | null; cuisine: string;
  address: string; latitude: number; longitude: number; isOpen: boolean;
}
export interface MenuItem {
  id: string; name: string; description: string | null; pricePaise: number; isVeg: boolean; isAvailable: boolean;
}
export interface Menu { id: string; name: string; items: MenuItem[] }

export type OrderStatus =
  | 'CREATED' | 'CONFIRMED' | 'PREPARING' | 'READY_FOR_PICKUP'
  | 'PICKED_UP' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export interface OrderItem { id: string; menuItemId: string; name: string; unitPricePaise: number; quantity: number }
export interface Payment { status: 'SUCCESS' | 'FAILED'; method: string; amountPaise: number }
export interface StatusHistory {
  id: string; fromStatus: OrderStatus | null; toStatus: OrderStatus; actorRole: string; note: string | null; createdAt: string;
}
export interface Order {
  id: string; restaurantId: string; restaurantName: string; status: OrderStatus;
  subtotalPaise: number; deliveryFeePaise: number; totalPaise: number;
  deliveryAddress: string; createdAt: string;
  items: OrderItem[]; payment: Payment | null; history?: StatusHistory[];
}
export interface CursorPage<T> { items: T[]; nextCursor: string | null }
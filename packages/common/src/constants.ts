export enum Role {
  CUSTOMER = 'CUSTOMER',
  RESTAURANT_ADMIN = 'RESTAURANT_ADMIN',
  DELIVERY_PARTNER = 'DELIVERY_PARTNER',
  ADMIN = 'ADMIN',
}

export const HEADERS = {
  REQUEST_ID: 'x-request-id',
  USER_ID: 'x-user-id',
  USER_ROLE: 'x-user-role',
} as const;

export const ROLES_KEY = 'smartfleet:roles';
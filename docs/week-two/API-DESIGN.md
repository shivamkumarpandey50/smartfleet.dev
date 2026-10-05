# API Design

Base URL (through the gateway): `http://localhost:3000/api`. All endpoints below are **Implemented** unless marked planned.

## 1. Conventions

| Topic | Rule |
|---|---|
| Format | JSON over HTTP |
| Auth | `Authorization: Bearer <accessToken>` (JWT, 15 min) |
| Request ID | `X-Request-ID` is accepted or generated, echoed in the response header and in every error body, and forwarded to services |
| Validation | DTO validation; unknown fields are rejected with `400 VALIDATION_ERROR` |
| Money | Integer **paise** (`34900` = Rs 349.00) |
| Time | ISO 8601 UTC strings |
| Idempotency | `Idempotency-Key` header on `POST /orders` |
| Rate limits | 120 requests/min per IP on `/api`; 10 requests/min per IP on `/api/auth` (`429 TOO_MANY_REQUESTS`); counters are stored in Redis and shared by all gateway instances (fail-open if Redis is down) |
| Health | `GET /health` on each service port (not under `/api`) |

### Success format

```json
{ "success": true, "data": { } }
```

### Error format

```json
{
  "success": false,
  "statusCode": 409,
  "message": "Order must be paid before it can be confirmed",
  "errorCode": "PAYMENT_REQUIRED",
  "requestId": "92ff19d4-5896-4dbe-b1ee-e26ef64f5cb7"
}
```

Validation errors join all messages with `; ` and use `errorCode: "VALIDATION_ERROR"`.

### Pagination formats

Cursor (restaurants, my orders, restaurant orders): `?cursor=<id>&limit=<1..50, default 20>`

```json
{ "success": true, "data": { "items": [ ], "nextCursor": "uuid-or-null" } }
```

Offset (admin lists): `?limit=<1..100, default 20>&offset=<>=0>`

```json
{ "success": true, "data": { "items": [ ], "total": 42, "limit": 20, "offset": 0 } }
```

Why both: cursor pagination stays stable and fast as data changes but cannot jump to page N; offset allows page jumping and suits small admin tables.

## 2. Status codes used

| Code | Meaning here |
|---|---|
| 200 | Success (including login, refresh, pay, cancel) |
| 201 | Resource created (register, create order, create restaurant, add menu item) |
| 400 | Validation or malformed business input |
| 401 | Missing, invalid or expired credentials |
| 403 | Authenticated but not allowed |
| 404 | Not found (also used for orders you may not see) |
| 409 | Conflict with current state (invalid transition, already paid, duplicate email, concurrent change) |
| 429 | Rate limit |
| 502 | Gateway could not reach a service |
| 503 | A dependency is unavailable |

## 3. Auth endpoints (user-service)

### POST /auth/register (public)

```json
{ "email": "a@b.com", "password": "min 8 chars", "fullName": "A B", "phone": "+919999999999", "role": "CUSTOMER" }
```
`role` is optional: `CUSTOMER` (default), `RESTAURANT_ADMIN`, `DELIVERY_PARTNER`. `ADMIN` cannot be self-registered. Returns `201`:

```json
{ "success": true, "data": {
  "user": { "id": "...", "email": "a@b.com", "fullName": "A B", "role": "CUSTOMER" },
  "accessToken": "<jwt>", "refreshToken": "<opaque>", "expiresIn": 900 } }
```
Errors: `409 EMAIL_TAKEN`, `400 VALIDATION_ERROR`.

### POST /auth/login (public)
Body `{ "email", "password" }`. Returns `200` with the same shape as register. Error: `401 INVALID_CREDENTIALS` (same message for unknown email and wrong password).

### POST /auth/refresh (public)
Body `{ "refreshToken" }`. Returns new `accessToken` and `refreshToken`; the old refresh token is revoked. Errors: `401 INVALID_REFRESH_TOKEN`, `401 REFRESH_TOKEN_EXPIRED`, `401 REFRESH_TOKEN_REUSED` (all sessions of that user are revoked).

### POST /auth/logout (public)
Body `{ "refreshToken" }`. Always `200` with `data: null` (idempotent).

### GET /users/me (any logged-in user)
Returns `{ id, email, fullName, phone, role, isActive, createdAt }`.

### GET /admin/users (ADMIN)
Query `limit`, `offset`, optional `role`. Offset-paginated.

## 4. Restaurant endpoints (restaurant-service)

| Method and path | Access | Notes |
|---|---|---|
| `GET /restaurants` | Public | Query: `cursor`, `limit`, `cuisine` (lowercase exact), `q` (name contains), `isOpen` (`true`/`false`) |
| `GET /restaurants/mine` | `RESTAURANT_ADMIN` | The caller's restaurants. The gateway lets `GET /restaurants/*` through for anonymous browsing; this route is protected by the service and returns `401` without a valid login |
| `GET /restaurants/:id` | Public | `404 RESTAURANT_NOT_FOUND` |
| `GET /restaurants/:id/menu` | Public | Array of menus, each with `items` sorted by name |
| `POST /restaurants` | `RESTAURANT_ADMIN` | Creates the restaurant and a default "Main Menu" atomically |
| `PATCH /restaurants/:id` | Owner | Any field, including `isOpen`; `403 FORBIDDEN` if not the owner |
| `POST /restaurants/:id/menu-items` | Owner | Optional `menuId`, defaults to the first menu |
| `PATCH /restaurants/:id/menu-items/:itemId` | Owner | Partial update (price, availability, ...) |
| `DELETE /restaurants/:id/menu-items/:itemId` | Owner | Returns `data: null` |

Create restaurant body:

```json
{ "name": "Spice Route", "description": "Tandoor and curries", "cuisine": "North Indian",
  "address": "Sector 29, Gurugram", "latitude": 28.4595, "longitude": 77.0266 }
```
(`cuisine` is stored lowercase.)

Create menu item body: `{ "name": "Paneer Tikka", "pricePaise": 26900, "isVeg": true, "isAvailable": true, "description": "optional" }` (`pricePaise` 1 to 1,000,000).

### Internal API (not exposed by the gateway)

`POST /internal/menu-items/lookup` body `{ "ids": ["..."] }` (max 50 used). Returns for each item: `id, name, pricePaise, isAvailable, restaurantId, restaurantName, restaurantOwnerId, restaurantOpen`. Used only by order-service.

## 5. Order endpoints (order-service)

| Method and path | Access | Notes |
|---|---|---|
| `POST /orders` | `CUSTOMER` | Header `Idempotency-Key` (optional, max 100 chars) |
| `GET /orders/my-orders` | `CUSTOMER` | Cursor pagination, optional `status` |
| `GET /orders/restaurant` | `RESTAURANT_ADMIN` | Orders of the caller's restaurants, cursor pagination, optional `status` |
| `GET /orders/:id` | Customer owner, restaurant owner, or `ADMIN` | Includes `items`, `payment`, `history`. Others get `404 ORDER_NOT_FOUND` |
| `PATCH /orders/:id/status` | `RESTAURANT_ADMIN`, `ADMIN` | Body `{ "status", "note"? }`; validated by the state machine |
| `POST /orders/:id/cancel` | `CUSTOMER`, `RESTAURANT_ADMIN`, `ADMIN` | Body `{ "reason"? }` (send `{}`); same as moving to `CANCELLED` |
| `POST /orders/:id/pay` | `CUSTOMER` | Body `{ "method": "UPI" }` (`UPI`, `CARD` or `COD`); simulated, always succeeds |
| `GET /admin/orders` | `ADMIN` | Offset pagination, optional `status`; also returns `byStatus: [{status, count, totalPaise}]` |

Create order body:

```json
{
  "items": [ { "menuItemId": "uuid", "quantity": 2 }, { "menuItemId": "uuid", "quantity": 1 } ],
  "deliveryAddress": "Sector 29, Gurugram",
  "deliveryLat": 28.4595,
  "deliveryLng": 77.0266
}
```

Rules: 1 to 30 lines, quantity 1 to 20, no duplicate items, all items from one restaurant, restaurant open, items available. Prices are taken from restaurant-service; any price sent by a client is ignored (and unknown fields are rejected).

Order response (abbreviated):

```json
{ "success": true, "data": {
  "id": "uuid", "customerId": "...", "restaurantId": "...", "restaurantName": "Spice Route",
  "status": "CREATED",
  "subtotalPaise": 92700, "deliveryFeePaise": 4000, "totalPaise": 96700,
  "deliveryAddress": "Sector 29, Gurugram", "deliveryLat": 28.4595, "deliveryLng": 77.0266,
  "createdAt": "2026-10-01T11:03:19.765Z",
  "items": [ { "menuItemId": "...", "name": "Butter Chicken", "unitPricePaise": 34900, "quantity": 2 } ],
  "payment": null,
  "history": [ { "fromStatus": null, "toStatus": "CREATED", "actorRole": "CUSTOMER", "createdAt": "..." } ] } }
```

### Order lifecycle by endpoint

```
POST /orders                    -> CREATED
POST /orders/:id/pay            -> (still CREATED, payment SUCCESS)
PATCH status CONFIRMED          -> restaurant (requires payment)
PATCH status PREPARING          -> restaurant
PATCH status READY_FOR_PICKUP   -> restaurant
PATCH status PICKED_UP          -> delivery partner / system / admin (admin only for now)
PATCH status OUT_FOR_DELIVERY   -> same
PATCH status DELIVERED          -> same
POST /orders/:id/cancel         -> CANCELLED (allowed states depend on actor)
```

## 6. Week 2 endpoints (delivery, notifications, analytics, admin)

### Delivery (delivery-service, via `/api/deliveries` and `/api/admin/drivers`)

| Endpoint | Role | Purpose |
|---|---|---|
| `PATCH /deliveries/partners/me/status` | DELIVERY_PARTNER | Go `AVAILABLE` (requires `lat`, `lng`) or `OFFLINE`. Creates the partner row on first use. `409 PARTNER_BUSY` while on a delivery |
| `POST /deliveries/partners/me/location` | DELIVERY_PARTNER | Location ping `{lat, lng}`. Always written to Redis; the response says whether the PostgreSQL snapshot was also written (`persisted`) |
| `GET /deliveries/partners/me` | DELIVERY_PARTNER | Own partner row (status, rating, active deliveries) or `null` |
| `GET /deliveries/available` | DELIVERY_PARTNER | Pending deliveries (oldest first, max 20) |
| `GET /deliveries/mine` | DELIVERY_PARTNER | Own deliveries (latest first, max 20) |
| `POST /deliveries/:id/accept` | DELIVERY_PARTNER | Accept (Redis lock plus conditional update; exactly one partner wins). Losers get `409 DELIVERY_BEING_ACCEPTED` or `409 ALREADY_ASSIGNED` |
| `POST /deliveries` | ADMIN | Development shortcut to create a delivery `{orderId, customerId, restaurantId, pickupLat, pickupLng, dropLat, dropLng}`; normal deliveries come from the `order.confirmed` event. Idempotent by `orderId` |
| `GET /admin/drivers?limit&offset` | ADMIN | Partners (offset pagination) |
| `GET /admin/drivers/nearby?lat&lng&radiusKm&limit` | ADMIN | Available partners near a point, nearest first (PostGIS), `distanceMeters` in the result |

### Restaurants (additions)

`GET /restaurants?lat=&lng=&radiusKm=` switches to nearby mode: results include `distanceMeters`, are ordered by distance, return `nextCursor: null`, and `limit` applies. `lat` and `lng` must be given together (`400 INVALID_LOCATION`). `radiusKm` defaults to 5 (0.1 to 50). The cuisine and `isOpen` filters still apply.

### Notifications (notification-service, via `/api/notifications`)

| Endpoint | Role | Purpose |
|---|---|---|
| `GET /notifications` | any logged-in user | Latest 50 notifications of the caller, newest first: `{id, eventId, userId, type, title, body, createdAt}` |

### Analytics and operations (ADMIN)

| Endpoint | Purpose |
|---|---|
| `GET /admin/analytics?days=7` | Per-day counters (UTC) and totals: orders created, confirmed, cancelled; payments completed; revenue in paise; deliveries created, accepted |
| `GET /admin/analytics/kafka` | Messages per topic and per dead-letter topic: `[{topic, messages, dlqMessages}]`. `503 KAFKA_UNAVAILABLE` if the broker is unreachable |
| `GET /admin/orders/events` | Latest 30 outbox events of order-service and the number still unpublished |
| `GET /admin/system/health` | Health of the 7 services: `[{service, up, latencyMs, details}]` (served by the gateway) |

### Orders (changes in Week 2)

Order creation, payment and status changes now also write an outbox event in the same transaction (`order.created`, `payment.completed`, `order.confirmed`, `order.ready`, `order.cancelled`). The HTTP behaviour is unchanged.

### Still planned (Week 3)

| Endpoint | Purpose |
|---|---|
| `POST /deliveries/:id/pickup`, `POST /deliveries/:id/complete` | Pickup and completion |
| `GET /deliveries/:id/location` | Last known location |
| WebSocket `driver:location` (send), `delivery:location` (receive) | Live tracking |

## 7. RBAC matrix

| Endpoint | Anonymous | CUSTOMER | RESTAURANT_ADMIN | DELIVERY_PARTNER | ADMIN |
|---|---|---|---|---|---|
| Register, login, refresh, logout | Yes | Yes | Yes | Yes | Yes |
| `GET /users/me` | No | Yes | Yes | Yes | Yes |
| `GET /admin/users` | No | No | No | No | Yes |
| Browse restaurants and menus | Yes | Yes | Yes | Yes | Yes |
| Manage own restaurant and menu | No | No | Yes (owner) | No | No |
| `POST /orders`, `GET /orders/my-orders`, pay | No | Yes | No | No | No |
| `GET /orders/restaurant` | No | No | Yes | No | No |
| `GET /orders/:id` | No | Own orders | Own restaurant's orders | No | Any |
| `PATCH /orders/:id/status` | No | No | Own restaurant's orders | No | Any |
| `POST /orders/:id/cancel` | No | Own order (allowed states) | Own restaurant's orders | No | Any |
| `GET /admin/orders` | No | No | No | No | Yes |

### Who may perform which order transition

| From | To | Allowed actors |
|---|---|---|
| CREATED | CONFIRMED | RESTAURANT_ADMIN, ADMIN (payment required) |
| CREATED | CANCELLED | CUSTOMER, RESTAURANT_ADMIN, ADMIN |
| CONFIRMED | PREPARING | RESTAURANT_ADMIN, ADMIN |
| CONFIRMED | CANCELLED | CUSTOMER, RESTAURANT_ADMIN, ADMIN |
| PREPARING | READY_FOR_PICKUP | RESTAURANT_ADMIN, ADMIN |
| PREPARING | CANCELLED | RESTAURANT_ADMIN, ADMIN |
| READY_FOR_PICKUP | PICKED_UP | DELIVERY_PARTNER, SYSTEM, ADMIN |
| READY_FOR_PICKUP | CANCELLED | ADMIN |
| PICKED_UP | OUT_FOR_DELIVERY | DELIVERY_PARTNER, SYSTEM, ADMIN |
| OUT_FOR_DELIVERY | DELIVERED | DELIVERY_PARTNER, SYSTEM, ADMIN |

Any other move returns `409 INVALID_ORDER_TRANSITION`; an allowed move by the wrong actor returns `403 FORBIDDEN_TRANSITION`. No endpoint exposes delivery transitions to delivery partners yet.

## 8. Error codes

| errorCode | HTTP | Where |
|---|---|---|
| `UNAUTHORIZED` | 401 | Missing credentials (gateway or service guard) |
| `INVALID_TOKEN` | 401 | Gateway: bad or expired access token |
| `FORBIDDEN` | 403 | Role or ownership check failed |
| `VALIDATION_ERROR` | 400 | DTO validation |
| `NOT_FOUND` | 404 | Unknown route or Prisma not-found |
| `CONFLICT` | 409 | Unique violation not mapped to a specific code |
| `TOO_MANY_REQUESTS` | 429 | Gateway rate limit |
| `BAD_GATEWAY` | 502 | Gateway upstream failure or timeout |
| `INTERNAL_ERROR` | 500 | Unexpected error (details only in logs) |
| `EMAIL_TAKEN` | 409 | Register |
| `INVALID_CREDENTIALS` | 401 | Login |
| `INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_EXPIRED`, `REFRESH_TOKEN_REUSED` | 401 | Refresh |
| `USER_NOT_FOUND` | 404 | `/users/me` |
| `RESTAURANT_NOT_FOUND`, `MENU_NOT_FOUND`, `MENU_ITEM_NOT_FOUND` | 404 | Restaurant service |
| `DUPLICATE_ITEMS`, `MIXED_RESTAURANTS`, `INVALID_IDEMPOTENCY_KEY` | 400 | Create order |
| `ITEM_UNAVAILABLE`, `RESTAURANT_CLOSED` | 409 | Create order |
| `ORDER_NOT_FOUND` | 404 | Order service (also for orders you may not access) |
| `ORDER_NOT_PAYABLE`, `ALREADY_PAID` | 409 | Pay |
| `PAYMENT_REQUIRED` | 409 | Confirm before payment |
| `INVALID_ORDER_TRANSITION` | 409 | State machine |
| `FORBIDDEN_TRANSITION` | 403 | State machine, wrong actor |
| `CONCURRENT_MODIFICATION` | 409 | Status changed by someone else; retry |
| `RESTAURANT_SERVICE_UNAVAILABLE`, `RESTAURANT_SERVICE_ERROR` | 503 | Order creation could not validate items |
| `DEPENDENCY_DOWN` | 503 | `/health` when the database is unreachable |

### Week 2 error codes

| `errorCode` | HTTP | Meaning |
|---|---|---|
| `INVALID_LOCATION` | 400 | Only one of `lat` and `lng` was provided |
| `LOCATION_REQUIRED` | 400 | Going `AVAILABLE` without `lat` and `lng` |
| `PARTNER_NOT_FOUND` | 404 | The user has no delivery partner row yet (go online first) |
| `PARTNER_OFFLINE` | 409 | Location ping while offline |
| `PARTNER_BUSY` | 409 | Cannot go offline while on a delivery |
| `PARTNER_NOT_AVAILABLE` | 409 | Accepting while not `AVAILABLE` |
| `DELIVERY_NOT_FOUND` | 404 | Unknown delivery id |
| `DELIVERY_BEING_ACCEPTED` | 409 | Another partner holds the accept lock right now |
| `ALREADY_ASSIGNED` | 409 | The delivery was already accepted (database guard) |
| `KAFKA_UNAVAILABLE` | 503 | Kafka statistics requested while the broker is unreachable |

## 9. Health

`GET /health` on each service port:

```json
{ "success": true, "data": { "status": "ok", "service": "order-service", "database": "up" } }
```
The gateway's `/health` returns `{ status, service }`. A database failure returns `503 DEPENDENCY_DOWN`, which Kubernetes readiness probes will use.

delivery-service also reports Redis: `{ status: "ok" | "degraded", service, database, redis: "up" | "down" }`. A Redis outage is `degraded` (HTTP 200) because the service still works through its database fallbacks. The ADMIN endpoint `GET /admin/system/health` on the gateway collects all seven.
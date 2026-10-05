# Database Design

PostgreSQL 16 (the `postgis/postgis` image), accessed through Prisma 6. Three databases on one instance, one per service.

## 1. Principles

1. **Database per service.** Each service owns its data and migrations. No cross-database foreign keys; cross-service links are plain IDs.
2. **Money is integer paise.** No floating-point rounding errors.
3. **Snapshots, not references, for history.** `order_items` copies name and unit price; `orders` copies restaurant name and owner id.
4. **Append-only history.** `order_status_history` is never updated.
5. **Constraints in the database too.** The application validates, but the database is the last line of defence against bugs and scripts.
6. **Indexes come from real queries,** not guesses.

## 2. Databases and ownership

| Database | Service | Tables |
|---|---|---|
| `smartfleet_user` | user-service | `users`, `refresh_tokens` |
| `smartfleet_restaurant` | restaurant-service | `restaurants` (with PostGIS `location`), `menus`, `menu_items` |
| `smartfleet_order` | order-service | `orders`, `order_items`, `payments`, `order_status_history`, `outbox_events` |
| `smartfleet_delivery` | delivery-service | `delivery_partners` (PostGIS `location`), `deliveries`, `processed_events`, `outbox_events` |
| `smartfleet_notification` | notification-service | `notifications` |
| `smartfleet_analytics` | analytics-service | `daily_metrics`, `processed_events` |

Created by `infrastructure/docker/postgres/init.sql` on the first start of an empty volume. The restaurant and delivery databases use the PostGIS extension (`CREATE EXTENSION postgis` is part of their first Prisma migration).

## 3. ER diagrams

### 3.1 smartfleet_user

```mermaid
erDiagram
    users ||--o{ refresh_tokens : has
    users {
        text id PK
        text email UK
        text passwordHash
        text fullName
        text phone
        Role role
        boolean isActive
        timestamp createdAt
        timestamp updatedAt
    }
    refresh_tokens {
        text id PK
        text userId FK
        text tokenHash UK
        timestamp expiresAt
        timestamp revokedAt
        timestamp createdAt
    }
```

### 3.2 smartfleet_restaurant

```mermaid
erDiagram
    restaurants ||--o{ menus : has
    menus ||--o{ menu_items : contains
    restaurants {
        text id PK
        text ownerId
        text name
        text description
        text cuisine
        text address
        float latitude
        float longitude
        boolean isOpen
        timestamp createdAt
        timestamp updatedAt
    }
    menus {
        text id PK
        text restaurantId FK
        text name
        timestamp createdAt
    }
    menu_items {
        text id PK
        text menuId FK
        text name
        text description
        int pricePaise
        boolean isVeg
        boolean isAvailable
        timestamp createdAt
        timestamp updatedAt
    }
```

### 3.3 smartfleet_order

```mermaid
erDiagram
    orders ||--|{ order_items : contains
    orders ||--o| payments : paid_by
    orders ||--|{ order_status_history : logs
    orders {
        text id PK
        text customerId
        text restaurantId
        text restaurantName
        text restaurantOwnerId
        OrderStatus status
        int subtotalPaise
        int deliveryFeePaise
        int totalPaise
        text deliveryAddress
        float deliveryLat
        float deliveryLng
        text idempotencyKey
        timestamp createdAt
        timestamp updatedAt
    }
    order_items {
        text id PK
        text orderId FK
        text menuItemId
        text name
        int unitPricePaise
        int quantity
    }
    payments {
        text id PK
        text orderId FK
        int amountPaise
        PaymentMethod method
        PaymentStatus status
        text transactionRef UK
        timestamp createdAt
    }
    order_status_history {
        text id PK
        text orderId FK
        OrderStatus fromStatus
        OrderStatus toStatus
        text actorId
        text actorRole
        text note
        timestamp createdAt
    }
```

### 3.4 Logical references across databases (IDs only)

```mermaid
flowchart LR
    U["users.id"]
    R["restaurants.id"]
    MI["menu_items.id"]
    O["orders"]
    OI["order_items"]
    R -. "ownerId" .-> U
    O -. "customerId" .-> U
    O -. "restaurantId" .-> R
    O -. "restaurantOwnerId" .-> U
    OI -. "menuItemId" .-> MI
```

These links are not enforced by the database. They are validated by the services (for example order-service asks restaurant-service for the item before creating an order).

### 3.5 Week 2 databases

```mermaid
erDiagram
    DELIVERY_PARTNERS ||--o{ DELIVERIES : "partnerId (SET NULL)"
    DELIVERY_PARTNERS {
        uuid id PK
        string userId UK
        enum status
        float rating
        int activeDeliveries
        geography location
        datetime locationUpdatedAt
    }
    DELIVERIES {
        uuid id PK
        string orderId UK
        string customerId
        string restaurantId
        float pickupLat
        float pickupLng
        float dropLat
        float dropLng
        enum status
        uuid partnerId FK
        datetime acceptedAt
    }
    PROCESSED_EVENTS {
        uuid id PK
        string consumer
        string eventId
        datetime processedAt
    }
    OUTBOX_EVENTS {
        string id PK
        string topic
        string key
        json payload
        datetime createdAt
        datetime publishedAt
    }
    NOTIFICATIONS {
        uuid id PK
        string eventId
        string userId
        string type
        string title
        string body
        datetime createdAt
    }
    DAILY_METRICS {
        date day PK
        int ordersCreated
        int ordersConfirmed
        int ordersCancelled
        int paymentsCompleted
        int revenuePaise
        int deliveriesCreated
        int deliveriesAccepted
    }
```

`processed_events` lives in `smartfleet_delivery` and `smartfleet_analytics`; `outbox_events` in `smartfleet_order` and `smartfleet_delivery`. `deliveries.orderId`, `deliveries.customerId`, `deliveries.restaurantId`, `notifications.userId` and `delivery_partners.userId` are logical references (IDs only), like the other cross-database links.

## 4. Table dictionary

Types shown are the PostgreSQL types Prisma creates (`String` is `text`, `Int` is `integer`, `Float` is `double precision`, `DateTime` is `timestamp(3)`).

### users
| Column | Notes |
|---|---|
| `id` | Primary key, UUID string |
| `email` | Unique, stored lowercase |
| `passwordHash` | argon2id hash |
| `role` | Enum `CUSTOMER`, `RESTAURANT_ADMIN`, `DELIVERY_PARTNER`, `ADMIN` (an enum column instead of a table: four fixed roles, no join) |
| `isActive` | Soft disable |

### refresh_tokens
| Column | Notes |
|---|---|
| `tokenHash` | SHA-256 of the opaque token; the raw token is never stored. Unique |
| `revokedAt` | Set on rotation, logout or reuse detection |
| `userId` | `ON DELETE CASCADE` |

### restaurants
| Column | Notes |
|---|---|
| `ownerId` | user id of the owner (no foreign key; other database) |
| `cuisine` | Stored lowercase so equality filters can use the index |
| `latitude`, `longitude` | Plain floats today; PostGIS `geography` planned |

### menus / menu_items
`menu_items.pricePaise` is an integer in paise. Deleting a restaurant cascades to menus and items.

### orders
| Column | Notes |
|---|---|
| `status` | Enum of 8 states, changed only through the state machine |
| `subtotalPaise`, `deliveryFeePaise`, `totalPaise` | Computed on the server; `total = subtotal + fee` is enforced by a CHECK |
| `restaurantName`, `restaurantOwnerId` | Snapshots; owner id authorises restaurant actions without calling another service |
| `idempotencyKey` | Optional; unique together with `customerId` |

### order_items
Snapshot of `name` and `unitPricePaise` at order time; `menuItemId` is informational.

### payments
One row per order (`orderId` unique). Simulated: created with status `SUCCESS` and a `SIM-<uuid>` reference. All methods, including COD, are treated as paid in the simulation.

### order_status_history
One row per transition (and one for creation with `fromStatus` NULL). Records who (`actorId`, `actorRole`) and an optional note.

### Week 2 changes and tables

**restaurants.location** is `geography(Point, 4326)`, derived from `latitude` and `longitude` by raw SQL (Prisma cannot read or write the type). `latitude` and `longitude` remain the source values. Nullable; filled by the migration backfill, on create and on update.

**orders.restaurantLat / restaurantLng** are nullable snapshots of the restaurant position at order time, so `order.confirmed` can carry the pickup point. They are `NULL` for orders created before the change.

### outbox_events (order and delivery databases)
`id` equals the `eventId` of the envelope. `topic`, `key` (the partition key, an order id), `payload` (the full envelope as JSON), `createdAt`, `publishedAt` (`NULL` until the relay has published it). Rows are inserted in the same transaction as the business change. Published rows are kept for now (cleanup job planned).

### processed_events (delivery and analytics databases)
`(consumer, eventId)` is unique. A consumer inserts the pair with `INSERT ... ON CONFLICT DO NOTHING` inside the same transaction as its effect; zero inserted rows means "duplicate, skip".

### delivery_partners
One row per delivery user (`userId` unique). `status` is `OFFLINE`, `AVAILABLE` or `BUSY`. `location` is the last snapshot written by location pings (at most once per 30 s per partner; the live position is in Redis). `rating` and `activeDeliveries` are used for assignment strategies in Week 3.

### deliveries
`orderId` is unique (one delivery per order, which also makes creation from events idempotent). Pickup and drop coordinates are copied from the event. `status` is `PENDING`, `ACCEPTED`, `PICKED_UP`, `DELIVERED` or `CANCELLED`. `partnerId` is set when accepted.

### notifications
One row per recipient per event. `(eventId, userId)` is unique, which makes the consumer idempotent without a separate ledger.

### daily_metrics
One row per UTC day (`day` is the primary key) with counters. `revenuePaise` is a 32-bit integer.

## 5. Constraints

**From the Prisma schema:** primary keys, foreign keys with `ON DELETE CASCADE` for children, unique `users.email`, `refresh_tokens.tokenHash`, `payments.orderId`, `payments.transactionRef`, and `(orders.customerId, orders.idempotencyKey)`.

**CHECK constraints (hand-written migrations named `add_checks`):**

```sql
-- restaurant database
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_price_check" CHECK ("pricePaise" > 0);
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_geo_check"
  CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180);

-- order database
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_check"
  CHECK ("subtotalPaise" >= 0 AND "deliveryFeePaise" >= 0 AND "totalPaise" = "subtotalPaise" + "deliveryFeePaise");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_valid_check"
  CHECK ("quantity" > 0 AND "unitPricePaise" >= 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_check" CHECK ("amountPaise" > 0);
```

Prisma does not model CHECK constraints, so they live in dedicated migrations and do not cause schema drift.

To see one working, try inserting an order item with quantity 0 directly in `psql`; PostgreSQL rejects it with `violates check constraint "order_items_valid_check"`.

**Week 2 CHECK constraints** (hand-written SQL in the delivery `init` migration): `delivery_partners.rating BETWEEN 0 AND 5` (`partners_rating_check`) and `delivery_partners.activeDeliveries >= 0` (`partners_active_check`). The restaurant `add_postgis_location` migration only adds the extension, the column, the GiST index and a backfill. Week 2 also adds unique constraints `deliveries.orderId`, `delivery_partners.userId`, `(consumer, eventId)` on both `processed_events` tables, and `(eventId, userId)` on `notifications`.

## 6. Indexes and why each exists

| Index | Query it serves |
|---|---|
| `users (email)` unique | Login lookup |
| `users (role, createdAt)` | Admin user list filtered by role |
| `refresh_tokens (tokenHash)` unique | Refresh lookup |
| `refresh_tokens (userId)` | Revoke all tokens of a user |
| `restaurants (ownerId)` | "My restaurants" for an owner |
| `restaurants (cuisine, createdAt DESC)` | Cuisine filter with newest-first cursor pagination |
| `restaurants (createdAt DESC)` | Unfiltered restaurant feed |
| `menus (restaurantId)` | Load a restaurant's menus |
| `menu_items (menuId, isAvailable)` | Load a menu and its available items |
| `orders (customerId, createdAt DESC)` | "My orders", newest first, cursor pagination |
| `orders (restaurantOwnerId, status, createdAt DESC)` | Restaurant dashboard, optionally filtered by status |
| `orders (status, createdAt DESC)` | Admin filters and recent orders |
| `orders unique (customerId, idempotencyKey)` | Idempotent order creation |
| `order_items (orderId)` | Load items of an order |
| `payments (orderId)` unique | One payment per order and fast lookup |
| `order_status_history (orderId, createdAt)` | Timeline in time order |

**Deliberately not indexed:** `restaurants.name`. The `contains` search cannot use a btree index. A trigram (`pg_trgm`) index is a later optimisation, to be added only after measuring.

**Week 2 indexes:**

| Index | Query it serves |
|---|---|
| `restaurants (location)` GiST | `ST_DWithin` search for restaurants near a point |
| `delivery_partners (location)` GiST | `ST_DWithin` search for available drivers near a restaurant |
| `deliveries (status, createdAt)` | Pending deliveries, oldest first |
| `deliveries (partnerId, status)` | Deliveries of one partner |
| `deliveries.orderId` unique | One delivery per order, idempotent creation |
| `delivery_partners.userId` unique | One partner row per user |
| `processed_events (consumer, eventId)` unique | Duplicate detection |
| `outbox_events (publishedAt, createdAt)` | The relay's "oldest unpublished rows" query (a partial index on unpublished rows is a possible optimisation; Prisma cannot express it, so it would be a manual SQL migration that Prisma would try to drop later) |
| `notifications (userId, createdAt DESC)` | A user's latest notifications |
| `notifications (eventId, userId)` unique | Idempotent notification creation |

Not measured: no index here was benchmarked; on tables with a handful of rows PostgreSQL prefers sequential scans.

Indexes have a write cost, so each one above is tied to a query the application actually runs.

## 7. Transactions

| Operation | Technique | Why |
|---|---|---|
| Create restaurant + default menu | Nested create | One atomic write |
| Create order + items + first history row | Nested create | One atomic write |
| Pay | Interactive `$transaction` | Read, validate, insert; unique `orderId` is the final guard |
| Change order status | `$transaction` + guarded `updateMany` | Optimistic concurrency; history row written in the same transaction |
| List users/orders for admin | Query + count (+ `groupBy` for order totals per status) | Aggregation demo |

## 8. Pagination

| Where | Style | Reason |
|---|---|---|
| Restaurants, my orders, restaurant orders | Cursor (`take = limit + 1`, `cursor = last id`, order by `createdAt DESC, id DESC`) | Stable under inserts, index-friendly |
| Admin users, admin orders | Offset (`limit`, `offset`) with `total` | Small tables, page jumping |

## 9. Migrations and seeding

- One `prisma/schema.prisma` per service; client generated to `services/<name>/generated/prisma` (git-ignored).
- Create migrations with `prisma migrate dev`; apply the CHECK migrations created with `--create-only` and edited by hand.
- Run migrations from the repo root with pnpm scripts that load the root `.env` (for example `pnpm --filter order-service prisma:migrate --name init`).
- Seed scripts: `user-service` creates four demo users (admin, restaurant owner, customer, driver) with fixed ids such as `seed-restaurant-admin`, because the restaurant seed needs the owner id across databases. `restaurant-service` creates three restaurants with menus (skipped if any restaurant exists).

## 10. Planned changes

| Change | Week |
|---|---|
| Delivery lifecycle statuses beyond `ACCEPTED` driven by endpoints and events (pickup, complete) | 3 |
| Outbox cleanup job (delete published rows older than N days) and `SKIP LOCKED` fetch for several relay instances | 3 to 4 |
| Persistent volume for Kafka data in development | optional |
| `daily_metrics.revenuePaise` as `BigInt` | when volumes require it |
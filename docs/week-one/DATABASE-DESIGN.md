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
| `smartfleet_restaurant` | restaurant-service | `restaurants`, `menus`, `menu_items` |
| `smartfleet_order` | order-service | `orders`, `order_items`, `payments`, `order_status_history` |

Created by `infrastructure/docker/postgres/init.sql` on the first start of an empty volume.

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

**Planned:** GiST index on PostGIS `geography` columns for restaurants and driver positions.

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
| PostGIS `geography(Point, 4326)` columns on restaurants and a delivery partner table, GiST indexes | 2 |
| `outbox_events` table in publishing services | 2 |
| `processed_events` table in consuming services (unique `eventId`) | 2 |
| `smartfleet_delivery` database: delivery partners, deliveries (unique `orderId`), sampled location snapshots | 3 |
| `smartfleet_notification`, `smartfleet_analytics` databases | 2 to 3 |
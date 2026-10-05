# Low-Level Design (LLD)

Diagrams use Mermaid and render on GitHub. **Implemented** = built in Week 1. **Planned** = designed only.

## 1. Request pipeline in the gateway (Implemented)

```mermaid
flowchart LR
    R["Request"] --> A["requestIdMiddleware"] --> L["createHttpLogger"] --> H["helmet"] --> C["CORS"] --> G["globalLimiter 120/min"] --> AL["authLimiter 10/min on /api/auth"] --> J["createAuthMiddleware"] --> P["serviceProxy"]
```

`createAuthMiddleware`:

1. Skips non-`/api` paths (for example `/health`).
2. Deletes any incoming `x-user-id` and `x-user-role` headers.
3. If a Bearer token is present, verifies it (HS256). On success it sets `x-user-id` (JWT `sub`) and `x-user-role`.
4. Public routes continue without a token; everything else returns `401`.

Public routes: `POST /api/auth/{register|login|refresh|logout}` and `GET /api/restaurants`, `/:id`, `/:id/menu`.

## 2. Authentication sequences (Implemented)

### 2.1 Login

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant U as user-service
    participant DB as user DB
    C->>G: POST /api/auth/login (email, password)
    G->>U: forward (public route)
    U->>DB: find user by email
    U->>U: argon2.verify(hash, password)
    U->>DB: store sha256(refreshToken), expiry
    U-->>C: user, accessToken (15 min), refreshToken
```

Unknown email and wrong password return the same `401 INVALID_CREDENTIALS`.

### 2.2 Refresh with rotation and reuse detection

```mermaid
sequenceDiagram
    participant C as Client
    participant U as user-service
    participant DB as user DB
    C->>U: POST /auth/refresh (refreshToken) via gateway
    U->>DB: find token by sha256(refreshToken)
    alt not found
        U-->>C: 401 INVALID_REFRESH_TOKEN
    else already revoked
        U->>DB: revoke all tokens of that user
        U-->>C: 401 REFRESH_TOKEN_REUSED
    else expired
        U-->>C: 401 REFRESH_TOKEN_EXPIRED
    else active
        U->>DB: updateMany set revokedAt where id and revokedAt is null
        alt count is 1
            U->>DB: store new hashed refresh token
            U-->>C: new accessToken and refreshToken
        else lost the race
            U-->>C: 401 REFRESH_TOKEN_REUSED
        end
    end
```

The atomic `updateMany ... WHERE revokedAt IS NULL` guarantees only one of two concurrent refreshes with the same token wins.

### 2.3 Authenticated request

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant S as Service
    C->>G: request with Authorization Bearer token
    G->>G: verify JWT, set x-user-id and x-user-role
    G->>S: proxied request with identity headers and x-request-id
    S->>S: GatewayAuthGuard checks headers and role
    S-->>C: response in standard envelope
```

## 3. Create order (Implemented)

```mermaid
sequenceDiagram
    participant C as Customer SPA
    participant G as Gateway
    participant O as order-service
    participant R as restaurant-service
    participant DB as order DB
    C->>G: POST /api/orders with Idempotency-Key
    G->>O: forward with identity headers
    O->>DB: find order by customerId and idempotencyKey
    alt key already used
        O-->>C: existing order (no new row)
    else new
        O->>R: POST /internal/menu-items/lookup (3 s timeout)
        R-->>O: prices, availability, restaurant info
        O->>O: validate items, single restaurant, open, compute totals
        O->>DB: nested create order + items + first history row
        O-->>C: 201 order status CREATED
    end
```

Rules enforced: no duplicate items in one request, every item exists and is available, all items from one restaurant, restaurant open, quantity 1 to 20, up to 30 lines. Totals come only from restaurant-service prices plus the flat delivery fee (4000 paise). A race on the same key is caught through the unique index (`P2002`) and returns the existing order.

## 4. Pay and status change (Implemented)

```mermaid
sequenceDiagram
    participant U as Caller
    participant O as order-service
    participant DB as order DB
    U->>O: PATCH /orders/:id/status (status)
    O->>DB: BEGIN
    O->>DB: read order with payment
    O->>O: assertAccess (ownership), state machine check, payment rule
    O->>DB: updateMany where id and status = old status
    alt count is 0
        O->>DB: ROLLBACK
        O-->>U: 409 CONCURRENT_MODIFICATION
    else count is 1
        O->>DB: insert status history row
        O->>DB: COMMIT
        O-->>U: updated order with history
    end
```

`pay` runs in one interactive transaction: read order, check ownership and that status is `CREATED` and unpaid, insert the payment. The unique `payments.orderId` is the final guard against double payment.

## 5. Order state machine (Implemented)

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> CONFIRMED: restaurant accepts, payment required
    CREATED --> CANCELLED: customer, restaurant, admin
    CONFIRMED --> PREPARING: restaurant
    CONFIRMED --> CANCELLED: customer, restaurant, admin
    PREPARING --> READY_FOR_PICKUP: restaurant
    PREPARING --> CANCELLED: restaurant, admin
    READY_FOR_PICKUP --> PICKED_UP: delivery partner, system, admin
    READY_FOR_PICKUP --> CANCELLED: admin
    PICKED_UP --> OUT_FOR_DELIVERY: delivery partner, system, admin
    OUT_FOR_DELIVERY --> DELIVERED: delivery partner, system, admin
    DELIVERED --> [*]
    CANCELLED --> [*]
```

Implementation: a lookup table `from -> to -> allowed actors`. A missing entry means the move is impossible (`409 INVALID_ORDER_TRANSITION`); a present entry with the wrong actor gives `403 FORBIDDEN_TRANSITION`. Delivery transitions have no endpoint for delivery partners yet; `ADMIN` can drive them for testing, and delivery-service will drive them through events in Week 3.

## 6. Class diagrams

### 6.1 order-service (Implemented)

```mermaid
classDiagram
    class OrdersController {
        +create()
        +myOrders()
        +restaurantOrders()
        +getOne()
        +updateStatus()
        +cancel()
        +pay()
    }
    class AdminOrdersController {
        +list()
    }
    class OrdersService {
        +createOrder()
        +pay()
        +changeStatus()
        +getOne()
        +listMyOrders()
        +listRestaurantOrders()
        +adminList()
        -assertAccess()
    }
    class OrderStateMachine {
        +allowedNext(from) List~OrderStatus~
        +canTransition(from, to) boolean
        +assertTransition(from, to, actor) void
    }
    class RestaurantClient {
        +lookupItems(ids, requestId) List~CatalogItem~
    }
    class PrismaService
    OrdersController --> OrdersService
    AdminOrdersController --> OrdersService
    OrdersService --> OrderStateMachine : validates transitions
    OrdersService --> RestaurantClient : sync price lookup
    OrdersService --> PrismaService : data access
```

### 6.2 user-service (Implemented, Repository pattern)

```mermaid
classDiagram
    class AuthController
    class AuthService {
        +register()
        +login()
        +refresh()
        +logout()
        -issueTokens()
    }
    class UsersController
    class UsersService {
        +getMe()
        +list()
    }
    class UsersRepository {
        +findByEmail()
        +findById()
        +create()
        +list()
        +saveRefreshToken()
        +findRefreshToken()
        +revokeIfActive()
        +revokeAllForUser()
    }
    AuthController --> AuthService
    AuthService --> UsersRepository
    AuthService --> JwtService
    UsersController --> UsersService
    UsersService --> UsersRepository
    UsersRepository --> PrismaService
```

### 6.3 Shared package (Implemented)

```mermaid
classDiagram
    class GatewayAuthGuard {
        +canActivate(context) boolean
    }
    class AppException {
        +errorCode string
    }
    class AllExceptionsFilter {
        +catch(exception, host)
    }
    class ResponseInterceptor {
        +intercept(context, next)
    }
    GatewayAuthGuard ..> AppException : throws
    AllExceptionsFilter ..> AppException : formats
```

`@Auth(...roles)` applies `GatewayAuthGuard` and stores the allowed roles as metadata; `@CurrentUser()` reads `x-user-id` and `x-user-role`. The guard reads metadata with plain `Reflect.getMetadata` (no `Reflector` injection) so the shared package works even if pnpm gives it its own copy of NestJS.

### 6.4 Delivery assignment (Planned, Strategy pattern)

```mermaid
classDiagram
    class DeliveryAssignmentStrategy {
        <<interface>>
        +pickDriver(candidates, delivery) Driver
    }
    class NearestDriverStrategy
    class HighestRatedDriverStrategy
    class LeastBusyDriverStrategy
    class DeliveryAssignmentService {
        +assign(delivery)
    }
    DeliveryAssignmentStrategy <|.. NearestDriverStrategy
    DeliveryAssignmentStrategy <|.. HighestRatedDriverStrategy
    DeliveryAssignmentStrategy <|.. LeastBusyDriverStrategy
    DeliveryAssignmentService --> DeliveryAssignmentStrategy
```

First version uses `NearestDriverStrategy` over candidates from a PostGIS `ST_DWithin` query (5 km). The other two are stretch goals.

### 6.5 Notification system (Planned)

A Kafka consumer per event type maps an event to a `Notification` row (channel is logged, no real SMS or email). Consumers are idempotent (processed-event table with a unique `eventId`). A simple factory can pick the formatter per event type; it is added only if more than a couple of channels exist.

## 7. Design patterns: where they are used

| Pattern | Where | Status |
|---|---|---|
| Dependency Injection | All NestJS services, controllers and guards | Implemented |
| Repository | `UsersRepository` in user-service | Implemented |
| State machine (transition table) | `OrderStateMachine` | Implemented |
| Guard / decorator (cross-cutting) | `@Auth`, `GatewayAuthGuard` | Implemented |
| Optimistic concurrency | Guarded `updateMany` in `changeStatus` | Implemented |
| Idempotency key | `POST /orders` | Implemented |
| Strategy | Delivery assignment | Planned (Week 3) |
| Transactional outbox | Event publishing | Planned (Week 2) |
| Observer / event-driven | Kafka consumers | Planned (Week 2) |

Patterns are used only where they remove real complexity; simple code is left simple.

## 8. Data validation rules (Implemented)

| Layer | Rule |
|---|---|
| DTO (`class-validator`) | Types, lengths, ranges, enums; unknown fields rejected |
| Service | Ownership, availability, state transitions, payment before confirmation |
| Database | `NOT NULL`, unique, foreign keys, CHECK constraints (amounts, quantity, price, coordinates) |

## 9. Error handling (Implemented)

Every error passes through `AllExceptionsFilter` and becomes `{ success: false, statusCode, message, errorCode, requestId }`. Business rules throw `AppException(errorCode, message, status)`. Prisma `P2002` maps to 409 and `P2025` to 404; any other unexpected error is logged with its stack and returned as a generic `500 INTERNAL_ERROR`.
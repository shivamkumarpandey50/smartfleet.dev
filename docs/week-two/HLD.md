# High-Level Design (HLD)

Status legend used in every document: **Implemented** (built and tested in Weeks 1 and 2) and **Planned** (designed, not built yet).

## 1. Purpose and scope

SmartFleet is a mini real-time delivery and fleet management platform. Week 1 delivered the ordering core; Week 2 added Redis, PostGIS, Kafka, delivery, notification and analytics services. This document describes the whole target system and states clearly which parts exist today.

**Goals:** realistic backend architecture, clear service boundaries, correct handling of money and concurrency, an event-driven design that can grow.
**Non-goals:** real payments, real GPS hardware, real restaurant integrations, a fancy UI.

## 2. System context

```mermaid
flowchart LR
    C["Customer"] --> S["SmartFleet"]
    R["Restaurant admin"] --> S
    D["Delivery partner (planned)"] --> S
    A["Admin"] --> S
    S --> P["Simulated payment gateway"]
```

| Actor | Main actions |
|---|---|
| Customer | Browse, order, pay, track |
| Restaurant admin | Accept/reject, prepare, mark ready |
| Delivery partner | Go online, accept, pick up, deliver (planned) |
| Admin | Monitor users, orders, aggregates |

## 3. System architecture

### 3.1 Week 1 baseline

```mermaid
flowchart TB
    Browser["React SPA (Vite) :5173"] -->|"REST /api"| GW["API Gateway :3000"]
    GW -->|"/api/auth, /api/users, /api/admin/users"| US["user-service :3001"]
    GW -->|"/api/restaurants"| RS["restaurant-service :3002"]
    GW -->|"/api/orders, /api/admin/orders"| OS["order-service :3003"]
    OS -->|"sync REST /internal, 3 s timeout"| RS
    US --> DB1[("smartfleet_user")]
    RS --> DB2[("smartfleet_restaurant")]
    OS --> DB3[("smartfleet_order")]
    subgraph PG["PostgreSQL (one instance, Docker)"]
        DB1
        DB2
        DB3
    end
```

### 3.2 Implemented in Week 2

```mermaid
flowchart LR
    UI["React app :5173"] -->|"REST /api"| GW["API Gateway :3000"]
    GW --> US["user-service :3001"]
    GW --> RS["restaurant-service :3002"]
    GW --> OS["order-service :3003"]
    GW --> DS["delivery-service :3004"]
    GW --> NS["notification-service :3005"]
    GW --> AS["analytics-service :3006"]
    OS -->|"sync REST, 3 s timeout"| RS
    GW -.->|"rate-limit counters"| R[("Redis")]
    RS -.->|"cache"| R
    DS -.->|"location, lock"| R
    OS -->|"outbox relay"| K{{"Kafka"}}
    DS -->|"outbox relay"| K
    K --> DS
    K --> NS
    K --> AS
```

Databases: one per service in a single PostgreSQL instance (restaurant and delivery use PostGIS). Details: [`WEEK-2.md`](WEEK-2.md).

### 3.3 Target architecture (Weeks 3 to 4)

```mermaid
flowchart TB
    Browser["React SPA"] -->|"REST"| GW["API Gateway"]
    Browser -.->|"WebSocket"| DS
    Sim["Driver simulator"] -.->|"WebSocket"| DS
    GW --> US["user-service"]
    GW --> RS["restaurant-service"]
    GW --> OS["order-service"]
    GW --> DS["delivery-service"]
    OS -.->|"events"| K{{"Kafka"}}
    DS -.->|"events"| K
    K -.-> NS["notification-service"]
    K -.-> AS["analytics-service"]
    K -.-> DS
    K -.-> OS
    RS -.-> RD[("Redis")]
    DS -.-> RD
    GW -.-> RD
    US --> P1[("user DB")]
    RS --> P2[("restaurant DB (PostGIS)")]
    OS --> P3[("order DB")]
    DS -.-> P4[("delivery DB (PostGIS)")]
```

Kafka, Redis, delivery, notification and analytics are implemented (see 3.2). Still planned: WebSocket live tracking and the driver simulator, order-service consuming delivery events, Dockerfiles, Kubernetes and AWS.

## 4. Client architecture (Implemented)

Single-page app: React 19, TypeScript, Vite, React Router, TanStack Query, Axios, Tailwind.

| Concern | Approach |
|---|---|
| Routing | Public pages (restaurants, menu), role-protected pages (`/checkout`, `/orders`, `/dashboard`) through a `ProtectedRoute` |
| Server state | TanStack Query; orders and dashboard poll every 5 seconds (WebSocket planned) |
| Auth state | Context; tokens in `sessionStorage` (per tab) |
| Token refresh | Axios response interceptor: on 401 it refreshes once (single-flight, because refresh tokens are single use) and retries |
| Cart | In-memory context; only `{menuItemId, quantity}` is sent, never prices |
| Checkout | One `Idempotency-Key` per checkout attempt; create order, then pay |
| Dev networking | Vite dev server proxies `/api` to the gateway, so no CORS in development |

## 5. Backend architecture (Implemented)

### 5.1 Gateway request pipeline

```mermaid
flowchart LR
    R["Request"] --> A["request ID"] --> L["JSON logger"] --> H["helmet"] --> C["CORS"] --> G["global rate limit"] --> AL["auth rate limit (/api/auth)"] --> J["JWT verify + strip identity headers"] --> P["proxy to service"]
```

- Body parsing is disabled in the gateway so the raw request body is streamed to the service.
- The proxy rebuilds the upstream path from `originalUrl` (`/api/orders` to `/orders`).
- `/internal/*` routes are never mounted, so they are unreachable from outside.
- Upstream failures return `502 BAD_GATEWAY` in the standard error format.

### 5.2 Inside a service

```
Controller (thin, validation via DTO + ValidationPipe, @Auth guard)
   -> Service (business rules, transactions)
      -> Repository / PrismaService (data access)
Cross-cutting (packages/common): exception filter, response envelope, request ID, JSON logger, GatewayAuthGuard
```

Controllers contain no business logic. `user-service` shows the Repository pattern explicitly (`UsersRepository`); the other services use `PrismaService` directly in their services.

### 5.3 Shared package

`packages/common` is compiled to `dist/` and consumed as `@smartfleet/common` (`workspace:*`). It contains: `AppException`, `AllExceptionsFilter`, `ResponseInterceptor`, `requestIdMiddleware`, `createHttpLogger`, `GatewayAuthGuard` / `@Auth()` / `@CurrentUser()`, `toCursorPage`, and the `Role` enum.

## 6. Service boundaries and communication

| Service | Owns | Must not |
|---|---|---|
| api-gateway | Edge concerns | Hold data or business logic |
| user-service | Users, roles, refresh tokens | Know about orders or restaurants |
| restaurant-service | Restaurants, menus, prices | Know about orders |
| order-service | Orders, payments, status history, state machine | Read the restaurant database directly |
| delivery-service (planned) | Drivers, deliveries, locations | Change order state directly (it emits events) |
| notification / analytics (planned) | Their own read models | Call other services synchronously |

Communication rule:

| Situation | Style | Example |
|---|---|---|
| Caller needs the answer now | Synchronous REST with a timeout | order-service asks restaurant-service for prices (3 s timeout, 503 on failure) |
| Other parties must react later | Asynchronous Kafka (planned) | `order.confirmed` triggers delivery creation |

## 7. Database architecture (Implemented)

- One PostgreSQL 16 instance (PostGIS image), **three databases**: `smartfleet_user`, `smartfleet_restaurant`, `smartfleet_order`.
- Each service has its own Prisma schema and migrations, and generates its client into its own `generated/prisma` folder.
- No cross-database foreign keys. Cross-service references are plain IDs (for example `orders.restaurantId`, `restaurants.ownerId`).
- Integrity beyond Prisma is enforced with CHECK constraints added through hand-written migrations.
- Details: [`DATABASE-DESIGN.md`](DATABASE-DESIGN.md).

Planned: `smartfleet_delivery` (PostGIS driver positions), `smartfleet_notification`, `smartfleet_analytics`, an outbox table in services that publish events.

## 8. Kafka architecture (Implemented, Week 2)

Single-node KRaft broker, 3 partitions per topic, replication factor 1, one dead-letter topic per topic, automatic topic creation disabled. Events carry an envelope: `eventId` (idempotency), `type`, `version` (schema evolution), `occurredAt`, `correlationId` (the order id), `payload`.

| Topic | Produced by | Consumed by | Key |
|---|---|---|---|
| `order.created` | order | notification, analytics | orderId |
| `payment.completed` | order | notification, analytics | orderId |
| `order.confirmed` | order | delivery, notification, analytics | orderId |
| `order.ready` | order | notification | orderId |
| `order.cancelled` | order | delivery, notification, analytics | orderId |
| `delivery.created` | delivery | analytics (notification: no message) | orderId |
| `delivery.accepted` | delivery | notification, analytics | orderId |
| `<topic>.dlq` | any consumer | manual inspection | original key |

Planned for Week 3: `delivery.picked_up`, `delivery.delivered`, `driver.location.updated`, and order-service consuming the delivery events.

Design points (implemented): transactional outbox in order-service and delivery-service; consumer group per service; at-least-once delivery; idempotent consumers (`processed_events` claim in the same transaction as the effect, or a natural unique key); 4 attempts with backoff then the DLQ; the producer is lazy so services run while Kafka is down. Full detail: [`WEEK-2.md`](WEEK-2.md) section 6.

## 9. Redis architecture (Implemented, Week 2)

| Purpose | Key | Notes |
|---|---|---|
| Cache | `restaurant:{id}`, `menu:{restaurantId}` | Cache-aside, TTL 300 s with jitter, delete on write, fail-open |
| Driver location | `driver:location:{partnerId}` | TTL 60 s; offline drivers disappear. `driver:location:persist:{partnerId}` (30 s) throttles the PostgreSQL snapshot |
| Rate limiting | `rl:global:{ip}`, `rl:auth:{ip}` | Shared counters across gateway replicas (`rate-limit-redis`), fail-open |
| Delivery lock | `lock:delivery:{deliveryId}` | `SET NX PX 10000` with a random token, release by Lua compare-and-delete; the database conditional update is the real guard |

Redis runs with `maxmemory 128mb`, `volatile-lru` and persistence disabled: it holds only disposable state. The idempotency fast path in Redis that was once planned was not built; PostgreSQL unique constraints are the only idempotency mechanism.

## 10. Deployment architecture

**Implemented:** developer machine. Postgres in Docker Compose; services and the SPA run with `pnpm` on the host.

**Planned:**

```mermaid
flowchart TB
    Dev["Developer"] -->|"git push"| GH["GitHub"]
    GH --> CI["GitHub Actions CI: lint, test, build"]
    CI --> REG["Container registry"]
    REG --> CD["GitHub Actions CD (main)"]
    CD --> ING
    subgraph CLUSTER["Kubernetes cluster"]
        ING["Ingress"] --> GWP["gateway pods"]
        GWP --> SVC["service pods"]
        SVC --> RD[("Redis")]
        SVC --> KF{{"Kafka"}}
    end
    SVC --> RDS[("RDS PostgreSQL")]
```

Kubernetes objects: Namespace, Deployments (2 replicas for gateway, order, delivery), Services, ConfigMaps, Secrets, Ingress, liveness and readiness probes (the existing `/health`), HorizontalPodAutoscaler, NetworkPolicies.

## 11. AWS architecture (Planned)

| Component | AWS service |
|---|---|
| Compute | EKS (or a single EC2 with k3s / Compose if time runs short) |
| Database | RDS PostgreSQL (PostGIS enabled) |
| Objects/assets | S3 |
| Logs/metrics | CloudWatch |
| Access | IAM roles, no static keys in images |
| Network | VPC with public subnets (load balancer) and private subnets (services, RDS); security groups allow DB access only from services |

## 12. Networking

- Only the gateway (and the SPA host) are public. Services and databases are internal.
- Today, on a developer machine, all ports are open on localhost; this is acceptable for development only.
- Planned: Ingress to gateway only, Kubernetes NetworkPolicies denying all other ingress to services, TLS at the ingress.

## 13. Security

See the README security section for the implemented list. Design principles:

1. Authenticate once at the edge; authorize at every service.
2. Never trust the client for prices, roles or identity.
3. Secrets come from environment variables or a secret store; never from Git.
4. Defence in depth: application validation plus database constraints.
5. Known gaps are tracked, not hidden (header trust, HS256, token storage, per-process rate limits).

## 14. Observability

| Capability | Status |
|---|---|
| Structured JSON log line per request (service, requestId, method, url, status, durationMs) | Implemented |
| Request ID created at the gateway and propagated to services and to service-to-service calls | Implemented |
| Error logging with stack traces for unexpected errors only | Implemented |
| `GET /health` per service (database check, 503 when down) | Implemented |
| Kafka, Redis health in `/health` | Planned |
| CloudWatch log shipping, metrics, dashboards | Planned |

## 15. Scaling

| Component | Today | Plan |
|---|---|---|
| Gateway | Stateless (rate-limit counters are in Redis) | Multiple replicas, HPA; configure `trust proxy` behind the Ingress |
| order / restaurant / user services | Stateless | Replicas behind Kubernetes Services |
| PostgreSQL | Single instance | Indexes first; connection pooling; read replicas only if measurements justify |
| Kafka consumers | n/a | Scale up to the number of partitions per consumer group |
| Location traffic | n/a | Redis for hot data; PostgreSQL only gets sampled snapshots |

No load tests have been run, so no capacity numbers are claimed.

## 16. Failure handling

| Failure | Behaviour today | Planned improvement |
|---|---|---|
| restaurant-service down during order creation | order-service returns `503 RESTAURANT_SERVICE_UNAVAILABLE` after a 3 s timeout; nothing is written | Circuit breaker |
| A service down behind the gateway | Gateway returns `502 BAD_GATEWAY` in the standard format | Retries for idempotent GETs |
| Database down | `/health` returns 503; requests fail with 500 | Kubernetes readiness removes the pod from traffic |
| Duplicate order submit | `Idempotency-Key` returns the original order | n/a |
| Concurrent status changes | Loser gets `409 CONCURRENT_MODIFICATION` | n/a |
| Kafka unavailable (planned) | n/a | Outbox keeps events in the DB until Kafka is back |
| Poison message (planned) | n/a | Retry with backoff, then dead-letter topic |

## 17. Implementation status matrix

| Area | Status |
|---|---|
| Gateway, auth, RBAC, restaurants, orders, payments (simulated), state machine | Implemented (Week 1) |
| React app: browse, cart, checkout, order tracking by polling, restaurant dashboard | Implemented (Week 1) |
| Redis: rate limiting, cache, driver location, delivery lock | Implemented (Week 2) |
| PostGIS: nearby restaurants and nearby drivers | Implemented (Week 2) |
| Kafka: topics, outbox, retry, DLQ, idempotent consumers | Implemented (Week 2) |
| delivery-service: online/offline, location, accept (lock), deliveries from events | Implemented (Week 2) |
| notification-service and analytics-service | Implemented (Week 2) |
| UI add-ons: notifications, admin dashboard, driver page, near-me search | Implemented (Week 2 UI); see WEEK-2.md section 15 checklist |
| Delivery pickup and completion, WebSocket live tracking, simulator, assignment strategies | Planned (Week 3) |
| Dockerfiles for services, Kubernetes, AWS, CI/CD | Planned (Weeks 3 to 4) |
# System Design

Every section separates **what exists today (Implemented)** from **what is designed but not built (Planned)**. Capacity or latency numbers are not claimed anywhere, because nothing has been benchmarked.

## 1. Requirements recap

**Functional:** register/login, browse restaurants, order, pay (simulated), restaurant handling, delivery assignment and tracking (planned), admin views.

**Non-functional design targets (not measured claims):**

| Area | Target |
|---|---|
| Consistency | Strong for orders and payments; eventual for notifications and analytics |
| Availability | Stateless services, 2+ replicas, health probes (planned in Kubernetes) |
| Reliability | Timeouts everywhere, idempotency, retries with DLQ for events (planned) |
| Security | JWT, rotation, RBAC, validation, rate limiting |
| Observability | Structured logs, request/correlation ID, `/health` |
| Scalability | Horizontal scaling of stateless services; Kafka partitions for consumers |

## 2. Scalability

| Component | Today | How to scale |
|---|---|---|
| API gateway | Stateless except the in-memory rate limiter | Add replicas; the limiter counters are already in Redis, so limits are global (done in Week 2) |
| order-service | Stateless; all state in PostgreSQL | Add replicas; contention is limited to row-level updates on one order, and the guarded update keeps that safe |
| restaurant-service | Stateless; read-heavy | Cache-aside in Redis (done in Week 2); replicas |
| delivery-service | Stateless (state in PostgreSQL and Redis) | Replicas share work through Redis and Kafka; location traffic stays in Redis |
| Kafka consumers | One group per service | Add consumers up to the number of partitions in each group |
| PostgreSQL | One instance | Correct indexes first, connection pooling, then read replicas only if measurements show reads are the bottleneck |

Approach to "1 million concurrent users" as a design discussion (not a claim): put static assets behind a CDN, keep services stateless and autoscaled, cache hot reads, keep high-frequency writes (location) out of PostgreSQL, partition event streams by order, move heavy side effects to asynchronous consumers, and scale the database vertically and with replicas before sharding.

## 3. Availability

Implemented: health endpoint per service; the gateway returns `502` in the standard format when a service is down; database failure makes `/health` return 503.
Planned: Kubernetes liveness/readiness probes remove unhealthy pods from traffic; at least two replicas for gateway, order and delivery; PodDisruptionBudget; RDS Multi-AZ if the AWS budget allows.

## 4. Reliability

| Mechanism | Status |
|---|---|
| Gateway upstream timeout 10 s | Implemented |
| order-service to restaurant-service timeout 3 s, mapped to 503 | Implemented |
| Idempotent order creation | Implemented |
| Optimistic concurrency on status changes | Implemented |
| Database CHECK and unique constraints as a last line of defence | Implemented |
| Retries with exponential backoff for Kafka consumers | Implemented (Week 2) |
| Dead-letter topics | Implemented (Week 2) |
| Idempotent consumers | Implemented (Week 2) |
| Transactional outbox | Implemented (Week 2) |
| Circuit breaker for sync calls | Planned |

## 5. Consistency

**Inside a service:** ACID transactions in PostgreSQL. Order creation is one atomic nested write; `pay` and `changeStatus` run in interactive transactions.

**Across services:** there are no distributed transactions. Order creation reads prices from restaurant-service at that moment and stores a **snapshot** in `order_items`, so later menu changes cannot alter the order. Since Week 2, state that spans services (order confirmed to delivery created, notifications, counters) is **eventually consistent** through Kafka.

**Order state:** order-service is the single writer. Transitions go through the state machine and a guarded update, so the state is strongly consistent and never skips or reverses.

## 6. Concurrency

| Scenario | Protection | Status |
|---|---|---|
| Two status changes on the same order at once | `updateMany WHERE id AND status = old`; the loser matches 0 rows and gets `409 CONCURRENT_MODIFICATION` (works under READ COMMITTED because the second update re-evaluates the WHERE after the first commits) | Implemented |
| Double payment | Status and payment checks inside a transaction plus unique `payments.orderId`; unique violation returns `409 ALREADY_PAID` | Implemented |
| Same order submitted twice (double click, retry) | `Idempotency-Key` plus unique `(customerId, idempotencyKey)` | Implemented |
| Two refreshes with the same refresh token | Atomic `updateMany WHERE revokedAt IS NULL`; loser is treated as reuse | Implemented |
| Two drivers accept the same delivery | Redis lock `SET lock:delivery:{id} <random token> NX PX 10000`, released with a Lua compare-and-delete; the database update `WHERE status = 'PENDING'` is the source of truth, so a lock that expires early cannot cause a double assignment. Tested with 3 simultaneous drivers over 3 rounds: exactly one winner each time | Implemented (Week 2) |

Why the Redis lock is not enough alone: a lock can expire while its holder is paused (GC, network), so correctness must also be enforced by the database condition.

## 7. Caching (Implemented, Week 2)

- **Pattern:** cache-aside. Read from Redis, on a miss read PostgreSQL and store with a TTL.
- **Keys:** `restaurant:{id}`, `menu:{restaurantId}`.
- **Invalidation:** delete the key in the same service method that writes (menu item or restaurant update). The TTL (300 s with +-10% jitter) is only a safety net.
- **Staleness trade-off:** a customer may briefly see an item as available after it was disabled. The order path avoids this problem because `POST /internal/menu-items/lookup` reads PostgreSQL directly and does **not** use the cache.
- **Failure mode:** if Redis is down, reads fall back to PostgreSQL (slower but correct).

## 8. Database

| Topic | Design |
|---|---|
| Indexing | Chosen from real queries (see `DATABASE-DESIGN.md`): by customer and recency, by restaurant owner and status, by status and recency, idempotency, one payment per order |
| Transactions | Nested create for order creation; interactive transactions for pay and status change |
| Connection pooling | Prisma's built-in pool per service today; PgBouncer or RDS Proxy if many replicas appear |
| Read/write patterns | Restaurants and menus are read-heavy (cache candidates); orders are write-heavy around state changes; history is append-only |
| Pagination | Cursor (keyset-like) for feeds, offset for small admin tables |
| Money | Integer paise; CHECK constraints keep totals consistent |
| Geospatial | `geography(Point, 4326)` with GiST indexes on restaurants and delivery partners; `ST_DWithin` for the radius search; Redis for the live driver position, PostgreSQL only for a snapshot every 30 s |

**Cursor vs offset:** offset pagination skips rows and gets slower and less stable as the table grows or changes (rows can repeat or vanish between pages). Cursor pagination seeks from the last seen row using an index, so it stays stable and fast; its limitation is that you cannot jump to page N. Admin tables are small and need page jumping, so they use offset.

## 9. Kafka

**Implemented in Week 2** (details and test evidence in [`WEEK-2.md`](WEEK-2.md)).

| Topic | Decision |
|---|---|
| Why Kafka, not only REST | Producers should not know their consumers; one event can feed delivery, notification and analytics independently; slow or failed consumers do not block order creation; events can be replayed |
| When to stay synchronous | When the caller needs the answer now (login, price lookup during order creation) |
| Partitioning | Key every order-related event by `orderId`, so all events of one order land in one partition and keep their order |
| Consumer groups | One group per service; instances in a group share partitions; different groups each receive every event |
| Delivery semantics | At-least-once. Duplicates are expected and handled |
| Idempotency | Each event has an `eventId`; consumers record processed IDs with a unique constraint in the same transaction as their effect; no Redis fast path is used |
| Ordering | Guaranteed only within a partition; do not rely on ordering across keys |
| Retries and DLQ | Retry with backoff; after the limit publish to `<topic>.dlq` with the error and keep going |
| Atomic write + publish | Transactional outbox: write the event row in the same DB transaction as the business change; a relay publishes it |
| Schema evolution | Every event has a `version`; consumers ignore unknown fields |
| If Kafka is unavailable | Outbox rows wait in the database; the order flow is not blocked |

## 10. Measuring performance

No benchmarks exist yet. When added, each result must include: test methodology and tool, hardware and environment (machine, Docker limits, versions), total number of requests, concurrency, latency (p50, p95, p99), throughput, error rate, and the exact scenario. Only measured values go into the README or resume bullets.

## 11. Failure scenarios (summary)

| What fails | What the user sees | Why it is safe |
|---|---|---|
| restaurant-service unreachable on order create | `503 RESTAURANT_SERVICE_UNAVAILABLE` | Nothing is written before prices are validated |
| Order created but payment call fails | Order stays `CREATED`; retrying checkout reuses the same idempotency key and pays the same order | No duplicate order |
| Browser retries or double-clicks | Same order returned | Idempotency key |
| Two admins change one order | One succeeds, one gets 409 | Guarded update |
| Postgres down | `/health` 503, requests fail | No partial writes; transactions roll back |

## 12. Interview talking points

1. Why database per service, and what do you lose? (ownership vs joins and distributed consistency)
2. Why does the gateway verify JWTs but services still check roles? (defence in depth; trust boundary)
3. How does `updateMany WHERE status = old` prevent a lost update?
4. Why snapshot prices, and why store money as integers?
5. How does an idempotency key differ from the unique `payments.orderId` constraint? (request-level vs business-level)
6. How would you prevent two drivers accepting the same delivery? (Redis lock plus DB condition)
7. What happens if Kafka is down? (outbox)
8. Why cursor pagination for orders?
# Week 2: Redis, PostGIS, Kafka (Days 8 to 14)

Status: implemented and verified by the manual test runs in section 11 (2026-10-03). Section 15 lists the UI add-ons that were added afterwards and how to verify them.

Related documents: [`LOCAL-SETUP.md`](LOCAL-SETUP.md) (how to run everything), [`API-DESIGN.md`](API-DESIGN.md), [`DATABASE-DESIGN.md`](DATABASE-DESIGN.md), [`HLD.md`](HLD.md), [`SYSTEM-DESIGN.md`](SYSTEM-DESIGN.md), [`LLD.md`](LLD.md).

No throughput, latency percentile, memory or availability numbers are claimed anywhere in this document unless they appear in section 11 with the exact way they were observed.

---

## 1. What Week 2 added

| Area | What was built |
|---|---|
| Redis | Shared rate-limit counters in the gateway; cache-aside for restaurant and menu reads; live driver location with TTL; distributed lock for accepting a delivery |
| PostGIS | `geography(Point, 4326)` columns with GiST indexes on restaurants and delivery partners; "restaurants near me" and "drivers near a point" queries |
| delivery-service (new) | Driver online/offline, location pings, accept delivery (Redis lock plus database guard), delivery created from Kafka events |
| Kafka | Single-node KRaft broker; 7 topics plus 7 dead-letter topics; shared library `@smartfleet/kafka` (envelope, publisher, consumer with retry and DLQ, outbox relay) |
| Transactional outbox | `outbox_events` table in order-service and delivery-service; relay publishes to Kafka |
| notification-service (new) | Consumes all events, writes `notifications`, exposes `GET /notifications` |
| analytics-service (new) | Consumes all events, keeps `daily_metrics`, exposes `GET /admin/analytics` |
| Tooling | `scripts/dev.ps1` (start/stop all services in low-memory mode), `infrastructure/kafka/create-topics.ps1` |

### Services and ports

| Service | Port | Database | Redis | Kafka |
|---|---|---|---|---|
| api-gateway | 3000 | none | rate-limit counters | none |
| user-service | 3001 | `smartfleet_user` | none | none |
| restaurant-service | 3002 | `smartfleet_restaurant` | cache | none |
| order-service | 3003 | `smartfleet_order` | none | producer (outbox) |
| delivery-service | 3004 | `smartfleet_delivery` | location, lock | producer (outbox) and consumer |
| notification-service | 3005 | `smartfleet_notification` | none | consumer |
| analytics-service | 3006 | `smartfleet_analytics` | none | consumer |
| frontend (Vite) | 5173 | none | none | none |

Containers: `smartfleet-postgres` (`postgis/postgis:16-3.4`, host port 5433), `smartfleet-redis` (`redis:7-alpine`, 6379), `smartfleet-kafka` (`apache/kafka:3.9.0`, `127.0.0.1:9092`).

---

## 2. Architecture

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

### From "restaurant accepts" to "delivery exists"

```mermaid
sequenceDiagram
    autonumber
    participant Owner as Restaurant owner
    participant GW as API Gateway
    participant OS as order-service
    participant K as Kafka
    participant DS as delivery-service
    participant N as notification-service
    participant A as analytics-service
    Owner->>GW: PATCH /orders/:id/status CONFIRMED
    GW->>OS: forward with x-user-id and x-user-role
    OS->>OS: one DB transaction: status, history row, outbox row (order.confirmed)
    OS-->>Owner: 200 CONFIRMED
    loop every 500 ms
        OS->>K: relay publishes unpublished outbox rows (key = orderId)
        OS->>OS: mark row published
    end
    K->>DS: order.confirmed
    DS->>DS: one DB transaction: claim eventId, create delivery, outbox row (delivery.created)
    K->>N: order.confirmed
    N->>N: insert notification (unique eventId + userId)
    K->>A: order.confirmed
    A->>A: one DB transaction: claim eventId, increment counter
```

The HTTP response in step 3 does not wait for Kafka. If Kafka is down, step 3 still succeeds and the outbox row waits.

---

## 3. Redis

### 3.1 Container configuration

`redis:7-alpine` with `--maxmemory 128mb --maxmemory-policy volatile-lru --save "" --appendonly no`.

- `volatile-lru`: when memory is full, only keys that have a TTL are evicted. Every key this project writes has a TTL.
- Persistence is off. Redis holds only disposable state (cache, counters, locks, live location). Nothing in Redis is a source of truth.

### 3.2 Key catalog

| Key | Written by | TTL | Purpose | If Redis is unavailable |
|---|---|---|---|---|
| `restaurant:{id}`, `menu:{restaurantId}` | restaurant-service | 300 s with +-10% jitter | Cache-aside for reads | Reads go to PostgreSQL (fail-open) |
| `rl:global:{ip}`, `rl:auth:{ip}` | api-gateway (`rate-limit-redis`) | 60 s window | Rate-limit counters shared by all gateway replicas | Limiter lets requests through (`passOnStoreError`) |
| `driver:location:{partnerId}` | delivery-service | 60 s | Live position as JSON `{lat,lng,ts}` | Ping still succeeds and writes the Postgres snapshot directly |
| `driver:location:persist:{partnerId}` | delivery-service | 30 s | `SET NX` flag: write the Postgres snapshot at most once per 30 s per driver | Snapshot is written on every ping |
| `lock:delivery:{deliveryId}` | delivery-service | 10 s | Mutual exclusion while accepting a delivery | Lock is skipped; the database guard still gives one winner |

### 3.3 Caching (restaurant-service)

- Pattern: cache-aside. Read the key; on a miss run the loader (PostgreSQL), then `SET key value EX ttl`.
- Invalidation: write to PostgreSQL first, then `DEL` the key in the same service method (restaurant update, menu item create, update, delete).
- The TTL has +-10% random jitter so keys written together do not all expire at the same moment.
- Not found is not cached (no negative caching), because the loader throws before anything is stored.
- `POST /internal/menu-items/lookup` (used by order-service to read prices and availability) is deliberately **not cached**. Prices must come from the source of truth when an order is created.
- Remaining staleness window: a reader that loaded the old row from PostgreSQL just before a write can store the old value after the writer deleted the key. This is bounded by the TTL (about 330 s at most) and accepted for browse-only data.
- Every Redis call has a 1 s command timeout and at most one retry, so a slow Redis cannot make API calls hang.

### 3.4 Rate limiting (api-gateway)

- Global limiter: 120 requests per minute per IP on `/api`. Auth limiter: 10 requests per minute per IP on `/api/auth`.
- Counters live in Redis, so two gateway instances share one count.
- Locally the key contains `::1` (IPv6 loopback), for example `rl:auth:::1`. Behind a load balancer or Ingress the gateway must be configured with `trust proxy`, otherwise every client appears as the proxy's IP (to do in Week 4).
- Fail-open on Redis errors: availability is preferred over strict limiting.

### 3.5 Driver location

Drivers send a position every few seconds. Writing every ping to PostgreSQL would turn a read-mostly database into a write hot spot for data that is useless seconds later. So:

- Every ping writes `driver:location:{partnerId}` (60 s TTL). A driver who stops pinging disappears automatically.
- A throttle key allows a PostgreSQL write of the `location` snapshot at most once per 30 s per driver. Driver assignment queries use this snapshot.
- Going online always writes the snapshot immediately.

### 3.6 Distributed lock for "accept delivery"

Problem: drivers A and B tap Accept on the same delivery within milliseconds. Both read `status = PENDING`; without protection both would write themselves as the driver (lost update).

Two layers:

1. **Redis lock.** `SET lock:delivery:{id} <random token> NX PX 10000`. `NX` makes creation atomic, so only one request gets it. Others get `409 DELIVERY_BEING_ACCEPTED` immediately. The token identifies the owner. Release uses a Lua script, `if GET(key) == token then DEL(key)`, so a request whose lock already expired cannot delete another request's lock. The TTL frees the lock if the process dies.
2. **Database guard (the real correctness).** Inside a transaction: `UPDATE deliveries SET status='ACCEPTED', partnerId=... WHERE id=? AND status='PENDING'`. If it updates 0 rows the caller gets `409 ALREADY_ASSIGNED`. A second guarded update marks the partner `BUSY` only if it was `AVAILABLE`; if that fails, the whole transaction rolls back.

Why both: a Redis lock can expire while its holder is paused (garbage collection, network stall), or Redis can be down. The conditional update still guarantees a single winner. The lock exists to reduce contention and to fail fast.

---

## 4. PostGIS

- Image `postgis/postgis:16-3.4`. The Prisma migration runs `CREATE EXTENSION IF NOT EXISTS "postgis"`.
- `restaurants.location` and `delivery_partners.location` are `geography(Point, 4326)` with GiST indexes. `latitude` and `longitude` stay as plain floats on restaurants (the source values); `location` is derived.
- Prisma cannot read or write PostGIS types (`Unsupported(...)`), so these columns are written and queried with `$queryRaw` and `$executeRaw` (tagged templates, so values are parameterised and safe from SQL injection).
- `restaurants.location` is kept in sync by an `UPDATE ... SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography` after create and after a latitude or longitude change. The migration backfilled existing rows and the seed script repairs missing values.

Why `geography` and not `geometry`: distances are in metres on the earth's surface with no projection work. The order of arguments is `ST_MakePoint(longitude, latitude)` (x, y).

Why `ST_DWithin`: it can use the GiST index. `ST_Distance(a, b) < r` computes a distance for every row and cannot use the index. The queries filter with `ST_DWithin` and compute `ST_Distance` only for the surviving rows, to sort.

Restaurants near a point (simplified):

```sql
SELECT r.*, ST_Distance(r."location", p) AS "distanceMeters"
FROM "restaurants" r
WHERE r."location" IS NOT NULL AND ST_DWithin(r."location", p, :radiusMeters)
ORDER BY "distanceMeters" ASC
LIMIT :limit;   -- p = ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography
```

Available drivers near a point uses the same shape on `delivery_partners` with `status = 'AVAILABLE'`.

Limits: distance is a straight line, not a road route. Nearby search is ordered by distance, so it has no cursor (limit only). On a table with a few rows the planner prefers a sequential scan; the index matters as tables grow. This was not benchmarked.

---

## 5. delivery-service

- Partner lifecycle: `OFFLINE` -> `AVAILABLE` -> `BUSY` (on accept) -> `AVAILABLE` (when the delivery ends, Week 3).
- `PATCH /deliveries/partners/me/status` creates the partner row on first use, requires `lat` and `lng` to go `AVAILABLE`, and refuses to go offline while `BUSY`.
- `POST /deliveries/partners/me/location` only accepts pings from non-offline partners.
- Deliveries are created by the Kafka consumer (`order.confirmed`). `POST /deliveries` (ADMIN) remains as a development shortcut.
- `order.cancelled` for an order that had a delivery cancels it and frees the partner.
- Not built yet (Week 3): pickup, complete, live tracking, assignment strategies.

---

## 6. Kafka

### 6.1 Why Kafka here (and where REST stays)

- Order creation calls restaurant-service with **REST** because the customer is waiting for the answer (price and availability).
- "A driver is needed", "tell the customer", "update the counters" are consequences, not part of the answer. They use **events**. order-service does not know who listens; one event feeds delivery, notification and analytics independently; a slow or failed consumer cannot block ordering.

### 6.2 Topics

All topics have 3 partitions and replication factor 1. Each has a dead-letter topic `<topic>.dlq` (1 partition). Automatic topic creation is disabled, so a typo fails loudly; `infrastructure/kafka/create-topics.ps1` creates them.

| Topic | Produced by | Key | Consumed by |
|---|---|---|---|
| `order.created` | order-service | orderId | notification, analytics |
| `payment.completed` | order-service | orderId | notification, analytics |
| `order.confirmed` | order-service | orderId | delivery, notification, analytics |
| `order.ready` | order-service | orderId | notification (analytics subscribes and ignores it) |
| `order.cancelled` | order-service | orderId | delivery, notification, analytics |
| `delivery.created` | delivery-service | orderId | notification (no message yet), analytics |
| `delivery.accepted` | delivery-service | orderId | notification, analytics |

Planned for Week 3: `delivery.picked_up`, `delivery.delivered`, `driver.location.updated`.

### 6.3 Event envelope and versioning

```json
{
  "eventId": "uuid, unique per event (idempotency key)",
  "type": "order.confirmed",
  "version": 1,
  "occurredAt": "ISO timestamp",
  "correlationId": "orderId (traces one order across all services)",
  "payload": { }
}
```

- `version` is the payload schema version. A breaking change adds a new payload type and bumps the version; consumers support the current and the previous version during a rollout. Every consumer here rejects unknown versions with a non-retryable error.
- Payloads are defined in `packages/kafka/src/events.ts` (`OrderConfirmedV1`, ...). `order.confirmed` carries the pickup and drop coordinates (event-carried state), so delivery-service never calls order-service back.

### 6.4 Transactional outbox

Problem: "save the order" and "publish to Kafka" are two systems; no transaction spans both. Publishing first risks an event for an order that failed to commit; committing first risks a crash before publishing and a lost event.

Solution: in the same database transaction as the business change, insert a row into `outbox_events` (`id` = eventId, `topic`, `key`, `payload` = full envelope, `createdAt`, `publishedAt`). A relay inside the service publishes unpublished rows.

Relay behaviour (`OutboxRelay` in `@smartfleet/kafka`):

- Polls every 500 ms, batch of 50, oldest first, publishes one row at a time, then sets `publishedAt`.
- On failure it backs off (doubling, maximum 30 s) and logs one line per attempt instead of spamming.
- The producer is lazy: the service starts and serves HTTP even when Kafka is down.
- Guarantees: **at-least-once**. If the process crashes after publishing but before `publishedAt` is saved, the row is sent again. Hence every consumer is idempotent.
- Ordering: one relay instance, an idempotent producer with `maxInFlightRequests = 1`, and key = orderId keep the events of one order in order inside their partition.
- Limits: running several relay instances needs `FOR UPDATE SKIP LOCKED` (not done); published rows are never deleted yet (cleanup job planned).

### 6.5 Consumers: retry, DLQ, idempotency

`EventConsumer` (`@smartfleet/kafka`):

1. Parse the envelope. Not valid JSON or missing fields: publish the raw bytes to `<topic>.dlq` immediately (`x-attempts: 0`).
2. Run the handler. On error, retry up to 4 attempts with backoff 500 ms, 1 s, 2 s (cap 5 s).
3. After the last attempt, or at once for `NonRetryableError`, publish to `<topic>.dlq` with headers `x-original-topic`, `x-original-partition`, `x-original-offset`, `x-consumer-group`, `x-attempts`, `x-error`.
4. Only then does the offset commit and the consumer move on. If publishing to the DLQ itself fails, the error propagates and the message is redelivered (not lost).

Trade-offs: retrying inside the consumer blocks that partition while it retries (head-of-line blocking), fine at this volume. Total retry time must stay well below the 30 s session timeout or the group rebalances. The consumer start-up loop retries with backoff, so services can start before Kafka and before topics exist.

The DLQ is per source topic and shared by every consumer group of that topic. Each group dead-letters independently, which is why one garbage message appeared three times (once per group) in the tests. The `x-consumer-group` header says who failed.

Idempotency per consumer:

| Consumer | How duplicates are neutralised |
|---|---|
| delivery-service | `processed_events (consumer, eventId)` unique. The claim (`INSERT ... ON CONFLICT DO NOTHING`) and the effect (create delivery plus outbox row) are in one transaction. Second net: `deliveries.orderId` is unique |
| analytics-service | Same claim-plus-effect transaction around the counter increment (counters are not naturally idempotent) |
| notification-service | `UNIQUE (eventId, userId)` plus `createMany(skipDuplicates)`; the row itself is the effect |

If the effect throws, the whole transaction (including the claim) rolls back, so a retry processes the event again.

### 6.6 Ordering across topics

Kafka orders messages only inside one partition. `order.confirmed` and `order.cancelled` are different topics, so a cancel can overtake the confirm. delivery-service handles it like this:

- If `previousStatus` of the cancelled order was `CREATED` there is no delivery and nothing to do.
- Otherwise a missing delivery is treated as "not created yet": the handler throws, the consumer retries with backoff, and the delivery normally appears within the retry window. If it never does, the event goes to the DLQ where it is visible.

### 6.7 Consumer groups and scaling

Each service uses its own group (`delivery-service`, `notification-service`, `analytics-service`), so each receives every event. Instances of the **same** service share one group; each partition is read by one instance. With 3 partitions at most 3 instances per group do useful work.

### 6.8 Broker configuration (and a trap)

Single node, KRaft mode (no ZooKeeper), `KAFKA_HEAP_OPTS=-Xms512m -Xmx512m`, `mem_limit: 1g`, `restart: unless-stopped`.

| Setting | Value | Why |
|---|---|---|
| `KAFKA_LISTENERS` | `PLAINTEXT://0.0.0.0:9092,CONTROLLER://localhost:9093` | The client listener must bind to all interfaces |
| `KAFKA_ADVERTISED_LISTENERS` | `PLAINTEXT://127.0.0.1:9092` | The address clients are told to reconnect to |
| ports | `127.0.0.1:9092:9092` | Publish to the host loopback only |
| `KAFKA_AUTO_CREATE_TOPICS_ENABLE` | `false` | Typos fail loudly |
| replication and min ISR | 1 | Single broker |

The trap that cost time during development: with `KAFKA_LISTENERS=PLAINTEXT://localhost:9092` (or `127.0.0.1`) the broker listens only on the container's loopback. The container health check and `docker exec` tools work (they run inside), but Docker's published port reaches the container's network interface where nothing listens, so every client from Windows saw `[BrokerPool] Closed connection`. The fix is to bind `0.0.0.0`.

Development limitation: Kafka data lives in the container filesystem. Stopping or restarting keeps it; **recreating** the container (`--force-recreate`, `docker compose down`) deletes messages and consumer offsets. Outbox rows in PostgreSQL are not affected, but already-published events are gone from Kafka.

---

## 7. notification-service

- Consumer group `notification-service`, all 7 topics. `buildNotifications(event)` is a pure function mapping an event to one or more `{userId, title, body}` drafts (customer and/or restaurant owner).
- Table `notifications`: `eventId`, `userId`, `type`, `title`, `body`, `createdAt`; unique `(eventId, userId)`; index `(userId, createdAt DESC)`.
- `GET /notifications` returns the caller's latest 50. There is no read/unread state; the UI keeps a per-tab "last seen" timestamp.
- Messages are logged to the database only (no real SMS or email).

## 8. analytics-service

- Consumer group `analytics-service`, all 7 topics (`order.ready` is ignored).
- Table `daily_metrics` keyed by UTC date with counters: orders created, confirmed, cancelled; payments completed; revenue in paise; deliveries created, accepted.
- `GET /admin/analytics?days=7` returns the last N days and totals.
- Events used in testing (hand-produced test events) are counted like real ones.
- `revenuePaise` is a 32-bit integer (about Rs 21 million); use `BigInt` for real volumes.

---

## 9. Data model changes

| Database | Migration | Change |
|---|---|---|
| restaurant | `add_postgis_location` | `CREATE EXTENSION postgis`; `restaurants.location geography(Point,4326)`; GiST index; backfill |
| order | `add_outbox_and_restaurant_coords` | `orders.restaurantLat/Lng` (nullable snapshot); `outbox_events` |
| delivery | `init` (with CHECKs) | `delivery_partners` (+GiST), `deliveries` |
| delivery | `add_events_and_customer` | `deliveries.customerId`; `processed_events`; `outbox_events` |
| notification | `init` | `notifications` |
| analytics | `init` | `daily_metrics`, `processed_events` |

Details are in [`DATABASE-DESIGN.md`](DATABASE-DESIGN.md).

## 10. Configuration added

| Variable | Used by | Example |
|---|---|---|
| `REDIS_URL` | gateway, restaurant, delivery | `redis://localhost:6379` |
| `KAFKA_BROKERS` | order, delivery, notification, analytics | `127.0.0.1:9092` |
| `DELIVERY_DATABASE_URL`, `NOTIFICATION_DATABASE_URL`, `ANALYTICS_DATABASE_URL` | the matching service | `postgresql://smartfleet:...@localhost:5433/smartfleet_delivery` |
| `DELIVERY_SERVICE_PORT/URL`, `NOTIFICATION_SERVICE_PORT/URL`, `ANALYTICS_SERVICE_PORT/URL` | gateway and services | ports 3004, 3005, 3006 |

---

## 11. Test evidence

All tests are manual PowerShell runs. Local machine, Windows 11, 8 GB RAM, everything on one laptop. These are observations that confirm behaviour, not benchmarks.

| Test | What was done | Observed |
|---|---|---|
| A. Cache | Menu read twice after deleting the key; owner changed a price | First call 98 ms, second 28 ms (one run, single observation, not a benchmark). Key `menu:<id>` existed with TTL 281 s. After the price update the key did not exist and the next read returned the new price |
| B. Rate limit | 12 wrong logins in one minute | Requests 1 to 10 returned 401, requests 11 and 12 returned 429. Keys `rl:auth:::1` and `rl:global:::1` existed in Redis |
| C. Nearby restaurants | Point (28.4595, 77.0266) | Radius 3 km: Spice Route 0 m, Pizza Corner 1916 m. Radius 10 km added Dosa Junction at 7779 m |
| D. Nearby drivers and location | Three drivers online (about 70 m, about 700 m, about 28 km away) | 5 km search returned 68 m and 695 m, not the far driver. 0.2 km returned only the nearest. Redis held the live location with TTL 59. Five consecutive pings all reported `persisted=false` |
| E. Lock | 3 drivers accept one delivery at the same moment, 3 rounds | Every round: exactly one 200 ACCEPTED, the other two 409 `DELIVERY_BEING_ACCEPTED`. Final database state: 1 BUSY, 2 AVAILABLE, delivery ACCEPTED with a partner |
| F. Full Kafka flow | Order, pay, confirm, driver accept | Delivery appeared (PENDING, correct customerId) without any manual call. All outbox rows published. Notifications: Order placed, Payment received, Order accepted, Driver assigned (customer); New order, Order paid (owner). Analytics: 2 created, 2 confirmed, 2 payments, revenue 169400 paise, 1 delivery created, 1 accepted. Consumer group lag 0 on the partition with messages |
| G. Duplicates | Same `order.confirmed` event produced 3 times | Deliveries and processed events unchanged (1 and 1). Later DLQ headers show partition 2 offset 3, so offsets 0 to 2 were the three copies, consumed without effect |
| H. Retry and DLQ | Garbage bytes, an envelope without coordinates, a cancel for an unknown order | `order.confirmed.dlq`: 4 messages (garbage once per consumer group = 3, plus the missing-coordinates one from delivery-service with `x-attempts:1`). `order.cancelled.dlq`: 1 message with `x-attempts:4` |
| I. Kafka outage | Kafka container stopped, order created, Kafka started | Order creation returned success. 1 unpublished outbox row. After the start the count reached 0 within about 10 s and the notification appeared |

Observed earlier (Docker, before Kafka and services were running): `vmmemWSL` 398 MB, PostgreSQL container 105 MiB, Redis container 7.8 MiB. Kafka and Node service memory were **not** measured; record them with `docker stats --no-stream` and Task Manager before quoting any number.

Not measured: requests per second, latency percentiles, behaviour under load, availability, failover.

---

## 12. Design decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Outbox instead of publishing in the request | Atomic with the business change; survives Kafka outages | Extra table and relay; small publish delay; duplicates possible |
| `correlationId = orderId` | One id traces an order across five services | Not a per-request id (request ids stay in `x-request-id`) |
| Event-carried state in `order.confirmed` | Consumers need no callback | Larger events; snapshot must be kept consistent |
| Cache-aside with delete on write | Simple, safe | Short staleness window; order path bypasses the cache |
| Fail-open on Redis | Availability over strictness | Rate limits not enforced during a Redis outage |
| Lock plus conditional UPDATE | Fast failure plus guaranteed correctness | Two mechanisms to explain and test |
| In-process retry then DLQ | Simple, no retry topics | Head-of-line blocking; manual DLQ handling |
| `kafkajs` client | Pure JavaScript, no native build on Windows | Lightly maintained; consider `@confluentinc/kafka-javascript` for production |
| Single broker, 3 partitions | Fits an 8 GB laptop and demonstrates keys and groups | No broker redundancy |
| Per-topic DLQ shared by all groups | Easy to find failures of one topic | Same bad message appears once per group |

## 13. Known limitations and next steps

- Kafka has no persistent volume in development (recreating the container loses events).
- Services trust the identity headers set by the gateway; ports are open on the developer machine (network policy in Week 4).
- DLQ replay is manual (inspect, fix, re-produce). No alerting.
- Outbox cleanup job and multi-instance relay (`SKIP LOCKED`) not built.
- `payment.completed` is not used as a "confirm gate"; the payment row is checked synchronously.
- Order cancel does not simulate a refund.
- Delivery lifecycle after accept (pickup, complete), live tracking, assignment strategies: Week 3.
- Docker images, Kubernetes, AWS, CI/CD, load tests: Weeks 3 and 4.

## 14. Interview questions and short answers

1. **Why an outbox?** There is no transaction across PostgreSQL and Kafka. Writing the event row in the same transaction removes the window where one succeeds and the other fails. The relay gives at-least-once delivery, so consumers must be idempotent.
2. **Why is the processed-event claim in the same transaction as the effect?** If the claim were committed first and the effect failed, the retry would be skipped as a duplicate and the effect would be lost. Together they either both happen or neither does.
3. **How is the same message prevented from creating two deliveries?** `processed_events` (claim) and `deliveries.orderId` unique (second net).
4. **What does Kafka guarantee about order?** Only inside one partition. Events of one order share a key, so they share a partition. Across topics there is no order, which is why the cancel handler retries until the delivery exists.
5. **What happens if Kafka is down?** HTTP requests still succeed; events wait in `outbox_events` and the relay backs off (maximum 30 s) and resumes. Consumers keep trying to reconnect.
6. **Redis lock expires mid-request, what then?** The conditional `WHERE status = 'PENDING'` update still lets only one driver win. The lock is an optimisation, the database is the arbiter.
7. **Why `ST_DWithin` and not `ST_Distance < r`?** `ST_DWithin` uses the GiST index; the other forces a distance computation per row.
8. **How would you scale delivery-service?** Add instances in the same consumer group (up to the partition count), keep location traffic in Redis, and make the outbox relay safe for several instances with `SKIP LOCKED`.

## 15. UI add-ons (Week 2 UI)

Added after the tests above so that everything can be seen in the browser. New read endpoints:

| Endpoint | Role | Used by |
|---|---|---|
| `GET /deliveries/partners/me` | DELIVERY_PARTNER | Driver page (status) |
| `GET /deliveries/available` | DELIVERY_PARTNER | Driver page (pending deliveries) |
| `GET /deliveries/mine` | DELIVERY_PARTNER | Driver page (my deliveries) |
| `GET /admin/orders/events` | ADMIN | Admin: outbox events and unpublished count |
| `GET /admin/analytics/kafka` | ADMIN | Admin: messages per topic and per DLQ |
| `GET /admin/system/health` | ADMIN | Admin: health of the 7 services |

New pages: Notifications (all roles), Admin (overview, orders, drivers and nearby search, events and Kafka, system), Driver (online, location ping, accept), and a "near me" mode on the restaurant list.

Verification checklist (run through `LOCAL-SETUP.md`, section 11):

- [ ] Restaurant list "Near me" shows distances and respects the radius.
- [ ] Notifications badge increases when an order moves, and clears after opening the page.
- [ ] Two driver tabs click Accept together: one succeeds, the other shows `DELIVERY_BEING_ACCEPTED` or `ALREADY_ASSIGNED`.
- [ ] Admin Overview counters change after an order.
- [ ] Admin Events shows the outbox rows as published; with Kafka stopped, unpublished rises above 0 and returns to 0 after the start.
- [ ] Admin Events shows DLQ counts above 0 after the Test H messages.
- [ ] Admin System shows all 7 services up.
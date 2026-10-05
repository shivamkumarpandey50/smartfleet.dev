# SmartFleet

**Real-time delivery and fleet management platform**: a production-style portfolio project, built in 30 days to practise backend engineering, distributed systems and system design.

> **Status (2026-10-01): Week 1 of 4 is complete.** The core ordering platform (gateway, auth, restaurants, orders, React app) is implemented and tested end to end.
> Redis, PostGIS, Kafka, the delivery service, live tracking, Kubernetes, AWS and CI/CD are **planned** and are clearly marked "Planned" everywhere in these docs.
> This repository does not claim any performance or availability number that has not been measured.

---

## Table of contents

1. [Overview](#overview)
2. [Project status](#project-status)
3. [Features](#features)
4. [Architecture](#architecture)
5. [Tech stack](#tech-stack)
6. [System architecture diagram](#system-architecture-diagram)
7. [Microservices](#microservices)
8. [Database schema](#database-schema)
9. [Kafka architecture (planned)](#kafka-architecture-planned)
10. [Redis architecture (planned)](#redis-architecture-planned)
11. [PostGIS (planned)](#postgis-planned)
12. [WebSocket (planned)](#websocket-planned)
13. [Docker](#docker)
14. [Kubernetes (planned)](#kubernetes-planned)
15. [AWS (planned)](#aws-planned)
16. [CI/CD (planned)](#cicd-planned)
17. [Security](#security)
18. [Testing](#testing)
19. [Local setup](#local-setup)
20. [Environment variables](#environment-variables)
21. [API documentation](#api-documentation)
22. [Screenshots](#screenshots)
23. [Performance](#performance)
24. [Future improvements](#future-improvements)
25. [System design decisions](#system-design-decisions)
26. [Lessons learned](#lessons-learned)
27. [Documentation index](#documentation-index)
28. [Repository structure](#repository-structure)

---

## Overview

SmartFleet simulates the logistics side of food-delivery products (Zomato, Swiggy, Uber Eats). Four kinds of users interact with it:

| Role | What they do |
|---|---|
| `CUSTOMER` | Registers, browses restaurants and menus, places and pays for an order, tracks it |
| `RESTAURANT_ADMIN` | Receives orders, accepts or rejects them, marks them preparing and ready |
| `DELIVERY_PARTNER` | Goes online, accepts a delivery, picks up, delivers (**planned, Week 3**) |
| `ADMIN` | Sees users, orders and aggregate counts across the platform |

The backend and infrastructure are the focus; the UI is intentionally small and functional.

## Project status

| Week | Scope | Status |
|---|---|---|
| 1 | Monorepo, Postgres, API gateway, auth + RBAC, restaurant service, order service (state machine, transactions, indexes), React order flow | **Done** |
| 2 | Redis (cache, rate-limit store, locks), PostGIS (nearby drivers), Kafka (events, retry, DLQ, idempotent consumers) | Planned |
| 3 | Delivery service, driver assignment (Strategy pattern), WebSocket live tracking, location simulator, Docker for every service, Kubernetes basics | Planned |
| 4 | Kubernetes deployments, AWS, GitHub Actions CI/CD, tests, security hardening, final docs and demo | Planned |

## Features

**Implemented (Week 1)**

- Register, login, logout; passwords hashed with **argon2id**
- **JWT access tokens** (15 min) and **single-use rotating refresh tokens** with reuse detection
- **RBAC** with four roles, enforced by NestJS guards; ownership checks in services
- **API gateway**: routing, JWT verification, rate limiting, security headers, CORS, request ID, structured JSON logs
- Restaurants and menus: filtering, **cursor pagination**, owner-managed menu items
- Orders: server-side price calculation, **price snapshots**, **idempotent creation** (`Idempotency-Key`), simulated payment, strict **order state machine**, append-only status history, **optimistic concurrency** on status changes
- Admin: paginated order list with per-status aggregates, paginated user list
- React app: browse, cart, checkout, order tracking (polling), restaurant dashboard
- `GET /health` on every service (database check returns 503 when the DB is down)

**Planned**

- Redis caching, distributed lock for "two drivers accept the same delivery"
- PostGIS nearby-driver search, delivery assignment strategies
- Kafka event-driven flow (`order.confirmed` to delivery, notifications, analytics)
- WebSocket live location, driver location simulator
- Containers for every service, Kubernetes manifests, AWS deployment, CI/CD

## Architecture

SmartFleet is a monorepo of small NestJS services behind one API gateway. Each service owns its own database (database-per-service) and talks to other services over REST today; Kafka is added in Week 2 for the asynchronous parts.

Rule used throughout the design:

- **Synchronous (REST):** the user is waiting for the answer (login, browse, create an order).
- **Asynchronous (Kafka, planned):** something else must happen as a consequence (assign a driver, notify, count metrics).

Full detail: [`docs/HLD.md`](docs/HLD.md), [`docs/LLD.md`](docs/LLD.md), [`docs/SYSTEM-DESIGN.md`](docs/SYSTEM-DESIGN.md).

## Tech stack

| Layer | Technology | Status |
|---|---|---|
| Frontend | React 19, TypeScript, Vite, React Router, TanStack Query, Axios, Tailwind CSS | Implemented |
| Backend | Node.js 20+, NestJS 11, TypeScript (strict) | Implemented |
| Database | PostgreSQL 16 (PostGIS image), Prisma ORM 6 | Implemented (PostGIS features planned) |
| Auth | argon2id, JWT (HS256), opaque refresh tokens | Implemented |
| Gateway | `http-proxy-middleware`, `express-rate-limit`, `helmet` | Implemented |
| Monorepo | pnpm workspaces | Implemented |
| Cache / locks / rate-limit store | Redis | Planned (Week 2) |
| Events | Apache Kafka (KRaft) | Planned (Week 2) |
| Geospatial | PostGIS | Planned (Week 2) |
| Real time | WebSocket | Planned (Week 3) |
| Containers | Docker, Docker Compose | Postgres only today; all services planned |
| Orchestration | Kubernetes | Planned |
| Cloud | AWS (EC2 or EKS, RDS, S3, CloudWatch) | Planned |
| CI/CD | GitHub Actions | Planned |

## System architecture diagram

Implemented in Week 1:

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
```

Target architecture (Weeks 2 to 4) is in [`docs/HLD.md`](docs/HLD.md#3-system-architecture).

## Microservices

| Service | Port | Responsibility | Owns (database) | Status |
|---|---|---|---|---|
| `api-gateway` | 3000 | Edge: routing, JWT verification, rate limiting, headers, request ID | none | Implemented |
| `user-service` | 3001 | Accounts, roles, JWT and refresh tokens | `smartfleet_user` | Implemented |
| `restaurant-service` | 3002 | Restaurants, menus, menu items, internal price lookup | `smartfleet_restaurant` | Implemented |
| `order-service` | 3003 | Orders, payments, state machine, status history | `smartfleet_order` | Implemented |
| `delivery-service` | n/a | Drivers, assignment, accept/pickup/complete, live location | `smartfleet_delivery` | Planned (Week 3) |
| `notification-service` | n/a | Kafka consumer: notifications | `smartfleet_notification` | Planned |
| `analytics-service` | n/a | Kafka consumer: counters and aggregates | `smartfleet_analytics` | Planned |

Shared code lives in `packages/common` (error envelope, response wrapper, request ID, structured logger, auth guard, pagination helper).

## Database schema

Three PostgreSQL databases on one instance (one per service). There are **no cross-database foreign keys**; services reference each other by ID only.

| Database | Tables |
|---|---|
| `smartfleet_user` | `users`, `refresh_tokens` |
| `smartfleet_restaurant` | `restaurants`, `menus`, `menu_items` |
| `smartfleet_order` | `orders`, `order_items`, `payments`, `order_status_history` |

Money is stored as integer paise. Order items snapshot name and price. CHECK constraints guard amounts and quantities. Details, ER diagrams and the index rationale: [`docs/DATABASE-DESIGN.md`](docs/DATABASE-DESIGN.md).

## Kafka architecture (planned)

Topics keyed by `orderId` (per-order ordering), envelope `{ eventId, type, version, occurredAt, correlationId, payload }`, consumer groups per service, retry with backoff, dead-letter topics, idempotent consumers, and a transactional outbox so a DB write and its event never diverge.

| Topic | Producer | Consumers |
|---|---|---|
| `order.created`, `order.confirmed`, `order.cancelled`, `order.ready` | order-service | delivery, notification, analytics |
| `payment.completed` | order-service | order, analytics |
| `delivery.created`, `delivery.accepted`, `delivery.picked_up`, `delivery.delivered` | delivery-service | order, notification, analytics |
| `driver.location.updated` | delivery-service | analytics (sampled) |
| `*.dlq` | any consumer | manual inspection |

See [`docs/HLD.md`](docs/HLD.md#8-kafka-architecture-planned) and [`docs/SYSTEM-DESIGN.md`](docs/SYSTEM-DESIGN.md#9-kafka).

## Redis architecture (planned)

| Use | Key pattern |
|---|---|
| Cache restaurants and menus (cache-aside, invalidate on write) | `restaurant:{id}`, `menu:{restaurantId}` |
| Live driver location with TTL | `driver:location:{driverId}` |
| Shared rate-limit counters | managed by the rate-limit store |
| Distributed lock for delivery acceptance | `lock:delivery:{deliveryId}` (`SET NX PX`) |
| Consumer idempotency fast path | `processed:{consumer}:{eventId}` |

## PostGIS (planned)

Restaurant and driver coordinates become `geography(Point, 4326)` with GiST indexes. Queries use `ST_DWithin` and `ST_Distance` through Prisma `$queryRaw` (Prisma has no native PostGIS types). Today, coordinates are plain `latitude` / `longitude` columns, and the Postgres container already uses the PostGIS image.

## WebSocket (planned)

Driver (simulator) sends location over WebSocket, delivery-service writes it to Redis (not to PostgreSQL on every ping), and customers subscribe to updates for their delivery. Until then, the customer UI refreshes by polling every 5 seconds.

## Docker

Implemented: `docker-compose.yml` runs PostgreSQL (`postgis/postgis:16-3.4`) with three databases created by `infrastructure/docker/postgres/init.sql`. Application services run on the host with `pnpm`.
Planned (Week 3): Dockerfiles for every service and the frontend, and Redis/Kafka in Compose.

## Kubernetes (planned)

Namespace, Deployments (2 replicas for gateway, order and delivery), Services, ConfigMaps, Secrets, Ingress, liveness/readiness probes (the existing `/health` endpoints), HPA, and NetworkPolicies so services are only reachable through the gateway.

## AWS (planned)

EC2 or EKS, RDS PostgreSQL, S3, CloudWatch, IAM, security groups, VPC basics. A simplified deployment is acceptable if EKS takes too long.

## CI/CD (planned)

`.github/workflows/ci.yml` on pull requests (install, lint, unit tests, integration tests, build) and `cd.yml` on `main` (build and push images, deploy).

## Security

Implemented:

- argon2id password hashing; no plaintext passwords anywhere
- Short-lived JWT; refresh tokens are random, **stored only as SHA-256 hashes**, single use, rotated, with **reuse detection** (reuse revokes every session of that user)
- RBAC guards plus ownership checks; unknown order IDs return 404 rather than 403
- DTO validation with `whitelist` and `forbidNonWhitelisted`
- Rate limiting: 120 requests/min per IP on `/api`, 10 requests/min per IP on `/api/auth`
- `helmet` security headers, explicit CORS origin
- Gateway strips client-supplied identity headers before setting its own
- Prisma parameterised queries (SQL injection); `/internal` routes are not routed by the gateway
- Secrets only in `.env` (git-ignored); `.env.example` has placeholders
- Uniform error format that never leaks stack traces

Known gaps (tracked): services trust gateway-set identity headers, so service ports must not be public (Kubernetes NetworkPolicy, Week 4); JWT uses a shared HS256 secret (consider RS256); the SPA keeps tokens in `sessionStorage` (httpOnly cookie planned); rate-limit counters are per process (Redis, Week 2).

## Testing

| Level | Status |
|---|---|
| Unit: order state machine (5 tests) | Implemented, run with `pnpm --filter order-service test` |
| End-to-end API smoke test (PowerShell script in [`docs/LOCAL-SETUP.md`](docs/LOCAL-SETUP.md#9-api-smoke-test)) | Implemented (manual script) |
| Unit tests for services and strategies, integration tests (DB, Redis, Kafka), API tests | Planned (Week 4) |

Coverage is not a goal; the aim is to cover business rules (state transitions, payment, idempotency, concurrency).

## Local setup

Short version (Windows PowerShell; bash users: see [`docs/LOCAL-SETUP.md`](docs/LOCAL-SETUP.md)). Needs Node 20+, pnpm, Docker Desktop, Git.

```powershell
pnpm install
Copy-Item .env.example .env        # then edit every change_me value
pnpm infra:up                      # PostgreSQL in Docker; wait until healthy
pnpm build:common
pnpm --filter user-service prisma:migrate --name init
pnpm --filter restaurant-service prisma:migrate --name init
pnpm --filter order-service prisma:migrate --name init
pnpm --filter user-service seed
pnpm --filter restaurant-service seed
# start each in its own terminal:
pnpm dev:user ; pnpm dev:restaurant ; pnpm dev:order ; pnpm dev:gateway ; pnpm dev:web
```

The CHECK-constraint migrations, demo logins, smoke test and troubleshooting are in [`docs/LOCAL-SETUP.md`](docs/LOCAL-SETUP.md).

## Environment variables

Defined in the root `.env` (copy from `.env.example`). Never commit `.env`.

| Variable | Purpose |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD` | Postgres container credentials |
| `USER_DATABASE_URL`, `RESTAURANT_DATABASE_URL`, `ORDER_DATABASE_URL` | Prisma connection strings, one per service |
| `JWT_ACCESS_SECRET` | HS256 signing/verification secret (long and random) |
| `JWT_ACCESS_TTL_SECONDS` | Access-token lifetime (default 900) |
| `REFRESH_TTL_DAYS` | Refresh-token lifetime (default 7) |
| `GATEWAY_PORT`, `USER_SERVICE_PORT`, `RESTAURANT_SERVICE_PORT`, `ORDER_SERVICE_PORT` | Listen ports (3000 to 3003) |
| `USER_SERVICE_URL`, `RESTAURANT_SERVICE_URL`, `ORDER_SERVICE_URL` | Upstream URLs used by the gateway and order-service |
| `CORS_ORIGIN` | Allowed browser origin (default `http://localhost:5173`) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SEED_PASSWORD` | Used only by seed scripts |

## API documentation

Base URL `http://localhost:3000/api`. Full reference with request/response examples, error codes and the RBAC matrix: [`docs/API-DESIGN.md`](docs/API-DESIGN.md).

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` |
| Users | `GET /users/me`, `GET /admin/users` |
| Restaurants | `GET /restaurants`, `/restaurants/:id`, `/restaurants/:id/menu`; owner: `POST/PATCH /restaurants`, menu-item CRUD |
| Orders | `POST /orders`, `GET /orders/my-orders`, `/orders/restaurant`, `/orders/:id`, `PATCH /orders/:id/status`, `POST /orders/:id/cancel`, `/orders/:id/pay` |
| Admin | `GET /admin/orders`, `GET /admin/users` |

## Screenshots

Add the images under `docs/screenshots/` (names below).

| Screen | File |
|---|---|
| Restaurants list | `docs/screenshots/restaurants.png` |
| Order detail with timeline (customer) | `docs/screenshots/order-detail.png` |
| Incoming orders (restaurant dashboard) | `docs/screenshots/dashboard.png` |

![Restaurants](docs/screenshots/restaurants.png)
![Order detail](docs/screenshots/order-detail.png)
![Restaurant dashboard](docs/screenshots/dashboard.png)

## Performance

**No benchmarks have been run yet**, so this project publishes no throughput, latency or availability figures. When load tests are added they will be reported with methodology, hardware/environment, number of requests, concurrency, latency percentiles and throughput (see [`docs/SYSTEM-DESIGN.md`](docs/SYSTEM-DESIGN.md#10-measuring-performance)).

## Future improvements

- Redis cache-aside for restaurants/menus; Redis-backed rate limiting
- Delivery service with Redis lock, PostGIS search, assignment strategies (nearest, highest rated, least busy)
- Kafka with transactional outbox, retries, DLQ, idempotent consumers
- WebSocket live tracking; admin dashboard UI
- Refunds on cancellation; real payment gateway integration
- RS256 JWT, httpOnly refresh cookie, NetworkPolicies
- Trigram index for restaurant search (only after measuring)
- Load tests with published methodology

## System design decisions

| Decision | Why | Trade-off |
|---|---|---|
| Database per service (one Postgres instance, three databases) | Clear ownership, no hidden coupling through shared tables | No cross-service joins or foreign keys; data comes by API or events |
| Gateway verifies JWT, services trust identity headers | Auth in one place; services stay simple | Services must not be publicly reachable |
| Opaque refresh tokens stored hashed, rotated on use | Revocable; a DB leak does not leak usable tokens | One DB lookup per refresh |
| Money as integer paise | No floating-point rounding errors | Convert at the edges |
| Price snapshot in `order_items` | Menu edits never change old orders | Duplicated data (intentional) |
| Price computed server-side from restaurant-service | Clients cannot tamper with prices | Order creation depends on restaurant-service being up (503 otherwise) |
| `Idempotency-Key` on order creation | Retries and double clicks create one order | Extra unique index |
| Transition table for order states | Invalid moves are impossible by construction; easy to unit test | Table must be kept in sync with business rules |
| Optimistic concurrency (`updateMany ... WHERE status = old`) | Safe concurrent updates without long locks | Loser gets 409 and must retry |
| Cursor pagination for orders/restaurants, offset for admin tables | Stable and index-friendly for feeds; simple page jumping for admin | Cursor cannot jump to page N |
| Role as an enum column | Four fixed roles; no join needed | Adding a role needs a migration |
| Cart kept in the React app (Week 1) | Saves a day; server re-prices anyway | Cart is lost on reload; server cart can be added later |
| Prisma 6 pinned, client generated per service | Stable, avoids one service overwriting another's client | Upgrade to Prisma 7 later |

## Lessons learned

- **Proxy path handling:** Express strips the mount path (`/api/auth`) from `req.url`, and `http-proxy-middleware` v3 uses that stripped URL, so a simple `pathRewrite` regex silently did nothing and upstreams got `/login` instead of `/auth/login`. The fix rebuilds the path from `originalUrl`.
- **pnpm 11/12 build approvals:** the old `onlyBuiltDependencies` setting is ignored; `allowBuilds` in `pnpm-workspace.yaml` is required, otherwise Prisma and argon2 never run their install scripts.
- **Shared Prisma client:** with pnpm, services using the same `@prisma/client` version share one generated client unless each schema sets its own `output`.
- **Tab-shared login state:** storing tokens in `localStorage` made multiple roles in different tabs overwrite each other; `sessionStorage` isolates tabs for development.
- **Swallowed errors hide root causes:** a test helper that converted every failure into a "pretty" result hid a proxy bug for a while. Always print the raw error body when debugging.
- **Shared package pitfalls:** a compiled shared package can get its own copy of NestJS under pnpm, so it avoids DI tokens and `instanceof` checks and uses duck typing.

## Documentation index

| Document | Contents |
|---|---|
| [`docs/HLD.md`](docs/HLD.md) | High-level design: context, architecture, deployment, security, scaling, failure handling |
| [`docs/LLD.md`](docs/LLD.md) | Low-level design: sequence, state and class diagrams, patterns |
| [`docs/SYSTEM-DESIGN.md`](docs/SYSTEM-DESIGN.md) | Scalability, availability, reliability, consistency, concurrency, caching, Kafka |
| [`docs/DATABASE-DESIGN.md`](docs/DATABASE-DESIGN.md) | ER diagrams, tables, constraints, indexes, transactions |
| [`docs/API-DESIGN.md`](docs/API-DESIGN.md) | Conventions, endpoints, error codes, RBAC matrix |
| [`docs/LOCAL-SETUP.md`](docs/LOCAL-SETUP.md) | Step-by-step run guide (PowerShell and bash), smoke test, troubleshooting |

## Repository structure

```
smartfleet/
├── apps/
│   └── frontend/                React + Vite + Tailwind SPA
├── services/
│   ├── api-gateway/             routing, auth, rate limit, request ID
│   ├── user-service/            accounts, JWT, refresh tokens (Prisma)
│   ├── restaurant-service/      restaurants, menus, internal lookup (Prisma)
│   ├── order-service/           orders, payments, state machine (Prisma)
│   ├── delivery-service/        (planned)
│   ├── notification-service/    (planned)
│   └── analytics-service/       (planned)
├── packages/
│   ├── common/                  shared Nest utilities
│   ├── kafka/                   (planned)
│   └── shared-types/            (planned)
├── infrastructure/
│   ├── docker/postgres/init.sql creates the three databases
│   ├── kubernetes/              (planned)
│   └── aws/                     (planned)
├── docs/                        design documents
├── .github/workflows/           (planned)
├── docker-compose.yml
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── .env.example
```

## Git workflow

Branches: `main` (protected, CD target), `develop`, `feature/*`, `fix/*`, `chore/*`. Pull requests only. Conventional commits: `feat:`, `fix:`, `chore:`, `docs:`.
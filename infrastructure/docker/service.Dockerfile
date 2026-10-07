# syntax=docker/dockerfile:1.7
# One Dockerfile for the seven backend services (context = repository root):
#   docker build -f infrastructure/docker/service.Dockerfile --build-arg SERVICE=order-service --target runtime .
ARG NODE_IMAGE=node:20-bookworm-slim

# ---------- base: OS packages Prisma needs, and pnpm ----------
FROM ${NODE_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.5.1
WORKDIR /app

# ---------- manifests: only package.json files, so the dependency layer is cached ----------
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/frontend/package.json apps/frontend/
COPY packages/common/package.json packages/common/
COPY packages/kafka/package.json packages/kafka/
COPY services/api-gateway/package.json services/api-gateway/
COPY services/user-service/package.json services/user-service/
COPY services/restaurant-service/package.json services/restaurant-service/
COPY services/order-service/package.json services/order-service/
COPY services/delivery-service/package.json services/delivery-service/
COPY services/notification-service/package.json services/notification-service/
COPY services/analytics-service/package.json services/analytics-service/

# ---------- build: all dependencies, Prisma clients, compile everything ONCE (shared by all 7 images) ----------
FROM manifests AS build
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "./packages/*" --filter "./services/*"
COPY packages packages
COPY services services
COPY infrastructure/docker/migrate-all.sh /app/migrate-all.sh
RUN pnpm --filter @smartfleet/common build && pnpm --filter @smartfleet/kafka build
RUN for s in user-service restaurant-service order-service delivery-service notification-service analytics-service; do \
      pnpm --filter "$s" prisma:generate || exit 1; \
    done
RUN for s in api-gateway user-service restaurant-service order-service delivery-service notification-service analytics-service; do \
      pnpm --filter "$s" build || exit 1; \
    done \
 && mkdir -p services/api-gateway/generated

# ---------- migrate: one-shot job image (Prisma CLI + ts-node for seeding) ----------
FROM build AS migrate
CMD ["sh", "/app/migrate-all.sh"]

# ---------- runtime: production dependencies of ONE service + its compiled output ----------
FROM manifests AS runtime
ARG SERVICE
ENV NODE_ENV=production
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm-store --filter "${SERVICE}..."
COPY --from=build /app/packages/common/dist packages/common/dist
COPY --from=build /app/packages/kafka/dist packages/kafka/dist
COPY --from=build /app/services/${SERVICE}/dist services/${SERVICE}/dist
COPY --from=build /app/services/${SERVICE}/generated services/${SERVICE}/generated
WORKDIR /app/services/${SERVICE}
USER node
CMD ["node", "dist/main.js"]
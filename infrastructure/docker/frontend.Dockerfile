# syntax=docker/dockerfile:1.7
FROM node:20-bookworm-slim AS build
RUN npm install -g pnpm@12.5.1
WORKDIR /app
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
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "frontend..."
COPY apps/frontend apps/frontend
RUN pnpm --filter frontend build

FROM nginx:1.27-alpine
COPY infrastructure/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/frontend/dist /usr/share/nginx/html
EXPOSE 80
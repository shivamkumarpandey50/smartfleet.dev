#!/bin/sh
# Applies the committed Prisma migrations to all six databases, then (SEED=1) seeds demo data.
set -eu
cd /app
for svc in user restaurant order delivery notification analytics; do
  echo "==> migrating ${svc}-service"
  pnpm --filter "${svc}-service" exec prisma migrate deploy
done
if [ "${SEED:-0}" = "1" ]; then
  echo "==> seeding demo users and restaurants"
  pnpm --filter user-service exec ts-node prisma/seed.ts
  pnpm --filter restaurant-service exec ts-node prisma/seed.ts
fi
echo "==> done"
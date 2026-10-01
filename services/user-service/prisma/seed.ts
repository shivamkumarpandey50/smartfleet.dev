import * as argon2 from 'argon2';
import { PrismaClient } from '../generated/prisma';

const prisma = new PrismaClient();

async function main() {
  const adminPassword = process.env.ADMIN_PASSWORD;
  const demoPassword = process.env.SEED_PASSWORD;
  if (!adminPassword || !demoPassword) throw new Error('Set ADMIN_PASSWORD and SEED_PASSWORD in .env');

  const users = [
    { id: 'seed-admin', email: process.env.ADMIN_EMAIL ?? 'admin@smartfleet.dev', fullName: 'Platform Admin', role: 'ADMIN' as const, password: adminPassword },
    // Fixed id: the restaurant seed uses it as ownerId (no cross-database foreign keys).
    { id: 'seed-restaurant-admin', email: 'owner@smartfleet.dev', fullName: 'Demo Restaurant Owner', role: 'RESTAURANT_ADMIN' as const, password: demoPassword },
    { id: 'seed-customer', email: 'customer@smartfleet.dev', fullName: 'Demo Customer', role: 'CUSTOMER' as const, password: demoPassword },
    { id: 'seed-driver', email: 'driver@smartfleet.dev', fullName: 'Demo Driver', role: 'DELIVERY_PARTNER' as const, password: demoPassword },
  ];

  for (const u of users) {
    const passwordHash = await argon2.hash(u.password);
    await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: { id: u.id, email: u.email, fullName: u.fullName, role: u.role, passwordHash },
    });
  }
  console.log(`Seeded ${users.length} users`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
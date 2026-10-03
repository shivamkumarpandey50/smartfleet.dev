import { PrismaClient } from '../generated/prisma';

const prisma = new PrismaClient();
const OWNER_ID = 'seed-restaurant-admin'; // matches the user-service seed

const data = [
  {
    name: 'Spice Route', cuisine: 'north indian', address: 'Sector 29, Gurugram', latitude: 28.4595, longitude: 77.0266,
    description: 'Tandoor and curries',
    items: [
      { name: 'Butter Chicken', pricePaise: 34900, isVeg: false },
      { name: 'Paneer Tikka', pricePaise: 26900, isVeg: true },
      { name: 'Garlic Naan', pricePaise: 5900, isVeg: true },
      { name: 'Dal Makhani', pricePaise: 22900, isVeg: true },
    ],
  },
  {
    name: 'Pizza Corner', cuisine: 'italian', address: 'Sector 14, Gurugram', latitude: 28.4742, longitude: 77.0369,
    description: 'Wood-fired pizzas',
    items: [
      { name: 'Margherita', pricePaise: 29900, isVeg: true },
      { name: 'Pepperoni', pricePaise: 38900, isVeg: false },
      { name: 'Garlic Bread', pricePaise: 14900, isVeg: true },
    ],
  },
  {
    name: 'Dosa Junction', cuisine: 'south indian', address: 'DLF Phase 3, Gurugram', latitude: 28.4949, longitude: 77.0952,
    description: 'Crispy dosas and filter coffee',
    items: [
      { name: 'Masala Dosa', pricePaise: 12900, isVeg: true },
      { name: 'Idli Sambar', pricePaise: 8900, isVeg: true },
      { name: 'Filter Coffee', pricePaise: 6900, isVeg: true },
    ],
  },
];

async function main() {
  if ((await prisma.restaurant.count()) === 0) {
    for (const r of data) {
      const { items, ...restaurant } = r;
      // Nested write: restaurant + menu + items are created atomically.
      await prisma.restaurant.create({
        data: { ...restaurant, ownerId: OWNER_ID, menus: { create: { name: 'Main Menu', items: { create: items } } } },
      });
    }
    console.log(`Seeded ${data.length} restaurants`);
  } else {
    console.log('Restaurants already seeded, skipping');
  }

  // Self-healing: make sure every restaurant has its PostGIS point.
  const synced = await prisma.$executeRaw`
    UPDATE "restaurants"
    SET "location" = ST_SetSRID(ST_MakePoint("longitude", "latitude"), 4326)::geography
    WHERE "location" IS NULL`;
  console.log(`PostGIS location set for ${synced} restaurant(s)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
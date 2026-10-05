import { Injectable } from '@nestjs/common';
import { AppException, toCursorPage } from '@smartfleet/common';
import { Prisma } from '../../generated/prisma';
import { CacheService } from '../cache/cache.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateMenuItemDto, CreateRestaurantDto, ListRestaurantsDto, UpdateMenuItemDto, UpdateRestaurantDto,
} from './restaurants.dto';

const CACHE_TTL_SECONDS = 300;

interface NearbyRestaurant {
  id: string;
  ownerId: string;
  name: string;
  description: string | null;
  cuisine: string;
  address: string;
  latitude: number;
  longitude: number;
  isOpen: boolean;
  createdAt: Date;
  updatedAt: Date;
  distanceMeters: number;
}

@Injectable()
export class RestaurantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async list(q: ListRestaurantsDto) {
    if ((q.lat === undefined) !== (q.lng === undefined)) {
      throw new AppException('INVALID_LOCATION', 'Provide both lat and lng', 400);
    }
    if (q.lat !== undefined && q.lng !== undefined) return this.listNearby(q.lat, q.lng, q);

    const where: Prisma.RestaurantWhereInput = {
      ...(q.cuisine && { cuisine: q.cuisine }),
      ...(q.q && { name: { contains: q.q, mode: 'insensitive' } }),
      ...(q.isOpen !== undefined && { isOpen: q.isOpen }),
    };
    const rows = await this.prisma.restaurant.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    return toCursorPage(rows, q.limit);
  }

  /**
   * Raw SQL because Prisma cannot query PostGIS types.
   * ST_DWithin uses the GiST index; ST_Distance only computes the meters for sorting the survivors.
   * Nearby mode is ordered by distance, so there is no cursor (limit only).
   */
  private async listNearby(lat: number, lng: number, q: ListRestaurantsDto) {
    const radiusMeters = (q.radiusKm ?? 5) * 1000;
    const cuisineFilter = q.cuisine ? Prisma.sql`AND r."cuisine" = ${q.cuisine}` : Prisma.empty;
    const openFilter = q.isOpen === undefined ? Prisma.empty : Prisma.sql`AND r."isOpen" = ${q.isOpen}`;

    const items = await this.prisma.$queryRaw<NearbyRestaurant[]>`
      SELECT r."id", r."ownerId", r."name", r."description", r."cuisine", r."address",
             r."latitude", r."longitude", r."isOpen", r."createdAt", r."updatedAt",
             ST_Distance(r."location", ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography) AS "distanceMeters"
      FROM "restaurants" r
      WHERE r."location" IS NOT NULL
        AND ST_DWithin(r."location", ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography, ${radiusMeters}::float8)
        ${cuisineFilter}
        ${openFilter}
      ORDER BY "distanceMeters" ASC
      LIMIT ${q.limit}::int`;
    return { items, nextCursor: null };
  }

  listMine(ownerId: string) {
    return this.prisma.restaurant.findMany({ where: { ownerId }, orderBy: { createdAt: 'desc' } });
  }

  getOne(id: string) {
    return this.cache.getOrSet(`restaurant:${id}`, CACHE_TTL_SECONDS, () => this.loadRestaurant(id));
  }

  getMenu(restaurantId: string) {
    return this.cache.getOrSet(`menu:${restaurantId}`, CACHE_TTL_SECONDS, async () => {
      await this.loadRestaurant(restaurantId);
      return this.prisma.menu.findMany({
        where: { restaurantId },
        orderBy: { createdAt: 'asc' },
        include: { items: { orderBy: { name: 'asc' } } },
      });
    });
  }

  async create(ownerId: string, dto: CreateRestaurantDto) {
    // Nested create: the restaurant and its default menu are written atomically.
    const restaurant = await this.prisma.restaurant.create({
      data: { ...dto, ownerId, menus: { create: { name: 'Main Menu' } } },
      include: { menus: true },
    });
    await this.syncLocation(restaurant.id);
    return restaurant;
  }

  async update(id: string, ownerId: string, dto: UpdateRestaurantDto) {
    await this.assertOwner(id, ownerId);
    const updated = await this.prisma.restaurant.update({ where: { id }, data: dto });
    if (dto.latitude !== undefined || dto.longitude !== undefined) await this.syncLocation(id);
    // Write to the database first, then delete the cache entry (cache-aside invalidation).
    await this.cache.invalidate(`restaurant:${id}`);
    return updated;
  }

  async addMenuItem(restaurantId: string, ownerId: string, dto: CreateMenuItemDto) {
    await this.assertOwner(restaurantId, ownerId);
    const { menuId, ...item } = dto;
    const menu = menuId
      ? await this.prisma.menu.findFirst({ where: { id: menuId, restaurantId } })
      : await this.prisma.menu.findFirst({ where: { restaurantId }, orderBy: { createdAt: 'asc' } });
    if (!menu) throw new AppException('MENU_NOT_FOUND', 'Menu not found', 404);
    const created = await this.prisma.menuItem.create({ data: { ...item, menuId: menu.id } });
    await this.cache.invalidate(`menu:${restaurantId}`);
    return created;
  }

  async updateMenuItem(restaurantId: string, itemId: string, ownerId: string, dto: UpdateMenuItemDto) {
    await this.assertOwner(restaurantId, ownerId);
    await this.findItemInRestaurant(restaurantId, itemId);
    const updated = await this.prisma.menuItem.update({ where: { id: itemId }, data: dto });
    await this.cache.invalidate(`menu:${restaurantId}`);
    return updated;
  }

  async deleteMenuItem(restaurantId: string, itemId: string, ownerId: string) {
    await this.assertOwner(restaurantId, ownerId);
    await this.findItemInRestaurant(restaurantId, itemId);
    await this.prisma.menuItem.delete({ where: { id: itemId } });
    await this.cache.invalidate(`menu:${restaurantId}`);
    return null;
  }

  /**
   * Internal API for order-service. Deliberately NOT cached: price and availability must come from the
   * source of truth at the moment an order is created.
   */
  async lookupItems(ids: string[]) {
    const items = await this.prisma.menuItem.findMany({
      where: { id: { in: ids } },
      include: { menu: { include: { restaurant: { select: { id: true, name: true, ownerId: true, isOpen: true, latitude: true, longitude: true } } } } },
    });
    return items.map((i) => ({
      id: i.id,
      name: i.name,
      pricePaise: i.pricePaise,
      isAvailable: i.isAvailable,
      restaurantId: i.menu.restaurant.id,
      restaurantName: i.menu.restaurant.name,
      restaurantOwnerId: i.menu.restaurant.ownerId,
      restaurantOpen: i.menu.restaurant.isOpen,
      restaurantLat: i.menu.restaurant.latitude,
      restaurantLng: i.menu.restaurant.longitude,
    }));
  }

  private async loadRestaurant(id: string) {
    const restaurant = await this.prisma.restaurant.findUnique({ where: { id } });
    if (!restaurant) throw new AppException('RESTAURANT_NOT_FOUND', 'Restaurant not found', 404);
    return restaurant;
  }

  /** Keeps the PostGIS column in step with latitude/longitude. */
  private syncLocation(id: string) {
    return this.prisma.$executeRaw`
      UPDATE "restaurants"
      SET "location" = ST_SetSRID(ST_MakePoint("longitude", "latitude"), 4326)::geography
      WHERE "id" = ${id}`;
  }

  private async assertOwner(restaurantId: string, userId: string) {
    const r = await this.prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { ownerId: true } });
    if (!r) throw new AppException('RESTAURANT_NOT_FOUND', 'Restaurant not found', 404);
    if (r.ownerId !== userId) throw new AppException('FORBIDDEN', 'You do not own this restaurant', 403);
  }

  private async findItemInRestaurant(restaurantId: string, itemId: string) {
    const item = await this.prisma.menuItem.findFirst({ where: { id: itemId, menu: { restaurantId } } });
    if (!item) throw new AppException('MENU_ITEM_NOT_FOUND', 'Menu item not found', 404);
    return item;
  }
}
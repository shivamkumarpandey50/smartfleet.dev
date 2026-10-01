import { Injectable } from '@nestjs/common';
import { AppException, toCursorPage } from '@smartfleet/common';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateMenuItemDto, CreateRestaurantDto, ListRestaurantsDto, UpdateMenuItemDto, UpdateRestaurantDto,
} from './restaurants.dto';

@Injectable()
export class RestaurantsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: ListRestaurantsDto) {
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

  listMine(ownerId: string) {
    return this.prisma.restaurant.findMany({ where: { ownerId }, orderBy: { createdAt: 'desc' } });
  }

  async getOne(id: string) {
    const restaurant = await this.prisma.restaurant.findUnique({ where: { id } });
    if (!restaurant) throw new AppException('RESTAURANT_NOT_FOUND', 'Restaurant not found', 404);
    return restaurant;
  }

  async getMenu(restaurantId: string) {
    await this.getOne(restaurantId);
    return this.prisma.menu.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
      include: { items: { orderBy: { name: 'asc' } } },
    });
  }

  create(ownerId: string, dto: CreateRestaurantDto) {
    // Nested create: the restaurant and its default menu are written atomically.
    return this.prisma.restaurant.create({
      data: { ...dto, ownerId, menus: { create: { name: 'Main Menu' } } },
      include: { menus: true },
    });
  }

  async update(id: string, ownerId: string, dto: UpdateRestaurantDto) {
    await this.assertOwner(id, ownerId);
    return this.prisma.restaurant.update({ where: { id }, data: dto });
  }

  async addMenuItem(restaurantId: string, ownerId: string, dto: CreateMenuItemDto) {
    await this.assertOwner(restaurantId, ownerId);
    const { menuId, ...item } = dto;
    const menu = menuId
      ? await this.prisma.menu.findFirst({ where: { id: menuId, restaurantId } })
      : await this.prisma.menu.findFirst({ where: { restaurantId }, orderBy: { createdAt: 'asc' } });
    if (!menu) throw new AppException('MENU_NOT_FOUND', 'Menu not found', 404);
    return this.prisma.menuItem.create({ data: { ...item, menuId: menu.id } });
  }

  async updateMenuItem(restaurantId: string, itemId: string, ownerId: string, dto: UpdateMenuItemDto) {
    await this.assertOwner(restaurantId, ownerId);
    await this.findItemInRestaurant(restaurantId, itemId);
    return this.prisma.menuItem.update({ where: { id: itemId }, data: dto });
  }

  async deleteMenuItem(restaurantId: string, itemId: string, ownerId: string) {
    await this.assertOwner(restaurantId, ownerId);
    await this.findItemInRestaurant(restaurantId, itemId);
    await this.prisma.menuItem.delete({ where: { id: itemId } });
    return null;
  }

  /** Internal API for order-service: price and availability must come from the source of truth, never the client. */
  async lookupItems(ids: string[]) {
    const items = await this.prisma.menuItem.findMany({
      where: { id: { in: ids } },
      include: { menu: { include: { restaurant: { select: { id: true, name: true, ownerId: true, isOpen: true } } } } },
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
    }));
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
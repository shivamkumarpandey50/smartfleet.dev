import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Auth, AuthUser, CurrentUser, Role } from '@smartfleet/common';
import {
  CreateMenuItemDto, CreateRestaurantDto, ListRestaurantsDto, UpdateMenuItemDto, UpdateRestaurantDto,
} from './restaurants.dto';
import { RestaurantsService } from './restaurants.service';

@Controller('restaurants')
export class RestaurantsController {
  constructor(private readonly restaurants: RestaurantsService) {}

  @Get()
  list(@Query() q: ListRestaurantsDto) {
    return this.restaurants.list(q);
  }

  // Must be declared before ':id', otherwise "mine" would be treated as an id.
  @Get('mine') @Auth(Role.RESTAURANT_ADMIN)
  mine(@CurrentUser() user: AuthUser) {
    return this.restaurants.listMine(user.id);
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.restaurants.getOne(id);
  }

  @Get(':id/menu')
  menu(@Param('id') id: string) {
    return this.restaurants.getMenu(id);
  }

  @Post() @Auth(Role.RESTAURANT_ADMIN)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRestaurantDto) {
    return this.restaurants.create(user.id, dto);
  }

  @Patch(':id') @Auth(Role.RESTAURANT_ADMIN)
  update(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: UpdateRestaurantDto) {
    return this.restaurants.update(id, user.id, dto);
  }

  @Post(':id/menu-items') @Auth(Role.RESTAURANT_ADMIN)
  addItem(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: CreateMenuItemDto) {
    return this.restaurants.addMenuItem(id, user.id, dto);
  }

  @Patch(':id/menu-items/:itemId') @Auth(Role.RESTAURANT_ADMIN)
  updateItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateMenuItemDto,
  ) {
    return this.restaurants.updateMenuItem(id, itemId, user.id, dto);
  }

  @Delete(':id/menu-items/:itemId') @Auth(Role.RESTAURANT_ADMIN)
  removeItem(@Param('id') id: string, @Param('itemId') itemId: string, @CurrentUser() user: AuthUser) {
    return this.restaurants.deleteMenuItem(id, itemId, user.id);
  }
}
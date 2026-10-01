import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { AppException, Auth, AuthUser, CurrentUser, Role } from '@smartfleet/common';
import { OrderStatus } from '../../generated/prisma';
import {
  AdminListOrdersQueryDto, CancelDto, CreateOrderDto, ListOrdersQueryDto, PayDto, UpdateStatusDto,
} from './orders.dto';
import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post() @Auth(Role.CUSTOMER)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    if (idempotencyKey && idempotencyKey.length > 100) {
      throw new AppException('INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key too long', 400);
    }
    return this.orders.createOrder(user, dto, idempotencyKey, requestId);
  }

  // Static routes first, ':id' last.
  @Get('my-orders') @Auth(Role.CUSTOMER)
  myOrders(@CurrentUser() user: AuthUser, @Query() q: ListOrdersQueryDto) {
    return this.orders.listMyOrders(user.id, q);
  }

  @Get('restaurant') @Auth(Role.RESTAURANT_ADMIN)
  restaurantOrders(@CurrentUser() user: AuthUser, @Query() q: ListOrdersQueryDto) {
    return this.orders.listRestaurantOrders(user.id, q);
  }

  @Get(':id') @Auth()
  getOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.orders.getOne(id, user);
  }

  // Delivery transitions will be driven by delivery-service events in Week 3. ADMIN can drive any valid move for testing.
  @Patch(':id/status') @Auth(Role.RESTAURANT_ADMIN, Role.ADMIN)
  updateStatus(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: UpdateStatusDto) {
    return this.orders.changeStatus(id, dto.status, user, dto.note);
  }

  @Post(':id/cancel') @HttpCode(200) @Auth(Role.CUSTOMER, Role.RESTAURANT_ADMIN, Role.ADMIN)
  cancel(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: CancelDto) {
    return this.orders.changeStatus(id, OrderStatus.CANCELLED, user, dto.reason);
  }

  @Post(':id/pay') @HttpCode(200) @Auth(Role.CUSTOMER)
  pay(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: PayDto) {
    return this.orders.pay(id, user, dto.method);
  }
}

@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get() @Auth(Role.ADMIN)
  list(@Query() q: AdminListOrdersQueryDto) {
    return this.orders.adminList(q);
  }
}
import { Module } from '@nestjs/common';
import { AdminOrdersController, OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { RestaurantClient } from './restaurant.client';

@Module({
  controllers: [OrdersController, AdminOrdersController],
  providers: [OrdersService, RestaurantClient],
})
export class OrdersModule {}
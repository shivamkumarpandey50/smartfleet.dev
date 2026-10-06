import { Module } from '@nestjs/common';
import { AdminEventsController } from './admin-events.controller';
import { AdminEventsService } from './admin-events.service';
import { AdminOrdersController, OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { RestaurantClient } from './restaurant.client';

@Module({
  controllers: [OrdersController, AdminOrdersController, AdminEventsController],
  providers: [OrdersService, RestaurantClient, AdminEventsService],
})
export class OrdersModule {}
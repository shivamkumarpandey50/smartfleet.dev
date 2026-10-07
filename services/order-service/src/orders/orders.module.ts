import { Module } from '@nestjs/common';
import { AdminEventsController } from './admin-events.controller';
import { AdminEventsService } from './admin-events.service';
import { DeliveryEventsConsumer } from './delivery-events.consumer';
import { DeliverySyncService } from './delivery-sync.service';
import { InternalOrdersController } from './internal-orders.controller';
import { AdminOrdersController, OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { RestaurantClient } from './restaurant.client';

@Module({
  controllers: [OrdersController, AdminOrdersController, AdminEventsController, InternalOrdersController],
  providers: [OrdersService, RestaurantClient, AdminEventsService, DeliverySyncService, DeliveryEventsConsumer],
})
export class OrdersModule {}
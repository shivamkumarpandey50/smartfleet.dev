import { Module } from '@nestjs/common';
import { AdminDriversController, DeliveriesController } from './deliveries.controller';
import { DeliveriesService } from './deliveries.service';
import { OrderEventsConsumer } from './order-events.consumer';
import { PartnersService } from './partners.service';

@Module({
  controllers: [DeliveriesController, AdminDriversController],
  providers: [DeliveriesService, PartnersService, OrderEventsConsumer],
})
export class DeliveriesModule {}
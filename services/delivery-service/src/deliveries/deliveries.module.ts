import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OffersService } from '../assignment/offers.service';
import { ASSIGNMENT_STRATEGY, createStrategy } from '../assignment/strategies';
import { AdminDriversController, DeliveriesController } from './deliveries.controller';
import { DeliveriesReadService } from './deliveries-read.service';
import { DeliveriesService } from './deliveries.service';
import { DriverFlowService } from './driver-flow.service';
import { OrderEventsConsumer } from './order-events.consumer';
import { PartnersService } from './partners.service';

@Module({
  controllers: [DeliveriesController, AdminDriversController],
  providers: [
    DeliveriesService,
    PartnersService,
    DeliveriesReadService,
    DriverFlowService,
    OffersService,
    OrderEventsConsumer,
    {
      provide: ASSIGNMENT_STRATEGY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createStrategy(config.get<string>('ASSIGNMENT_STRATEGY') ?? 'nearest'),
    },
  ],
})
export class DeliveriesModule {}
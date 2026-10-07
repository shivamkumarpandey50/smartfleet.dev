import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OffersService } from '../assignment/offers.service';
import { ASSIGNMENT_STRATEGY, createStrategy } from '../assignment/strategies';
import { TrackingGateway } from '../tracking/tracking.gateway';
import { TrackingHub } from '../tracking/tracking.hub';
import { AdminDriversController, DeliveriesController } from './deliveries.controller';
import { DeliveriesReadService } from './deliveries-read.service';
import { DeliveriesService } from './deliveries.service';
import { DeliveryActionsService } from './delivery-actions.service';
import { DriverFlowService } from './driver-flow.service';
import { OrderClient } from './order.client';
import { OrderEventsConsumer } from './order-events.consumer';
import { PartnersService } from './partners.service';

@Module({
  controllers: [DeliveriesController, AdminDriversController],
  providers: [
    DeliveriesService,
    DeliveryActionsService,
    PartnersService,
    DeliveriesReadService,
    DriverFlowService,
    OffersService,
    OrderClient,
    OrderEventsConsumer,
    TrackingHub,
    TrackingGateway,
    {
      provide: ASSIGNMENT_STRATEGY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createStrategy(config.get<string>('ASSIGNMENT_STRATEGY') ?? 'nearest'),
    },
  ],
})
export class DeliveriesModule {}
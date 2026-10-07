import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Auth, AuthUser, CurrentUser, Role } from '@smartfleet/common';
import {
  CreateDeliveryDto, ListPartnersQueryDto, LocationDto, NearbyQueryDto, SetStatusDto,
} from './deliveries.dto';
import { DeliveriesReadService } from './deliveries-read.service';
import { DeliveriesService } from './deliveries.service';
import { DeliveryActionsService } from './delivery-actions.service';
import { DriverFlowService } from './driver-flow.service';
import { PartnersService } from './partners.service';

@Controller('deliveries')
export class DeliveriesController {
  constructor(
    private readonly deliveries: DeliveriesService,
    private readonly actions: DeliveryActionsService,
    private readonly partners: PartnersService,
    private readonly reads: DeliveriesReadService,
    private readonly flow: DriverFlowService,
  ) {}

  @Get('partners/me') @Auth(Role.DELIVERY_PARTNER)
  me(@CurrentUser() user: AuthUser) {
    return this.reads.partnerMe(user.id);
  }

  @Get('available') @Auth(Role.DELIVERY_PARTNER)
  available(@CurrentUser() user: AuthUser) {
    return this.reads.available(user.id);
  }

  @Get('mine') @Auth(Role.DELIVERY_PARTNER)
  mine(@CurrentUser() user: AuthUser) {
    return this.reads.mine(user.id);
  }

  @Patch('partners/me/status') @Auth(Role.DELIVERY_PARTNER)
  setStatus(@CurrentUser() user: AuthUser, @Body() dto: SetStatusDto) {
    return this.flow.setStatus(user.id, dto);
  }

  @Post('partners/me/location') @HttpCode(200) @Auth(Role.DELIVERY_PARTNER)
  location(@CurrentUser() user: AuthUser, @Body() dto: LocationDto) {
    return this.partners.updateLocation(user.id, dto.lat, dto.lng);
  }

  @Post(':id/accept') @HttpCode(200) @Auth(Role.DELIVERY_PARTNER)
  accept(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.actions.accept(id, user.id);
  }

  @Post(':id/pickup') @HttpCode(200) @Auth(Role.DELIVERY_PARTNER)
  pickup(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.actions.pickup(id, user.id);
  }

  @Post(':id/complete') @HttpCode(200) @Auth(Role.DELIVERY_PARTNER)
  complete(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.actions.complete(id, user.id);
  }

  // Development shortcut. Normal deliveries are created from the order.confirmed event.
  @Post() @Auth(Role.ADMIN)
  create(@Body() dto: CreateDeliveryDto) {
    return this.deliveries.create(dto);
  }
}

@Controller('admin/drivers')
export class AdminDriversController {
  constructor(private readonly partners: PartnersService) {}

  @Get() @Auth(Role.ADMIN)
  list(@Query() q: ListPartnersQueryDto) {
    return this.partners.list(q);
  }

  @Get('nearby') @Auth(Role.ADMIN)
  nearby(@Query() q: NearbyQueryDto) {
    return this.partners.findNearby(q);
  }
}
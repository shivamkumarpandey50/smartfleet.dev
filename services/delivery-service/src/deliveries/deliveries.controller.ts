import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Auth, AuthUser, CurrentUser, Role } from '@smartfleet/common';
import {
  CreateDeliveryDto, ListPartnersQueryDto, LocationDto, NearbyQueryDto, SetStatusDto,
} from './deliveries.dto';
import { DeliveriesService } from './deliveries.service';
import { PartnersService } from './partners.service';

@Controller('deliveries')
export class DeliveriesController {
  constructor(
    private readonly deliveries: DeliveriesService,
    private readonly partners: PartnersService,
  ) {}

  @Patch('partners/me/status') @Auth(Role.DELIVERY_PARTNER)
  setStatus(@CurrentUser() user: AuthUser, @Body() dto: SetStatusDto) {
    return this.partners.setStatus(user.id, dto);
  }

  @Post('partners/me/location') @HttpCode(200) @Auth(Role.DELIVERY_PARTNER)
  location(@CurrentUser() user: AuthUser, @Body() dto: LocationDto) {
    return this.partners.updateLocation(user.id, dto.lat, dto.lng);
  }

  @Post(':id/accept') @HttpCode(200) @Auth(Role.DELIVERY_PARTNER)
  accept(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.deliveries.accept(id, user.id);
  }

  // Dev-only until Kafka creates deliveries from order.confirmed (Part B).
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
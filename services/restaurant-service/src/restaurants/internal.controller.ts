import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { LookupItemsDto } from './restaurants.dto';
import { RestaurantsService } from './restaurants.service';

/** Service-to-service only. The gateway does not route /internal, so the outside world cannot reach it. */
@Controller('internal')
export class InternalController {
  constructor(private readonly restaurants: RestaurantsService) {}

  @Post('menu-items/lookup') @HttpCode(200)
  lookup(@Body() dto: LookupItemsDto) {
    return this.restaurants.lookupItems(dto.ids.slice(0, 50));
  }
}
import { Module } from '@nestjs/common';
import { CacheService } from '../cache/cache.service';
import { InternalController } from './internal.controller';
import { RestaurantsController } from './restaurants.controller';
import { RestaurantsService } from './restaurants.service';

@Module({
  controllers: [RestaurantsController, InternalController],
  providers: [RestaurantsService, CacheService],
})
export class RestaurantsModule {}
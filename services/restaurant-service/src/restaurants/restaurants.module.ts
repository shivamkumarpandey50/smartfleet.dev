import { Module } from '@nestjs/common';
import { InternalController } from './internal.controller';
import { RestaurantsController } from './restaurants.controller';
import { RestaurantsService } from './restaurants.service';

@Module({
  controllers: [RestaurantsController, InternalController],
  providers: [RestaurantsService],
})
export class RestaurantsModule {}
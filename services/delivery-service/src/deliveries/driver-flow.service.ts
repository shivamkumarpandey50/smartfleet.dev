import { Injectable } from '@nestjs/common';
import { OffersService } from '../assignment/offers.service';
import { SetStatusDto } from './deliveries.dto';
import { PartnersService } from './partners.service';

/** Going online = update the partner, then offer nearby pending deliveries to them. */
@Injectable()
export class DriverFlowService {
  constructor(
    private readonly partners: PartnersService,
    private readonly offers: OffersService,
  ) {}

  async setStatus(userId: string, dto: SetStatusDto) {
    const partner = await this.partners.setStatus(userId, dto);
    let newOffers = 0;
    if (dto.status === 'AVAILABLE' && dto.lat !== undefined && dto.lng !== undefined) {
      newOffers = await this.offers.offerPendingTo(partner.id, dto.lat, dto.lng);
    }
    return { ...partner, newOffers };
  }
}
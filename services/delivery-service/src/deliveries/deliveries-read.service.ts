import { Injectable } from '@nestjs/common';
import { DeliveryStatus } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class DeliveriesReadService {
  constructor(private readonly prisma: PrismaService) {}

  partnerMe(userId: string) {
    return this.prisma.deliveryPartner.findUnique({
      where: { userId },
      select: { id: true, userId: true, status: true, rating: true, activeDeliveries: true, locationUpdatedAt: true },
    });
  }

  /** Uses the (status, createdAt) index. */
  available(limit = 20) {
    return this.prisma.delivery.findMany({
      where: { status: DeliveryStatus.PENDING },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
  }

  mine(userId: string, limit = 20) {
    return this.prisma.delivery.findMany({
      where: { partner: { userId } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }
}
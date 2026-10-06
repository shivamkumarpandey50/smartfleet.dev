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

  /** Pending deliveries that were offered to this partner (uses the (status, createdAt) index). */
  available(userId: string, limit = 20) {
    return this.prisma.delivery.findMany({
      where: { status: DeliveryStatus.PENDING, offers: { some: { partner: { userId } } } },
      include: { offers: { where: { partner: { userId } }, select: { rank: true, distanceMeters: true } } },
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
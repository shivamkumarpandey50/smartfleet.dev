import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Draft } from './messages';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** createMany + skipDuplicates = INSERT ... ON CONFLICT DO NOTHING, so replayed events change nothing. */
  async record(eventId: string, type: string, drafts: Draft[]): Promise<void> {
    if (drafts.length === 0) return;
    await this.prisma.notification.createMany({
      data: drafts.map((d) => ({ eventId, type, ...d })),
      skipDuplicates: true,
    });
  }

  listFor(userId: string, limit = 50) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }
}
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminEventsService {
  constructor(private readonly prisma: PrismaService) {}

  async recent(limit = 30) {
    const [events, unpublished] = await Promise.all([
      this.prisma.outboxEvent.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: { id: true, topic: true, key: true, createdAt: true, publishedAt: true },
      }),
      this.prisma.outboxEvent.count({ where: { publishedAt: null } }),
    ]);
    return { unpublished, events };
  }
}
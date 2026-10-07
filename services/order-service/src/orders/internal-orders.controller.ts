import { Controller, Get, Param } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { PrismaService } from '../prisma/prisma.service';

/** Service-to-service only: the gateway does not route /internal. */
@Controller('internal/orders')
export class InternalOrdersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get(':id/status')
  async status(@Param('id') id: string) {
    const order = await this.prisma.order.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!order) throw new AppException('ORDER_NOT_FOUND', 'Order not found', 404);
    return order;
  }
}
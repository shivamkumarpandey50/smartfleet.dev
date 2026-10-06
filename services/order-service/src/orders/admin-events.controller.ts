import { Controller, Get } from '@nestjs/common';
import { Auth, Role } from '@smartfleet/common';
import { AdminEventsService } from './admin-events.service';

@Controller('admin/orders')
export class AdminEventsController {
  constructor(private readonly events: AdminEventsService) {}

  @Get('events') @Auth(Role.ADMIN)
  list() {
    return this.events.recent();
  }
}
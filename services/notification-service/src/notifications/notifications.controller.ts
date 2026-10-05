import { Controller, Get } from '@nestjs/common';
import { Auth, AuthUser, CurrentUser } from '@smartfleet/common';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get() @Auth()
  mine(@CurrentUser() user: AuthUser) {
    return this.notifications.listFor(user.id);
  }
}
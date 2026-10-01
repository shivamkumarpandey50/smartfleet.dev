import { Controller, Get, Query } from '@nestjs/common';
import { Auth, AuthUser, CurrentUser, Role } from '@smartfleet/common';
import { ListUsersQueryDto } from './list-users.dto';
import { UsersService } from './users.service';

@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users/me')
  @Auth()
  me(@CurrentUser() user: AuthUser) {
    return this.users.getMe(user.id);
  }

  @Get('admin/users')
  @Auth(Role.ADMIN)
  list(@Query() query: ListUsersQueryDto) {
    return this.users.list(query);
  }
}
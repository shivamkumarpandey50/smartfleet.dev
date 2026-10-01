import { Injectable } from '@nestjs/common';
import { AppException } from '@smartfleet/common';
import { ListUsersQueryDto } from './list-users.dto';
import { UsersRepository } from './users.repository';

@Injectable()
export class UsersService {
  constructor(private readonly users: UsersRepository) {}

  async getMe(id: string) {
    const user = await this.users.findPublicById(id);
    if (!user) throw new AppException('USER_NOT_FOUND', 'User not found', 404);
    return user;
  }

  async list(q: ListUsersQueryDto) {
    const { items, total } = await this.users.list(q);
    return { items, total, limit: q.limit, offset: q.offset };
  }
}
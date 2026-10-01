import 'reflect-metadata';
import {
  applyDecorators,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { AppException } from './app.exception';
import { HEADERS, ROLES_KEY, Role } from './constants';

export interface AuthUser {
  id: string;
  role: Role;
}

type HeaderBag = { headers: Record<string, string | string[] | undefined> };

function readHeader(req: HeaderBag, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Trusts identity headers set by the API gateway (the gateway strips any client-supplied ones).
 * Services must NOT be reachable from the public internet, or these headers could be forged.
 */
@Injectable()
export class GatewayAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<HeaderBag>();
    const id = readHeader(req, HEADERS.USER_ID);
    const role = readHeader(req, HEADERS.USER_ROLE) as Role | undefined;

    if (!id || !role || !Object.values(Role).includes(role)) {
      throw new AppException('UNAUTHORIZED', 'Authentication required', 401);
    }

    const required: Role[] =
      Reflect.getMetadata(ROLES_KEY, context.getHandler()) ?? Reflect.getMetadata(ROLES_KEY, context.getClass()) ?? [];
    if (required.length > 0 && !required.includes(role)) {
      throw new AppException('FORBIDDEN', 'You do not have permission for this action', 403);
    }
    return true;
  }
}

/** @Auth() = any logged-in user. @Auth(Role.ADMIN) = only those roles. */
export const Auth = (...roles: Role[]) => applyDecorators(SetMetadata(ROLES_KEY, roles), UseGuards(GatewayAuthGuard));

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<HeaderBag>();
  return {
    id: readHeader(req, HEADERS.USER_ID) as string,
    role: readHeader(req, HEADERS.USER_ROLE) as Role,
  };
});
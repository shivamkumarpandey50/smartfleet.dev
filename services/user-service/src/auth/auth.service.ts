import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'crypto';
import * as argon2 from 'argon2';
import { AppException } from '@smartfleet/common';
import { UsersRepository } from '../users/users.repository';
import { LoginDto, RegisterDto } from './auth.dto';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersRepository,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    if (await this.users.findByEmail(email)) {
      throw new AppException('EMAIL_TAKEN', 'Email already registered', 409);
    }
    // argon2id with library defaults. A concurrent duplicate hits the unique index -> P2002 -> 409 via the filter.
    const passwordHash = await argon2.hash(dto.password);
    const user = await this.users.create({
      email,
      passwordHash,
      fullName: dto.fullName.trim(),
      phone: dto.phone,
      role: dto.role ?? 'CUSTOMER',
    });
    return this.issueTokens(user);
  }

  async login(dto: LoginDto) {
    const user = await this.users.findByEmail(dto.email.trim().toLowerCase());
    // Same message for unknown email and wrong password: do not reveal which accounts exist.
    const invalid = new AppException('INVALID_CREDENTIALS', 'Invalid email or password', 401);
    if (!user || !user.isActive) throw invalid;
    if (!(await argon2.verify(user.passwordHash, dto.password))) throw invalid;
    return this.issueTokens(user);
  }

  /** Rotation: every refresh revokes the old token and issues a new one. Reusing a revoked token revokes all sessions. */
  async refresh(rawToken: string) {
    const record = await this.users.findRefreshToken(sha256(rawToken));
    if (!record) throw new AppException('INVALID_REFRESH_TOKEN', 'Invalid refresh token', 401);

    if (record.revokedAt) {
      await this.users.revokeAllForUser(record.userId);
      throw new AppException('REFRESH_TOKEN_REUSED', 'Refresh token reuse detected, please log in again', 401);
    }
    if (record.expiresAt < new Date()) throw new AppException('REFRESH_TOKEN_EXPIRED', 'Refresh token expired', 401);

    if (!(await this.users.revokeIfActive(record.id))) {
      throw new AppException('REFRESH_TOKEN_REUSED', 'Refresh token already used', 401);
    }
    const user = await this.users.findById(record.userId);
    if (!user || !user.isActive) throw new AppException('UNAUTHORIZED', 'Account disabled', 401);
    return this.issueTokens(user);
  }

  async logout(rawToken: string) {
    const record = await this.users.findRefreshToken(sha256(rawToken));
    if (record) await this.users.revokeIfActive(record.id);
    return null; // idempotent: always succeeds
  }

  private async issueTokens(user: { id: string; email: string; fullName: string; role: string }) {
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role });
    const refreshToken = randomBytes(48).toString('hex'); // opaque; only its hash is stored
    const days = Number(this.config.get('REFRESH_TTL_DAYS') ?? 7);
    await this.users.saveRefreshToken({
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + days * 86_400_000),
    });
    return {
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role },
      accessToken,
      refreshToken,
      expiresIn: Number(this.config.get('JWT_ACCESS_TTL_SECONDS') ?? 900),
    };
  }
}
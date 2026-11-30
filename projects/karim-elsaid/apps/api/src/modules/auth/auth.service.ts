import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import {
  AuthenticatedUser,
  IssuedTokens,
  JwtPayload,
  PublicUser,
  RequestContext,
} from './auth.types.js';
import { hashPassword, verifyPassword } from './password.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1_000;
const INVALID_CREDENTIALS = 'Invalid email or password';

type UserRecord = {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: PublicUser['role'];
  isActive: boolean;
  lastLoginAt: Date | null;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  createdAt: Date;
  deletedAt: Date | null;
};

@Injectable()
export class AuthService {
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlDays: number;
  private readonly dummyPasswordHash = hashPassword(randomBytes(24).toString('base64url'));

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {
    this.accessTtlSeconds = this.config.get<number>('JWT_ACCESS_TTL_SECONDS') ?? 900;
    this.refreshTtlDays = this.config.get<number>('REFRESH_TOKEN_TTL_DAYS') ?? 30;
  }

  async login(dto: LoginDto, context: RequestContext): Promise<IssuedTokens> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
    });

    if (!user) {
      // Verify against a real hash so unknown emails take the same time as known ones.
      await verifyPassword(await this.dummyPasswordHash, dto.password);
      await this.log('auth.login_failed', {
        ...context,
        metadata: { reason: 'unknown_email' },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const now = new Date();

    if (user.lockedUntil && user.lockedUntil > now) {
      await this.log('auth.login_failed', {
        ...context,
        actorId: user.id,
        entityId: user.id,
        metadata: { reason: 'account_locked' },
      });
      throw new HttpException(
        'Too many login attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (!user.isActive) {
      await verifyPassword(await this.dummyPasswordHash, dto.password);
      await this.log('auth.login_failed', {
        ...context,
        actorId: user.id,
        entityId: user.id,
        metadata: { reason: 'inactive_account' },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    // An expired lock starts a fresh attempt window.
    const previousAttempts = user.lockedUntil ? 0 : user.failedLoginAttempts;

    if (!(await verifyPassword(user.passwordHash, dto.password))) {
      const attempts = previousAttempts + 1;
      const lockedUntil =
        attempts >= MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + LOCK_DURATION_MS) : null;

      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: attempts, lockedUntil },
      });
      await this.log('auth.login_failed', {
        ...context,
        actorId: user.id,
        entityId: user.id,
        metadata: { reason: 'invalid_password', attempts, locked: Boolean(lockedUntil) },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: now,
      },
    });

    const issued = await this.createSession(updatedUser, context);

    await this.log('auth.login_succeeded', {
      ...context,
      actorId: updatedUser.id,
      entityId: updatedUser.id,
      metadata: { role: updatedUser.role },
    });

    return issued;
  }

  async refresh(rawToken: string | undefined, context: RequestContext): Promise<IssuedTokens> {
    if (!rawToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const tokenHash = this.hashRefreshToken(rawToken);
    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!session) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (session.revokedAt) {
      // A revoked token that was already replaced means the chain was replayed.
      // Revoke every active session for that user and require a fresh login.
      if (session.replacedByTokenHash) {
        await this.revokeSessions(session.userId);
        await this.log('auth.refresh_reuse_detected', {
          ...context,
          actorId: session.userId,
          entityId: session.userId,
          metadata: { sessionId: session.id },
        });
      }

      throw new UnauthorizedException('Refresh token has been revoked');
    }

    const now = new Date();

    if (session.expiresAt <= now || !session.user.isActive || session.user.deletedAt !== null) {
      throw new UnauthorizedException('Refresh token has expired');
    }

    const nextRawToken = this.generateRefreshToken();
    const nextTokenHash = this.hashRefreshToken(nextRawToken);
    const nextExpiresAt = this.refreshExpiry(now);

    const nextSession = await this.prisma.$transaction(async (transaction) => {
      const rotated = await transaction.refreshSession.updateMany({
        where: { id: session.id, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now, replacedByTokenHash: nextTokenHash },
      });

      if (rotated.count !== 1) {
        throw new UnauthorizedException('Refresh token has already been used');
      }

      return transaction.refreshSession.create({
        data: {
          userId: session.userId,
          tokenHash: nextTokenHash,
          expiresAt: nextExpiresAt,
          ipAddress: context.ipAddress?.slice(0, 45) ?? session.ipAddress,
          userAgent: context.userAgent?.slice(0, 512) ?? session.userAgent,
        },
      });
    });

    const accessToken = await this.signAccessToken(session.user, nextSession.id);

    await this.log('auth.session_refreshed', {
      ...context,
      actorId: session.userId,
      entityId: session.userId,
      metadata: { previousSessionId: session.id, sessionId: nextSession.id },
    });

    return {
      accessToken,
      expiresIn: this.accessTtlSeconds,
      refreshToken: nextRawToken,
      refreshExpiresAt: nextExpiresAt,
      user: this.toPublicUser(session.user),
    };
  }

  async logout(rawToken: string | undefined): Promise<{ loggedOut: boolean }> {
    if (!rawToken) {
      return { loggedOut: true };
    }

    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash: this.hashRefreshToken(rawToken) },
    });

    if (session && !session.revokedAt) {
      await this.prisma.refreshSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      await this.log('auth.logout', {
        actorId: session.userId,
        entityId: session.userId,
        metadata: { sessionId: session.id },
      });
    }

    return { loggedOut: true };
  }

  async getMe(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null, isActive: true },
    });

    if (!user) {
      throw new UnauthorizedException('Account is not available');
    }

    return this.toPublicUser(user);
  }

  async listSessions(userId: string, currentSessionId: string) {
    const sessions = await this.prisma.refreshSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        ipAddress: true,
        userAgent: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return sessions.map((session) => ({
      ...session,
      current: session.id === currentSessionId,
    }));
  }

  async revokeSession(
    userId: string,
    sessionId: string,
    currentSessionId: string,
    context: RequestContext,
  ): Promise<{ id: string; revoked: boolean; current: boolean }> {
    const session = await this.prisma.refreshSession.findFirst({
      where: { id: sessionId, userId },
    });

    if (!session) {
      throw new NotFoundException('Session not found');
    }

    if (!session.revokedAt) {
      await this.prisma.refreshSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      await this.log('auth.session_revoked', {
        ...context,
        actorId: userId,
        entityId: userId,
        metadata: { sessionId: session.id },
      });
    }

    return { id: session.id, revoked: true, current: session.id === currentSessionId };
  }

  async revokeOtherSessions(
    userId: string,
    currentSessionId: string,
    context: RequestContext,
  ): Promise<{ revoked: number }> {
    const result = await this.prisma.refreshSession.updateMany({
      where: { userId, revokedAt: null, id: { not: currentSessionId } },
      data: { revokedAt: new Date() },
    });

    if (result.count > 0) {
      await this.log('auth.sessions_revoked', {
        ...context,
        actorId: userId,
        entityId: userId,
        metadata: { revoked: result.count, keptSessionId: currentSessionId },
      });
    }

    return { revoked: result.count };
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    context: RequestContext,
  ): Promise<{ changed: boolean; sessionsRevoked: number }> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null, isActive: true },
    });

    if (!user) {
      throw new UnauthorizedException('Account is not available');
    }

    if (!(await verifyPassword(user.passwordHash, dto.currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('The new password must be different from the current one');
    }

    const passwordHash = await hashPassword(dto.newPassword);

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    const revoked = await this.revokeSessions(userId);

    await this.log('auth.password_changed', {
      ...context,
      actorId: userId,
      entityId: userId,
      metadata: { sessionsRevoked: revoked.count },
    });

    return { changed: true, sessionsRevoked: revoked.count };
  }

  async assertSessionActive(userId: string, sessionId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
        isActive: true,
        deletedAt: null,
        sessions: {
          some: {
            id: sessionId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Session is no longer active');
    }

    return this.toPublicUser(user);
  }

  toAuthenticatedUser(user: PublicUser, sessionId: string): AuthenticatedUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      sessionId,
    };
  }

  private async createSession(user: UserRecord, context: RequestContext): Promise<IssuedTokens> {
    const rawToken = this.generateRefreshToken();
    const expiresAt = this.refreshExpiry(new Date());

    const session = await this.prisma.refreshSession.create({
      data: {
        userId: user.id,
        tokenHash: this.hashRefreshToken(rawToken),
        expiresAt,
        ipAddress: context.ipAddress?.slice(0, 45) ?? null,
        userAgent: context.userAgent?.slice(0, 512) ?? null,
      },
    });

    return {
      accessToken: await this.signAccessToken(user, session.id),
      expiresIn: this.accessTtlSeconds,
      refreshToken: rawToken,
      refreshExpiresAt: expiresAt,
      user: this.toPublicUser(user),
    };
  }

  private signAccessToken(
    user: Pick<UserRecord, 'id' | 'email' | 'role'>,
    sessionId: string,
  ): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      sid: sessionId,
    };

    return this.jwt.signAsync(payload);
  }

  private revokeSessions(userId: string) {
    return this.prisma.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private refreshExpiry(from: Date): Date {
    return new Date(from.getTime() + this.refreshTtlDays * 24 * 60 * 60 * 1_000);
  }

  private generateRefreshToken(): string {
    return randomBytes(48).toString('base64url');
  }

  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private toPublicUser(user: UserRecord): PublicUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
    };
  }

  private log(
    action: string,
    options: RequestContext & {
      actorId?: string;
      entityId?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<unknown> {
    return this.prisma.activityLog.create({
      data: {
        action,
        actorId: options.actorId ?? null,
        entityType: 'User',
        entityId: options.entityId ?? null,
        metadata: (options.metadata ?? {}) as Prisma.InputJsonValue,
        ipAddress: options.ipAddress?.slice(0, 45) ?? null,
        userAgent: options.userAgent?.slice(0, 512) ?? null,
      },
    });
  }
}

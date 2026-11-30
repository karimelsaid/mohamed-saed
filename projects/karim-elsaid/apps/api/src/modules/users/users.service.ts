import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { hashPassword } from '../auth/password.js';
import { CreateUserDto, ResetUserPasswordDto, UpdateUserDto } from './dto/user.dto.js';

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.user.findMany({
      where: { deletedAt: null },
      select: USER_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(dto: CreateUserDto, actorId: string) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findFirst({ where: { email } });

    if (existing) {
      throw new ConflictException('A user with this email already exists');
    }

    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name.trim(),
        role: dto.role,
        passwordHash: await hashPassword(dto.password),
        isActive: true,
      },
      select: USER_SELECT,
    });

    await this.audit('user.created', user.id, { email, role: user.role }, actorId);

    return user;
  }

  async update(id: string, dto: UpdateUserDto, actorId: string) {
    const user = await this.requireUser(id);

    if (user.id === actorId && dto.role !== undefined && dto.role !== user.role) {
      throw new BadRequestException('You cannot change your own role');
    }

    if (user.id === actorId && dto.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    const losesOwnerStatus =
      user.role === 'OWNER' &&
      user.isActive &&
      ((dto.role !== undefined && dto.role !== 'OWNER') || dto.isActive === false);

    if (losesOwnerStatus) {
      await this.assertAnotherOwnerExists(id);
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      select: USER_SELECT,
    });

    if (dto.isActive === false) {
      await this.revokeSessions(id);
    }

    await this.audit(
      'user.updated',
      id,
      {
        email: updated.email,
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      actorId,
    );

    return updated;
  }

  async remove(id: string, actorId: string) {
    const user = await this.requireUser(id);

    if (user.id === actorId) {
      throw new BadRequestException('You cannot delete your own account');
    }

    if (user.role === 'OWNER' && user.isActive) {
      await this.assertAnotherOwnerExists(id);
    }

    await this.prisma.user.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
    await this.revokeSessions(id);
    await this.audit('user.deleted', id, { email: user.email }, actorId);

    return { id, deleted: true };
  }

  async resetPassword(id: string, dto: ResetUserPasswordDto, actorId: string) {
    const user = await this.requireUser(id);

    await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash: await hashPassword(dto.password),
        passwordChangedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    await this.revokeSessions(id);
    await this.audit('user.password_reset', id, { email: user.email }, actorId);

    return { id, reset: true };
  }

  private async requireUser(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { ...USER_SELECT, role: true, isActive: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  private async assertAnotherOwnerExists(excludedUserId: string): Promise<void> {
    const otherOwners = await this.prisma.user.count({
      where: {
        id: { not: excludedUserId },
        role: 'OWNER',
        isActive: true,
        deletedAt: null,
      },
    });

    if (otherOwners === 0) {
      throw new BadRequestException('The last active owner cannot be removed');
    }
  }

  private revokeSessions(userId: string) {
    return this.prisma.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private audit(
    action: string,
    entityId: string,
    metadata: Record<string, unknown>,
    actorId: string,
  ) {
    return this.prisma.activityLog.create({
      data: {
        action,
        entityType: 'User',
        entityId,
        actorId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }
}

import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { NotificationType } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ListNotificationsQueryDto } from './dto/notifications.dto.js';

export interface NotifyInput {
  type: NotificationType;
  titleAr: string;
  titleEn: string;
  bodyAr?: string | null;
  bodyEn?: string | null;
  link?: string | null;
  metadata?: Prisma.InputJsonValue;
  /** Explicit recipients. Defaults to every active user. */
  userIds?: string[];
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, query: ListNotificationsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(query.unread ? { readAt: null } : {}),
    };

    const [total, items, unread] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.unreadCount(userId),
    ]);

    return {
      items,
      total,
      unread,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    };
  }

  async unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  async markRead(id: string, userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { id, userId },
      data: { readAt: new Date() },
    });

    if (result.count === 0) {
      throw new NotFoundException('Notification not found');
    }

    const notification = await this.prisma.notification.findUnique({ where: { id } });

    return { notification, unread: await this.unreadCount(userId) };
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });

    return { updated: result.count, unread: 0 };
  }

  /**
   * Fans a business event out to every active user (or an explicit recipient
   * list). Never throws into the caller: a notification failure must not undo a
   * committed business action.
   */
  async notify(input: NotifyInput): Promise<number> {
    try {
      const userIds =
        input.userIds ??
        (
          await this.prisma.user.findMany({
            where: { isActive: true, deletedAt: null },
            select: { id: true },
          })
        ).map((user) => user.id);

      if (userIds.length === 0) {
        return 0;
      }

      const result = await this.prisma.notification.createMany({
        data: userIds.map((userId) => ({
          userId,
          type: input.type,
          titleAr: input.titleAr,
          titleEn: input.titleEn,
          bodyAr: input.bodyAr ?? null,
          bodyEn: input.bodyEn ?? null,
          link: input.link ?? null,
          metadata: input.metadata,
        })),
      });

      return result.count;
    } catch {
      return 0;
    }
  }
}

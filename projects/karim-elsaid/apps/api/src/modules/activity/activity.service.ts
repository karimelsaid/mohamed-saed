import { BadRequestException, Injectable } from '@nestjs/common';
import { toCsv } from '../../common/utils/csv.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ListActivityQueryDto } from './dto/activity.dto.js';

const EXPORT_LIMIT = 5_000;

@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListActivityQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const where = this.buildWhere(query);

    const [total, items, actions, entityTypes, actors] = await Promise.all([
      this.prisma.activityLog.count({ where }),
      this.prisma.activityLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { actor: { select: { id: true, name: true, email: true } } },
      }),
      this.prisma.activityLog.findMany({
        distinct: ['action'],
        select: { action: true },
        orderBy: { action: 'asc' },
      }),
      this.prisma.activityLog.findMany({
        distinct: ['entityType'],
        select: { entityType: true },
        orderBy: { entityType: 'asc' },
      }),
      this.prisma.user.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true, email: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      filters: {
        actions: actions.map((row) => row.action),
        entityTypes: entityTypes.map((row) => row.entityType),
        actors,
      },
    };
  }

  async exportCsv(query: ListActivityQueryDto) {
    const where = this.buildWhere(query);
    const items = await this.prisma.activityLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: EXPORT_LIMIT,
      include: { actor: { select: { name: true, email: true } } },
    });

    const header = [
      'id',
      'created_at',
      'actor_name',
      'actor_email',
      'action',
      'entity_type',
      'entity_id',
      'ip_address',
      'metadata',
    ];

    const rows = items.map((item) => [
      item.id,
      item.createdAt.toISOString(),
      item.actor?.name ?? '',
      item.actor?.email ?? '',
      item.action,
      item.entityType,
      item.entityId ?? '',
      item.ipAddress ?? '',
      item.metadata ? JSON.stringify(item.metadata) : '',
    ]);

    return { csv: toCsv([header, ...rows]), count: items.length };
  }

  private buildWhere(query: ListActivityQueryDto): Prisma.ActivityLogWhereInput {
    const where: Prisma.ActivityLogWhereInput = {};

    if (query.actorId) {
      where.actorId = query.actorId;
    }

    if (query.action) {
      where.action = query.action;
    }

    if (query.entityType) {
      where.entityType = query.entityType;
    }

    if (query.search?.trim()) {
      const search = query.search.trim();
      where.OR = [
        { action: { contains: search, mode: 'insensitive' } },
        { entityType: { contains: search, mode: 'insensitive' } },
        { entityId: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (query.from || query.to) {
      const createdAt: Prisma.DateTimeFilter = {};

      if (query.from) {
        const from = new Date(query.from);

        if (Number.isNaN(from.getTime())) {
          throw new BadRequestException('from must be a valid date');
        }

        createdAt.gte = from;
      }

      if (query.to) {
        const to = new Date(query.to);

        if (Number.isNaN(to.getTime())) {
          throw new BadRequestException('to must be a valid date');
        }

        createdAt.lte = to;
      }

      where.createdAt = createdAt;
    }

    return where;
  }
}

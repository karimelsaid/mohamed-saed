import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TaskStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CreateTaskDto,
  ListTasksQueryDto,
  TaskBoardQueryDto,
  TaskDueFilter,
  UpdateTaskDto,
} from './dto/tasks.dto.js';

const TIMELINE_LIMIT = 100;
const BOARD_COLUMN_LIMIT = 50;
const BOARD_SCAN_LIMIT = 500;
const REMINDER_LIMIT = 20;

export const TASK_STATUS_ORDER: TaskStatus[] = [
  'TODO',
  'IN_PROGRESS',
  'BLOCKED',
  'DONE',
  'CANCELLED',
];

const OPEN_STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'BLOCKED'];

const TASK_INCLUDE = {
  assignee: { select: { id: true, name: true, email: true } },
  client: { select: { id: true, name: true, company: true } },
  project: { select: { id: true, code: true, nameAr: true, nameEn: true } },
  lead: { select: { id: true, name: true, email: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.TaskInclude;

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListTasksQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = this.buildWhere(query);

    const [total, rows] = await Promise.all([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({
        where,
        include: TASK_INCLUDE,
        orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: rows,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async board(query: TaskBoardQueryDto) {
    const where = this.buildWhere(query);

    const [grouped, rows, metrics] = await Promise.all([
      this.prisma.task.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.task.findMany({
        where,
        include: TASK_INCLUDE,
        orderBy: [
          { sortOrder: 'asc' },
          { dueAt: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'desc' },
        ],
        take: BOARD_SCAN_LIMIT,
      }),
      this.metrics(),
    ]);

    const totals = new Map(grouped.map((group) => [group.status, group._count._all]));

    return {
      columns: TASK_STATUS_ORDER.map((status) => ({
        status,
        total: totals.get(status) ?? 0,
        items: rows.filter((task) => task.status === status).slice(0, BOARD_COLUMN_LIMIT),
      })),
      metrics,
      scanned: rows.length,
      limitPerColumn: BOARD_COLUMN_LIMIT,
      generatedAt: new Date().toISOString(),
    };
  }

  async metrics() {
    const now = new Date();
    const startOfToday = startOfDay(now);
    const startOfTomorrow = addDays(startOfToday, 1);
    const startOfWeekWindow = addDays(startOfToday, -6);

    const [open, today, overdue, doneThisWeek, cancelled, total] = await Promise.all([
      this.prisma.task.count({ where: { deletedAt: null, status: { in: OPEN_STATUSES } } }),
      this.prisma.task.count({
        where: {
          deletedAt: null,
          status: { in: OPEN_STATUSES },
          dueAt: { gte: startOfToday, lt: startOfTomorrow },
        },
      }),
      this.prisma.task.count({
        where: { deletedAt: null, status: { in: OPEN_STATUSES }, dueAt: { lt: startOfToday } },
      }),
      this.prisma.task.count({
        where: {
          deletedAt: null,
          status: 'DONE',
          completedAt: { gte: startOfWeekWindow },
        },
      }),
      this.prisma.task.count({ where: { deletedAt: null, status: 'CANCELLED' } }),
      this.prisma.task.count({ where: { deletedAt: null } }),
    ]);

    return { total, open, today, overdue, doneThisWeek, cancelled, generatedAt: now.toISOString() };
  }

  async reminders() {
    const now = new Date();

    const items = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        status: { in: OPEN_STATUSES },
        reminderAt: { not: null, lte: now },
      },
      include: TASK_INCLUDE,
      orderBy: [{ reminderAt: 'asc' }],
      take: REMINDER_LIMIT,
    });

    return { items, generatedAt: now.toISOString() };
  }

  async getById(id: string) {
    const [task, activity] = await Promise.all([
      this.prisma.task.findFirst({ where: { id, deletedAt: null }, include: TASK_INCLUDE }),
      this.prisma.activityLog.findMany({
        where: { entityType: 'Task', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: TIMELINE_LIMIT,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    return { ...task, timeline: activity };
  }

  async create(dto: CreateTaskDto, actorId: string) {
    await this.assertLinks(dto);
    const status = dto.status ?? 'TODO';
    const completedAt = resolveCompletedAt(status, dto.completedAt ?? null, null);

    const task = await this.prisma.$transaction(async (tx) => {
      const sortOrder = dto.sortOrder ?? (await this.nextSortOrder(tx, status));

      const created = await tx.task.create({
        data: {
          titleAr: dto.titleAr.trim(),
          titleEn: dto.titleEn.trim(),
          descriptionAr: normalizeText(dto.descriptionAr),
          descriptionEn: normalizeText(dto.descriptionEn),
          status,
          priority: dto.priority ?? 'MEDIUM',
          dueAt: parseDate(dto.dueAt),
          reminderAt: parseDate(dto.reminderAt),
          completedAt,
          assigneeId: dto.assigneeId ?? null,
          clientId: dto.clientId ?? null,
          projectId: dto.projectId ?? null,
          leadId: dto.leadId ?? null,
          sortOrder,
          createdById: actorId,
        },
        include: TASK_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'task.created',
          entityType: 'Task',
          entityId: created.id,
          actorId,
          metadata: serializeTask(created),
        },
      });

      return created;
    });

    return task;
  }

  async update(id: string, dto: UpdateTaskDto, actorId: string) {
    const existing = await this.requireTask(id);
    await this.assertLinks(dto);

    const statusChanged = dto.status !== undefined && dto.status !== existing.status;

    const task = await this.prisma.$transaction(async (tx) => {
      const data: Prisma.TaskUncheckedUpdateInput = {};

      if (dto.titleAr !== undefined) data.titleAr = dto.titleAr.trim();
      if (dto.titleEn !== undefined) data.titleEn = dto.titleEn.trim();
      if (dto.descriptionAr !== undefined) data.descriptionAr = normalizeText(dto.descriptionAr);
      if (dto.descriptionEn !== undefined) data.descriptionEn = normalizeText(dto.descriptionEn);
      if (dto.priority !== undefined) data.priority = dto.priority;
      if (dto.dueAt !== undefined) data.dueAt = parseDate(dto.dueAt);
      if (dto.reminderAt !== undefined) data.reminderAt = parseDate(dto.reminderAt);
      if (dto.assigneeId !== undefined) data.assigneeId = dto.assigneeId ?? null;
      if (dto.clientId !== undefined) data.clientId = dto.clientId ?? null;
      if (dto.projectId !== undefined) data.projectId = dto.projectId ?? null;
      if (dto.leadId !== undefined) data.leadId = dto.leadId ?? null;

      if (dto.status !== undefined) {
        data.status = dto.status;
        data.completedAt = resolveCompletedAt(dto.status, dto.completedAt, existing.completedAt);
        data.sortOrder =
          dto.sortOrder ??
          (statusChanged ? await this.nextSortOrder(tx, dto.status) : existing.sortOrder);
      } else {
        if (dto.completedAt !== undefined) data.completedAt = parseDate(dto.completedAt);
        if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      }

      const updated = await tx.task.update({ where: { id }, data, include: TASK_INCLUDE });

      await tx.activityLog.create({
        data: {
          action: statusChanged ? 'task.status_changed' : 'task.updated',
          entityType: 'Task',
          entityId: id,
          actorId,
          metadata: {
            before: serializeTask(existing),
            after: serializeTask(updated),
          },
        },
      });

      return updated;
    });

    return task;
  }

  async remove(id: string, actorId: string) {
    const task = await this.requireTask(id);

    await this.prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.activityLog.create({
        data: {
          action: 'task.deleted',
          entityType: 'Task',
          entityId: id,
          actorId,
          metadata: serializeTask(task),
        },
      });
    });

    return { id, deleted: true };
  }

  // --------------------------------------------------------------- helpers

  private buildWhere(query: ListTasksQueryDto | TaskBoardQueryDto): Prisma.TaskWhereInput {
    const search = query.search?.trim();
    const dueQuery = 'due' in query ? query.due : undefined;

    return {
      deletedAt: null,
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...('leadId' in query && query.leadId ? { leadId: query.leadId } : {}),
      ...('status' in query && query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { titleAr: { contains: search, mode: 'insensitive' } },
              { titleEn: { contains: search, mode: 'insensitive' } },
              { descriptionAr: { contains: search, mode: 'insensitive' } },
              { descriptionEn: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(dueQuery && 'status' in query && !query.status ? dueRange(dueQuery) : {}),
    };
  }

  private async requireTask(id: string) {
    const task = await this.prisma.task.findFirst({ where: { id, deletedAt: null } });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    return task;
  }

  private async nextSortOrder(tx: Prisma.TransactionClient, status: TaskStatus) {
    const result = await tx.task.aggregate({
      where: { status, deletedAt: null },
      _max: { sortOrder: true },
    });

    return (result._max.sortOrder ?? -1) + 1;
  }

  private async assertLinks(dto: UpdateTaskDto) {
    const checks: Promise<unknown>[] = [];

    if (dto.clientId) {
      checks.push(
        this.prisma.client
          .findFirst({ where: { id: dto.clientId, deletedAt: null }, select: { id: true } })
          .then((row) => row ?? Promise.reject(new BadRequestException('Client not found'))),
      );
    }

    if (dto.projectId) {
      checks.push(
        this.prisma.deliveryProject
          .findFirst({ where: { id: dto.projectId, deletedAt: null }, select: { id: true } })
          .then((row) => row ?? Promise.reject(new BadRequestException('Project not found'))),
      );
    }

    if (dto.leadId) {
      checks.push(
        this.prisma.lead
          .findUnique({ where: { id: dto.leadId }, select: { id: true } })
          .then((row) => row ?? Promise.reject(new BadRequestException('Lead not found'))),
      );
    }

    if (dto.assigneeId) {
      checks.push(
        this.prisma.user
          .findFirst({ where: { id: dto.assigneeId, isActive: true }, select: { id: true } })
          .then((row) => row ?? Promise.reject(new BadRequestException('Assignee not found'))),
      );
    }

    await Promise.all(checks);
  }
}

function dueRange(due: TaskDueFilter): Prisma.TaskWhereInput {
  const startOfToday = startOfDay(new Date());
  const startOfTomorrow = addDays(startOfToday, 1);
  const startOfNextWeek = addDays(startOfToday, 7);

  switch (due) {
    case 'today':
      return { dueAt: { gte: startOfToday, lt: startOfTomorrow } };
    case 'overdue':
      return { dueAt: { lt: startOfToday }, status: { in: OPEN_STATUSES } };
    case 'week':
      return { dueAt: { gte: startOfToday, lt: startOfNextWeek } };
  }
}

function resolveCompletedAt(
  status: TaskStatus,
  requested: string | null | undefined,
  existing: Date | null,
): Date | null {
  if (status !== 'DONE') {
    return null;
  }

  return parseDate(requested) ?? existing ?? new Date();
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }

  return new Date(value);
}

function normalizeText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : null;
}

function serializeTask(task: {
  id: string;
  titleAr: string;
  titleEn: string;
  status: TaskStatus;
  priority: string;
  dueAt: Date | null;
  assigneeId: string | null;
  clientId: string | null;
  projectId: string | null;
  leadId: string | null;
}) {
  return {
    id: task.id,
    titleAr: task.titleAr,
    titleEn: task.titleEn,
    status: task.status,
    priority: task.priority,
    dueAt: task.dueAt?.toISOString() ?? null,
    assigneeId: task.assigneeId,
    clientId: task.clientId,
    projectId: task.projectId,
    leadId: task.leadId,
  };
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);

  return copy;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);

  return copy;
}

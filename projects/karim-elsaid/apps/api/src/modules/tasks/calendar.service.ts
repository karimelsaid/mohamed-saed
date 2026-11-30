import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CreateCalendarEventDto,
  ListCalendarQueryDto,
  UpdateCalendarEventDto,
} from './dto/tasks.dto.js';

const MAX_RANGE_DAYS = 370;

const EVENT_INCLUDE = {
  client: { select: { id: true, name: true, company: true } },
  project: { select: { id: true, code: true, nameAr: true, nameEn: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.CalendarEventInclude;

const TASK_SUMMARY = {
  assignee: { select: { id: true, name: true } },
  client: { select: { id: true, name: true, company: true } },
  project: { select: { id: true, code: true, nameAr: true, nameEn: true } },
} satisfies Prisma.TaskInclude;

@Injectable()
export class CalendarService {
  constructor(private readonly prisma: PrismaService) {}

  async range(query: ListCalendarQueryDto) {
    const from = startOfDay(query.from ? new Date(query.from) : new Date());
    const to = query.to ? endOfDay(new Date(query.to)) : endOfDay(endOfMonth(from));

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('Invalid date range');
    }

    if (from > to) {
      throw new BadRequestException('from must be before to');
    }

    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) {
      throw new BadRequestException(`The calendar range cannot exceed ${MAX_RANGE_DAYS} days`);
    }

    const [events, tasks] = await Promise.all([
      this.prisma.calendarEvent.findMany({
        where: {
          deletedAt: null,
          OR: [
            { startsAt: { gte: from, lte: to } },
            { endsAt: { gte: from, lte: to } },
            { startsAt: { lte: from }, endsAt: { gte: to } },
          ],
        },
        include: EVENT_INCLUDE,
        orderBy: [{ allDay: 'desc' }, { startsAt: 'asc' }],
      }),
      this.prisma.task.findMany({
        where: {
          deletedAt: null,
          status: { not: 'CANCELLED' },
          dueAt: { gte: from, lte: to },
        },
        include: TASK_SUMMARY,
        orderBy: [{ dueAt: 'asc' }],
      }),
    ]);

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      events,
      tasks,
    };
  }

  async create(dto: CreateCalendarEventDto, actorId: string) {
    await this.assertLinks(dto);
    assertEventOrder(dto.startsAt, dto.endsAt);

    const event = await this.prisma.$transaction(async (tx) => {
      const created = await tx.calendarEvent.create({
        data: {
          titleAr: dto.titleAr.trim(),
          titleEn: dto.titleEn.trim(),
          descriptionAr: normalizeText(dto.descriptionAr),
          descriptionEn: normalizeText(dto.descriptionEn),
          type: dto.type ?? 'MEETING',
          startsAt: new Date(dto.startsAt),
          endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
          allDay: dto.allDay ?? false,
          location: normalizeText(dto.location),
          clientId: dto.clientId ?? null,
          projectId: dto.projectId ?? null,
          createdById: actorId,
        },
        include: EVENT_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'calendar_event.created',
          entityType: 'CalendarEvent',
          entityId: created.id,
          actorId,
          metadata: serializeEvent(created),
        },
      });

      return created;
    });

    return event;
  }

  async update(id: string, dto: UpdateCalendarEventDto, actorId: string) {
    const existing = await this.requireEvent(id);
    await this.assertLinks(dto);

    const startsAt = dto.startsAt !== undefined ? new Date(dto.startsAt) : existing.startsAt;
    const endsAt =
      dto.endsAt !== undefined ? (dto.endsAt ? new Date(dto.endsAt) : null) : existing.endsAt;
    assertEventOrder(startsAt.toISOString(), endsAt?.toISOString() ?? null);

    const event = await this.prisma.$transaction(async (tx) => {
      const data: Prisma.CalendarEventUncheckedUpdateInput = { startsAt, endsAt };

      if (dto.titleAr !== undefined) data.titleAr = dto.titleAr.trim();
      if (dto.titleEn !== undefined) data.titleEn = dto.titleEn.trim();
      if (dto.descriptionAr !== undefined) data.descriptionAr = normalizeText(dto.descriptionAr);
      if (dto.descriptionEn !== undefined) data.descriptionEn = normalizeText(dto.descriptionEn);
      if (dto.type !== undefined) data.type = dto.type;
      if (dto.allDay !== undefined) data.allDay = dto.allDay;
      if (dto.location !== undefined) data.location = normalizeText(dto.location);
      if (dto.clientId !== undefined) data.clientId = dto.clientId ?? null;
      if (dto.projectId !== undefined) data.projectId = dto.projectId ?? null;

      const updated = await tx.calendarEvent.update({
        where: { id },
        data,
        include: EVENT_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'calendar_event.updated',
          entityType: 'CalendarEvent',
          entityId: id,
          actorId,
          metadata: {
            before: serializeEvent(existing),
            after: serializeEvent(updated),
          },
        },
      });

      return updated;
    });

    return event;
  }

  async remove(id: string, actorId: string) {
    const event = await this.requireEvent(id);

    await this.prisma.$transaction(async (tx) => {
      await tx.calendarEvent.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.activityLog.create({
        data: {
          action: 'calendar_event.deleted',
          entityType: 'CalendarEvent',
          entityId: id,
          actorId,
          metadata: serializeEvent(event),
        },
      });
    });

    return { id, deleted: true };
  }

  private async requireEvent(id: string) {
    const event = await this.prisma.calendarEvent.findFirst({
      where: { id, deletedAt: null },
    });

    if (!event) {
      throw new NotFoundException('Calendar event not found');
    }

    return event;
  }

  private async assertLinks(dto: UpdateCalendarEventDto) {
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

    await Promise.all(checks);
  }
}

function assertEventOrder(startsAt: string, endsAt: string | null | undefined) {
  if (!endsAt) {
    return;
  }

  if (new Date(endsAt) < new Date(startsAt)) {
    throw new BadRequestException('endsAt cannot be before startsAt');
  }
}

function normalizeText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : null;
}

function serializeEvent(event: {
  id: string;
  titleAr: string;
  titleEn: string;
  type: string;
  startsAt: Date;
  endsAt: Date | null;
  allDay: boolean;
  clientId: string | null;
  projectId: string | null;
}) {
  return {
    id: event.id,
    titleAr: event.titleAr,
    titleEn: event.titleEn,
    type: event.type,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt?.toISOString() ?? null,
    allDay: event.allDay,
    clientId: event.clientId,
    projectId: event.projectId,
  };
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);

  return copy;
}

function endOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(23, 59, 59, 999);

  return copy;
}

function endOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0, 12, 0, 0, 0);
}

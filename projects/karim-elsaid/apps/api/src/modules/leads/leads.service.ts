import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { LeadStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import {
  BoardQueryDto,
  ConvertLeadDto,
  CreateLeadNoteDto,
  ListLeadsQueryDto,
  UpdateLeadDto,
  UpdateLeadStatusDto,
} from './dto/lead-admin.dto.js';

export interface LeadRequestContext {
  ipAddress?: string;
  userAgent?: string;
}

const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
const BOARD_COLUMN_LIMIT = 40;
const BOARD_SCAN_LIMIT = 500;
const TIMELINE_LIMIT = 100;

const LEAD_STATUSES: LeadStatus[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'WON', 'LOST'];

const ASSIGNEE_SELECT = {
  select: { id: true, name: true, email: true, role: true },
} satisfies Prisma.UserDefaultArgs;

const LEAD_SUMMARY_INCLUDE = {
  assignedTo: ASSIGNEE_SELECT,
  client: { select: { id: true, name: true, status: true } },
} satisfies Prisma.LeadInclude;

const CLIENT_SUMMARY = {
  id: true,
  name: true,
  company: true,
  email: true,
  phone: true,
  status: true,
  source: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClientSelect;

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- public

  async create(dto: CreateLeadDto, context: LeadRequestContext) {
    if (dto.website?.trim()) {
      // Honeypot: acknowledge the request but do not persist anything.
      return { id: null, received: true, duplicate: false };
    }

    const existing = await this.prisma.lead.findFirst({
      where: {
        email: dto.email,
        message: dto.message,
        createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (existing) {
      return { id: existing.id, received: true, duplicate: true };
    }

    const lead = await this.prisma.lead.create({
      data: {
        name: dto.name.trim(),
        email: dto.email.trim().toLowerCase(),
        phone: dto.phone?.trim() || null,
        company: dto.company?.trim() || null,
        projectType: dto.projectType?.trim() || null,
        budgetMinor: dto.budgetMinor === undefined ? null : BigInt(dto.budgetMinor),
        budgetCurrency: dto.budgetCurrency ?? 'EGP',
        message: dto.message.trim(),
        locale: dto.locale,
        source: 'WEBSITE',
        consentAt: new Date(),
        ipAddress: context.ipAddress?.slice(0, 45) || null,
        userAgent: context.userAgent?.slice(0, 512) || null,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'lead.created',
        entityType: 'Lead',
        entityId: lead.id,
        metadata: { source: 'WEBSITE', locale: lead.locale },
      },
    });

    await this.notifications.notify({
      type: 'LEAD_CREATED',
      titleAr: 'طلب جديد من الموقع',
      titleEn: 'New website lead',
      bodyAr: `${lead.name} — ${lead.email}`,
      bodyEn: `${lead.name} — ${lead.email}`,
      link: '/admin/leads',
      metadata: { leadId: lead.id, source: lead.source, locale: lead.locale },
    });

    return { id: lead.id, received: true, duplicate: false };
  }

  // ----------------------------------------------------------------- admin

  async list(query: ListLeadsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.LeadWhereInput = {
      ...this.buildWhere(query),
      ...(query.status ? { status: query.status } : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.findMany({
        where,
        include: LEAD_SUMMARY_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async board(query: BoardQueryDto) {
    const where = this.buildWhere(query);

    const [grouped, items] = await Promise.all([
      this.prisma.lead.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.lead.findMany({
        where,
        include: LEAD_SUMMARY_INCLUDE,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        take: BOARD_SCAN_LIMIT,
      }),
    ]);

    const totals = new Map(grouped.map((group) => [group.status, group._count._all]));

    return {
      columns: LEAD_STATUSES.map((status) => ({
        status,
        total: totals.get(status) ?? 0,
        items: items.filter((lead) => lead.status === status).slice(0, BOARD_COLUMN_LIMIT),
      })),
      scanned: items.length,
      limitPerColumn: BOARD_COLUMN_LIMIT,
    };
  }

  async metrics() {
    const now = new Date();
    const startOfToday = startOfUtcDay(now);
    const startOfTomorrow = addUtcDays(startOfToday, 1);
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [grouped, overdueFollowUps, dueToday, unassigned, newThisWeek] = await Promise.all([
      this.prisma.lead.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.lead.count({
        where: {
          followUpAt: { lt: startOfToday },
          status: { in: ['NEW', 'CONTACTED', 'QUALIFIED'] },
        },
      }),
      this.prisma.lead.count({
        where: {
          followUpAt: { gte: startOfToday, lt: startOfTomorrow },
          status: { in: ['NEW', 'CONTACTED', 'QUALIFIED'] },
        },
      }),
      this.prisma.lead.count({ where: { assignedToId: null, status: { notIn: ['WON', 'LOST'] } } }),
      this.prisma.lead.count({ where: { createdAt: { gte: weekAgo } } }),
    ]);

    const counts = new Map(grouped.map((group) => [group.status, group._count._all]));
    const total = grouped.reduce((sum, group) => sum + group._count._all, 0);
    const won = counts.get('WON') ?? 0;
    const lost = counts.get('LOST') ?? 0;
    const closed = won + lost;

    return {
      total,
      new: counts.get('NEW') ?? 0,
      contacted: counts.get('CONTACTED') ?? 0,
      qualified: counts.get('QUALIFIED') ?? 0,
      won,
      lost,
      open:
        (counts.get('NEW') ?? 0) + (counts.get('CONTACTED') ?? 0) + (counts.get('QUALIFIED') ?? 0),
      conversionRate: total === 0 ? 0 : roundPercent(won / total),
      winRate: closed === 0 ? 0 : roundPercent(won / closed),
      overdueFollowUps,
      dueToday,
      unassigned,
      newThisWeek,
      generatedAt: now,
    };
  }

  listAssignees() {
    return this.prisma.user.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, name: true, email: true, role: true },
      orderBy: { name: 'asc' },
    });
  }

  async getById(id: string) {
    const [lead, activity] = await Promise.all([
      this.prisma.lead.findUnique({
        where: { id },
        include: {
          ...LEAD_SUMMARY_INCLUDE,
          notes: {
            orderBy: { createdAt: 'desc' },
            include: { author: { select: { id: true, name: true } } },
          },
        },
      }),
      this.prisma.activityLog.findMany({
        where: { entityType: 'Lead', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: TIMELINE_LIMIT,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const timeline = [
      ...activity.map((entry) => ({
        id: `activity:${entry.id}`,
        kind: 'activity' as const,
        action: entry.action,
        body: null as string | null,
        actor: entry.actor,
        metadata: entry.metadata,
        createdAt: entry.createdAt,
      })),
      ...lead.notes.map((note) => ({
        id: `note:${note.id}`,
        kind: 'note' as const,
        action: 'lead.note_added',
        body: note.body,
        actor: note.author,
        metadata: null,
        createdAt: note.createdAt,
      })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    return { ...lead, timeline };
  }

  async update(id: string, dto: UpdateLeadDto, actorId: string) {
    const lead = await this.prisma.lead.findUnique({ where: { id } });

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    if (dto.assignedToId) {
      await this.requireAssignableUser(dto.assignedToId);
    }

    const data: Prisma.LeadUpdateInput = {};

    if (dto.status !== undefined) {
      data.status = dto.status;
    }

    if (dto.source !== undefined) {
      data.source = dto.source;
    }

    if (dto.assignedToId !== undefined) {
      data.assignedTo = dto.assignedToId
        ? { connect: { id: dto.assignedToId } }
        : { disconnect: true };
    }

    if (dto.followUpAt !== undefined) {
      data.followUpAt = dto.followUpAt === null ? null : new Date(dto.followUpAt);
    }

    const changed = Object.keys(data).length > 0;

    if (!changed) {
      return this.getById(id);
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id },
        data,
        include: LEAD_SUMMARY_INCLUDE,
      });

      if (dto.status !== undefined && dto.status !== lead.status) {
        await tx.activityLog.create({
          data: {
            action: 'lead.status_changed',
            entityType: 'Lead',
            entityId: id,
            actorId,
            metadata: { from: lead.status, to: dto.status },
          },
        });
      }

      if (dto.source !== undefined && dto.source !== lead.source) {
        await tx.activityLog.create({
          data: {
            action: 'lead.source_changed',
            entityType: 'Lead',
            entityId: id,
            actorId,
            metadata: { from: lead.source, to: dto.source },
          },
        });
      }

      if (dto.assignedToId !== undefined && dto.assignedToId !== lead.assignedToId) {
        await tx.activityLog.create({
          data: {
            action: dto.assignedToId ? 'lead.assigned' : 'lead.unassigned',
            entityType: 'Lead',
            entityId: id,
            actorId,
            metadata: { from: lead.assignedToId, to: dto.assignedToId ?? null },
          },
        });
      }

      if (
        dto.followUpAt !== undefined &&
        normalizeDateInput(dto.followUpAt) !== lead.followUpAt?.toISOString()
      ) {
        await tx.activityLog.create({
          data: {
            action: dto.followUpAt ? 'lead.follow_up_scheduled' : 'lead.follow_up_cleared',
            entityType: 'Lead',
            entityId: id,
            actorId,
            metadata: { from: lead.followUpAt?.toISOString() ?? null, to: dto.followUpAt },
          },
        });
      }

      return updated;
    });

    return this.getById(id);
  }

  updateStatus(id: string, dto: UpdateLeadStatusDto, actorId: string) {
    return this.update(id, { status: dto.status }, actorId);
  }

  async addNote(id: string, dto: CreateLeadNoteDto, actorId: string) {
    await this.requireLead(id);

    return this.prisma.$transaction(async (tx) => {
      const note = await tx.leadNote.create({
        data: { leadId: id, body: dto.body.trim(), authorId: actorId },
        include: { author: { select: { id: true, name: true } } },
      });

      await tx.activityLog.create({
        data: {
          action: 'lead.note_added',
          entityType: 'Lead',
          entityId: id,
          actorId,
          metadata: { noteId: note.id },
        },
      });

      return note;
    });
  }

  async convert(id: string, dto: ConvertLeadDto, actorId: string) {
    const lead = await this.prisma.lead.findUnique({ where: { id } });

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    if (lead.clientId) {
      throw new ConflictException({
        message: 'This lead is already linked to a client',
        details: { reason: 'already_converted', clientId: lead.clientId },
      });
    }

    if (dto.mergeIntoClientId) {
      const target = await this.prisma.client.findFirst({
        where: { id: dto.mergeIntoClientId, deletedAt: null },
      });

      if (!target) {
        throw new NotFoundException('Client not found');
      }

      const merged = await this.linkToClient(lead, target, actorId, true);
      await this.notifyConverted(lead.name, id);

      return merged;
    }

    const candidate = await this.prisma.client.findFirst({
      where: { email: lead.email, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: CLIENT_SUMMARY,
    });

    if (candidate) {
      throw new ConflictException({
        message: 'A client with this email already exists',
        details: { reason: 'duplicate_email', client: candidate },
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          name: lead.name,
          company: lead.company,
          email: lead.email,
          phone: lead.phone,
          source: lead.source,
        },
      });

      await tx.clientContact.create({
        data: {
          clientId: client.id,
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          role: lead.projectType,
          isPrimary: true,
        },
      });

      const updated = await tx.lead.update({
        where: { id },
        data: { clientId: client.id, status: 'WON', convertedAt: new Date() },
        include: LEAD_SUMMARY_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'lead.converted',
          entityType: 'Lead',
          entityId: id,
          actorId,
          metadata: { clientId: client.id, merged: false },
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'client.created_from_lead',
          entityType: 'Client',
          entityId: client.id,
          actorId,
          metadata: { leadId: id },
        },
      });

      return { lead: updated, client, merged: false };
    });

    await this.notifyConverted(lead.name, id);

    return result;
  }

  // --------------------------------------------------------------- helpers

  private async notifyConverted(leadName: string, leadId: string) {
    await this.notifications.notify({
      type: 'LEAD_CONVERTED',
      titleAr: 'تم تحويل طلب إلى عميل',
      titleEn: 'Lead converted to a client',
      bodyAr: leadName,
      bodyEn: leadName,
      link: '/admin/clients',
      metadata: { leadId },
    });
  }

  private async linkToClient(
    lead: {
      id: string;
      name: string;
      email: string;
      phone: string | null;
      projectType: string | null;
    },
    client: { id: string },
    actorId: string,
    merged: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const existingContact = await tx.clientContact.findFirst({
        where: { clientId: client.id, email: lead.email },
      });

      if (!existingContact) {
        await tx.clientContact.create({
          data: {
            clientId: client.id,
            name: lead.name,
            email: lead.email,
            phone: lead.phone,
            role: lead.projectType,
            isPrimary: false,
          },
        });
      }

      const updated = await tx.lead.update({
        where: { id: lead.id },
        data: { clientId: client.id, status: 'WON', convertedAt: new Date() },
        include: LEAD_SUMMARY_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'lead.converted',
          entityType: 'Lead',
          entityId: lead.id,
          actorId,
          metadata: { clientId: client.id, merged },
        },
      });

      await tx.activityLog.create({
        data: {
          action: merged ? 'client.lead_merged' : 'client.lead_linked',
          entityType: 'Client',
          entityId: client.id,
          actorId,
          metadata: { leadId: lead.id },
        },
      });

      return { lead: updated, client, merged };
    });
  }

  private async requireLead(id: string) {
    const lead = await this.prisma.lead.findUnique({ where: { id }, select: { id: true } });

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    return lead;
  }

  private async requireAssignableUser(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, isActive: true, deletedAt: null },
      select: { id: true },
    });

    if (!user) {
      throw new BadRequestException('The selected assignee is not an active team member');
    }
  }

  private buildWhere(query: BoardQueryDto | ListLeadsQueryDto): Prisma.LeadWhereInput {
    const search = query.search?.trim();

    return {
      ...(query.source ? { source: query.source } : {}),
      ...(query.assignedToId ? { assignedToId: query.assignedToId } : {}),
      ...(query.assignment === 'unassigned' ? { assignedToId: null } : {}),
      ...(query.assignment === 'assigned' ? { assignedToId: { not: null } } : {}),
      ...this.buildFollowUpWhere(query.followUp),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { company: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private buildFollowUpWhere(followUp?: BoardQueryDto['followUp']): Prisma.LeadWhereInput {
    if (!followUp) {
      return {};
    }

    const now = new Date();
    const startOfToday = startOfUtcDay(now);
    const startOfTomorrow = addUtcDays(startOfToday, 1);

    if (followUp === 'overdue') {
      return { followUpAt: { lt: startOfToday } };
    }

    if (followUp === 'today') {
      return { followUpAt: { gte: startOfToday, lt: startOfTomorrow } };
    }

    if (followUp === 'upcoming') {
      return { followUpAt: { gte: now } };
    }

    return { followUpAt: null };
  }
}

function startOfUtcDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

function addUtcDays(value: Date, days: number): Date {
  return new Date(value.getTime() + days * 24 * 60 * 60 * 1000);
}

function roundPercent(ratio: number): number {
  return Math.round(ratio * 1000) / 10;
}

function normalizeDateInput(value: string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

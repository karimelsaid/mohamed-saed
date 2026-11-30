import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CreateClientContactDto,
  CreateClientDto,
  CreateClientNoteDto,
  ListClientsQueryDto,
  UpdateClientContactDto,
  UpdateClientDto,
} from './dto/client.dto.js';

const TIMELINE_LIMIT = 100;

const CONTACT_SELECT = {
  id: true,
  clientId: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  isPrimary: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClientContactSelect;

@Injectable()
export class ClientsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListClientsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();

    const where: Prisma.ClientWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { company: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.client.count({ where }),
      this.prisma.client.findMany({
        where,
        include: {
          _count: { select: { contacts: true, leads: true } },
          leads: {
            select: { id: true, status: true, convertedAt: true },
            orderBy: { createdAt: 'desc' },
            take: 20,
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const items = rows.map(({ _count, leads, ...client }) => ({
      ...client,
      contactsCount: _count.contacts,
      leadsCount: _count.leads,
      wonLeads: leads.filter((lead) => lead.status === 'WON').length,
    }));

    return {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async getById(id: string) {
    const [client, activity] = await Promise.all([
      this.prisma.client.findFirst({
        where: { id, deletedAt: null },
        include: {
          contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
          notes: {
            orderBy: { createdAt: 'desc' },
            include: { author: { select: { id: true, name: true } } },
          },
          leads: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              status: true,
              source: true,
              projectType: true,
              convertedAt: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
          },
        },
      }),
      this.prisma.activityLog.findMany({
        where: { entityType: 'Client', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: TIMELINE_LIMIT,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);

    if (!client) {
      throw new NotFoundException('Client not found');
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
      ...client.notes.map((note) => ({
        id: `note:${note.id}`,
        kind: 'note' as const,
        action: 'client.note_added',
        body: note.body,
        actor: note.author,
        metadata: null,
        createdAt: note.createdAt,
      })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    return { ...client, timeline };
  }

  async create(dto: CreateClientDto, actorId: string) {
    const email = dto.email.trim().toLowerCase();

    await this.assertEmailAvailable(email);

    return this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          name: dto.name.trim(),
          company: dto.company?.trim() || null,
          email,
          phone: dto.phone?.trim() || null,
          website: dto.website?.trim() || null,
          source: dto.source ?? 'OTHER',
        },
      });

      await tx.clientContact.create({
        data: {
          clientId: client.id,
          name: client.name,
          email: client.email,
          phone: client.phone,
          isPrimary: true,
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'client.created',
          entityType: 'Client',
          entityId: client.id,
          actorId,
          metadata: { source: client.source },
        },
      });

      return client;
    });
  }

  async update(id: string, dto: UpdateClientDto, actorId: string) {
    const client = await this.requireClient(id);
    const data: Prisma.ClientUpdateInput = {};

    if (dto.name !== undefined) {
      data.name = dto.name.trim();
    }

    if (dto.company !== undefined) {
      data.company = dto.company?.trim() || null;
    }

    if (dto.email !== undefined) {
      const email = dto.email.trim().toLowerCase();

      if (email !== client.email) {
        await this.assertEmailAvailable(email, id);
      }

      data.email = email;
    }

    if (dto.phone !== undefined) {
      data.phone = dto.phone?.trim() || null;
    }

    if (dto.website !== undefined) {
      data.website = dto.website?.trim() || null;
    }

    if (dto.status !== undefined) {
      data.status = dto.status;
    }

    const changes = collectChanges(client, data);

    if (Object.keys(changes).length === 0) {
      return this.getById(id);
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.client.update({ where: { id }, data });

      await tx.activityLog.create({
        data: {
          action: 'client.updated',
          entityType: 'Client',
          entityId: id,
          actorId,
          metadata: { changes } as Prisma.InputJsonValue,
        },
      });

      return updated;
    });
  }

  async remove(id: string, actorId: string) {
    const client = await this.requireClient(id);

    await this.prisma.$transaction(async (tx) => {
      await tx.client.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.activityLog.create({
        data: {
          action: 'client.archived',
          entityType: 'Client',
          entityId: id,
          actorId,
          metadata: { name: client.name, email: client.email },
        },
      });
    });

    return { id, deleted: true };
  }

  // -------------------------------------------------------------- contacts

  async addContact(clientId: string, dto: CreateClientContactDto, actorId: string) {
    await this.requireClient(clientId);

    const existing = await this.prisma.clientContact.count({ where: { clientId } });
    const isPrimary = dto.isPrimary ?? existing === 0;

    return this.prisma.$transaction(async (tx) => {
      if (isPrimary) {
        await tx.clientContact.updateMany({
          where: { clientId, isPrimary: true },
          data: { isPrimary: false },
        });
      }

      const contact = await tx.clientContact.create({
        data: {
          clientId,
          name: dto.name.trim(),
          email: dto.email?.trim().toLowerCase() || null,
          phone: dto.phone?.trim() || null,
          role: dto.role?.trim() || null,
          isPrimary,
        },
        select: CONTACT_SELECT,
      });

      await tx.activityLog.create({
        data: {
          action: 'client.contact_added',
          entityType: 'Client',
          entityId: clientId,
          actorId,
          metadata: { contactId: contact.id, name: contact.name },
        },
      });

      return contact;
    });
  }

  async updateContact(
    clientId: string,
    contactId: string,
    dto: UpdateClientContactDto,
    actorId: string,
  ) {
    await this.requireClient(clientId);
    const contact = await this.requireContact(clientId, contactId);

    const data: Prisma.ClientContactUpdateInput = {};

    if (dto.name !== undefined) {
      data.name = dto.name.trim();
    }

    if (dto.email !== undefined) {
      data.email = dto.email?.trim().toLowerCase() || null;
    }

    if (dto.phone !== undefined) {
      data.phone = dto.phone?.trim() || null;
    }

    if (dto.role !== undefined) {
      data.role = dto.role?.trim() || null;
    }

    if (dto.isPrimary !== undefined) {
      data.isPrimary = dto.isPrimary;
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary === true) {
        await tx.clientContact.updateMany({
          where: { clientId, isPrimary: true, id: { not: contactId } },
          data: { isPrimary: false },
        });
      }

      if (dto.isPrimary === false && contact.isPrimary) {
        const another = await tx.clientContact.findFirst({
          where: { clientId, id: { not: contactId } },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });

        if (another) {
          await tx.clientContact.update({
            where: { id: another.id },
            data: { isPrimary: true },
          });
        }
      }

      const updated = await tx.clientContact.update({
        where: { id: contactId },
        data,
        select: CONTACT_SELECT,
      });

      await tx.activityLog.create({
        data: {
          action: 'client.contact_updated',
          entityType: 'Client',
          entityId: clientId,
          actorId,
          metadata: { contactId, name: updated.name },
        },
      });

      return updated;
    });
  }

  async removeContact(clientId: string, contactId: string, actorId: string) {
    await this.requireClient(clientId);
    const contact = await this.requireContact(clientId, contactId);

    await this.prisma.$transaction(async (tx) => {
      await tx.clientContact.delete({ where: { id: contactId } });

      if (contact.isPrimary) {
        const next = await tx.clientContact.findFirst({
          where: { clientId },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });

        if (next) {
          await tx.clientContact.update({ where: { id: next.id }, data: { isPrimary: true } });
        }
      }

      await tx.activityLog.create({
        data: {
          action: 'client.contact_removed',
          entityType: 'Client',
          entityId: clientId,
          actorId,
          metadata: { contactId, name: contact.name },
        },
      });
    });

    return { id: contactId, deleted: true };
  }

  // ----------------------------------------------------------------- notes

  async addNote(clientId: string, dto: CreateClientNoteDto, actorId: string) {
    await this.requireClient(clientId);

    return this.prisma.$transaction(async (tx) => {
      const note = await tx.clientNote.create({
        data: { clientId, body: dto.body.trim(), authorId: actorId },
        include: { author: { select: { id: true, name: true } } },
      });

      await tx.activityLog.create({
        data: {
          action: 'client.note_added',
          entityType: 'Client',
          entityId: clientId,
          actorId,
          metadata: { noteId: note.id },
        },
      });

      return note;
    });
  }

  // --------------------------------------------------------------- helpers

  private async requireClient(id: string) {
    const client = await this.prisma.client.findFirst({ where: { id, deletedAt: null } });

    if (!client) {
      throw new NotFoundException('Client not found');
    }

    return client;
  }

  private async requireContact(clientId: string, contactId: string) {
    const contact = await this.prisma.clientContact.findFirst({
      where: { id: contactId, clientId },
    });

    if (!contact) {
      throw new NotFoundException('Contact not found');
    }

    return contact;
  }

  private async assertEmailAvailable(email: string, exceptId?: string) {
    const existing = await this.prisma.client.findFirst({
      where: {
        email,
        deletedAt: null,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true, name: true, company: true, email: true, status: true },
    });

    if (existing) {
      throw new ConflictException({
        message: 'A client with this email already exists',
        details: { reason: 'duplicate_email', client: existing },
      });
    }
  }
}

function collectChanges(
  before: Record<string, unknown>,
  data: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};

  for (const [key, value] of Object.entries(data)) {
    if (before[key] !== value) {
      changes[key] = { from: before[key] ?? null, to: value };
    }
  }

  return changes;
}

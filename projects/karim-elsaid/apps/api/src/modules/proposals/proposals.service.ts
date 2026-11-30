import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { computeDocumentTotals } from '../../common/utils/document-totals.js';
import { nextDocumentNumber } from '../../common/utils/document-sequence.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  AcceptProposalDto,
  CreateProposalDto,
  ListProposalsQueryDto,
  SendProposalDto,
  UpdateProposalDto,
} from './dto/proposal.dto.js';

const TIMELINE_LIMIT = 100;
const DEFAULT_VALIDITY_DAYS = 30;

const PROPOSAL_LIST_INCLUDE = {
  client: { select: { id: true, name: true, company: true, email: true } },
  lead: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, status: true } },
  _count: { select: { items: true } },
} satisfies Prisma.ProposalInclude;

const PROPOSAL_DETAIL_INCLUDE = {
  client: {
    select: { id: true, name: true, company: true, email: true, phone: true, website: true },
  },
  lead: { select: { id: true, name: true, email: true, status: true } },
  createdBy: { select: { id: true, name: true } },
  items: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  project: { select: { id: true, code: true, status: true, dueAt: true } },
} satisfies Prisma.ProposalInclude;

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(query: ListProposalsQueryDto) {
    await this.expireStale();

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();

    const where: Prisma.ProposalWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(search
        ? {
            OR: [
              { number: { contains: search, mode: 'insensitive' } },
              { titleAr: { contains: search, mode: 'insensitive' } },
              { titleEn: { contains: search, mode: 'insensitive' } },
              { client: { name: { contains: search, mode: 'insensitive' } } },
              { client: { company: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.proposal.count({ where }),
      this.prisma.proposal.findMany({
        where,
        include: PROPOSAL_LIST_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const items = rows.map(({ _count, ...proposal }) => ({
      ...proposal,
      itemsCount: _count.items,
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
    await this.expireStale();

    const [proposal, activity] = await Promise.all([
      this.prisma.proposal.findFirst({
        where: { id, deletedAt: null },
        include: PROPOSAL_DETAIL_INCLUDE,
      }),
      this.prisma.activityLog.findMany({
        where: { entityType: 'Proposal', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: TIMELINE_LIMIT,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);

    if (!proposal) {
      throw new NotFoundException('Proposal not found');
    }

    return {
      ...proposal,
      timeline: activity.map((entry) => ({
        id: entry.id,
        action: entry.action,
        metadata: entry.metadata,
        actor: entry.actor,
        createdAt: entry.createdAt,
      })),
    };
  }

  async create(dto: CreateProposalDto, actorId: string) {
    await this.requireClient(dto.clientId);
    if (dto.leadId) {
      await this.requireLeadForClient(dto.leadId, dto.clientId);
    }

    const totals = computeDocumentTotals(dto.items, dto.discountMinor ?? 0, dto.taxRateBps ?? 0);
    const validUntil = dto.validUntil ? parseFutureDate(dto.validUntil, 'validUntil') : null;

    const proposal = await this.prisma.$transaction(async (tx) => {
      const number = await nextDocumentNumber(tx, 'proposal', 'PR');

      const created = await tx.proposal.create({
        data: {
          number,
          clientId: dto.clientId,
          leadId: dto.leadId ?? null,
          titleAr: dto.titleAr,
          titleEn: dto.titleEn,
          summaryAr: dto.summaryAr ?? null,
          summaryEn: dto.summaryEn ?? null,
          termsAr: dto.termsAr ?? null,
          termsEn: dto.termsEn ?? null,
          currency: dto.currency ?? 'EGP',
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxRateBps: totals.taxRateBps,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          validUntil,
          createdById: actorId,
          items: { create: totals.items },
        },
        include: PROPOSAL_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'proposal.created',
          entityType: 'Proposal',
          entityId: created.id,
          actorId,
          metadata: {
            number: created.number,
            totalMinor: created.totalMinor.toString(),
            currency: created.currency,
          },
        },
      });

      return created;
    });

    return proposal;
  }

  async update(id: string, dto: UpdateProposalDto, actorId: string) {
    const existing = await this.requireProposal(id);

    if (existing.status !== 'DRAFT') {
      throw new ConflictException('Only draft proposals can be edited');
    }

    if (dto.leadId) {
      await this.requireLeadForClient(dto.leadId, existing.clientId);
    }

    const items =
      dto.items ??
      existing.items.map((item) => ({
        descriptionAr: item.descriptionAr,
        descriptionEn: item.descriptionEn,
        quantity: item.quantity,
        unitPriceMinor: Number(item.unitPriceMinor),
        sortOrder: item.sortOrder,
      }));

    const totals = computeDocumentTotals(
      items,
      dto.discountMinor ?? Number(existing.discountMinor),
      dto.taxRateBps ?? existing.taxRateBps,
    );

    const validUntil =
      dto.validUntil === undefined
        ? undefined
        : dto.validUntil === null
          ? null
          : parseFutureDate(dto.validUntil, 'validUntil');

    const proposal = await this.prisma.$transaction(async (tx) => {
      if (dto.items) {
        await tx.proposalItem.deleteMany({ where: { proposalId: id } });
      }

      const updated = await tx.proposal.update({
        where: { id },
        data: {
          ...(dto.leadId !== undefined ? { leadId: dto.leadId } : {}),
          ...(dto.titleAr !== undefined ? { titleAr: dto.titleAr } : {}),
          ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
          ...(dto.summaryAr !== undefined ? { summaryAr: dto.summaryAr } : {}),
          ...(dto.summaryEn !== undefined ? { summaryEn: dto.summaryEn } : {}),
          ...(dto.termsAr !== undefined ? { termsAr: dto.termsAr } : {}),
          ...(dto.termsEn !== undefined ? { termsEn: dto.termsEn } : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
          ...(validUntil !== undefined ? { validUntil } : {}),
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxRateBps: totals.taxRateBps,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          ...(dto.items ? { items: { create: totals.items } } : {}),
        },
        include: PROPOSAL_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'proposal.updated',
          entityType: 'Proposal',
          entityId: id,
          actorId,
          metadata: {
            number: updated.number,
            totalMinor: updated.totalMinor.toString(),
            itemsReplaced: Boolean(dto.items),
          },
        },
      });

      return updated;
    });

    return proposal;
  }

  async send(id: string, dto: SendProposalDto, actorId: string) {
    const existing = await this.requireProposal(id);

    if (existing.status !== 'DRAFT' && existing.status !== 'SENT') {
      throw new ConflictException('Only draft or sent proposals can be shared');
    }

    const now = new Date();
    const requestedValidity = dto.validUntil ? parseFutureDate(dto.validUntil, 'validUntil') : null;

    const validUntil =
      requestedValidity ??
      (existing.validUntil && existing.validUntil.getTime() > now.getTime()
        ? existing.validUntil
        : addDays(now, DEFAULT_VALIDITY_DAYS));

    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);

    const proposal = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.proposal.update({
        where: { id },
        data: {
          status: 'SENT',
          sentAt: now,
          validUntil,
          publicTokenHash: tokenHash,
          publicTokenExpiresAt: validUntil,
          expiredAt: null,
          rejectedAt: null,
        },
        include: PROPOSAL_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: existing.status === 'SENT' ? 'proposal.resent' : 'proposal.sent',
          entityType: 'Proposal',
          entityId: id,
          actorId,
          metadata: {
            number: updated.number,
            validUntil: validUntil.toISOString(),
          },
        },
      });

      return updated;
    });

    return {
      proposal,
      publicToken: token,
      publicUrl: this.buildPublicUrl(token),
      validUntil,
    };
  }

  async reject(id: string, actorId: string) {
    const existing = await this.requireProposal(id);

    if (existing.status !== 'SENT') {
      throw new ConflictException('Only sent proposals can be rejected');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.proposal.update({
        where: { id },
        data: {
          status: 'REJECTED',
          rejectedAt: new Date(),
        },
        include: PROPOSAL_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'proposal.rejected',
          entityType: 'Proposal',
          entityId: id,
          actorId,
          metadata: { number: updated.number },
        },
      });

      return updated;
    });
  }

  async remove(id: string, actorId: string) {
    const existing = await this.requireProposal(id);

    if (existing.status === 'ACCEPTED') {
      throw new ConflictException('Accepted proposals cannot be deleted');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.proposal.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          publicTokenHash: null,
          publicTokenExpiresAt: null,
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'proposal.deleted',
          entityType: 'Proposal',
          entityId: id,
          actorId,
          metadata: { number: existing.number, status: existing.status },
        },
      });
    });

    return { id, deleted: true };
  }

  async convert(id: string, actorId: string) {
    const existing = await this.requireProposal(id);

    if (existing.status !== 'ACCEPTED') {
      throw new ConflictException('Only accepted proposals can become a project');
    }

    const project = await this.prisma.$transaction(async (tx) => {
      const alreadyLinked = await tx.deliveryProject.findUnique({
        where: { proposalId: id },
        select: { id: true, deletedAt: true },
      });

      if (alreadyLinked) {
        throw new ConflictException({
          message: 'This proposal is already linked to a project',
          details: { reason: 'project_exists', projectId: alreadyLinked.id },
        });
      }

      const code = await nextDocumentNumber(tx, 'delivery-project', 'PRJ');

      const created = await tx.deliveryProject.create({
        data: {
          code,
          proposalId: id,
          clientId: existing.clientId,
          nameAr: existing.titleAr,
          nameEn: existing.titleEn,
          descriptionAr: existing.summaryAr,
          descriptionEn: existing.summaryEn,
          status: 'PLANNED',
          budgetMinor: existing.totalMinor,
          currency: existing.currency,
        },
        include: {
          client: { select: { id: true, name: true, company: true } },
          proposal: { select: { id: true, number: true } },
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'proposal.project_created',
          entityType: 'Proposal',
          entityId: id,
          actorId,
          metadata: { number: existing.number, projectId: created.id, code: created.code },
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'project.created',
          entityType: 'DeliveryProject',
          entityId: created.id,
          actorId,
          metadata: { code: created.code, proposalNumber: existing.number },
        },
      });

      return created;
    });

    return project;
  }

  // ------------------------------------------------------------------ public

  async viewPublic(token: string) {
    const proposal = await this.requirePublicProposal(token);

    return publicView(proposal);
  }

  async acceptPublic(token: string, dto: AcceptProposalDto, context: { ipAddress?: string }) {
    const proposal = await this.requirePublicProposal(token);

    if (proposal.status === 'ACCEPTED') {
      return publicView(proposal);
    }

    if (proposal.status !== 'SENT') {
      throw new ConflictException('This proposal can no longer be accepted');
    }

    const acceptedAt = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.proposal.updateMany({
        where: { id: proposal.id, status: 'SENT' },
        data: {
          status: 'ACCEPTED',
          acceptedAt,
          acceptedByName: dto.acceptedByName.trim(),
          acceptanceIpAddress: context.ipAddress ?? null,
        },
      });

      if (result.count === 0) {
        const current = await tx.proposal.findUnique({
          where: { id: proposal.id },
          include: PROPOSAL_DETAIL_INCLUDE,
        });

        if (!current) {
          throw new NotFoundException('Proposal not found');
        }

        if (current.status === 'ACCEPTED') {
          return current;
        }

        throw new ConflictException('This proposal can no longer be accepted');
      }

      const current = await tx.proposal.findUniqueOrThrow({
        where: { id: proposal.id },
        include: PROPOSAL_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'proposal.accepted',
          entityType: 'Proposal',
          entityId: proposal.id,
          actorId: null,
          metadata: {
            number: current.number,
            acceptedByName: current.acceptedByName,
            ipAddress: context.ipAddress ?? null,
          },
        },
      });

      return current;
    });

    await this.notifications.notify({
      type: 'PROPOSAL_ACCEPTED',
      titleAr: 'تم قبول عرض سعر',
      titleEn: 'Proposal accepted',
      bodyAr: `${updated.number} — ${updated.acceptedByName ?? ''}`.trim(),
      bodyEn: `${updated.number} — ${updated.acceptedByName ?? ''}`.trim(),
      link: `/admin/proposals/${updated.id}`,
      metadata: { proposalId: updated.id, number: updated.number },
    });

    return publicView(updated);
  }

  // ---------------------------------------------------------------- helpers

  private async requireProposal(id: string) {
    const proposal = await this.prisma.proposal.findFirst({
      where: { id, deletedAt: null },
      include: { items: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
    });

    if (!proposal) {
      throw new NotFoundException('Proposal not found');
    }

    return proposal;
  }

  private async requireClient(id: string) {
    const client = await this.prisma.client.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });

    if (!client) {
      throw new NotFoundException('Client not found');
    }
  }

  private async requireLeadForClient(leadId: string, clientId: string) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { id: true, clientId: true },
    });

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    if (lead.clientId && lead.clientId !== clientId) {
      throw new BadRequestException('The lead belongs to a different client');
    }
  }

  private async requirePublicProposal(token: string) {
    if (!token || token.length < 20) {
      throw new NotFoundException('Proposal link is invalid');
    }

    const hash = hashToken(token);
    const proposal = await this.prisma.proposal.findFirst({
      where: { publicTokenHash: hash, deletedAt: null },
      include: PROPOSAL_DETAIL_INCLUDE,
    });

    if (!proposal) {
      throw new NotFoundException('Proposal link is invalid or has been revoked');
    }

    if (proposal.status === 'ACCEPTED') {
      return proposal;
    }

    if (proposal.status === 'DRAFT') {
      throw new NotFoundException('Proposal link is invalid or has been revoked');
    }

    if (proposal.status === 'REJECTED' || proposal.status === 'EXPIRED') {
      throw new GoneException('This proposal is no longer available');
    }

    const now = Date.now();
    const expired =
      (proposal.publicTokenExpiresAt !== null && proposal.publicTokenExpiresAt.getTime() <= now) ||
      (proposal.validUntil !== null && proposal.validUntil.getTime() <= now);

    if (expired) {
      await this.prisma.$transaction(async (tx) => {
        await tx.proposal.updateMany({
          where: { id: proposal.id, status: 'SENT' },
          data: { status: 'EXPIRED', expiredAt: new Date() },
        });

        await tx.activityLog.create({
          data: {
            action: 'proposal.expired',
            entityType: 'Proposal',
            entityId: proposal.id,
            actorId: null,
            metadata: { number: proposal.number },
          },
        });
      });

      throw new GoneException('This proposal has expired');
    }

    return proposal;
  }

  private async expireStale() {
    const stale = await this.prisma.proposal.findMany({
      where: {
        status: 'SENT',
        deletedAt: null,
        OR: [
          { validUntil: { not: null, lte: new Date() } },
          { publicTokenExpiresAt: { not: null, lte: new Date() } },
        ],
      },
      select: { id: true, number: true },
      take: 200,
    });

    if (!stale.length) {
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      for (const proposal of stale) {
        await tx.proposal.updateMany({
          where: { id: proposal.id, status: 'SENT' },
          data: { status: 'EXPIRED', expiredAt: new Date() },
        });

        await tx.activityLog.create({
          data: {
            action: 'proposal.expired',
            entityType: 'Proposal',
            entityId: proposal.id,
            actorId: null,
            metadata: { number: proposal.number },
          },
        });
      }
    });
  }

  private buildPublicUrl(token: string) {
    const base = (this.config.get<string>('PUBLIC_SITE_URL') ?? 'http://localhost:4300').replace(
      /\/$/,
      '',
    );

    return `${base}/proposal/${token}`;
  }
}

function parseFutureDate(value: string, field: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be a valid date`);
  }

  if (date.getTime() <= Date.now()) {
    throw new BadRequestException(`${field} must be in the future`);
  }

  return date;
}

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function publicView(
  proposal: Prisma.ProposalGetPayload<{ include: typeof PROPOSAL_DETAIL_INCLUDE }>,
) {
  return {
    number: proposal.number,
    status: proposal.status,
    titleAr: proposal.titleAr,
    titleEn: proposal.titleEn,
    summaryAr: proposal.summaryAr,
    summaryEn: proposal.summaryEn,
    termsAr: proposal.termsAr,
    termsEn: proposal.termsEn,
    currency: proposal.currency,
    subtotalMinor: proposal.subtotalMinor,
    discountMinor: proposal.discountMinor,
    taxRateBps: proposal.taxRateBps,
    taxMinor: proposal.taxMinor,
    totalMinor: proposal.totalMinor,
    validUntil: proposal.validUntil,
    sentAt: proposal.sentAt,
    acceptedAt: proposal.acceptedAt,
    acceptedByName: proposal.acceptedByName,
    client: {
      name: proposal.client.name,
      company: proposal.client.company,
    },
    items: proposal.items.map((item) => ({
      id: item.id,
      descriptionAr: item.descriptionAr,
      descriptionEn: item.descriptionEn,
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor,
      totalMinor: item.totalMinor,
    })),
  };
}

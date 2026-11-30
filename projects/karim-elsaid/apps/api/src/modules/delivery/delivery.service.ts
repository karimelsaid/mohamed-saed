import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CreateMilestoneDto,
  CreateProjectFileDto,
  ListDeliveryProjectsQueryDto,
  UpdateDeliveryProjectDto,
  UpdateMilestoneDto,
} from './dto/delivery.dto.js';

const TIMELINE_LIMIT = 100;

const DELIVERY_DETAIL_INCLUDE = {
  client: { select: { id: true, name: true, company: true, email: true, phone: true } },
  proposal: {
    select: { id: true, number: true, status: true, totalMinor: true, currency: true },
  },
  milestones: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
  files: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.DeliveryProjectInclude;

@Injectable()
export class DeliveryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListDeliveryProjectsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();

    const where: Prisma.DeliveryProjectWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(search
        ? {
            OR: [
              { code: { contains: search, mode: 'insensitive' } },
              { nameAr: { contains: search, mode: 'insensitive' } },
              { nameEn: { contains: search, mode: 'insensitive' } },
              { client: { name: { contains: search, mode: 'insensitive' } } },
              { client: { company: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.deliveryProject.count({ where }),
      this.prisma.deliveryProject.findMany({
        where,
        include: {
          client: { select: { id: true, name: true, company: true } },
          proposal: { select: { id: true, number: true } },
          _count: { select: { milestones: true, files: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const items = rows.map(({ _count, ...project }) => ({
      ...project,
      milestonesCount: _count.milestones,
      filesCount: _count.files,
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
    const [project, activity] = await Promise.all([
      this.prisma.deliveryProject.findFirst({
        where: { id, deletedAt: null },
        include: DELIVERY_DETAIL_INCLUDE,
      }),
      this.prisma.activityLog.findMany({
        where: { entityType: 'DeliveryProject', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: TIMELINE_LIMIT,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return {
      ...project,
      timeline: activity.map((entry) => ({
        id: entry.id,
        action: entry.action,
        metadata: entry.metadata,
        actor: entry.actor,
        createdAt: entry.createdAt,
      })),
    };
  }

  async update(id: string, dto: UpdateDeliveryProjectDto, actorId: string) {
    const existing = await this.requireProject(id);

    const data: Prisma.DeliveryProjectUncheckedUpdateInput = {};

    if (dto.nameAr !== undefined) data.nameAr = dto.nameAr;
    if (dto.nameEn !== undefined) data.nameEn = dto.nameEn;
    if (dto.descriptionAr !== undefined) data.descriptionAr = dto.descriptionAr;
    if (dto.descriptionEn !== undefined) data.descriptionEn = dto.descriptionEn;
    if (dto.currency !== undefined) data.currency = dto.currency;
    if (dto.budgetMinor !== undefined) {
      data.budgetMinor = dto.budgetMinor === null ? null : BigInt(dto.budgetMinor);
    }
    if (dto.startAt !== undefined) data.startAt = dto.startAt ? new Date(dto.startAt) : null;
    if (dto.dueAt !== undefined) data.dueAt = dto.dueAt ? new Date(dto.dueAt) : null;

    if (dto.status !== undefined) {
      data.status = dto.status;
      if (dto.status === 'COMPLETED') {
        data.completedAt = dto.completedAt
          ? new Date(dto.completedAt)
          : (existing.completedAt ?? new Date());
      } else if (dto.completedAt !== undefined) {
        data.completedAt = dto.completedAt ? new Date(dto.completedAt) : null;
      } else {
        data.completedAt = null;
      }
    } else if (dto.completedAt !== undefined) {
      data.completedAt = dto.completedAt ? new Date(dto.completedAt) : null;
    }

    const project = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.deliveryProject.update({
        where: { id },
        data,
        include: DELIVERY_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'project.updated',
          entityType: 'DeliveryProject',
          entityId: id,
          actorId,
          metadata: {
            before: serializeProject(existing),
            after: serializeProject(updated),
          },
        },
      });

      return updated;
    });

    return project;
  }

  async remove(id: string, actorId: string) {
    const project = await this.requireProject(id);

    await this.prisma.$transaction(async (tx) => {
      await tx.deliveryProject.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await tx.activityLog.create({
        data: {
          action: 'project.archived',
          entityType: 'DeliveryProject',
          entityId: id,
          actorId,
          metadata: { code: project.code },
        },
      });
    });

    return { id, deleted: true };
  }

  // ------------------------------------------------------------- milestones

  async addMilestone(projectId: string, dto: CreateMilestoneDto, actorId: string) {
    await this.requireProject(projectId);

    return this.prisma.$transaction(async (tx) => {
      const milestone = await tx.projectMilestone.create({
        data: {
          projectId,
          titleAr: dto.titleAr,
          titleEn: dto.titleEn,
          status: dto.status ?? 'PENDING',
          dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
          completedAt:
            dto.completedAt !== undefined && dto.completedAt
              ? new Date(dto.completedAt)
              : dto.status === 'COMPLETED'
                ? new Date()
                : null,
          sortOrder: dto.sortOrder ?? 0,
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'project.milestone_added',
          entityType: 'DeliveryProject',
          entityId: projectId,
          actorId,
          metadata: { milestoneId: milestone.id, title: milestone.titleEn },
        },
      });

      return milestone;
    });
  }

  async updateMilestone(
    projectId: string,
    milestoneId: string,
    dto: UpdateMilestoneDto,
    actorId: string,
  ) {
    await this.requireProject(projectId);
    const existing = await this.requireMilestone(projectId, milestoneId);

    const data: Prisma.ProjectMilestoneUncheckedUpdateInput = {};

    if (dto.titleAr !== undefined) data.titleAr = dto.titleAr;
    if (dto.titleEn !== undefined) data.titleEn = dto.titleEn;
    if (dto.dueAt !== undefined) data.dueAt = dto.dueAt ? new Date(dto.dueAt) : null;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;

    if (dto.status !== undefined) {
      data.status = dto.status;
      if (dto.status === 'COMPLETED') {
        data.completedAt = dto.completedAt
          ? new Date(dto.completedAt)
          : (existing.completedAt ?? new Date());
      } else if (dto.completedAt !== undefined) {
        data.completedAt = dto.completedAt ? new Date(dto.completedAt) : null;
      } else {
        data.completedAt = null;
      }
    } else if (dto.completedAt !== undefined) {
      data.completedAt = dto.completedAt ? new Date(dto.completedAt) : null;
    }

    return this.prisma.$transaction(async (tx) => {
      const milestone = await tx.projectMilestone.update({
        where: { id: milestoneId },
        data,
      });

      await tx.activityLog.create({
        data: {
          action: 'project.milestone_updated',
          entityType: 'DeliveryProject',
          entityId: projectId,
          actorId,
          metadata: { milestoneId, status: milestone.status },
        },
      });

      return milestone;
    });
  }

  async removeMilestone(projectId: string, milestoneId: string, actorId: string) {
    await this.requireProject(projectId);
    const milestone = await this.requireMilestone(projectId, milestoneId);

    await this.prisma.$transaction(async (tx) => {
      await tx.projectMilestone.delete({ where: { id: milestoneId } });
      await tx.activityLog.create({
        data: {
          action: 'project.milestone_removed',
          entityType: 'DeliveryProject',
          entityId: projectId,
          actorId,
          metadata: { milestoneId, title: milestone.titleEn },
        },
      });
    });

    return { id: milestoneId, deleted: true };
  }

  // ------------------------------------------------------------------ files

  async addFile(projectId: string, dto: CreateProjectFileDto, actorId: string) {
    await this.requireProject(projectId);

    return this.prisma.$transaction(async (tx) => {
      const file = await tx.projectFile.create({
        data: {
          projectId,
          labelAr: dto.labelAr,
          labelEn: dto.labelEn,
          url: dto.url,
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'project.file_added',
          entityType: 'DeliveryProject',
          entityId: projectId,
          actorId,
          metadata: { fileId: file.id, url: file.url },
        },
      });

      return file;
    });
  }

  async removeFile(projectId: string, fileId: string, actorId: string) {
    await this.requireProject(projectId);
    const file = await this.prisma.projectFile.findFirst({ where: { id: fileId, projectId } });

    if (!file) {
      throw new NotFoundException('File not found');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.projectFile.delete({ where: { id: fileId } });
      await tx.activityLog.create({
        data: {
          action: 'project.file_removed',
          entityType: 'DeliveryProject',
          entityId: projectId,
          actorId,
          metadata: { fileId, url: file.url },
        },
      });
    });

    return { id: fileId, deleted: true };
  }

  // ---------------------------------------------------------------- helpers

  private async requireProject(id: string) {
    const project = await this.prisma.deliveryProject.findFirst({
      where: { id, deletedAt: null },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return project;
  }

  private async requireMilestone(projectId: string, milestoneId: string) {
    const milestone = await this.prisma.projectMilestone.findFirst({
      where: { id: milestoneId, projectId },
    });

    if (!milestone) {
      throw new NotFoundException('Milestone not found');
    }

    return milestone;
  }
}

function serializeProject(project: {
  status: string;
  startAt: Date | null;
  dueAt: Date | null;
  completedAt: Date | null;
  budgetMinor: bigint | null;
  currency: string;
}) {
  return {
    status: project.status,
    startAt: project.startAt?.toISOString() ?? null,
    dueAt: project.dueAt?.toISOString() ?? null,
    completedAt: project.completedAt?.toISOString() ?? null,
    budgetMinor: project.budgetMinor?.toString() ?? null,
    currency: project.currency,
  };
}

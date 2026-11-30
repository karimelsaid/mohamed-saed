import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreatePricingPlanDto, UpdatePricingPlanDto } from './dto/pricing-plan.dto.js';
import { CreateProjectDto, UpdateProjectDto } from './dto/project.dto.js';
import { CreateServiceDto, UpdateServiceDto } from './dto/service.dto.js';
import { UpdateSiteProfileDto } from './dto/site-profile.dto.js';
import { CreateTestimonialDto, UpdateTestimonialDto } from './dto/testimonial.dto.js';

const PUBLIC_PROJECT_INCLUDE = {
  images: { orderBy: { sortOrder: 'asc' as const } },
};

@Injectable()
export class ContentService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- public

  async getSiteProfile() {
    const profile = await this.prisma.siteProfile.findUnique({ where: { id: 'main' } });

    if (!profile) {
      throw new NotFoundException('Site profile is not configured. Run the database seed.');
    }

    return profile;
  }

  listProjects(featuredOnly = false) {
    return this.prisma.project.findMany({
      where: {
        isPublished: true,
        deletedAt: null,
        ...(featuredOnly ? { featured: true } : {}),
      },
      include: PUBLIC_PROJECT_INCLUDE,
      orderBy: [{ featured: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async getProjectBySlug(slug: string) {
    const project = await this.prisma.project.findFirst({
      where: { slug, isPublished: true, deletedAt: null },
      include: PUBLIC_PROJECT_INCLUDE,
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return project;
  }

  listServices() {
    return this.prisma.service.findMany({
      where: { isPublished: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  listPricingPlans() {
    return this.prisma.pricingPlan.findMany({
      where: { isPublished: true, deletedAt: null },
      include: { features: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  listTestimonials() {
    return this.prisma.testimonial.findMany({
      where: { isPublished: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  // ----------------------------------------------------------------- admin

  listAllProjects() {
    return this.prisma.project.findMany({
      where: { deletedAt: null },
      include: PUBLIC_PROJECT_INCLUDE,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async createProject(dto: CreateProjectDto, actorId: string) {
    try {
      const project = await this.prisma.project.create({
        data: {
          ...dto,
          technologies: dto.technologies ?? [],
          featured: dto.featured ?? false,
          isPublished: dto.isPublished ?? false,
          sortOrder: dto.sortOrder ?? 0,
        },
      });

      await this.audit(
        'content.project_created',
        'Project',
        project.id,
        { slug: project.slug },
        actorId,
      );

      return project;
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async updateProject(id: string, dto: UpdateProjectDto, actorId: string) {
    await this.requireProject(id);

    try {
      const project = await this.prisma.project.update({ where: { id }, data: dto });
      await this.audit(
        'content.project_updated',
        'Project',
        project.id,
        { slug: project.slug },
        actorId,
      );

      return project;
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async deleteProject(id: string, actorId: string) {
    const project = await this.requireProject(id);

    await this.prisma.project.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit('content.project_deleted', 'Project', id, { slug: project.slug }, actorId);

    return { id, deleted: true };
  }

  listAllServices() {
    return this.prisma.service.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createService(dto: CreateServiceDto, actorId: string) {
    try {
      const service = await this.prisma.service.create({
        data: {
          ...dto,
          isPublished: dto.isPublished ?? false,
          sortOrder: dto.sortOrder ?? 0,
        },
      });

      await this.audit(
        'content.service_created',
        'Service',
        service.id,
        { slug: service.slug },
        actorId,
      );

      return service;
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async updateService(id: string, dto: UpdateServiceDto, actorId: string) {
    await this.requireService(id);

    try {
      const service = await this.prisma.service.update({ where: { id }, data: dto });
      await this.audit(
        'content.service_updated',
        'Service',
        service.id,
        { slug: service.slug },
        actorId,
      );

      return service;
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async deleteService(id: string, actorId: string) {
    const service = await this.requireService(id);

    await this.prisma.service.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit('content.service_deleted', 'Service', id, { slug: service.slug }, actorId);

    return { id, deleted: true };
  }

  listAllPricingPlans() {
    return this.prisma.pricingPlan.findMany({
      where: { deletedAt: null },
      include: { features: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createPricingPlan(dto: CreatePricingPlanDto, actorId: string) {
    try {
      const plan = await this.prisma.pricingPlan.create({
        data: {
          slug: dto.slug,
          nameAr: dto.nameAr,
          nameEn: dto.nameEn,
          descriptionAr: dto.descriptionAr,
          descriptionEn: dto.descriptionEn,
          priceMinor:
            dto.priceMinor === undefined || dto.priceMinor === null ? null : BigInt(dto.priceMinor),
          currency: dto.currency ?? 'EGP',
          billingPeriod: dto.billingPeriod ?? 'ONE_OFF',
          isFeatured: dto.isFeatured ?? false,
          isPublished: dto.isPublished ?? false,
          sortOrder: dto.sortOrder ?? 0,
          features: {
            create: (dto.features ?? []).map((feature, index) => ({
              labelAr: feature.labelAr,
              labelEn: feature.labelEn,
              isIncluded: feature.isIncluded ?? true,
              sortOrder: feature.sortOrder ?? index + 1,
            })),
          },
        },
        include: { features: { orderBy: { sortOrder: 'asc' } } },
      });

      await this.audit(
        'content.pricing_created',
        'PricingPlan',
        plan.id,
        { slug: plan.slug },
        actorId,
      );

      return plan;
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async updatePricingPlan(id: string, dto: UpdatePricingPlanDto, actorId: string) {
    await this.requirePricingPlan(id);

    const { features, priceMinor, ...fields } = dto;

    try {
      const plan = await this.prisma.pricingPlan.update({
        where: { id },
        data: {
          ...fields,
          ...(priceMinor === undefined
            ? {}
            : { priceMinor: priceMinor === null ? null : BigInt(priceMinor) }),
          ...(features === undefined
            ? {}
            : {
                features: {
                  deleteMany: {},
                  create: features.map((feature, index) => ({
                    labelAr: feature.labelAr,
                    labelEn: feature.labelEn,
                    isIncluded: feature.isIncluded ?? true,
                    sortOrder: feature.sortOrder ?? index + 1,
                  })),
                },
              }),
        },
        include: { features: { orderBy: { sortOrder: 'asc' } } },
      });

      await this.audit(
        'content.pricing_updated',
        'PricingPlan',
        plan.id,
        { slug: plan.slug },
        actorId,
      );

      return plan;
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async deletePricingPlan(id: string, actorId: string) {
    const plan = await this.requirePricingPlan(id);

    await this.prisma.pricingPlan.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit('content.pricing_deleted', 'PricingPlan', id, { slug: plan.slug }, actorId);

    return { id, deleted: true };
  }

  listAllTestimonials() {
    return this.prisma.testimonial.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createTestimonial(dto: CreateTestimonialDto, actorId: string) {
    const testimonial = await this.prisma.testimonial.create({
      data: {
        ...dto,
        isPublished: dto.isPublished ?? false,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    await this.audit(
      'content.testimonial_created',
      'Testimonial',
      testimonial.id,
      {
        clientName: testimonial.clientName,
      },
      actorId,
    );

    return testimonial;
  }

  async updateTestimonial(id: string, dto: UpdateTestimonialDto, actorId: string) {
    await this.requireTestimonial(id);

    const testimonial = await this.prisma.testimonial.update({ where: { id }, data: dto });
    await this.audit(
      'content.testimonial_updated',
      'Testimonial',
      id,
      {
        clientName: testimonial.clientName,
      },
      actorId,
    );

    return testimonial;
  }

  async deleteTestimonial(id: string, actorId: string) {
    const testimonial = await this.requireTestimonial(id);

    await this.prisma.testimonial.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit(
      'content.testimonial_deleted',
      'Testimonial',
      id,
      {
        clientName: testimonial.clientName,
      },
      actorId,
    );

    return { id, deleted: true };
  }

  async updateSiteProfile(dto: UpdateSiteProfileDto, actorId: string) {
    await this.getSiteProfile();

    const profile = await this.prisma.siteProfile.update({
      where: { id: 'main' },
      data: {
        ...dto,
        socialLinks:
          dto.socialLinks === undefined
            ? undefined
            : dto.socialLinks === null
              ? Prisma.JsonNull
              : (dto.socialLinks as unknown as Prisma.InputJsonValue),
      },
    });

    await this.audit('content.site_updated', 'SiteProfile', profile.id, {}, actorId);

    return profile;
  }

  async counts() {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfTomorrow = new Date(startOfToday);
    startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);
    const openTaskStatuses = ['TODO', 'IN_PROGRESS', 'BLOCKED'] as const;

    const [
      projects,
      services,
      pricingPlans,
      testimonials,
      leads,
      newLeads,
      clients,
      wonLeads,
      proposals,
      openProposals,
      deliveryProjects,
      activeProjects,
      invoices,
      openInvoices,
      overdueInvoices,
      expenses,
      tasksOpen,
      tasksToday,
      tasksOverdue,
      articles,
      publishedArticles,
      drafts,
      scheduledArticles,
      media,
    ] = await Promise.all([
      this.prisma.project.count({ where: { deletedAt: null } }),
      this.prisma.service.count({ where: { deletedAt: null } }),
      this.prisma.pricingPlan.count({ where: { deletedAt: null } }),
      this.prisma.testimonial.count({ where: { deletedAt: null } }),
      this.prisma.lead.count(),
      this.prisma.lead.count({ where: { status: 'NEW' } }),
      this.prisma.client.count({ where: { deletedAt: null } }),
      this.prisma.lead.count({ where: { status: 'WON' } }),
      this.prisma.proposal.count({ where: { deletedAt: null } }),
      this.prisma.proposal.count({
        where: { status: { in: ['DRAFT', 'SENT'] }, deletedAt: null },
      }),
      this.prisma.deliveryProject.count({ where: { deletedAt: null } }),
      this.prisma.deliveryProject.count({
        where: { status: { in: ['PLANNED', 'ACTIVE', 'ON_HOLD'] }, deletedAt: null },
      }),
      this.prisma.invoice.count({ where: { deletedAt: null } }),
      this.prisma.invoice.count({
        where: { status: { in: ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] }, deletedAt: null },
      }),
      this.prisma.invoice.count({ where: { status: 'OVERDUE', deletedAt: null } }),
      this.prisma.expense.count({ where: { deletedAt: null } }),
      this.prisma.task.count({ where: { status: { in: [...openTaskStatuses] }, deletedAt: null } }),
      this.prisma.task.count({
        where: {
          status: { in: [...openTaskStatuses] },
          dueAt: { gte: startOfToday, lt: startOfTomorrow },
          deletedAt: null,
        },
      }),
      this.prisma.task.count({
        where: {
          status: { in: [...openTaskStatuses] },
          dueAt: { lt: startOfToday },
          deletedAt: null,
        },
      }),
      this.prisma.article.count({ where: { deletedAt: null } }),
      this.prisma.article.count({
        where: { status: 'PUBLISHED', publishedAt: { lte: new Date() }, deletedAt: null },
      }),
      this.prisma.article.count({ where: { status: 'DRAFT', deletedAt: null } }),
      this.prisma.article.count({ where: { status: 'SCHEDULED', deletedAt: null } }),
      this.prisma.media.count({ where: { deletedAt: null } }),
    ]);

    return {
      projects,
      services,
      pricingPlans,
      testimonials,
      leads,
      newLeads,
      clients,
      wonLeads,
      proposals,
      openProposals,
      deliveryProjects,
      activeProjects,
      invoices,
      openInvoices,
      overdueInvoices,
      expenses,
      tasksOpen,
      tasksToday,
      tasksOverdue,
      articles,
      publishedArticles,
      drafts,
      scheduledArticles,
      media,
    };
  }

  // --------------------------------------------------------------- helpers

  private async requireProject(id: string) {
    const project = await this.prisma.project.findFirst({ where: { id, deletedAt: null } });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return project;
  }

  private async requireService(id: string) {
    const service = await this.prisma.service.findFirst({ where: { id, deletedAt: null } });

    if (!service) {
      throw new NotFoundException('Service not found');
    }

    return service;
  }

  private async requirePricingPlan(id: string) {
    const plan = await this.prisma.pricingPlan.findFirst({ where: { id, deletedAt: null } });

    if (!plan) {
      throw new NotFoundException('Pricing plan not found');
    }

    return plan;
  }

  private async requireTestimonial(id: string) {
    const testimonial = await this.prisma.testimonial.findFirst({
      where: { id, deletedAt: null },
    });

    if (!testimonial) {
      throw new NotFoundException('Testimonial not found');
    }

    return testimonial;
  }

  private audit(
    action: string,
    entityType: string,
    entityId: string,
    metadata: Record<string, unknown>,
    actorId?: string,
  ) {
    return this.prisma.activityLog.create({
      data: {
        action,
        entityType,
        entityId,
        actorId: actorId ?? null,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }

  private handleWriteError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException('A record with this slug already exists');
      }

      if (error.code === 'P2025') {
        throw new NotFoundException('Record not found');
      }
    }

    throw error;
  }
}

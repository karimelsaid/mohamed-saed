import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CreateCategoryDto,
  CreateTagDto,
  UpdateCategoryDto,
  UpdateTagDto,
} from './dto/taxonomy.dto.js';

@Injectable()
export class TaxonomyService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------- categories

  async listCategories() {
    const categories = await this.prisma.articleCategory.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
      include: {
        _count: {
          select: { articles: { where: { deletedAt: null } } },
        },
      },
    });

    const published = await this.prisma.article.groupBy({
      by: ['categoryId'],
      where: { status: 'PUBLISHED', deletedAt: null, categoryId: { not: null } },
      _count: { _all: true },
    });
    const publishedByCategory = new Map(published.map((row) => [row.categoryId, row._count._all]));

    return categories.map(({ _count, ...category }) => ({
      ...category,
      articleCount: _count.articles,
      publishedCount: publishedByCategory.get(category.id) ?? 0,
    }));
  }

  async createCategory(dto: CreateCategoryDto, actorId: string) {
    try {
      const category = await this.prisma.articleCategory.create({
        data: {
          slug: dto.slug,
          nameAr: dto.nameAr,
          nameEn: dto.nameEn,
          descriptionAr: dto.descriptionAr ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          sortOrder: dto.sortOrder ?? 0,
          isActive: dto.isActive ?? true,
        },
      });

      await this.audit('article_category.created', category.id, { slug: category.slug }, actorId);

      return { ...category, articleCount: 0, publishedCount: 0 };
    } catch (error) {
      this.handleDuplicate(error, 'A category with this slug already exists');
    }
  }

  async updateCategory(id: string, dto: UpdateCategoryDto, actorId: string) {
    await this.requireCategory(id);

    try {
      const category = await this.prisma.articleCategory.update({
        where: { id },
        data: {
          ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
          ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.descriptionAr !== undefined ? { descriptionAr: dto.descriptionAr } : {}),
          ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });

      await this.audit('article_category.updated', id, { slug: category.slug }, actorId);

      return category;
    } catch (error) {
      this.handleDuplicate(error, 'A category with this slug already exists');
    }
  }

  async deleteCategory(id: string, actorId: string) {
    const category = await this.requireCategory(id);
    const usage = await this.prisma.article.count({ where: { categoryId: id, deletedAt: null } });

    if (usage > 0) {
      throw new ConflictException(
        `This category is used by ${usage} article(s). Move them first or deactivate the category.`,
      );
    }

    await this.prisma.articleCategory.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit('article_category.deleted', id, { slug: category.slug }, actorId);

    return { id, deleted: true };
  }

  // ---------------------------------------------------------------- tags

  async listTags() {
    const tags = await this.prisma.tag.findMany({
      orderBy: { nameEn: 'asc' },
      include: {
        _count: {
          select: { articles: { where: { article: { deletedAt: null } } } },
        },
      },
    });

    return tags.map(({ _count, ...tag }) => ({
      ...tag,
      articleCount: _count.articles,
    }));
  }

  async createTag(dto: CreateTagDto, actorId: string) {
    try {
      const tag = await this.prisma.tag.create({
        data: { slug: dto.slug, nameAr: dto.nameAr, nameEn: dto.nameEn },
      });

      await this.audit('tag.created', tag.id, { slug: tag.slug }, actorId);

      return { ...tag, articleCount: 0 };
    } catch (error) {
      this.handleDuplicate(error, 'A tag with this slug already exists');
    }
  }

  async updateTag(id: string, dto: UpdateTagDto, actorId: string) {
    await this.requireTag(id);

    try {
      const tag = await this.prisma.tag.update({
        where: { id },
        data: {
          ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
          ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
        },
      });

      await this.audit('tag.updated', id, { slug: tag.slug }, actorId);

      return tag;
    } catch (error) {
      this.handleDuplicate(error, 'A tag with this slug already exists');
    }
  }

  async deleteTag(id: string, actorId: string) {
    const tag = await this.requireTag(id);
    const usage = await this.prisma.articleTag.count({
      where: { tagId: id, article: { deletedAt: null } },
    });

    if (usage > 0) {
      throw new ConflictException(
        `This tag is used by ${usage} article(s). Remove it from them first.`,
      );
    }

    await this.prisma.tag.delete({ where: { id } });
    await this.audit('tag.deleted', id, { slug: tag.slug }, actorId);

    return { id, deleted: true };
  }

  // ------------------------------------------------------------- helpers

  private async requireCategory(id: string) {
    const category = await this.prisma.articleCategory.findFirst({
      where: { id, deletedAt: null },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    return category;
  }

  private async requireTag(id: string) {
    const tag = await this.prisma.tag.findUnique({ where: { id } });

    if (!tag) {
      throw new NotFoundException('Tag not found');
    }

    return tag;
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
        entityType: action.startsWith('tag.') ? 'Tag' : 'ArticleCategory',
        entityId,
        actorId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }

  private handleDuplicate(error: unknown, message: string): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(message);
    }

    throw error;
  }
}

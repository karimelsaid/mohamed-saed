import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CreateArticleDto,
  CreatePreviewTokenDto,
  ListArticlesQueryDto,
  UpdateArticleDto,
} from './dto/article.dto.js';
import { ListPublicArticlesQueryDto } from './dto/public-blog.dto.js';
import { readingMinutes, renderMarkdown, slugify } from './markdown.js';

const ARTICLE_INCLUDE = {
  category: true,
  cover: true,
  author: { select: { id: true, name: true } },
  tags: { include: { tag: true } },
  _count: { select: { revisions: true } },
} satisfies Prisma.ArticleInclude;

type ArticleWithRelations = Prisma.ArticleGetPayload<{ include: typeof ARTICLE_INCLUDE }>;

const REVISION_LIMIT = 50;
const PREVIEW_TOKEN_HOURS = 72;

@Injectable()
export class BlogService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- admin

  async list(query: ListArticlesQueryDto) {
    await this.publishDueArticles();

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.ArticleWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.tagId ? { tags: { some: { tagId: query.tagId } } } : {}),
      ...(query.search
        ? {
            OR: [
              { titleAr: { contains: query.search, mode: 'insensitive' } },
              { titleEn: { contains: query.search, mode: 'insensitive' } },
              { slug: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.ArticleOrderByWithRelationInput[] =
      query.sort === 'published'
        ? [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }]
        : query.sort === 'title'
          ? [{ titleEn: 'asc' }]
          : [{ updatedAt: 'desc' }];

    const [total, rows] = await Promise.all([
      this.prisma.article.count({ where }),
      this.prisma.article.findMany({
        where,
        include: ARTICLE_INCLUDE,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: rows.map((row) => this.toAdminSummary(row)),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async getForAdmin(id: string) {
    const article = await this.prisma.article.findFirst({
      where: { id, deletedAt: null },
      include: ARTICLE_INCLUDE,
    });

    if (!article) {
      throw new NotFoundException('Article not found');
    }

    return this.toAdminDetail(article);
  }

  async create(dto: CreateArticleDto, actorId: string) {
    const slug = await this.resolveSlug(dto.slug ?? slugify(dto.titleEn) ?? '');
    await this.assertCategory(dto.categoryId);
    await this.assertCover(dto.coverMediaId);
    await this.assertAuthor(dto.authorId);
    const tagIds = await this.normalizeTagIds(dto.tagIds);

    const contentAr = dto.contentAr ?? '';
    const contentEn = dto.contentEn ?? '';

    try {
      const article = await this.prisma.$transaction(async (tx) => {
        const created = await tx.article.create({
          data: {
            slug,
            titleAr: dto.titleAr,
            titleEn: dto.titleEn,
            excerptAr: dto.excerptAr ?? null,
            excerptEn: dto.excerptEn ?? null,
            contentAr,
            contentEn,
            featured: dto.featured ?? false,
            readingMinutes: readingMinutes(contentAr, contentEn),
            categoryId: dto.categoryId ?? null,
            coverMediaId: dto.coverMediaId ?? null,
            seoTitleAr: dto.seoTitleAr ?? null,
            seoTitleEn: dto.seoTitleEn ?? null,
            seoDescriptionAr: dto.seoDescriptionAr ?? null,
            seoDescriptionEn: dto.seoDescriptionEn ?? null,
            authorId: dto.authorId ?? actorId,
            createdById: actorId,
          },
        });

        if (tagIds.length > 0) {
          await tx.articleTag.createMany({
            data: tagIds.map((tagId) => ({ articleId: created.id, tagId })),
          });
        }

        return tx.article.findUniqueOrThrow({
          where: { id: created.id },
          include: ARTICLE_INCLUDE,
        });
      });

      await this.snapshot(article.id, 'Created', actorId);
      await this.audit('article.created', article.id, { slug: article.slug }, actorId);

      return this.toAdminDetail(
        await this.prisma.article.findUniqueOrThrow({
          where: { id: article.id },
          include: ARTICLE_INCLUDE,
        }),
      );
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async update(id: string, dto: UpdateArticleDto, actorId: string) {
    const existing = await this.requireArticle(id);

    await this.assertCategory(dto.categoryId);
    await this.assertCover(dto.coverMediaId);
    await this.assertAuthor(dto.authorId);
    const tagIds = dto.tagIds === undefined ? undefined : await this.normalizeTagIds(dto.tagIds);

    const data: Prisma.ArticleUncheckedUpdateInput = {};

    if (dto.slug !== undefined && dto.slug !== existing.slug) {
      data.slug = await this.resolveSlug(dto.slug, id);
    }
    if (dto.titleAr !== undefined) data.titleAr = dto.titleAr;
    if (dto.titleEn !== undefined) data.titleEn = dto.titleEn;
    if (dto.excerptAr !== undefined) data.excerptAr = dto.excerptAr;
    if (dto.excerptEn !== undefined) data.excerptEn = dto.excerptEn;
    if (dto.contentAr !== undefined) data.contentAr = dto.contentAr;
    if (dto.contentEn !== undefined) data.contentEn = dto.contentEn;
    if (dto.featured !== undefined) data.featured = dto.featured;
    if (dto.categoryId !== undefined) data.categoryId = dto.categoryId;
    if (dto.coverMediaId !== undefined) data.coverMediaId = dto.coverMediaId;
    if (dto.seoTitleAr !== undefined) data.seoTitleAr = dto.seoTitleAr;
    if (dto.seoTitleEn !== undefined) data.seoTitleEn = dto.seoTitleEn;
    if (dto.seoDescriptionAr !== undefined) data.seoDescriptionAr = dto.seoDescriptionAr;
    if (dto.seoDescriptionEn !== undefined) data.seoDescriptionEn = dto.seoDescriptionEn;
    if (dto.authorId !== undefined) data.authorId = dto.authorId;

    const contentAr = dto.contentAr ?? existing.contentAr;
    const contentEn = dto.contentEn ?? existing.contentEn;
    if (dto.contentAr !== undefined || dto.contentEn !== undefined) {
      data.readingMinutes = readingMinutes(contentAr, contentEn);
    }

    try {
      const article = await this.prisma.$transaction(async (tx) => {
        if (tagIds !== undefined) {
          await tx.articleTag.deleteMany({ where: { articleId: id } });
          if (tagIds.length > 0) {
            await tx.articleTag.createMany({
              data: tagIds.map((tagId) => ({ articleId: id, tagId })),
            });
          }
        }

        return tx.article.update({
          where: { id },
          data,
          include: ARTICLE_INCLUDE,
        });
      });

      await this.snapshot(article.id, 'Updated', actorId);
      await this.audit('article.updated', article.id, { slug: article.slug }, actorId);

      return this.toAdminDetail(
        await this.prisma.article.findUniqueOrThrow({
          where: { id: article.id },
          include: ARTICLE_INCLUDE,
        }),
      );
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async remove(id: string, actorId: string) {
    const article = await this.requireArticle(id);

    await this.prisma.$transaction([
      this.prisma.article.update({ where: { id }, data: { deletedAt: new Date() } }),
      this.prisma.articlePreviewToken.updateMany({
        where: { articleId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit('article.deleted', id, { slug: article.slug }, actorId);

    return { id, deleted: true };
  }

  async publish(id: string, actorId: string) {
    const article = await this.requireArticle(id);
    this.assertPublishable(article);

    const updated = await this.prisma.article.update({
      where: { id },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
        scheduledFor: null,
      },
      include: ARTICLE_INCLUDE,
    });

    await this.snapshot(id, 'Published', actorId);
    await this.audit('article.published', id, { slug: updated.slug }, actorId);

    return this.getForAdmin(id);
  }

  async schedule(id: string, scheduledFor: string, actorId: string) {
    const article = await this.requireArticle(id);
    this.assertPublishable(article);

    const when = new Date(scheduledFor);

    if (Number.isNaN(when.getTime())) {
      throw new BadRequestException('scheduledFor must be a valid date');
    }

    if (when.getTime() <= Date.now()) {
      throw new BadRequestException('scheduledFor must be in the future');
    }

    const updated = await this.prisma.article.update({
      where: { id },
      data: {
        status: 'SCHEDULED',
        scheduledFor: when,
        publishedAt: null,
      },
      include: ARTICLE_INCLUDE,
    });

    await this.snapshot(id, 'Scheduled', actorId);
    await this.audit(
      'article.scheduled',
      id,
      { slug: updated.slug, scheduledFor: when.toISOString() },
      actorId,
    );

    return this.getForAdmin(id);
  }

  async unpublish(id: string, actorId: string) {
    const article = await this.requireArticle(id);

    if (article.status !== 'PUBLISHED' && article.status !== 'SCHEDULED') {
      throw new BadRequestException('Only published or scheduled articles can be unpublished');
    }

    const updated = await this.prisma.article.update({
      where: { id },
      data: { status: 'DRAFT', publishedAt: null, scheduledFor: null },
      include: ARTICLE_INCLUDE,
    });

    await this.snapshot(id, 'Unpublished', actorId);
    await this.audit('article.unpublished', id, { slug: updated.slug }, actorId);

    return this.getForAdmin(id);
  }

  async archive(id: string, actorId: string) {
    await this.requireArticle(id);

    const updated = await this.prisma.article.update({
      where: { id },
      data: { status: 'ARCHIVED', scheduledFor: null },
      include: ARTICLE_INCLUDE,
    });

    await this.snapshot(id, 'Archived', actorId);
    await this.audit('article.archived', id, { slug: updated.slug }, actorId);

    return this.getForAdmin(id);
  }

  async listRevisions(articleId: string) {
    await this.requireArticle(articleId);

    const revisions = await this.prisma.articleRevision.findMany({
      where: { articleId },
      orderBy: { createdAt: 'desc' },
      take: REVISION_LIMIT,
      include: { createdBy: { select: { id: true, name: true } } },
    });

    return {
      items: revisions.map((revision) => ({
        ...revision,
        wordCount: countWords(revision.contentAr, revision.contentEn),
      })),
      limit: REVISION_LIMIT,
    };
  }

  async restoreRevision(articleId: string, revisionId: string, actorId: string) {
    await this.requireArticle(articleId);

    const revision = await this.prisma.articleRevision.findFirst({
      where: { id: revisionId, articleId },
    });

    if (!revision) {
      throw new NotFoundException('Revision not found');
    }

    await this.prisma.article.update({
      where: { id: articleId },
      data: {
        titleAr: revision.titleAr,
        titleEn: revision.titleEn,
        excerptAr: revision.excerptAr,
        excerptEn: revision.excerptEn,
        contentAr: revision.contentAr,
        contentEn: revision.contentEn,
        status: 'DRAFT',
        publishedAt: null,
        scheduledFor: null,
        readingMinutes: readingMinutes(revision.contentAr, revision.contentEn),
      },
      include: ARTICLE_INCLUDE,
    });

    await this.snapshot(
      articleId,
      `Restored revision from ${revision.createdAt.toISOString()}`,
      actorId,
    );
    await this.audit('article.revision_restored', articleId, { revisionId }, actorId);

    return this.getForAdmin(articleId);
  }

  async createPreviewToken(articleId: string, dto: CreatePreviewTokenDto, actorId: string) {
    await this.requireArticle(articleId);

    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const hours = dto.expiresInHours ?? PREVIEW_TOKEN_HOURS;
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1_000);

    await this.prisma.$transaction([
      this.prisma.articlePreviewToken.updateMany({
        where: { articleId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.articlePreviewToken.create({
        data: { articleId, tokenHash, expiresAt, createdById: actorId },
      }),
    ]);

    await this.audit('article.preview_token_created', articleId, { expiresAt }, actorId);

    return {
      token,
      expiresAt,
      path: `/blog/preview/${token}`,
    };
  }

  previewMarkdown(content: string) {
    return { html: renderMarkdown(content) };
  }

  async publishDueArticles() {
    const now = new Date();
    const due = await this.prisma.article.findMany({
      where: {
        status: 'SCHEDULED',
        scheduledFor: { lte: now },
        deletedAt: null,
      },
      select: { id: true, slug: true, scheduledFor: true },
      take: 50,
    });

    for (const article of due) {
      const result = await this.prisma.article.updateMany({
        where: { id: article.id, status: 'SCHEDULED' },
        data: {
          status: 'PUBLISHED',
          publishedAt: article.scheduledFor ?? now,
          scheduledFor: null,
        },
      });

      if (result.count > 0) {
        await this.snapshot(article.id, 'Published automatically', null);
        await this.audit(
          'article.published',
          article.id,
          { slug: article.slug, scheduled: true },
          null,
        );
      }
    }

    return { published: due.length };
  }

  // ---------------------------------------------------------------- public

  async listPublic(query: ListPublicArticlesQueryDto) {
    await this.publishDueArticles();

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 9;
    const now = new Date();
    const where: Prisma.ArticleWhereInput = {
      status: 'PUBLISHED',
      deletedAt: null,
      publishedAt: { lte: now },
      ...(query.featured ? { featured: true } : {}),
      ...(query.category ? { category: { slug: query.category, deletedAt: null } } : {}),
      ...(query.tag ? { tags: { some: { tag: { slug: query.tag } } } } : {}),
      ...(query.search
        ? {
            OR: [
              { titleAr: { contains: query.search, mode: 'insensitive' } },
              { titleEn: { contains: query.search, mode: 'insensitive' } },
              { excerptAr: { contains: query.search, mode: 'insensitive' } },
              { excerptEn: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.article.count({ where }),
      this.prisma.article.findMany({
        where,
        include: ARTICLE_INCLUDE,
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: rows.map((row) => this.toPublicSummary(row)),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async getPublicBySlug(slug: string) {
    await this.publishDueArticles();

    const article = await this.prisma.article.findFirst({
      where: {
        slug,
        status: 'PUBLISHED',
        deletedAt: null,
        publishedAt: { lte: new Date() },
      },
      include: ARTICLE_INCLUDE,
    });

    if (!article) {
      throw new NotFoundException('Article not found');
    }

    return this.toPublicDetail(article);
  }

  async getPublicPreview(token: string) {
    const tokenHash = hashToken(token);
    const record = await this.prisma.articlePreviewToken.findFirst({
      where: {
        tokenHash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        article: { deletedAt: null },
      },
      include: { article: { include: ARTICLE_INCLUDE } },
    });

    if (!record) {
      throw new NotFoundException('Preview link is invalid or expired');
    }

    return { ...this.toPublicDetail(record.article), preview: true, status: record.article.status };
  }

  async listPublicCategories() {
    const categories = await this.prisma.articleCategory.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
      include: {
        _count: { select: { articles: { where: { status: 'PUBLISHED', deletedAt: null } } } },
      },
    });

    return categories.map(({ _count, ...category }) => ({
      ...category,
      articleCount: _count.articles,
    }));
  }

  async listPublicTags() {
    const tags = await this.prisma.tag.findMany({
      orderBy: { nameEn: 'asc' },
      include: {
        _count: {
          select: {
            articles: { where: { article: { status: 'PUBLISHED', deletedAt: null } } },
          },
        },
      },
    });

    return tags
      .map(({ _count, ...tag }) => ({ ...tag, articleCount: _count.articles }))
      .filter((tag) => tag.articleCount > 0);
  }

  // --------------------------------------------------------------- helpers

  private async requireArticle(id: string) {
    const article = await this.prisma.article.findFirst({
      where: { id, deletedAt: null },
    });

    if (!article) {
      throw new NotFoundException('Article not found');
    }

    return article;
  }

  private async resolveSlug(raw: string, excludeId?: string): Promise<string> {
    const slug = slugify(raw);

    if (!slug) {
      throw new BadRequestException(
        'A Latin slug is required. Add an English title or fill the slug field.',
      );
    }

    const clash = await this.prisma.article.findFirst({
      where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });

    if (clash) {
      throw new ConflictException('An article with this slug already exists');
    }

    return slug;
  }

  private async assertCategory(categoryId: string | null | undefined): Promise<void> {
    if (categoryId === undefined || categoryId === null) {
      return;
    }

    const category = await this.prisma.articleCategory.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true },
    });

    if (!category) {
      throw new BadRequestException('Category not found');
    }
  }

  private async assertCover(mediaId: string | null | undefined): Promise<void> {
    if (mediaId === undefined || mediaId === null) {
      return;
    }

    const media = await this.prisma.media.findFirst({
      where: { id: mediaId, deletedAt: null },
      select: { id: true },
    });

    if (!media) {
      throw new BadRequestException('Cover image not found');
    }
  }

  private async assertAuthor(authorId: string | null | undefined): Promise<void> {
    if (authorId === undefined || authorId === null) {
      return;
    }

    const author = await this.prisma.user.findFirst({
      where: { id: authorId, isActive: true },
      select: { id: true },
    });

    if (!author) {
      throw new BadRequestException('Author not found');
    }
  }

  private async normalizeTagIds(tagIds: string[] | undefined): Promise<string[]> {
    const unique = [...new Set(tagIds ?? [])];

    if (unique.length === 0) {
      return unique;
    }

    const found = await this.prisma.tag.count({ where: { id: { in: unique } } });

    if (found !== unique.length) {
      throw new BadRequestException('One or more tags were not found');
    }

    return unique;
  }

  private assertPublishable(article: {
    titleAr: string;
    titleEn: string;
    contentAr: string;
    contentEn: string;
  }) {
    if (!article.titleAr.trim() || !article.titleEn.trim()) {
      throw new BadRequestException('Both language titles are required before publishing');
    }

    if (!article.contentAr.trim() || !article.contentEn.trim()) {
      throw new BadRequestException('Both language versions need content before publishing');
    }
  }

  private async snapshot(articleId: string, note: string, actorId: string | null) {
    const article = await this.prisma.article.findUniqueOrThrow({ where: { id: articleId } });

    return this.prisma.articleRevision.create({
      data: {
        articleId,
        titleAr: article.titleAr,
        titleEn: article.titleEn,
        excerptAr: article.excerptAr,
        excerptEn: article.excerptEn,
        contentAr: article.contentAr,
        contentEn: article.contentEn,
        status: article.status,
        note,
        createdById: actorId,
      },
    });
  }

  private toAdminSummary(article: ArticleWithRelations) {
    const { contentAr, contentEn, _count, tags, ...summary } = article;

    return {
      ...summary,
      cover: this.toPublicMedia(article.cover),
      tags: tags.map(({ tag }) => tag),
      revisionCount: _count.revisions,
      hasContent: contentAr.trim().length > 0 && contentEn.trim().length > 0,
    };
  }

  private toAdminDetail(article: ArticleWithRelations) {
    const { _count, ...rest } = article;

    return {
      ...rest,
      cover: this.toPublicMedia(article.cover),
      tags: article.tags.map(({ tag }) => tag),
      revisionCount: _count.revisions,
    };
  }

  private toPublicSummary(article: ArticleWithRelations) {
    return {
      id: article.id,
      slug: article.slug,
      titleAr: article.titleAr,
      titleEn: article.titleEn,
      excerptAr: article.excerptAr,
      excerptEn: article.excerptEn,
      featured: article.featured,
      readingMinutes: article.readingMinutes,
      publishedAt: article.publishedAt,
      category: article.category
        ? {
            slug: article.category.slug,
            nameAr: article.category.nameAr,
            nameEn: article.category.nameEn,
          }
        : null,
      cover: this.toPublicMedia(article.cover),
      tags: article.tags.map(({ tag }) => ({
        slug: tag.slug,
        nameAr: tag.nameAr,
        nameEn: tag.nameEn,
      })),
    };
  }

  private toPublicDetail(article: ArticleWithRelations) {
    const seoTitle = {
      ar: article.seoTitleAr ?? article.titleAr,
      en: article.seoTitleEn ?? article.titleEn,
    };
    const seoDescription = {
      ar: article.seoDescriptionAr ?? article.excerptAr ?? '',
      en: article.seoDescriptionEn ?? article.excerptEn ?? '',
    };

    return {
      ...this.toPublicSummary(article),
      contentHtmlAr: renderMarkdown(article.contentAr),
      contentHtmlEn: renderMarkdown(article.contentEn),
      seo: {
        titleAr: seoTitle.ar,
        titleEn: seoTitle.en,
        descriptionAr: seoDescription.ar,
        descriptionEn: seoDescription.en,
      },
      author: article.author?.name ?? null,
    };
  }

  private toPublicMedia(media: ArticleWithRelations['cover']) {
    if (!media || media.deletedAt) {
      return null;
    }

    return {
      id: media.id,
      url: `/api/v1/public/media/${media.id}`,
      width: media.width,
      height: media.height,
      altAr: media.altAr,
      altEn: media.altEn,
    };
  }

  private audit(
    action: string,
    articleId: string,
    metadata: Record<string, unknown>,
    actorId: string | null,
  ) {
    return this.prisma.activityLog.create({
      data: {
        action,
        entityType: 'Article',
        entityId: articleId,
        actorId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }

  private handleWriteError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('An article with this slug already exists');
    }

    throw error;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function countWords(...sources: string[]): number {
  return sources.reduce((total, source) => {
    const plain = source
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#>*_~|`]/g, ' ')
      .trim();

    return total + (plain ? plain.split(/\s+/).filter(Boolean).length : 0);
  }, 0);
}
